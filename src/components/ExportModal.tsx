import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FileText,
  Film,
  FolderOpen,
  FolderOutput,
  Gauge,
  HardDrive,
  Loader2,
  Music,
  Play,
  RotateCcw,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import {
  AspectRatio,
  ExportResult,
  ExportSettings,
  MediaAsset,
  RenderProgress,
  TimelineClip,
  TimelineMarker,
  TrackId,
  TrackSettingsMap,
} from '../types/editor';
import {
  buildSrtFromTimelineClips,
  formatYouTubeChapters,
  renderTimelineAudioWavBlob,
  sliceClipsToWorkArea,
  triggerBlobDownload,
} from '../utils/exportExtras';
import {
  cancelServerDirectExport,
  ExportJobNotFoundError,
  exportProjectDirect,
  resumeServerDirectExport,
} from '../utils/directExporter';
import { DirectPrerenderStatus } from '../utils/directPrerender';
import { computeExportDimensions, getDefaultBitrateMbps } from '../utils/exporter';
import { clearActiveExportJob, saveActiveExportJob } from '../utils/prerenderCache';
import { SaveDirectoryHandleLike, SaveFileHandleLike } from '../utils/projectStorage';
import { formatFriendlyNetworkError } from '../utils/safeJson';
import { formatBytes, formatShortTime } from '../utils/time';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId?: string;
  projectName: string;
  aspectRatio: AspectRatio;
  defaultFps: 24 | 30 | 60;
  clips: TimelineClip[];
  assets: MediaAsset[];
  totalDuration: number;
  trackSettings?: TrackSettingsMap;
  trackOrder?: TrackId[];
  markers?: TimelineMarker[];
  workAreaIn?: number | null;
  workAreaOut?: number | null;
  onRenderingChange?: (rendering: boolean) => void;
  prerenderStatus?: DirectPrerenderStatus;
  onManualRender?: () => void;
  resumeJob?: {
    settings: ExportSettings;
    serverJobId?: string;
    serverStarted?: boolean;
  } | null;
  onResumeConsumed?: () => void;
}

interface ExportSaveDestination {
  mode: 'default' | 'folder' | 'file';
  folderName: string;
  dirHandle: SaveDirectoryHandleLike | null;
  fileHandle: SaveFileHandleLike | null;
}

interface QuickExportPreset {
  id: 'turbo' | 'fast-hd' | 'smooth-60' | 'master-4k';
  label: string;
  hint: string;
  resolution: '720p' | '1080p' | '4k';
  fps: 24 | 30 | 60;
  bitrateMbps: number;
  quality: 'fast' | 'balanced' | 'master';
}

const DEFAULT_DESTINATION: ExportSaveDestination = {
  mode: 'default',
  folderName: '',
  dirHandle: null,
  fileHandle: null,
};

const QUICK_PRESETS: QuickExportPreset[] = [
  {
    id: 'turbo',
    label: 'Turbo Draft',
    hint: 'Fastest · 720p · 24fps',
    resolution: '720p',
    fps: 24,
    bitrateMbps: 4,
    quality: 'fast',
  },
  {
    id: 'fast-hd',
    label: 'Fast HD',
    hint: 'Social · 1080p · 30fps',
    resolution: '1080p',
    fps: 30,
    bitrateMbps: 8,
    quality: 'fast',
  },
  {
    id: 'smooth-60',
    label: 'Smooth 60',
    hint: 'Crisp · 1080p · 60fps',
    resolution: '1080p',
    fps: 60,
    bitrateMbps: 14,
    quality: 'balanced',
  },
  {
    id: 'master-4k',
    label: 'Master 4K',
    hint: 'Ultra · 4K · 30fps',
    resolution: '4k',
    fps: 30,
    bitrateMbps: 24,
    quality: 'master',
  },
];

const BITRATE_PRESETS = [4, 8, 12, 20] as const;

function buildSafeMp4FileName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/\.mp4$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_');
  return `${cleaned || 'export'}.mp4`;
}

export function ExportModal({
  isOpen,
  onClose,
  projectId,
  projectName,
  aspectRatio,
  defaultFps,
  clips,
  assets,
  totalDuration,
  trackSettings,
  trackOrder,
  markers = [],
  workAreaIn = null,
  workAreaOut = null,
  onRenderingChange,
  prerenderStatus,
  onManualRender,
  resumeJob,
  onResumeConsumed,
}: ExportModalProps) {
  const [isExportingWav, setIsExportingWav] = useState(false);
  const [chaptersCopied, setChaptersCopied] = useState(false);
  const [extrasNotice, setExtrasNotice] = useState<string | null>(null);
  const [exportRangeMode, setExportRangeMode] = useState<'full' | 'work-area'>('full');
  const [settings, setSettings] = useState<ExportSettings>({
    format: 'mp4',
    resolution: '1080p',
    fps: defaultFps,
    quality: 'fast',
    bitrateMbps: getDefaultBitrateMbps('1080p'),
    encoderModel: 'auto',
  });
  const [customBitrateMode, setCustomBitrateMode] = useState(false);
  const [bitrateDraft, setBitrateDraft] = useState(() => String(getDefaultBitrateMbps('1080p')));
  const [outputFileName, setOutputFileName] = useState(() => buildSafeMp4FileName(projectName));
  const [saveDestination, setSaveDestination] = useState<ExportSaveDestination>(DEFAULT_DESTINATION);
  const [pickerNotice, setPickerNotice] = useState<string | null>(null);
  const [savedTargetLabel, setSavedTargetLabel] = useState<string>('Auto-downloaded');
  const [progress, setProgress] = useState<RenderProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resumedBanner, setResumedBanner] = useState(false);
  const [pausedCheckpoint, setPausedCheckpoint] = useState<{
    jobId: string;
    settings: ExportSettings;
    percent: number;
    currentFrame: number;
    totalFrames: number;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const activeServerJobIdRef = useRef<string | null>(null);
  const activeSettingsRef = useRef<ExportSettings | null>(null);
  const pausedCheckpointRef = useRef<{
    jobId: string;
    settings: ExportSettings;
    percent: number;
    currentFrame: number;
    totalFrames: number;
  } | null>(null);
  pausedCheckpointRef.current = pausedCheckpoint;
  const serverStartedRef = useRef(false);
  const wasOpenRef = useRef(false);
  const isExportingRef = useRef(false);
  const userCancelledRef = useRef(false);
  const isPageUnloadingRef = useRef(false);
  const isUnmountingRef = useRef(false);
  const iframeBlockedPickerRef = useRef(false);
  const skippedFolderPromptRef = useRef(false);
  const saveDestinationRef = useRef<ExportSaveDestination>(DEFAULT_DESTINATION);
  saveDestinationRef.current = saveDestination;
  const outputFileNameRef = useRef(outputFileName);
  outputFileNameRef.current = outputFileName;
  const startExportRef = useRef<
    (overrideSettings?: ExportSettings, resumeServerJobId?: string) => void
  >(() => {});

  useEffect(() => {
    const markUnloading = () => {
      isPageUnloadingRef.current = true;
    };
    const clearUnloading = () => {
      isPageUnloadingRef.current = false;
    };
    window.addEventListener('pagehide', markUnloading);
    window.addEventListener('unload', markUnloading);
    window.addEventListener('pageshow', clearUnloading);
    return () => {
      window.removeEventListener('pagehide', markUnloading);
      window.removeEventListener('unload', markUnloading);
      window.removeEventListener('pageshow', clearUnloading);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current || isExportingRef.current) return;
    wasOpenRef.current = true;
    setOutputFileName((prev) => (prev.trim() ? prev : buildSafeMp4FileName(projectName)));
    setPickerNotice(null);
    if (resumeJob) {
      const jobSettings: ExportSettings = {
        ...resumeJob.settings,
        format: 'mp4',
        quality: resumeJob.settings.quality ?? 'fast',
        bitrateMbps:
          resumeJob.settings.bitrateMbps ?? getDefaultBitrateMbps(resumeJob.settings.resolution),
      };
      setSettings(jobSettings);
      setBitrateDraft(
        String(jobSettings.bitrateMbps ?? getDefaultBitrateMbps(jobSettings.resolution))
      );
      setResumedBanner(true);
      setErrorMsg(null);
      setResult((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return null;
      });
      return;
    }
    setOutputFileName(buildSafeMp4FileName(projectName));
    skippedFolderPromptRef.current = false;
    const nextBitrate = settings.bitrateMbps ?? getDefaultBitrateMbps(settings.resolution);
    setBitrateDraft(String(nextBitrate));
    setSettings((prev) => ({
      ...prev,
      format: 'mp4',
      quality: prev.quality ?? 'fast',
      fps: defaultFps,
      bitrateMbps: prev.bitrateMbps ?? getDefaultBitrateMbps(prev.resolution),
    }));
    setProgress(null);
    setErrorMsg(null);
    setResumedBanner(false);
    setResult((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, [isOpen, defaultFps, resumeJob, projectName]);

  useEffect(() => {
    isUnmountingRef.current = false;
    return () => {
      isUnmountingRef.current = true;
      abortRef.current?.abort();
    };
  }, []);

  const isExporting =
    progress !== null &&
    progress.phase !== 'done' &&
    progress.phase !== 'error' &&
    progress.phase !== 'cancelled';
  if (isExporting) {
    isExportingRef.current = true;
  }

  useEffect(() => {
    onRenderingChange?.(isExporting);
  }, [isExporting, onRenderingChange]);

  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const progressElapsedRef = useRef(0);
  progressElapsedRef.current = progress?.elapsedMs ?? 0;

  useEffect(() => {
    if (!isExporting) {
      setLiveElapsedMs(0);
      return;
    }
    const startedAt = performance.now() - progressElapsedRef.current;
    setLiveElapsedMs(progressElapsedRef.current);
    const id = window.setInterval(() => {
      setLiveElapsedMs(Math.max(0, performance.now() - startedAt));
    }, 200);
    return () => window.clearInterval(id);
  }, [isExporting]);

  const consumedResumeRef = useRef<object | null>(null);
  useEffect(() => {
    if (!isOpen || !resumeJob || isExportingRef.current) return;
    if (!resumeJob.serverJobId && clips.length === 0) return;
    if (consumedResumeRef.current === resumeJob) return;
    consumedResumeRef.current = resumeJob;
    const jobSettings: ExportSettings = {
      ...resumeJob.settings,
      format: 'mp4',
      quality: resumeJob.settings.quality ?? 'fast',
      bitrateMbps:
        resumeJob.settings.bitrateMbps ?? getDefaultBitrateMbps(resumeJob.settings.resolution),
    };
    setSettings(jobSettings);
    setBitrateDraft(String(jobSettings.bitrateMbps ?? getDefaultBitrateMbps(jobSettings.resolution)));
    setResumedBanner(true);
    const resumeJobId = resumeJob.serverJobId;
    startExportRef.current(jobSettings, resumeJobId);
    onResumeConsumed?.();
  }, [isOpen, resumeJob, clips.length, onResumeConsumed]);

  if (!isOpen) return null;

  const hasValidWorkArea =
    (workAreaIn !== null || workAreaOut !== null) &&
    Math.min(totalDuration, workAreaOut ?? totalDuration) - Math.max(0, workAreaIn ?? 0) >= 0.1;
  const activeWorkStart = Math.max(0, workAreaIn ?? 0);
  const activeWorkEnd = Math.min(totalDuration, workAreaOut ?? totalDuration);
  const isWorkAreaExport = exportRangeMode === 'work-area' && hasValidWorkArea;
  const slicedWork = isWorkAreaExport
    ? sliceClipsToWorkArea(clips, activeWorkStart, activeWorkEnd)
    : null;
  const effectiveClips = slicedWork ? slicedWork.clips : clips;
  const effectiveDuration = slicedWork ? slicedWork.duration : totalDuration;

  const dims = computeExportDimensions(aspectRatio, settings.resolution);
  const activeBitrateMbps = settings.bitrateMbps ?? getDefaultBitrateMbps(settings.resolution);
  const hasExportableClips = effectiveClips.length > 0 && effectiveDuration > 0;
  const totalFramesEstimate = Math.max(
    0,
    Math.ceil(Math.max(0, effectiveDuration) * (settings.fps || 30))
  );
  const estimatedOutputBytes = Math.round(
    Math.max(0, effectiveDuration) * ((activeBitrateMbps * 1_000_000) / 8 + 24_000)
  );
  const activePresetId = QUICK_PRESETS.find(
    (p) =>
      p.resolution === settings.resolution &&
      p.fps === settings.fps &&
      activeBitrateMbps === p.bitrateMbps &&
      !customBitrateMode
  )?.id;

  const applyQuickPreset = (preset: QuickExportPreset) => {
    setCustomBitrateMode(false);
    setBitrateDraft(String(preset.bitrateMbps));
    setSettings((s) => ({
      ...s,
      resolution: preset.resolution,
      fps: preset.fps,
      bitrateMbps: preset.bitrateMbps,
      quality: preset.quality,
    }));
  };

  const triggerVideoDownload = (exportResult: ExportResult) => {
    const link = document.createElement('a');
    link.href = exportResult.url;
    link.download = exportResult.fileName;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
      if (link.parentNode) {
        link.parentNode.removeChild(link);
      }
    }, 1000);
  };

  const getPickerWindow = () =>
    window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<SaveDirectoryHandleLike>;
      showSaveFilePicker?: (opts?: {
        suggestedName?: string;
        types?: Array<{
          description?: string;
          accept: Record<string, string[]>;
        }>;
      }) => Promise<SaveFileHandleLike>;
    };

  const writeBlobToHandle = async (fileHandle: SaveFileHandleLike, blob: Blob): Promise<boolean> => {
    try {
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch {
      return false;
    }
  };

  const pickExportDestination = async (
    targetFileName: string
  ): Promise<'picked' | 'cancelled' | 'blocked'> => {
    const cleanName = buildSafeMp4FileName(targetFileName);
    const win = getPickerWindow();

    if (typeof win.showDirectoryPicker === 'function') {
      const t0 = performance.now();
      try {
        const dirHandle = await win.showDirectoryPicker({ mode: 'readwrite' });
        const fileHandle = await dirHandle.getFileHandle(cleanName, { create: true });
        const nextDest: ExportSaveDestination = {
          mode: 'folder',
          folderName: dirHandle.name || 'Selected Folder',
          dirHandle,
          fileHandle,
        };
        saveDestinationRef.current = nextDest;
        skippedFolderPromptRef.current = false;
        setSaveDestination(nextDest);
        setPickerNotice(null);
        return 'picked';
      } catch (err) {
        const elapsed = performance.now() - t0;
        if (err instanceof DOMException && err.name === 'AbortError' && elapsed >= 180) {
          return 'cancelled';
        }
      }
    }

    if (typeof win.showSaveFilePicker === 'function') {
      const t0 = performance.now();
      try {
        const fileHandle = await win.showSaveFilePicker({
          suggestedName: cleanName,
          types: [
            {
              description: 'MP4 Video (.mp4)',
              accept: { 'video/mp4': ['.mp4'] },
            },
          ],
        });
        const pickedName = buildSafeMp4FileName(fileHandle.name || cleanName);
        setOutputFileName(pickedName);
        outputFileNameRef.current = pickedName;
        const nextDest: ExportSaveDestination = {
          mode: 'file',
          folderName: '',
          dirHandle: null,
          fileHandle,
        };
        saveDestinationRef.current = nextDest;
        skippedFolderPromptRef.current = false;
        setSaveDestination(nextDest);
        setPickerNotice(null);
        return 'picked';
      } catch (err) {
        const elapsed = performance.now() - t0;
        if (err instanceof DOMException && err.name === 'AbortError' && elapsed >= 180) {
          return 'cancelled';
        }
      }
    }

    iframeBlockedPickerRef.current = true;
    return 'blocked';
  };

  const handleChooseOutputFolder = async () => {
    setPickerNotice(null);
    const outcome = await pickExportDestination(outputFileNameRef.current);
    if (outcome === 'blocked') {
      setPickerNotice(
        'Direct folder picker is blocked inside embedded preview; video saves directly to browser Downloads.'
      );
    }
  };

  const handleExportButtonClick = async () => {
    if (isExportingRef.current || !hasExportableClips) return;
    const cleanName = buildSafeMp4FileName(outputFileName);
    setOutputFileName(cleanName);
    outputFileNameRef.current = cleanName;

    const currentDest = saveDestinationRef.current;
    if (currentDest.dirHandle) {
      try {
        const fileHandle = await currentDest.dirHandle.getFileHandle(cleanName, { create: true });
        const refreshedDest: ExportSaveDestination = {
          ...currentDest,
          fileHandle,
        };
        saveDestinationRef.current = refreshedDest;
        setSaveDestination(refreshedDest);
      } catch {
        const outcome = await pickExportDestination(cleanName);
        if (outcome === 'cancelled') {
          skippedFolderPromptRef.current = true;
          saveDestinationRef.current = DEFAULT_DESTINATION;
          setSaveDestination(DEFAULT_DESTINATION);
          setPickerNotice(
            'Folder access cancelled — click Start Fast Export again to save to Downloads.'
          );
          return;
        }
        if (outcome === 'blocked') {
          saveDestinationRef.current = DEFAULT_DESTINATION;
          setSaveDestination(DEFAULT_DESTINATION);
          setPickerNotice('Saving to browser Downloads folder.');
        }
      }
    } else if (
      !currentDest.fileHandle &&
      !iframeBlockedPickerRef.current &&
      !skippedFolderPromptRef.current
    ) {
      const win = getPickerWindow();
      if (typeof win.showDirectoryPicker === 'function' || typeof win.showSaveFilePicker === 'function') {
        const outcome = await pickExportDestination(cleanName);
        if (outcome === 'cancelled') {
          skippedFolderPromptRef.current = true;
          setPickerNotice(
            'Folder selection cancelled — click Start Fast Export again to save directly to Downloads.'
          );
          return;
        }
        if (outcome === 'blocked') {
          setPickerNotice(
            'Saving directly to browser Downloads folder.'
          );
        }
      }
    }

    void handleStartExport();
  };

  const handleSaveResultToFolder = async () => {
    if (!result) return;
    const outcome = await pickExportDestination(result.fileName);
    if (outcome !== 'picked' || !saveDestinationRef.current.fileHandle) {
      if (outcome === 'blocked') {
        triggerVideoDownload(result);
      }
      return;
    }
    const ok = await writeBlobToHandle(saveDestinationRef.current.fileHandle, result.blob);
    if (ok) {
      const folder = saveDestinationRef.current.folderName;
      const savedName = saveDestinationRef.current.fileHandle.name || result.fileName;
      setSavedTargetLabel(folder ? `Saved to ${folder}/${savedName}` : `Saved as ${savedName}`);
    } else {
      triggerVideoDownload(result);
    }
  };

  const handleStartExport = async (
    overrideSettings?: ExportSettings,
    resumeServerJobId?: string
  ) => {
    if (isExportingRef.current) return;
    isExportingRef.current = true;
    userCancelledRef.current = false;
    isPageUnloadingRef.current = false;
    isUnmountingRef.current = false;
    activeServerJobIdRef.current = resumeServerJobId ?? null;
    serverStartedRef.current = Boolean(resumeServerJobId);

    const resumeSeed =
      resumeServerJobId && pausedCheckpointRef.current?.jobId === resumeServerJobId
        ? pausedCheckpointRef.current
        : null;

    if (pausedCheckpointRef.current && pausedCheckpointRef.current.jobId !== resumeServerJobId) {
      const oldId = pausedCheckpointRef.current.jobId;
      setPausedCheckpoint(null);
      pausedCheckpointRef.current = null;
      void cancelServerDirectExport(oldId, { discard: true });
    } else if (resumeServerJobId) {
      setPausedCheckpoint(null);
      pausedCheckpointRef.current = null;
    }

    const activeSettings: ExportSettings = {
      ...(overrideSettings ?? settings),
      format: 'mp4',
      quality: (overrideSettings ?? settings).quality ?? 'fast',
      bitrateMbps:
        (overrideSettings ?? settings).bitrateMbps ??
        getDefaultBitrateMbps((overrideSettings ?? settings).resolution),
    };
    activeSettingsRef.current = activeSettings;
    const initialTotalFrames = Math.max(
      1,
      Math.ceil(Math.max(0.1, totalDuration) * (activeSettings.fps || 30))
    );
    setErrorMsg(null);
    if (!overrideSettings && !resumeServerJobId) {
      setResumedBanner(false);
    }
    if (result?.url) URL.revokeObjectURL(result.url);
    setResult(null);
    setProgress({
      phase: resumeServerJobId ? 'encoding' : 'preparing',
      currentFrame: resumeSeed?.currentFrame ?? 0,
      totalFrames: resumeSeed?.totalFrames ?? initialTotalFrames,
      percent: resumeSeed ? Math.max(1, Math.min(99, resumeSeed.percent)) : 1,
      elapsedMs: 0,
      fpsSpeed: 0,
      realtimeFactor: 0,
      stageLabel: resumeServerJobId
        ? 'Resuming export from checkpoint...'
        : 'Launching turbo render pipeline...',
    });

    const controller = new AbortController();
    abortRef.current = controller;
    saveActiveExportJob(activeSettings, projectId, {
      serverJobId: resumeServerJobId,
      serverStarted: Boolean(resumeServerJobId),
    });

    let lastHeartbeatAt = Date.now();
    const handleProgress = (nextProgress: RenderProgress) => {
      setProgress(nextProgress);
      const now = Date.now();
      if (now - lastHeartbeatAt >= 10_000) {
        lastHeartbeatAt = now;
        saveActiveExportJob(activeSettings, projectId, {
          serverJobId: activeServerJobIdRef.current ?? undefined,
          serverStarted: serverStartedRef.current,
        });
      }
    };

    const hiddenTracks = trackSettings
      ? Object.fromEntries(Object.entries(trackSettings).map(([k, v]) => [k, Boolean(v.hidden)]))
      : undefined;
    const mutedTracks = trackSettings
      ? Object.fromEntries(Object.entries(trackSettings).map(([k, v]) => [k, Boolean(v.muted)]))
      : undefined;

    const runFreshDirectExport = async () =>
      await exportProjectDirect({
        projectName,
        aspectRatio,
        clips: effectiveClips,
        assets,
        settings: activeSettings,
        hiddenTracks,
        mutedTracks,
        trackOrder,
        signal: controller.signal,
        onJobCreated: (createdJobId) => {
          activeServerJobIdRef.current = createdJobId;
          serverStartedRef.current = false;
          saveActiveExportJob(activeSettings, projectId, {
            serverJobId: createdJobId,
            serverStarted: false,
          });
        },
        onServerStarted: (startedJobId) => {
          activeServerJobIdRef.current = startedJobId;
          serverStartedRef.current = true;
          saveActiveExportJob(activeSettings, projectId, {
            serverJobId: startedJobId,
            serverStarted: true,
          });
        },
        onProgress: handleProgress,
      });

    try {
      let exportResult: ExportResult;
      if (resumeServerJobId) {
        try {
          exportResult = await resumeServerDirectExport({
            jobId: resumeServerJobId,
            projectName,
            totalDuration,
            settings: activeSettings,
            signal: controller.signal,
            initialPercent: resumeSeed?.percent,
            initialFrame: resumeSeed?.currentFrame,
            onProgress: handleProgress,
          });
        } catch (resumeErr) {
          if (userCancelledRef.current || controller.signal.aborted) {
            throw resumeErr;
          }
          if (resumeErr instanceof ExportJobNotFoundError) {
            exportResult = await runFreshDirectExport();
          } else {
            throw resumeErr;
          }
        }
      } else {
        exportResult = await runFreshDirectExport();
      }

      const finalFileName = buildSafeMp4FileName(outputFileNameRef.current || exportResult.fileName);
      const finalResult: ExportResult = {
        ...exportResult,
        fileName: finalFileName,
      };

      activeServerJobIdRef.current = null;
      activeSettingsRef.current = null;
      setPausedCheckpoint(null);
      pausedCheckpointRef.current = null;
      clearActiveExportJob();
      setResumedBanner(false);

      const dest = saveDestinationRef.current;
      let savedDirectly = false;
      if (dest.fileHandle) {
        savedDirectly = await writeBlobToHandle(dest.fileHandle, finalResult.blob);
        if (savedDirectly) {
          const folder = dest.folderName;
          const writtenName = dest.fileHandle.name || finalFileName;
          setSavedTargetLabel(folder ? `Saved to ${folder}/${writtenName}` : `Saved as ${writtenName}`);
        }
        if (dest.mode === 'file') {
          const cleared: ExportSaveDestination = DEFAULT_DESTINATION;
          saveDestinationRef.current = cleared;
          setSaveDestination(cleared);
        }
      }

      if (!savedDirectly) {
        setSavedTargetLabel('Auto-downloaded to Downloads');
        triggerVideoDownload(finalResult);
      }

      setResult(finalResult);
    } catch (err) {
      const isReloadOrUnload = isPageUnloadingRef.current || isUnmountingRef.current;
      if (!isReloadOrUnload) {
        const hasPausedCheckpoint = Boolean(pausedCheckpointRef.current);
        if (!hasPausedCheckpoint) {
          activeServerJobIdRef.current = null;
          clearActiveExportJob();
          setResumedBanner(false);
        }
        const isAbortErr = err instanceof DOMException && err.name === 'AbortError';
        if (userCancelledRef.current && (controller.signal.aborted || isAbortErr)) {
          setProgress(null);
        } else {
          const message = isAbortErr
            ? 'Export was interrupted before completion. Please retry.'
            : formatFriendlyNetworkError(
                err,
                'Export connection was interrupted. Please retry.'
              );
          setErrorMsg(message);
          setProgress(null);
        }
      }
    } finally {
      isExportingRef.current = false;
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };
  startExportRef.current = (overrideSettings?: ExportSettings, resumeServerJobId?: string) => {
    void handleStartExport(overrideSettings, resumeServerJobId);
  };

  const handleCancel = () => {
    userCancelledRef.current = true;
    isExportingRef.current = false;
    const jobIdToCancel = activeServerJobIdRef.current;
    const wasServerStarted = serverStartedRef.current;
    const runSettings = activeSettingsRef.current ?? settings;
    activeServerJobIdRef.current = null;
    setResumedBanner(false);
    abortRef.current?.abort();

    if (jobIdToCancel && wasServerStarted) {
      const checkpoint = {
        jobId: jobIdToCancel,
        settings: { ...runSettings },
        percent: Math.max(0, Math.min(99, progress?.percent ?? 0)),
        currentFrame: progress?.currentFrame ?? 0,
        totalFrames:
          progress?.totalFrames ??
          Math.max(1, Math.ceil(Math.max(0.1, totalDuration) * (runSettings.fps || 30))),
      };
      setPausedCheckpoint(checkpoint);
      pausedCheckpointRef.current = checkpoint;
      saveActiveExportJob(runSettings, projectId, {
        serverJobId: jobIdToCancel,
        serverStarted: true,
      });
      void cancelServerDirectExport(jobIdToCancel);
    } else {
      setPausedCheckpoint(null);
      pausedCheckpointRef.current = null;
      clearActiveExportJob();
      if (jobIdToCancel) {
        void cancelServerDirectExport(jobIdToCancel, { discard: true });
      }
    }
    setProgress(null);
  };

  const handleDiscardCheckpoint = () => {
    const checkpoint = pausedCheckpointRef.current;
    setPausedCheckpoint(null);
    pausedCheckpointRef.current = null;
    activeServerJobIdRef.current = null;
    clearActiveExportJob();
    setResumedBanner(false);
    if (checkpoint?.jobId) {
      void cancelServerDirectExport(checkpoint.jobId, { discard: true });
    }
  };

  const handleResumeCheckpoint = () => {
    const checkpoint = pausedCheckpointRef.current;
    if (!checkpoint) return;
    setResumedBanner(true);
    void handleStartExport(checkpoint.settings, checkpoint.jobId);
  };

  const handleClose = () => {
    if (isExporting) return;
    if (!pausedCheckpointRef.current) {
      clearActiveExportJob();
    }
    setResumedBanner(false);
    if (result?.url) URL.revokeObjectURL(result.url);
    setResult(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
      <div className="animate-fc-modal-pop w-full max-w-3xl max-h-[92dvh] bg-[#0C101A] border border-white/[0.12] rounded-2xl overflow-hidden shadow-[0_28px_80px_-16px_rgba(0,0,0,0.95)] flex flex-col">
        {/* Studio Console Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-[#070A11] border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-teal-500/15 border border-teal-400/40 text-teal-300 flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-semibold text-white truncate">
                Turbo Export &amp; Render
              </h2>
              <p className="text-[11px] text-slate-400 font-mono truncate">
                {dims.width}×{dims.height} · {settings.fps} FPS · {formatShortTime(effectiveDuration)} · {aspectRatio}
                {isWorkAreaExport ? ` · Range ${formatShortTime(activeWorkStart)}–${formatShortTime(activeWorkEnd)}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={isExporting}
            className={`glow-btn w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
              isExporting
                ? 'bg-white/[0.02] border-white/[0.06] text-slate-600 cursor-not-allowed'
                : 'bg-white/[0.04] border-white/[0.09] text-slate-300 hover:text-white'
            }`}
            title={isExporting ? 'Use Cancel Export to stop' : 'Close'}
            aria-label="Close export window"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto studio-scroll min-h-0">
          {/* CONFIGURATION MODE (Two-Column Studio Layout) */}
          {!isExporting && !result && (
            <div className="space-y-4">
              {pausedCheckpoint && (
                <div className="p-3.5 rounded-xl bg-sky-500/12 border border-sky-400/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-sky-100">
                      Export paused at {pausedCheckpoint.percent}% · {pausedCheckpoint.currentFrame}/{pausedCheckpoint.totalFrames} frames
                    </div>
                    <p className="text-[11px] text-slate-300 mt-0.5">
                      Resume directly from the saved server checkpoint without restarting.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleResumeCheckpoint}
                      className="glow-btn-prism px-3.5 py-1.5 text-xs font-semibold text-white rounded-lg flex items-center gap-1.5"
                    >
                      <Play className="w-3 h-3" aria-hidden="true" />
                      <span>Resume</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDiscardCheckpoint}
                      className="glow-btn px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.04] border border-white/[0.1] rounded-lg"
                    >
                      Discard
                    </button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}

              {!hasExportableClips && (
                <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200">
                  Add at least one clip to the timeline before exporting.
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-[1.2fr_1fr] gap-5">
                {/* LEFT COLUMN: Fast Presets + Encoding Controls */}
                <div className="space-y-4 min-w-0">
                  {/* One-Click Speed Profiles */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Quick Profiles
                      </span>
                      <span className="text-[10.5px] font-mono text-teal-300">
                        Ultrafast H.264
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {QUICK_PRESETS.map((preset) => {
                        const isActive = activePresetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => applyQuickPreset(preset)}
                            className={`glow-btn text-left px-3 py-2.5 rounded-xl border transition-colors ${
                              isActive
                                ? 'bg-teal-500/16 border-teal-400/55 text-white'
                                : 'bg-[#070A11] border-white/[0.08] text-slate-300 hover:text-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-semibold truncate">{preset.label}</span>
                              {preset.id === 'turbo' && (
                                <Zap
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    isActive ? 'text-teal-300' : 'text-amber-400'
                                  }`}
                                  aria-hidden="true"
                                />
                              )}
                              {preset.id === 'master-4k' && (
                                <Sparkles
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    isActive ? 'text-teal-300' : 'text-sky-400'
                                  }`}
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                            <div className="text-[10.5px] font-mono text-slate-400 mt-0.5 truncate">
                              {preset.hint}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Resolution + FPS */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-medium text-slate-400">
                        Resolution
                      </label>
                      <div className="grid grid-cols-3 gap-1 p-1 bg-[#070A11] rounded-lg border border-white/[0.08]">
                        {(['720p', '1080p', '4k'] as const).map((res) => (
                          <button
                            key={res}
                            type="button"
                            onClick={() => {
                              const nextBitrate = customBitrateMode
                                ? settings.bitrateMbps
                                : getDefaultBitrateMbps(res);
                              if (!customBitrateMode && nextBitrate !== undefined) {
                                setBitrateDraft(String(nextBitrate));
                              }
                              setSettings((s) => ({
                                ...s,
                                resolution: res,
                                bitrateMbps: customBitrateMode
                                  ? s.bitrateMbps
                                  : getDefaultBitrateMbps(res),
                              }));
                            }}
                            className={`glow-btn py-1.5 text-[11px] font-mono font-semibold uppercase rounded-md border ${
                              settings.resolution === res
                                ? 'bg-teal-500/20 text-teal-200 border-teal-400/45'
                                : 'text-slate-400 border-transparent hover:text-white'
                            }`}
                          >
                            {res}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-medium text-slate-400">
                        Frame Rate
                      </label>
                      <div className="grid grid-cols-3 gap-1 p-1 bg-[#070A11] rounded-lg border border-white/[0.08]">
                        {([24, 30, 60] as const).map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => setSettings((s) => ({ ...s, fps: rate }))}
                            className={`glow-btn py-1.5 text-[11px] font-mono font-semibold rounded-md border ${
                              settings.fps === rate
                                ? 'bg-teal-500/20 text-teal-200 border-teal-400/45'
                                : 'text-slate-400 border-transparent hover:text-white'
                            }`}
                          >
                            {rate}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Bitrate Control */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-[11px] font-medium text-slate-400">
                        Video Bitrate
                      </label>
                      <span className="text-[11px] font-mono font-semibold text-teal-300">
                        {activeBitrateMbps} Mbps
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1 p-1 bg-[#070A11] rounded-lg border border-white/[0.08]">
                      {BITRATE_PRESETS.map((mbps) => {
                        const isSelected = !customBitrateMode && activeBitrateMbps === mbps;
                        return (
                          <button
                            key={mbps}
                            type="button"
                            onClick={() => {
                              setCustomBitrateMode(false);
                              setBitrateDraft(String(mbps));
                              setSettings((s) => ({ ...s, bitrateMbps: mbps }));
                            }}
                            className={`glow-btn py-1.5 text-[11px] font-mono font-semibold rounded-md border ${
                              isSelected
                                ? 'bg-teal-500/20 text-teal-200 border-teal-400/45'
                                : 'text-slate-400 border-transparent hover:text-white'
                            }`}
                          >
                            {mbps}M
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="custom-bitrate-mbps"
                        className="text-[11px] text-slate-400 shrink-0"
                      >
                        Custom Mbps
                      </label>
                      <input
                        id="custom-bitrate-mbps"
                        type="number"
                        min={1}
                        max={80}
                        step={1}
                        value={bitrateDraft}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setBitrateDraft(raw);
                          setCustomBitrateMode(true);
                          if (raw.trim() === '') return;
                          const val = Number(raw);
                          if (Number.isFinite(val) && val > 0) {
                            setSettings((s) => ({
                              ...s,
                              bitrateMbps: Math.max(1, Math.min(80, Math.round(val))),
                            }));
                          }
                        }}
                        onBlur={() => {
                          const parsed = Number(bitrateDraft);
                          const clamped =
                            bitrateDraft.trim() !== '' && Number.isFinite(parsed)
                              ? Math.max(1, Math.min(80, Math.round(parsed)))
                              : activeBitrateMbps;
                          setBitrateDraft(String(clamped));
                          setSettings((s) => ({ ...s, bitrateMbps: clamped }));
                        }}
                        className="w-20 px-2.5 py-1 text-xs font-mono text-white bg-[#070A11] border border-white/[0.1] rounded-md focus:outline-none focus:border-teal-400"
                      />
                      <span className="text-[10.5px] text-slate-500">1 – 80 Mbps</span>
                    </div>
                  </div>
                </div>

                {/* RIGHT COLUMN: Spec Summary, Pre-Render Cache & Save Destination */}
                <div className="space-y-3.5 min-w-0">
                  {/* Output Specification Card */}
                  <div className="p-3.5 rounded-xl bg-[#070A11] border border-white/[0.08] space-y-2.5">
                    <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <Gauge className="w-3.5 h-3.5 text-teal-400" aria-hidden="true" />
                      <span>Output Summary</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="bg-[#0C101A] border border-white/[0.06] rounded-lg px-2.5 py-2">
                        <div className="text-[10px] text-slate-500">Format</div>
                        <div className="font-mono font-semibold text-slate-100 mt-0.5">MP4 · H.264</div>
                      </div>
                      <div className="bg-[#0C101A] border border-white/[0.06] rounded-lg px-2.5 py-2">
                        <div className="text-[10px] text-slate-500">Frames</div>
                        <div className="font-mono font-semibold text-slate-100 mt-0.5">
                          {totalFramesEstimate.toLocaleString()}
                        </div>
                      </div>
                      <div className="bg-[#0C101A] border border-white/[0.06] rounded-lg px-2.5 py-2">
                        <div className="text-[10px] text-slate-500">Duration</div>
                        <div className="font-mono font-semibold text-slate-100 mt-0.5">
                          {formatShortTime(totalDuration)}
                        </div>
                      </div>
                      <div className="bg-[#0C101A] border border-white/[0.06] rounded-lg px-2.5 py-2">
                        <div className="text-[10px] text-slate-500">Est. Size</div>
                        <div className="font-mono font-semibold text-teal-300 mt-0.5">
                          {hasExportableClips ? `~${formatBytes(estimatedOutputBytes)}` : '—'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Turbo Pre-Render Cache Card */}
                  <div className="p-3.5 rounded-xl bg-[#070A11] border border-white/[0.08] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                        {prerenderStatus?.state === 'rendering' ? (
                          <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" aria-hidden="true" />
                        ) : (
                          <Cpu
                            className={`w-3.5 h-3.5 ${
                              prerenderStatus?.state === 'ready' ? 'text-emerald-400' : 'text-sky-400'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                        <span>Turbo Pre-Render</span>
                      </span>
                      {onManualRender && hasExportableClips && (
                        <button
                          type="button"
                          onClick={onManualRender}
                          className="glow-btn px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-sky-300 hover:text-white shrink-0"
                        >
                          {prerenderStatus?.state === 'rendering'
                            ? 'Stop'
                            : prerenderStatus?.state === 'ready'
                            ? 'Re-Render'
                            : 'Pre-Render Now'}
                        </button>
                      )}
                    </div>

                    {prerenderStatus && prerenderStatus.totalItems > 0 && prerenderStatus.state !== 'idle' ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[10.5px]">
                          <span className="text-slate-400 truncate">
                            {prerenderStatus.state === 'ready'
                              ? 'Cached & ready for fast export'
                              : prerenderStatus.label || 'Pre-rendering...'}
                          </span>
                          <span
                            className={`font-mono font-semibold shrink-0 ${
                              prerenderStatus.state === 'ready' ? 'text-emerald-300' : 'text-sky-300'
                            }`}
                          >
                            {prerenderStatus.percent}%
                          </span>
                        </div>
                        <div className="h-1.5 bg-[#0C101A] rounded-full overflow-hidden border border-white/[0.06]">
                          <div
                            className={`h-full transition-[width] duration-200 ${
                              prerenderStatus.state === 'ready' ? 'bg-emerald-400' : 'bg-sky-400'
                            }`}
                            style={{ width: `${prerenderStatus.percent}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400">
                        Pipelined cache speeds up overlays &amp; effects before encoding starts.
                      </p>
                    )}
                  </div>

                  {/* Save Destination Card */}
                  <div className="p-3.5 rounded-xl bg-[#070A11] border border-white/[0.08] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="export-output-filename"
                        className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200"
                      >
                        <HardDrive className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                        <span>Save Location</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleChooseOutputFolder()}
                        className="glow-btn flex items-center gap-1 px-2 py-0.5 text-[10.5px] font-medium text-sky-300 hover:text-white bg-sky-500/10 border border-sky-400/25 rounded-md shrink-0"
                      >
                        <FolderOutput className="w-3 h-3" aria-hidden="true" />
                        <span>{saveDestination.folderName ? 'Change' : 'Folder...'}</span>
                      </button>
                    </div>

                    <input
                      id="export-output-filename"
                      type="text"
                      value={outputFileName}
                      onChange={(e) => setOutputFileName(e.target.value)}
                      onBlur={() => setOutputFileName((prev) => buildSafeMp4FileName(prev))}
                      placeholder="video_export.mp4"
                      className="w-full px-2.5 py-1.5 text-xs font-mono text-white bg-[#0C101A] border border-white/[0.1] rounded-md focus:outline-none focus:border-teal-400"
                    />

                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-400">
                      <span className="flex items-center gap-1.5 truncate">
                        <FolderOpen className="w-3 h-3 text-teal-400 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {saveDestination.mode === 'folder' && saveDestination.folderName
                            ? saveDestination.folderName
                            : saveDestination.mode === 'file' && saveDestination.fileHandle
                            ? saveDestination.fileHandle.name
                            : 'Browser Downloads (or pick folder)'}
                        </span>
                      </span>
                      {saveDestination.mode !== 'default' && (
                        <button
                          type="button"
                          onClick={() => {
                            saveDestinationRef.current = DEFAULT_DESTINATION;
                            setSaveDestination(DEFAULT_DESTINATION);
                          }}
                          className="text-slate-400 hover:text-white underline shrink-0"
                        >
                          Reset
                        </button>
                      )}
                    </div>

                    {pickerNotice && (
                      <p className="text-[10.5px] text-amber-200/90 bg-amber-500/10 border border-amber-400/25 rounded-md px-2.5 py-1.5">
                        {pickerNotice}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* LIVE EXPORT DASHBOARD */}
          {isExporting && progress && (
            <div className="space-y-5 max-w-2xl mx-auto py-2">
              {resumedBanner && (
                <div className="px-3 py-2 rounded-lg bg-sky-500/12 border border-sky-400/30 text-[11px] text-sky-200">
                  Resumed export from saved checkpoint
                </div>
              )}

              <div className="p-4 rounded-xl bg-[#070A11] border border-white/[0.08] space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Loader2 className="w-4 h-4 text-teal-400 animate-spin shrink-0" aria-hidden="true" />
                    <span className="text-sm font-medium text-slate-100 truncate">
                      {progress.stageLabel ||
                        (progress.phase === 'preparing'
                          ? 'Preparing media assets...'
                          : progress.phase === 'audio'
                          ? 'Mixing audio tracks...'
                          : progress.phase === 'muxing'
                          ? 'Finalizing MP4 container...'
                          : 'Encoding video with Turbo H.264...')}
                    </span>
                  </div>
                  <span className="font-mono text-lg font-bold text-teal-300 tabular-nums shrink-0">
                    {progress.percent}%
                  </span>
                </div>

                <div className="h-2.5 bg-[#0C101A] rounded-full overflow-hidden border border-white/[0.08]">
                  <div
                    className="h-full bg-teal-400 transition-[width] duration-150 rounded-full"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-[#070A11] border border-white/[0.08] rounded-xl px-3 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Speed</div>
                  <div className="text-sm font-mono font-semibold text-emerald-300 mt-1">
                    {progress.fpsSpeed > 0
                      ? `${Math.round(progress.fpsSpeed)} fps`
                      : progress.uploadMbps && progress.uploadMbps > 0
                      ? `${progress.uploadMbps.toFixed(1)} MB/s`
                      : 'Starting'}
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-400 mt-0.5">
                    {progress.realtimeFactor > 0
                      ? `${progress.realtimeFactor.toFixed(1)}x realtime`
                      : progress.phase === 'preparing'
                      ? 'Uploading'
                      : 'Warming up'}
                  </div>
                </div>

                <div className="bg-[#070A11] border border-white/[0.08] rounded-xl px-3 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Frames</div>
                  <div className="text-sm font-mono font-semibold text-white mt-1">
                    {progress.currentFrame.toLocaleString()}
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-400 mt-0.5">
                    of {progress.totalFrames.toLocaleString()}
                  </div>
                </div>

                <div className="bg-[#070A11] border border-white/[0.08] rounded-xl px-3 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Elapsed</div>
                  <div className="text-sm font-mono font-semibold text-sky-200 mt-1">
                    {(Math.max(liveElapsedMs, progress.elapsedMs) / 1000).toFixed(1)}s
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-400 mt-0.5">
                    {progress.etaSeconds && progress.etaSeconds > 0
                      ? `~${formatShortTime(progress.etaSeconds)} left`
                      : 'Estimating'}
                  </div>
                </div>

                <div className="bg-[#070A11] border border-white/[0.08] rounded-xl px-3 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Output</div>
                  <div className="text-sm font-mono font-semibold text-slate-100 mt-1">
                    {progress.outputBytes && progress.outputBytes > 0
                      ? formatBytes(progress.outputBytes)
                      : 'Pending'}
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-400 mt-0.5">
                    {progress.bitrateKbps && progress.bitrateKbps > 0
                      ? `${(progress.bitrateKbps / 1000).toFixed(1)} Mbps`
                      : `${activeBitrateMbps}M target`}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* COMPLETED EXPORT RESULT */}
          {result && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-emerald-500/12 border border-emerald-400/35 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-300 text-sm font-semibold min-w-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    Exported in {(result.renderTimeMs / 1000).toFixed(2)}s ({result.realtimeFactor.toFixed(1)}x realtime)
                  </span>
                </div>
                <span className="text-[11px] font-mono text-sky-200 bg-[#070A11] border border-sky-400/30 px-2.5 py-0.5 rounded-md max-w-[240px] truncate shrink-0">
                  {savedTargetLabel}
                </span>
              </div>

              <div className="w-full rounded-xl overflow-hidden bg-black border border-white/[0.12] shadow-xl">
                <video
                  src={result.url}
                  controls
                  playsInline
                  className="w-full max-h-72 mx-auto"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 font-mono bg-[#070A11] border border-white/[0.08] rounded-xl px-3.5 py-2.5">
                <span className="truncate">{result.codecLabel}</span>
                <span className="shrink-0">
                  {result.frameCount.toLocaleString()} frames · {formatBytes(result.fileSizeBytes)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Creator Extras Strip: Range Toggle, WAV Audio Mixdown, SRT Subtitles, YouTube Chapters */}
        {!isExporting && (
          <div className="px-4 py-2 bg-[#090D16] border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              {hasValidWorkArea && (
                <div className="inline-flex rounded-md overflow-hidden border border-amber-400/35 bg-black/40 text-[10px] font-medium shrink-0">
                  <button
                    type="button"
                    onClick={() => setExportRangeMode('full')}
                    className={`px-2 h-6 transition-colors ${
                      exportRangeMode === 'full'
                        ? 'bg-amber-500/25 text-amber-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Full
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportRangeMode('work-area')}
                    title={`Export only In → Out range (${formatShortTime(activeWorkStart)} – ${formatShortTime(activeWorkEnd)})`}
                    className={`px-2 h-6 transition-colors border-l border-amber-400/25 ${
                      exportRangeMode === 'work-area'
                        ? 'bg-amber-500/25 text-amber-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    In–Out ({formatShortTime(activeWorkEnd - activeWorkStart)})
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={isExportingWav || effectiveDuration <= 0}
                onClick={async () => {
                  setIsExportingWav(true);
                  setExtrasNotice(null);
                  try {
                    const blob = await renderTimelineAudioWavBlob(
                      effectiveClips,
                      assets,
                      effectiveDuration,
                      trackSettings
                    );
                    const safeBase = (projectName || 'audio').replace(/[^\w\- ]+/g, '').trim() || 'audio';
                    triggerBlobDownload(blob, `${safeBase}${isWorkAreaExport ? '-clip' : ''}.wav`);
                    setExtrasNotice(`Downloaded ${safeBase}${isWorkAreaExport ? '-clip' : ''}.wav (48kHz Stereo)`);
                  } catch {
                    setExtrasNotice('Could not export WAV audio mix.');
                  } finally {
                    setIsExportingWav(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-md border border-emerald-400/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-[10.5px] font-medium text-emerald-200 disabled:opacity-40 transition-colors"
                title="Export full timeline audio mix with EQ, fades & volume as 48kHz stereo WAV"
              >
                {isExportingWav ? (
                  <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Music className="w-3 h-3" aria-hidden="true" />
                )}
                <span>{isExportingWav ? 'Rendering WAV...' : 'Audio Only (.WAV)'}</span>
              </button>

              {(() => {
                const { srt, cueCount } = buildSrtFromTimelineClips(effectiveClips);
                return (
                  <button
                    type="button"
                    disabled={cueCount === 0}
                    onClick={() => {
                      const safeBase = (projectName || 'captions').replace(/[^\w\- ]+/g, '').trim() || 'captions';
                      triggerBlobDownload(
                        new Blob([srt], { type: 'text/plain;charset=utf-8' }),
                        `${safeBase}.srt`
                      );
                      setExtrasNotice(`Downloaded ${cueCount} caption cues (.SRT)`);
                    }}
                    className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-md border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/20 text-[10.5px] font-medium text-sky-200 disabled:opacity-35 transition-colors"
                    title={cueCount > 0 ? `Download ${cueCount} captions as .SRT subtitle file` : 'No caption clips on timeline'}
                  >
                    <FileText className="w-3 h-3" aria-hidden="true" />
                    <span>Subtitles (.SRT){cueCount > 0 ? ` · ${cueCount}` : ''}</span>
                  </button>
                );
              })()}

              <button
                type="button"
                onClick={async () => {
                  const text = formatYouTubeChapters(markers, totalDuration);
                  try {
                    await navigator.clipboard.writeText(text);
                    setChaptersCopied(true);
                    setExtrasNotice(`Copied ${text.split('\n').length} YouTube chapters to clipboard`);
                    window.setTimeout(() => setChaptersCopied(false), 1800);
                  } catch {
                    const safeBase = (projectName || 'chapters').replace(/[^\w\- ]+/g, '').trim() || 'chapters';
                    triggerBlobDownload(
                      new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' }),
                      `${safeBase}-chapters.txt`
                    );
                    setExtrasNotice('Downloaded YouTube chapters (.txt)');
                  }
                }}
                className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-md border border-amber-400/30 bg-amber-500/10 hover:bg-amber-500/20 text-[10.5px] font-medium text-amber-200 transition-colors"
                title="Copy YouTube chapter timestamps generated from timeline markers"
              >
                {chaptersCopied ? (
                  <Check className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <Copy className="w-3 h-3" aria-hidden="true" />
                )}
                <span>{chaptersCopied ? 'Chapters Copied' : `YouTube Chapters${markers.length > 0 ? ` · ${markers.length}` : ''}`}</span>
              </button>
            </div>
            {extrasNotice && (
              <span className="text-[10px] font-medium text-emerald-300 truncate">
                {extrasNotice}
              </span>
            )}
          </div>
        )}

        {/* Footer Actions */}
        <div className="px-4 py-2.5 bg-[#070A11] border-t border-white/[0.08] flex flex-nowrap items-center justify-between gap-2 shrink-0 overflow-x-auto no-scrollbar">
          <span className="hidden sm:inline text-[10.5px] font-mono text-slate-500 truncate">
            {!isExporting && !result
              ? `Output: ${buildSafeMp4FileName(outputFileName)}`
              : isExporting
              ? 'Keep tab open for live progress & auto-save'
              : result?.fileName ?? ''}
          </span>

          <div className="flex flex-nowrap items-center justify-end gap-1.5 ml-auto shrink-0">
            {!isExporting && !result && (
              <>
                <button
                  type="button"
                  onClick={handleClose}
                  className="glow-btn h-7 px-2.5 text-[11px] font-medium text-slate-300 hover:text-white bg-white/[0.04] rounded-md border border-white/[0.08] whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!hasExportableClips}
                  onClick={() => void handleExportButtonClick()}
                  className={`glow-btn-prism h-7 flex items-center gap-1.5 px-3 text-[11px] font-semibold text-white rounded-md whitespace-nowrap ${
                    !hasExportableClips ? 'opacity-45 cursor-not-allowed pointer-events-none' : ''
                  }`}
                >
                  <Film className="w-3 h-3" aria-hidden="true" />
                  <span>Start Fast Export</span>
                </button>
              </>
            )}

            {isExporting && (
              <button
                type="button"
                onClick={handleCancel}
                className="glow-btn h-7 px-3 text-[11px] font-medium text-rose-300 hover:text-white bg-rose-500/15 border border-rose-500/35 rounded-md whitespace-nowrap"
              >
                Cancel Export
              </button>
            )}

            {result && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (result.url) URL.revokeObjectURL(result.url);
                    setResult(null);
                    setProgress(null);
                  }}
                  className="glow-btn h-7 flex items-center gap-1 px-2.5 text-[11px] font-medium text-slate-300 hover:text-white bg-white/[0.04] border border-white/[0.08] rounded-md whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Export Again</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveResultToFolder()}
                  className="glow-btn h-7 flex items-center gap-1 px-2.5 text-[11px] font-medium text-sky-300 hover:text-white bg-sky-500/10 border border-sky-400/25 rounded-md whitespace-nowrap"
                >
                  <FolderOutput className="w-3 h-3" aria-hidden="true" />
                  <span>Save Folder</span>
                </button>
                <a
                  href={result.url}
                  download={result.fileName}
                  className="glow-btn-prism h-7 flex items-center gap-1 px-3 text-[11px] font-semibold text-white rounded-md whitespace-nowrap"
                >
                  <Download className="w-3 h-3" aria-hidden="true" />
                  <span>Download {result.fileName.endsWith('.mp4') ? 'MP4' : 'WebM'}</span>
                </a>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
