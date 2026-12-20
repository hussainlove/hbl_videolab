import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Film, FolderOpen, FolderOutput, X } from 'lucide-react';
import {
  AspectRatio,
  ExportResult,
  ExportSettings,
  MediaAsset,
  RenderProgress,
  TimelineClip,
  TrackId,
  TrackSettingsMap,
} from '../types/editor';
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
  onRenderingChange?: (rendering: boolean) => void;
  prerenderStatus?: DirectPrerenderStatus;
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

const DEFAULT_DESTINATION: ExportSaveDestination = {
  mode: 'default',
  folderName: '',
  dirHandle: null,
  fileHandle: null,
};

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
  onRenderingChange,
  prerenderStatus,
  resumeJob,
  onResumeConsumed,
}: ExportModalProps) {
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
    setOutputFileName((prev) => prev.trim() ? prev : buildSafeMp4FileName(projectName));
    setPickerNotice(null);
    if (resumeJob) {
      const jobSettings: ExportSettings = {
        ...resumeJob.settings,
        format: 'mp4',
        quality: 'fast',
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
      quality: 'fast',
      fps: defaultFps,
      bitrateMbps: prev.bitrateMbps ?? getDefaultBitrateMbps(prev.resolution),
    }));
    setProgress(null);
    setErrorMsg(null);
    setResumedBanner(false);
    // Keep any existing paused checkpoint visible when reopening the modal without a new resumeJob
    setResult((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, [isOpen, defaultFps, resumeJob, projectName]);

  useEffect(() => {
    isUnmountingRef.current = false;
    return () => {
      // Never cancel server job or mark user-cancelled on component unmount/reload;
      // only abort local client polling/fetch handles cleanly.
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
    }, 250);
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
      quality: 'fast',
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

  const dims = computeExportDimensions(aspectRatio, settings.resolution);
  const activeBitrateMbps = settings.bitrateMbps ?? getDefaultBitrateMbps(settings.resolution);
  const hasExportableClips = clips.length > 0 && totalDuration > 0;
  const estimatedOutputBytes = Math.round(
    Math.max(0, totalDuration) * ((activeBitrateMbps * 1_000_000) / 8 + 24_000)
  );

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
        // Instant (<180ms) AbortError or SecurityError means browser/iframe blocked the picker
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
        'Direct folder picker is blocked inside embedded preview; video will save automatically via browser Downloads.'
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
      // Refresh writable handle for the latest filename right inside user click gesture
      try {
        const fileHandle = await currentDest.dirHandle.getFileHandle(cleanName, { create: true });
        const refreshedDest: ExportSaveDestination = {
          ...currentDest,
          fileHandle,
        };
        saveDestinationRef.current = refreshedDest;
        setSaveDestination(refreshedDest);
      } catch {
        // Folder permission lapsed — fall back or re-prompt cleanly
        const outcome = await pickExportDestination(cleanName);
        if (outcome === 'cancelled') {
          skippedFolderPromptRef.current = true;
          saveDestinationRef.current = DEFAULT_DESTINATION;
          setSaveDestination(DEFAULT_DESTINATION);
          setPickerNotice(
            'Folder access cancelled — click Export Video again to save to browser Downloads, or choose another folder.'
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
            'Folder selection cancelled — click Export Video again to save directly to Downloads, or pick a folder above.'
          );
          return;
        }
        if (outcome === 'blocked') {
          setPickerNotice(
            'Folder picker is restricted inside embedded preview; saving directly to browser Downloads.'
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
      quality: 'fast',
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
      currentFrame: 0,
      totalFrames: initialTotalFrames,
      percent: 1,
      elapsedMs: 0,
      fpsSpeed: 0,
      realtimeFactor: 0,
      stageLabel: resumeServerJobId ? 'Resuming export from checkpoint...' : 'Starting export...',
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

    const runFreshDirectExport = async () =>
      await exportProjectDirect({
        projectName,
        aspectRatio,
        clips,
        assets,
        settings: activeSettings,
        hiddenTracks: trackSettings
          ? Object.fromEntries(Object.entries(trackSettings).map(([k, v]) => [k, v.hidden]))
          : undefined,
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
            onProgress: handleProgress,
          });
        } catch (resumeErr) {
          if (userCancelledRef.current || controller.signal.aborted) {
            throw resumeErr;
          }
          if (resumeErr instanceof ExportJobNotFoundError) {
            // Reloaded before server FFmpeg started (e.g. during upload): restart smoothly from 0%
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
                'Export connection was interrupted by a temporary server page. Please retry.'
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
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
      <div className="w-full max-w-md max-h-[92dvh] bg-[#141821] border border-white/[0.1] rounded-xl overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.08] flex items-center justify-between shrink-0">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Direct Export
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono">
              {dims.width} × {dims.height} · {formatShortTime(totalDuration)} · MP4
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isExporting}
            className={`glow-btn p-1.5 rounded-lg border border-transparent ${
              isExporting
                ? 'text-slate-600 opacity-40 cursor-not-allowed'
                : 'text-slate-400 hover:text-white'
            }`}
            title={isExporting ? 'Use Cancel Export to stop' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto studio-scroll min-h-0">
          {/* Streamlined Direct Export Configuration */}
          {!isExporting && !result && (
            <>
              {pausedCheckpoint && (
                <div className="p-3 rounded-lg bg-sky-500/12 border border-sky-400/35 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-sky-100 font-medium">
                      Export paused at {pausedCheckpoint.percent}%
                    </span>
                    <span className="font-mono text-[11px] text-sky-300 shrink-0">
                      {pausedCheckpoint.currentFrame}/{pausedCheckpoint.totalFrames} frames
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Saved progress is ready. Resume to continue from where it stopped without restarting.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResumeCheckpoint}
                      className="glow-btn-prism px-3 py-1.5 text-xs font-semibold text-white rounded-md"
                    >
                      Resume Export
                    </button>
                    <button
                      type="button"
                      onClick={handleDiscardCheckpoint}
                      className="glow-btn px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.04] border border-white/[0.1] rounded-md"
                    >
                      Discard
                    </button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}

              {!hasExportableClips && (
                <div className="p-3 rounded-lg bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200">
                  Add at least one clip to the timeline before exporting.
                </div>
              )}

              {prerenderStatus && prerenderStatus.totalItems > 0 && prerenderStatus.state !== 'idle' && (
                <div className="p-2.5 rounded-lg bg-[#0B0D11] border border-white/[0.08] space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-300 truncate">
                      {prerenderStatus.state === 'ready'
                        ? 'Timeline pre-rendered & cached for fast export'
                        : prerenderStatus.label || 'Auto pre-rendering timeline...'}
                    </span>
                    <span
                      className={`font-mono font-semibold shrink-0 ${
                        prerenderStatus.state === 'ready' ? 'text-emerald-300' : 'text-sky-300'
                      }`}
                    >
                      {prerenderStatus.percent}%
                    </span>
                  </div>
                  <div className="h-1 bg-white/[0.06] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-[width] duration-200 ${
                        prerenderStatus.state === 'ready' ? 'bg-emerald-400' : 'bg-sky-400'
                      }`}
                      style={{ width: `${prerenderStatus.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {/* 1. FPS */}
              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">Frame Rate (FPS)</label>
                <div className="grid grid-cols-3 gap-1 p-1 bg-[#0B0D11] rounded-lg border border-white/[0.06]">
                  {([24, 30, 60] as const).map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => setSettings((s) => ({ ...s, fps: rate }))}
                      className={`glow-btn py-2 text-xs font-mono rounded-md border border-transparent ${
                        settings.fps === rate
                          ? 'bg-[#1D2330] text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {rate} FPS
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. Resolution */}
              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">Resolution</label>
                <div className="grid grid-cols-3 gap-1 p-1 bg-[#0B0D11] rounded-lg border border-white/[0.06]">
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
                          bitrateMbps: customBitrateMode ? s.bitrateMbps : getDefaultBitrateMbps(res),
                        }));
                      }}
                      className={`glow-btn py-2 text-xs font-mono uppercase rounded-md border border-transparent ${
                        settings.resolution === res
                          ? 'bg-[#1D2330] text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {res}
                    </button>
                  ))}
                </div>
              </div>

              {/* 3. Bitrate */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs text-slate-400">Bitrate (Mbps)</label>
                  <span className="text-[11px] font-mono text-sky-300">
                    {activeBitrateMbps} Mbps{hasExportableClips ? ` · ~${formatBytes(estimatedOutputBytes)}` : ''}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 bg-[#0B0D11] rounded-lg border border-white/[0.06]">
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
                        className={`glow-btn py-2 text-xs font-mono rounded-md border border-transparent ${
                          isSelected
                            ? 'bg-[#1D2330] text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {mbps} Mbps
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 pt-0.5">
                  <label
                    htmlFor="custom-bitrate-mbps"
                    className="text-[11px] text-slate-400 shrink-0"
                  >
                    Custom Mbps:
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
                    className="w-24 px-2.5 py-1.5 text-xs font-mono text-white bg-[#0B0D11] border border-white/[0.09] rounded-md focus:outline-none focus:border-sky-400"
                  />
                  <span className="text-[11px] text-slate-500">1 – 80 Mbps</span>
                </div>
              </div>

              {/* 4. Save Location & Output Filename */}
              <div className="space-y-2 pt-1 border-t border-white/[0.07]">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="export-output-filename" className="block text-xs text-slate-400">
                    Save Location &amp; File Name
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleChooseOutputFolder()}
                    className="glow-btn flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:text-white bg-sky-500/10 border border-sky-400/25 rounded-md shrink-0"
                  >
                    <FolderOutput className="w-3 h-3" />
                    <span>
                      {saveDestination.folderName ? 'Change Folder' : 'Choose Folder...'}
                    </span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    id="export-output-filename"
                    type="text"
                    value={outputFileName}
                    onChange={(e) => setOutputFileName(e.target.value)}
                    onBlur={() => setOutputFileName((prev) => buildSafeMp4FileName(prev))}
                    placeholder="video_export.mp4"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono text-white bg-[#0B0D11] border border-white/[0.09] rounded-md focus:outline-none focus:border-sky-400"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="flex items-center gap-1.5 truncate">
                    <FolderOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span className="truncate">
                      {saveDestination.mode === 'folder' && saveDestination.folderName
                        ? `Folder: ${saveDestination.folderName}`
                        : saveDestination.mode === 'file' && saveDestination.fileHandle
                        ? `Selected File: ${saveDestination.fileHandle.name}`
                        : 'Asks folder when exporting (or saves to Downloads)'}
                    </span>
                  </span>
                  {saveDestination.mode !== 'default' && (
                    <button
                      type="button"
                      onClick={() => {
                        saveDestinationRef.current = DEFAULT_DESTINATION;
                        setSaveDestination(DEFAULT_DESTINATION);
                      }}
                      className="text-slate-500 hover:text-slate-200 underline shrink-0"
                    >
                      Reset
                    </button>
                  )}
                </div>

                {pickerNotice && (
                  <p className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-400/25 rounded-md px-2.5 py-1.5">
                    {pickerNotice}
                  </p>
                )}
              </div>
            </>
          )}

          {/* Active Direct Export Progress */}
          {isExporting && progress && (
            <div className="space-y-3.5">
              {resumedBanner && (
                <div className="px-3 py-2 rounded-lg bg-sky-500/12 border border-sky-400/30 text-[11px] text-sky-200">
                  Resumed export after refresh
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="text-slate-200 font-medium truncate">
                    {progress.stageLabel ||
                      (progress.phase === 'preparing'
                        ? 'Preparing media assets...'
                        : progress.phase === 'audio'
                        ? 'Mixing audio tracks...'
                        : progress.phase === 'muxing'
                        ? 'Finalizing MP4 file...'
                        : 'Encoding video directly...')}
                  </span>
                  <span className="font-mono text-sky-300 font-semibold shrink-0">
                    {progress.percent}%
                  </span>
                </div>

                <div className="h-2 bg-[#0A0C10] rounded-full overflow-hidden border border-white/[0.07]">
                  <div
                    className="h-full bg-teal-400 transition-[width] duration-150"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="bg-[#0B0D11] border border-white/[0.07] rounded-lg px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Speed</div>
                  <div className="text-xs font-mono font-semibold text-emerald-300 mt-0.5">
                    {progress.fpsSpeed > 0
                      ? `${Math.round(progress.fpsSpeed)} fps`
                      : progress.uploadMbps && progress.uploadMbps > 0
                      ? `${progress.uploadMbps.toFixed(1)} MB/s`
                      : 'Starting...'}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                    {progress.realtimeFactor > 0
                      ? `${progress.realtimeFactor.toFixed(1)}x realtime`
                      : progress.phase === 'preparing'
                      ? 'Uploading'
                      : 'Warming up'}
                  </div>
                </div>

                <div className="bg-[#0B0D11] border border-white/[0.07] rounded-lg px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Frames</div>
                  <div className="text-xs font-mono font-semibold text-white mt-0.5">
                    {progress.currentFrame}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                    of {progress.totalFrames}
                  </div>
                </div>

                <div className="bg-[#0B0D11] border border-white/[0.07] rounded-lg px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Time</div>
                  <div className="text-xs font-mono font-semibold text-sky-200 mt-0.5">
                    {(Math.max(liveElapsedMs, progress.elapsedMs) / 1000).toFixed(1)}s
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                    {progress.etaSeconds && progress.etaSeconds > 0
                      ? `~${formatShortTime(progress.etaSeconds)} left`
                      : 'Elapsed'}
                  </div>
                </div>
              </div>

              {(Boolean(progress.outputBytes && progress.outputBytes > 0) ||
                Boolean(progress.bitrateKbps && progress.bitrateKbps > 0)) && (
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 px-0.5">
                  <span>
                    {progress.bitrateKbps && progress.bitrateKbps > 0
                      ? `Live Bitrate: ${(progress.bitrateKbps / 1000).toFixed(1)} Mbps`
                      : 'Live Output'}
                  </span>
                  <span>
                    {progress.outputBytes && progress.outputBytes > 0
                      ? formatBytes(progress.outputBytes)
                      : ''}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Completed Export Output */}
          {result && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 text-emerald-400 text-sm font-medium">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    Exported in {(result.renderTimeMs / 1000).toFixed(2)}s (
                    {result.realtimeFactor.toFixed(1)}x realtime)
                  </span>
                </div>
                <span className="text-[11px] font-mono text-sky-300 bg-sky-500/15 border border-sky-400/30 px-2 py-0.5 rounded max-w-[180px] truncate shrink-0">
                  {savedTargetLabel}
                </span>
              </div>

              <div className="w-full rounded-lg overflow-hidden bg-black border border-white/[0.1]">
                <video
                  src={result.url}
                  controls
                  playsInline
                  className="w-full max-h-56 mx-auto"
                />
              </div>

              <div className="flex items-center justify-between text-xs text-slate-400 font-mono">
                <span>{result.codecLabel}</span>
                <span>
                  {result.frameCount} frames · {formatBytes(result.fileSizeBytes)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-t border-white/[0.08] bg-[#10131A] flex flex-wrap items-center justify-end gap-2 sm:gap-3 shrink-0">
          {!isExporting && !result && (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="glow-btn px-4 py-2 text-xs font-medium text-slate-300 hover:text-white rounded-lg border border-transparent"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!hasExportableClips}
                onClick={() => void handleExportButtonClick()}
                className={`glow-btn-prism flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg ${
                  !hasExportableClips ? 'opacity-45 cursor-not-allowed pointer-events-none' : ''
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>Export Video</span>
              </button>
            </>
          )}

          {isExporting && (
            <button
              type="button"
              onClick={handleCancel}
              className="glow-btn px-4 py-2 text-xs font-medium text-rose-300 hover:text-white bg-rose-500/15 border border-rose-500/30 rounded-lg"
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
                className="glow-btn px-3 py-2 text-xs font-medium text-slate-300 hover:text-white rounded-lg border border-transparent"
              >
                Export Again
              </button>
              <button
                type="button"
                onClick={() => void handleSaveResultToFolder()}
                className="glow-btn flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-300 hover:text-white bg-sky-500/10 border border-sky-400/25 rounded-lg"
              >
                <FolderOutput className="w-3.5 h-3.5" />
                <span>Save to Folder...</span>
              </button>
              <a
                href={result.url}
                download={result.fileName}
                className="glow-btn-prism flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download {result.fileName.endsWith('.mp4') ? 'MP4' : 'WebM'}</span>
              </a>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

