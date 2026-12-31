import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  CheckCircle2,
  Download,
  FolderOpen,
  Loader2,
  Monitor,
  Sliders,
  X,
} from 'lucide-react';
import { CaptionStudioModal } from './components/CaptionStudioModal';
import { CustomMaskModal } from './components/CustomMaskModal';
import { ExportModal } from './components/ExportModal';
import { FamousFontsModal } from './components/FamousFontsModal';
import { HomePage } from './components/HomePage';
import { WelcomeSplash } from './components/WelcomeSplash';
import { Inspector } from './components/Inspector';
import { MediaBin } from './components/MediaBin';
import { PreviewCanvas } from './components/PreviewCanvas';
import { PropertiesModal } from './components/PropertiesModal';
import { SaveLocationModal } from './components/SaveLocationModal';
import { OfflineIndicator } from './components/PWAInstallButton';
import {
  TEXT_STUDIO_PRESETS,
  TextPresetSeed,
  TextStudioModal,
} from './components/TextStudioModal';
import { Timeline } from './components/Timeline';
import { TopBar } from './components/TopBar';
import {
  BUILTIN_MOTION_ASSETS,
  buildSampleProject,
  createDefaultClipProps,
  createStickerClip,
  createTitleClip,
} from './data/sampleProject';
import {
  ANIMATION_PRESETS,
  AnimationCategory,
  ASPECT_RATIO_DIMENSIONS,
  AspectRatio,
  buildPanZoomClipPatch,
  BUILTIN_FONT_FAMILIES,
  CAPTION_STYLE_PRESETS,
  ClipAnimationPreset,
  ContextPropertiesTarget,
  CustomFont,
  CustomMaskItem,
  DEFAULT_TRACK_SETTINGS,
  ExportSettings,
  FAMOUS_STICKERS,
  FILTER_PRESET_VALUES,
  findOrExpandTrackForSpan,
  FRAME_PRESETS,
  FramePreset,
  buildVisualEffectClipPatch,
  getExpectedTrackKindForAsset,
  getExpectedTrackKindForClip,
  getOrderedTracks,
  getTrackControl,
  getTrackIndex,
  getTrackKind,
  getTrackLayerRank,
  isAudioTrack,
  isVisualPayloadClip,
  KenBurnsPreset,
  makeTrackId,
  MASK_PRESETS,
  MaskShape,
  MediaAsset,
  moveTrackInOrder,
  resolveCompatiblePreferredTrack,
  SourcePreviewItem,
  SPEED_RAMP_PRESETS,
  SpeedRampPresetId,
  StickerPresetInfo,
  TextConfig,
  TimelineClip,
  TimelineMarker,
  TimelineMarkerColor,
  TITLE_AND_LOWER_THIRD_TEMPLATES,
  TitleTemplateItem,
  ToolContextId,
  TrackId,
  TrackKind,
  TrackSettingsMap,
  TransitionPreset,
  TransitionType,
  VISUAL_EFFECT_PRESETS,
  VisualEffectPreset,
} from './types/editor';
import {
  computeClockStep,
  isVideoElementBufferingOrSeeking,
  resolveVideoSyncAction,
  shouldTriggerVideoLoad,
  shouldUnlockIdleVideo,
} from './utils/playbackSync';
import { downloadGoogleFontVariants } from './utils/autoFonts';
import { downloadStockItemAsFile } from './utils/stockMedia';
import {
  computeAutoEnhanceColorFromRgba,
  computeNormalizedVolumePercent,
  connectAudioEqChain,
} from './utils/audioEq';
import {
  expandSelectionWithGroups,
  groupClipsByIds,
  ungroupClipsByIds,
} from './utils/clipGroups';
import { CommandPaletteAction, CommandPaletteModal } from './components/CommandPaletteModal';
import { KeyboardShortcutsModal } from './components/KeyboardShortcutsModal';
import {
  buildSrtFromTimelineClips,
  formatYouTubeChapters,
  triggerBlobDownload,
} from './utils/exportExtras';
import {
  computeExtendClipToPlayheadDuration,
  findAdjacentEditPoint,
  getClipIdsOnTrack,
  getClipIdsRelativeToPlayhead,
  splitClipsAtCutTimes,
} from './utils/timelineNav';
import { resolveEffectiveTrackMasks } from './utils/trackSolo';
import {
  decodeBase64AudioToPcm16k,
  detectAudioBeatsFromTimeline,
  detectOfflineSpeechSegments,
  extractStandaloneAudioFromVideoAsset,
  extractTimelineAudioForCaptioning,
  prepareCloudCaptionAudioSegments,
} from './utils/audioExtract';
import { transcribeAudioOfflineWhisper } from './utils/offlineSpeech';
import {
  AutoProMediaTarget,
  buildProStyleClipsPatch,
} from './utils/autoProStyle';
import {
  formatFriendlyNetworkError,
  safeReadResponseJson,
} from './utils/safeJson';
import {
  extractWaveformFromUrl,
  FAMOUS_SFX_CATALOG,
  synthesizeSfxTrack,
  FAMOUS_MUSIC_CATALOG,
  synthesizeMusicTrack,
} from './utils/audioSynth';
import {
  alignScriptLinesToAudioEnvelope,
  CaptionCue,
  closeCaptionGaps,
  closeShortCaptionGaps,
  exportClipsToAss,
  exportClipsToSrt,
  exportClipsToTxt,
  exportClipsToVtt,
  getYForCaptionPosition,
  parseSrtOrVtt,
  splitScriptIntoCaptionCues,
  splitScriptIntoNaturalPhrases,
} from './utils/captions';
import { detectTextLanguage, ensureScriptFontLoaded } from './utils/languageSupport';
import { subscribeCutoutUpdates } from './utils/aiCutoutEngine';
import {
  buildMotionTrackingClipPatch,
  captureSampleFrameRgba,
  computeReframedClipPatch,
  detectMediaSceneFocus,
  reframeTimelineClipsForAspectRatio,
  SampledSceneFocusFrame,
} from './utils/autoReframe';
import { LoadedMediaMap, renderFrameToContext } from './utils/compositor';
import {
  cloneCompoundChildren,
  collectCompoundThumbnailUrls,
  computeCompoundContentDuration,
  expandCompoundClips,
} from './utils/compoundClips';
import {
  getAllSavedEffectKeys,
  makeAnimationStorageKey,
  makeCaptionPresetStorageKey,
  makeFrameStorageKey,
  makeFxStorageKey,
  makeMaskStorageKey,
  makeTitleStorageKey,
  saveEffectKeyToDb,
  saveManyEffectKeysToDb,
} from './utils/effectsStorage';
import {
  deleteCustomFontFromDb,
  getAllSavedFonts,
  registerStoredFontRecord,
  saveCustomFontToDb,
} from './utils/fontStorage';
import { getAllSavedCustomMasks, saveCustomMaskToDb } from './utils/maskStorage';
import {
  deleteCustomTitleTemplateFromDb,
  loadCustomTitleTemplates,
  loadCustomTitleTemplatesAsync,
  saveCustomTitleTemplateToDb,
  saveCustomTitleTemplates,
} from './utils/titleTemplateStorage';
import {
  getAllSavedTransitionIds,
  saveTransitionToDb,
  TRANSITIONS_CATALOG,
} from './utils/transitionsStorage';
import {
  bootstrapProjectsFromDb,
  captureActivePreviewThumbnail,
  deleteProjectFromDb,
  downloadProjectRecordAsJson,
  duplicateProjectInDb,
  ensureHandleWritePermission,
  exportProjectJsonDownload,
  flushProjectBackupOnUnload,
  getLastLinkedFolderPathFromLocalStorage,
  getProjectFolderLinkFromLocalStorage,
  importProjectFileJsonToDb,
  importProjectFolderFilesToDb,
  linkProjectFolderInLocalStorage,
  listBackupFolderProjects,
  listProjectsFromDb,
  loadFileTargetFromDb,
  normalizeFolderPath,
  openProjectRecordFromDb,
  PersistedProjectState,
  ProjectFolderSaveProgress,
  renameProjectInDb,
  restoreProjectFromBackup,
  SaveDirectoryHandleLike,
  SaveFileHandleLike,
  saveFileTargetToDb,
  saveMediaBlobToDb,
  saveMediaBlobsToDb,
  saveProjectFolderBundle,
  saveProjectRecordToDb,
  serializeProjectFileJson,
  setCurrentProjectIdInDb,
  StoredProjectRecord,
  syncLinkedFolderLocalStorage,
  syncProjectBackupSafely,
  writeProjectBackupToDirectory,
  writeProjectToHandle,
} from './utils/projectStorage';
import {
  clearActiveExportJob,
  getActiveExportJob,
} from './utils/prerenderCache';
import {
  DirectPrerenderStatus,
  runDirectBackgroundPrerender,
} from './utils/directPrerender';
import { clamp, uid } from './utils/time';
import {
  AutoSyncCommandModal,
  AutoSyncExecutionPayload,
} from './components/AutoSyncCommandModal';

interface HistorySnapshot {
  clips: TimelineClip[];
}

const IMAGE_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg', 'avif', 'heic', 'heif', 'tif', 'tiff',
]);
const VIDEO_EXTENSIONS = new Set([
  'mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'flv', 'ts', 'mts', 'm2ts', 'wmv', '3gp', 'ogv', 'mpeg', 'mpg',
]);
const AUDIO_EXTENSIONS = new Set([
  'mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wma', 'amr', 'aiff', 'aif', 'caf',
]);

function classifyMediaFile(file: File): 'image' | 'video' | 'audio' | null {
  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/ogg') {
    return ext === 'ogv' ? 'video' : 'audio';
  }
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  return null;
}

function normalizeTrackSettings(
  raw?: Partial<TrackSettingsMap>,
  clips?: TimelineClip[],
  extraIds?: string[]
): TrackSettingsMap {
  const keys = new Set<string>(['T1', 'V1', 'A1']);
  if (raw) {
    for (const k of Object.keys(raw)) {
      if (/^[TVA]\d+$/.test(k)) keys.add(k);
    }
  }
  if (clips) {
    for (const c of clips) {
      if (c.track) keys.add(c.track);
    }
  }
  if (extraIds) {
    for (const id of extraIds) {
      if (/^[TVA]\d+$/.test(id)) keys.add(id);
    }
  }
  const out: TrackSettingsMap = {};
  for (const id of keys) {
    out[id] = {
      locked: Boolean(raw?.[id]?.locked),
      hidden: Boolean(raw?.[id]?.hidden),
      muted: Boolean(raw?.[id]?.muted),
      solo: Boolean(raw?.[id]?.solo),
    };
  }
  return out;
}

export default function App() {
  const [activeView, setActiveView] = useState<'home' | 'editor'>(() => {
    try {
      const savedView = localStorage.getItem('framecut_active_view');
      const savedProjId = localStorage.getItem('framecut_active_project_id');
      return savedView === 'editor' && savedProjId ? 'editor' : 'home';
    } catch {
      return 'home';
    }
  });
  const [showWelcome, setShowWelcome] = useState<boolean>(true);
  const [projects, setProjects] = useState<StoredProjectRecord[]>([]);
  const [isProjectsLoading, setIsProjectsLoading] = useState(true);
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  const [projectName, setProjectName] = useState('Untitled Sequence');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const aspectRatioRef = useRef<AspectRatio>(aspectRatio);
  aspectRatioRef.current = aspectRatio;
  const motionTrackGenRef = useRef(0);
  const [fps, setFps] = useState<24 | 30 | 60>(30);
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const assetsRef = useRef<MediaAsset[]>(assets);
  assetsRef.current = assets;
  const [clips, setClips] = useState<TimelineClip[]>([]);
  const clipsRef = useRef<TimelineClip[]>(clips);
  clipsRef.current = clips;
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const selectedClipIdsRef = useRef<string[]>(selectedClipIds);
  selectedClipIdsRef.current = selectedClipIds;
  const [selectedTrackId, setSelectedTrackId] = useState<TrackId | null>(null);
  const selectedTrackIdRef = useRef<TrackId | null>(selectedTrackId);
  selectedTrackIdRef.current = selectedTrackId;
  const copiedClipsRef = useRef<TimelineClip[]>([]);
  const [customFonts, setCustomFonts] = useState<CustomFont[]>([]);
  const [customMasks, setCustomMasks] = useState<CustomMaskItem[]>([]);
  const [customTitleTemplates, setCustomTitleTemplates] = useState<TitleTemplateItem[]>(() =>
    loadCustomTitleTemplates()
  );
  const [downloadedTransitionIds, setDownloadedTransitionIds] = useState<TransitionType[]>([]);
  const [downloadedEffectKeys, setDownloadedEffectKeys] = useState<string[]>([]);
  const [sourcePreviewItem, setSourcePreviewItem] = useState<SourcePreviewItem | null>(null);
  const handlePreviewAsset = useCallback((asset: MediaAsset) => {
    setIsPlaying(false);
    setSourcePreviewItem({ kind: 'asset', asset });
  }, []);
  const handlePreviewItem = useCallback((item: SourcePreviewItem) => {
    setIsPlaying(false);
    setSourcePreviewItem(item);
  }, []);
  useEffect(() => {
    if (!sourcePreviewItem) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest('[data-source-preview-keep="true"]')) {
        return;
      }
      setSourcePreviewItem(null);
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
  }, [sourcePreviewItem]);
  const [isFontLibraryOpen, setIsFontLibraryOpen] = useState(false);
  const [isCustomMaskModalOpen, setIsCustomMaskModalOpen] = useState(false);
  const [isCaptionStudioOpen, setIsCaptionStudioOpen] = useState(false);
  const [isAutoSyncCmdOpen, setIsAutoSyncCmdOpen] = useState(false);
  const [inspectorToolFocus, setInspectorToolFocus] = useState<{ query: string; nonce: number } | null>(null);
  const [isTextStudioOpen, setIsTextStudioOpen] = useState(false);
  const [textStudioSeed, setTextStudioSeed] = useState<TextPresetSeed | null>(null);
  const [propertiesTarget, setPropertiesTarget] = useState<ContextPropertiesTarget | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [timelineZoom, setTimelineZoom] = useState(68);
  const [extraTrackIds, setExtraTrackIds] = useState<string[]>([]);
  const extraTrackIdsRef = useRef<string[]>(extraTrackIds);
  extraTrackIdsRef.current = extraTrackIds;
  const [trackSettings, setTrackSettings] = useState<TrackSettingsMap>(() =>
    normalizeTrackSettings(DEFAULT_TRACK_SETTINGS)
  );
  const trackSettingsRef = useRef<TrackSettingsMap>(trackSettings);
  trackSettingsRef.current = trackSettings;
  const [trackOrder, setTrackOrder] = useState<TrackId[]>([]);
  const trackOrderRef = useRef<TrackId[]>(trackOrder);
  trackOrderRef.current = trackOrder;
  const orderedTrackIds = useMemo(
    () =>
      getOrderedTracks(clips, extraTrackIds, trackSettings, trackOrder).map((t) => t.id),
    [clips, extraTrackIds, trackSettings, trackOrder]
  );
  const effectiveTrackMasks = useMemo(
    () => resolveEffectiveTrackMasks(trackSettings, orderedTrackIds),
    [trackSettings, orderedTrackIds]
  );
  const effectiveTrackMasksRef = useRef(effectiveTrackMasks);
  effectiveTrackMasksRef.current = effectiveTrackMasks;
  const [markers, setMarkers] = useState<TimelineMarker[]>([]);
  const markersRef = useRef<TimelineMarker[]>(markers);
  markersRef.current = markers;
  const [isDetectingSilenceOrBeats, setIsDetectingSilenceOrBeats] = useState(false);
  const reversedAudioCacheRef = useRef<WeakMap<AudioBuffer, AudioBuffer>>(new WeakMap());
  const [copiedClipStyle, setCopiedClipStyle] = useState<Partial<TimelineClip> | null>(null);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const loopEnabledRef = useRef(loopEnabled);
  loopEnabledRef.current = loopEnabled;
  const [workAreaIn, setWorkAreaIn] = useState<number | null>(null);
  const workAreaInRef = useRef<number | null>(null);
  workAreaInRef.current = workAreaIn;
  const [workAreaOut, setWorkAreaOut] = useState<number | null>(null);
  const workAreaOutRef = useRef<number | null>(null);
  workAreaOutRef.current = workAreaOut;
  const [shuttleSpeed, setShuttleSpeed] = useState(1);
  const shuttleSpeedRef = useRef(1);
  shuttleSpeedRef.current = shuttleSpeed;
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isRecordingVoiceover, setIsRecordingVoiceover] = useState(false);
  const [voiceoverRecordSeconds, setVoiceoverRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceRecordChunksRef = useRef<Blob[]>([]);
  const voiceRecordTimerRef = useRef<number | null>(null);
  const voiceRecordStartTimeRef = useRef<number>(0);

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  useEffect(() => {
    if (isPlaying && sourcePreviewItem) {
      setSourcePreviewItem(null);
    }
  }, [isPlaying, sourcePreviewItem]);
  const [mobilePane, setMobilePane] = useState<'preview' | 'media' | 'inspector'>('preview');
  const [isMuted, setIsMuted] = useState(false);
  const [previewVolume, setPreviewVolume] = useState(100);
  const isMutedRef = useRef(false);
  isMutedRef.current = isMuted;
  const previewVolumeRef = useRef(100);
  previewVolumeRef.current = previewVolume;
  const lastNonZeroVolumeRef = useRef(100);
  const [previewScale, setPreviewScale] = useState<'auto' | 'half'>('auto');
  const [canvasEditMode, setCanvasEditMode] = useState<'transform' | 'crop' | 'freehand'>('transform');
  const [isExtractingAudio, setIsExtractingAudio] = useState(false);
  const proStyleRoundRef = useRef<{ image: number; video: number }>({ image: 0, video: 0 });
  const [extractAudioBanner, setExtractAudioBanner] = useState<{
    kind: 'success' | 'error';
    title?: string;
    message: string;
    downloadUrl?: string;
    downloadName?: string;
  } | null>(null);

  useEffect(() => {
    if (!extractAudioBanner) return;
    const timer = window.setTimeout(() => {
      setExtractAudioBanner(null);
    }, 7500);
    return () => window.clearTimeout(timer);
  }, [extractAudioBanner]);

  const [autoSyncCaptions, setAutoSyncCaptions] = useState(true);
  const autoSyncCaptionsRef = useRef(autoSyncCaptions);
  autoSyncCaptionsRef.current = autoSyncCaptions;
  const [defaultCaptionConfig, setDefaultCaptionConfig] = useState<TextConfig>(() => ({
    text: 'Caption subtitle text',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 44,
    fontWeight: 600,
    color: '#FFFFFF',
    align: 'center',
    hasScrim: false,
    scrimOpacity: 75,
    animation: 'fade',
    isCaption: true,
    captionStyle: 'classic-sub',
    captionPosition: 'bottom',
    captionX: 0,
    captionY: 34,
    captionLineMode: 'single-line',
    captionActiveMode: 'none',
    captionHighlightColor: '#FACC15',
    captionActiveBoxColor: '#0EA5E9',
    captionActiveBoxRadius: 10,
    captionBgColor: '#090B10',
    captionOutlineColor: '#050608',
    captionOutlineWidth: 0,
    captionUppercase: false,
    captionWordHighlight: false,
    captionSafeMargin: 10,
    textDirection: 'auto',
    detectedLanguage: 'Auto',
  }));
  const [isAutoCaptionLoading, setIsAutoCaptionLoading] = useState(false);
  const [autoCaptionStatus, setAutoCaptionStatus] = useState<{
    kind: 'info' | 'success' | 'error';
    message: string;
    progressPercent?: number;
    completedChunks?: number;
    totalChunks?: number;
    detectedLanguage?: string;
    script?: string;
    direction?: 'ltr' | 'rtl';
  } | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [defaultImageDuration, setDefaultImageDuration] = useState(4);
  const defaultImageDurationRef = useRef(4);
  defaultImageDurationRef.current = defaultImageDuration;
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isExportRendering, setIsExportRendering] = useState(false);
  const [prerenderStatus, setPrerenderStatus] = useState<DirectPrerenderStatus>({
    state: 'idle',
    percent: 0,
    readyItems: 0,
    totalItems: 0,
    label: '',
  });
  const [manualRenderNonce, setManualRenderNonce] = useState(0);
  const lastManualRenderNonceRef = useRef(0);
  const manualStopRenderRef = useRef(false);
  const prerenderAbortRef = useRef<AbortController | null>(null);
  const [pendingExportResume, setPendingExportResume] = useState<{
    settings: ExportSettings;
    serverJobId?: string;
    serverStarted?: boolean;
  } | null>(null);
  const resumeCheckedRef = useRef(false);
  const [isSaveLocationOpen, setIsSaveLocationOpen] = useState(false);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  const [saveModalMode, setSaveModalMode] = useState<'new-project' | 'save' | 'save-as'>('save');
  const [hasSavedOnce, setHasSavedOnce] = useState(false);
  const [savedFileName, setSavedFileName] = useState<string | null>(null);
  const [savedFolderPath, setSavedFolderPath] = useState<string | null>(null);
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<number | null>(null);
  const [isProjectSavedFlash, setIsProjectSavedFlash] = useState(false);
  const saveFlashTimerRef = useRef<number | null>(null);

  const projectFileHandleRef = useRef<SaveFileHandleLike | null>(null);
  const projectDirHandleRef = useRef<SaveDirectoryHandleLike | null>(null);
  const hasSavedOnceRef = useRef(false);
  hasSavedOnceRef.current = hasSavedOnce;
  const savedFileNameRef = useRef<string | null>(null);
  savedFileNameRef.current = savedFileName;
  const savedFolderPathRef = useRef<string | null>(null);
  savedFolderPathRef.current = savedFolderPath;
  const lastAutoSavedAtRef = useRef<number | null>(null);
  lastAutoSavedAtRef.current = lastAutoSavedAt;
  const embeddedMediaCacheRef = useRef<Map<string, string>>(new Map());
  const handleOpenProjectRef = useRef<((projectId: string) => Promise<void>) | null>(null);

  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const activeProjectCreatedAtRef = useRef<number>(Date.now());
  const activeProjectThumbRef = useRef<string | undefined>(undefined);
  const suppressNextAutoSaveRef = useRef(false);

  const isProjectHydratedRef = useRef(false);
  const latestProjectRef = useRef<PersistedProjectState>({
    projectName,
    aspectRatio,
    fps,
    currentTime,
    assets,
    clips,
    timelineZoom,
    snapEnabled,
    selectedClipIds,
    previewScale,
    trackSettings,
    extraTrackIds,
    trackOrder,
    markers,
  });
  latestProjectRef.current = {
    projectName,
    aspectRatio,
    fps,
    currentTime,
    assets,
    clips,
    timelineZoom,
    snapEnabled,
    selectedClipIds,
    previewScale,
    trackSettings,
    extraTrackIds,
    trackOrder,
    markers,
  };

  const buildCurrentProjectRecord = useCallback(
    (captureCanvasThumb = false): StoredProjectRecord | null => {
      const id = activeProjectIdRef.current;
      if (!id) return null;
      const state = latestProjectRef.current;
      let thumb = captureCanvasThumb ? captureActivePreviewThumbnail() : undefined;
      if (thumb) {
        activeProjectThumbRef.current = thumb;
      } else {
        thumb =
          activeProjectThumbRef.current ||
          state.assets.find(
            (a) =>
              (a.type === 'image' || a.type === 'video') &&
              typeof (a.thumbnailUrl || a.url) === 'string' &&
              !(a.thumbnailUrl || a.url).startsWith('blob:')
          )?.thumbnailUrl ||
          state.assets.find(
            (a) =>
              a.type === 'image' &&
              typeof a.url === 'string' &&
              !a.url.startsWith('blob:')
          )?.url;
      }

      return {
        id,
        ...state,
        thumbnailDataUrl: thumb,
        createdAt: activeProjectCreatedAtRef.current || Date.now(),
        updatedAt: Date.now(),
        hasSavedOnce: hasSavedOnceRef.current,
        savedFileName: savedFileNameRef.current,
        savedFolderPath: savedFolderPathRef.current,
        lastAutoSavedAt: lastAutoSavedAtRef.current,
      };
    },
    []
  );

  const triggerSavedFlash = useCallback(() => {
    setIsProjectSavedFlash(true);
    if (saveFlashTimerRef.current !== null) {
      window.clearTimeout(saveFlashTimerRef.current);
    }
    saveFlashTimerRef.current = window.setTimeout(() => {
      setIsProjectSavedFlash(false);
      saveFlashTimerRef.current = null;
    }, 1500);
  }, []);

  const syncLinkedFileNow = useCallback(async (promptPermissionIfNeeded: boolean) => {
    let handle = projectFileHandleRef.current;
    const dirHandle = projectDirHandleRef.current;
    const resolvedName =
      savedFileNameRef.current ||
      `${(latestProjectRef.current.projectName || 'framecut-project')
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, '-') || 'framecut-project'}.framecut.json`;
    if (dirHandle) {
      const dirAllowed = await ensureHandleWritePermission(dirHandle, promptPermissionIfNeeded);
      if (dirAllowed && (!handle || handle.name !== resolvedName)) {
        try {
          handle = await dirHandle.getFileHandle(resolvedName, { create: true });
          projectFileHandleRef.current = handle;
        } catch {
          // keep previous handle if lookup fails
        }
      }
    }
    if (!handle) return false;
    const allowed = await ensureHandleWritePermission(handle, promptPermissionIfNeeded);
    if (!allowed) return false;
    const json = await serializeProjectFileJson(
      latestProjectRef.current,
      embeddedMediaCacheRef.current
    );
    const ok = await writeProjectToHandle(handle, json);
    if (ok && dirHandle) {
      void writeProjectBackupToDirectory(dirHandle, resolvedName, json);
    }
    return ok;
  }, []);

  // Restore saved custom fonts, downloaded transitions/effects, custom masks, and multi-project library on startup.
  // Always lands on the Home Page by default on app open.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [
          savedFonts,
          savedTransIds,
          savedEffectKeys,
          savedMasks,
          savedCustomTitles,
          workspace,
        ] = await Promise.all([
          getAllSavedFonts(),
          getAllSavedTransitionIds(),
          getAllSavedEffectKeys(),
          getAllSavedCustomMasks(),
          loadCustomTitleTemplatesAsync(),
          bootstrapProjectsFromDb(),
        ]);
        if (cancelled) return;

        if (savedTransIds.length > 0) {
          setDownloadedTransitionIds((prev) => Array.from(new Set([...prev, ...savedTransIds])));
        }
        if (savedEffectKeys.length > 0) {
          setDownloadedEffectKeys((prev) => Array.from(new Set([...prev, ...savedEffectKeys])));
        }
        if (savedMasks.length > 0) {
          setCustomMasks(savedMasks);
        }
        if (savedCustomTitles.length > 0) {
          setCustomTitleTemplates(savedCustomTitles);
        }

        if (savedFonts.length > 0) {
          const restored: CustomFont[] = [];
          for (const rec of savedFonts) {
            const ok = await registerStoredFontRecord(rec);
            if (ok) {
              restored.push({
                id: rec.id,
                family: rec.family,
                fileName: rec.fileName,
              });
            }
          }
          await document.fonts.ready;
          if (!cancelled && restored.length > 0) {
            setCustomFonts((prev) => {
              const existingIds = new Set(prev.map((f) => f.id));
              const merged = [...prev];
              for (const item of restored) {
                if (!existingIds.has(item.id)) merged.push(item);
              }
              return merged;
            });
          }
        }

        if (!cancelled) {
          setProjects(workspace.projects);
          setCurrentProjectId(workspace.currentProjectId);
          const savedView = localStorage.getItem('framecut_active_view');
          const savedProjectId = localStorage.getItem('framecut_active_project_id') || workspace.currentProjectId;
          if (savedView === 'editor' && savedProjectId) {
            const match = workspace.projects.find((p) => p.id === savedProjectId);
            if (match) {
              setActiveView('editor');
              void handleOpenProjectRef.current?.(savedProjectId);
            }
          }
        }
      } finally {
        if (!cancelled) {
          setIsProjectsLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Fast auto-save on timeline/clip/asset changes while inside the active editor project
  useEffect(() => {
    if (
      activeView !== 'editor' ||
      !activeProjectId ||
      !isProjectHydratedRef.current
    ) {
      return;
    }
    if (suppressNextAutoSaveRef.current) {
      suppressNextAutoSaveRef.current = false;
      return;
    }
    const dbTimer = window.setTimeout(() => {
      const record = buildCurrentProjectRecord(true);
      if (record) {
        void saveProjectRecordToDb(record);
        if (hasSavedOnceRef.current || savedFolderPathRef.current) {
          syncLinkedFolderLocalStorage(record, Boolean(projectDirHandleRef.current));
        }
      }
    }, 80);
    const fileTimer = window.setTimeout(() => {
      if (projectFileHandleRef.current || projectDirHandleRef.current) {
        void syncLinkedFileNow(false);
      }
    }, 160);
    return () => {
      window.clearTimeout(dbTimer);
      window.clearTimeout(fileTimer);
    };
  }, [
    activeView,
    activeProjectId,
    projectName,
    aspectRatio,
    fps,
    assets,
    clips,
    timelineZoom,
    snapEnabled,
    selectedClipIds,
    previewScale,
    trackSettings,
    extraTrackIds,
    trackOrder,
    markers,
    buildCurrentProjectRecord,
    syncLinkedFileNow,
  ]);

  // Dedicated 30-second periodic auto-save updating IndexedDB, localStorage, linked folder & file handle
  useEffect(() => {
    if (activeView !== 'editor' || !activeProjectId) return;
    const intervalId = window.setInterval(() => {
      if (
        activeViewRef.current !== 'editor' ||
        !activeProjectIdRef.current ||
        !isProjectHydratedRef.current
      ) {
        return;
      }
      const now = Date.now();
      lastAutoSavedAtRef.current = now;
      setLastAutoSavedAt(now);
      const record = buildCurrentProjectRecord(true);
      if (record) {
        record.lastAutoSavedAt = now;
        void saveProjectRecordToDb(record);
        try {
          localStorage.setItem(
            `hbl.autoSaveMeta.v1::${record.id}`,
            JSON.stringify({
              projectId: record.id,
              projectName: record.projectName,
              currentTime: record.currentTime,
              clipCount: record.clips.length,
              lastAutoSavedAt: now,
            })
          );
        } catch {
          // ignore localStorage quota errors
        }
        if (hasSavedOnceRef.current || savedFolderPathRef.current) {
          syncLinkedFolderLocalStorage(record, Boolean(projectDirHandleRef.current));
        }
      }
      if (projectFileHandleRef.current || projectDirHandleRef.current) {
        void syncLinkedFileNow(false);
      }
      triggerSavedFlash();
    }, 30_000);
    return () => window.clearInterval(intervalId);
  }, [activeView, activeProjectId, buildCurrentProjectRecord, syncLinkedFileNow, triggerSavedFlash]);

  // Flush latest project state immediately on pointerup, tab hide & unload
  // NOTE: On pagehide/beforeunload, never call async FileSystemWritableFileStream (createWritable)
  // because browser unload can interrupt it mid-write; flush synchronously to localStorage + keepalive server backup.
  useEffect(() => {
    const flushNow = (isPageUnloading = false) => {
      if (
        activeViewRef.current !== 'editor' ||
        !activeProjectIdRef.current ||
        !isProjectHydratedRef.current
      ) {
        return;
      }
      const record = buildCurrentProjectRecord(!isPageUnloading);
      if (record) {
        if (isPageUnloading) {
          flushProjectBackupOnUnload(record);
        }
        void saveProjectRecordToDb(record);
        if (hasSavedOnceRef.current || savedFolderPathRef.current) {
          syncLinkedFolderLocalStorage(record, Boolean(projectDirHandleRef.current));
        }
      }
      if (!isPageUnloading && (projectFileHandleRef.current || projectDirHandleRef.current)) {
        void syncLinkedFileNow(false);
      }
    };
    const onPointerUp = () => flushNow(false);
    const onPageHide = () => flushNow(true);
    const onBeforeUnload = () => flushNow(true);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushNow(false);
    };
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [buildCurrentProjectRecord, syncLinkedFileNow]);

  // Resizable studio panel dimensions (CapCut-balanced proportions)
  const [panelSizes, setPanelSizes] = useState<{
    mediaWidth: number;
    inspectorWidth: number;
    timelineHeight: number;
  }>(() => {
    const defaults = { mediaWidth: 236, inspectorWidth: 264, timelineHeight: 256 };
    try {
      const saved = localStorage.getItem('framecut_panel_sizes_v1');
      if (!saved) return defaults;
      const parsed = JSON.parse(saved);
      return {
        mediaWidth: clamp(Number(parsed.mediaWidth) || defaults.mediaWidth, 176, 520),
        inspectorWidth: clamp(Number(parsed.inspectorWidth) || defaults.inspectorWidth, 196, 520),
        timelineHeight: clamp(Number(parsed.timelineHeight) || defaults.timelineHeight, 140, 620),
      };
    } catch {
      return defaults;
    }
  });
  const prevTimelineHeightRef = useRef<number>(256);
  const [activeResizer, setActiveResizer] = useState<'media' | 'inspector' | 'timeline' | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('framecut_panel_sizes_v1', JSON.stringify(panelSizes));
    } catch {
      // ignore storage quota errors
    }
  }, [panelSizes]);

  // Clamp panel sizes on mount & desktop viewport resize so center display preview never breaks
  useEffect(() => {
    const clampToViewport = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw < 1024) return;
      const minPreviewW = Math.min(360, Math.max(240, Math.floor(vw * 0.36)));
      const minPreviewH = Math.min(220, Math.max(150, Math.floor(vh * 0.28)));
      const minMedia = vw < 1160 ? 192 : 200;
      const minInspector = vw < 1160 ? 210 : 220;
      const minTimeline = vh < 680 ? 140 : 168;

      setPanelSizes((prev) => {
        const totalAvailSide = Math.max(minMedia + minInspector, vw - minPreviewW);
        let mediaWidth = clamp(prev.mediaWidth, minMedia, Math.max(minMedia, totalAvailSide - minInspector));
        let inspectorWidth = clamp(prev.inspectorWidth, minInspector, Math.max(minInspector, totalAvailSide - mediaWidth));
        if (mediaWidth + inspectorWidth > vw - minPreviewW) {
          const ratio = Math.max(0.45, (vw - minPreviewW) / (mediaWidth + inspectorWidth));
          mediaWidth = Math.max(176, Math.floor(mediaWidth * ratio));
          inspectorWidth = Math.max(196, Math.floor(inspectorWidth * ratio));
        }
        const maxTimeline = Math.max(minTimeline, vh - minPreviewH - 56);
        const timelineHeight = clamp(prev.timelineHeight, minTimeline, maxTimeline);
        if (
          mediaWidth === prev.mediaWidth &&
          inspectorWidth === prev.inspectorWidth &&
          timelineHeight === prev.timelineHeight
        ) {
          return prev;
        }
        return { mediaWidth, inspectorWidth, timelineHeight };
      });
    };

    clampToViewport();
    window.addEventListener('resize', clampToViewport);
    const obs = new ResizeObserver(clampToViewport);
    obs.observe(document.documentElement);
    return () => {
      window.removeEventListener('resize', clampToViewport);
      obs.disconnect();
    };
  }, []);

  const startResize = useCallback(
    (which: 'media' | 'inspector' | 'timeline', e: React.PointerEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const initial = { ...panelSizes };
      setActiveResizer(which);
      document.body.style.cursor = which === 'timeline' ? 'row-resize' : 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (moveEv: PointerEvent) => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const minPreviewW = Math.min(340, Math.max(240, Math.floor(vw * 0.34)));
        const minPreviewH = Math.min(220, Math.max(150, Math.floor(vh * 0.28)));
        if (which === 'media') {
          const dx = moveEv.clientX - startX;
          const maxW = Math.max(176, vw - initial.inspectorWidth - minPreviewW);
          setPanelSizes((p) => ({
            ...p,
            mediaWidth: Math.round(clamp(initial.mediaWidth + dx, 176, Math.min(540, maxW))),
          }));
        } else if (which === 'inspector') {
          const dx = startX - moveEv.clientX;
          const maxW = Math.max(196, vw - initial.mediaWidth - minPreviewW);
          setPanelSizes((p) => ({
            ...p,
            inspectorWidth: Math.round(clamp(initial.inspectorWidth + dx, 196, Math.min(540, maxW))),
          }));
        } else {
          const dy = startY - moveEv.clientY;
          const maxH = Math.max(140, vh - minPreviewH - 56);
          setPanelSizes((p) => ({
            ...p,
            timelineHeight: Math.round(clamp(initial.timelineHeight + dy, 140, Math.min(620, maxH))),
          }));
        }
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        setActiveResizer(null);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [panelSizes]
  );

  // Undo / Redo stacks
  const [past, setPast] = useState<HistorySnapshot[]>([]);
  const [future, setFuture] = useState<HistorySnapshot[]>([]);

  // Preloaded media elements for instant preview canvas rendering
  const mediaMapRef = useRef<LoadedMediaMap>(new Map());
  const hiddenMediaHostRef = useRef<HTMLDivElement | null>(null);
  const unlockedVideosRef = useRef<WeakSet<HTMLVideoElement>>(new WeakSet());
  const playbackListenersRef = useRef<Set<(time: number) => void>>(new Set());
  const subscribePlaybackTime = useCallback((listener: (time: number) => void) => {
    playbackListenersRef.current.add(listener);
    return () => {
      playbackListenersRef.current.delete(listener);
    };
  }, []);
  const [mediaLoadTick, setMediaLoadTick] = useState(0);

  useEffect(() => {
    return subscribeCutoutUpdates(() => {
      setMediaLoadTick((t) => t + 1);
    });
  }, []);

  // Web Audio playback state for A1 & video audio synchronization
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioAnalyserRef = useRef<AnalyserNode | null>(null);
  const vuTimeDomainRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const getAudioPeakLevel = useCallback(() => {
    const analyser = audioAnalyserRef.current;
    if (!analyser || !isPlayingRef.current || isMutedRef.current) return 0;
    let buf = vuTimeDomainRef.current;
    if (!buf || buf.length !== analyser.fftSize) {
      buf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      vuTimeDomainRef.current = buf;
    }
    analyser.getByteTimeDomainData(buf);
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const mag = Math.abs(buf[i] - 128) / 128;
      if (mag > peak) peak = mag;
    }
    return peak;
  }, []);
  const decodedAudioRef = useRef<Map<string, AudioBuffer>>(new Map());
  const activeAudioNodesRef = useRef<
    Map<
      string,
      {
        source: AudioBufferSourceNode;
        gain: GainNode;
        startedAtCtxTime: number;
        startedAtTimelineTime: number;
        clipStartTime: number;
        clipDuration: number;
      }
    >
  >(new Map());

  const playPendingVideosRef = useRef<Set<string>>(new Set());
  const warmUnlockPendingRef = useRef<Set<string>>(new Set());
  const lastVideoCorrectiveSeekRef = useRef<Map<string, number>>(new Map());
  const activeVideoClipIdByAssetRef = useRef<Map<string, string>>(new Map());
  const warmedClipKeysRef = useRef<Map<string, string>>(new Map());
  const seekVersionRef = useRef(0);
  const seekReactSyncTimerRef = useRef<number | null>(null);
  const seekMediaSyncTimerRef = useRef<number | null>(null);
  const lastSeekMediaSyncPerfRef = useRef(0);
  const lastSyncedMediaTimeRef = useRef(-1);

  const allAssets = useMemo(() => [...assets, ...BUILTIN_MOTION_ASSETS], [assets]);
  const allAssetsById = useMemo(
    () => new Map(allAssets.map((a) => [a.id, a])),
    [allAssets]
  );

  const totalDuration = useMemo(
    () => clips.reduce((max, c) => Math.max(max, c.startTime + c.duration), 0),
    [clips]
  );

  const selectedClips = useMemo(() => {
    const idSet = new Set(selectedClipIds);
    return clips.filter((c) => idSet.has(c.id));
  }, [clips, selectedClipIds]);

  const primarySelectedClipId = selectedClipIds.length === 1 ? selectedClipIds[0] : null;

  const selectedAsset = useMemo(() => {
    if (selectedClips.length !== 1) return null;
    return allAssets.find((a) => a.id === selectedClips[0].assetId) ?? null;
  }, [allAssets, selectedClips]);

  const { adjacentPrevClip, adjacentNextClip } = useMemo(() => {
    if (selectedClips.length !== 1) {
      return { adjacentPrevClip: null as TimelineClip | null, adjacentNextClip: null as TimelineClip | null };
    }
    const sel = selectedClips[0];
    if (isAudioTrack(sel.track)) {
      return { adjacentPrevClip: null as TimelineClip | null, adjacentNextClip: null as TimelineClip | null };
    }
    const trackClips = clips
      .filter((c) => c.track === sel.track)
      .sort((a, b) => a.startTime - b.startTime);
    const idx = trackClips.findIndex((c) => c.id === sel.id);
    if (idx === -1) {
      return { adjacentPrevClip: null as TimelineClip | null, adjacentNextClip: null as TimelineClip | null };
    }
    const prev = idx > 0 ? trackClips[idx - 1] : null;
    const next = idx < trackClips.length - 1 ? trackClips[idx + 1] : null;
    return {
      adjacentPrevClip:
        prev && Math.abs(prev.startTime + prev.duration - sel.startTime) <= 0.14 ? prev : null,
      adjacentNextClip:
        next && Math.abs(sel.startTime + sel.duration - next.startTime) <= 0.14 ? next : null,
    };
  }, [clips, selectedClips]);

  // Commit clips with undo history
  const commitClips = useCallback(
    (updater: (prev: TimelineClip[]) => TimelineClip[], recordHistory = true) => {
      setClips((prev) => {
        const next = updater(prev);
        if (recordHistory) {
          setPast((p) => [...p.slice(-29), { clips: prev }]);
          setFuture([]);
        }
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setClips((curr) => {
        setFuture((f) => [{ clips: curr }, ...f.slice(0, 29)]);
        return previous.clips;
      });
      return p.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setClips((curr) => {
        setPast((p) => [...p.slice(-29), { clips: curr }]);
        return next.clips;
      });
      return f.slice(1);
    });
  }, []);

  // Preload images, videos, and audio buffers whenever assets change
  useEffect(() => {
    const host = hiddenMediaHostRef.current;
    for (const asset of assets) {
      if (asset.type === 'image' && !mediaMapRef.current.has(asset.id)) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => setMediaLoadTick((t) => t + 1);
        img.src = asset.url;
        mediaMapRef.current.set(asset.id, img);
      } else if (asset.type === 'video') {
        const existing = mediaMapRef.current.get(asset.id);
        if (existing instanceof HTMLVideoElement) {
          if (host && !existing.isConnected) {
            host.appendChild(existing);
          }
        } else {
          const video = document.createElement('video');
          video.crossOrigin = 'anonymous';
          video.playsInline = true;
          video.preload = 'auto';
          video.muted = true;
          video.disableRemotePlayback = true;
          (video as HTMLVideoElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean }).preservesPitch = true;
          (video as HTMLVideoElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
          const notifyMediaReady = () => setMediaLoadTick((t) => t + 1);
          const notifyPausedMediaReady = () => {
            if (!isPlayingRef.current) {
              setMediaLoadTick((t) => t + 1);
            }
          };
          video.onloadedmetadata = () => {
            if (
              video.currentTime === 0 &&
              (video.duration || 0) > 0.05 &&
              video.readyState < 2 &&
              !isPlayingRef.current
            ) {
              try {
                video.currentTime = 0.01;
              } catch {
                // ignore
              }
            }
            notifyMediaReady();
          };
          video.onloadeddata = notifyPausedMediaReady;
          video.oncanplay = notifyPausedMediaReady;
          video.onseeked = notifyPausedMediaReady;
          video.onerror = notifyMediaReady;
          video.src = asset.url;
          if (host) {
            host.appendChild(video);
          }
          video.load();
          mediaMapRef.current.set(asset.id, video);
        }
      }

      if ((asset.type === 'audio' || asset.type === 'video') && !decodedAudioRef.current.has(asset.id)) {
        fetch(asset.url)
          .then((r) => r.arrayBuffer())
          .then((buf) => {
            const Ctx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const tempCtx = new Ctx();
            return tempCtx.decodeAudioData(buf).finally(() => tempCtx.close());
          })
          .then((decoded) => {
            decodedAudioRef.current.set(asset.id, decoded);
          })
          .catch(() => {
            // Audio track optional (e.g. silent video)
          });
      }
    }
  }, [assets, activeView]);

  // Preload custom PNG masks into mediaMapRef so preview canvas renders them synchronously
  useEffect(() => {
    const preloadMask = (id: string, dataUrl: string) => {
      const key = `mask:${id}`;
      if (mediaMapRef.current.has(key)) return;
      const img = new Image();
      img.onload = () => setMediaLoadTick((t) => t + 1);
      img.src = dataUrl;
      mediaMapRef.current.set(key, img);
    };

    for (const mask of customMasks) {
      preloadMask(mask.id, mask.dataUrl);
    }
    for (const clip of clips) {
      if (clip.customMaskId && clip.customMaskDataUrl) {
        preloadMask(clip.customMaskId, clip.customMaskDataUrl);
      }
    }
  }, [customMasks, clips]);

  // Stop all active Web Audio nodes cleanly
  const stopAllAudioNodes = useCallback(() => {
    for (const { source } of activeAudioNodesRef.current.values()) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    activeAudioNodesRef.current.clear();
  }, []);

  // Sync video elements to timeline clock using gentle playbackRate drift-locking for smooth playback
  const syncMediaToTime = useCallback(
    (time: number, playing: boolean) => {
      const nowPerf = performance.now();

      const resolvedClips = expandCompoundClips(clips, {
        trackSettings: effectiveTrackMasksRef.current.effectiveTrackSettings,
      });

      // Deduplicate active visual video clips per asset.id so overlapping/layer clips using the same
      // underlying <video> element never fight each other over currentTime / muted / playbackRate.
      const primaryClipByAsset = new Map<
        string,
        { clip: TimelineClip; asset: MediaAsset; el: HTMLVideoElement; rank: number }
      >();

      for (const clip of resolvedClips) {
        if (!isVisualPayloadClip(clip)) continue;
        if (getTrackControl(effectiveTrackMasksRef.current.effectiveTrackSettings, clip.track).hidden) continue;
        if (time < clip.startTime || time >= clip.startTime + clip.duration) continue;
        const asset = allAssetsById.get(clip.assetId);
        if (!asset || asset.type !== 'video') continue;
        const el = mediaMapRef.current.get(asset.id);
        if (!(el instanceof HTMLVideoElement)) continue;

        const rank = getTrackLayerRank(clip.track, trackOrderRef.current);
        const existing = primaryClipByAsset.get(asset.id);
        if (
          !existing ||
          rank > existing.rank ||
          (rank === existing.rank && !clip.muted && existing.clip.muted)
        ) {
          primaryClipByAsset.set(asset.id, { clip, asset, el, rank });
        }
      }

      const activeVideoAssets = new Set<string>(primaryClipByAsset.keys());

      for (const [assetId, { clip, asset, el }] of primaryClipByAsset.entries()) {
        if (hiddenMediaHostRef.current && !el.isConnected) {
          hiddenMediaHostRef.current.appendChild(el);
        }
        if (shouldTriggerVideoLoad(el.readyState, el.networkState)) {
          el.preload = 'auto';
          el.load();
        }
        const maxVidDur =
          Number.isFinite(el.duration) && el.duration > 0 ? el.duration : asset.duration;
        const clampedLocal = clamp(time - clip.startTime, 0, clip.duration);
        const effectiveLocal = clip.reversed
          ? Math.max(0, clip.duration - clampedLocal)
          : clampedLocal;
        const targetVideoTime = clamp(
          clip.sourceOffset + effectiveLocal * clip.speed,
          0,
          Math.max(0, maxVidDur - 0.02)
        );
        const mutedNow = isMutedRef.current;
        const masterVol = mutedNow ? 0 : clamp(previewVolumeRef.current / 100, 0, 1);
        const activeShuttle = shuttleSpeedRef.current;
        const baseRate = clamp(
          clip.speed * (playing && activeShuttle > 0 ? activeShuttle : 1),
          0.25,
          4
        );
        const trackCtrl = getTrackControl(
          effectiveTrackMasksRef.current.effectiveTrackSettings,
          clip.track
        );
        const nextMuted = mutedNow || masterVol <= 0 || clip.muted || Boolean(trackCtrl.muted);
        const nextVol = clamp((clip.volume / 100) * masterVol, 0, 1);

        if (el.muted !== nextMuted) {
          el.muted = nextMuted;
        }
        if (Math.abs(el.volume - nextVol) > 0.005) {
          el.volume = nextVol;
        }

        const prevClipId = activeVideoClipIdByAssetRef.current.get(assetId);
        const clipChanged = prevClipId !== clip.id;
        activeVideoClipIdByAssetRef.current.set(assetId, clip.id);

        if (playing) {
          const isPlayPending =
            playPendingVideosRef.current.has(assetId) ||
            warmUnlockPendingRef.current.has(assetId);

          if (el.paused) {
            if (Math.abs(el.playbackRate - baseRate) > 0.002) {
              el.playbackRate = baseRate;
            }
            if (!isPlayPending) {
              if (!el.seeking && Math.abs(el.currentTime - targetVideoTime) > 0.08) {
                el.currentTime = targetVideoTime;
                lastVideoCorrectiveSeekRef.current.set(assetId, nowPerf);
              }
              playPendingVideosRef.current.add(assetId);
              lastVideoCorrectiveSeekRef.current.set(assetId, nowPerf);
              void el
                .play()
                .then(() => {
                  unlockedVideosRef.current.add(el);
                })
                .catch(() => {
                  if (!el.muted) {
                    el.muted = true;
                    return el
                      .play()
                      .then(() => {
                        unlockedVideosRef.current.add(el);
                      })
                      .catch(() => {});
                  }
                })
                .finally(() => {
                  playPendingVideosRef.current.delete(assetId);
                });
            }
          } else if (!isPlayPending) {
            // If we just stepped onto a different clip using the same asset (e.g. jump-cut),
            // only seek if non-contiguous (>120ms); continuous split clips stay uninterrupted.
            if (clipChanged && !el.seeking && Math.abs(el.currentTime - targetVideoTime) > 0.12) {
              el.playbackRate = baseRate;
              el.currentTime = targetVideoTime;
              lastVideoCorrectiveSeekRef.current.set(assetId, nowPerf);
            } else {
              const syncAction = resolveVideoSyncAction({
                targetVideoTime,
                currentVideoTime: el.currentTime,
                baseSpeed: baseRate,
                paused: el.paused,
                seeking: el.seeking,
                nowPerf,
                lastCorrectiveSeekPerf: lastVideoCorrectiveSeekRef.current.get(assetId) ?? 0,
              });
              if (syncAction.kind === 'seek-and-lock' && !el.seeking) {
                el.playbackRate = syncAction.rate;
                el.currentTime = syncAction.targetTime;
                lastVideoCorrectiveSeekRef.current.set(assetId, nowPerf);
              } else if (
                syncAction.kind === 'set-rate' &&
                Math.abs(el.playbackRate - syncAction.rate) > 0.004
              ) {
                el.playbackRate = syncAction.rate;
              }
            }
          }
        } else {
          if (Math.abs(el.playbackRate - baseRate) > 0.002) {
            el.playbackRate = baseRate;
          }
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - targetVideoTime) > 0.02 || el.readyState < 2) {
            const safeSeek =
              targetVideoTime === 0 && maxVidDur > 0.05 && el.readyState < 2
                ? 0.01
                : targetVideoTime;
            if (!el.seeking && (Math.abs(el.currentTime - safeSeek) > 0.005 || el.readyState < 2)) {
              el.currentTime = safeSeek;
              lastVideoCorrectiveSeekRef.current.set(assetId, nowPerf);
            }
          }
        }
      }

      // Pre-warm upcoming video clips within ~1.8s ahead so clip transitions & cuts never flash blank
      for (const clip of resolvedClips) {
        if (!isVisualPayloadClip(clip)) continue;
        if (getTrackControl(effectiveTrackMasksRef.current.effectiveTrackSettings, clip.track).hidden) continue;
        if (clip.startTime <= time || clip.startTime > time + 1.8) continue;
        const asset = allAssetsById.get(clip.assetId);
        if (!asset || asset.type !== 'video' || activeVideoAssets.has(asset.id)) continue;
        const el = mediaMapRef.current.get(asset.id);
        if (!(el instanceof HTMLVideoElement)) continue;
        if (warmUnlockPendingRef.current.has(asset.id)) continue;
        if (hiddenMediaHostRef.current && !el.isConnected) {
          hiddenMediaHostRef.current.appendChild(el);
        }
        if (shouldTriggerVideoLoad(el.readyState, el.networkState)) {
          el.preload = 'auto';
          el.load();
        } else if (el.paused && !el.seeking) {
          const maxVidDur =
            Number.isFinite(el.duration) && el.duration > 0 ? el.duration : asset.duration;
          const warmTime = clamp(
            clip.sourceOffset > 0 ? clip.sourceOffset : maxVidDur > 0.05 ? 0.01 : 0,
            0,
            Math.max(0, maxVidDur - 0.02)
          );
          const warmKey = `${clip.id}@${warmTime.toFixed(2)}`;
          if (warmedClipKeysRef.current.get(asset.id) !== warmKey) {
            warmedClipKeysRef.current.set(asset.id, warmKey);
            if (Math.abs(el.currentTime - warmTime) > 0.08) {
              el.currentTime = warmTime;
            }
          }
        }
      }

      // Pause any video elements not currently active
      for (const [id, el] of mediaMapRef.current.entries()) {
        if (el instanceof HTMLVideoElement && !activeVideoAssets.has(id)) {
          activeVideoClipIdByAssetRef.current.delete(id);
          if (!el.paused && !warmUnlockPendingRef.current.has(id)) {
            el.pause();
            playPendingVideosRef.current.delete(id);
          }
        }
      }
    },
    [allAssetsById, clips]
  );

  // Sync Web Audio tracks (A1, A2, ...) during playback with real-time Audio Ducking
  const syncAudioTracks = useCallback(
    (time: number, playing: boolean) => {
      const mutedNow = isMutedRef.current;
      const masterVol = mutedNow ? 0 : clamp(previewVolumeRef.current / 100, 0, 1);
      if (!playing || mutedNow || masterVol <= 0) {
        stopAllAudioNodes();
        return;
      }

      if (!audioCtxRef.current) {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtxRef.current = new Ctx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
        return;
      }

      const resolvedClips = expandCompoundClips(clips, {
        trackSettings: effectiveTrackMasksRef.current.effectiveTrackSettings,
      });

      // Detect speech / dialogue on other tracks (video audio, voiceover clips, or active captions)
      const hasSpeechAtTime = resolvedClips.some((c) => {
        if (c.muted || c.volume <= 0 || c.isBgm) return false;
        if (time < c.startTime || time >= c.startTime + c.duration) return false;
        const ctrl = getTrackControl(effectiveTrackMasksRef.current.effectiveTrackSettings, c.track);
        if (ctrl.hidden || ctrl.muted) return false;
        if (isAudioTrack(c.track)) return true;
        const asset = allAssetsByIdRef.current.get(c.assetId);
        if (asset?.type === 'video') return true;
        if (c.textConfig?.isCaption) return true;
        return false;
      });

      const activeAudio = resolvedClips.filter(
        (c) =>
          isAudioTrack(c.track) &&
          !getTrackControl(effectiveTrackMasksRef.current.effectiveTrackSettings, c.track).hidden &&
          !getTrackControl(effectiveTrackMasksRef.current.effectiveTrackSettings, c.track).muted &&
          !c.muted &&
          c.volume > 0 &&
          time >= c.startTime &&
          time < c.startTime + c.duration
      );
      const activeIds = new Set(activeAudio.map((c) => c.id));

      // Stop clips that ended
      for (const [clipId, node] of activeAudioNodesRef.current.entries()) {
        if (!activeIds.has(clipId)) {
          try {
            node.source.stop();
            node.source.disconnect();
          } catch {
            // ignore
          }
          activeAudioNodesRef.current.delete(clipId);
        }
      }

      // Start newly active clips; only hard-resync if drift exceeds 1.1s after 500ms warm-up
      for (const clip of activeAudio) {
        const isBgmClip = Boolean(clip.isBgm || clip.duckingEnabled);
        const duckRatio = isBgmClip && clip.duckingEnabled !== false && hasSpeechAtTime
          ? clamp((100 - (clip.duckingAmount ?? 75)) / 100, 0.05, 1)
          : 1;

        if (activeAudioNodesRef.current.has(clip.id)) {
          const existing = activeAudioNodesRef.current.get(clip.id)!;
          const ctxElapsed = Math.max(0, ctx.currentTime - existing.startedAtCtxTime);
          const expectedTimelineTime = existing.startedAtTimelineTime + ctxElapsed;
          if (ctxElapsed > 0.5 && Math.abs(expectedTimelineTime - time) > 1.1) {
            try {
              existing.source.stop();
              existing.source.disconnect();
            } catch {
              // ignore
            }
            activeAudioNodesRef.current.delete(clip.id);
          } else {
            const localTime = time - clip.startTime;
            let fadeMult = 1;
            if (clip.fadeIn > 0 && localTime < clip.fadeIn) {
              fadeMult *= clamp(localTime / clip.fadeIn, 0, 1);
            }
            const rem = clip.duration - localTime;
            if (clip.fadeOut > 0 && rem < clip.fadeOut) {
              fadeMult *= clamp(rem / clip.fadeOut, 0, 1);
            }
            existing.source.playbackRate.setTargetAtTime(
              clamp(
                clip.speed * (shuttleSpeedRef.current > 0 ? shuttleSpeedRef.current : 1),
                0.25,
                4
              ),
              ctx.currentTime,
              0.02
            );
            existing.gain.gain.setTargetAtTime(
              clamp((clip.volume / 100) * fadeMult * masterVol * duckRatio, 0, 2),
              ctx.currentTime,
              0.12
            );
            continue;
          }
        }

        const decoded = decodedAudioRef.current.get(clip.assetId);
        if (!decoded) continue;

        const source = ctx.createBufferSource();
        const safeSpeed = clamp(
          clip.speed * (shuttleSpeedRef.current > 0 ? shuttleSpeedRef.current : 1),
          0.25,
          4
        );
        source.playbackRate.value = safeSpeed;

        const gain = ctx.createGain();
        gain.gain.value = clamp((clip.volume / 100) * masterVol * duckRatio, 0, 2);

        source.connect(gain);
        if (!audioAnalyserRef.current && typeof ctx.createAnalyser === 'function') {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.connect(ctx.destination);
          audioAnalyserRef.current = analyser;
        }
        const audioDest: AudioNode = audioAnalyserRef.current ?? ctx.destination;
        connectAudioEqChain(ctx, gain, audioDest, clip.audioEqPreset);

        if (clip.reversed) {
          let revBuf = reversedAudioCacheRef.current.get(decoded);
          if (!revBuf) {
            revBuf = ctx.createBuffer(decoded.numberOfChannels, decoded.length, decoded.sampleRate);
            for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
              const src = decoded.getChannelData(ch);
              const dst = revBuf.getChannelData(ch);
              for (let i = 0; i < decoded.length; i++) {
                dst[i] = src[decoded.length - 1 - i] ?? 0;
              }
            }
            reversedAudioCacheRef.current.set(decoded, revBuf);
          }
          source.buffer = revBuf;
          const clampedLocal = clamp(time - clip.startTime, 0, clip.duration);
          const mediaSpan = Math.min(clip.duration * safeSpeed, decoded.duration - clamp(clip.sourceOffset, 0, decoded.duration));
          const revStart = clamp(
            decoded.duration - (clip.sourceOffset + mediaSpan) + clampedLocal * safeSpeed,
            0,
            Math.max(0, decoded.duration - 0.05)
          );
          const remainingDur = Math.max(0.05, (clip.duration - clampedLocal) * safeSpeed);
          const startedCtxTime = ctx.currentTime;
          source.start(0, revStart, Math.min(remainingDur, decoded.duration - revStart));
          activeAudioNodesRef.current.set(clip.id, {
            source,
            gain,
            startedAtCtxTime: startedCtxTime,
            startedAtTimelineTime: time,
            clipStartTime: clip.startTime,
            clipDuration: clip.duration,
          });
          continue;
        }

        source.buffer = decoded;
        const offset = clamp(
          clip.sourceOffset + (time - clip.startTime) * safeSpeed,
          0,
          Math.max(0, decoded.duration - 0.05)
        );
        const remainingDur = Math.max(0.05, (clip.duration - (time - clip.startTime)) * safeSpeed);
        const startedCtxTime = ctx.currentTime;
        source.start(0, offset, Math.min(remainingDur, decoded.duration - offset));
        activeAudioNodesRef.current.set(clip.id, {
          source,
          gain,
          startedAtCtxTime: startedCtxTime,
          startedAtTimelineTime: time,
          clipStartTime: clip.startTime,
          clipDuration: clip.duration,
        });
      }
    },
    [clips, stopAllAudioNodes]
  );

  const syncMediaToTimeRef = useRef(syncMediaToTime);
  syncMediaToTimeRef.current = syncMediaToTime;
  const syncAudioTracksRef = useRef(syncAudioTracks);
  syncAudioTracksRef.current = syncAudioTracks;
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;

  const handleChangePreviewVolume = useCallback((vol: number) => {
    const nextVol = clamp(Math.round(vol), 0, 100);
    previewVolumeRef.current = nextVol;
    setPreviewVolume(nextVol);
    if (nextVol > 0) {
      lastNonZeroVolumeRef.current = nextVol;
      isMutedRef.current = false;
      setIsMuted(false);
    } else {
      isMutedRef.current = true;
      setIsMuted(true);
    }
  }, []);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const nextMuted = !prev;
      isMutedRef.current = nextMuted;
      if (!nextMuted && previewVolumeRef.current === 0) {
        const restored = lastNonZeroVolumeRef.current || 100;
        previewVolumeRef.current = restored;
        setPreviewVolume(restored);
      }
      return nextMuted;
    });
  }, []);

  // Immediately reflect master preview volume / mute / track hide changes on live audio & video
  useEffect(() => {
    syncMediaToTimeRef.current(currentTimeRef.current, isPlaying);
    if (isPlaying) {
      syncAudioTracksRef.current(currentTimeRef.current, true);
    }
  }, [isMuted, previewVolume, isPlaying, trackSettings]);

  // Warn user before accidentally refreshing/closing tab while an export is active
  useEffect(() => {
    if (!isExportRendering) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [isExportRendering]);

  const allAssetsByIdRef = useRef(allAssetsById);
  allAssetsByIdRef.current = allAssetsById;

  const { timelineImageCount, timelineVideoCount } = useMemo(() => {
    let img = 0;
    let vid = 0;
    for (const c of clips) {
      if (!isVisualPayloadClip(c)) continue;
      if (getTrackControl(trackSettings, c.track).locked) continue;
      const t = allAssetsById.get(c.assetId)?.type;
      if (t === 'image') img += 1;
      else if (t === 'video') vid += 1;
    }
    return { timelineImageCount: img, timelineVideoCount: vid };
  }, [clips, allAssetsById, trackSettings]);

  // Playback loop: strictly monotonic 60fps clock pushed directly to subscribers without full-tree React re-renders
  useEffect(() => {
    if (!isPlaying) {
      playPendingVideosRef.current.clear();
      warmedClipKeysRef.current.clear();
      stopAllAudioNodes();
      syncMediaToTimeRef.current(currentTimeRef.current, false);
      return;
    }

    let rafId = 0;
    let lastTimestamp = performance.now();
    let lastReactSyncTime = lastTimestamp;
    let bufferWaitSince = 0;
    let localSeekVersion = seekVersionRef.current;
    let playhead = currentTimeRef.current >= totalDuration ? 0 : currentTimeRef.current;
    if (currentTimeRef.current >= totalDuration) {
      currentTimeRef.current = 0;
      setCurrentTime(0);
    }

    const emitPlayhead = (t: number) => {
      currentTimeRef.current = t;
      for (const listener of playbackListenersRef.current) {
        listener(t);
      }
    };

    syncMediaToTimeRef.current(playhead, true);
    syncAudioTracksRef.current(playhead, true);
    emitPlayhead(playhead);

    const tick = (now: number) => {
      // If user clicked/scrubbed while playing, adopt the new playhead immediately instead of snapping back
      if (seekVersionRef.current !== localSeekVersion) {
        localSeekVersion = seekVersionRef.current;
        playhead = currentTimeRef.current;
        bufferWaitSince = 0;
        lastTimestamp = now;
      }

      const dt = Math.min(0.25, Math.max(0, (now - lastTimestamp) / 1000));
      lastTimestamp = now;

      let isBuffering = false;
      let primaryVideoSample:
        | {
            clipStartTime: number;
            clipDuration: number;
            sourceOffset: number;
            speed: number;
            videoCurrentTime: number;
            readyState: number;
            paused: boolean;
            seeking: boolean;
          }
        | null = null;
      let bestTrackRank = -1;

      const resolvedActiveClips = expandCompoundClips(clipsRef.current, {
        trackSettings: effectiveTrackMasksRef.current.effectiveTrackSettings,
      });
      for (const c of resolvedActiveClips) {
        if (!isVisualPayloadClip(c)) continue;
        if (getTrackControl(effectiveTrackMasksRef.current.effectiveTrackSettings, c.track).hidden) continue;
        if (playhead < c.startTime || playhead >= c.startTime + c.duration) continue;
        const a = allAssetsByIdRef.current.get(c.assetId);
        if (a?.type !== 'video') continue;
        const vidEl = mediaMapRef.current.get(c.assetId);
        if (!(vidEl instanceof HTMLVideoElement)) continue;

        if (
          isVideoElementBufferingOrSeeking({
            readyState: vidEl.readyState,
            seeking: vidEl.seeking,
            ended: vidEl.ended,
          })
        ) {
          isBuffering = true;
        } else if (!vidEl.paused && !vidEl.seeking && vidEl.readyState >= 2) {
          const trackRank = getTrackLayerRank(c.track, trackOrderRef.current);
          if (trackRank > bestTrackRank) {
            bestTrackRank = trackRank;
            primaryVideoSample = {
              clipStartTime: c.startTime,
              clipDuration: c.duration,
              sourceOffset: c.sourceOffset,
              speed: c.speed,
              videoCurrentTime: vidEl.currentTime,
              readyState: vidEl.readyState,
              paused: vidEl.paused,
              seeking: vidEl.seeking,
            };
          }
        }
      }

      let primaryAudioSample:
        | {
            startedAtCtxTime: number;
            startedAtTimelineTime: number;
            currentCtxTime: number;
            clipStartTime: number;
            clipDuration: number;
          }
        | null = null;
      if (
        !primaryVideoSample &&
        audioCtxRef.current &&
        audioCtxRef.current.state === 'running' &&
        activeAudioNodesRef.current.size > 0
      ) {
        const firstAudio = activeAudioNodesRef.current.values().next().value;
        if (firstAudio) {
          primaryAudioSample = {
            startedAtCtxTime: firstAudio.startedAtCtxTime,
            startedAtTimelineTime: firstAudio.startedAtTimelineTime,
            currentCtxTime: audioCtxRef.current.currentTime,
            clipStartTime: firstAudio.clipStartTime,
            clipDuration: firstAudio.clipDuration,
          };
        }
      }

      const activeShuttle = shuttleSpeedRef.current;
      if (activeShuttle !== 1) {
        playhead = clamp(playhead + dt * activeShuttle, 0, totalDuration);
        if (activeShuttle < 0 && playhead <= 0) {
          emitPlayhead(0);
          setCurrentTime(0);
          setShuttleSpeed(1);
          shuttleSpeedRef.current = 1;
          setIsPlaying(false);
          stopAllAudioNodes();
          syncMediaToTimeRef.current(0, false);
          return;
        }
      } else {
        const step = computeClockStep({
          playhead,
          dt,
          nowPerf: now,
          bufferWaitSince,
          isAnyActiveVideoStalled: isBuffering,
          primaryVideoSample,
          primaryAudioSample,
          maxHoldMs: 380,
        });
        playhead = step.nextPlayhead;
        bufferWaitSince = step.nextBufferWaitSince;
      }

      const activeIn = workAreaInRef.current;
      const activeOut =
        workAreaOutRef.current !== null && workAreaOutRef.current > (activeIn ?? 0) + 0.1
          ? Math.min(totalDuration, workAreaOutRef.current)
          : totalDuration;

      if (playhead >= activeOut) {
        if (loopEnabledRef.current && activeOut > (activeIn ?? 0) + 0.05) {
          const loopStart = clamp(activeIn ?? 0, 0, Math.max(0, totalDuration - 0.05));
          playhead = loopStart;
          emitPlayhead(loopStart);
          setCurrentTime(loopStart);
          stopAllAudioNodes();
          syncMediaToTimeRef.current(loopStart, true);
          syncAudioTracksRef.current(loopStart, true);
          rafId = requestAnimationFrame(tick);
          return;
        }
        emitPlayhead(activeOut);
        setCurrentTime(activeOut);
        setIsPlaying(false);
        stopAllAudioNodes();
        syncMediaToTimeRef.current(activeOut, false);
        return;
      }

      emitPlayhead(playhead);
      if (now - lastReactSyncTime >= 350) {
        lastReactSyncTime = now;
        setCurrentTime(playhead);
      }
      const playForward = shuttleSpeedRef.current > 0;
      syncMediaToTimeRef.current(playhead, playForward);
      if (playForward) {
        syncAudioTracksRef.current(playhead, true);
      } else {
        stopAllAudioNodes();
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      stopAllAudioNodes();
      setCurrentTime(currentTimeRef.current);
    };
  }, [isPlaying, totalDuration, stopAllAudioNodes]);

  // Keep scrubbed frames synced when paused (skip duplicate seek right after handleSeek)
  useEffect(() => {
    if (!isPlaying && Math.abs(currentTime - lastSyncedMediaTimeRef.current) > 0.0005) {
      lastSyncedMediaTimeRef.current = currentTime;
      syncMediaToTime(currentTime, false);
    }
  }, [currentTime, isPlaying, mediaLoadTick, syncMediaToTime]);

  useEffect(() => {
    return () => {
      if (seekReactSyncTimerRef.current !== null) {
        window.clearTimeout(seekReactSyncTimerRef.current);
        seekReactSyncTimerRef.current = null;
      }
      if (seekMediaSyncTimerRef.current !== null) {
        window.clearTimeout(seekMediaSyncTimerRef.current);
        seekMediaSyncTimerRef.current = null;
      }
    };
  }, []);

  const handleSeek = useCallback(
    (time: number) => {
      const clamped = clamp(time, 0, Math.max(totalDuration, 0));
      seekVersionRef.current += 1;
      currentTimeRef.current = clamped;
      // Clear cached video clip mapping so post-seek sync starts cleanly
      activeVideoClipIdByAssetRef.current.clear();
      const nowPerf = performance.now();
      for (const key of lastVideoCorrectiveSeekRef.current.keys()) {
        lastVideoCorrectiveSeekRef.current.set(key, nowPerf);
      }

      // 1. Instant 0ms GPU playhead move & direct canvas paint (bypasses React)
      for (const listener of playbackListenersRef.current) {
        listener(clamped);
      }

      // 2. Coalesce full-tree React currentTime state updates during rapid scrubbing / held arrow keys
      if (seekReactSyncTimerRef.current !== null) {
        window.clearTimeout(seekReactSyncTimerRef.current);
      }
      seekReactSyncTimerRef.current = window.setTimeout(() => {
        seekReactSyncTimerRef.current = null;
        setCurrentTime(currentTimeRef.current);
      }, 90);

      // 3. Immediate media seek on single tap; smooth throttled + trailing seek when held/scrubbing
      if (isPlaying) {
        lastSyncedMediaTimeRef.current = clamped;
        stopAllAudioNodes();
        syncMediaToTime(clamped, true);
        syncAudioTracks(clamped, true);
      } else {
        const elapsed = nowPerf - lastSeekMediaSyncPerfRef.current;
        if (seekMediaSyncTimerRef.current !== null) {
          window.clearTimeout(seekMediaSyncTimerRef.current);
          seekMediaSyncTimerRef.current = null;
        }
        if (elapsed >= 45) {
          lastSeekMediaSyncPerfRef.current = nowPerf;
          lastSyncedMediaTimeRef.current = clamped;
          syncMediaToTime(clamped, false);
        } else {
          seekMediaSyncTimerRef.current = window.setTimeout(() => {
            seekMediaSyncTimerRef.current = null;
            const targetTime = currentTimeRef.current;
            lastSeekMediaSyncPerfRef.current = performance.now();
            lastSyncedMediaTimeRef.current = targetTime;
            syncMediaToTime(targetTime, false);
          }, Math.max(12, 45 - elapsed));
        }
      }
    },
    [totalDuration, isPlaying, stopAllAudioNodes, syncMediaToTime, syncAudioTracks]
  );

  const handleTogglePlay = useCallback(() => {
    if (totalDuration <= 0) return;
    const nextPlaying = !isPlayingRef.current;
    isPlayingRef.current = nextPlaying;
    if (!nextPlaying) {
      setShuttleSpeed(1);
      shuttleSpeedRef.current = 1;
    }
    if (nextPlaying) {
      setSourcePreviewItem(null);
      const startTime = currentTimeRef.current >= totalDuration ? 0 : currentTimeRef.current;
      // Unlock Web Audio & video elements synchronously within the user gesture
      try {
        if (!audioCtxRef.current) {
          const Ctx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (Ctx) audioCtxRef.current = new Ctx();
        }
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
          void audioCtxRef.current.resume().catch(() => {});
        }
      } catch {
        // ignore AudioContext restriction
      }

      syncMediaToTimeRef.current(startTime, true);

      // Warm-unlock only queued/idle paused videos once inside this user gesture so Clip 2+ never hit autoplay blocks
      for (const [assetId, el] of mediaMapRef.current.entries()) {
        if (!(el instanceof HTMLVideoElement)) continue;
        const isActiveAtStart = clipsRef.current.some(
          (c) =>
            c.assetId === assetId &&
            isVisualPayloadClip(c) &&
            !getTrackControl(trackSettingsRef.current, c.track).hidden &&
            startTime >= c.startTime &&
            startTime < c.startTime + c.duration
        );
        if (
          !shouldUnlockIdleVideo({
            isAlreadyUnlocked: unlockedVideosRef.current.has(el),
            paused: el.paused,
            isCurrentlyActive: isActiveAtStart,
          })
        ) {
          continue;
        }
        const wasMuted = el.muted;
        warmUnlockPendingRef.current.add(assetId);
        el.muted = true;
        void el
          .play()
          .then(() => {
            unlockedVideosRef.current.add(el);
            const tNow = currentTimeRef.current;
            const isNowActiveNow = clipsRef.current.some(
              (c) =>
                c.assetId === assetId &&
                isVisualPayloadClip(c) &&
                !getTrackControl(trackSettingsRef.current, c.track).hidden &&
                tNow >= c.startTime &&
                tNow < c.startTime + c.duration
            );
            warmUnlockPendingRef.current.delete(assetId);
            if (!isPlayingRef.current || !isNowActiveNow) {
              el.pause();
              el.muted = wasMuted;
            } else {
              // Immediately restore target audio/rate/time if playhead already entered this clip
              syncMediaToTimeRef.current(tNow, true);
            }
          })
          .catch(() => {
            warmUnlockPendingRef.current.delete(assetId);
            el.muted = wasMuted;
          });
      }
    }
    setIsPlaying(nextPlaying);
  }, [totalDuration]);

  // Import custom font files (.ttf, .otf, .woff, .woff2) and persist them in IndexedDB
  const handleImportFonts = useCallback(
    async (fileList: FileList): Promise<CustomFont | null> => {
      const added: CustomFont[] = [];
      let lastResolved: CustomFont | null = null;
      const existingNames = new Set([
        ...BUILTIN_FONT_FAMILIES.map((f) => f.toLowerCase()),
        ...customFonts.map((f) => f.family.toLowerCase()),
      ]);
      const existingByFileName = new Map(
        customFonts.map((f) => [f.fileName.toLowerCase(), f])
      );

      for (const file of Array.from(fileList)) {
        const lower = file.name.toLowerCase();
        const isFontFile =
          lower.endsWith('.ttf') ||
          lower.endsWith('.otf') ||
          lower.endsWith('.woff') ||
          lower.endsWith('.woff2') ||
          file.type.startsWith('font/');
        if (!isFontFile) continue;

        const alreadySaved = existingByFileName.get(file.name.toLowerCase());
        if (alreadySaved) {
          lastResolved = alreadySaved;
          continue;
        }

        const baseName =
          file.name
            .replace(/\.[^.]+$/, '')
            .replace(/[_-]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim() || 'Custom Font';

        let family = baseName;
        let suffix = 2;
        while (existingNames.has(family.toLowerCase())) {
          family = `${baseName} ${suffix++}`;
        }
        existingNames.add(family.toLowerCase());

        try {
          const buffer = await file.arrayBuffer();
          const face = new FontFace(family, buffer.slice(0));
          await face.load();
          document.fonts.add(face);
          await document.fonts.ready;

          const fontId = uid('font');
          await saveCustomFontToDb({
            id: fontId,
            family,
            fileName: file.name,
            buffer,
            createdAt: Date.now(),
          });

          const newFont: CustomFont = {
            id: fontId,
            family,
            fileName: file.name,
          };
          added.push(newFont);
          existingByFileName.set(file.name.toLowerCase(), newFont);
          lastResolved = newFont;
        } catch {
          // Ignore invalid/corrupt font binary
        }
      }

      if (added.length > 0) {
        setCustomFonts((prev) => [...prev, ...added]);
        setMediaLoadTick((t) => t + 1);
      }
      return lastResolved;
    },
    [customFonts]
  );

  // Download any famous font from Google Fonts or direct URL and save permanently in IndexedDB
  const handleDownloadAutoFont = useCallback(
    async (requestedFamilyOrUrl: string): Promise<CustomFont | null> => {
      const cleaned = requestedFamilyOrUrl.trim();
      const existing = customFonts.find(
        (f) => f.family.toLowerCase() === cleaned.toLowerCase()
      );
      if (existing) return existing;

      const { family, variants, fileName } = await downloadGoogleFontVariants(cleaned);
      const alreadyByResolved = customFonts.find(
        (f) => f.family.toLowerCase() === family.toLowerCase()
      );
      if (alreadyByResolved) return alreadyByResolved;

      const fontId = uid('autofont');
      const resolvedFileName = fileName || `${family}.woff2`;
      const record = {
        id: fontId,
        family,
        fileName: resolvedFileName,
        variants,
        source: 'auto' as const,
        createdAt: Date.now(),
      };

      const ok = await registerStoredFontRecord(record);
      if (!ok) {
        throw new Error(`Could not register ${family} font face.`);
      }
      await document.fonts.ready;
      await saveCustomFontToDb(record);

      const newFont: CustomFont = {
        id: fontId,
        family,
        fileName: resolvedFileName,
      };
      setCustomFonts((prev) =>
        prev.some((f) => f.family.toLowerCase() === family.toLowerCase()) ? prev : [...prev, newFont]
      );
      setMediaLoadTick((t) => t + 1);
      return newFont;
    },
    [customFonts]
  );

  const handleRemoveCustomFont = useCallback(async (fontId: string) => {
    await deleteCustomFontFromDb(fontId);
    setCustomFonts((prev) => prev.filter((f) => f.id !== fontId));
    setMediaLoadTick((t) => t + 1);
  }, []);

  const handleDownloadTransition = useCallback(async (preset: TransitionPreset) => {
    await saveTransitionToDb(preset);
    setDownloadedTransitionIds((prev) =>
      prev.includes(preset.id) ? prev : [...prev, preset.id]
    );
  }, []);

  const handleDownloadAllTransitions = useCallback(async () => {
    const installed = new Set(downloadedTransitionIds);
    const pending = TRANSITIONS_CATALOG.filter((t) => !t.builtIn && !installed.has(t.id));
    if (pending.length === 0) return;
    await Promise.all(pending.map((p) => saveTransitionToDb(p)));
    setDownloadedTransitionIds((prev) =>
      Array.from(new Set([...prev, ...pending.map((p) => p.id)]))
    );
  }, [downloadedTransitionIds]);

  const handleApplyTransition = useCallback(
    (type: TransitionType, edge: 'in' | 'out', defaultDuration: number) => {
      if (selectedClipIds.length === 0) return;
      const idSet = new Set(selectedClipIds);
      commitClips((prev) =>
        prev.map((c) => {
          if (
            !idSet.has(c.id) ||
            isAudioTrack(c.track) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          return edge === 'in'
            ? {
                ...c,
                transitionIn: type,
                transitionInDuration: c.transitionInDuration ?? defaultDuration,
              }
            : {
                ...c,
                transitionOut: type,
                transitionOutDuration: c.transitionOutDuration ?? defaultDuration,
              };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  const handleApplySeamTransition = useCallback(
    (
      prevClipId: string,
      nextClipId: string,
      transitionType: TransitionType,
      duration: number
    ) => {
      commitClips((prev) =>
        prev.map((c) => {
          if (getTrackControl(trackSettingsRef.current, c.track).locked) return c;
          if (c.id === nextClipId) {
            return {
              ...c,
              transitionIn: transitionType,
              transitionInDuration: duration,
            };
          }
          if (c.id === prevClipId) {
            return {
              ...c,
              transitionOut: 'none',
            };
          }
          return c;
        })
      );
    },
    [commitClips]
  );

  const handleQuickAddTransition = useCallback(
    (type: TransitionType, defaultDuration: number) => {
      const renderables = clipsRef.current.filter(
        (c) => !isAudioTrack(c.track) && !getTrackControl(trackSettingsRef.current, c.track).locked
      );
      if (renderables.length === 0) return;

      const selectedRenderableIds = new Set(
        selectedClipIds.filter((id) => renderables.some((c) => c.id === id))
      );

      // 1. If user has renderable clip(s) selected, apply directly & cleanly
      if (selectedRenderableIds.size > 0) {
        const clearingPrevIds = new Set<string>();
        for (const c of renderables) {
          if (!selectedRenderableIds.has(c.id)) continue;
          const prevNeighbor = renderables.find(
            (p) =>
              p.id !== c.id &&
              p.track === c.track &&
              Math.abs(p.startTime + p.duration - c.startTime) <= 0.14
          );
          if (prevNeighbor) clearingPrevIds.add(prevNeighbor.id);
        }
        commitClips((prev) =>
          prev.map((c) => {
            if (getTrackControl(trackSettingsRef.current, c.track).locked) return c;
            if (selectedRenderableIds.has(c.id)) {
              return {
                ...c,
                transitionIn: type,
                transitionInDuration: c.transitionInDuration ?? defaultDuration,
              };
            }
            if (clearingPrevIds.has(c.id)) {
              return { ...c, transitionOut: 'none' };
            }
            return c;
          })
        );
        return;
      }

      // 2. Otherwise auto-target the touching seam nearest to playhead (or clip at/nearest playhead)
      const byTrack = new Map<string, TimelineClip[]>();
      for (const c of renderables) {
        const list = byTrack.get(c.track) ?? [];
        list.push(c);
        byTrack.set(c.track, list);
      }

      let bestSeam: { prev: TimelineClip; next: TimelineClip; dist: number } | null = null;
      for (const trackList of byTrack.values()) {
        const sorted = [...trackList].sort((a, b) => a.startTime - b.startTime);
        for (let i = 0; i < sorted.length - 1; i++) {
          const prev = sorted[i];
          const next = sorted[i + 1];
          if (Math.abs(prev.startTime + prev.duration - next.startTime) <= 0.14) {
            const dist = Math.abs(next.startTime - currentTime);
            if (!bestSeam || dist < bestSeam.dist) {
              bestSeam = { prev, next, dist };
            }
          }
        }
      }

      if (bestSeam) {
        handleApplySeamTransition(
          bestSeam.prev.id,
          bestSeam.next.id,
          type,
          defaultDuration
        );
        setSelectedClipIds([bestSeam.next.id]);
        return;
      }

      // 3. Fallback: clip currently under playhead, else first visual/renderable clip
      const underPlayhead =
        renderables.find(
          (c) => currentTime >= c.startTime && currentTime <= c.startTime + c.duration
        ) ??
        [...renderables].sort(
          (a, b) =>
            (isVisualPayloadClip(a) ? 0 : 1) - (isVisualPayloadClip(b) ? 0 : 1) ||
            a.startTime - b.startTime
        )[0];

      if (underPlayhead) {
        commitClips((prev) =>
          prev.map((c) =>
            c.id === underPlayhead.id
              ? {
                  ...c,
                  transitionIn: type,
                  transitionInDuration: c.transitionInDuration ?? defaultDuration,
                }
              : c
          )
        );
        setSelectedClipIds([underPlayhead.id]);
      }
    },
    [selectedClipIds, currentTime, commitClips, handleApplySeamTransition]
  );

  const handleApplyTransitionToAll = useCallback(
    (type: TransitionType, duration: number) => {
      const renderables = clipsRef.current.filter(
        (c) => !isAudioTrack(c.track) && !getTrackControl(trackSettingsRef.current, c.track).locked
      );
      if (renderables.length === 0) return;

      const byTrack = new Map<string, TimelineClip[]>();
      for (const c of renderables) {
        const list = byTrack.get(c.track) ?? [];
        list.push(c);
        byTrack.set(c.track, list);
      }

      const applyInIds = new Set<string>();
      const clearOutIds = new Set<string>();
      for (const trackList of byTrack.values()) {
        const sorted = [...trackList].sort((a, b) => a.startTime - b.startTime);
        if (sorted.length === 1) {
          applyInIds.add(sorted[0].id);
        } else {
          for (let i = 1; i < sorted.length; i++) {
            applyInIds.add(sorted[i].id);
            clearOutIds.add(sorted[i - 1].id);
          }
        }
      }

      commitClips((prev) =>
        prev.map((c) => {
          if (getTrackControl(trackSettingsRef.current, c.track).locked) return c;
          if (!applyInIds.has(c.id) && !clearOutIds.has(c.id)) return c;
          return {
            ...c,
            ...(applyInIds.has(c.id)
              ? { transitionIn: type, transitionInDuration: duration }
              : {}),
            ...(clearOutIds.has(c.id) ? { transitionOut: 'none' } : {}),
          };
        })
      );
    },
    [commitClips]
  );

  const handleApplyBgFillToAll = useCallback(
    (patch: Pick<TimelineClip, 'mediaFitMode' | 'bgFillMode' | 'bgBlurStrength' | 'bgColor'>) => {
      let count = 0;
      commitClips((prev) =>
        prev.map((c) => {
          if (!isVisualPayloadClip(c)) return c;
          if (getTrackControl(trackSettingsRef.current, c.track).locked) return c;
          count += 1;
          return { ...c, ...patch };
        })
      );
      if (count > 0) {
        setExtractAudioBanner({
          kind: 'success',
          title: 'Background & Fit',
          message: `Applied ${
            patch.bgFillMode === 'blur'
              ? 'blurred background'
              : patch.bgFillMode === 'color'
                ? 'solid background color'
                : 'default black background'
          } (${patch.mediaFitMode === 'contain' ? 'Fit Full' : 'Fill Screen'}) to ${count} visual clip${count === 1 ? '' : 's'}.`,
        });
      }
    },
    [commitClips]
  );

  const refineVideoClipReframesAsync = useCallback(
    (
      targetRatio: AspectRatio,
      prevRatio: AspectRatio,
      onlyClipIds?: string[],
      trackAllVideoMotion = true
    ) => {
      if (typeof document === 'undefined') return;
      const gen = ++motionTrackGenRef.current;
      const filterSet = onlyClipIds ? new Set(onlyClipIds) : null;

      const candidates = clipsRef.current.filter((c) => {
        if (filterSet && !filterSet.has(c.id)) return false;
        if (!isVisualPayloadClip(c) || getTrackControl(trackSettingsRef.current, c.track).locked) {
          return false;
        }
        const asset = allAssetsByIdRef.current.get(c.assetId);
        if (!asset || asset.type === 'motion' || !asset.url) return false;
        if (asset.type === 'image') {
          const el = mediaMapRef.current.get(asset.id);
          const isImgReady =
            typeof HTMLImageElement !== 'undefined' &&
            el instanceof HTMLImageElement &&
            el.complete &&
            el.naturalWidth > 0;
          return !isImgReady;
        }
        return asset.type === 'video' && trackAllVideoMotion;
      });

      if (candidates.length === 0) return;

      const imageCandidates = candidates.filter(
        (c) => allAssetsByIdRef.current.get(c.assetId)?.type === 'image'
      );
      for (const clip of imageCandidates.slice(0, 16)) {
        const asset = allAssetsByIdRef.current.get(clip.assetId);
        if (!asset?.url) continue;
        const img = new Image();
        if (
          !asset.url.startsWith('blob:') &&
          !asset.url.startsWith('data:') &&
          !asset.url.startsWith('/')
        ) {
          img.crossOrigin = 'anonymous';
        }
        img.onload = () => {
          if (motionTrackGenRef.current !== gen || aspectRatioRef.current !== targetRatio) return;
          const liveClip = clipsRef.current.find((c) => c.id === clip.id);
          if (!liveClip) return;
          const patch = computeReframedClipPatch({
            clip: liveClip,
            asset,
            targetRatio,
            mediaEl: img,
            prevRatio,
          });
          if (!patch) return;
          setClips((prev) =>
            prev.map((c) => (c.id === clip.id ? { ...c, ...patch } : c))
          );
        };
        img.src = asset.url;
      }

      const videoCandidates = candidates.filter(
        (c) => allAssetsByIdRef.current.get(c.assetId)?.type === 'video'
      );
      if (videoCandidates.length === 0) return;

      const trackSingleVideoClip = (clip: TimelineClip) =>
        new Promise<boolean>((resolve) => {
          if (motionTrackGenRef.current !== gen || aspectRatioRef.current !== targetRatio) {
            resolve(false);
            return;
          }
          const asset = allAssetsByIdRef.current.get(clip.assetId);
          if (!asset?.url) {
            resolve(false);
            return;
          }

          const probe = document.createElement('video');
          probe.muted = true;
          probe.playsInline = true;
          probe.preload = 'auto';
          if (
            !asset.url.startsWith('blob:') &&
            !asset.url.startsWith('data:') &&
            !asset.url.startsWith('/')
          ) {
            probe.crossOrigin = 'anonymous';
          }

          let finished = false;
          const finish = (didTrack: boolean) => {
            if (finished) return;
            finished = true;
            window.clearTimeout(overallTimer);
            probe.onloadeddata = null;
            probe.onseeked = null;
            probe.onerror = null;
            try {
              probe.pause();
              probe.removeAttribute('src');
              probe.load();
            } catch {
              // ignore cleanup errors
            }
            resolve(didTrack);
          };

          const overallTimer = window.setTimeout(() => finish(false), 12000);

          const seekProbeTo = (targetSec: number) =>
            new Promise<void>((resSeek) => {
              if (Math.abs(probe.currentTime - targetSec) < 0.06 && probe.readyState >= 2) {
                resSeek();
                return;
              }
              let settled = false;
              const done = () => {
                if (settled) return;
                settled = true;
                window.clearTimeout(tId);
                probe.removeEventListener('seeked', done);
                probe.removeEventListener('error', done);
                resSeek();
              };
              const tId = window.setTimeout(done, 1100);
              probe.addEventListener('seeked', done, { once: true });
              probe.addEventListener('error', done, { once: true });
              try {
                probe.currentTime = targetSec;
              } catch {
                done();
              }
            });

          probe.onerror = () => finish(false);
          probe.onloadeddata = async () => {
            try {
              if (
                motionTrackGenRef.current !== gen ||
                aspectRatioRef.current !== targetRatio ||
                probe.videoWidth <= 0 ||
                probe.videoHeight <= 0
              ) {
                finish(false);
                return;
              }

              const liveClip = clipsRef.current.find((c) => c.id === clip.id);
              if (!liveClip) {
                finish(false);
                return;
              }

              // Skip full scan if source ratio already matches or is narrower than target canvas
              const targetAspect =
                ASPECT_RATIO_DIMENSIONS[targetRatio].width /
                ASPECT_RATIO_DIMENSIONS[targetRatio].height;
              const srcAspect = probe.videoWidth / probe.videoHeight;
              if (
                Math.abs(srcAspect - targetAspect) < 0.04 &&
                !liveClip.keyframes?.some((k) => k.id.startsWith('kf_track_'))
              ) {
                const patch = computeReframedClipPatch({
                  clip: liveClip,
                  asset,
                  targetRatio,
                  mediaEl: probe,
                  prevRatio,
                });
                if (patch) {
                  setClips((prev) =>
                    prev.map((c) => (c.id === clip.id ? { ...c, ...patch } : c))
                  );
                }
                finish(true);
                return;
              }

              const dur = Math.max(0.2, liveClip.duration);
              const sampleCount = clamp(Math.round(dur / 0.85) + 1, 3, 12);
              const maxMediaSec =
                Number.isFinite(probe.duration) && probe.duration > 0.2
                  ? Math.max(0, probe.duration - 0.08)
                  : (liveClip.sourceOffset ?? 0) + dur * (liveClip.speed ?? 1);

              const samples: SampledSceneFocusFrame[] = [];
              let prevRgba: Uint8ClampedArray | null = null;

              for (let i = 0; i < sampleCount; i++) {
                if (motionTrackGenRef.current !== gen || aspectRatioRef.current !== targetRatio) {
                  finish(false);
                  return;
                }
                const localTime = sampleCount === 1 ? 0 : (dur * i) / (sampleCount - 1);
                const rawMediaSec =
                  (liveClip.sourceOffset ?? 0) + localTime * (liveClip.speed ?? 1);
                const seekSec = clamp(rawMediaSec, 0, maxMediaSec);
                await seekProbeTo(seekSec);
                const currRgba = captureSampleFrameRgba(probe);
                const focus = detectMediaSceneFocus(probe, liveClip, seekSec, prevRgba);
                samples.push({ localTime, focus });
                if (currRgba) prevRgba = currRgba;
              }

              if (motionTrackGenRef.current !== gen || aspectRatioRef.current !== targetRatio) {
                finish(false);
                return;
              }

              const latestClip = clipsRef.current.find((c) => c.id === clip.id);
              if (!latestClip) {
                finish(false);
                return;
              }

              const trackPatch = buildMotionTrackingClipPatch({
                clip: latestClip,
                asset,
                targetRatio,
                samples,
                srcW: probe.videoWidth,
                srcH: probe.videoHeight,
              });
              if (trackPatch) {
                setClips((prev) =>
                  prev.map((c) => (c.id === clip.id ? { ...c, ...trackPatch } : c))
                );
              }
              finish(Boolean(trackPatch));
            } catch {
              finish(false);
            }
          };

          probe.src = asset.url;
        });

      void (async () => {
        let trackedVideos = 0;
        for (const vClip of videoCandidates.slice(0, 24)) {
          if (motionTrackGenRef.current !== gen || aspectRatioRef.current !== targetRatio) break;
          const ok = await trackSingleVideoClip(vClip);
          if (ok) trackedVideos += 1;
        }
        if (
          trackedVideos > 0 &&
          motionTrackGenRef.current === gen &&
          aspectRatioRef.current === targetRatio
        ) {
          setExtractAudioBanner({
            kind: 'success',
            title: `Motion Focus (${targetRatio})`,
            message: `Focused & tracked movement across ${trackedVideos} video clip${
              trackedVideos === 1 ? '' : 's'
            } automatically.`,
          });
        }
      })();
    },
    []
  );

  const handleChangeAspectRatio = useCallback(
    (nextRatio: AspectRatio) => {
      const prevRatio = aspectRatioRef.current;
      aspectRatioRef.current = nextRatio;
      setAspectRatio(nextRatio);

      const currentClips = clipsRef.current;
      if (currentClips.length === 0) return;

      const { clips: reframedClips, reframedCount } = reframeTimelineClipsForAspectRatio({
        clips: currentClips,
        assetById: allAssetsByIdRef.current,
        targetRatio: nextRatio,
        prevRatio,
        mediaMap: mediaMapRef.current,
        currentTime: currentTimeRef.current,
        trackSettings: trackSettingsRef.current,
      });

      const changed = reframedClips.some((c, i) => c !== currentClips[i]);
      if (changed) {
        commitClips(() => reframedClips, true);
      }

      refineVideoClipReframesAsync(nextRatio, prevRatio, undefined, true);

      if (reframedCount > 0) {
        setExtractAudioBanner({
          kind: 'success',
          title: `Smart Scene Focus (${nextRatio})`,
          message: `Focused ${reframedCount} clip${
            reframedCount === 1 ? '' : 's'
          } on main scene & tracking movement across videos...`,
        });
      }
    },
    [commitClips, refineVideoClipReframesAsync]
  );

  const handleAutoFocusClip = useCallback(
    (clipId: string) => {
      const target = clipsRef.current.find((c) => c.id === clipId);
      if (!target || getTrackControl(trackSettingsRef.current, target.track).locked) return;
      const asset = allAssetsByIdRef.current.get(target.assetId);
      if (!asset || asset.type === 'motion') return;

      const el = mediaMapRef.current.get(asset.id);
      const localT = clamp(currentTimeRef.current - target.startTime, 0, target.duration);
      const mediaTime = Math.max(0, (target.sourceOffset ?? 0) + localT * (target.speed ?? 1));
      const patch = computeReframedClipPatch({
        clip: target,
        asset,
        targetRatio: aspectRatioRef.current,
        mediaEl: el,
        mediaTime,
        prevRatio: aspectRatioRef.current,
        forceFocus: true,
      });
      if (!patch) return;
      commitClips(
        (prev) => prev.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
        true
      );
      refineVideoClipReframesAsync(aspectRatioRef.current, aspectRatioRef.current, [clipId], true);
    },
    [commitClips, refineVideoClipReframesAsync]
  );

  const handleAutoFocusAllClips = useCallback(() => {
    const activeRatio = aspectRatioRef.current;
    const currentClips = clipsRef.current;
    if (currentClips.length === 0) return;

    const { clips: reframedClips, reframedCount } = reframeTimelineClipsForAspectRatio({
      clips: currentClips,
      assetById: allAssetsByIdRef.current,
      targetRatio: activeRatio,
      prevRatio: activeRatio,
      mediaMap: mediaMapRef.current,
      currentTime: currentTimeRef.current,
      trackSettings: trackSettingsRef.current,
    });

    if (reframedClips.some((c, i) => c !== currentClips[i])) {
      commitClips(() => reframedClips, true);
    }

    refineVideoClipReframesAsync(activeRatio, activeRatio, undefined, true);

    if (reframedCount > 0) {
      setExtractAudioBanner({
        kind: 'success',
        title: `Focus Movement (${activeRatio})`,
        message: `Tracking main scene movement across all ${reframedCount} visual clip${
          reframedCount === 1 ? '' : 's'
        }...`,
      });
    }
  }, [commitClips, refineVideoClipReframesAsync]);

  const handleAddMarker = useCallback(
    (timeArg?: number, labelArg?: string, colorArg?: TimelineMarkerColor) => {
      const t = Number(Math.max(0, timeArg ?? currentTimeRef.current).toFixed(3));
      const existingCount = markersRef.current.filter((m) => m.kind !== 'beat').length;
      const newMarker: TimelineMarker = {
        id: uid('mkr'),
        time: t,
        label: labelArg?.trim() || `M${existingCount + 1}`,
        color: colorArg ?? 'cyan',
        kind: 'marker',
      };
      setMarkers((prev) => [...prev, newMarker].sort((a, b) => a.time - b.time));
    },
    []
  );

  const handleDeleteMarker = useCallback((markerId: string) => {
    setMarkers((prev) => prev.filter((m) => m.id !== markerId));
  }, []);

  const handleJumpMarker = useCallback(
    (dir: 'prev' | 'next') => {
      const sorted = [...markersRef.current].sort((a, b) => a.time - b.time);
      if (sorted.length === 0) return;
      const cur = currentTimeRef.current;
      if (dir === 'next') {
        const found = sorted.find((m) => m.time > cur + 0.05);
        handleSeek(found ? found.time : sorted[0].time);
      } else {
        const rev = [...sorted].reverse();
        const found = rev.find((m) => m.time < cur - 0.05);
        handleSeek(found ? found.time : sorted[sorted.length - 1].time);
      }
    },
    [handleSeek]
  );

  const handleJumpEditPoint = useCallback(
    (direction: 'prev' | 'next') => {
      const target = findAdjacentEditPoint(
        clipsRef.current,
        currentTimeRef.current,
        direction,
        totalDuration
      );
      if (target !== null) handleSeek(target);
    },
    [totalDuration, handleSeek]
  );

  const handleSelectRelativeToPlayhead = useCallback((direction: 'forward' | 'backward') => {
    const ids = getClipIdsRelativeToPlayhead(
      clipsRef.current,
      currentTimeRef.current,
      direction,
      (track) => Boolean(getTrackControl(trackSettingsRef.current, track).locked)
    );
    const expanded = expandSelectionWithGroups(ids, clipsRef.current);
    setSelectedClipIds(expanded);
    setExtractAudioBanner({
      kind: 'success',
      title: direction === 'forward' ? 'Selected Right of Playhead' : 'Selected Left of Playhead',
      message: `Selected ${expanded.length} clip${expanded.length === 1 ? '' : 's'} on unlocked tracks.`,
    });
  }, []);

  const handleSplitAtAllMarkers = useCallback(() => {
    const markerTimes = markersRef.current.map((m) => m.time);
    if (markerTimes.length === 0) {
      setExtractAudioBanner({
        kind: 'error',
        title: 'No Markers Found',
        message: 'Add timeline markers (Shift+M) or beat markers first, then split at markers.',
      });
      return;
    }
    let counter = 0;
    let totalSplits = 0;
    commitClips((prev) => {
      const res = splitClipsAtCutTimes(
        prev,
        markerTimes,
        () => `mcut_${Date.now().toString(36)}_${++counter}`,
        (track) => Boolean(getTrackControl(trackSettingsRef.current, track).locked)
      );
      totalSplits = res.splitCount;
      return res.clips;
    }, true);
    setExtractAudioBanner({
      kind: totalSplits > 0 ? 'success' : 'error',
      title: totalSplits > 0 ? 'Split at All Markers' : 'No Clips Crossed Markers',
      message:
        totalSplits > 0
          ? `Created ${totalSplits} cut${totalSplits === 1 ? '' : 's'} across unlocked tracks.`
          : 'No unlocked clips overlapped your marker timestamps.',
    });
  }, [commitClips]);

  const handleFreezeFrameAtPlayhead = useCallback(() => {
    const t = Math.max(0, currentTimeRef.current);
    const activeClips = clipsRef.current;
    if (activeClips.length === 0) return;

    const dims = ASPECT_RATIO_DIMENSIONS[aspectRatioRef.current];
    const width = Math.max(320, Math.round(dims.width));
    const height = Math.max(180, Math.round(dims.height));
    const offscreen = document.createElement('canvas');
    offscreen.width = width;
    offscreen.height = height;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;

    const hiddenTracks = Object.fromEntries(
      Object.entries(trackSettingsRef.current).map(([k, v]) => [k, Boolean(v.hidden)])
    );
    renderFrameToContext(ctx, width, height, t, activeClips, allAssets, mediaMapRef.current, {
      hideSelectionOutline: true,
      hiddenTracks,
      trackOrder: trackOrderRef.current,
    });

    offscreen.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const freezeId = uid('asset_freeze');
      const freezeDur = 2.5;
      const fileName = `Freeze Frame ${t.toFixed(1)}s.png`;
      const newAsset: MediaAsset = {
        id: freezeId,
        name: fileName,
        type: 'image',
        url,
        thumbnailUrl: url,
        duration: freezeDur,
        width,
        height,
      };
      void saveMediaBlobToDb(freezeId, blob, fileName).catch(() => {});
      setAssets((prev) => [newAsset, ...prev]);

      const targetTrackId = findOrExpandTrackForSpan(
        activeClips,
        'V',
        t,
        freezeDur,
        trackSettingsRef.current,
        'V1',
        extraTrackIdsRef.current
      );
      if (!extraTrackIdsRef.current.includes(targetTrackId) && targetTrackId !== 'V1') {
        setExtraTrackIds((prev) =>
          prev.includes(targetTrackId) ? prev : [...prev, targetTrackId]
        );
      }
      const freezeClip: TimelineClip = {
        ...createDefaultClipProps(newAsset, targetTrackId, t, freezeDur),
        sourceOffset: 0,
      };
      commitClips((prev) => [...prev, freezeClip], true);
      setSelectedClipIds([freezeClip.id]);
      setExtractAudioBanner({
        kind: 'success',
        title: 'Freeze Frame Added',
        message: `Captured ${fileName} (${freezeDur.toFixed(1)}s) at playhead.`,
      });
    }, 'image/png');
  }, [allAssets, commitClips, setSelectedClipIds]);

  const handleAutoCutSilence = useCallback(async () => {
    const currentClips = clipsRef.current;
    if (currentClips.length === 0 || isDetectingSilenceOrBeats) return;
    setIsDetectingSilenceOrBeats(true);
    try {
      const { segments } = await detectOfflineSpeechSegments(
        currentClips,
        allAssets,
        new Map()
      );
      if (!segments || segments.length === 0) {
        setExtractAudioBanner({
          kind: 'error',
          title: 'No Speech Detected',
          message: 'Add a voiceover or video with audio to automatically cut silent pauses.',
        });
        return;
      }

      const maxEnd = currentClips.reduce((acc, c) => Math.max(acc, c.startTime + c.duration), 0);
      const minGapSec = 0.65;
      const padSec = 0.12;
      const sorted = [...segments].sort((a, b) => a.startTime - b.startTime);
      const cutRanges: Array<{ start: number; end: number }> = [];

      for (let i = 0; i < sorted.length - 1; i++) {
        const gapStart = sorted[i].endTime + padSec;
        const gapEnd = sorted[i + 1].startTime - padSec;
        if (gapEnd - gapStart >= minGapSec) {
          cutRanges.push({ start: gapStart, end: gapEnd });
        }
      }
      if (maxEnd - (sorted[sorted.length - 1].endTime + padSec) >= Math.max(minGapSec, 1.0)) {
        cutRanges.push({ start: sorted[sorted.length - 1].endTime + padSec, end: maxEnd });
      }

      if (cutRanges.length === 0) {
        setExtractAudioBanner({
          kind: 'success',
          title: 'Timeline Already Tight',
          message: 'No long silent pauses (> 0.65s) were found.',
        });
        return;
      }

      const totalRemoved = cutRanges.reduce((sum, r) => sum + (r.end - r.start), 0);
      const mapTimeAfterCuts = (origT: number) => {
        let shift = 0;
        for (const r of cutRanges) {
          if (origT >= r.end) shift += r.end - r.start;
          else if (origT > r.start) shift += origT - r.start;
        }
        return Math.max(0, origT - shift);
      };

      const nextClips: TimelineClip[] = [];
      for (const clip of currentClips) {
        if (getTrackControl(trackSettingsRef.current, clip.track).locked) {
          nextClips.push(clip);
          continue;
        }
        const clipStart = clip.startTime;
        const clipEnd = clip.startTime + clip.duration;
        const keepSpans: Array<{ start: number; end: number }> = [];
        let cursor = clipStart;

        for (const r of cutRanges) {
          if (r.end <= cursor) continue;
          if (r.start >= clipEnd) break;
          if (r.start > cursor) {
            keepSpans.push({ start: cursor, end: Math.min(r.start, clipEnd) });
          }
          cursor = Math.max(cursor, r.end);
        }
        if (cursor < clipEnd) {
          keepSpans.push({ start: cursor, end: clipEnd });
        }

        const speed = Math.max(0.1, clip.speed ?? 1);
        keepSpans.forEach((span, idx) => {
          const segDur = span.end - span.start;
          if (segDur < 0.08) return;
          const offsetDelta = (span.start - clipStart) * speed;
          nextClips.push({
            ...clip,
            id: idx === 0 ? clip.id : uid('clip'),
            startTime: Number(mapTimeAfterCuts(span.start).toFixed(3)),
            duration: Number(segDur.toFixed(3)),
            sourceOffset: Number(((clip.sourceOffset ?? 0) + offsetDelta).toFixed(3)),
          });
        });
      }

      commitClips(() => nextClips, true);
      setExtractAudioBanner({
        kind: 'success',
        title: `Removed ${cutRanges.length} Silent Pause${cutRanges.length === 1 ? '' : 's'}`,
        message: `Jump-cut ${totalRemoved.toFixed(1)}s of dead air across unlocked tracks.`,
      });
    } finally {
      setIsDetectingSilenceOrBeats(false);
    }
  }, [allAssets, commitClips, isDetectingSilenceOrBeats]);

  const handleDetectBeatMarkers = useCallback(async () => {
    const currentClips = clipsRef.current;
    if (currentClips.length === 0 || isDetectingSilenceOrBeats) return;
    setIsDetectingSilenceOrBeats(true);
    try {
      const result = await detectAudioBeatsFromTimeline(currentClips, allAssets);
      if (result.beats.length === 0) {
        setExtractAudioBanner({
          kind: 'error',
          title: 'No Beats Found',
          message: 'Add music or rhythmic audio to generate timeline beat markers.',
        });
        return;
      }
      const beatMarkers: TimelineMarker[] = result.beats.map((t, i) => ({
        id: uid('beat'),
        time: t,
        label: `B${i + 1}`,
        color: 'amber',
        kind: 'beat',
      }));
      setMarkers((prev) => [
        ...prev.filter((m) => m.kind !== 'beat'),
        ...beatMarkers,
      ].sort((a, b) => a.time - b.time));
      setExtractAudioBanner({
        kind: 'success',
        title: `Beat Sync Ready${result.bpmEstimate ? ` (~${Math.round(result.bpmEstimate)} BPM)` : ''}`,
        message: `Placed ${beatMarkers.length} golden beat markers along the timeline ruler.`,
      });
    } finally {
      setIsDetectingSilenceOrBeats(false);
    }
  }, [allAssets, isDetectingSilenceOrBeats]);

  const handleApplySpeedRamp = useCallback(
    (clipId: string, presetId: SpeedRampPresetId) => {
      const target = clipsRef.current.find((c) => c.id === clipId);
      if (!target || getTrackControl(trackSettingsRef.current, target.track).locked) return;
      const preset = SPEED_RAMP_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;

      if (presetId === 'none' || preset.segments.length === 0) {
        commitClips(
          (prev) =>
            prev.map((c) =>
              c.id === clipId ? { ...c, speed: 1, speedRamp: 'none' } : c
            ),
          true
        );
        return;
      }

      const totalMediaSpan = Math.max(0.2, target.duration * Math.max(0.1, target.speed ?? 1));
      const baseOffset = target.sourceOffset ?? 0;
      const newSegments: TimelineClip[] = [];
      let cursorTimeline = target.startTime;
      let cursorSource = baseOffset;

      preset.segments.forEach((seg, idx) => {
        const frac = Math.max(0.01, seg.fracEnd - seg.fracStart);
        const segMedia = totalMediaSpan * frac;
        const segSpeed = clamp(seg.speed, 0.25, 4);
        const segTimelineDur = Math.max(0.1, segMedia / segSpeed);
        newSegments.push({
          ...target,
          id: idx === 0 ? target.id : uid('clip'),
          startTime: Number(cursorTimeline.toFixed(3)),
          duration: Number(segTimelineDur.toFixed(3)),
          sourceOffset: Number(cursorSource.toFixed(3)),
          speed: segSpeed,
          speedRamp: presetId,
        });
        cursorTimeline += segTimelineDur;
        cursorSource += segMedia;
      });

      const oldEnd = target.startTime + target.duration;
      const deltaEnd = cursorTimeline - oldEnd;

      commitClips((prev) => {
        const out: TimelineClip[] = [];
        for (const c of prev) {
          if (c.id === clipId) {
            out.push(...newSegments);
          } else if (c.track === target.track && c.startTime >= oldEnd - 0.01 && Math.abs(deltaEnd) > 0.02) {
            out.push({
              ...c,
              startTime: Math.max(0, Number((c.startTime + deltaEnd).toFixed(3))),
            });
          } else {
            out.push(c);
          }
        }
        return out;
      }, true);
      setSelectedClipIds(newSegments.map((s) => s.id));
      setExtractAudioBanner({
        kind: 'success',
        title: `Speed Ramp: ${preset.label}`,
        message: `Split clip into ${newSegments.length} timed segments (${preset.description}).`,
      });
    },
    [commitClips, setSelectedClipIds]
  );

  const handleCopyClipStyle = useCallback((clipIdArg?: string) => {
    const id = clipIdArg ?? selectedClipIdsRef.current[0];
    if (!id) return;
    const src = clipsRef.current.find((c) => c.id === id);
    if (!src) return;
    const stylePatch: Partial<TimelineClip> = {
      scale: src.scale,
      scaleX: src.scaleX,
      scaleY: src.scaleY,
      rotation: src.rotation,
      flipH: src.flipH,
      flipV: src.flipV,
      opacity: src.opacity,
      blendMode: src.blendMode,
      blendIntensity: src.blendIntensity,
      brightness: src.brightness,
      contrast: src.contrast,
      saturation: src.saturation,
      warmth: src.warmth,
      blur: src.blur,
      vignette: src.vignette,
      filterPreset: src.filterPreset,
      glowColor: src.glowColor,
      glowIntensity: src.glowIntensity,
      fxPreset: src.fxPreset,
      fxIntensity: src.fxIntensity,
      borderEnabled: src.borderEnabled,
      borderStyle: src.borderStyle,
      borderColor: src.borderColor,
      borderWidth: src.borderWidth,
      framePreset: src.framePreset,
      frameColor: src.frameColor,
      frameThickness: src.frameThickness,
      maskShape: src.maskShape,
      maskWidth: src.maskWidth,
      maskHeight: src.maskHeight,
      maskFeather: src.maskFeather,
      animationIn: src.animationIn,
      animationInDuration: src.animationInDuration,
      animationOut: src.animationOut,
      animationOutDuration: src.animationOutDuration,
      animationCombo: src.animationCombo,
      animationIntensity: src.animationIntensity,
      mediaFitMode: src.mediaFitMode,
      bgFillMode: src.bgFillMode,
      bgBlurStrength: src.bgBlurStrength,
      bgColor: src.bgColor,
    };
    setCopiedClipStyle(stylePatch);
    setExtractAudioBanner({
      kind: 'success',
      title: 'Style Copied',
      message: `Copied color, effects, transform & animations from "${src.name}".`,
    });
  }, []);

  const handlePasteClipStyle = useCallback(() => {
    if (!copiedClipStyle) return;
    const targets = selectedClipIdsRef.current;
    if (targets.length === 0) return;
    const targetSet = new Set(targets);
    commitClips(
      (prev) =>
        prev.map((c) =>
          targetSet.has(c.id) && !getTrackControl(trackSettingsRef.current, c.track).locked
            ? { ...c, ...copiedClipStyle }
            : c
        ),
      true
    );
    setExtractAudioBanner({
      kind: 'success',
      title: 'Style Pasted',
      message: `Applied copied style to ${targets.length} selected clip${targets.length === 1 ? '' : 's'}.`,
    });
  }, [commitClips, copiedClipStyle]);

  const handleRippleDeleteSelected = useCallback(() => {
    const sel = selectedClipIdsRef.current;
    if (sel.length === 0) return;
    const selSet = new Set(sel);
    const removed = clipsRef.current.filter(
      (c) => selSet.has(c.id) && !getTrackControl(trackSettingsRef.current, c.track).locked
    );
    if (removed.length === 0) return;

    const shiftByTrack = new Map<string, Array<{ end: number; dur: number }>>();
    for (const c of removed) {
      const list = shiftByTrack.get(c.track) ?? [];
      list.push({ end: c.startTime + c.duration, dur: c.duration });
      shiftByTrack.set(c.track, list);
    }

    commitClips((prev) => {
      return prev
        .filter((c) => !(selSet.has(c.id) && !getTrackControl(trackSettingsRef.current, c.track).locked))
        .map((c) => {
          const shifts = shiftByTrack.get(c.track);
          if (!shifts) return c;
          const totalShift = shifts
            .filter((s) => c.startTime >= s.end - 0.02)
            .reduce((acc, s) => acc + s.dur, 0);
          if (totalShift <= 0) return c;
          return {
            ...c,
            startTime: Math.max(0, Number((c.startTime - totalShift).toFixed(3))),
          };
        });
    }, true);
    setSelectedClipIds([]);
  }, [commitClips, setSelectedClipIds]);

  const handleTrimClipToPlayhead = useCallback(
    (side: 'left' | 'right') => {
      const t = currentTimeRef.current;
      const selSet = new Set(selectedClipIdsRef.current);
      const candidates = clipsRef.current.filter((c) => {
        if (getTrackControl(trackSettingsRef.current, c.track).locked) return false;
        if (selSet.size > 0 && !selSet.has(c.id)) return false;
        return t > c.startTime + 0.05 && t < c.startTime + c.duration - 0.05;
      });
      if (candidates.length === 0) return;

      commitClips((prev) => {
        const targetMap = new Map(candidates.map((c) => [c.id, c]));
        const shiftsByTrack = new Map<string, { afterTime: number; delta: number }>();
        const updated = prev.map((c) => {
          if (!targetMap.has(c.id)) return c;
          const speed = Math.max(0.1, c.speed ?? 1);
          if (side === 'left') {
            const cutAmt = t - c.startTime;
            shiftsByTrack.set(c.track, { afterTime: c.startTime + c.duration - 0.01, delta: cutAmt });
            return {
              ...c,
              startTime: Number(c.startTime.toFixed(3)),
              duration: Number((c.duration - cutAmt).toFixed(3)),
              sourceOffset: Number(((c.sourceOffset ?? 0) + cutAmt * speed).toFixed(3)),
            };
          } else {
            const cutAmt = c.startTime + c.duration - t;
            shiftsByTrack.set(c.track, { afterTime: c.startTime + c.duration - 0.01, delta: cutAmt });
            return {
              ...c,
              duration: Number((c.duration - cutAmt).toFixed(3)),
            };
          }
        });
        return updated.map((c) => {
          const shift = shiftsByTrack.get(c.track);
          if (shift && !targetMap.has(c.id) && c.startTime >= shift.afterTime) {
            return {
              ...c,
              startTime: Math.max(0, Number((c.startTime - shift.delta).toFixed(3))),
            };
          }
          return c;
        });
      }, true);
    },
    [commitClips]
  );

  const handleCaptureSnapshotPng = useCallback(() => {
    const t = Math.max(0, currentTimeRef.current);
    if (clipsRef.current.length === 0) return;
    const dims = ASPECT_RATIO_DIMENSIONS[aspectRatioRef.current];
    const width = Math.max(320, Math.round(dims.width));
    const height = Math.max(180, Math.round(dims.height));
    const offscreen = document.createElement('canvas');
    offscreen.width = width;
    offscreen.height = height;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;

    const hiddenTracks = Object.fromEntries(
      Object.entries(trackSettingsRef.current).map(([k, v]) => [k, Boolean(v.hidden)])
    );
    renderFrameToContext(ctx, width, height, t, clipsRef.current, allAssets, mediaMapRef.current, {
      hideSelectionOutline: true,
      hiddenTracks,
      trackOrder: trackOrderRef.current,
    });
    offscreen.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = (projectName || 'frame').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
      a.download = `${safeName}-${t.toFixed(1)}s.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      setExtractAudioBanner({
        kind: 'success',
        title: 'Snapshot Saved',
        message: `Downloaded HD PNG frame (${width}×${height}) at ${t.toFixed(1)}s.`,
      });
    }, 'image/png');
  }, [allAssets, projectName]);

  const handleToggleVoiceoverRecord = useCallback(async () => {
    if (isRecordingVoiceover && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setExtractAudioBanner({
        kind: 'error',
        title: 'Microphone Unavailable',
        message: 'This browser does not support live microphone recording.',
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType =
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      voiceRecordChunksRef.current = [];
      voiceRecordStartTimeRef.current = currentTimeRef.current;
      setVoiceoverRecordSeconds(0);
      setIsRecordingVoiceover(true);

      const startedPerf = Date.now();
      voiceRecordTimerRef.current = window.setInterval(() => {
        setVoiceoverRecordSeconds(Math.floor((Date.now() - startedPerf) / 1000));
      }, 250);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          voiceRecordChunksRef.current.push(ev.data);
        }
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        if (voiceRecordTimerRef.current !== null) {
          window.clearInterval(voiceRecordTimerRef.current);
          voiceRecordTimerRef.current = null;
        }
        setIsRecordingVoiceover(false);
        const recDur = Math.max(0.5, Number(((Date.now() - startedPerf) / 1000).toFixed(2)));
        const blob = new Blob(voiceRecordChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) return;

        const url = URL.createObjectURL(blob);
        const assetId = uid('asset_vo');
        const label = `Voiceover ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.webm`;
        const voAsset: MediaAsset = {
          id: assetId,
          name: label,
          type: 'audio',
          url,
          duration: recDur,
        };
        void saveMediaBlobToDb(assetId, blob, label).catch(() => {});
        setAssets((prev) => [voAsset, ...prev]);

        const insertAt = Math.max(0, voiceRecordStartTimeRef.current);
        const targetTrackId = findOrExpandTrackForSpan(
          clipsRef.current,
          'A',
          insertAt,
          recDur,
          trackSettingsRef.current,
          'A1',
          extraTrackIdsRef.current
        );
        if (!extraTrackIdsRef.current.includes(targetTrackId) && targetTrackId !== 'A1') {
          setExtraTrackIds((prev) =>
            prev.includes(targetTrackId) ? prev : [...prev, targetTrackId]
          );
        }
        const voClip: TimelineClip = {
          ...createDefaultClipProps(voAsset, targetTrackId, insertAt, recDur),
          audioRole: 'voice',
        };
        commitClips((prev) => [...prev, voClip], true);
        setSelectedClipIds([voClip.id]);
        setExtractAudioBanner({
          kind: 'success',
          title: 'Voiceover Recorded',
          message: `Added ${recDur.toFixed(1)}s voiceover clip onto ${targetTrackId}.`,
        });
      };
      mediaRecorderRef.current = recorder;
      recorder.start(250);
    } catch {
      setExtractAudioBanner({
        kind: 'error',
        title: 'Microphone Permission Denied',
        message: 'Allow microphone access in your browser to record voiceover directly.',
      });
    }
  }, [commitClips, isRecordingVoiceover, setSelectedClipIds]);

  const handleAutoEnhanceColor = useCallback(
    (clipId: string) => {
      const target = clipsRef.current.find((c) => c.id === clipId);
      if (!target || getTrackControl(trackSettingsRef.current, target.track).locked) return;
      const asset = allAssetsByIdRef.current.get(target.assetId);
      if (!asset || asset.type === 'motion') return;
      const el = mediaMapRef.current.get(asset.id);
      if (!el) return;

      const sample = captureSampleFrameRgba(el);
      if (!sample) {
        setExtractAudioBanner({
          kind: 'error',
          title: 'Frame Not Ready',
          message: 'Move playhead over the clip so its image can be analyzed.',
        });
        return;
      }
      const patch = computeAutoEnhanceColorFromRgba(sample);
      commitClips(
        (prev) => prev.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
        true
      );
      setExtractAudioBanner({
        kind: 'success',
        title: 'Auto Color Enhanced',
        message: `Balanced exposure (${patch.brightness}%), contrast (${patch.contrast}%), saturation (${patch.saturation}%).`,
      });
    },
    [commitClips]
  );

  const handleCloseAllGaps = useCallback(() => {
    const currentClips = clipsRef.current;
    if (currentClips.length < 2) return;
    const byTrack = new Map<string, TimelineClip[]>();
    for (const c of currentClips) {
      if (getTrackControl(trackSettingsRef.current, c.track).locked) continue;
      const arr = byTrack.get(c.track) ?? [];
      arr.push(c);
      byTrack.set(c.track, arr);
    }

    const updatedStarts = new Map<string, number>();
    let totalClosedSec = 0;
    for (const [, trackClips] of byTrack) {
      trackClips.sort((a, b) => a.startTime - b.startTime);
      let cursor = 0;
      for (const c of trackClips) {
        if (c.startTime > cursor + 0.02) {
          totalClosedSec += c.startTime - cursor;
          updatedStarts.set(c.id, Number(cursor.toFixed(3)));
        }
        cursor = Math.max(cursor, (updatedStarts.get(c.id) ?? c.startTime) + c.duration);
      }
    }

    if (updatedStarts.size === 0) {
      setExtractAudioBanner({
        kind: 'success',
        title: 'No Gaps Found',
        message: 'All clips on unlocked tracks are already tightly packed.',
      });
      return;
    }

    commitClips(
      (prev) =>
        prev.map((c) =>
          updatedStarts.has(c.id) ? { ...c, startTime: updatedStarts.get(c.id)! } : c
        ),
      true
    );
    setExtractAudioBanner({
      kind: 'success',
      title: 'Closed All Gaps',
      message: `Tightened ${updatedStarts.size} clip${updatedStarts.size === 1 ? '' : 's'} (removed ${totalClosedSec.toFixed(1)}s of empty space).`,
    });
  }, [commitClips]);

  const handleShuttleForward = useCallback(() => {
    if (totalDuration <= 0) return;
    const prev = shuttleSpeedRef.current;
    const playingNow = isPlayingRef.current;
    const nextSpeed = !playingNow || prev < 0 ? 1 : prev === 1 ? 1.5 : prev === 1.5 ? 2 : prev === 2 ? 3 : 4;
    shuttleSpeedRef.current = nextSpeed;
    setShuttleSpeed(nextSpeed);
    if (!playingNow) {
      setSourcePreviewItem(null);
      isPlayingRef.current = true;
      setIsPlaying(true);
    }
  }, [totalDuration]);

  const handleShuttleReverse = useCallback(() => {
    if (totalDuration <= 0) return;
    const prev = shuttleSpeedRef.current;
    const playingNow = isPlayingRef.current;
    const nextSpeed = !playingNow || prev > 0 ? -1 : prev === -1 ? -2 : -4;
    shuttleSpeedRef.current = nextSpeed;
    setShuttleSpeed(nextSpeed);
    stopAllAudioNodes();
    if (!playingNow) {
      setSourcePreviewItem(null);
      isPlayingRef.current = true;
      setIsPlaying(true);
    }
  }, [totalDuration, stopAllAudioNodes]);

  const handleShuttleStop = useCallback(() => {
    shuttleSpeedRef.current = 1;
    setShuttleSpeed(1);
    if (isPlayingRef.current) {
      isPlayingRef.current = false;
      setIsPlaying(false);
    }
  }, []);

  const handleGroupSelected = useCallback(() => {
    const sel = selectedClipIdsRef.current;
    if (sel.length < 2) {
      setExtractAudioBanner({
        kind: 'error',
        title: 'Select 2+ Clips to Group',
        message: 'Shift/Ctrl-click multiple clips first, then press Ctrl+G to link them together.',
      });
      return;
    }
    const newGroupId = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    commitClips((prev) => groupClipsByIds(prev, sel, newGroupId), true);
    setExtractAudioBanner({
      kind: 'success',
      title: 'Clips Linked',
      message: `Grouped ${sel.length} clips so they select and move together.`,
    });
  }, [commitClips]);

  const handleUngroupSelected = useCallback(() => {
    const sel = selectedClipIdsRef.current;
    if (sel.length === 0) return;
    const hasGrouped = clipsRef.current.some((c) => sel.includes(c.id) && Boolean(c.groupId));
    if (!hasGrouped) return;
    commitClips((prev) => ungroupClipsByIds(prev, sel), true);
    setExtractAudioBanner({
      kind: 'success',
      title: 'Group Unlinked',
      message: 'Selected clips can now be moved and edited independently.',
    });
  }, [commitClips]);

  const handleAutoFadeAllAudio = useCallback(() => {
    let changed = 0;
    commitClips(
      (prev) =>
        prev.map((c) => {
          if (getTrackControl(trackSettingsRef.current, c.track).locked) return c;
          const isAud =
            isAudioTrack(c.track) || allAssetsByIdRef.current.get(c.assetId)?.type === 'video';
          if (!isAud || c.muted || c.duration < 0.35) return c;
          const fade = Number(Math.min(0.25, c.duration * 0.2).toFixed(2));
          if (c.fadeIn >= fade && c.fadeOut >= fade) return c;
          changed++;
          return { ...c, fadeIn: Math.max(c.fadeIn, fade), fadeOut: Math.max(c.fadeOut, fade) };
        }),
      true
    );
    setExtractAudioBanner({
      kind: 'success',
      title: changed > 0 ? 'Smooth Audio Fades Applied' : 'Fades Already Smooth',
      message:
        changed > 0
          ? `Added click-free 0.25s fade-in/out to ${changed} audio/video clip${changed === 1 ? '' : 's'}.`
          : 'All unlocked audio clips already have smooth fade transitions.',
    });
  }, [commitClips]);

  const handleAutoDuckAllBgm = useCallback(() => {
    let changed = 0;
    commitClips(
      (prev) =>
        prev.map((c) => {
          if (getTrackControl(trackSettingsRef.current, c.track).locked) return c;
          const isBgmCandidate = isAudioTrack(c.track) && (c.isBgm || c.audioRole === 'bgm' || c.track !== 'audio1');
          if (!isBgmCandidate) return c;
          if (c.isBgm && c.duckingEnabled !== false) return c;
          changed++;
          return {
            ...c,
            isBgm: true,
            audioRole: 'bgm',
            duckingEnabled: true,
            duckingAmount: c.duckingAmount ?? 72,
          };
        }),
      true
    );
    setExtractAudioBanner({
      kind: changed > 0 ? 'success' : 'error',
      title: changed > 0 ? 'Auto-Ducking Enabled on BGM' : 'No Music Tracks Found',
      message:
        changed > 0
          ? `Music will now dip automatically under voice on ${changed} background clip${changed === 1 ? '' : 's'}.`
          : 'Put background music on audio2+ or mark a clip as BGM in Inspector first.',
    });
  }, [commitClips]);

  const handleNormalizeAudio = useCallback(
    async (clipIds: string[]) => {
      const targetClips = clipsRef.current.filter(
        (c) =>
          clipIds.includes(c.id) &&
          !getTrackControl(trackSettingsRef.current, c.track).locked &&
          (isAudioTrack(c.track) || allAssetsByIdRef.current.get(c.assetId)?.type === 'video')
      );
      if (targetClips.length === 0) return;

      const patchMap = new Map<string, number>();
      let lastInfo = '';

      for (const clip of targetClips) {
        let buf = decodedAudioRef.current.get(clip.assetId);
        if (!buf) {
          const asset = allAssetsByIdRef.current.get(clip.assetId);
          if (!asset?.url) continue;
          try {
            const resp = await fetch(asset.url);
            const arr = await resp.arrayBuffer();
            const tmpCtx =
              audioCtxRef.current ||
              new (window.AudioContext ||
                (window as unknown as { webkitAudioContext: typeof AudioContext })
                  .webkitAudioContext)();
            buf = await tmpCtx.decodeAudioData(arr);
            decodedAudioRef.current.set(asset.id, buf);
          } catch {
            continue;
          }
        }
        const channels: Float32Array[] = [];
        for (let ch = 0; ch < Math.min(2, buf.numberOfChannels); ch++) {
          channels.push(buf.getChannelData(ch));
        }
        const res = computeNormalizedVolumePercent(channels);
        if (res) {
          patchMap.set(clip.id, res.volumePercent);
          lastInfo = `RMS ${res.rmsDb} dB / Peak ${res.peakDb} dB → ${res.volumePercent}%`;
        }
      }

      if (patchMap.size === 0) {
        setExtractAudioBanner({
          kind: 'error',
          title: 'Could Not Normalize Audio',
          message: 'No audible audio signal was found in the selected clip.',
        });
        return;
      }

      commitClips(
        (prev) =>
          prev.map((c) =>
            patchMap.has(c.id) ? { ...c, volume: patchMap.get(c.id)! } : c
          ),
        true
      );
      setExtractAudioBanner({
        kind: 'success',
        title: `Audio Normalized (${patchMap.size} clip${patchMap.size === 1 ? '' : 's'})`,
        message: lastInfo || 'Balanced loudness safely without clipping.',
      });
    },
    [commitClips]
  );

  const handleAutoProStyleMedia = useCallback(
    (targetType: AutoProMediaTarget) => {
      const round = proStyleRoundRef.current[targetType];
      const result = buildProStyleClipsPatch(
        clipsRef.current,
        allAssetsByIdRef.current,
        targetType,
        trackSettingsRef.current,
        round
      );

      if (result.updatedCount === 0) {
        setExtractAudioBanner({
          kind: 'error',
          title: targetType === 'image' ? 'All Images Pro FX' : 'All Videos Pro FX',
          message:
            targetType === 'image'
              ? 'Timeline par koi unlocked Image clip nahi mila. Pehle images timeline par rakhein.'
              : 'Timeline par koi unlocked Video clip nahi mila. Pehle videos timeline par rakhein.',
        });
        return;
      }

      proStyleRoundRef.current[targetType] = round + 1;
      commitClips(() => result.clips, true);

      const noun =
        targetType === 'image'
          ? result.updatedCount === 1
            ? 'image'
            : 'images'
          : result.updatedCount === 1
          ? 'video'
          : 'videos';

      setExtractAudioBanner({
        kind: 'success',
        title:
          targetType === 'image'
            ? `All Images Pro Mix (Variation #${round + 1})`
            : `All Videos Pro Mix (Variation #${round + 1})`,
        message: `Styled ${result.updatedCount} ${noun} with unique animations, color & FX presets${
          result.summary.transitions > 0
            ? `, and ${result.summary.transitions} seam transitions`
            : ''
        }. Click again for a fresh pro mix (Ctrl+Z to undo).`,
      });
    },
    [commitClips]
  );

  const handleResizeTransition = useCallback(
    (
      clipId: string,
      edge: 'in' | 'out',
      duration: number,
      recordHistory = true
    ) => {
      commitClips(
        (prev) =>
          prev.map((c) => {
            if (c.id !== clipId || getTrackControl(trackSettingsRef.current, c.track).locked) {
              return c;
            }
            const clamped = clamp(
              Number(duration.toFixed(2)),
              0.15,
              Math.max(0.2, Math.min(3.0, c.duration * 0.85))
            );
            return edge === 'in'
              ? { ...c, transitionInDuration: clamped }
              : { ...c, transitionOutDuration: clamped };
          }),
        recordHistory
      );
    },
    [commitClips]
  );

  const handleChangeClipVolume = useCallback(
    (clipId: string, volume: number, recordHistory = true) => {
      const nextVol = Math.round(clamp(volume, 0, 200));
      commitClips(
        (prev) =>
          prev.map((c) => {
            if (c.id !== clipId || getTrackControl(trackSettingsRef.current, c.track).locked) {
              return c;
            }
            return {
              ...c,
              volume: nextVol,
              muted: nextVol === 0,
            };
          }),
        recordHistory
      );
    },
    [commitClips]
  );

  const handleChangeTrackVolume = useCallback(
    (trackId: TrackId, volume: number, recordHistory = true) => {
      if (getTrackControl(trackSettingsRef.current, trackId).locked) return;
      const nextVol = Math.round(clamp(volume, 0, 200));
      setTrackSettings((prev) => {
        const current = getTrackControl(prev, trackId);
        return {
          ...prev,
          [trackId]: { ...current, muted: nextVol === 0 },
        };
      });
      commitClips(
        (prev) =>
          prev.map((c) => {
            if (c.track !== trackId) return c;
            return {
              ...c,
              volume: nextVol,
              muted: nextVol === 0,
            };
          }),
        recordHistory
      );
    },
    [commitClips]
  );

  const handleDownloadEffectItem = useCallback(async (key: string, label: string) => {
    await saveEffectKeyToDb(key, label);
    setDownloadedEffectKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }, []);

  const handleDownloadAllEffects = useCallback(async () => {
    const installed = new Set(downloadedEffectKeys);
    const pending = VISUAL_EFFECT_PRESETS.filter(
      (e) => e.id !== 'none' && !e.builtIn && !installed.has(makeFxStorageKey(e.id))
    ).map((e) => ({ key: makeFxStorageKey(e.id), label: e.label }));
    if (pending.length === 0) return;
    await saveManyEffectKeysToDb(pending);
    setDownloadedEffectKeys((prev) =>
      Array.from(new Set([...prev, ...pending.map((p) => p.key)]))
    );
  }, [downloadedEffectKeys]);

  const handleDownloadAllFrames = useCallback(async () => {
    const installed = new Set(downloadedEffectKeys);
    const pending = FRAME_PRESETS.filter(
      (f) => f.id !== 'none' && !f.builtIn && !installed.has(makeFrameStorageKey(f.id))
    ).map((f) => ({ key: makeFrameStorageKey(f.id), label: f.label }));
    if (pending.length === 0) return;
    await saveManyEffectKeysToDb(pending);
    setDownloadedEffectKeys((prev) =>
      Array.from(new Set([...prev, ...pending.map((p) => p.key)]))
    );
  }, [downloadedEffectKeys]);

  const handleDownloadAllMasks = useCallback(async () => {
    const installed = new Set(downloadedEffectKeys);
    const pending = MASK_PRESETS.filter(
      (m) => m.id !== 'none' && !m.builtIn && !installed.has(makeMaskStorageKey(m.id))
    ).map((m) => ({ key: makeMaskStorageKey(m.id), label: m.label }));
    if (pending.length === 0) return;
    await saveManyEffectKeysToDb(pending);
    setDownloadedEffectKeys((prev) =>
      Array.from(new Set([...prev, ...pending.map((p) => p.key)]))
    );
  }, [downloadedEffectKeys]);

  const handleDownloadAllAnimations = useCallback(async () => {
    const installed = new Set(downloadedEffectKeys);
    const pending = ANIMATION_PRESETS.filter(
      (a) => a.id !== 'none' && !a.builtIn && !installed.has(makeAnimationStorageKey(a.id))
    ).map((a) => ({ key: makeAnimationStorageKey(a.id), label: a.label }));
    if (pending.length === 0) return;
    await saveManyEffectKeysToDb(pending);
    setDownloadedEffectKeys((prev) =>
      Array.from(new Set([...prev, ...pending.map((p) => p.key)]))
    );
  }, [downloadedEffectKeys]);

  const handleDownloadAllCaptionPresets = useCallback(async () => {
    const installed = new Set(downloadedEffectKeys);
    const pending = CAPTION_STYLE_PRESETS.filter(
      (c) => !c.builtIn && !installed.has(makeCaptionPresetStorageKey(c.id))
    ).map((c) => ({ key: makeCaptionPresetStorageKey(c.id), label: c.label }));
    if (pending.length === 0) return;
    await saveManyEffectKeysToDb(pending);
    setDownloadedEffectKeys((prev) =>
      Array.from(new Set([...prev, ...pending.map((p) => p.key)]))
    );
  }, [downloadedEffectKeys]);

  const handleDownloadAllTitleTemplates = useCallback(async () => {
    const installed = new Set(downloadedEffectKeys);
    const pending = TITLE_AND_LOWER_THIRD_TEMPLATES.filter(
      (t) => !t.builtIn && !installed.has(makeTitleStorageKey(t.id))
    ).map((t) => ({ key: makeTitleStorageKey(t.id), label: t.name }));
    if (pending.length === 0) return;
    await saveManyEffectKeysToDb(pending);
    setDownloadedEffectKeys((prev) =>
      Array.from(new Set([...prev, ...pending.map((p) => p.key)]))
    );
  }, [downloadedEffectKeys]);

  const handleDownloadAllPacks = useCallback(async () => {
    const installedFx = new Set(downloadedEffectKeys);
    const installedTrans = new Set(downloadedTransitionIds);
    const allEffectItems = [
      ...VISUAL_EFFECT_PRESETS.filter(
        (e) => e.id !== 'none' && !e.builtIn && !installedFx.has(makeFxStorageKey(e.id))
      ).map((e) => ({ key: makeFxStorageKey(e.id), label: e.label })),
      ...FRAME_PRESETS.filter(
        (f) => f.id !== 'none' && !f.builtIn && !installedFx.has(makeFrameStorageKey(f.id))
      ).map((f) => ({ key: makeFrameStorageKey(f.id), label: f.label })),
      ...MASK_PRESETS.filter(
        (m) => m.id !== 'none' && !m.builtIn && !installedFx.has(makeMaskStorageKey(m.id))
      ).map((m) => ({ key: makeMaskStorageKey(m.id), label: m.label })),
      ...ANIMATION_PRESETS.filter(
        (a) => a.id !== 'none' && !a.builtIn && !installedFx.has(makeAnimationStorageKey(a.id))
      ).map((a) => ({ key: makeAnimationStorageKey(a.id), label: a.label })),
      ...CAPTION_STYLE_PRESETS.filter(
        (c) => !c.builtIn && !installedFx.has(makeCaptionPresetStorageKey(c.id))
      ).map((c) => ({ key: makeCaptionPresetStorageKey(c.id), label: c.label })),
      ...TITLE_AND_LOWER_THIRD_TEMPLATES.filter(
        (t) => !t.builtIn && !installedFx.has(makeTitleStorageKey(t.id))
      ).map((t) => ({ key: makeTitleStorageKey(t.id), label: t.name })),
    ];
    const pendingTrans = TRANSITIONS_CATALOG.filter(
      (t) => !t.builtIn && !installedTrans.has(t.id)
    );
    await Promise.all([
      allEffectItems.length > 0 ? saveManyEffectKeysToDb(allEffectItems) : Promise.resolve(),
      ...pendingTrans.map((t) => saveTransitionToDb(t)),
    ]);
    if (allEffectItems.length > 0) {
      setDownloadedEffectKeys((prev) =>
        Array.from(new Set([...prev, ...allEffectItems.map((p) => p.key)]))
      );
    }
    if (pendingTrans.length > 0) {
      setDownloadedTransitionIds((prev) =>
        Array.from(new Set([...prev, ...pendingTrans.map((t) => t.id)]))
      );
    }
  }, [downloadedEffectKeys, downloadedTransitionIds]);

  const handleApplyVisualEffect = useCallback(
    (presetId: VisualEffectPreset) => {
      if (selectedClipIds.length === 0) return;
      const idSet = new Set(selectedClipIds);
      commitClips((prev) =>
        prev.map((c) => {
          if (
            !idSet.has(c.id) ||
            isAudioTrack(c.track) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          if (presetId === 'none') {
            return {
              ...c,
              ...buildVisualEffectClipPatch('none', c, { glowIntensity: 0 }),
            };
          }
          return {
            ...c,
            ...buildVisualEffectClipPatch(presetId, c),
          };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  const handleApplyFramePreset = useCallback(
    (frameId: FramePreset) => {
      if (selectedClipIds.length === 0) return;
      const info = FRAME_PRESETS.find((f) => f.id === frameId);
      const idSet = new Set(selectedClipIds);
      commitClips((prev) =>
        prev.map((c) => {
          if (
            !idSet.has(c.id) ||
            !isVisualPayloadClip(c) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          return {
            ...c,
            framePreset: frameId,
            frameColor: info?.defaultColor ?? c.frameColor ?? '#38BDF8',
            frameThickness: c.frameThickness ?? 50,
          };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  const handleApplyMaskPreset = useCallback(
    (maskShape: MaskShape) => {
      if (selectedClipIds.length === 0) return;
      const idSet = new Set(selectedClipIds);
      commitClips((prev) =>
        prev.map((c) => {
          if (
            !idSet.has(c.id) ||
            !isVisualPayloadClip(c) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          if (maskShape === 'none') {
            return {
              ...c,
              maskShape: 'none',
              customMaskId: undefined,
              customMaskDataUrl: undefined,
            };
          }
          return {
            ...c,
            maskShape,
            customMaskId: undefined,
            customMaskDataUrl: undefined,
            maskCenterX: c.maskCenterX ?? 0,
            maskCenterY: c.maskCenterY ?? 0,
            maskWidth: c.maskWidth ?? 65,
            maskHeight: c.maskHeight ?? 65,
            maskFeather: c.maskFeather ?? 4,
          };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  const handleApplyCustomMask = useCallback(
    (mask: CustomMaskItem) => {
      const key = `mask:${mask.id}`;
      if (!mediaMapRef.current.has(key)) {
        const img = new Image();
        img.onload = () => setMediaLoadTick((t) => t + 1);
        img.src = mask.dataUrl;
        mediaMapRef.current.set(key, img);
      }
      if (selectedClipIds.length === 0) return;
      const idSet = new Set(selectedClipIds);
      commitClips((prev) =>
        prev.map((c) => {
          if (
            !idSet.has(c.id) ||
            !isVisualPayloadClip(c) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          return {
            ...c,
            maskShape: 'custom',
            customMaskId: mask.id,
            customMaskDataUrl: mask.dataUrl,
            maskCenterX: c.maskCenterX ?? 0,
            maskCenterY: c.maskCenterY ?? 0,
            maskWidth: c.maskWidth ?? 75,
            maskHeight: c.maskHeight ?? 75,
            maskFeather: c.maskFeather ?? 2,
          };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  const handleSaveCustomMask = useCallback(
    async (mask: CustomMaskItem, applyToSelected: boolean) => {
      await saveCustomMaskToDb(mask);
      setCustomMasks((prev) => [mask, ...prev.filter((m) => m.id !== mask.id)]);
      const key = `mask:${mask.id}`;
      const img = new Image();
      img.onload = () => setMediaLoadTick((t) => t + 1);
      img.src = mask.dataUrl;
      mediaMapRef.current.set(key, img);

      if (applyToSelected && selectedClipIds.length > 0) {
        const idSet = new Set(selectedClipIds);
        commitClips((prev) =>
          prev.map((c) => {
            if (
              !idSet.has(c.id) ||
              !isVisualPayloadClip(c) ||
              getTrackControl(trackSettingsRef.current, c.track).locked
            ) {
              return c;
            }
            return {
              ...c,
              maskShape: 'custom',
              customMaskId: mask.id,
              customMaskDataUrl: mask.dataUrl,
              maskCenterX: c.maskCenterX ?? 0,
              maskCenterY: c.maskCenterY ?? 0,
              maskWidth: c.maskWidth ?? 75,
              maskHeight: c.maskHeight ?? 75,
              maskFeather: c.maskFeather ?? 2,
            };
          })
        );
      }
    },
    [selectedClipIds, commitClips]
  );

  const handleApplyAnimationPreset = useCallback(
    (animationId: ClipAnimationPreset, category?: AnimationCategory) => {
      if (selectedClipIds.length === 0) return;
      const preset = ANIMATION_PRESETS.find((a) => a.id === animationId);
      const resolvedCategory = category ?? preset?.category ?? 'In';
      const dur = preset?.defaultDuration ?? 0.5;
      const idSet = new Set(selectedClipIds);
      commitClips((prev) =>
        prev.map((c) => {
          if (
            !idSet.has(c.id) ||
            isAudioTrack(c.track) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          if (animationId === 'none') {
            return {
              ...c,
              animationIn: 'none',
              animationOut: 'none',
              animationCombo: 'none',
            };
          }
          if (resolvedCategory === 'Out') {
            return {
              ...c,
              animationOut: animationId,
              animationOutDuration: dur,
              animationIntensity: c.animationIntensity ?? 75,
            };
          }
          if (resolvedCategory === 'Combo') {
            if (animationId === 'pan-zoom' && isVisualPayloadClip(c)) {
              return {
                ...c,
                ...buildPanZoomClipPatch(c),
                animationCombo: 'pan-zoom',
                animationIntensity: c.animationIntensity ?? 75,
              };
            }
            return {
              ...c,
              animationCombo: animationId,
              animationIntensity: c.animationIntensity ?? 75,
            };
          }
          return {
            ...c,
            animationIn: animationId,
            animationInDuration: dur,
            animationIntensity: c.animationIntensity ?? 75,
          };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  // Import local video, image, or audio files across all formats (sorted serial-wise) and persist blobs in IndexedDB
  const importFilesToLibrary = async (fileList: FileList | File[]): Promise<MediaAsset[]> => {
    setIsImporting(true);
    try {
      const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      const sortedFiles = Array.from(fileList).sort((a, b) => {
        const cmp = collator.compare(a.name, b.name);
        return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
      });

      const imageFiles: File[] = [];
      const otherFiles: File[] = [];
      for (const file of sortedFiles) {
        const kind = classifyMediaFile(file);
        if (!kind) continue;
        if (kind === 'image') imageFiles.push(file);
        else otherFiles.push(file);
      }

      const pendingBlobs: Array<{ assetId: string; blob: Blob; name: string }> = [];
      const assetByFile = new Map<File, MediaAsset>();
      const imgDur = defaultImageDurationRef.current;

      // Probe images in parallel chunks of 16 so 1000+ images import smoothly
      const IMG_BATCH = 16;
      for (let i = 0; i < imageFiles.length; i += IMG_BATCH) {
        const slice = imageFiles.slice(i, i + IMG_BATCH);
        await Promise.all(
          slice.map(async (file) => {
            const url = URL.createObjectURL(file);
            const img = new Image();
            await new Promise<void>((resolve) => {
              const timer = window.setTimeout(resolve, 1800);
              img.onload = () => {
                window.clearTimeout(timer);
                resolve();
              };
              img.onerror = () => {
                window.clearTimeout(timer);
                resolve();
              };
              img.src = url;
            });
            const assetId = uid('img');
            pendingBlobs.push({ assetId, blob: file, name: file.name });
            assetByFile.set(file, {
              id: assetId,
              name: file.name,
              type: 'image',
              url,
              thumbnailUrl: url,
              duration: imgDur,
              width: img.naturalWidth || 1920,
              height: img.naturalHeight || 1080,
            });
          })
        );
      }

      for (const file of otherFiles) {
        const mediaKind = classifyMediaFile(file);
        if (!mediaKind) continue;
        const url = URL.createObjectURL(file);
        if (mediaKind === 'video') {
          const video = document.createElement('video');
          video.muted = true;
          video.playsInline = true;
          video.preload = 'metadata';
          const meta = await new Promise<{ duration: number; width: number; height: number; thumb?: string }>(
            (resolve) => {
              let settled = false;
              const finish = (res: { duration: number; width: number; height: number; thumb?: string }) => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timer);
                try {
                  video.pause();
                  video.removeAttribute('src');
                  video.load();
                } catch {
                  // ignore cleanup failure
                }
                resolve(res);
              };
              const timer = window.setTimeout(() => {
                finish({
                  duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 5,
                  width: video.videoWidth || 1920,
                  height: video.videoHeight || 1080,
                });
              }, 2500);
              video.onloadedmetadata = () => {
                if (video.readyState >= 1 && !video.videoWidth && !video.duration) {
                  finish({ duration: 5, width: 1920, height: 1080 });
                }
              };
              video.onloadeddata = () => {
                video.currentTime = Math.min(0.4, (video.duration || 1) * 0.15);
              };
              video.onseeked = () => {
                let thumb: string | undefined;
                try {
                  const c = document.createElement('canvas');
                  c.width = 160;
                  c.height = 90;
                  const ctx = c.getContext('2d');
                  if (ctx) {
                    ctx.drawImage(video, 0, 0, 160, 90);
                    thumb = c.toDataURL('image/jpeg', 0.65);
                  }
                } catch {
                  // ignore
                }
                finish({
                  duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 5,
                  width: video.videoWidth || 1920,
                  height: video.videoHeight || 1080,
                  thumb,
                });
              };
              video.onerror = () => finish({ duration: 5, width: 1920, height: 1080 });
              video.src = url;
              video.load();
            }
          );
          const assetId = uid('vid');
          pendingBlobs.push({ assetId, blob: file, name: file.name });
          assetByFile.set(file, {
            id: assetId,
            name: file.name,
            type: 'video',
            url,
            thumbnailUrl: meta.thumb,
            duration: Number(meta.duration.toFixed(2)),
            width: meta.width,
            height: meta.height,
          });
        } else {
          const { peaks, duration } = await extractWaveformFromUrl(url);
          const assetId = uid('aud');
          pendingBlobs.push({ assetId, blob: file, name: file.name });
          assetByFile.set(file, {
            id: assetId,
            name: file.name,
            type: 'audio',
            url,
            duration: Number(duration.toFixed(2)),
            waveform: peaks,
          });
        }
      }

      if (pendingBlobs.length > 0) {
        await saveMediaBlobsToDb(pendingBlobs);
      }

      const newAssets: MediaAsset[] = [];
      for (const file of sortedFiles) {
        const createdAsset = assetByFile.get(file);
        if (createdAsset) newAssets.push(createdAsset);
      }

      if (newAssets.length > 0) {
        setAssets((prev) => [...newAssets, ...prev]);
      }
      return newAssets;
    } finally {
      setIsImporting(false);
    }
  };

  const handleImportFiles = async (fileList: FileList) => {
    await importFilesToLibrary(fileList);
  };

  const ensureTrackRegistered = useCallback((trackId: TrackId) => {
    if (trackId !== 'T1' && trackId !== 'V1' && trackId !== 'A1') {
      setExtraTrackIds((prev) => (prev.includes(trackId) ? prev : [...prev, trackId]));
    }
    setTrackSettings((prev) =>
      prev[trackId] ? prev : { ...prev, [trackId]: { locked: false, hidden: false } }
    );
  }, []);

  const handleAddFxAsLayer = useCallback(
    (presetId: VisualEffectPreset, explicitTime?: number, preferredTrackId?: TrackId) => {
      if (presetId === 'none') return;
      const preset = VISUAL_EFFECT_PRESETS.find((e) => e.id === presetId);
      const selClip =
        explicitTime === undefined && selectedClipIds.length > 0
          ? clipsRef.current.find((c) => c.id === selectedClipIds[0] && !isAudioTrack(c.track))
          : undefined;
      const startAt =
        explicitTime !== undefined
          ? explicitTime
          : selClip
          ? selClip.startTime
          : Number(currentTime.toFixed(2));
      const clipDur = selClip ? Math.max(0.5, selClip.duration) : 4.0;
      const prefKind = preferredTrackId ? getTrackKind(preferredTrackId) : 'V';
      const trackKind = prefKind === 'T' ? 'T' : 'V';
      const prefTrack =
        preferredTrackId && preferredTrackId !== 'V1'
          ? preferredTrackId
          : trackKind === 'V'
          ? 'V2'
          : undefined;
      const targetTrack = findOrExpandTrackForSpan(
        clipsRef.current,
        trackKind,
        startAt,
        clipDur,
        trackSettingsRef.current,
        prefTrack,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);
      const label = preset ? `FX · ${preset.label}` : `FX · ${presetId}`;
      const newClip: TimelineClip = {
        id: uid('fx'),
        assetId: '__overlay_layer__',
        track: targetTrack,
        name: label,
        startTime: startAt,
        duration: clipDur,
        sourceOffset: 0,
        speed: 1,
        volume: 0,
        muted: true,
        opacity: 100,
        scale: 100,
        x: 0,
        y: 0,
        fadeIn: 0,
        fadeOut: 0,
        kenBurns: 'none',
        filterPreset: 'neutral',
        brightness: 100,
        contrast: 100,
        saturation: 100,
        warmth: 0,
        blur: 0,
        vignette: 0,
        fxPreset: presetId,
        fxIntensity: 75,
        overlayLayerConfig: {
          kind: 'fx',
          label: preset?.label ?? presetId,
          accent: preset?.accent ?? '#22D3EE',
        },
      };
      commitClips((prev) => [...prev, newClip]);
      setSelectedClipIds([newClip.id]);
    },
    [selectedClipIds, currentTime, commitClips, ensureTrackRegistered]
  );

  const handleAddAnimationAsLayer = useCallback(
    (
      animationId: ClipAnimationPreset,
      category?: AnimationCategory,
      explicitTime?: number,
      preferredTrackId?: TrackId
    ) => {
      if (animationId === 'none') return;
      const preset = ANIMATION_PRESETS.find((a) => a.id === animationId);
      const resolvedCategory = category ?? preset?.category ?? 'In';
      const animDur = preset?.defaultDuration ?? 0.6;
      const selClip =
        explicitTime === undefined && selectedClipIds.length > 0
          ? clipsRef.current.find((c) => c.id === selectedClipIds[0] && !isAudioTrack(c.track))
          : undefined;
      const startAt =
        explicitTime !== undefined
          ? explicitTime
          : selClip
          ? selClip.startTime
          : Number(currentTime.toFixed(2));
      const clipDur = selClip ? Math.max(0.5, selClip.duration) : 3.0;
      const prefKind = preferredTrackId ? getTrackKind(preferredTrackId) : 'V';
      const trackKind = prefKind === 'T' ? 'T' : 'V';
      const prefTrack =
        preferredTrackId && preferredTrackId !== 'V1'
          ? preferredTrackId
          : trackKind === 'V'
          ? 'V2'
          : undefined;
      const targetTrack = findOrExpandTrackForSpan(
        clipsRef.current,
        trackKind,
        startAt,
        clipDur,
        trackSettingsRef.current,
        prefTrack,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);
      const newClip: TimelineClip = {
        id: uid('anim'),
        assetId: '__overlay_layer__',
        track: targetTrack,
        name: `Anim · ${preset?.label ?? animationId}`,
        startTime: startAt,
        duration: clipDur,
        sourceOffset: 0,
        speed: 1,
        volume: 0,
        muted: true,
        opacity: 100,
        scale: 100,
        x: 0,
        y: 0,
        fadeIn: 0,
        fadeOut: 0,
        kenBurns: 'none',
        filterPreset: 'neutral',
        brightness: 100,
        contrast: 100,
        saturation: 100,
        warmth: 0,
        blur: 0,
        vignette: 0,
        animationIn: resolvedCategory === 'In' ? animationId : 'none',
        animationInDuration: animDur,
        animationOut: resolvedCategory === 'Out' ? animationId : 'none',
        animationOutDuration: animDur,
        animationCombo: resolvedCategory === 'Combo' ? animationId : 'none',
        animationIntensity: 75,
        overlayLayerConfig: {
          kind: 'animation',
          label: preset?.label ?? animationId,
          accent: '#E879F9',
        },
      };
      commitClips((prev) => [...prev, newClip]);
      setSelectedClipIds([newClip.id]);
    },
    [selectedClipIds, currentTime, commitClips, ensureTrackRegistered]
  );

  const handleAddTrack = useCallback(
    (kind: TrackKind) => {
      let maxIdx = 1;
      const allIds = [
        ...clips.map((c) => c.track),
        ...extraTrackIdsRef.current,
        ...Object.keys(trackSettingsRef.current),
        ...trackOrderRef.current,
      ];
      for (const id of allIds) {
        if (getTrackKind(id) === kind) {
          const match = id.match(/(\d+)$/);
          const idx = match ? Number(match[1]) : 1;
          if (idx > maxIdx) maxIdx = idx;
        }
      }
      const newTrackId = makeTrackId(kind, maxIdx + 1);
      ensureTrackRegistered(newTrackId);
      if (trackOrderRef.current.length > 0) {
        const ordered = getOrderedTracks(
          clipsRef.current,
          extraTrackIdsRef.current,
          trackSettingsRef.current,
          trackOrderRef.current
        ).map((t) => t.id);
        const renderable = ordered.filter((id) => !isAudioTrack(id));
        const audio = ordered.filter((id) => isAudioTrack(id));
        setTrackOrder(
          kind === 'A'
            ? [...renderable, ...audio, newTrackId]
            : [newTrackId, ...renderable, ...audio]
        );
      }
    },
    [clips, ensureTrackRegistered]
  );

  const handleSelectTrack = useCallback((trackId: TrackId | null) => {
    setSelectedTrackId(trackId);
    selectedTrackIdRef.current = trackId;
    if (trackId) {
      const trackClipIds = clipsRef.current
        .filter((c) => c.track === trackId)
        .map((c) => c.id);
      setSelectedClipIds(trackClipIds);
    } else {
      setSelectedClipIds([]);
    }
  }, []);

  const handleDuplicateTrack = useCallback(
    (sourceTrackId: TrackId) => {
      if (getTrackControl(trackSettingsRef.current, sourceTrackId).locked) return;
      const sourceClips = clipsRef.current.filter((c) => c.track === sourceTrackId);
      const kind = getTrackKind(sourceTrackId);

      let maxIdx = 1;
      const allIds = [
        ...clipsRef.current.map((c) => c.track),
        ...extraTrackIdsRef.current,
        ...Object.keys(trackSettingsRef.current),
        ...trackOrderRef.current,
      ];
      for (const id of allIds) {
        if (getTrackKind(id) === kind) {
          const idx = getTrackIndex(id);
          if (idx > maxIdx) maxIdx = idx;
        }
      }
      const newTrackId = makeTrackId(kind, maxIdx + 1);
      const ordered = getOrderedTracks(
        clipsRef.current,
        extraTrackIdsRef.current,
        trackSettingsRef.current,
        trackOrderRef.current
      ).map((t) => t.id);
      const renderable = ordered.filter((id) => !isAudioTrack(id));
      const audio = ordered.filter((id) => isAudioTrack(id));
      let nextOrder: TrackId[];
      if (kind === 'A') {
        const idx = audio.indexOf(sourceTrackId);
        const nextAudio = [...audio];
        if (idx >= 0) nextAudio.splice(idx + 1, 0, newTrackId);
        else nextAudio.push(newTrackId);
        nextOrder = [...renderable, ...nextAudio];
      } else {
        const idx = renderable.indexOf(sourceTrackId);
        const nextRenderable = [...renderable];
        if (idx >= 0) nextRenderable.splice(idx, 0, newTrackId);
        else nextRenderable.unshift(newTrackId);
        nextOrder = [...nextRenderable, ...audio];
      }

      ensureTrackRegistered(newTrackId);
      setTrackOrder(nextOrder);

      const clones: TimelineClip[] = sourceClips.map((target) => ({
        ...target,
        id: uid('clip'),
        track: newTrackId,
        textConfig: target.textConfig ? { ...target.textConfig } : undefined,
        stickerConfig: target.stickerConfig ? { ...target.stickerConfig } : undefined,
        keyframes: target.keyframes ? target.keyframes.map((k) => ({ ...k })) : undefined,
      }));

      if (clones.length > 0) {
        commitClips((prev) => [...prev, ...clones]);
      }
      setSelectedTrackId(newTrackId);
      selectedTrackIdRef.current = newTrackId;
      setSelectedClipIds(clones.map((c) => c.id));
    },
    [commitClips, ensureTrackRegistered]
  );

  const handleRemoveEmptyTrack = useCallback(
    (trackId: TrackId) => {
      if (trackId === 'T1' || trackId === 'V1' || trackId === 'A1') return;
      if (clips.some((c) => c.track === trackId)) return;
      setExtraTrackIds((prev) => prev.filter((id) => id !== trackId));
      setTrackOrder((prev) => prev.filter((id) => id !== trackId));
      setTrackSettings((prev) => {
        const copy = { ...prev };
        delete copy[trackId];
        return copy;
      });
    },
    [clips]
  );

  const handleReorderTrack = useCallback(
    (trackId: TrackId, target: 'up' | 'down' | number) => {
      const ordered = getOrderedTracks(
        clipsRef.current,
        extraTrackIdsRef.current,
        trackSettingsRef.current,
        trackOrderRef.current
      ).map((t) => t.id);
      const nextOrder = moveTrackInOrder(ordered, trackId, target);
      setTrackOrder(nextOrder);
    },
    []
  );

  const getHiddenTracksMap = useCallback((): Record<string, boolean> => {
    return { ...effectiveTrackMasksRef.current.hiddenTracks };
  }, []);

  const handleToggleTrackLock = useCallback((trackId: TrackId) => {
    setTrackSettings((prev) => {
      const current = getTrackControl(prev, trackId);
      return {
        ...prev,
        [trackId]: { ...current, locked: !current.locked },
      };
    });
  }, []);

  const handleToggleTrackHide = useCallback((trackId: TrackId) => {
    setTrackSettings((prev) => {
      const current = getTrackControl(prev, trackId);
      return {
        ...prev,
        [trackId]: { ...current, hidden: !current.hidden },
      };
    });
  }, []);

  const handleToggleTrackSolo = useCallback((trackId: TrackId) => {
    setTrackSettings((prev) => {
      const current = getTrackControl(prev, trackId);
      return {
        ...prev,
        [trackId]: { ...current, solo: !current.solo },
      };
    });
  }, []);

  const handleClearAllTrackSolos = useCallback(() => {
    setTrackSettings((prev) => {
      const next: TrackSettingsMap = {};
      for (const [id, st] of Object.entries(prev)) {
        next[id] = { ...st, solo: false };
      }
      return next;
    });
  }, []);

  const handleExtendClipToPlayhead = useCallback(() => {
    const sel = selectedClipIdsRef.current;
    if (sel.length === 0) return;
    const t = currentTimeRef.current;
    const selSet = new Set(sel);
    commitClips((prev) =>
      prev.map((c) => {
        if (!selSet.has(c.id)) return c;
        if (getTrackControl(trackSettingsRef.current, c.track).locked) return c;
        const asset = allAssetsById.get(c.assetId);
        const isBounded = asset?.type === 'video' || asset?.type === 'audio' || Boolean(c.isCompound);
        const maxDurationRaw = c.isCompound
          ? computeCompoundContentDuration(c.compoundChildren)
          : asset?.duration ?? 0;
        const maxBoundedSourceSec =
          isBounded && maxDurationRaw > 0
            ? Math.max(0.25, (maxDurationRaw - (c.sourceOffset ?? 0)) / Math.max(0.1, c.speed ?? 1))
            : undefined;
        const sameTrack = prev.filter((other) => other.track === c.track);
        const nextDur = computeExtendClipToPlayheadDuration(c, sameTrack, t, maxBoundedSourceSec);
        if (nextDur === null) return c;
        return { ...c, duration: nextDur };
      })
    );
  }, [allAssetsById, commitClips]);

  const handleSelectTrackClips = useCallback(
    (explicitTrackId?: TrackId | null) => {
      const fallbackTrack =
        explicitTrackId ??
        selectedTrackIdRef.current ??
        clipsRef.current.find((c) => c.id === selectedClipIdsRef.current[0])?.track ??
        null;
      if (!fallbackTrack) return;
      const ids = getClipIdsOnTrack(
        clipsRef.current,
        fallbackTrack,
        (tid) => Boolean(getTrackControl(trackSettingsRef.current, tid).locked)
      );
      if (ids.length > 0) {
        setSelectedTrackId(fallbackTrack);
        selectedTrackIdRef.current = fallbackTrack;
        setSelectedClipIds(expandSelectionWithGroups(ids, clipsRef.current));
      }
    },
    []
  );

  const handleFitClipToWorkArea = useCallback(() => {
    const wIn = workAreaInRef.current;
    const wOut = workAreaOutRef.current;
    if (wIn === null || wOut === null || wOut <= wIn + 0.1) return;
    const selSet = new Set(selectedClipIdsRef.current);
    if (selSet.size === 0) return;
    const targetDur = Number((wOut - wIn).toFixed(3));
    commitClips((prev) =>
      prev.map((c) => {
        if (!selSet.has(c.id)) return c;
        if (getTrackControl(trackSettingsRef.current, c.track).locked) return c;
        return {
          ...c,
          startTime: Number(wIn.toFixed(3)),
          duration: targetDur,
        };
      })
    );
  }, [commitClips]);

  const handleToggleTrackMute = useCallback(
    (trackId: TrackId) => {
      const current = getTrackControl(trackSettingsRef.current, trackId);
      const nextMuted = !current.muted;
      setTrackSettings((prev) => ({
        ...prev,
        [trackId]: { ...getTrackControl(prev, trackId), muted: nextMuted },
      }));
      commitClips((prev) =>
        prev.map((c) => {
          if (c.track !== trackId) return c;
          return {
            ...c,
            muted: nextMuted,
          };
        })
      );
    },
    [commitClips]
  );

  const handleAddAssetToTimeline = useCallback(
    (asset: MediaAsset, explicitTime?: number, preferredTrackId?: TrackId) => {
      const kind = getExpectedTrackKindForAsset(asset.type, asset);
      const compatiblePreferredTrack = resolveCompatiblePreferredTrack(kind, preferredTrackId);
      let targetTrack: TrackId;
      let startAt: number;

      if (explicitTime !== undefined) {
        startAt = Number(explicitTime.toFixed(2));
        targetTrack = findOrExpandTrackForSpan(
          clips,
          kind,
          startAt,
          asset.duration,
          trackSettingsRef.current,
          compatiblePreferredTrack,
          extraTrackIdsRef.current
        );
      } else {
        const candidateBase =
          compatiblePreferredTrack &&
          !getTrackControl(trackSettingsRef.current, compatiblePreferredTrack).locked
            ? compatiblePreferredTrack
            : makeTrackId(kind, 1);

        if (!getTrackControl(trackSettingsRef.current, candidateBase).locked) {
          targetTrack = candidateBase;
          const trackClips = clips.filter((c) => c.track === targetTrack);
          startAt = Number(
            trackClips.reduce((end, c) => Math.max(end, c.startTime + c.duration), 0).toFixed(2)
          );
        } else {
          startAt = 0;
          targetTrack = findOrExpandTrackForSpan(
            clips,
            kind,
            startAt,
            asset.duration,
            trackSettingsRef.current,
            compatiblePreferredTrack,
            extraTrackIdsRef.current
          );
        }
      }

      ensureTrackRegistered(targetTrack);
      const baseClip = createDefaultClipProps(asset, targetTrack, startAt);
      const activeRatio = aspectRatioRef.current;
      const autoPatch =
        activeRatio !== '16:9'
          ? computeReframedClipPatch({
              clip: baseClip,
              asset,
              targetRatio: activeRatio,
              mediaEl: mediaMapRef.current.get(asset.id),
              mediaTime: baseClip.sourceOffset,
              prevRatio: '16:9',
            })
          : null;
      const newClip = autoPatch ? { ...baseClip, ...autoPatch } : baseClip;
      commitClips((prev) => [...prev, newClip]);
      setSelectedClipIds([newClip.id]);
      if (activeRatio !== '16:9' && isVisualPayloadClip(newClip)) {
        refineVideoClipReframesAsync(activeRatio, '16:9', [newClip.id]);
      }
    },
    [clips, commitClips, ensureTrackRegistered, refineVideoClipReframesAsync]
  );

  const handleImportStockFile = useCallback(
    async (file: File, addToTimeline = true): Promise<MediaAsset | null> => {
      const imported = await importFilesToLibrary([file]);
      const asset = imported[0] ?? null;
      if (asset && addToTimeline) {
        handleAddAssetToTimeline(asset);
      }
      return asset;
    },
    [handleAddAssetToTimeline]
  );

  const handleExtractAudioFromClips = useCallback(
    async (explicitClipIds?: string[]) => {
      const targetIds =
        explicitClipIds && explicitClipIds.length > 0
          ? explicitClipIds
          : selectedClipIdsRef.current;
      if (targetIds.length === 0) {
        setExtractAudioBanner({
          kind: 'error',
          message: 'Please select a video clip to detach its audio onto an audio track.',
        });
        return;
      }

      const idSet = new Set(targetIds);
      const targetClips = clipsRef.current.filter(
        (c) => idSet.has(c.id) && !getTrackControl(trackSettingsRef.current, c.track).locked
      );

      const videoClips = targetClips.filter((c) => {
        const a = allAssetsById.get(c.assetId);
        return a?.type === 'video';
      });

      if (videoClips.length === 0) {
        setExtractAudioBanner({
          kind: 'error',
          message: 'No unlocked video clips selected. Select a video clip to detach audio.',
        });
        return;
      }

      setIsExtractingAudio(true);
      try {
        const createdAudioAssets: MediaAsset[] = [];
        const pendingBlobs: Array<{ assetId: string; blob: Blob; name: string }> = [];
        const newAudioClips: TimelineClip[] = [];
        const workingClips = [...clipsRef.current];
        const mutedClipIds = new Set<string>();

        for (const vClip of videoClips) {
          const videoAsset = allAssetsById.get(vClip.assetId);
          if (!videoAsset) continue;

          const extractDur = vClip.duration * Math.max(0.1, vClip.speed);
          const extracted = await extractStandaloneAudioFromVideoAsset(videoAsset, {
            startOffset: vClip.sourceOffset,
            duration: extractDur,
            outputName: vClip.name,
          });

          const newAssetId = uid('aud');
          const newAudioAsset: MediaAsset = {
            id: newAssetId,
            name: extracted.fileName,
            type: 'audio',
            url: extracted.url,
            duration: extracted.duration,
            waveform: extracted.waveform,
          };
          createdAudioAssets.push(newAudioAsset);
          pendingBlobs.push({
            assetId: newAssetId,
            blob: extracted.blob,
            name: extracted.fileName,
          });

          const targetTrack = findOrExpandTrackForSpan(
            workingClips,
            'A',
            vClip.startTime,
            vClip.duration,
            trackSettingsRef.current,
            'A1',
            extraTrackIdsRef.current
          );
          ensureTrackRegistered(targetTrack);

          const syncedAudioClip: TimelineClip = {
            id: uid('clip'),
            assetId: newAssetId,
            track: targetTrack,
            name: extracted.fileName,
            startTime: vClip.startTime,
            duration: vClip.duration,
            sourceOffset: 0,
            speed: vClip.speed,
            volume: vClip.volume,
            muted: false,
            fadeIn: vClip.fadeIn,
            fadeOut: vClip.fadeOut,
            opacity: 100,
            scale: 100,
            x: 0,
            y: 0,
            kenBurns: 'none',
            filterPreset: 'neutral',
            brightness: 100,
            contrast: 100,
            saturation: 100,
            warmth: 0,
            blur: 0,
            vignette: 0,
          };

          workingClips.push(syncedAudioClip);
          newAudioClips.push(syncedAudioClip);
          mutedClipIds.add(vClip.id);
        }

        if (pendingBlobs.length > 0) {
          await saveMediaBlobsToDb(pendingBlobs);
        }

        if (createdAudioAssets.length > 0) {
          setAssets((prev) => [...createdAudioAssets, ...prev]);
        }

        commitClips((prev) => [
          ...prev.map((c) => (mutedClipIds.has(c.id) ? { ...c, muted: true } : c)),
          ...newAudioClips,
        ]);

        if (newAudioClips.length > 0) {
          setSelectedClipIds(newAudioClips.map((c) => c.id));
        }

        const firstExtracted = createdAudioAssets[0];
        setExtractAudioBanner({
          kind: 'success',
          message:
            newAudioClips.length === 1
              ? 'Audio detached onto an Audio Track! Video clip audio muted so both can be trimmed/edited separately.'
              : `Detached audio from ${newAudioClips.length} clips onto Audio tracks!`,
          downloadUrl: firstExtracted?.url,
          downloadName: firstExtracted?.name,
        });
      } catch (err) {
        setExtractAudioBanner({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Failed to extract audio from video clip.',
        });
      } finally {
        setIsExtractingAudio(false);
      }
    },
    [allAssetsById, commitClips, ensureTrackRegistered]
  );

  const handleExtractAudioFromAsset = useCallback(
    async (assetId: string, addToTimeline = false) => {
      const asset = allAssetsById.get(assetId);
      if (!asset || asset.type !== 'video') {
        setExtractAudioBanner({
          kind: 'error',
          message: 'Selected asset is not a video file.',
        });
        return;
      }

      setIsExtractingAudio(true);
      try {
        const extracted = await extractStandaloneAudioFromVideoAsset(asset);
        const newAssetId = uid('aud');
        const newAudioAsset: MediaAsset = {
          id: newAssetId,
          name: extracted.fileName,
          type: 'audio',
          url: extracted.url,
          duration: extracted.duration,
          waveform: extracted.waveform,
        };

        await saveMediaBlobsToDb([
          {
            assetId: newAssetId,
            blob: extracted.blob,
            name: extracted.fileName,
          },
        ]);

        setAssets((prev) => [newAudioAsset, ...prev]);

        if (addToTimeline) {
          handleAddAssetToTimeline(newAudioAsset);
        }

        setExtractAudioBanner({
          kind: 'success',
          message: `Extracted audio "${extracted.fileName}" (${extracted.duration.toFixed(1)}s) to Media Bin!`,
          downloadUrl: extracted.url,
          downloadName: extracted.fileName,
        });
      } catch (err) {
        setExtractAudioBanner({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Failed to extract audio from video asset.',
        });
      } finally {
        setIsExtractingAudio(false);
      }
    },
    [allAssetsById, handleAddAssetToTimeline]
  );

  const handleCreateCompoundClip = useCallback(
    (explicitClipIds?: string[]) => {
      const targetIds =
        explicitClipIds && explicitClipIds.length > 0
          ? explicitClipIds
          : selectedClipIdsRef.current;
      if (targetIds.length === 0) {
        setExtractAudioBanner({
          kind: 'error',
          message: 'Please select at least 1 clip on timeline to create a Compound Clip.',
        });
        return;
      }

      const idSet = new Set(targetIds);
      const targets = clipsRef.current.filter((c) => idSet.has(c.id));
      if (targets.length === 0) return;

      const startTime = Math.min(...targets.map((c) => c.startTime));
      const endTime = Math.max(...targets.map((c) => c.startTime + c.duration));
      const duration = Number((endTime - startTime).toFixed(3));

      const children: TimelineClip[] = targets.map((c) => ({
        ...c,
        startTime: Number((c.startTime - startTime).toFixed(3)),
      }));

      const visualTarget = targets.find((c) => !isAudioTrack(c.track));
      const targetTrack = visualTarget ? visualTarget.track : targets[0].track;
      const compoundId = uid('compound');

      const compoundClip: TimelineClip = {
        id: compoundId,
        assetId: '__compound__',
        track: targetTrack,
        name:
          targets.length === 1
            ? `${targets[0].name} (Compound)`
            : `Compound Clip (${targets.length})`,
        startTime,
        duration,
        sourceOffset: 0,
        speed: 1,
        volume: 100,
        muted: false,
        opacity: 100,
        scale: 100,
        x: 0,
        y: 0,
        fadeIn: 0,
        fadeOut: 0,
        kenBurns: 'none',
        filterPreset: 'neutral',
        brightness: 100,
        contrast: 100,
        saturation: 100,
        warmth: 0,
        blur: 0,
        vignette: 0,
        isCompound: true,
        compoundChildren: children,
      };

      commitClips((prev) => [...prev.filter((c) => !idSet.has(c.id)), compoundClip]);
      setSelectedClipIds([compoundId]);

      setExtractAudioBanner({
        kind: 'success',
        message: `Created Compound Clip "${compoundClip.name}" with ${targets.length} clip(s)!`,
      });
    },
    [commitClips]
  );

  const handleCreateCompoundFromAssets = useCallback(
    (assetList: MediaAsset[]) => {
      if (!assetList || assetList.length === 0) return;
      const insertAt =
        clipsRef.current.length === 0
          ? 0
          : Math.max(0, Number(currentTimeRef.current.toFixed(2)));
      const visualAssets = assetList.filter((a) => getExpectedTrackKindForAsset(a.type, a) !== 'A');
      const audioAssets = assetList.filter((a) => getExpectedTrackKindForAsset(a.type, a) === 'A');

      const children: TimelineClip[] = [];
      let visualCursor = 0;
      for (const a of visualAssets) {
        const dur = a.type === 'image' ? defaultImageDurationRef.current : a.duration;
        children.push(createDefaultClipProps(a, 'V1', Number(visualCursor.toFixed(3)), dur));
        visualCursor += dur;
      }
      let audioCursor = 0;
      for (const a of audioAssets) {
        children.push(createDefaultClipProps(a, 'A1', Number(audioCursor.toFixed(3)), a.duration));
        audioCursor += a.duration;
      }
      if (children.length === 0) return;

      const totalCompDur = Number(
        Math.max(0.2, ...children.map((c) => c.startTime + c.duration)).toFixed(3)
      );
      const isAllAudio = visualAssets.length === 0;
      const targetKind: TrackKind = isAllAudio ? 'A' : 'V';
      const targetTrack = findOrExpandTrackForSpan(
        clipsRef.current,
        targetKind,
        insertAt,
        totalCompDur,
        trackSettingsRef.current,
        undefined,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);

      const fileCount = assetList.reduce(
        (sum, a) => sum + (a.compoundFileCount || (a.compoundChildren?.length ? a.compoundChildren.length : 1)),
        0
      );
      const compoundName =
        assetList.length === 1
          ? `${assetList[0].name} (Compound)`
          : `Compound File (${fileCount} files)`;

      const thumbUrls = collectCompoundThumbnailUrls(children, assetsRef.current, 1);
      const compoundAssetId = uid('cmp_file');
      const compoundAsset: MediaAsset = {
        id: compoundAssetId,
        name: compoundName,
        type: 'compound',
        url: '',
        thumbnailUrl: thumbUrls[0],
        duration: totalCompDur,
        isCompound: true,
        compoundChildren: cloneCompoundChildren(children, true),
        compoundFileCount: fileCount,
      };
      setAssets((prev) => [compoundAsset, ...prev]);

      const compoundId = uid('compound');
      const compoundClip: TimelineClip = {
        id: compoundId,
        assetId: compoundAssetId,
        track: targetTrack,
        name: compoundName,
        startTime: insertAt,
        duration: totalCompDur,
        sourceOffset: 0,
        speed: 1,
        volume: 100,
        muted: false,
        opacity: 100,
        scale: 100,
        x: 0,
        y: 0,
        fadeIn: 0,
        fadeOut: 0,
        kenBurns: 'none',
        filterPreset: 'neutral',
        brightness: 100,
        contrast: 100,
        saturation: 100,
        warmth: 0,
        blur: 0,
        vignette: 0,
        isCompound: true,
        compoundChildren: cloneCompoundChildren(children, true),
      };

      commitClips((prev) => [...prev, compoundClip]);
      setSelectedClipIds([compoundId]);
      setExtractAudioBanner({
        kind: 'success',
        message: `Saved "${compoundName}" to Media Bin & placed it on track ${targetTrack}!`,
      });
    },
    [commitClips, ensureTrackRegistered]
  );

  const handleSaveCompoundClipToBin = useCallback(
    (explicitClipId?: string) => {
      const targetId =
        explicitClipId ||
        (selectedClipIdsRef.current.length === 1 ? selectedClipIdsRef.current[0] : null);
      if (!targetId) return;
      const targetClip = clipsRef.current.find(
        (c) => c.id === targetId && Boolean(c.isCompound) && Boolean(c.compoundChildren?.length)
      );
      if (!targetClip || !targetClip.compoundChildren) return;

      const thumbUrls = collectCompoundThumbnailUrls(
        targetClip.compoundChildren,
        assetsRef.current,
        1
      );
      const compoundAssetId = uid('cmp_file');
      const compoundAsset: MediaAsset = {
        id: compoundAssetId,
        name: targetClip.name,
        type: 'compound',
        url: '',
        thumbnailUrl: thumbUrls[0],
        duration: Number(Math.max(0.2, targetClip.duration).toFixed(3)),
        isCompound: true,
        compoundChildren: cloneCompoundChildren(targetClip.compoundChildren, true),
        compoundFileCount: targetClip.compoundChildren.length,
      };
      setAssets((prev) => [compoundAsset, ...prev]);
      commitClips((prev) =>
        prev.map((c) => (c.id === targetClip.id ? { ...c, assetId: compoundAssetId } : c))
      );
      setExtractAudioBanner({
        kind: 'success',
        message: `Saved "${targetClip.name}" as one reusable Compound File in Media Bin!`,
      });
    },
    [commitClips]
  );

  const handleDecomposeCompoundClip = useCallback(
    (explicitClipId?: string) => {
      const targetId =
        explicitClipId ||
        (selectedClipIdsRef.current.length === 1 ? selectedClipIdsRef.current[0] : null);
      if (!targetId) return;

      const targetClip = clipsRef.current.find(
        (c) => c.id === targetId && Boolean(c.isCompound)
      );
      if (!targetClip || !targetClip.compoundChildren || targetClip.compoundChildren.length === 0) {
        setExtractAudioBanner({
          kind: 'error',
          message: 'Selected clip is not a compound clip.',
        });
        return;
      }

      const restored: TimelineClip[] = targetClip.compoundChildren.map((child) => ({
        ...child,
        startTime: Number((targetClip.startTime + child.startTime).toFixed(3)),
      }));

      for (const r of restored) {
        ensureTrackRegistered(r.track);
      }

      commitClips((prev) => [...prev.filter((c) => c.id !== targetClip.id), ...restored]);
      setSelectedClipIds(restored.map((c) => c.id));

      setExtractAudioBanner({
        kind: 'success',
        message: `Decomposed "${targetClip.name}" back to ${restored.length} original timeline clips!`,
      });
    },
    [commitClips, ensureTrackRegistered]
  );

  const handleChangeDefaultImageDuration = useCallback((nextSec: number) => {
    const clean = Number(clamp(nextSec, 0.1, 86400).toFixed(2));
    setDefaultImageDuration(clean);
    defaultImageDurationRef.current = clean;
    setAssets((prev) =>
      prev.map((a) => (a.type === 'image' ? { ...a, duration: clean } : a))
    );
  }, []);

  const handleAddAssetsSerialToTimeline = useCallback(
    (assetList: MediaAsset[], explicitStartTime?: number, preferredTrackId?: TrackId) => {
      if (assetList.length === 0) return;
      const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      const sorted = [...assetList].sort((a, b) => {
        const cmp = collator.compare(a.name, b.name);
        return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
      });

      const currentClips = clipsRef.current;
      const chosenTrackByKind: Partial<Record<'nonAudio' | 'audio', TrackId>> = {};
      const preferredVisualTrack = resolveCompatiblePreferredTrack('V', preferredTrackId);
      const preferredAudioTrack = resolveCompatiblePreferredTrack('A', preferredTrackId);
      const startTrackVisual = preferredVisualTrack ?? 'V1';
      const startTrackAudio = preferredAudioTrack ?? 'A1';
      const kindCursors: Record<'nonAudio' | 'audio', number> = {
        nonAudio:
          explicitStartTime !== undefined
            ? explicitStartTime
            : currentClips
                .filter((c) => c.track === startTrackVisual)
                .reduce((end, c) => Math.max(end, c.startTime + c.duration), 0),
        audio:
          explicitStartTime !== undefined
            ? explicitStartTime
            : currentClips
                .filter((c) => c.track === startTrackAudio)
                .reduce((end, c) => Math.max(end, c.startTime + c.duration), 0),
      };

      const registeredTracks = new Set<TrackId>();
      const totalGroupDuration: Record<'nonAudio' | 'audio', number> = { nonAudio: 0, audio: 0 };
      for (const asset of sorted) {
        const group = asset.type === 'audio' ? 'audio' : 'nonAudio';
        totalGroupDuration[group] +=
          asset.type === 'image' ? defaultImageDurationRef.current : asset.duration;
      }
      const created: TimelineClip[] = [];

      for (const asset of sorted) {
        const assetKind = getExpectedTrackKindForAsset(asset.type, asset);
        const group: 'nonAudio' | 'audio' = assetKind === 'A' ? 'audio' : 'nonAudio';
        const effectiveDuration =
          asset.type === 'image' ? defaultImageDurationRef.current : asset.duration;
        const startAt = Number(kindCursors[group].toFixed(2));
        const pref = group === 'audio' ? preferredAudioTrack : preferredVisualTrack;
        const expandKind: TrackKind = assetKind;

        let targetTrack = chosenTrackByKind[group];
        if (!targetTrack) {
          const spanNeeded = Math.max(effectiveDuration, totalGroupDuration[group]);
          if (explicitStartTime !== undefined) {
            targetTrack = findOrExpandTrackForSpan(
              currentClips,
              expandKind,
              startAt,
              spanNeeded,
              trackSettingsRef.current,
              pref,
              extraTrackIdsRef.current
            );
          } else {
            const baseId = pref ?? makeTrackId(expandKind, 1);
            targetTrack = !getTrackControl(trackSettingsRef.current, baseId).locked
              ? baseId
              : findOrExpandTrackForSpan(
                  currentClips,
                  expandKind,
                  startAt,
                  spanNeeded,
                  trackSettingsRef.current,
                  pref,
                  extraTrackIdsRef.current
                );
          }
          chosenTrackByKind[group] = targetTrack;
          if (!registeredTracks.has(targetTrack)) {
            registeredTracks.add(targetTrack);
            ensureTrackRegistered(targetTrack);
          }
          if (
            explicitStartTime === undefined &&
            targetTrack !== (group === 'audio' ? startTrackAudio : startTrackVisual)
          ) {
            kindCursors[group] = currentClips
              .filter((c) => c.track === targetTrack)
              .reduce((end, c) => Math.max(end, c.startTime + c.duration), 0);
          }
        }

        const clipStart = Number(kindCursors[group].toFixed(2));
        const baseClip = createDefaultClipProps(asset, targetTrack, clipStart, effectiveDuration);
        const activeRatio = aspectRatioRef.current;
        const autoPatch =
          activeRatio !== '16:9'
            ? computeReframedClipPatch({
                clip: baseClip,
                asset,
                targetRatio: activeRatio,
                mediaEl: mediaMapRef.current.get(asset.id),
                mediaTime: baseClip.sourceOffset,
                prevRatio: '16:9',
              })
            : null;
        const clip = autoPatch ? { ...baseClip, ...autoPatch } : baseClip;
        created.push(clip);
        kindCursors[group] = clipStart + clip.duration;
      }

      if (created.length > 0) {
        commitClips((prev) => [...prev, ...created]);
        setSelectedClipIds(created.map((c) => c.id));
        if (aspectRatioRef.current !== '16:9') {
          refineVideoClipReframesAsync(
            aspectRatioRef.current,
            '16:9',
            created.filter((c) => isVisualPayloadClip(c)).map((c) => c.id)
          );
        }
      }
    },
    [commitClips, ensureTrackRegistered, refineVideoClipReframesAsync]
  );

  const handleAddTitleTemplate = useCallback(
    (
      name: string,
      config: TextConfig,
      x = 0,
      y = 0,
      duration = 3.0,
      preferredTrackId?: TrackId,
      explicitTime?: number
    ) => {
      const startAt = Number(
        (explicitTime !== undefined ? Math.max(0, explicitTime) : currentTime).toFixed(2)
      );
      const pref = resolveCompatiblePreferredTrack('T', preferredTrackId);
      const targetTrack = findOrExpandTrackForSpan(
        clipsRef.current,
        'T',
        startAt,
        duration,
        trackSettingsRef.current,
        pref,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);
      const clipBase = createTitleClip(
        name,
        startAt,
        duration,
        { ...config },
        x,
        y,
        targetTrack
      );
      const clip: TimelineClip =
        config.isCaption && config.captionScale !== undefined
          ? { ...clipBase, scale: clamp(config.captionScale, 15, 500) }
          : clipBase;
      commitClips((prev) => [...prev, clip]);
      setSelectedClipIds([clip.id]);
    },
    [clips, currentTime, commitClips, ensureTrackRegistered]
  );

  const handleInsertAdvancedText = useCallback(
    (params: {
      name: string;
      config: TextConfig;
      startTime: number;
      duration: number;
      x: number;
      y: number;
      scale: number;
      rotation: number;
      opacity: number;
      fadeIn: number;
      fadeOut: number;
      glowColor: string;
      glowIntensity: number;
      animationIn: ClipAnimationPreset;
      animationInDuration: number;
      animationOut: ClipAnimationPreset;
      animationOutDuration: number;
      animationCombo: ClipAnimationPreset;
      preferredTrackId?: TrackId;
    }) => {
      const startAt = Number(Math.max(0, params.startTime).toFixed(2));
      const dur = Number(Math.max(0.1, params.duration).toFixed(2));
      const pref =
        params.preferredTrackId && !isAudioTrack(params.preferredTrackId)
          ? params.preferredTrackId
          : undefined;
      const targetTrack = findOrExpandTrackForSpan(
        clips,
        pref ? getTrackKind(pref) : 'T',
        startAt,
        dur,
        trackSettingsRef.current,
        pref,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);
      const base = createTitleClip(
        params.name,
        startAt,
        dur,
        { ...params.config },
        params.x,
        params.y,
        targetTrack
      );
      const enhanced: TimelineClip = {
        ...base,
        scale: params.scale,
        rotation: params.rotation,
        opacity: params.opacity,
        fadeIn: params.fadeIn,
        fadeOut: params.fadeOut,
        glowColor: params.glowColor,
        glowIntensity: params.glowIntensity,
        animationIn: params.animationIn,
        animationInDuration: params.animationInDuration,
        animationOut: params.animationOut,
        animationOutDuration: params.animationOutDuration,
        animationCombo: params.animationCombo,
      };
      commitClips((prev) => [...prev, enhanced]);
      setSelectedClipIds([enhanced.id]);
    },
    [clips, commitClips, ensureTrackRegistered]
  );

  const handleAddSticker = useCallback(
    (preset: StickerPresetInfo, explicitTime?: number, preferredTrackId?: TrackId) => {
      const startAt = explicitTime !== undefined ? explicitTime : Number(currentTime.toFixed(2));
      const pref = resolveCompatiblePreferredTrack('T', preferredTrackId);
      const clipDur =
        preset.kind === 'subscribe-btn'
          ? 4.0
          : preset.kind === 'social-lower-third'
          ? 4.5
          : 3.0;
      const targetTrack = findOrExpandTrackForSpan(
        clips,
        'T',
        startAt,
        clipDur,
        trackSettingsRef.current,
        pref,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);
      const isBlankDefaultSticker =
        preset.id === 'wave-mp3-2' ||
        preset.id === 'wave-pure-clean' ||
        preset.id === 'wave-white-mic' ||
        preset.kind === 'social-lower-third';
      const isNoEmojiDefaultSticker =
        preset.id === 'wave-pure-clean' ||
        preset.id === 'wave-white-mic' ||
        preset.kind === 'social-lower-third';
      const clip = createStickerClip(
        preset.label,
        startAt,
        clipDur,
        {
          stickerId: preset.id,
          label: isBlankDefaultSticker ? '' : preset.label,
          emoji: isNoEmojiDefaultSticker ? '' : preset.emoji,
          kind: preset.kind,
          waveStyle: preset.waveStyle,
          subscribeVariant: preset.subscribeVariant,
          socialPlatform: preset.socialPlatform,
          lowerThirdVariant: preset.lowerThirdVariant,
          category: preset.category,
          primaryColor: preset.primaryColor,
          accentColor: preset.accentColor,
          textColor: preset.textColor,
          showBadgeBg: preset.showBadgeBg ?? true,
          size: preset.defaultSize ?? 120,
        },
        0,
        preset.kind === 'subscribe-btn' || preset.kind === 'social-lower-third' ? 28 : 0,
        preset.defaultCombo,
        targetTrack
      );
      commitClips((prev) => [...prev, clip]);
      setSelectedClipIds([clip.id]);
    },
    [clips, currentTime, commitClips, ensureTrackRegistered]
  );

  const handleDropStickerAtTime = useCallback(
    (stickerId: string, dropTime: number, targetTrackId?: TrackId) => {
      const preset = FAMOUS_STICKERS.find((s) => s.id === stickerId);
      if (!preset) return;
      handleAddSticker(preset, dropTime, targetTrackId);
    },
    [handleAddSticker]
  );

  const handleSaveCustomTitleTemplate = useCallback((tpl: TitleTemplateItem) => {
    const normalized: TitleTemplateItem = { ...tpl, builtIn: true, isCustom: true };
    void saveCustomTitleTemplateToDb(normalized);
    setCustomTitleTemplates((prev) => {
      const next = [normalized, ...prev.filter((item) => item.id !== normalized.id)];
      saveCustomTitleTemplates(next);
      return next;
    });
  }, []);

  const handleDeleteCustomTitleTemplate = useCallback((id: string) => {
    void deleteCustomTitleTemplateFromDb(id);
    setCustomTitleTemplates((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveCustomTitleTemplates(next);
      return next;
    });
  }, []);

  const handleAddSfxToTimeline = useCallback(
    async (presetId: string, explicitTime?: number, preferredTrackId?: TrackId) => {
      const preset = FAMOUS_SFX_CATALOG.find((s) => s.id === presetId);
      if (!preset) return;

      const sfxAssetId = `sfx_${preset.id}`;
      let existingAsset = assetsRef.current.find((a) => a.id === sfxAssetId);
      let sfxDuration = existingAsset?.duration ?? preset.duration;

      if (!existingAsset) {
        const synth = synthesizeSfxTrack(preset.id);
        sfxDuration = synth.duration;
        const fileName = `${preset.label}.wav`;
        try {
          await saveMediaBlobToDb(sfxAssetId, synth.blob, fileName);
        } catch {
          // continue cleanly in memory even if IndexedDB quota is busy
        }
        const createdAsset: MediaAsset = {
          id: sfxAssetId,
          name: `${preset.label} (SFX)`,
          type: 'audio',
          url: synth.url,
          duration: synth.duration,
          waveform: synth.waveform,
        };
        existingAsset = createdAsset;
        setAssets((prev) =>
          prev.some((a) => a.id === sfxAssetId) ? prev : [...prev, createdAsset]
        );
      }

      const startAt = explicitTime !== undefined ? explicitTime : Number(currentTime.toFixed(2));
      const targetTrack = findOrExpandTrackForSpan(
        clipsRef.current,
        'A',
        startAt,
        sfxDuration,
        trackSettingsRef.current,
        preferredTrackId,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);

      const sfxClip: TimelineClip = {
        ...createDefaultClipProps(existingAsset, targetTrack, startAt, sfxDuration),
        name: preset.label,
        fadeIn: 0.01,
        fadeOut: 0.04,
        volume: 100,
      };
      commitClips((prev) => [...prev, sfxClip]);
      setSelectedClipIds([sfxClip.id]);
    },
    [currentTime, commitClips, ensureTrackRegistered]
  );

  const handleDropSfxAtTime = useCallback(
    (presetId: string, dropTime: number, targetTrackId?: TrackId) => {
      void handleAddSfxToTimeline(presetId, dropTime, targetTrackId);
    },
    [handleAddSfxToTimeline]
  );

  const handleAddMusicToTimeline = useCallback(
    async (
      presetId: string,
      requestedDuration?: number,
      explicitTime?: number,
      preferredTrackId?: TrackId
    ) => {
      const preset = FAMOUS_MUSIC_CATALOG.find((m) => m.id === presetId);
      if (!preset) return;

      const dur =
        requestedDuration && requestedDuration > 0
          ? requestedDuration
          : totalDuration > 0
          ? Math.max(preset.defaultDuration, totalDuration)
          : preset.defaultDuration;

      const musicAssetId = `bgm_${preset.id}_${Math.round(dur)}`;
      let existingAsset = assetsRef.current.find((a) => a.id === musicAssetId);
      let musicDuration = existingAsset?.duration ?? dur;

      if (!existingAsset) {
        const synth = synthesizeMusicTrack(preset.id, dur);
        musicDuration = synth.duration;
        const fileName = `${preset.label}.wav`;
        try {
          await saveMediaBlobToDb(musicAssetId, synth.blob, fileName);
        } catch {
          // continue cleanly
        }
        const createdAsset: MediaAsset = {
          id: musicAssetId,
          name: `${preset.label} (${preset.category} BGM)`,
          type: 'audio',
          url: synth.url,
          duration: synth.duration,
          waveform: synth.waveform,
        };
        existingAsset = createdAsset;
        setAssets((prev) =>
          prev.some((a) => a.id === musicAssetId) ? prev : [...prev, createdAsset]
        );
      }

      const startAt = explicitTime !== undefined ? explicitTime : 0;
      const musicPrefTrack = preferredTrackId || 'A2';
      const targetTrack = findOrExpandTrackForSpan(
        clipsRef.current,
        'A',
        startAt,
        musicDuration,
        trackSettingsRef.current,
        musicPrefTrack,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);

      const musicClip: TimelineClip = {
        ...createDefaultClipProps(existingAsset, targetTrack, startAt, musicDuration),
        name: `${preset.label} (BGM)`,
        fadeIn: 0.8,
        fadeOut: 1.2,
        volume: 75,
        isBgm: true,
        duckingEnabled: true,
        duckingAmount: 75,
        audioRole: 'bgm',
      };
      commitClips((prev) => [...prev, musicClip]);
      setSelectedClipIds([musicClip.id]);
    },
    [totalDuration, commitClips, ensureTrackRegistered]
  );

  const handleAutoSyncImagesToVoice = useCallback(() => {
    // 1. Identify speech / voice audio span on timeline
    const voiceClips = clipsRef.current.filter((c) => {
      if (c.muted || c.volume <= 0 || c.isBgm) return false;
      if (getTrackControl(trackSettingsRef.current, c.track).hidden) return false;
      return (
        isAudioTrack(c.track) ||
        allAssetsByIdRef.current.get(c.assetId)?.type === 'video' ||
        Boolean(c.textConfig?.isCaption)
      );
    });

    let speechStart = 0;
    let speechEnd = 0;
    if (voiceClips.length > 0) {
      speechStart = Math.min(...voiceClips.map((c) => c.startTime));
      speechEnd = Math.max(...voiceClips.map((c) => c.startTime + c.duration));
    } else {
      speechStart = 0;
      speechEnd = totalDuration > 0 ? totalDuration : 30;
    }
    const voiceSpan = Math.max(1, speechEnd - speechStart);

    // 2. Identify candidate images (either selected images or all images on visual tracks)
    const selectedSet = new Set(selectedClipIdsRef.current);
    let targetImages = clipsRef.current.filter((c) => {
      if (isAudioTrack(c.track) || c.textConfig || c.stickerConfig) return false;
      if (getTrackControl(trackSettingsRef.current, c.track).locked) return false;
      const asset = allAssetsByIdRef.current.get(c.assetId);
      return asset?.type === 'image';
    });

    const selectedImages = targetImages.filter((c) => selectedSet.has(c.id));
    if (selectedImages.length >= 2) {
      targetImages = selectedImages;
    }

    if (targetImages.length === 0) return;

    targetImages.sort((a, b) => a.startTime - b.startTime);

    const N = targetImages.length;
    const durPerImage = Number((voiceSpan / N).toFixed(2));
    const targetIds = new Set(targetImages.map((c) => c.id));
    const kenBurnsCycle: KenBurnsPreset[] = ['zoom-in', 'pan-left', 'zoom-out', 'pan-right'];

    commitClips((prev) =>
      prev.map((c) => {
        if (!targetIds.has(c.id)) return c;
        const idx = targetImages.findIndex((item) => item.id === c.id);
        const newStart = Number((speechStart + idx * durPerImage).toFixed(2));
        const newDur =
          idx === N - 1
            ? Number(Math.max(0.2, speechEnd - newStart).toFixed(2))
            : durPerImage;
        const kb = c.kenBurns === 'none' ? kenBurnsCycle[idx % kenBurnsCycle.length] : c.kenBurns;

        return {
          ...c,
          startTime: newStart,
          duration: newDur,
          kenBurns: kb,
          transitionIn: c.transitionIn ?? (idx > 0 ? 'dissolve' : 'none'),
          transitionInDuration: c.transitionInDuration ?? 0.35,
        };
      })
    );
  }, [totalDuration, commitClips]);

  const handleExecuteAutoSyncFromFolder = useCallback(
    async ({
      audioFile,
      slots,
      voiceDuration,
      clearExisting,
      startAtSec,
      onLog,
    }: AutoSyncExecutionPayload) => {
      const filesToImport = [audioFile, ...slots.map((s) => s.file)];
      onLog?.(`Uploading ${filesToImport.length} files to media library...`, 'info');
      const importedAssets = await importFilesToLibrary(filesToImport);

      const audioAsset = importedAssets.find(
        (a) => a.type === 'audio' && a.name === audioFile.name
      ) ?? importedAssets[0];

      if (!audioAsset || audioAsset.type !== 'audio') {
        throw new Error('Could not import voiceover audio file into the library.');
      }

      // Match imported image assets reliably by filename order (handles duplicate filenames too)
      const remainingImages = importedAssets.filter((a) => a.type === 'image');
      const usedIds = new Set<string>();
      const resolveImageAsset = (file: File): MediaAsset | null => {
        const exact = remainingImages.find((a) => a.name === file.name && !usedIds.has(a.id));
        if (exact) {
          usedIds.add(exact.id);
          return exact;
        }
        const fallback = remainingImages.find((a) => !usedIds.has(a.id));
        if (fallback) {
          usedIds.add(fallback.id);
          return fallback;
        }
        return null;
      };

      const targetVisualTrack: TrackId = clearExisting
        ? makeTrackId('V', 1)
        : findOrExpandTrackForSpan(
            clipsRef.current,
            'V',
            startAtSec,
            voiceDuration,
            trackSettingsRef.current,
            undefined,
            extraTrackIdsRef.current
          );
      const targetAudioTrack: TrackId = clearExisting
        ? makeTrackId('A', 1)
        : findOrExpandTrackForSpan(
            clipsRef.current,
            'A',
            startAtSec,
            voiceDuration,
            trackSettingsRef.current,
            undefined,
            extraTrackIdsRef.current
          );

      ensureTrackRegistered(targetVisualTrack);
      ensureTrackRegistered(targetAudioTrack);

      const finalVoiceDuration = Math.max(0.5, Number((audioAsset.duration || voiceDuration).toFixed(2)));
      const voiceClip: TimelineClip = {
        ...createDefaultClipProps(audioAsset, targetAudioTrack, startAtSec, finalVoiceDuration),
        volume: 100,
        isBgm: false,
      };

      const newImageClips: TimelineClip[] = [];
      for (const slot of slots) {
        const imgAsset = resolveImageAsset(slot.file);
        if (!imgAsset) continue;
        const base = createDefaultClipProps(imgAsset, targetVisualTrack, slot.startTime, slot.duration);
        newImageClips.push({
          ...base,
          kenBurns: slot.motion.kenBurns,
          panZoomStartScale: slot.motion.panZoomStartScale,
          panZoomEndScale: slot.motion.panZoomEndScale,
          panZoomStartX: slot.motion.panZoomStartX,
          panZoomStartY: slot.motion.panZoomStartY,
          panZoomEndX: slot.motion.panZoomEndX,
          panZoomEndY: slot.motion.panZoomEndY,
          panZoomEasing: slot.motion.panZoomEasing,
          transitionIn: slot.transitionIn,
          transitionInDuration: slot.transitionInDuration,
        });
      }

      if (newImageClips.length === 0) {
        throw new Error('No images could be imported for auto-sync.');
      }

      onLog?.(
        `Placing voiceover on ${targetAudioTrack} and ${newImageClips.length} animated images on ${targetVisualTrack}...`,
        'accent'
      );

      commitClips((prev) =>
        clearExisting ? [voiceClip, ...newImageClips] : [...prev, voiceClip, ...newImageClips]
      );
      setSelectedClipIds(newImageClips.map((c) => c.id));
      setCurrentTime(startAtSec);
      currentTimeRef.current = startAtSec;
    },
    [commitClips, ensureTrackRegistered]
  );

  const handleFocusInspectorTool = useCallback((query: string) => {
    if (selectedClipIdsRef.current.length === 0 && clipsRef.current.length > 0) {
      const t = currentTimeRef.current;
      const underPlayhead = clipsRef.current.find(
        (c) => t >= c.startTime && t <= c.startTime + c.duration && !isAudioTrack(c.track)
      ) ?? clipsRef.current.find((c) => !isAudioTrack(c.track)) ?? clipsRef.current[0];
      if (underPlayhead) {
        setSelectedClipIds([underPlayhead.id]);
      }
    }
    setInspectorToolFocus({ query, nonce: Date.now() });
  }, []);

  const handleUpdateStickerSize = useCallback(
    (id: string, size: number) => {
      commitClips(
        (prev) =>
          prev.map((c) => {
            if (
              c.id !== id ||
              !c.stickerConfig ||
              getTrackControl(trackSettingsRef.current, c.track).locked
            ) {
              return c;
            }
            return { ...c, stickerConfig: { ...c.stickerConfig, size } };
          }),
        false
      );
    },
    [commitClips]
  );

  const captionCount = useMemo(
    () => clips.filter((c) => !isAudioTrack(c.track) && c.textConfig?.isCaption).length,
    [clips]
  );

  const handleChangeDefaultCaptionConfig = useCallback(
    (patch: Partial<TextConfig>) => {
      const hasCustomXY = patch.captionX !== undefined || patch.captionY !== undefined;
      const merged: TextConfig = {
        ...defaultCaptionConfig,
        ...patch,
        isCaption: true,
        ...(hasCustomXY ? { captionPosition: 'custom' as const } : {}),
      };
      if (
        !hasCustomXY &&
        (patch.captionPosition !== undefined || patch.captionSafeMargin !== undefined) &&
        merged.captionPosition !== 'custom'
      ) {
        merged.captionX = 0;
        merged.captionY = getYForCaptionPosition(
          merged.captionPosition ?? 'bottom',
          merged.captionSafeMargin ?? 10
        );
      }
      setDefaultCaptionConfig(merged);

      const { text: _ignoredText, ...stylePatch } = patch;
      if (hasCustomXY) {
        stylePatch.captionPosition = 'custom';
      }
      const selectedIdSet = new Set(selectedClipIds);
      const targetCaptionIds = new Set(
        clips
          .filter(
            (c) =>
              !isAudioTrack(c.track) &&
              !getTrackControl(trackSettingsRef.current, c.track).locked &&
              Boolean(c.textConfig?.isCaption) &&
              (autoSyncCaptions || selectedIdSet.has(c.id))
          )
          .map((c) => c.id)
      );

      if (targetCaptionIds.size > 0) {
        const shouldReposition =
          hasCustomXY ||
          ((patch.captionPosition !== undefined || patch.captionSafeMargin !== undefined) &&
            merged.captionPosition !== 'custom');

        commitClips(
          (prevClips) =>
            prevClips.map((c) => {
              if (!targetCaptionIds.has(c.id) || !c.textConfig) return c;
              const isClipCustom = c.textConfig.captionPosition === 'custom';
              let posUpdate: { x?: number; y?: number } = {};
              if (hasCustomXY) {
                posUpdate = {
                  x: patch.captionX ?? merged.captionX ?? c.x,
                  y: patch.captionY ?? merged.captionY ?? c.y,
                };
              } else if (
                shouldReposition &&
                (patch.captionPosition !== undefined || !isClipCustom)
              ) {
                posUpdate = {
                  x: 0,
                  y: getYForCaptionPosition(
                    merged.captionPosition ?? 'bottom',
                    merged.captionSafeMargin ?? 10,
                    merged.captionY ?? c.y
                  ),
                };
              }
              return {
                ...c,
                ...posUpdate,
                ...(patch.captionScale !== undefined
                  ? { scale: clamp(patch.captionScale, 15, 500) }
                  : {}),
                textConfig: {
                  ...c.textConfig,
                  ...stylePatch,
                  ...(isClipCustom && !hasCustomXY && patch.captionPosition === undefined
                    ? { captionPosition: 'custom', captionX: c.x, captionY: c.y }
                    : {}),
                  text: c.textConfig.text,
                  isCaption: true,
                },
              };
            }),
          false
        );
      }
    },
    [defaultCaptionConfig, selectedClipIds, clips, autoSyncCaptions, commitClips]
  );

  const handleApplyCaptionStyleToAll = useCallback(
    (sourceConfig: TextConfig) => {
      const hasAnyCaption = clips.some((c) => !isAudioTrack(c.track) && c.textConfig?.isCaption);
      const pos = sourceConfig.captionPosition ?? 'bottom';
      const margin = sourceConfig.captionSafeMargin ?? 10;

      commitClips((prev) =>
        prev.map((c) => {
          if (
            isAudioTrack(c.track) ||
            !c.textConfig ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          if (hasAnyCaption && !c.textConfig.isCaption) return c;
          const keepClipCustom =
            c.textConfig.captionPosition === 'custom' && pos !== 'custom';
          const targetX =
            pos === 'custom'
              ? sourceConfig.captionX ?? c.x
              : keepClipCustom
              ? c.x
              : 0;
          const targetY =
            pos === 'custom'
              ? sourceConfig.captionY ?? c.y
              : keepClipCustom
              ? c.y
              : getYForCaptionPosition(pos, margin, c.y);

          return {
            ...c,
            x: targetX,
            y: targetY,
            scale:
              sourceConfig.captionScale !== undefined
                ? clamp(sourceConfig.captionScale, 15, 500)
                : c.scale,
            textConfig: {
              ...sourceConfig,
              captionPosition: keepClipCustom ? 'custom' : pos,
              captionX: targetX,
              captionY: targetY,
              text: c.textConfig.text,
              isCaption: true,
            },
          };
        })
      );
    },
    [clips, commitClips]
  );

  const handleGenerateCaptions = useCallback(
    (
      cues: CaptionCue[],
      config: TextConfig,
      atPlayhead = true,
      replaceExistingCaptions = false,
      recordHistory = true,
      preservePauses = false
    ) => {
      const gaplessCues = preservePauses
        ? closeShortCaptionGaps(cues, 0.45, 0.25)
        : closeCaptionGaps(cues);
      if (gaplessCues.length === 0) return;
      const offset = atPlayhead ? Number(currentTime.toFixed(2)) : 0;
      const spanStart = offset + Math.min(...gaplessCues.map((c) => c.startTime));
      const spanEnd =
        offset + Math.max(...gaplessCues.map((c) => Math.max(c.endTime, c.startTime + 0.3)));

      const liveClips = clipsRef.current;
      const baseClips = replaceExistingCaptions
        ? liveClips.filter(
            (c) =>
              !(
                !isAudioTrack(c.track) &&
                Boolean(c.textConfig?.isCaption) &&
                !getTrackControl(trackSettingsRef.current, c.track).locked
              )
          )
        : liveClips;

      const targetTrack = findOrExpandTrackForSpan(
        baseClips,
        'T',
        spanStart,
        Math.max(0.5, spanEnd - spanStart),
        trackSettingsRef.current,
        'T1',
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);

      const posX = config.captionPosition === 'custom' ? config.captionX ?? 0 : 0;
      const posY = getYForCaptionPosition(
        config.captionPosition ?? 'bottom',
        config.captionSafeMargin ?? 10,
        config.captionY ?? 34
      );

      const initialScale = clamp(config.captionScale ?? 100, 15, 500);
      const created: TimelineClip[] = [];
      let cursor = 0;
      for (let idx = 0; idx < gaplessCues.length; idx++) {
        const cue = gaplessCues[idx];
        const rawStart = Number((offset + cue.startTime).toFixed(2));
        const rawEnd = Number((offset + cue.endTime).toFixed(2));
        let start: number;
        let end: number;
        if (preservePauses) {
          start = idx === 0 ? rawStart : Math.max(cursor, rawStart);
          const nextRawStart =
            idx < gaplessCues.length - 1
              ? Number((offset + gaplessCues[idx + 1].startTime).toFixed(2))
              : Number.POSITIVE_INFINITY;
          end = Number(
            Math.max(start + 0.16, Math.min(nextRawStart, rawEnd)).toFixed(2)
          );
        } else {
          start = idx === 0 ? rawStart : cursor;
          const nextRawStart =
            idx < gaplessCues.length - 1
              ? Number((offset + gaplessCues[idx + 1].startTime).toFixed(2))
              : rawEnd;
          end = Number(Math.max(start + 0.3, nextRawStart).toFixed(2));
        }
        const duration = Number((end - start).toFixed(2));
        cursor = end;

        created.push({
          ...createTitleClip(
            cue.text.split('\n')[0] || `Caption ${idx + 1}`,
            start,
            duration,
            { ...config, text: cue.text, isCaption: true },
            posX,
            posY,
            targetTrack
          ),
          scale: initialScale,
          fadeIn: 0,
          fadeOut: 0,
        });
      }

      commitClips(
        (prev) => {
          const cleaned = replaceExistingCaptions
            ? prev.filter(
                (c) =>
                  !(
                    !isAudioTrack(c.track) &&
                    Boolean(c.textConfig?.isCaption) &&
                    !getTrackControl(trackSettingsRef.current, c.track).locked
                  )
              )
            : prev;
          return [...cleaned, ...created];
        },
        recordHistory
      );
      setSelectedClipIds(created.map((c) => c.id));
    },
    [currentTime, commitClips, ensureTrackRegistered]
  );

  const handleAddSingleCaptionCue = useCallback(
    (text: string, duration: number, config: TextConfig) => {
      const posX = config.captionPosition === 'custom' ? config.captionX ?? 0 : 0;
      const posY = getYForCaptionPosition(
        config.captionPosition ?? 'bottom',
        config.captionSafeMargin ?? 10,
        config.captionY ?? 34
      );
      handleAddTitleTemplate(
        text.split('\n')[0] || 'Caption Cue',
        { ...config, text, isCaption: true },
        posX,
        posY,
        Math.max(0.2, duration)
      );
    },
    [handleAddTitleTemplate]
  );

  const handleExportCaptionsSrt = useCallback(() => {
    const srt = exportClipsToSrt(clips);
    if (!srt.trim()) return;
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName =
      projectName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'framecut-captions';
    link.download = `${safeName}.srt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 2500);
  }, [clips, projectName]);

  const handleExportCaptionsVtt = useCallback(() => {
    const vtt = exportClipsToVtt(clips);
    if (!vtt.trim()) return;
    const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName =
      projectName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'framecut-captions';
    link.download = `${safeName}.vtt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 2500);
  }, [clips, projectName]);

  const handleExportCaptionsAss = useCallback(() => {
    const ass = exportClipsToAss(clips);
    if (!ass.trim()) return;
    const blob = new Blob([ass], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName =
      projectName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'framecut-captions';
    link.download = `${safeName}.ass`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 2500);
  }, [clips, projectName]);

  const handleExportCaptionsTxt = useCallback(() => {
    const txt = exportClipsToTxt(clips);
    if (!txt.trim()) return;
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName =
      projectName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'framecut-captions';
    link.download = `${safeName}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 2500);
  }, [clips, projectName]);

  const handleClearCaptions = useCallback(() => {
    const captionIds = new Set(
      clips
        .filter(
          (c) =>
            !isAudioTrack(c.track) &&
            c.textConfig?.isCaption &&
            !getTrackControl(trackSettingsRef.current, c.track).locked
        )
        .map((c) => c.id)
    );
    if (captionIds.size === 0) return;
    commitClips((prev) => prev.filter((c) => !captionIds.has(c.id)));
    setSelectedClipIds((prev) => prev.filter((id) => !captionIds.has(id)));
    setAutoCaptionStatus(null);
  }, [clips, commitClips]);

  const handleRemoveCaptionGaps = useCallback(() => {
    commitClips((prev) => {
      const byTrack = new Map<TrackId, TimelineClip[]>();
      for (const c of prev) {
        if (
          !isAudioTrack(c.track) &&
          Boolean(c.textConfig?.isCaption) &&
          !getTrackControl(trackSettingsRef.current, c.track).locked
        ) {
          const arr = byTrack.get(c.track) ?? [];
          arr.push(c);
          byTrack.set(c.track, arr);
        }
      }

      const updates = new Map<string, { startTime: number; duration: number }>();
      for (const list of byTrack.values()) {
        if (list.length < 2) continue;
        const sorted = [...list].sort((a, b) => a.startTime - b.startTime);
        let cursor = Number(sorted[0].startTime.toFixed(2));
        for (let i = 0; i < sorted.length; i++) {
          const cur = sorted[i];
          const start = i === 0 ? cursor : Number(Math.max(cursor, cur.startTime).toFixed(2));
          const next = sorted[i + 1];
          const nextStart = next
            ? Number(Math.max(start + 0.25, next.startTime).toFixed(2))
            : Number((start + Math.max(0.25, cur.duration)).toFixed(2));
          const dur = Number(Math.max(0.25, nextStart - start).toFixed(2));
          cursor = Number((start + dur).toFixed(2));
          updates.set(cur.id, { startTime: start, duration: dur });
        }
      }

      if (updates.size === 0) return prev;
      return prev.map((c) => {
        const u = updates.get(c.id);
        return u ? { ...c, startTime: u.startTime, duration: u.duration, fadeIn: 0, fadeOut: 0 } : c;
      });
    });
  }, [commitClips]);

  const captionClips = useMemo(
    () =>
      clips
        .filter((c) => !isAudioTrack(c.track) && Boolean(c.textConfig?.isCaption))
        .sort((a, b) => a.startTime - b.startTime),
    [clips]
  );

  const runWhisperCaptionFallback = useCallback(
    async (
      extracted: Awaited<ReturnType<typeof extractTimelineAudioForCaptioning>>,
      targetLanguage: string,
      maxWordsPerCue: number,
      engineLabel = 'Offline Whisper Base'
    ) => {
      if (extracted.silent) {
        setAutoCaptionStatus({
          kind: 'info',
          message: extracted.silentReason || 'Silent track / zero voice — no captions added.',
          progressPercent: 100,
        });
        return;
      }
      const pcm =
        extracted.pcm16k && extracted.pcm16k.length > 0
          ? extracted.pcm16k
          : extracted.audioBase64
          ? await decodeBase64AudioToPcm16k(extracted.audioBase64)
          : null;
      if (!pcm || pcm.length === 0) {
        throw new Error('Could not decode audio waveform for offline speech transcription.');
      }
      const whisperResult = await transcribeAudioOfflineWhisper(
        pcm,
        extracted.duration,
        targetLanguage,
        maxWordsPerCue,
        (progressUpdate) => {
          setAutoCaptionStatus({
            kind: 'info',
            message: progressUpdate.message,
            progressPercent: progressUpdate.progressPercent,
            completedChunks: progressUpdate.completedChunks,
            totalChunks: progressUpdate.totalChunks,
          });
        }
      );

      if (whisperResult.cues.length === 0) {
        setAutoCaptionStatus({
          kind: 'info',
          message: 'No clear spoken words were detected in the audio.',
          progressPercent: 100,
        });
        return;
      }

      ensureScriptFontLoaded(whisperResult.cues.map((c) => c.text).join(' '));
      const nextConfig: TextConfig = {
        ...defaultCaptionConfig,
        isCaption: true,
        textDirection: whisperResult.direction,
        detectedLanguage: whisperResult.detectedLanguage,
      };
      setDefaultCaptionConfig(nextConfig);

      const shiftedCues: CaptionCue[] = whisperResult.cues.map((cue) => ({
        startTime: Number((extracted.startOffset + cue.startTime).toFixed(2)),
        endTime: Number((extracted.startOffset + cue.endTime).toFixed(2)),
        text: cue.text,
      }));
      handleGenerateCaptions(shiftedCues, nextConfig, false, true, true, true);
      setMediaLoadTick((t) => t + 1);
      setAutoCaptionStatus({
        kind: 'success',
        message: `Added ${shiftedCues.length} captions (${engineLabel})`,
        progressPercent: 100,
        detectedLanguage: whisperResult.detectedLanguage,
        script: whisperResult.script,
        direction: whisperResult.direction,
      });
    },
    [defaultCaptionConfig, handleGenerateCaptions]
  );

  const handleAutoDetectAudioCaptions = useCallback(
    async (targetLanguage: string, maxWordsPerCue: number) => {
      if (isAutoCaptionLoading) return;
      setIsAutoCaptionLoading(true);
      setAutoCaptionStatus({
        kind: 'info',
        message: 'Starting voice extraction...',
        progressPercent: 4,
      });

      const preClipsSnapshot = clipsRef.current;
      let hasRecordedPreSnapshot = false;

      const stitchSegmentCues = (buckets: CaptionCue[][]): CaptionCue[] => {
        return closeCaptionGaps(buckets.flat());
      };

      try {
        const hiddenTracks = getHiddenTracksMap();
        const extracted = await extractTimelineAudioForCaptioning(
          clips,
          allAssets,
          decodedAudioRef.current,
          86400,
          hiddenTracks,
          (extractProgress) => {
            setAutoCaptionStatus({
              kind: 'info',
              message: extractProgress.message,
              progressPercent: extractProgress.progressPercent,
            });
          }
        );

        if (extracted.silent) {
          setAutoCaptionStatus({
            kind: 'info',
            message: extracted.silentReason || 'Silent track / zero voice — no captions added.',
            progressPercent: 100,
          });
          return;
        }

        // If browser is offline, run on-device Whisper Base directly
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setAutoCaptionStatus({
            kind: 'info',
            message: 'Offline mode: Starting Whisper Base speech model...',
            progressPercent: 25,
          });
          await runWhisperCaptionFallback(extracted, targetLanguage, maxWordsPerCue, 'Offline Whisper Base');
          return;
        }

        const formatSegClock = (sec: number): string => {
          const safe = Math.max(0, Math.floor(sec));
          const hrs = Math.floor(safe / 3600);
          const mins = Math.floor((safe % 3600) / 60);
          const secs = safe % 60;
          if (hrs > 0) {
            return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
          }
          return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        };

        const segments = await prepareCloudCaptionAudioSegments(
          extracted,
          undefined,
          (sliceProgress) => {
            setAutoCaptionStatus({
              kind: 'info',
              message: sliceProgress.message,
              progressPercent: sliceProgress.progressPercent,
            });
          }
        );
        if (segments.length === 0) {
          setAutoCaptionStatus({
            kind: 'info',
            message: 'Silent track / zero voice detected — no captions added.',
            progressPercent: 100,
          });
          return;
        }
        const totalChunks = segments.length;
        const segmentCues: CaptionCue[][] = Array.from({ length: totalChunks }, () => []);
        let detectedLanguage = '';
        let detectedScript = '';
        let resolvedDirection: 'ltr' | 'rtl' = 'ltr';
        let completedChunks = 0;
        let failedSegmentsCount = 0;
        let fatalErrorMessage: string | null = null;
        let lastPreviewText = '';

        setAutoCaptionStatus({
          kind: 'info',
          message:
            totalChunks > 1
              ? `Transcribing ${totalChunks} voice chunks (0/${totalChunks} · 28%)...`
              : 'Generating voice captions via Fast AI (28%)...',
          progressPercent: 28,
          completedChunks: 0,
          totalChunks,
        });

        let singleChunkPulseTimer: number | null = null;
        if (totalChunks === 1) {
          const startedAt = Date.now();
          let pulsePct = 30;
          singleChunkPulseTimer = window.setInterval(() => {
            if (completedChunks > 0 || fatalErrorMessage) return;
            pulsePct = Math.min(88, pulsePct + (pulsePct < 60 ? 6 : 3));
            const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
            setAutoCaptionStatus({
              kind: 'info',
              message: `Generating captions via Fast AI (${pulsePct}% · ${elapsedSec}s)...`,
              progressPercent: pulsePct,
              completedChunks: 0,
              totalChunks: 1,
            });
          }, 550);
        }

        let nextCursor = 0;
        const CONCURRENCY = Math.min(2, totalChunks);

        const processSegment = async (segIdx: number) => {
          const seg = segments[segIdx];
          let segHandled = false;
          let lastSegError = 'Voice caption request failed';

          for (let attempt = 0; attempt < 2; attempt++) {
            if (fatalErrorMessage) return;
            const controller = new AbortController();
            const reqTimeout = window.setTimeout(() => controller.abort(), 50000);
            try {
              const res = await fetch('/api/captions/auto-detect', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                  audioBase64: seg.audioBase64,
                  mimeType: seg.mimeType,
                  duration: seg.duration,
                  targetLanguage,
                  maxWordsPerCue,
                }),
              });

              const parsedRes = await safeReadResponseJson<{
                error?: string;
                detectedLanguage?: string;
                languageCode?: string;
                script?: string;
                direction?: 'ltr' | 'rtl';
                cues?: CaptionCue[];
              }>(res, 'Speech captioning');
              const data = parsedRes.data ?? {};

              if (parsedRes.ok) {
                const segCues = Array.isArray(data.cues) ? data.cues : [];
                if (segCues.length > 0) {
                  if (
                    data.detectedLanguage &&
                    data.detectedLanguage !== 'No Speech Detected' &&
                    (!detectedLanguage || detectedLanguage === 'Detected Speech')
                  ) {
                    detectedLanguage = data.detectedLanguage;
                  }
                  if (!detectedScript && data.script && data.script !== 'None') {
                    detectedScript = data.script;
                  }
                  if (data.direction === 'rtl') {
                    resolvedDirection = 'rtl';
                  }
                  const mapped: CaptionCue[] = [];
                  for (const cue of segCues) {
                    const localStart = clamp(Number(cue.startTime) || 0, 0, Math.max(0, seg.duration - 0.2));
                    const localEnd = clamp(
                      Math.max(localStart + 0.3, Number(cue.endTime) || localStart + 1.1),
                      localStart + 0.2,
                      seg.duration
                    );
                    const start = Number((extracted.startOffset + seg.offsetSec + localStart).toFixed(2));
                    const end = Number((extracted.startOffset + seg.offsetSec + localEnd).toFixed(2));
                    if (cue.text.trim()) {
                      mapped.push({ startTime: start, endTime: end, text: cue.text.trim() });
                    }
                  }
                  segmentCues[segIdx] = mapped;
                  if (mapped.length > 0) {
                    lastPreviewText = mapped[mapped.length - 1].text;
                  }
                }
                segHandled = true;
                break;
              }

              lastSegError = parsedRes.error || `HTTP ${res.status}`;
              // Non-retryable API key / auth failure: stop immediately and report clearly
              if (
                res.status === 400 ||
                res.status === 401 ||
                res.status === 403 ||
                lastSegError.includes('GEMINI_API_KEY')
              ) {
                fatalErrorMessage = lastSegError;
                break;
              }

              if (attempt === 0) {
                const retryDelayMs = res.status === 429 ? 3200 : 1100;
                await new Promise((r) => window.setTimeout(r, retryDelayMs));
              }
            } catch (segNetErr) {
              lastSegError =
                segNetErr instanceof DOMException && segNetErr.name === 'AbortError'
                  ? 'Speech transcription request timed out'
                  : formatFriendlyNetworkError(segNetErr, 'Speech transcription service unavailable');
              if (attempt === 0) {
                await new Promise((r) => window.setTimeout(r, 1100));
              }
            } finally {
              window.clearTimeout(reqTimeout);
            }
          }

          if (!segHandled) {
            failedSegmentsCount++;
            if (totalChunks === 1 && !fatalErrorMessage) {
              fatalErrorMessage = lastSegError;
            }
          }

          completedChunks++;
          if (!fatalErrorMessage) {
            const pct = clamp(28 + Math.round((completedChunks / totalChunks) * 70), 30, 98);
            const stitchedSoFar = stitchSegmentCues(segmentCues);
            if (stitchedSoFar.length > 0 && totalChunks > 1) {
              if (!hasRecordedPreSnapshot) {
                setPast((p) => [...p.slice(-29), { clips: preClipsSnapshot }]);
                setFuture([]);
                hasRecordedPreSnapshot = true;
              }
              const liveTextSample = stitchedSoFar.map((c) => c.text).join(' ');
              ensureScriptFontLoaded(liveTextSample);
              const liveConfig: TextConfig = {
                ...defaultCaptionConfig,
                isCaption: true,
                textDirection: resolvedDirection,
                detectedLanguage: detectedLanguage || 'Detected Speech',
              };
              handleGenerateCaptions(stitchedSoFar, liveConfig, false, true, false);
            }

            setAutoCaptionStatus({
              kind: 'info',
              message:
                totalChunks > 1
                  ? `Generated ${stitchedSoFar.length} captions · Chunk ${completedChunks}/${totalChunks} (${pct}%)${lastPreviewText ? ` — "${lastPreviewText}"` : ''}`
                  : `Finalizing captions (${pct}%)...`,
              progressPercent: pct,
              completedChunks,
              totalChunks,
            });
          }
        };

        try {
          await Promise.all(
            Array.from({ length: CONCURRENCY }, async () => {
              while (!fatalErrorMessage) {
                const idx = nextCursor++;
                if (idx >= totalChunks) break;
                await processSegment(idx);
              }
            })
          );
        } finally {
          if (singleChunkPulseTimer !== null) {
            window.clearInterval(singleChunkPulseTimer);
          }
        }

        if (fatalErrorMessage) {
          throw new Error(fatalErrorMessage);
        }

        const allStitchedCues = stitchSegmentCues(segmentCues);
        if (allStitchedCues.length === 0) {
          if (failedSegmentsCount > 0) {
            throw new Error(
              'Caption model could not transcribe audio segments. Please retry or check your network / API key configuration.'
            );
          }
          setAutoCaptionStatus({
            kind: 'info',
            message: 'No clear spoken voice was detected in the active timeline audio.',
            progressPercent: 100,
          });
          return;
        }

        const finalLang = detectedLanguage || 'Detected Speech';
        const finalScript = detectedScript || 'Unicode';
        ensureScriptFontLoaded(allStitchedCues.map((c) => c.text).join(' '));

        const nextConfig: TextConfig = {
          ...defaultCaptionConfig,
          isCaption: true,
          textDirection: resolvedDirection,
          detectedLanguage: finalLang,
        };
        setDefaultCaptionConfig(nextConfig);

        // If we already recorded preClipsSnapshot during progressive streaming, apply final state without adding duplicate undo entry
        handleGenerateCaptions(allStitchedCues, nextConfig, false, true, !hasRecordedPreSnapshot);
        setMediaLoadTick((t) => t + 1);
        setAutoCaptionStatus({
          kind: 'success',
          message:
            failedSegmentsCount > 0
              ? `Transcribed ${allStitchedCues.length} captions (${failedSegmentsCount} chunk${failedSegmentsCount === 1 ? '' : 's'} skipped)`
              : `Transcribed ${allStitchedCues.length} voice-synced captions (${formatSegClock(extracted.duration)})`,
          progressPercent: 100,
          completedChunks: totalChunks,
          totalChunks,
          detectedLanguage: finalLang,
          script: finalScript,
          direction: resolvedDirection,
        });
      } catch (err) {
        setAutoCaptionStatus({
          kind: 'error',
          message: formatFriendlyNetworkError(err, 'Unable to detect spoken captions from audio.'),
        });
      } finally {
        setIsAutoCaptionLoading(false);
      }
    },
    [
      isAutoCaptionLoading,
      clips,
      allAssets,
      defaultCaptionConfig,
      handleGenerateCaptions,
      runWhisperCaptionFallback,
      getHiddenTracksMap,
    ]
  );

  const handleOfflineWhisperCaptions = useCallback(
    async (targetLanguage: string, maxWordsPerCue: number) => {
      if (isAutoCaptionLoading) return;
      setIsAutoCaptionLoading(true);
      setAutoCaptionStatus({
        kind: 'info',
        message: 'Preparing audio for Offline Whisper Base speech model...',
        progressPercent: 5,
      });
      try {
        const hiddenTracks = getHiddenTracksMap();
        const extracted = await extractTimelineAudioForCaptioning(
          clips,
          allAssets,
          decodedAudioRef.current,
          86400,
          hiddenTracks,
          (extractProgress) => {
            setAutoCaptionStatus({
              kind: 'info',
              message: extractProgress.message,
              progressPercent: extractProgress.progressPercent,
            });
          }
        );
        if (extracted.silent) {
          setAutoCaptionStatus({
            kind: 'info',
            message: extracted.silentReason || 'Silent track / zero voice — no captions added.',
            progressPercent: 100,
          });
          return;
        }
        await runWhisperCaptionFallback(
          extracted,
          targetLanguage,
          maxWordsPerCue,
          'Offline Whisper Base'
        );
      } catch (err) {
        setAutoCaptionStatus({
          kind: 'error',
          message: formatFriendlyNetworkError(
            err,
            'Offline Whisper Base could not transcribe voice (connect once to cache ~75MB model, or paste script & use "Sync Script to Voice").'
          ),
        });
      } finally {
        setIsAutoCaptionLoading(false);
      }
    },
    [
      isAutoCaptionLoading,
      clips,
      allAssets,
      runWhisperCaptionFallback,
      getHiddenTracksMap,
    ]
  );

  const handleOfflineSyncAudioCaptions = useCallback(
    async (scriptText?: string, maxWordsPerCue = 6) => {
      if (isAutoCaptionLoading) return;
      setIsAutoCaptionLoading(true);
      setAutoCaptionStatus({
        kind: 'info',
        message: 'Analyzing speech waveform & aligning pasted captions...',
      });
      try {
        const trimmed = scriptText?.trim() ?? '';
        const detected = trimmed
          ? detectTextLanguage(trimmed)
          : {
              languageName: 'Offline Audio Sync',
              languageCode: 'auto',
              script: 'Unicode',
              direction: 'ltr' as const,
              isRtl: false,
              recommendedFont: 'Plus Jakarta Sans',
            };
        if (trimmed) {
          ensureScriptFontLoaded(trimmed);
        }

        // If user pasted SRT/VTT/ASS/LRC timed subtitles, preserve exact cues immediately
        const parsedTimed = trimmed ? parseSrtOrVtt(trimmed) : [];
        if (parsedTimed.length >= 2) {
          const nextConfig: TextConfig = {
            ...defaultCaptionConfig,
            isCaption: true,
            textDirection: detected.direction,
            detectedLanguage: detected.languageName,
          };
          setDefaultCaptionConfig(nextConfig);
          handleGenerateCaptions(parsedTimed, nextConfig, false, true, true, true);
          setMediaLoadTick((t) => t + 1);
          setAutoCaptionStatus({
            kind: 'success',
            message: `Loaded ${parsedTimed.length} timed subtitle cues`,
            detectedLanguage: detected.languageName,
            script: detected.script,
            direction: detected.direction,
          });
          return;
        }

        const { segments, energyCurve } = await detectOfflineSpeechSegments(
          clips,
          allAssets,
          decodedAudioRef.current,
          getHiddenTracksMap()
        );
        if (segments.length === 0) {
          setAutoCaptionStatus({
            kind: 'info',
            message: 'Silent track / zero voice detected — no captions added.',
            progressPercent: 100,
          });
          return;
        }

        const scriptLines = trimmed
          ? splitScriptIntoNaturalPhrases(trimmed, maxWordsPerCue)
          : [];

        let syncedCues: CaptionCue[] = [];
        if (scriptLines.length > 0) {
          syncedCues = alignScriptLinesToAudioEnvelope(scriptLines, segments, energyCurve);
        } else {
          syncedCues = segments.map((seg, idx) => ({
            startTime: seg.startTime,
            endTime: seg.endTime,
            text: `Caption ${idx + 1}`,
          }));
        }

        const nextConfig: TextConfig = {
          ...defaultCaptionConfig,
          isCaption: true,
          textDirection: detected.direction,
          detectedLanguage: detected.languageName,
        };
        setDefaultCaptionConfig(nextConfig);
        handleGenerateCaptions(syncedCues, nextConfig, false, true, true, true);
        setMediaLoadTick((t) => t + 1);
        setAutoCaptionStatus({
          kind: 'success',
          message: scriptLines.length > 0
            ? `Synced ${syncedCues.length} caption cues (${maxWordsPerCue} words/line max) accurately with audio`
            : `Synced ${syncedCues.length} timed caption slots to audio offline (tap to edit text)`,
          detectedLanguage: detected.languageName,
          script: detected.script,
          direction: detected.direction,
        });
      } catch (err) {
        setAutoCaptionStatus({
          kind: 'error',
          message:
            err instanceof Error ? err.message : 'Could not sync audio timing offline.',
        });
      } finally {
        setIsAutoCaptionLoading(false);
      }
    },
    [isAutoCaptionLoading, clips, allAssets, defaultCaptionConfig, handleGenerateCaptions, getHiddenTracksMap]
  );

  const handleConvertTextScriptToCaptions = useCallback(
    async (scriptText: string, cueSeconds = 2.2, maxWordsPerCue = 6): Promise<boolean> => {
      const trimmed = scriptText.trim();
      if (!trimmed) return false;
      const detected = detectTextLanguage(trimmed);
      ensureScriptFontLoaded(trimmed);
      const nextConfig: TextConfig = {
        ...defaultCaptionConfig,
        isCaption: true,
        textDirection: detected.direction,
        detectedLanguage: detected.languageName,
      };
      setDefaultCaptionConfig(nextConfig);

      try {
        const { segments, energyCurve } = await detectOfflineSpeechSegments(
          clips,
          allAssets,
          decodedAudioRef.current,
          getHiddenTracksMap()
        );
        if (segments.length > 0) {
          const scriptLines = splitScriptIntoNaturalPhrases(trimmed, maxWordsPerCue);
          if (scriptLines.length > 0) {
            const syncedCues = alignScriptLinesToAudioEnvelope(scriptLines, segments, energyCurve);
            handleGenerateCaptions(syncedCues, nextConfig, false, true, true, true);
            setMediaLoadTick((t) => t + 1);
            setAutoCaptionStatus({
              kind: 'success',
              message: `Synced ${syncedCues.length} ${detected.languageName} caption cues with audio`,
              detectedLanguage: detected.languageName,
              script: detected.script,
              direction: detected.direction,
            });
            return true;
          }
        }
      } catch {
        // No timeline audio or unable to decode -> fall back to timed cues at playhead
      }

      const fallbackCues = splitScriptIntoCaptionCues(trimmed, 0, cueSeconds, maxWordsPerCue);
      if (fallbackCues.length === 0) return false;
      handleGenerateCaptions(fallbackCues, nextConfig, true);
      setMediaLoadTick((t) => t + 1);
      setAutoCaptionStatus({
        kind: 'success',
        message: `Added ${fallbackCues.length} ${detected.languageName} caption cues at playhead`,
        detectedLanguage: detected.languageName,
        script: detected.script,
        direction: detected.direction,
      });
      return true;
    },
    [clips, allAssets, defaultCaptionConfig, handleGenerateCaptions, getHiddenTracksMap]
  );

  const handleTranslateCaptions = useCallback(
    async (
      targetLanguage: string,
      scriptText?: string,
      cueSeconds = 2.2,
      maxWordsPerCue = 7
    ): Promise<boolean> => {
      if (isAutoCaptionLoading) return false;

      const trimmedScript = scriptText?.trim() ?? '';
      const existingCaptionClips = clips
        .filter(
          (c) =>
            !isAudioTrack(c.track) &&
            !getTrackControl(trackSettingsRef.current, c.track).locked &&
            c.textConfig?.isCaption &&
            c.textConfig.text.trim()
        )
        .sort((a, b) => a.startTime - b.startTime);
      const fallbackTextClips =
        existingCaptionClips.length > 0
          ? existingCaptionClips
          : clips
              .filter(
                (c) =>
                  !isAudioTrack(c.track) &&
                  !getTrackControl(trackSettingsRef.current, c.track).locked &&
                  Boolean(c.textConfig?.text.trim())
              )
              .sort((a, b) => a.startTime - b.startTime);

      if (!trimmedScript && fallbackTextClips.length === 0) {
        setAutoCaptionStatus({
          kind: 'error',
          message: 'Add captions or paste script text first to detect/translate.',
        });
        return false;
      }

      const alignTranslatedLinesIfAudioExists = async (
        cues: CaptionCue[]
      ): Promise<{ cues: CaptionCue[]; syncedToAudio: boolean }> => {
        try {
          const { segments, energyCurve } = await detectOfflineSpeechSegments(
            clips,
            allAssets,
            decodedAudioRef.current,
            getHiddenTracksMap()
          );
          if (segments.length > 0) {
            const lines = cues.map((c) => c.text.trim()).filter(Boolean);
            if (lines.length > 0) {
              return {
                cues: alignScriptLinesToAudioEnvelope(lines, segments, energyCurve),
                syncedToAudio: true,
              };
            }
          }
        } catch {
          // No audio track present; preserve parsed cue timing
        }
        return { cues, syncedToAudio: false };
      };

      const applyLocalScriptFallback = async (): Promise<boolean> => {
        if (trimmedScript) {
          const detected = detectTextLanguage(trimmedScript);
          ensureScriptFontLoaded(trimmedScript);
          const timedCues = splitScriptIntoCaptionCues(trimmedScript, 0, cueSeconds, maxWordsPerCue);
          if (timedCues.length === 0) return false;
          const aligned = await alignTranslatedLinesIfAudioExists(timedCues);
          const nextConfig: TextConfig = {
            ...defaultCaptionConfig,
            isCaption: true,
            textDirection: detected.direction,
            detectedLanguage: detected.languageName,
          };
          setDefaultCaptionConfig(nextConfig);
          handleGenerateCaptions(
            aligned.cues,
            nextConfig,
            !aligned.syncedToAudio,
            aligned.syncedToAudio,
            true,
            aligned.syncedToAudio
          );
          setMediaLoadTick((t) => t + 1);
          setAutoCaptionStatus({
            kind: 'success',
            message: aligned.syncedToAudio
              ? `Synced ${aligned.cues.length} cues with spoken audio`
              : targetLanguage === 'auto'
              ? `Generated ${aligned.cues.length} timed cues (Local Script Parser)`
              : `Generated ${aligned.cues.length} local timed cues (cloud AI needed for translation)`,
            detectedLanguage: detected.languageName,
            script: detected.script,
            direction: detected.direction,
          });
          return true;
        }
        if (targetLanguage === 'auto' && fallbackTextClips.length > 0) {
          const sample = fallbackTextClips.map((c) => c.textConfig!.text).join(' ');
          const detected = detectTextLanguage(sample);
          ensureScriptFontLoaded(sample);
          const nextConfig: TextConfig = {
            ...defaultCaptionConfig,
            isCaption: true,
            textDirection: detected.direction,
            detectedLanguage: detected.languageName,
          };
          setDefaultCaptionConfig(nextConfig);
          commitClips((prev) =>
            prev.map((c) =>
              fallbackTextClips.some((f) => f.id === c.id) && c.textConfig
                ? {
                    ...c,
                    textConfig: {
                      ...c.textConfig,
                      isCaption: true,
                      textDirection: detected.direction,
                      detectedLanguage: detected.languageName,
                    },
                  }
                : c
            )
          );
          setMediaLoadTick((t) => t + 1);
          setAutoCaptionStatus({
            kind: 'success',
            message: `Auto-detected ${detected.languageName} on ${fallbackTextClips.length} existing cues`,
            detectedLanguage: detected.languageName,
            script: detected.script,
            direction: detected.direction,
          });
          return true;
        }
        return false;
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (await applyLocalScriptFallback()) return true;
        setAutoCaptionStatus({
          kind: 'error',
          message:
            'Offline mode: AI translation needs internet. Use "Generate Captions at Playhead" or "Sync Audio Timing (Offline)" instead.',
        });
        return false;
      }

      setIsAutoCaptionLoading(true);
      setAutoCaptionStatus({
        kind: 'info',
        message: 'Auto-detecting language & formatting captions...',
      });
      try {
        const res = await fetch('/api/captions/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            trimmedScript
              ? {
                  text: trimmedScript,
                  targetLanguage,
                  secondsPerCue: cueSeconds,
                  maxWordsPerCue,
                }
              : {
                  cues: fallbackTextClips.map((c) => ({
                    startTime: c.startTime,
                    endTime: Number((c.startTime + c.duration).toFixed(2)),
                    text: c.textConfig!.text,
                  })),
                  targetLanguage,
                }
          ),
        });
        const parsedRes = await safeReadResponseJson<{
          error?: string;
          detectedLanguage?: string;
          outputLanguage?: string;
          script?: string;
          direction?: 'ltr' | 'rtl';
          cues?: CaptionCue[];
        }>(res, 'Caption translation');
        if (!parsedRes.ok || !parsedRes.data) {
          if (await applyLocalScriptFallback()) return true;
          throw new Error(parsedRes.error || 'Caption translation failed.');
        }
        const data = parsedRes.data;

        const cues = Array.isArray(data.cues) ? data.cues : [];
        if (cues.length === 0) {
          throw new Error('No caption text returned.');
        }

        const direction = data.direction === 'rtl' ? 'rtl' : 'ltr';
        const outLang = data.outputLanguage || data.detectedLanguage || 'Detected';
        const script = data.script || 'Unicode';
        ensureScriptFontLoaded(cues.map((c) => c.text).join(' '));

        const nextConfig: TextConfig = {
          ...defaultCaptionConfig,
          isCaption: true,
          textDirection: direction,
          detectedLanguage: outLang,
        };
        setDefaultCaptionConfig(nextConfig);

        let syncedMessageSuffix = '';
        if (trimmedScript) {
          const aligned = await alignTranslatedLinesIfAudioExists(cues);
          syncedMessageSuffix = aligned.syncedToAudio ? ' (synced to audio)' : '';
          handleGenerateCaptions(
            aligned.cues,
            nextConfig,
            !aligned.syncedToAudio,
            aligned.syncedToAudio,
            true,
            aligned.syncedToAudio
          );
        } else {
          const clipByIdx = new Map(fallbackTextClips.map((c, idx) => [c.id, idx]));
          commitClips((prev) =>
            prev.map((c) => {
              const idx = clipByIdx.get(c.id);
              if (idx === undefined || !c.textConfig) return c;
              const translatedCue = cues[idx];
              if (!translatedCue) return c;
              return {
                ...c,
                name: translatedCue.text.split('\n')[0] || c.name,
                textConfig: {
                  ...c.textConfig,
                  text: translatedCue.text,
                  isCaption: true,
                  textDirection: direction,
                  detectedLanguage: outLang,
                },
              };
            })
          );
        }

        setMediaLoadTick((t) => t + 1);
        setAutoCaptionStatus({
          kind: 'success',
          message: trimmedScript
            ? `Generated ${cues.length} cues${syncedMessageSuffix}`
            : `Updated ${fallbackTextClips.length} cues`,
          detectedLanguage: `${data.detectedLanguage || outLang}${
            data.outputLanguage && data.outputLanguage !== data.detectedLanguage
              ? ` → ${data.outputLanguage}`
              : ''
          }`,
          script,
          direction,
        });
        return true;
      } catch (err) {
        if (await applyLocalScriptFallback()) return true;
        setAutoCaptionStatus({
          kind: 'error',
          message:
            err instanceof Error ? err.message : 'Unable to translate captions.',
        });
        return false;
      } finally {
        setIsAutoCaptionLoading(false);
      }
    },
    [
      isAutoCaptionLoading,
      clips,
      allAssets,
      getHiddenTracksMap,
      defaultCaptionConfig,
      handleGenerateCaptions,
      commitClips,
    ]
  );

  const handleUpdateClip = useCallback(
    (id: string, patch: Partial<TimelineClip>, recordHistory = true) => {
      const currentTarget = clipsRef.current.find((c) => c.id === id);
      const isCaptionClip =
        Boolean(currentTarget) &&
        !isAudioTrack(currentTarget!.track) &&
        Boolean(currentTarget!.textConfig?.isCaption) &&
        patch.textConfig?.isCaption !== false &&
        !getTrackControl(trackSettingsRef.current, currentTarget!.track).locked;

      const sharedClipPatch: Partial<TimelineClip> = {};
      const sharedTextDiff: Partial<TextConfig> = {};

      if (isCaptionClip && currentTarget && autoSyncCaptionsRef.current) {
        const instanceOnlyKeys = new Set<string>([
          'id',
          'assetId',
          'mediaUrl',
          'name',
          'track',
          'startTime',
          'duration',
          'sourceOffset',
          'trimStart',
          'trimEnd',
          'keyframes',
          'textConfig',
        ]);
        for (const [k, v] of Object.entries(patch)) {
          if (!instanceOnlyKeys.has(k) && v !== undefined) {
            (sharedClipPatch as Record<string, unknown>)[k] = v;
          }
        }

        if (patch.textConfig && currentTarget.textConfig) {
          for (const [k, v] of Object.entries(patch.textConfig)) {
            if (k === 'text' || k === 'detectedLanguage' || v === undefined) continue;
            if (k === 'textDirection') {
              if (v !== currentTarget.textConfig.textDirection) {
                sharedTextDiff.textDirection = v as TextConfig['textDirection'];
              }
              continue;
            }
            const prevVal = (currentTarget.textConfig as unknown as Record<string, unknown>)[k];
            const isPositionKey =
              k === 'captionPosition' || k === 'captionX' || k === 'captionY';
            if (v !== prevVal || (isPositionKey && (patch.x !== undefined || patch.y !== undefined))) {
              (sharedTextDiff as Record<string, unknown>)[k] = v;
            }
          }
        }

        if (patch.x !== undefined || patch.y !== undefined) {
          const nextX = patch.x ?? currentTarget.x;
          const nextY = patch.y ?? currentTarget.y;
          if (patch.textConfig?.captionPosition === undefined) {
            sharedTextDiff.captionPosition = 'custom';
          }
          sharedTextDiff.captionX = nextX;
          sharedTextDiff.captionY = nextY;
        }

        if (patch.scale !== undefined && patch.textConfig?.captionScale === undefined) {
          sharedTextDiff.captionScale = clamp(patch.scale, 15, 500);
        }
      }

      const hasSharedClipUpdates = Object.keys(sharedClipPatch).length > 0;
      const hasSharedTextUpdates = Object.keys(sharedTextDiff).length > 0;
      const shouldSyncAllCaptions =
        isCaptionClip && autoSyncCaptionsRef.current && (hasSharedClipUpdates || hasSharedTextUpdates);

      const targetNormalizedPatch: Partial<TimelineClip> =
        isCaptionClip && currentTarget?.textConfig && hasSharedTextUpdates
          ? {
              ...patch,
              textConfig: {
                ...(patch.textConfig ?? currentTarget.textConfig),
                ...sharedTextDiff,
                text: patch.textConfig?.text ?? currentTarget.textConfig.text,
                detectedLanguage:
                  patch.textConfig?.detectedLanguage ?? currentTarget.textConfig.detectedLanguage,
                isCaption: true,
              },
            }
          : patch;

      commitClips(
        (prev) =>
          prev.map((c) => {
            if (getTrackControl(trackSettingsRef.current, c.track).locked) return c;
            if (c.id === id) {
              const merged = { ...c, ...targetNormalizedPatch };
              if (
                patch.duration !== undefined &&
                patch.keyframes === undefined &&
                merged.kenBurns === 'pan-zoom'
              ) {
                return { ...merged, ...buildPanZoomClipPatch(merged) };
              }
              return merged;
            }
            if (
              shouldSyncAllCaptions &&
              !isAudioTrack(c.track) &&
              Boolean(c.textConfig?.isCaption)
            ) {
              return {
                ...c,
                ...sharedClipPatch,
                ...(c.textConfig && hasSharedTextUpdates
                  ? {
                      textConfig: {
                        ...c.textConfig,
                        ...sharedTextDiff,
                        text: c.textConfig.text,
                        detectedLanguage: c.textConfig.detectedLanguage,
                        isCaption: true,
                      },
                    }
                  : {}),
              };
            }
            return c;
          }),
        recordHistory
      );

      if (shouldSyncAllCaptions && hasSharedTextUpdates) {
        setDefaultCaptionConfig((prev) => ({
          ...prev,
          ...sharedTextDiff,
          isCaption: true,
        }));
      }
    },
    [commitClips]
  );

  const handleNudgeSelectedObjects = useCallback(
    (dx: number, dy: number, recordHistory = true): boolean => {
      const selectedIdSet = new Set(selectedClipIdsRef.current);
      if (selectedIdSet.size === 0) return false;

      const tNow = currentTimeRef.current;
      const trackCfg = effectiveTrackMasksRef.current.effectiveTrackSettings;
      const movableIds = new Set<string>();
      let primaryMovedCaption: TimelineClip | null = null;
      const seqEnd = clipsRef.current.reduce(
        (maxT, item) => Math.max(maxT, item.startTime + item.duration),
        0
      );

      for (const c of clipsRef.current) {
        if (!selectedIdSet.has(c.id)) continue;
        if (isAudioTrack(c.track)) continue;
        const isRenderable =
          isVisualPayloadClip(c) || Boolean(c.textConfig) || Boolean(c.stickerConfig);
        if (!isRenderable) continue;
        const ctrl = getTrackControl(trackCfg, c.track);
        if (ctrl.locked || ctrl.hidden) continue;
        const clipEnd = c.startTime + c.duration;
        const atProjectEnd = Math.abs(tNow - seqEnd) < 0.001 && Math.abs(clipEnd - seqEnd) < 0.01;
        if (tNow < c.startTime - 0.001 || (!atProjectEnd && tNow >= clipEnd)) {
          continue;
        }
        movableIds.add(c.id);
        if (c.textConfig?.isCaption && !primaryMovedCaption) {
          primaryMovedCaption = c;
        }
      }

      if (movableIds.size === 0) return false;

      const syncAllCaptions = Boolean(primaryMovedCaption && autoSyncCaptionsRef.current);
      const shiftCoord = (val: number, delta: number) =>
        clamp(Number((val + delta).toFixed(1)), -100, 100);
      const syncedCaptionX = primaryMovedCaption
        ? shiftCoord(primaryMovedCaption.x, dx)
        : 0;
      const syncedCaptionY = primaryMovedCaption
        ? shiftCoord(primaryMovedCaption.y, dy)
        : 0;

      commitClips(
        (prev) =>
          prev.map((c) => {
            const ctrl = getTrackControl(trackSettingsRef.current, c.track);
            if (ctrl.locked) return c;

            const isDirectTarget = movableIds.has(c.id);
            const isSyncedCaptionTarget =
              syncAllCaptions && !isAudioTrack(c.track) && Boolean(c.textConfig?.isCaption);

            if (!isDirectTarget && !isSyncedCaptionTarget) return c;

            const nextX = shiftCoord(c.x, dx);
            const nextY = shiftCoord(c.y, dy);

            const shiftedKeyframes =
              c.keyframes && c.keyframes.length > 0
                ? c.keyframes.map((kf) => ({
                    ...kf,
                    x: shiftCoord(kf.x, dx),
                    y: shiftCoord(kf.y, dy),
                  }))
                : c.keyframes;

            const shiftedPanZoom =
              c.kenBurns === 'pan-zoom'
                ? {
                    panZoomStartX: shiftCoord(c.panZoomStartX ?? c.x, dx),
                    panZoomStartY: shiftCoord(c.panZoomStartY ?? c.y, dy),
                    panZoomEndX: shiftCoord(c.panZoomEndX ?? c.x, dx),
                    panZoomEndY: shiftCoord(c.panZoomEndY ?? c.y, dy),
                  }
                : {};

            return {
              ...c,
              x: nextX,
              y: nextY,
              keyframes: shiftedKeyframes,
              ...shiftedPanZoom,
              ...(c.textConfig?.isCaption
                ? {
                    textConfig: {
                      ...c.textConfig,
                      isCaption: true,
                      captionPosition: 'custom' as const,
                      captionX: nextX,
                      captionY: nextY,
                    },
                  }
                : {}),
            };
          }),
        recordHistory
      );

      if (syncAllCaptions) {
        setDefaultCaptionConfig((prev) => ({
          ...prev,
          captionPosition: 'custom',
          captionX: syncedCaptionX,
          captionY: syncedCaptionY,
          isCaption: true,
        }));
      }

      return true;
    },
    [commitClips]
  );

  const handleUpdateCaptionCueText = useCallback(
    (clipId: string, nextText: string) => {
      const target = clips.find((c) => c.id === clipId);
      if (!target || !target.textConfig) return;
      if (getTrackControl(trackSettingsRef.current, target.track).locked) return;
      const detected = detectTextLanguage(nextText);
      if (nextText.trim()) {
        ensureScriptFontLoaded(nextText);
      }
      const nextName = nextText.split('\n')[0]?.trim() || target.name;
      const keepExplicitDir =
        target.textConfig.textDirection === 'ltr' ||
        target.textConfig.textDirection === 'rtl';
      handleUpdateClip(
        clipId,
        {
          name: nextName,
          textConfig: {
            ...target.textConfig,
            text: nextText,
            isCaption: true,
            textDirection: keepExplicitDir
              ? target.textConfig.textDirection
              : detected.direction,
            detectedLanguage: nextText.trim()
              ? detected.languageName
              : target.textConfig.detectedLanguage,
          },
        },
        false
      );
    },
    [clips, handleUpdateClip]
  );

  const handleDeleteCaptionCue = useCallback(
    (clipId: string) => {
      const target = clips.find((c) => c.id === clipId);
      if (!target || getTrackControl(trackSettingsRef.current, target.track).locked) return;
      commitClips((prev) => prev.filter((c) => c.id !== clipId));
      setSelectedClipIds((prev) => prev.filter((id) => id !== clipId));
    },
    [clips, commitClips]
  );

  const handleBatchUpdateSelected = useCallback(
    (patch: Partial<TimelineClip>, recordHistory = true) => {
      if (selectedClipIds.length === 0) return;
      const idSet = new Set(selectedClipIds);
      const includesCaption =
        autoSyncCaptionsRef.current &&
        clipsRef.current.some(
          (c) => idSet.has(c.id) && !isAudioTrack(c.track) && Boolean(c.textConfig?.isCaption)
        );
      commitClips(
        (prev) =>
          prev.map((c) => {
            if (
              (idSet.has(c.id) ||
                (includesCaption && !isAudioTrack(c.track) && Boolean(c.textConfig?.isCaption))) &&
              !getTrackControl(trackSettingsRef.current, c.track).locked
            ) {
              const merged = { ...c, ...patch };
              if (
                patch.duration !== undefined &&
                patch.keyframes === undefined &&
                merged.kenBurns === 'pan-zoom'
              ) {
                return { ...merged, ...buildPanZoomClipPatch(merged) };
              }
              return merged;
            }
            return c;
          }),
        recordHistory
      );
    },
    [selectedClipIds, commitClips]
  );

  const handleSetBatchDuration = useCallback(
    (durationSeconds: number, rippleSequence = true) => {
      if (selectedClipIds.length === 0) return;
      const targetDur = Number(clamp(durationSeconds, 0.1, 86400).toFixed(2));
      const idSet = new Set(selectedClipIds);
      const assetMap = new Map(allAssets.map((a) => [a.id, a]));

      commitClips((prev) => {
        // 1. Update duration for all selected unlocked clips
        const updatedMap = new Map<string, TimelineClip>();
        const affectedTracks = new Set<TrackId>();

        for (const c of prev) {
          if (idSet.has(c.id) && !getTrackControl(trackSettingsRef.current, c.track).locked) {
            affectedTracks.add(c.track);
            const asset = assetMap.get(c.assetId);
            const isTimedMedia =
              Boolean(c.isCompound) || (asset && (asset.type === 'video' || asset.type === 'audio'));
            const boundedDur = c.isCompound
              ? computeCompoundContentDuration(c.compoundChildren)
              : asset?.duration ?? 0;
            const maxMediaDur = isTimedMedia
              ? Math.max(0.1, (boundedDur - c.sourceOffset) / Math.max(0.25, c.speed || 1))
              : targetDur;
            const nextDuration = Number(
              clamp(Math.min(targetDur, maxMediaDur), 0.1, 86400).toFixed(2)
            );
            const merged: TimelineClip = { ...c, duration: nextDuration };
            const finalClip =
              merged.kenBurns === 'pan-zoom'
                ? { ...merged, ...buildPanZoomClipPatch(merged) }
                : merged;
            updatedMap.set(c.id, finalClip);
          } else {
            updatedMap.set(c.id, c);
          }
        }

        if (!rippleSequence) {
          return prev.map((c) => updatedMap.get(c.id) ?? c);
        }

        // 2. Ripple-pack clips per affected track so sequential pictures stay strictly gapless
        const startOverrideMap = new Map<string, number>();
        for (const trackId of affectedTracks) {
          const origTrackClips = prev
            .filter((c) => c.track === trackId)
            .sort((a, b) => a.startTime - b.startTime);

          let prevOrigEnd = 0;
          let prevNewEnd = 0;
          for (let i = 0; i < origTrackClips.length; i++) {
            const orig = origTrackClips[i];
            const nextClip = updatedMap.get(orig.id) ?? orig;
            let newStart: number;
            if (i === 0) {
              newStart = orig.startTime;
            } else {
              const origGap = Math.max(0, orig.startTime - prevOrigEnd);
              const bothSelected = idSet.has(orig.id) && idSet.has(origTrackClips[i - 1].id);
              newStart = Number(
                (bothSelected ? prevNewEnd : prevNewEnd + origGap).toFixed(2)
              );
            }
            startOverrideMap.set(orig.id, newStart);
            prevOrigEnd = orig.startTime + orig.duration;
            prevNewEnd = newStart + nextClip.duration;
          }
        }

        return prev.map((c) => {
          const base = updatedMap.get(c.id) ?? c;
          const nextStart = startOverrideMap.get(c.id);
          return nextStart !== undefined ? { ...base, startTime: nextStart } : base;
        });
      }, true);
    },
    [selectedClipIds, allAssets, commitClips]
  );

  const handleMoveClips = useCallback(
    (
      updates: Array<{ id: string; startTime: number; track?: TrackId }>,
      recordHistory = true
    ) => {
      const map = new Map(updates.map((u) => [u.id, u]));
      for (const u of updates) {
        if (u.track) ensureTrackRegistered(u.track);
      }
      commitClips(
        (prev) =>
          prev.map((c) => {
            const upd = map.get(c.id);
            if (!upd || getTrackControl(trackSettingsRef.current, c.track).locked) return c;
            const nextTrack = upd.track ?? c.track;
            if (
              nextTrack !== c.track &&
              (getTrackKind(nextTrack) !== getExpectedTrackKindForClip(c) ||
                getTrackControl(trackSettingsRef.current, nextTrack).locked)
            ) {
              return { ...c, startTime: upd.startTime };
            }
            return { ...c, startTime: upd.startTime, track: nextTrack };
          }),
        recordHistory
      );
    },
    [commitClips, ensureTrackRegistered]
  );

  const handleMoveClipsToNewTrack = useCallback(
    (
      updates: Array<{ id: string; startTime: number }>,
      kind: TrackKind,
      placement: 'top' | 'bottom' = 'top'
    ) => {
      let maxIdx = 1;
      const allIds = [
        ...clipsRef.current.map((c) => c.track),
        ...extraTrackIdsRef.current,
        ...Object.keys(trackSettingsRef.current),
        ...trackOrderRef.current,
      ];
      for (const id of allIds) {
        if (getTrackKind(id) === kind) {
          const idx = getTrackIndex(id);
          if (idx > maxIdx) maxIdx = idx;
        }
      }
      const newTrackId = makeTrackId(kind, maxIdx + 1);
      const ordered = getOrderedTracks(
        clipsRef.current,
        extraTrackIdsRef.current,
        trackSettingsRef.current,
        trackOrderRef.current
      ).map((t) => t.id);
      const renderable = ordered.filter((id) => !isAudioTrack(id));
      const audio = ordered.filter((id) => isAudioTrack(id));
      const nextOrder =
        kind === 'A'
          ? [...renderable, ...audio, newTrackId]
          : placement === 'top'
          ? [newTrackId, ...renderable, ...audio]
          : [...renderable, newTrackId, ...audio];

      ensureTrackRegistered(newTrackId);
      setTrackOrder(nextOrder);
      const map = new Map(updates.map((u) => [u.id, u]));
      commitClips(
        (prev) =>
          prev.map((c) => {
            const upd = map.get(c.id);
            if (!upd || getTrackControl(trackSettingsRef.current, c.track).locked) return c;
            if (isAudioTrack(newTrackId) !== isAudioTrack(c.track)) {
              return { ...c, startTime: upd.startTime };
            }
            return { ...c, startTime: upd.startTime, track: newTrackId };
          }),
        true
      );
    },
    [commitClips, ensureTrackRegistered]
  );

  const handleSelectAllTimeline = useCallback(() => {
    setSelectedClipIds(clips.map((c) => c.id));
  }, [clips]);

  const handleSplitAtPlayhead = useCallback(
    (splitAnyIfUnselected = false) => {
      const idSet = new Set(selectedClipIds);
      const selectedHasSplittable =
        idSet.size > 0 &&
        clips.some(
          (c) =>
            idSet.has(c.id) &&
            !getTrackControl(trackSettingsRef.current, c.track).locked &&
            currentTime > c.startTime + 0.1 &&
            currentTime < c.startTime + c.duration - 0.1
        );

      const splitAllAtPlayhead = splitAnyIfUnselected && !selectedHasSplittable;
      if (!selectedHasSplittable && !splitAllAtPlayhead) return;

      const newlySelected: string[] = [];
      let didSplit = false;

      const nextClips: TimelineClip[] = [];
      for (const target of clips) {
        const isEligible =
          (splitAllAtPlayhead || idSet.has(target.id)) &&
          !getTrackControl(trackSettingsRef.current, target.track).locked;
        if (
          !isEligible ||
          currentTime <= target.startTime + 0.1 ||
          currentTime >= target.startTime + target.duration - 0.1
        ) {
          nextClips.push(target);
          if (idSet.has(target.id)) newlySelected.push(target.id);
          continue;
        }

        didSplit = true;
        const firstDur = Number((currentTime - target.startTime).toFixed(3));
        const secondDur = Number((target.duration - firstDur).toFixed(3));
        const asset = allAssets.find((a) => a.id === target.assetId);
        const advancesOffset =
          Boolean(target.isCompound) || asset?.type === 'video' || asset?.type === 'audio';

        const leftClip: TimelineClip = {
          ...target,
          duration: firstDur,
          fadeOut: Math.min(target.fadeOut, firstDur * 0.4),
          textConfig: target.textConfig ? { ...target.textConfig } : undefined,
          stickerConfig: target.stickerConfig ? { ...target.stickerConfig } : undefined,
          keyframes: target.keyframes ? target.keyframes.map((k) => ({ ...k })) : undefined,
          compoundChildren: target.compoundChildren
            ? cloneCompoundChildren(target.compoundChildren, true)
            : undefined,
        };

        const rightClip: TimelineClip = {
          ...target,
          id: uid('clip'),
          startTime: currentTime,
          duration: secondDur,
          sourceOffset: advancesOffset
            ? Number((target.sourceOffset + firstDur * target.speed).toFixed(3))
            : target.sourceOffset,
          fadeIn: Math.min(target.fadeIn, secondDur * 0.4),
          textConfig: target.textConfig ? { ...target.textConfig } : undefined,
          stickerConfig: target.stickerConfig ? { ...target.stickerConfig } : undefined,
          keyframes: target.keyframes ? target.keyframes.map((k) => ({ ...k })) : undefined,
          compoundChildren: target.compoundChildren
            ? cloneCompoundChildren(target.compoundChildren, true)
            : undefined,
        };

        nextClips.push(leftClip, rightClip);
        newlySelected.push(rightClip.id);
      }

      if (didSplit) {
        commitClips(() => nextClips);
        setSelectedClipIds(newlySelected);
      }
    },
    [selectedClipIds, clips, currentTime, allAssets, commitClips]
  );

  const handleDuplicateSelected = useCallback(() => {
    if (selectedTrackIdRef.current) {
      handleDuplicateTrack(selectedTrackIdRef.current);
      return;
    }
    if (selectedClipIds.length === 0) return;
    const idSet = new Set(selectedClipIds);
    const targets = clips.filter(
      (c) => idSet.has(c.id) && !getTrackControl(trackSettingsRef.current, c.track).locked
    );
    if (targets.length === 0) return;

    const earliestStart = Math.min(...targets.map((t) => t.startTime));
    const latestEnd = Math.max(...targets.map((t) => t.startTime + t.duration));
    const shift = latestEnd - earliestStart;

    const workingClips = [...clips];
    const clones: TimelineClip[] = [];
    for (const target of targets) {
      const clonedStart = Number((target.startTime + shift).toFixed(2));
      const kind = getExpectedTrackKindForClip(target);
      const targetTrack = findOrExpandTrackForSpan(
        workingClips,
        kind,
        clonedStart,
        target.duration,
        trackSettingsRef.current,
        target.track,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);
      const cloned: TimelineClip = {
        ...target,
        id: uid('clip'),
        track: targetTrack,
        startTime: clonedStart,
        textConfig: target.textConfig ? { ...target.textConfig } : undefined,
        stickerConfig: target.stickerConfig ? { ...target.stickerConfig } : undefined,
        keyframes: target.keyframes ? target.keyframes.map((k) => ({ ...k })) : undefined,
      };
      workingClips.push(cloned);
      clones.push(cloned);
    }

    commitClips((prev) => [...prev, ...clones]);
    setSelectedClipIds(clones.map((c) => c.id));
  }, [selectedClipIds, clips, commitClips, handleDuplicateTrack, ensureTrackRegistered]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedClipIds.length === 0) return;
    const idSet = new Set(selectedClipIds);
    const lockedSelected = new Set(
      clips
        .filter((c) => idSet.has(c.id) && getTrackControl(trackSettingsRef.current, c.track).locked)
        .map((c) => c.id)
    );
    commitClips((prev) =>
      prev.filter((c) => !idSet.has(c.id) || getTrackControl(trackSettingsRef.current, c.track).locked)
    );
    setSelectedClipIds((prev) => prev.filter((id) => lockedSelected.has(id)));
  }, [selectedClipIds, clips, commitClips]);

  const handleCopySelected = useCallback(() => {
    const idSet = new Set(selectedClipIdsRef.current);
    const targets =
      idSet.size > 0
        ? clipsRef.current.filter((c) => idSet.has(c.id))
        : clipsRef.current.filter(
            (c) =>
              !getTrackControl(trackSettingsRef.current, c.track).hidden &&
              currentTimeRef.current >= c.startTime &&
              currentTimeRef.current < c.startTime + c.duration
          );
    if (targets.length === 0) return false;
    copiedClipsRef.current = targets.map((t) => ({
      ...t,
      textConfig: t.textConfig ? { ...t.textConfig } : undefined,
      stickerConfig: t.stickerConfig ? { ...t.stickerConfig } : undefined,
      keyframes: t.keyframes ? t.keyframes.map((k) => ({ ...k })) : undefined,
    }));
    return true;
  }, []);

  const handleCutSelected = useCallback(() => {
    if (selectedClipIdsRef.current.length === 0) return false;
    const copied = handleCopySelected();
    if (copied) {
      handleDeleteSelected();
    }
    return copied;
  }, [handleCopySelected, handleDeleteSelected]);

  const handlePasteClips = useCallback(() => {
    const source = copiedClipsRef.current;
    if (source.length === 0) return false;

    const earliestStart = Math.min(...source.map((c) => c.startTime));
    const pasteBase = Number(Math.max(0, currentTimeRef.current).toFixed(2));
    const workingClips = [...clipsRef.current];
    const created: TimelineClip[] = [];
    const selTrack = selectedTrackIdRef.current;

    for (const src of source) {
      const relOffset = Math.max(0, src.startTime - earliestStart);
      const startTime = Number((pasteBase + relOffset).toFixed(2));
      const kind = getTrackKind(src.track);
      const preferredTrack = selTrack && getTrackKind(selTrack) === kind && !getTrackControl(trackSettingsRef.current, selTrack).locked
        ? selTrack
        : (!getTrackControl(trackSettingsRef.current, src.track).locked ? src.track : undefined);
      const targetTrack = findOrExpandTrackForSpan(
        workingClips,
        kind,
        startTime,
        src.duration,
        trackSettingsRef.current,
        preferredTrack,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);

      const cloned: TimelineClip = {
        ...src,
        id: uid('clip'),
        track: targetTrack,
        startTime,
        textConfig: src.textConfig ? { ...src.textConfig } : undefined,
        stickerConfig: src.stickerConfig ? { ...src.stickerConfig } : undefined,
        keyframes: src.keyframes ? src.keyframes.map((k) => ({ ...k })) : undefined,
      };
      workingClips.push(cloned);
      created.push(cloned);
    }

    if (created.length > 0) {
      commitClips((prev) => [...prev, ...created]);
      setSelectedClipIds(created.map((c) => c.id));
      return true;
    }
    return false;
  }, [commitClips, ensureTrackRegistered]);

  const handleUpdateAsset = useCallback((assetId: string, patch: Partial<MediaAsset>) => {
    setAssets((prev) => prev.map((a) => (a.id === assetId ? { ...a, ...patch } : a)));
  }, []);

  const handleSyncAssetToClips = useCallback(
    (assetId: string, asset: MediaAsset) => {
      commitClips((prev) =>
        prev.map((c) => {
          if (c.assetId !== assetId || getTrackControl(trackSettingsRef.current, c.track).locked) {
            return c;
          }
          const filterPreset = asset.defaultFilterPreset ?? c.filterPreset;
          const vals = FILTER_PRESET_VALUES[filterPreset];
          return {
            ...c,
            name: asset.name,
            duration: asset.duration,
            scale: asset.defaultScale ?? c.scale,
            opacity: asset.defaultOpacity ?? c.opacity,
            rotation: asset.defaultRotation ?? c.rotation,
            fadeIn: asset.defaultFadeIn ?? c.fadeIn,
            fadeOut: asset.defaultFadeOut ?? c.fadeOut,
            kenBurns: asset.defaultKenBurns ?? c.kenBurns,
            volume: asset.defaultVolume ?? c.volume,
            muted: asset.defaultMuted ?? c.muted,
            filterPreset,
            brightness: vals.brightness,
            contrast: vals.contrast,
            saturation: vals.saturation,
            warmth: vals.warmth,
            vignette: vals.vignette,
            fxPreset: asset.defaultFxPreset ?? c.fxPreset,
            glowColor: asset.defaultGlowColor ?? c.glowColor,
            glowIntensity: asset.defaultGlowIntensity ?? c.glowIntensity,
            framePreset: asset.defaultFramePreset ?? c.framePreset,
            animationIn: asset.defaultAnimationIn ?? c.animationIn,
            animationOut: asset.defaultAnimationOut ?? c.animationOut,
            animationCombo: asset.defaultAnimationCombo ?? c.animationCombo,
          };
        })
      );
    },
    [commitClips]
  );

  const handleDeleteAsset = useCallback(
    (assetId: string) => {
      const removedIds = new Set(
        clipsRef.current.filter((c) => c.assetId === assetId).map((c) => c.id)
      );
      setAssets((prev) => prev.filter((a) => a.id !== assetId));
      commitClips((prev) => prev.filter((c) => c.assetId !== assetId));
      setSelectedClipIds((prev) => prev.filter((id) => !removedIds.has(id)));
    },
    [commitClips]
  );

  const handleDuplicateSingleClip = useCallback(
    (clipId: string) => {
      const target = clips.find((c) => c.id === clipId);
      if (!target || getTrackControl(trackSettingsRef.current, target.track).locked) return;
      const clonedStart = Number((target.startTime + target.duration).toFixed(2));
      const kind = getExpectedTrackKindForClip(target);
      const targetTrack = findOrExpandTrackForSpan(
        clips,
        kind,
        clonedStart,
        target.duration,
        trackSettingsRef.current,
        target.track,
        extraTrackIdsRef.current
      );
      ensureTrackRegistered(targetTrack);
      const clone: TimelineClip = {
        ...target,
        id: uid('clip'),
        track: targetTrack,
        startTime: clonedStart,
        textConfig: target.textConfig ? { ...target.textConfig } : undefined,
        stickerConfig: target.stickerConfig ? { ...target.stickerConfig } : undefined,
        keyframes: target.keyframes ? target.keyframes.map((k) => ({ ...k })) : undefined,
        compoundChildren: target.compoundChildren
          ? cloneCompoundChildren(target.compoundChildren, true)
          : undefined,
      };
      commitClips((prev) => [...prev, clone]);
      setSelectedClipIds([clone.id]);
    },
    [clips, commitClips, ensureTrackRegistered]
  );

  const handleDeleteSingleClip = useCallback(
    (clipId: string) => {
      const target = clips.find((c) => c.id === clipId);
      if (target && getTrackControl(trackSettingsRef.current, target.track).locked) return;
      commitClips((prev) => prev.filter((c) => c.id !== clipId));
      setSelectedClipIds((prev) => prev.filter((id) => id !== clipId));
    },
    [clips, commitClips]
  );

  const handleApplyEffectWithSettings = useCallback(
    (
      fxId: VisualEffectPreset,
      intensity: number,
      glowColor: string,
      glowIntensity: number
    ) => {
      if (selectedClipIds.length === 0) return;
      const idSet = new Set(selectedClipIds);
      const includesCaption =
        autoSyncCaptionsRef.current &&
        clipsRef.current.some(
          (c) => idSet.has(c.id) && !isAudioTrack(c.track) && Boolean(c.textConfig?.isCaption)
        );
      commitClips((prev) =>
        prev.map((c) => {
          const isTarget =
            idSet.has(c.id) ||
            (includesCaption && !isAudioTrack(c.track) && Boolean(c.textConfig?.isCaption));
          if (
            !isTarget ||
            isAudioTrack(c.track) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          return {
            ...c,
            ...buildVisualEffectClipPatch(fxId, c, {
              fxIntensity: fxId === 'none' ? 0 : intensity,
              glowColor,
              glowIntensity,
            }),
          };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  const handleApplyFrameWithSettings = useCallback(
    (frameId: FramePreset, color: string, thickness: number) => {
      if (selectedClipIds.length === 0) return;
      const idSet = new Set(selectedClipIds);
      commitClips((prev) =>
        prev.map((c) => {
          if (
            !idSet.has(c.id) ||
            !isVisualPayloadClip(c) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          return {
            ...c,
            framePreset: frameId,
            frameColor: color,
            frameThickness: thickness,
          };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  const handleApplyMaskWithSettings = useCallback(
    (
      maskShape: MaskShape,
      centerX: number,
      centerY: number,
      width: number,
      height: number,
      feather: number,
      invert: boolean,
      customMask?: CustomMaskItem
    ) => {
      if (selectedClipIds.length === 0) return;
      const idSet = new Set(selectedClipIds);
      commitClips((prev) =>
        prev.map((c) => {
          if (
            !idSet.has(c.id) ||
            !isVisualPayloadClip(c) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          if (maskShape === 'custom' && customMask) {
            return {
              ...c,
              maskShape: 'custom',
              customMaskId: customMask.id,
              customMaskDataUrl: customMask.dataUrl,
              maskCenterX: centerX,
              maskCenterY: centerY,
              maskWidth: width,
              maskHeight: height,
              maskFeather: feather,
              maskInvert: invert,
            };
          }
          return {
            ...c,
            maskShape,
            customMaskId: undefined,
            customMaskDataUrl: undefined,
            maskCenterX: centerX,
            maskCenterY: centerY,
            maskWidth: width,
            maskHeight: height,
            maskFeather: feather,
            maskInvert: invert,
          };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  const handleApplyTransitionWithSettings = useCallback(
    (transitionId: TransitionType, edge: 'in' | 'out' | 'both', duration: number) => {
      if (selectedClipIds.length === 0) return;
      const idSet = new Set(selectedClipIds);
      const includesCaption =
        autoSyncCaptionsRef.current &&
        clipsRef.current.some(
          (c) => idSet.has(c.id) && !isAudioTrack(c.track) && Boolean(c.textConfig?.isCaption)
        );
      commitClips((prev) =>
        prev.map((c) => {
          const isTarget =
            idSet.has(c.id) ||
            (includesCaption && !isAudioTrack(c.track) && Boolean(c.textConfig?.isCaption));
          if (
            !isTarget ||
            isAudioTrack(c.track) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          return {
            ...c,
            ...(edge === 'in' || edge === 'both'
              ? { transitionIn: transitionId, transitionInDuration: duration }
              : {}),
            ...(edge === 'out' || edge === 'both'
              ? { transitionOut: transitionId, transitionOutDuration: duration }
              : {}),
          };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  const handleApplyAnimationWithSettings = useCallback(
    (animationId: ClipAnimationPreset, duration: number, intensity: number) => {
      if (selectedClipIds.length === 0) return;
      const preset = ANIMATION_PRESETS.find((a) => a.id === animationId);
      const category = preset?.category ?? 'In';
      const idSet = new Set(selectedClipIds);
      const includesCaption =
        autoSyncCaptionsRef.current &&
        clipsRef.current.some(
          (c) => idSet.has(c.id) && !isAudioTrack(c.track) && Boolean(c.textConfig?.isCaption)
        );
      commitClips((prev) =>
        prev.map((c) => {
          const isTarget =
            idSet.has(c.id) ||
            (includesCaption && !isAudioTrack(c.track) && Boolean(c.textConfig?.isCaption));
          if (
            !isTarget ||
            isAudioTrack(c.track) ||
            getTrackControl(trackSettingsRef.current, c.track).locked
          ) {
            return c;
          }
          if (animationId === 'none') {
            return {
              ...c,
              animationIn: 'none',
              animationOut: 'none',
              animationCombo: 'none',
            };
          }
          if (category === 'Out') {
            return {
              ...c,
              animationOut: animationId,
              animationOutDuration: duration,
              animationIntensity: intensity,
            };
          }
          if (category === 'Combo') {
            if (animationId === 'pan-zoom' && isVisualPayloadClip(c)) {
              return {
                ...c,
                ...buildPanZoomClipPatch(c),
                animationCombo: 'pan-zoom',
                animationIntensity: intensity,
              };
            }
            return {
              ...c,
              animationCombo: animationId,
              animationIntensity: intensity,
            };
          }
          return {
            ...c,
            animationIn: animationId,
            animationInDuration: duration,
            animationIntensity: intensity,
          };
        })
      );
    },
    [selectedClipIds, commitClips]
  );

  const executeClearProject = useCallback(async () => {
    // Snapshot current non-empty project into backup storage before clearing timeline
    const snapshot = buildCurrentProjectRecord(true);
    if (snapshot && (snapshot.clips.length > 0 || snapshot.assets.length > 0)) {
      await syncProjectBackupSafely(snapshot, { immediateServerSync: true });
    }
    setIsClearConfirmOpen(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setPast([]);
    setFuture([]);
    setExtraTrackIds([]);
    setTrackOrder([]);
    setTrackSettings(normalizeTrackSettings(DEFAULT_TRACK_SETTINGS));
    setAssets([]);
    setClips([]);
    setSelectedClipIds([]);
    activeProjectThumbRef.current = undefined;
  }, [buildCurrentProjectRecord]);

  const handleResetSample = () => {
    if (clips.length > 0 || assets.length > 0) {
      setIsPlaying(false);
      setIsClearConfirmOpen(true);
      return;
    }
    setIsPlaying(false);
    setCurrentTime(0);
    setPast([]);
    setFuture([]);
    setExtraTrackIds([]);
    setTrackOrder([]);
    setTrackSettings(normalizeTrackSettings(DEFAULT_TRACK_SETTINGS));
    const fresh = buildSampleProject();
    setAssets(fresh.assets.filter((a) => a.type !== 'motion'));
    setClips(fresh.clips);
    setSelectedClipIds(fresh.clips[0]?.id ? [fresh.clips[0].id] : []);
    setProjectName('Pacific Horizon Edit');
  };

  const handleTriggerToolAction = useCallback(
    (toolId: ToolContextId) => {
      switch (toolId) {
        case 'split':
          handleSplitAtPlayhead(true);
          break;
        case 'duplicate':
          handleDuplicateSelected();
          break;
        case 'delete':
          handleDeleteSelected();
          break;
        case 'select-all':
          handleSelectAllTimeline();
          break;
        case 'add-text':
          setTextStudioSeed(TEXT_STUDIO_PRESETS[0]);
          setIsTextStudioOpen(true);
          break;
        case 'snap':
          setSnapEnabled((s) => !s);
          break;
        case 'undo':
          handleUndo();
          break;
        case 'redo':
          handleRedo();
          break;
        case 'clear-project':
          handleResetSample();
          break;
        case 'save-project':
          void handleSaveProjectRef.current();
          break;
        case 'export-video':
          setIsPlaying(false);
          setIsExportOpen(true);
          break;
        case 'playback':
          handleTogglePlay();
          break;
        case 'preview-quality':
          setPreviewScale((prev) => (prev === 'auto' ? 'half' : 'auto'));
          break;
        case 'caption-settings':
          setIsCaptionStudioOpen(true);
          break;
        case 'preview-audio':
          handleToggleMute();
          break;
        case 'font-library':
          setIsFontLibraryOpen(true);
          break;
        case 'custom-mask-studio':
          setIsCustomMaskModalOpen(true);
          break;
        case 'extract-audio':
          void handleExtractAudioFromClips();
          break;
        case 'compound':
          if (selectedClips.length === 1 && selectedClips[0].isCompound) {
            handleDecomposeCompoundClip(selectedClips[0].id);
          } else {
            handleCreateCompoundClip();
          }
          break;
        default:
          break;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      handleSplitAtPlayhead,
      handleDuplicateSelected,
      handleDeleteSelected,
      handleSelectAllTimeline,
      handleAddTitleTemplate,
      handleUndo,
      handleRedo,
      handleTogglePlay,
      handleExtractAudioFromClips,
      handleCreateCompoundClip,
      handleDecomposeCompoundClip,
      selectedClips,
    ]
  );

  const handleSaveProjectRef = useRef<() => Promise<void>>(async () => {});

  const defaultSaveFileName = useMemo(() => {
    const clean = (projectName || 'Untitled Sequence')
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return `${clean || 'framecut-project'}.framecut.json`;
  }, [projectName]);

  const promptSaveFileLocation = useCallback(
    async (mode: 'new-project' | 'save' | 'save-as' = 'save') => {
      setSaveModalMode(mode);
      setIsSaveLocationOpen(true);
    },
    []
  );

  const handleDownloadProjectJson = useCallback(async (fileName: string) => {
    const json = await serializeProjectFileJson(
      latestProjectRef.current,
      embeddedMediaCacheRef.current
    );
    exportProjectJsonDownload(json, fileName);
  }, []);

  const handleConfirmFallbackSaveFile = useCallback(
    async (
      fileName: string,
      folderPath?: string,
      pickedHandles?: {
        fileHandle: SaveFileHandleLike;
        dirHandle?: SaveDirectoryHandleLike | null;
      }
    ) => {
      const cleanFolder = normalizeFolderPath(
        folderPath,
        savedFolderPathRef.current || getLastLinkedFolderPathFromLocalStorage() || 'HBL-Projects'
      );
      const now = Date.now();
      const json = await serializeProjectFileJson(
        latestProjectRef.current,
        embeddedMediaCacheRef.current
      );

      let activeFileHandle: SaveFileHandleLike | null =
        pickedHandles?.fileHandle ?? projectFileHandleRef.current ?? null;
      let activeDirHandle: SaveDirectoryHandleLike | null =
        pickedHandles?.dirHandle ?? projectDirHandleRef.current ?? null;
      let wroteToOsDisk = false;

      if (pickedHandles?.fileHandle) {
        projectFileHandleRef.current = pickedHandles.fileHandle;
        projectDirHandleRef.current = pickedHandles.dirHandle ?? null;
        if (pickedHandles.dirHandle) {
          await ensureHandleWritePermission(pickedHandles.dirHandle, true);
        }
        const allowed = await ensureHandleWritePermission(pickedHandles.fileHandle, true);
        if (allowed) {
          wroteToOsDisk = await writeProjectToHandle(pickedHandles.fileHandle, json);
          if (wroteToOsDisk && pickedHandles.dirHandle) {
            await writeProjectBackupToDirectory(pickedHandles.dirHandle, fileName, json);
          }
        }
      } else if (projectDirHandleRef.current) {
        // Keep existing linked OS folder handle intact and write/update file + backups copy inside it
        activeDirHandle = projectDirHandleRef.current;
        try {
          const dirAllowed = await ensureHandleWritePermission(activeDirHandle, true);
          if (dirAllowed) {
            activeFileHandle = await activeDirHandle.getFileHandle(fileName, { create: true });
            projectFileHandleRef.current = activeFileHandle;
            const allowed = await ensureHandleWritePermission(activeFileHandle, true);
            if (allowed) {
              wroteToOsDisk = await writeProjectToHandle(activeFileHandle, json);
              if (wroteToOsDisk) {
                await writeProjectBackupToDirectory(activeDirHandle, fileName, json);
              }
            }
          }
        } catch {
          activeFileHandle = projectFileHandleRef.current;
        }
      } else if (activeFileHandle) {
        const allowed = await ensureHandleWritePermission(activeFileHandle, true);
        if (allowed) {
          wroteToOsDisk = await writeProjectToHandle(activeFileHandle, json);
        }
      }

      // Guarantee a real portable .json project file is saved to the user's computer
      // when direct OS folder write is unavailable or blocked (e.g., preview iframe)
      if (!wroteToOsDisk) {
        exportProjectJsonDownload(json, fileName);
      }

      hasSavedOnceRef.current = true;
      savedFileNameRef.current = fileName;
      savedFolderPathRef.current = cleanFolder;
      lastAutoSavedAtRef.current = now;
      setHasSavedOnce(true);
      setSavedFileName(fileName);
      setSavedFolderPath(cleanFolder);
      setLastAutoSavedAt(now);
      setIsSaveLocationOpen(false);
      const targetKey = activeProjectIdRef.current || 'active_target';
      await saveFileTargetToDb(
        {
          handle: activeFileHandle,
          dirHandle: activeDirHandle,
          fileName,
          folderPath: cleanFolder,
          hasSavedOnce: true,
        },
        targetKey
      );
      const record = buildCurrentProjectRecord(true);
      if (record) {
        await saveProjectRecordToDb(record, { immediateServerBackup: true });
        linkProjectFolderInLocalStorage(record, {
          folderPath: cleanFolder,
          fileName,
          hasSystemFolderHandle: Boolean(activeDirHandle && wroteToOsDisk),
        });
      }
      triggerSavedFlash();
    },
    [buildCurrentProjectRecord, triggerSavedFlash]
  );

  const handleSaveProjectFolder = useCallback(
    async (
      parentDirHandle: SaveDirectoryHandleLike,
      folderName: string,
      includeMedia: boolean,
      onProgress: (p: ProjectFolderSaveProgress) => void
    ) => {
      const record = buildCurrentProjectRecord(true);
      if (!record) return;
      const result = await saveProjectFolderBundle(
        record,
        parentDirHandle,
        folderName,
        includeMedia,
        onProgress
      );
      const now = Date.now();
      projectDirHandleRef.current = result.projectDirHandle;
      projectFileHandleRef.current = result.projectFileHandle;
      hasSavedOnceRef.current = true;
      savedFileNameRef.current = result.fileName;
      savedFolderPathRef.current = result.folderName;
      lastAutoSavedAtRef.current = now;
      setHasSavedOnce(true);
      setSavedFileName(result.fileName);
      setSavedFolderPath(result.folderName);
      setLastAutoSavedAt(now);
      const targetKey = activeProjectIdRef.current || 'active_target';
      await saveFileTargetToDb(
        {
          handle: result.projectFileHandle,
          dirHandle: result.projectDirHandle,
          fileName: result.fileName,
          folderPath: result.folderName,
          hasSavedOnce: true,
        },
        targetKey
      );
      await saveProjectRecordToDb(
        {
          ...record,
          hasSavedOnce: true,
          savedFileName: result.fileName,
          savedFolderPath: result.folderName,
          updatedAt: now,
        },
        { immediateServerBackup: true }
      );
      linkProjectFolderInLocalStorage(record, {
        folderPath: result.folderName,
        fileName: result.fileName,
        hasSystemFolderHandle: true,
      });
      triggerSavedFlash();
    },
    [buildCurrentProjectRecord, triggerSavedFlash]
  );

  const handleSaveProject = useCallback(async () => {
    if (!hasSavedOnceRef.current && !projectFileHandleRef.current && !savedFolderPathRef.current) {
      await promptSaveFileLocation('save');
      return;
    }

    const now = Date.now();
    lastAutoSavedAtRef.current = now;
    setLastAutoSavedAt(now);
    const record = buildCurrentProjectRecord(true);
    if (record) {
      await saveProjectRecordToDb(record);
      if (savedFolderPathRef.current || getProjectFolderLinkFromLocalStorage(record.id)) {
        syncLinkedFolderLocalStorage(record, Boolean(projectDirHandleRef.current));
      } else {
        const fallbackFolder = normalizeFolderPath(
          getLastLinkedFolderPathFromLocalStorage(),
          'HBL-Projects'
        );
        savedFolderPathRef.current = fallbackFolder;
        setSavedFolderPath(fallbackFolder);
        const targetFileName = savedFileNameRef.current || defaultSaveFileName;
        savedFileNameRef.current = targetFileName;
        setSavedFileName(targetFileName);
        linkProjectFolderInLocalStorage(record, {
          folderPath: fallbackFolder,
          fileName: targetFileName,
          hasSystemFolderHandle: Boolean(projectDirHandleRef.current),
        });
      }
    }
    if (projectFileHandleRef.current || projectDirHandleRef.current) {
      await syncLinkedFileNow(true);
    }
    triggerSavedFlash();
  }, [
    promptSaveFileLocation,
    buildCurrentProjectRecord,
    syncLinkedFileNow,
    triggerSavedFlash,
    defaultSaveFileName,
  ]);

  const handleSaveProjectAs = useCallback(async () => {
    await promptSaveFileLocation('save-as');
  }, [promptSaveFileLocation]);

  handleSaveProjectRef.current = handleSaveProject;

  const resetRuntimeCachesForProjectSwitch = useCallback(() => {
    stopAllAudioNodes();
    for (const el of mediaMapRef.current.values()) {
      if (el instanceof HTMLVideoElement) {
        try {
          el.pause();
          el.removeAttribute('src');
          el.load();
          el.remove();
        } catch {
          // ignore
        }
      }
    }
    mediaMapRef.current.clear();
    decodedAudioRef.current.clear();
    embeddedMediaCacheRef.current.clear();
  }, [stopAllAudioNodes]);

  const handleOpenProject = useCallback(
    async (projectId: string) => {
      const loaded = await openProjectRecordFromDb(projectId);
      if (!loaded) return;

      resetRuntimeCachesForProjectSwitch();
      isProjectHydratedRef.current = false;
      suppressNextAutoSaveRef.current = true;

      activeProjectIdRef.current = loaded.id;
      activeProjectCreatedAtRef.current = loaded.createdAt;
      activeProjectThumbRef.current = loaded.thumbnailDataUrl;
      setActiveProjectId(loaded.id);
      setCurrentProjectId(loaded.id);

      setProjectName(loaded.projectName);
      setAspectRatio(loaded.aspectRatio);
      setFps(loaded.fps);
      setAssets(loaded.assets);
      setClips(loaded.clips);
      setCurrentTime(loaded.currentTime);
      setTimelineZoom(loaded.timelineZoom ?? 68);
      setSnapEnabled(loaded.snapEnabled ?? true);
      setSelectedClipIds(loaded.selectedClipIds ?? []);
      setSelectedTrackId(null);
      selectedTrackIdRef.current = null;
      setPreviewScale(loaded.previewScale ?? 'auto');
      setExtraTrackIds(loaded.extraTrackIds ?? []);
      setTrackOrder(loaded.trackOrder ?? []);
      setMarkers(Array.isArray(loaded.markers) ? loaded.markers : []);
      setTrackSettings(
        normalizeTrackSettings(loaded.trackSettings, loaded.clips, loaded.extraTrackIds)
      );
      setPast([]);
      setFuture([]);
      setIsPlaying(false);
      setPropertiesTarget(null);
      setAutoCaptionStatus(null);

      const savedTarget = await loadFileTargetFromDb(loaded.id);
      const localFolderLink = getProjectFolderLinkFromLocalStorage(loaded.id);
      if (savedTarget) {
        projectFileHandleRef.current = savedTarget.handle;
        projectDirHandleRef.current = savedTarget.dirHandle ?? null;
        const savedFlag = Boolean(
          savedTarget.hasSavedOnce ||
            savedTarget.handle ||
            loaded.hasSavedOnce ||
            localFolderLink
        );
        setHasSavedOnce(savedFlag);
        hasSavedOnceRef.current = savedFlag;
        const resolvedFileName =
          savedTarget.fileName ?? loaded.savedFileName ?? localFolderLink?.fileName ?? null;
        const resolvedFolder =
          savedTarget.folderPath ?? loaded.savedFolderPath ?? localFolderLink?.folderPath ?? null;
        setSavedFileName(resolvedFileName);
        savedFileNameRef.current = resolvedFileName;
        setSavedFolderPath(resolvedFolder);
        savedFolderPathRef.current = resolvedFolder;
      } else {
        projectFileHandleRef.current = null;
        projectDirHandleRef.current = null;
        const savedFlag = Boolean(loaded.hasSavedOnce || localFolderLink);
        setHasSavedOnce(savedFlag);
        hasSavedOnceRef.current = savedFlag;
        const resolvedFileName = loaded.savedFileName ?? localFolderLink?.fileName ?? null;
        const resolvedFolder = loaded.savedFolderPath ?? localFolderLink?.folderPath ?? null;
        setSavedFileName(resolvedFileName);
        savedFileNameRef.current = resolvedFileName;
        setSavedFolderPath(resolvedFolder);
        savedFolderPathRef.current = resolvedFolder;
      }
      const restoredAutoSave = loaded.lastAutoSavedAt ?? null;
      setLastAutoSavedAt(restoredAutoSave);
      lastAutoSavedAtRef.current = restoredAutoSave;

      await setCurrentProjectIdInDb(loaded.id);
      localStorage.setItem('framecut_active_view', 'editor');
      localStorage.setItem('framecut_active_project_id', loaded.id);
      handleOpenProjectRef.current = handleOpenProject;
      isProjectHydratedRef.current = true;
      setActiveView('editor');
    },
    [resetRuntimeCachesForProjectSwitch]
  );
  handleOpenProjectRef.current = handleOpenProject;

  // Auto-recover interrupted export if the browser refreshed mid-export
  useEffect(() => {
    if (isProjectsLoading || resumeCheckedRef.current) return;
    resumeCheckedRef.current = true;
    const activeJob = getActiveExportJob();
    if (!activeJob) {
      return;
    }
    const targetProjectId =
      activeJob.projectId || currentProjectId || projects[0]?.id || null;
    if (!targetProjectId) {
      clearActiveExportJob();
      return;
    }
    void (async () => {
      if (activeViewRef.current !== 'editor' || activeProjectIdRef.current !== targetProjectId) {
        await handleOpenProject(targetProjectId);
      }
      setPendingExportResume({
        settings: activeJob.settings,
        serverJobId: activeJob.serverJobId,
        serverStarted: activeJob.serverStarted,
      });
      setIsExportOpen(true);
    })();
  }, [isProjectsLoading, currentProjectId, projects, handleOpenProject]);

  // Resume auto pre-render automatically whenever timeline content changes
  useEffect(() => {
    manualStopRenderRef.current = false;
  }, [clips, allAssets, aspectRatio, trackSettings, trackOrder]);

  const handleManualRender = useCallback(() => {
    if (clips.length === 0 || isExportRendering || isImporting) return;
    if (isPlaying) {
      setIsPlaying(false);
    }
    if (prerenderStatus.state === 'rendering') {
      manualStopRenderRef.current = true;
      prerenderAbortRef.current?.abort();
      setPrerenderStatus({
        state: 'idle',
        percent: 0,
        readyItems: 0,
        totalItems: 0,
        label: 'Render stopped',
      });
      return;
    }
    manualStopRenderRef.current = false;
    setPrerenderStatus({
      state: 'rendering',
      percent: 0,
      readyItems: 0,
      totalItems: 1,
      label: 'Rendering timeline data...',
    });
    setManualRenderNonce((n) => n + 1);
  }, [clips.length, isExportRendering, isImporting, isPlaying, prerenderStatus.state]);

  // Auto + Manual pre-render timeline media, baked visuals, and overlays in background
  useEffect(() => {
    if (clips.length === 0 || activeView !== 'editor') {
      setPrerenderStatus((prev) =>
        prev.state === 'idle' && prev.totalItems === 0
          ? prev
          : { state: 'idle', percent: 0, readyItems: 0, totalItems: 0, label: '' }
      );
      return;
    }
    const isManualTrigger = manualRenderNonce !== lastManualRenderNonceRef.current;
    lastManualRenderNonceRef.current = manualRenderNonce;

    if (!isManualTrigger && manualStopRenderRef.current) {
      return;
    }
    if (
      isPlaying ||
      isExportRendering ||
      isAutoCaptionLoading ||
      isImporting
    ) {
      return;
    }

    const controller = new AbortController();
    prerenderAbortRef.current = controller;
    const delayMs = isManualTrigger ? 0 : 1200;
    const timer = window.setTimeout(() => {
      void runDirectBackgroundPrerender({
        aspectRatio,
        resolution: '1080p',
        clips,
        assets: allAssets,
        hiddenTracks: effectiveTrackMasks.hiddenTracks,
        trackOrder,
        signal: controller.signal,
        onStatus: setPrerenderStatus,
      }).catch(() => {});
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (prerenderAbortRef.current === controller) {
        prerenderAbortRef.current = null;
      }
    };
  }, [
    activeView,
    isPlaying,
    isExportRendering,
    isAutoCaptionLoading,
    isImporting,
    clips,
    allAssets,
    aspectRatio,
    effectiveTrackMasks,
    trackOrder,
    manualRenderNonce,
  ]);

  const handleCreateProject = useCallback(
    async (opts: {
      projectName: string;
      aspectRatio: AspectRatio;
      fps: 24 | 30 | 60;
      starter: 'blank' | 'sample';
    }) => {
      const cleanTitle = opts.projectName.trim() || 'Untitled Sequence';
      const now = Date.now();
      const newId = uid('proj');
      const sample = opts.starter === 'sample' ? buildSampleProject() : null;
      const initialAssets = sample ? sample.assets.filter((a) => a.type !== 'motion') : [];
      const initialClips = sample ? sample.clips : [];
      const initialThumb = initialAssets.find((a) => a.type === 'image')?.thumbnailUrl;

      const newRecord: StoredProjectRecord = {
        id: newId,
        projectName: cleanTitle,
        aspectRatio: opts.aspectRatio,
        fps: opts.fps,
        currentTime: 0,
        assets: initialAssets,
        clips: initialClips,
        timelineZoom: 68,
        snapEnabled: true,
        selectedClipIds: initialClips[0]?.id ? [initialClips[0].id] : [],
        previewScale: 'auto',
        trackSettings: normalizeTrackSettings(DEFAULT_TRACK_SETTINGS),
        extraTrackIds: [],
        trackOrder: [],
        markers: [],
        thumbnailDataUrl: initialThumb,
        createdAt: now,
        updatedAt: now,
        hasSavedOnce: false,
        savedFileName: null,
        savedFolderPath: null,
        lastAutoSavedAt: null,
      };

      await saveProjectRecordToDb(newRecord);
      await setCurrentProjectIdInDb(newId);
      const updatedList = await listProjectsFromDb();
      setProjects(updatedList);
      await handleOpenProject(newId);
    },
    [handleOpenProject]
  );

  const handleGoHome = useCallback(async () => {
    setIsPlaying(false);
    stopAllAudioNodes();
    if (activeProjectIdRef.current && isProjectHydratedRef.current) {
      const record = buildCurrentProjectRecord(true);
      if (record) {
        await saveProjectRecordToDb(record);
        if (hasSavedOnceRef.current || savedFolderPathRef.current) {
          syncLinkedFolderLocalStorage(record, Boolean(projectDirHandleRef.current));
        }
      }
      if (projectFileHandleRef.current || projectDirHandleRef.current) {
        await syncLinkedFileNow(false);
      }
    }
    const updatedList = await listProjectsFromDb();
    setProjects(updatedList);
    setPropertiesTarget(null);
    localStorage.setItem('framecut_active_view', 'home');
    localStorage.removeItem('framecut_active_project_id');
    setActiveView('home');
  }, [stopAllAudioNodes, buildCurrentProjectRecord, syncLinkedFileNow]);

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      await deleteProjectFromDb(projectId);
      const updatedList = await listProjectsFromDb();
      setProjects(updatedList);
      if (activeProjectIdRef.current === projectId) {
        activeProjectIdRef.current = null;
        setActiveProjectId(null);
        localStorage.setItem('framecut_active_view', 'home');
        localStorage.removeItem('framecut_active_project_id');
        setActiveView('home');
      }
      setCurrentProjectId((prev) =>
        prev === projectId ? updatedList[0]?.id ?? null : prev
      );
    },
    []
  );

  const handleDuplicateProject = useCallback(async (projectId: string) => {
    await duplicateProjectInDb(projectId);
    const updatedList = await listProjectsFromDb();
    setProjects(updatedList);
  }, []);

  const handleRenameProject = useCallback(
    async (projectId: string, newName: string) => {
      await renameProjectInDb(projectId, newName);
      if (activeProjectIdRef.current === projectId) {
        setProjectName(newName.trim() || 'Untitled Sequence');
      }
      const updatedList = await listProjectsFromDb();
      setProjects(updatedList);
    },
    []
  );

  const handleImportProjectFile = useCallback(
    async (file: File) => {
      const text = await file.text();
      const imported = await importProjectFileJsonToDb(text);
      const updatedList = await listProjectsFromDb();
      setProjects(updatedList);
      await handleOpenProject(imported.id);
    },
    [handleOpenProject]
  );

  const handleImportProjectFolder = useCallback(
    async (files: FileList) => {
      const imported = await importProjectFolderFilesToDb(files);
      const updatedList = await listProjectsFromDb();
      setProjects(updatedList);
      await handleOpenProject(imported.id);
    },
    [handleOpenProject]
  );

  const handleRestoreBackupProject = useCallback(
    async (projectId: string) => {
      const restored = await restoreProjectFromBackup(projectId);
      if (!restored) return;
      const updatedList = await listProjectsFromDb();
      setProjects(updatedList);
      await handleOpenProject(restored.id);
    },
    [handleOpenProject]
  );

  // Global keyboard shortcuts (active across the video editor)
  useEffect(() => {
    if (activeView !== 'editor') return;

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const lowerKey = e.key.toLowerCase();

      if (mod && lowerKey === 's') {
        e.preventDefault();
        void handleSaveProject();
        return;
      }

      if (e.key === 'Escape') {
        if (typeof document !== 'undefined' && document.fullscreenElement) {
          return;
        }
        if (propertiesTarget) {
          e.preventDefault();
          setPropertiesTarget(null);
        } else if (isCaptionStudioOpen) {
          e.preventDefault();
          setIsCaptionStudioOpen(false);
        } else if (isTextStudioOpen) {
          e.preventDefault();
          setIsTextStudioOpen(false);
        } else if (isExportOpen) {
          e.preventDefault();
          if (!isExportRendering) {
            setIsExportOpen(false);
          }
        } else if (isSaveLocationOpen) {
          e.preventDefault();
          setIsSaveLocationOpen(false);
        } else if (isFontLibraryOpen) {
          e.preventDefault();
          setIsFontLibraryOpen(false);
        } else if (isCustomMaskModalOpen) {
          e.preventDefault();
          setIsCustomMaskModalOpen(false);
        } else if (isCommandPaletteOpen) {
          e.preventDefault();
          setIsCommandPaletteOpen(false);
        } else if (isShortcutsOpen) {
          e.preventDefault();
          setIsShortcutsOpen(false);
        } else if (isClearConfirmOpen) {
          e.preventDefault();
          setIsClearConfirmOpen(false);
        } else {
          setSelectedClipIds([]);
          setSelectedTrackId(null);
          selectedTrackIdRef.current = null;
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((v) => !v);
        return;
      }

      const target = e.target as HTMLElement | null;
      const inputType =
        target?.tagName === 'INPUT' ? (target as HTMLInputElement).type.toLowerCase() : '';
      const isTextEntryInput = Boolean(
        target &&
          ((target.tagName === 'INPUT' &&
            !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color'].includes(
              inputType
            )) ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );

      if (isTextEntryInput) return;

      if ((!mod && e.key === '?') || e.key === 'F1') {
        e.preventDefault();
        setIsShortcutsOpen((v) => !v);
        return;
      }

      const hasBlockingModal =
        Boolean(propertiesTarget) ||
        isCaptionStudioOpen ||
        isTextStudioOpen ||
        isExportOpen ||
        isSaveLocationOpen ||
        isClearConfirmOpen ||
        isCommandPaletteOpen ||
        isShortcutsOpen ||
        isFontLibraryOpen ||
        isCustomMaskModalOpen;
      if (hasBlockingModal) return;

      if (mod && e.shiftKey && lowerKey === 'a') {
        e.preventDefault();
        handleSelectTrackClips();
      } else if (mod && lowerKey === 'a') {
        e.preventDefault();
        handleSelectAllTimeline();
      } else if (mod && e.shiftKey && lowerKey === 'c') {
        e.preventDefault();
        handleCopyClipStyle();
      } else if (mod && e.shiftKey && lowerKey === 'v') {
        e.preventDefault();
        handlePasteClipStyle();
      } else if (mod && lowerKey === 'c') {
        const hasDomSelection = Boolean(window.getSelection()?.toString());
        if (!hasDomSelection && handleCopySelected()) {
          e.preventDefault();
        }
      } else if (mod && lowerKey === 'x') {
        const hasDomSelection = Boolean(window.getSelection()?.toString());
        if (!hasDomSelection && handleCutSelected()) {
          e.preventDefault();
        }
      } else if (mod && lowerKey === 'v') {
        if (handlePasteClips()) {
          e.preventDefault();
        }
      } else if (mod && lowerKey === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
      } else if (mod && lowerKey === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (mod && lowerKey === 'y') {
        e.preventDefault();
        handleRedo();
      } else if (mod && lowerKey === 'e') {
        e.preventDefault();
        setIsExportOpen(true);
      } else if (!mod && !e.altKey && e.shiftKey && lowerKey === 's') {
        e.preventDefault();
        const activeT =
          selectedTrackIdRef.current ??
          clipsRef.current.find((c) => c.id === selectedClipIdsRef.current[0])?.track ??
          null;
        if (activeT) handleToggleTrackSolo(activeT);
      } else if ((mod && lowerKey === 'b') || (!mod && !e.altKey && !e.shiftKey && lowerKey === 's')) {
        e.preventDefault();
        handleSplitAtPlayhead(Boolean(mod && e.shiftKey));
      } else if (!mod && !e.altKey && !e.shiftKey && lowerKey === 'e') {
        e.preventDefault();
        handleExtendClipToPlayhead();
      } else if (!mod && !e.altKey && e.shiftKey && lowerKey === 'z') {
        e.preventDefault();
        const approxW = Math.max(360, window.innerWidth - 220);
        const fitZoom = clamp(Math.floor(approxW / Math.max(1, totalDuration || 10)), 2, 160);
        setTimelineZoom(fitZoom);
      } else if (!mod && !e.altKey && (e.key === '[' || e.key === ']')) {
        const sel = selectedClipIdsRef.current;
        if (sel.length > 0) {
          e.preventDefault();
          const delta = (e.key === '[' ? -1 : 1) * (e.shiftKey ? 1.0 : 0.1);
          const selSet = new Set(sel);
          commitClips(
            (prev) =>
              prev.map((c) =>
                selSet.has(c.id) && !getTrackControl(trackSettingsRef.current, c.track).locked
                  ? { ...c, startTime: Math.max(0, Number((c.startTime + delta).toFixed(3))) }
                  : c
              ),
            true
          );
        }
      } else if (e.code === 'Space') {
        if (target?.tagName === 'BUTTON' || target?.tagName === 'A') return;
        e.preventDefault();
        handleTogglePlay();
      } else if (mod && lowerKey === 'g') {
        e.preventDefault();
        if (e.shiftKey) handleUngroupSelected();
        else handleGroupSelected();
      } else if (!mod && !e.altKey && lowerKey === 'k') {
        e.preventDefault();
        handleShuttleStop();
      } else if (!mod && !e.altKey && lowerKey === 'j') {
        e.preventDefault();
        handleShuttleReverse();
      } else if (!mod && !e.altKey && lowerKey === 'l') {
        e.preventDefault();
        handleShuttleForward();
      } else if (!mod && lowerKey === 'm') {
        e.preventDefault();
        if (e.altKey && e.shiftKey) {
          handleJumpMarker('prev');
        } else if (e.altKey) {
          handleJumpMarker('next');
        } else if (e.shiftKey) {
          handleAddMarker();
        } else {
          handleToggleMute();
        }
      } else if (!mod && !e.altKey && lowerKey === 'q') {
        e.preventDefault();
        handleTrimClipToPlayhead('left');
      } else if (!mod && !e.altKey && lowerKey === 'w') {
        e.preventDefault();
        handleTrimClipToPlayhead('right');
      } else if (!mod && !e.altKey && lowerKey === 'i') {
        e.preventDefault();
        setWorkAreaIn(Number(currentTimeRef.current.toFixed(2)));
      } else if (!mod && !e.altKey && lowerKey === 'o') {
        e.preventDefault();
        setWorkAreaOut(Number(currentTimeRef.current.toFixed(2)));
      } else if (!mod && e.altKey && lowerKey === 'x') {
        e.preventDefault();
        setWorkAreaIn(null);
        setWorkAreaOut(null);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRippleDeleteSelected();
        } else {
          handleDeleteSelected();
        }
      } else if (
        !mod &&
        (e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown')
      ) {
        const isRangeInput = target?.tagName === 'INPUT' && inputType === 'range';
        const isSeekRange = isRangeInput && target?.dataset?.previewSeek === 'true';
        if (isRangeInput && !isSeekRange) return;

        const isVerticalArrow = e.key === 'ArrowUp' || e.key === 'ArrowDown';

        // Plain ArrowLeft/ArrowRight always move the timeline playhead (even when preview canvas is focused).
        // Hold Alt+Arrow or press Up/Down to nudge selected objects on the canvas.
        if (e.altKey || isVerticalArrow) {
          const step = e.shiftKey ? 5 : e.altKey ? 0.5 : 1;
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
          const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
          const moved = handleNudgeSelectedObjects(dx, dy, !e.repeat);
          if (moved) {
            e.preventDefault();
            return;
          }
        }

        const seekStep = e.shiftKey ? 1 : Math.max(1 / fps, 0.1);
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handleSeek(currentTimeRef.current - seekStep);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleSeek(currentTimeRef.current + seekStep);
        }
      } else if (!mod && !e.altKey && (e.key === ',' || e.key === '<')) {
        e.preventDefault();
        handleSeek(currentTimeRef.current - (e.shiftKey ? 1 : 1 / fps));
      } else if (!mod && !e.altKey && (e.key === '.' || e.key === '>')) {
        e.preventDefault();
        handleSeek(currentTimeRef.current + (e.shiftKey ? 1 : 1 / fps));
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        handleJumpEditPoint('prev');
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        handleJumpEditPoint('next');
      } else if (!mod && !e.altKey && lowerKey === 'a') {
        e.preventDefault();
        handleSelectRelativeToPlayhead(e.shiftKey ? 'backward' : 'forward');
      } else if (e.key === 'Home') {
        e.preventDefault();
        handleSeek(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        handleSeek(totalDuration);
      } else if ((e.key === '=' || e.key === '+') && !e.altKey) {
        e.preventDefault();
        setTimelineZoom((z) => clamp(z < 10 ? z + 2 : z < 28 ? z + 5 : z + 12, 2, 220));
      } else if (e.key === '-' && !e.altKey) {
        e.preventDefault();
        setTimelineZoom((z) => clamp(z <= 10 ? z - 2 : z <= 28 ? z - 5 : z - 12, 2, 220));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeView,
    handleSelectAllTimeline,
    handleSelectTrackClips,
    handleExtendClipToPlayhead,
    handleToggleTrackSolo,
    handleCopySelected,
    handleCutSelected,
    handlePasteClips,
    handleDuplicateSelected,
    handleTogglePlay,
    handleToggleMute,
    handleAddMarker,
    handleJumpMarker,
    handleJumpEditPoint,
    handleSelectRelativeToPlayhead,
    handleCopyClipStyle,
    handlePasteClipStyle,
    handleRippleDeleteSelected,
    handleTrimClipToPlayhead,
    handleUndo,
    handleRedo,
    handleSplitAtPlayhead,
    handleDeleteSelected,
    handleNudgeSelectedObjects,
    handleSeek,
    handleSaveProject,
    handleShuttleForward,
    handleShuttleReverse,
    handleShuttleStop,
    handleGroupSelected,
    handleUngroupSelected,
    propertiesTarget,
    isCaptionStudioOpen,
    isTextStudioOpen,
    isExportOpen,
    isExportRendering,
    isSaveLocationOpen,
    isClearConfirmOpen,
    isCommandPaletteOpen,
    isShortcutsOpen,
    isFontLibraryOpen,
    isCustomMaskModalOpen,
    totalDuration,
    fps,
  ]);

  if (activeView === 'home') {
    return (
      <>
        <HomePage
          projects={projects}
          currentProjectId={currentProjectId}
          isLoading={isProjectsLoading}
          onOpenProject={(id) => void handleOpenProject(id)}
          onCreateProject={(opts) => void handleCreateProject(opts)}
          onDeleteProject={handleDeleteProject}
          onDuplicateProject={handleDuplicateProject}
          onRenameProject={handleRenameProject}
          onImportProjectFile={handleImportProjectFile}
          onImportProjectFolder={handleImportProjectFolder}
          onListBackupProjects={listBackupFolderProjects}
          onRestoreBackupProject={handleRestoreBackupProject}
          onDownloadBackupJson={async (proj) => {
            await downloadProjectRecordAsJson(proj);
          }}
        />
        {showWelcome && <WelcomeSplash onFinish={() => setShowWelcome(false)} />}
      </>
    );
  }

  const handleAddSourcePreviewItem = (item: SourcePreviewItem) => {
    switch (item.kind) {
      case 'asset':
        handleAddAssetToTimeline(item.asset);
        break;
      case 'stock': {
        if (item.item.downloadUrl) {
          void downloadStockItemAsFile({
            id: item.item.id,
            type: item.item.type,
            title: item.item.title,
            author: item.item.author || '',
            license: item.item.license || 'Free',
            isPublicDomainZero: false,
            source: item.item.source || 'Stock',
            width: item.item.width || 1280,
            height: item.item.height || 720,
            duration: item.item.duration,
            mimeType: item.item.mimeType || (item.item.type === 'video' ? 'video/mp4' : 'image/jpeg'),
            suggestedFilename: item.item.suggestedFilename || `${item.item.title}.${item.item.type === 'video' ? 'mp4' : 'jpg'}`,
            thumbUrl: item.item.thumbUrl || '',
            previewUrl: item.item.previewUrl || '',
            downloadUrl: item.item.downloadUrl,
          })
            .then((file) => handleImportStockFile(file, true))
            .catch(() => {});
        }
        break;
      }
      case 'title':
        handleAddTitleTemplate(item.name, item.config);
        break;
      case 'sticker':
        handleAddSticker(item.preset);
        break;
      case 'fx':
        if (selectedClips.some((c) => isVisualPayloadClip(c))) {
          handleApplyVisualEffect(item.fx.id);
        } else {
          handleAddFxAsLayer(item.fx.id);
        }
        break;
      case 'frame':
        handleApplyFramePreset(item.frame.id);
        break;
      case 'mask':
        handleApplyMaskPreset(item.mask.id);
        break;
      case 'animation':
        if (selectedClips.some((c) => !isAudioTrack(c.track))) {
          handleApplyAnimationPreset(item.animation.id, item.animation.category);
        } else {
          handleAddAnimationAsLayer(item.animation.id, item.animation.category);
        }
        break;
      case 'transition':
        handleQuickAddTransition(item.transition.id, item.transition.defaultDuration);
        break;
      case 'sfx':
        void handleAddSfxToTimeline(item.id);
        break;
      case 'music':
        void handleAddMusicToTimeline(item.id, item.duration);
        break;
    }
  };

  return (
    <div className="animate-fc-editor-enter h-[100dvh] w-screen flex flex-col bg-[#0B0D11] text-slate-100 overflow-hidden">
      <div
        ref={hiddenMediaHostRef}
        aria-hidden="true"
        className="fixed left-0 top-0 w-8 h-8 opacity-[0.01] pointer-events-none overflow-hidden -z-50"
      />
      <TopBar
        projectName={projectName}
        onGoHome={() => void handleGoHome()}
        aspectRatio={aspectRatio}
        onChangeAspectRatio={handleChangeAspectRatio}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onResetSample={handleResetSample}
        onSaveProject={() => void handleSaveProject()}
        onSaveProjectAs={() => void handleSaveProjectAs()}
        isProjectSavedFlash={isProjectSavedFlash}
        savedFileName={savedFileName}
        savedFolderPath={savedFolderPath}
        lastAutoSavedAt={lastAutoSavedAt}
        hasSavedOnce={hasSavedOnce}
        onOpenExport={() => {
          setIsPlaying(false);
          setIsExportOpen(true);
        }}
        hasClips={clips.length > 0}
        hasContent={clips.length > 0 || assets.length > 0}
        prerenderStatus={prerenderStatus}
        onManualRender={handleManualRender}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onOpenProperties={setPropertiesTarget}
      />

      {/* Floating Audio Extraction & Compound Clip Banner */}
      {extractAudioBanner && (
        <aside aria-label="Notification banner" className="fixed bottom-20 right-4 z-50 animate-fc-modal-pop max-w-md w-full bg-[#0C101A] border border-white/[0.15] shadow-2xl rounded-xl p-3.5 flex items-start gap-3">
          <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${extractAudioBanner.kind === 'success' ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40' : 'bg-rose-500/20 text-rose-300 border border-rose-400/40'}`}>
            {extractAudioBanner.kind === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold text-slate-100">
              {extractAudioBanner.title || (extractAudioBanner.kind === 'success' ? 'Audio & Studio Action' : 'Action Notice')}
            </div>
            <div className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">
              {extractAudioBanner.message}
            </div>
            {extractAudioBanner.downloadUrl && (
              <div className="mt-2 flex items-center gap-2">
                <a
                  href={extractAudioBanner.downloadUrl}
                  download={extractAudioBanner.downloadName || 'Extracted Audio.wav'}
                  className="glow-btn-prism inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold text-white shadow"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Save WAV File</span>
                </a>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setExtractAudioBanner(null)}
            className="glow-btn w-6 h-6 rounded bg-white/[0.06] text-slate-400 hover:text-white flex items-center justify-center shrink-0"
            title="Dismiss"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </aside>
      )}

      {/* Mobile & Tablet Workspace Switcher (< 1024px) */}
      <nav
        aria-label="Workspace panels"
        className="lg:hidden h-8 shrink-0 studio-panel border-b border-white/[0.08] px-1.5 flex items-center gap-1 overflow-x-auto no-scrollbar"
      >
        <button
          type="button"
          onClick={() => setMobilePane('preview')}
          className={`flex-1 h-6 px-2 rounded-md text-[10.5px] font-medium flex items-center justify-center gap-1 border transition-colors whitespace-nowrap shrink-0 ${
            mobilePane === 'preview'
              ? 'bg-[#1A2130] text-sky-100 border-sky-400/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
              : 'bg-[#090C13] text-slate-400 hover:text-white border-white/[0.07]'
          }`}
        >
          <Monitor className="w-3 h-3 text-sky-400 shrink-0" />
          <span>Canvas &amp; Timeline</span>
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('media')}
          className={`flex-1 h-6 px-2 rounded-md text-[10.5px] font-medium flex items-center justify-center gap-1 border transition-colors whitespace-nowrap shrink-0 ${
            mobilePane === 'media'
              ? 'bg-[#1A2130] text-sky-100 border-sky-400/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
              : 'bg-[#090C13] text-slate-400 hover:text-white border-white/[0.07]'
          }`}
        >
          <FolderOpen className="w-3 h-3 text-violet-300 shrink-0" />
          <span>Media &amp; FX</span>
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('inspector')}
          className={`flex-1 h-6 px-2 rounded-md text-[10.5px] font-medium flex items-center justify-center gap-1 border transition-colors whitespace-nowrap shrink-0 ${
            mobilePane === 'inspector'
              ? 'bg-[#1A2130] text-sky-100 border-sky-400/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
              : 'bg-[#090C13] text-slate-400 hover:text-white border-white/[0.07]'
          }`}
        >
          <Sliders className="w-3 h-3 text-emerald-300 shrink-0" />
          <span>Inspector</span>
          {selectedClips.length > 0 && (
            <span className="px-1 py-0.2 text-[9.5px] font-mono rounded bg-sky-500/25 text-sky-200 border border-sky-400/40 leading-none">
              {selectedClips.length}
            </span>
          )}
        </button>
      </nav>

      {/* Main 3-Pane Studio Workspace (3 columns on lg+, focused tab panes below lg) */}
      <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden">
        <div
          className={
            mobilePane === 'media'
              ? 'flex flex-1 lg:flex-none min-w-0 min-h-0 h-full'
              : 'hidden lg:flex min-w-0 min-h-0 h-full'
          }
        >
          <MediaBin
          assets={assets}
          customFonts={customFonts}
          customMasks={customMasks}
          downloadedTransitionIds={downloadedTransitionIds}
          downloadedEffectKeys={downloadedEffectKeys}
          hasSelectedClip={selectedClips.some((c) => !isAudioTrack(c.track))}
          hasSelectedVisualClip={selectedClips.some((c) => isVisualPayloadClip(c))}
          hasRenderableClips={clips.some((c) => !isAudioTrack(c.track))}
          onImportFiles={handleImportFiles}
          onImportStockFile={handleImportStockFile}
          onImportFonts={handleImportFonts}
          onOpenAutoFonts={() => setIsFontLibraryOpen(true)}
          onOpenCustomMaskModal={() => setIsCustomMaskModalOpen(true)}
          onOpenProperties={setPropertiesTarget}
          onDownloadTransition={handleDownloadTransition}
          onDownloadAllTransitions={handleDownloadAllTransitions}
          onApplyTransition={handleApplyTransition}
          onQuickAddTransition={handleQuickAddTransition}
          onApplyTransitionToAll={handleApplyTransitionToAll}
          timelineImageCount={timelineImageCount}
          timelineVideoCount={timelineVideoCount}
          onAutoProStyleImages={() => handleAutoProStyleMedia('image')}
          onAutoProStyleVideos={() => handleAutoProStyleMedia('video')}
          onDownloadEffectItem={handleDownloadEffectItem}
          onDownloadAllEffects={handleDownloadAllEffects}
          onDownloadAllFrames={handleDownloadAllFrames}
          onDownloadAllMasks={handleDownloadAllMasks}
          onDownloadAllAnimations={handleDownloadAllAnimations}
          onDownloadAllCaptionPresets={handleDownloadAllCaptionPresets}
          onDownloadAllPacks={handleDownloadAllPacks}
          onApplyVisualEffect={handleApplyVisualEffect}
          onAddFxAsLayer={(fxId) => handleAddFxAsLayer(fxId)}
          onApplyFramePreset={handleApplyFramePreset}
          onApplyMaskPreset={handleApplyMaskPreset}
          onApplyCustomMask={handleApplyCustomMask}
          onApplyAnimationPreset={handleApplyAnimationPreset}
          onAddAnimationAsLayer={(animId, cat) => handleAddAnimationAsLayer(animId, cat)}
          onAddAssetToTimeline={(asset) => handleAddAssetToTimeline(asset)}
          onAddAssetsToTimeline={(batch) => handleAddAssetsSerialToTimeline(batch)}
          onCreateCompoundFromAssets={(batch) => handleCreateCompoundFromAssets(batch)}
          onAddTitleTemplate={handleAddTitleTemplate}
          onAddSticker={(preset) => handleAddSticker(preset)}
          onAddSfxToTimeline={(presetId) => void handleAddSfxToTimeline(presetId)}
          onAddMusicToTimeline={(presetId, dur) => void handleAddMusicToTimeline(presetId, dur)}
          onDownloadAllTitleTemplates={handleDownloadAllTitleTemplates}
          customTitleTemplates={customTitleTemplates}
          onSaveCustomTitleTemplate={handleSaveCustomTitleTemplate}
          onDeleteCustomTitleTemplate={handleDeleteCustomTitleTemplate}
          captionCount={captionCount}
          defaultCaptionConfig={defaultCaptionConfig}
          autoSyncCaptions={autoSyncCaptions}
          onChangeAutoSyncCaptions={setAutoSyncCaptions}
          onChangeDefaultCaptionConfig={handleChangeDefaultCaptionConfig}
          onApplyCaptionStyleToAll={handleApplyCaptionStyleToAll}
          onGenerateCaptions={handleGenerateCaptions}
          onAutoDetectAudioCaptions={handleAutoDetectAudioCaptions}
          onOfflineWhisperCaptions={handleOfflineWhisperCaptions}
          onOfflineSyncAudioCaptions={handleOfflineSyncAudioCaptions}
          onTranslateCaptions={handleTranslateCaptions}
          isAutoCaptionLoading={isAutoCaptionLoading}
          autoCaptionStatus={autoCaptionStatus}
          onDismissAutoCaptionStatus={() => setAutoCaptionStatus(null)}
          onExportCaptionsSrt={handleExportCaptionsSrt}
          onExportCaptionsVtt={handleExportCaptionsVtt}
          onExportCaptionsAss={handleExportCaptionsAss}
          onExportCaptionsTxt={handleExportCaptionsTxt}
          onClearCaptions={handleClearCaptions}
          captionClips={captionClips}
          currentTime={currentTime}
          onSeek={handleSeek}
          onUpdateCaptionText={handleUpdateCaptionCueText}
          onDeleteCaptionCue={handleDeleteCaptionCue}
          onOpenCaptionStudio={() => setIsCaptionStudioOpen(true)}
          onOpenTextStudio={(seed) => {
            setTextStudioSeed(seed ?? TEXT_STUDIO_PRESETS[0]);
            setIsTextStudioOpen(true);
          }}
          isImporting={isImporting}
          defaultImageDuration={defaultImageDuration}
          onChangeDefaultImageDuration={handleChangeDefaultImageDuration}
          onDeleteAsset={handleDeleteAsset}
          onPreviewAsset={handlePreviewAsset}
          onPreviewItem={handlePreviewItem}
          width={panelSizes.mediaWidth}
        />
        </div>

        {/* Vertical Resize Handle: MediaBin <-> Preview */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize media panel"
          onPointerDown={(e) => startResize('media', e)}
          onDoubleClick={() => setPanelSizes((p) => ({ ...p, mediaWidth: 256 }))}
          title="Drag to resize media library (double-click to reset)"
          className="hidden lg:flex w-2 -mx-1 z-20 cursor-col-resize shrink-0 items-center justify-center group"
        >
          <div
            className={`w-[2px] h-full transition-colors ${
              activeResizer === 'media'
                ? 'bg-gradient-to-b from-cyan-400 via-purple-500 to-pink-500'
                : 'bg-transparent group-hover:bg-gradient-to-b group-hover:from-cyan-400 group-hover:via-purple-500 group-hover:to-pink-500'
            }`}
          />
        </div>

        <div
          className={
            mobilePane === 'preview'
              ? 'flex flex-1 min-w-0 min-h-0 h-full'
              : 'hidden lg:flex flex-1 min-w-0 min-h-0 h-full'
          }
        >
        <PreviewCanvas
          aspectRatio={aspectRatio}
          fps={fps}
          currentTime={currentTime}
          subscribePlaybackTime={subscribePlaybackTime}
          totalDuration={totalDuration}
          isPlaying={isPlaying}
          isMuted={isMuted}
          previewVolume={previewVolume}
          previewScale={previewScale}
          clips={clips}
          assets={allAssets}
          mediaMap={mediaMapRef.current}
          selectedClipId={primarySelectedClipId}
          sourcePreviewItem={sourcePreviewItem}
          onCloseSourcePreview={() => setSourcePreviewItem(null)}
          onAddSourceAssetToTimeline={(asset) => handleAddAssetToTimeline(asset)}
          onAddSourcePreviewItem={handleAddSourcePreviewItem}
          onTogglePlay={handleTogglePlay}
          onSeek={handleSeek}
          onToggleMute={handleToggleMute}
          loopEnabled={loopEnabled}
          onToggleLoop={() => setLoopEnabled((v) => !v)}
          workAreaIn={workAreaIn}
          workAreaOut={workAreaOut}
          shuttleSpeed={shuttleSpeed}
          getAudioPeakLevel={getAudioPeakLevel}
          onCaptureSnapshotPng={handleCaptureSnapshotPng}
          onChangePreviewVolume={handleChangePreviewVolume}
          onTogglePreviewScale={() => setPreviewScale((prev) => (prev === 'auto' ? 'half' : 'auto'))}
          onSelectClip={(id) => setSelectedClipIds(id ? [id] : [])}
          onUpdateClipPosition={(id, x, y) => {
            const movedClip = clipsRef.current.find((c) => c.id === id);
            if (movedClip?.textConfig?.isCaption) {
              handleUpdateClip(
                id,
                {
                  x,
                  y,
                  textConfig: {
                    ...movedClip.textConfig,
                    captionPosition: 'custom',
                    captionX: x,
                    captionY: y,
                  },
                },
                false
              );
            } else {
              handleUpdateClip(id, { x, y }, false);
            }
          }}
          onUpdateClipScale={(id, scale, isCaption) => {
            const clamped = clamp(scale, isCaption ? 15 : 10, 500);
            if (isCaption && autoSyncCaptions) {
              setDefaultCaptionConfig((prev) => ({ ...prev, captionScale: clamped }));
              commitClips(
                (prev) =>
                  prev.map((c) =>
                    !isAudioTrack(c.track) &&
                    c.textConfig?.isCaption &&
                    !getTrackControl(trackSettingsRef.current, c.track).locked
                      ? {
                          ...c,
                          scale: clamped,
                          textConfig: { ...c.textConfig, captionScale: clamped },
                        }
                      : c
                  ),
                false
              );
            } else {
              commitClips(
                (prev) =>
                  prev.map((c) =>
                    c.id === id && !getTrackControl(trackSettingsRef.current, c.track).locked
                      ? {
                          ...c,
                          scale: clamped,
                          ...(c.textConfig?.isCaption
                            ? { textConfig: { ...c.textConfig, captionScale: clamped } }
                            : {}),
                        }
                      : c
                  ),
                false
              );
            }
          }}
          onUpdateTextFontSize={(id, fontSize) => {
            const resizedClip = clipsRef.current.find((c) => c.id === id);
            if (resizedClip?.textConfig) {
              handleUpdateClip(
                id,
                {
                  textConfig: { ...resizedClip.textConfig, fontSize },
                },
                false
              );
            }
          }}
          onUpdateStickerSize={handleUpdateStickerSize}
          onUpdateClipPatch={handleUpdateClip}
          canvasEditMode={canvasEditMode}
          onChangeCanvasEditMode={setCanvasEditMode}
          onOpenProperties={setPropertiesTarget}
          trackSettings={effectiveTrackMasks.effectiveTrackSettings}
          trackOrder={trackOrder}
          fontRevision={customFonts.length}
          mediaRevision={mediaLoadTick}
        />
        </div>

        {/* Vertical Resize Handle: Preview <-> Inspector */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize inspector panel"
          onPointerDown={(e) => startResize('inspector', e)}
          onDoubleClick={() => setPanelSizes((p) => ({ ...p, inspectorWidth: 288 }))}
          title="Drag to resize inspector (double-click to reset)"
          className="hidden lg:flex w-2 -mx-1 z-20 cursor-col-resize shrink-0 items-center justify-center group"
        >
          <div
            className={`w-[2px] h-full transition-colors ${
              activeResizer === 'inspector'
                ? 'bg-sky-400'
                : 'bg-transparent group-hover:bg-sky-400/75'
            }`}
          />
        </div>

        <div
          className={
            mobilePane === 'inspector'
              ? 'flex flex-1 lg:flex-none min-w-0 min-h-0 h-full'
              : 'hidden lg:flex min-w-0 min-h-0 h-full'
          }
        >
        <Inspector
          projectName={projectName}
          onChangeProjectName={setProjectName}
          aspectRatio={aspectRatio}
          onChangeAspectRatio={handleChangeAspectRatio}
          fps={fps}
          onChangeFps={setFps}
          totalDuration={totalDuration}
          clipCount={clips.length}
          currentTime={currentTime}
          onSeek={handleSeek}
          selectedClips={selectedClips}
          selectedAsset={selectedAsset}
          customFonts={customFonts}
          customMasks={customMasks}
          downloadedTransitionIds={downloadedTransitionIds}
          downloadedEffectKeys={downloadedEffectKeys}
          onImportFonts={handleImportFonts}
          onOpenAutoFonts={() => setIsFontLibraryOpen(true)}
          onOpenCustomMaskModal={() => setIsCustomMaskModalOpen(true)}
          onApplyCustomMask={handleApplyCustomMask}
          onUpdateClip={handleUpdateClip}
          onBatchUpdateSelected={handleBatchUpdateSelected}
          onApplyCaptionStyleToAll={handleApplyCaptionStyleToAll}
          onDuplicateSelected={handleDuplicateSelected}
          onDeleteSelected={handleDeleteSelected}
          onClearSelection={() => setSelectedClipIds([])}
          adjacentPrevClip={adjacentPrevClip}
          adjacentNextClip={adjacentNextClip}
          onApplySeamTransition={handleApplySeamTransition}
          onApplyTransitionToAll={handleApplyTransitionToAll}
          onApplyBgFillToAll={handleApplyBgFillToAll}
          onAutoFocusClip={handleAutoFocusClip}
          onAutoFocusAllClips={handleAutoFocusAllClips}
          onApplySpeedRamp={handleApplySpeedRamp}
          onFreezeFrame={handleFreezeFrameAtPlayhead}
          onCopyClipStyle={handleCopyClipStyle}
          onPasteClipStyle={handlePasteClipStyle}
          hasCopiedStyle={Boolean(copiedClipStyle)}
          onAutoEnhanceColor={handleAutoEnhanceColor}
          onNormalizeAudio={(ids) => void handleNormalizeAudio(ids)}
          onGroupSelected={handleGroupSelected}
          onUngroupSelected={handleUngroupSelected}
          onCreateCompound={() => handleCreateCompoundClip()}
          onDecomposeCompound={() => handleDecomposeCompoundClip()}
          onSaveCompoundToBin={() => handleSaveCompoundClipToBin()}
          timelineImageCount={timelineImageCount}
          timelineVideoCount={timelineVideoCount}
          onAutoProStyleImages={() => handleAutoProStyleMedia('image')}
          onAutoProStyleVideos={() => handleAutoProStyleMedia('video')}
          onSetBatchDuration={handleSetBatchDuration}
          externalToolFocus={inspectorToolFocus}
          canvasEditMode={canvasEditMode}
          onChangeCanvasEditMode={setCanvasEditMode}
          width={panelSizes.inspectorWidth}
        />
        </div>
      </div>

      {/* Horizontal Resize Handle: Workspace <-> Timeline */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize timeline panel"
        onPointerDown={(e) => startResize('timeline', e)}
        onDoubleClick={() => setPanelSizes((p) => ({ ...p, timelineHeight: 256 }))}
        title="Drag to resize timeline (double-click to reset)"
        className="hidden lg:flex h-2.5 -my-1 z-20 cursor-row-resize shrink-0 items-center justify-center relative group"
      >
        <div
          className={`h-[2px] w-full transition-colors ${
            activeResizer === 'timeline'
              ? 'bg-gradient-to-r from-cyan-400 via-purple-500 to-pink-500'
              : 'bg-white/[0.04] group-hover:bg-gradient-to-r group-hover:from-cyan-400 group-hover:via-purple-500 group-hover:to-pink-500'
          }`}
        />
        <span
          aria-hidden="true"
          className={`absolute h-[3px] w-10 rounded-full transition-all ${
            activeResizer === 'timeline'
              ? 'bg-cyan-300 shadow-[0_0_8px_rgba(34,211,238,0.85)]'
              : 'bg-white/20 group-hover:bg-cyan-300 group-hover:w-14'
          }`}
        />
      </div>

      {/* Bottom Multi-Track Timeline */}
      <div className={mobilePane === 'preview' ? 'shrink-0' : 'hidden lg:block shrink-0'}>
      <Timeline
        clips={clips}
        assets={allAssets}
        currentTime={currentTime}
        subscribePlaybackTime={subscribePlaybackTime}
        totalDuration={totalDuration}
        isPlaying={isPlaying}
        selectedClipIds={selectedClipIds}
        onChangeSelection={(ids) => {
          setSelectedTrackId(null);
          selectedTrackIdRef.current = null;
          setSelectedClipIds(expandSelectionWithGroups(ids, clipsRef.current));
        }}
        onSelectAll={handleSelectAllTimeline}
        onSeek={handleSeek}
        onMoveClips={handleMoveClips}
        onTrimClip={(id, startTime, duration, sourceOffset, record) =>
          handleUpdateClip(id, { startTime, duration, sourceOffset }, record)
        }
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onDuplicateSelected={handleDuplicateSelected}
        onDeleteSelected={handleDeleteSelected}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onAddQuickText={() => {
          setTextStudioSeed(TEXT_STUDIO_PRESETS[0]);
          setIsTextStudioOpen(true);
        }}
        onOpenCaptions={() => setIsCaptionStudioOpen(true)}
        onOpenAutoSyncCmd={() => setIsAutoSyncCmdOpen(true)}
        onFocusInspectorTool={handleFocusInspectorTool}
        onOpenMaskModal={() => setIsCustomMaskModalOpen(true)}
        onOpenFonts={() => setIsFontLibraryOpen(true)}
        onOpenExport={() => setIsExportOpen(true)}
        onSyncImagesToVoice={handleAutoSyncImagesToVoice}
        timelineImageCount={timelineImageCount}
        timelineVideoCount={timelineVideoCount}
        onAutoProStyleImages={() => handleAutoProStyleMedia('image')}
        onAutoProStyleVideos={() => handleAutoProStyleMedia('video')}
        onDropAssetsAtTime={(assetIds, dropTime, targetTrackId) => {
          const found = assetIds
            .map((id) => allAssets.find((a) => a.id === id))
            .filter((a): a is MediaAsset => Boolean(a));
          handleAddAssetsSerialToTimeline(found, dropTime, targetTrackId);
        }}
        onDropFilesAtTime={(files, dropTime, targetTrackId) => {
          void importFilesToLibrary(files).then((imported) => {
            if (imported.length > 0) {
              handleAddAssetsSerialToTimeline(imported, dropTime, targetTrackId);
            }
          });
        }}
        onDropStickerAtTime={handleDropStickerAtTime}
        onDropSfxAtTime={handleDropSfxAtTime}
        onDropTitleAtTime={(payload, dropTime, targetTrackId) => {
          handleAddTitleTemplate(
            payload.name,
            payload.config,
            payload.x ?? 0,
            payload.y ?? 0,
            payload.duration ?? 3.0,
            targetTrackId,
            dropTime
          );
        }}
        onDropMusicAtTime={(presetId, duration, dropTime, targetTrackId) => {
          void handleAddMusicToTimeline(presetId, duration, dropTime, targetTrackId);
        }}
        onDropTransitionOnClip={(clipId, transitionType) => {
          const preset = TRANSITIONS_CATALOG.find((t) => t.id === transitionType);
          handleUpdateClip(clipId, {
            transitionIn: transitionType,
            transitionInDuration: preset?.defaultDuration ?? 0.5,
          });
          setSelectedClipIds([clipId]);
        }}
        onDropEffectOnClip={(clipId, fxPreset) => {
          const targetClip = clipsRef.current.find((c) => c.id === clipId);
          handleUpdateClip(
            clipId,
            buildVisualEffectClipPatch(fxPreset, targetClip, {
              fxIntensity: fxPreset === 'none' ? 0 : 75,
            })
          );
          setSelectedClipIds([clipId]);
        }}
        onDropFrameOnClip={(clipId, framePreset) => {
          const info = FRAME_PRESETS.find((f) => f.id === framePreset);
          handleUpdateClip(clipId, {
            framePreset,
            frameColor: info?.defaultColor ?? '#38BDF8',
            frameThickness: 50,
          });
          setSelectedClipIds([clipId]);
        }}
        onDropMaskOnClip={(clipId, maskShape, customMaskId) => {
          if (maskShape === 'custom' && customMaskId) {
            const found = customMasks.find((m) => m.id === customMaskId);
            if (found) {
              handleUpdateClip(clipId, {
                maskShape: 'custom',
                customMaskId: found.id,
                customMaskDataUrl: found.dataUrl,
                maskCenterX: 0,
                maskCenterY: 0,
                maskWidth: 75,
                maskHeight: 75,
                maskFeather: 2,
              });
              setSelectedClipIds([clipId]);
            }
          } else {
            handleUpdateClip(clipId, {
              maskShape,
              customMaskId: undefined,
              customMaskDataUrl: undefined,
              maskCenterX: 0,
              maskCenterY: 0,
              maskWidth: 65,
              maskHeight: 65,
              maskFeather: 4,
            });
            setSelectedClipIds([clipId]);
          }
        }}
        onDropAnimationOnClip={(clipId, animationId) => {
          const preset = ANIMATION_PRESETS.find((a) => a.id === animationId);
          const category = preset?.category ?? 'In';
          const dur = preset?.defaultDuration ?? 0.5;
          if (animationId === 'none') {
            handleUpdateClip(clipId, {
              animationIn: 'none',
              animationOut: 'none',
              animationCombo: 'none',
            });
          } else if (category === 'Out') {
            handleUpdateClip(clipId, {
              animationOut: animationId,
              animationOutDuration: dur,
            });
          } else if (category === 'Combo') {
            if (animationId === 'pan-zoom') {
              const target = clipsRef.current.find((c) => c.id === clipId);
              if (target && isVisualPayloadClip(target)) {
                handleUpdateClip(clipId, {
                  ...buildPanZoomClipPatch(target),
                  animationCombo: 'pan-zoom',
                });
              } else {
                handleUpdateClip(clipId, { animationCombo: 'pan-zoom' });
              }
            } else {
              handleUpdateClip(clipId, {
                animationCombo: animationId,
              });
            }
          } else {
            handleUpdateClip(clipId, {
              animationIn: animationId,
              animationInDuration: dur,
            });
          }
          setSelectedClipIds([clipId]);
        }}
        onDropFxAsLayer={(fxPreset, dropTime, targetTrackId) => {
          handleAddFxAsLayer(fxPreset, dropTime, targetTrackId);
        }}
        onDropAnimationAsLayer={(animId, dropTime, targetTrackId) => {
          handleAddAnimationAsLayer(animId, undefined, dropTime, targetTrackId);
        }}
        onOpenProperties={setPropertiesTarget}
        snapEnabled={snapEnabled}
        onChangeSnapEnabled={setSnapEnabled}
        pixelsPerSecond={timelineZoom}
        onChangePixelsPerSecond={setTimelineZoom}
        trackSettings={trackSettings}
        extraTrackIds={extraTrackIds}
        trackOrder={trackOrder}
        onAddTrack={handleAddTrack}
        onRemoveEmptyTrack={handleRemoveEmptyTrack}
        onToggleTrackLock={handleToggleTrackLock}
        onToggleTrackHide={handleToggleTrackHide}
        onToggleTrackMute={handleToggleTrackMute}
        onToggleTrackSolo={handleToggleTrackSolo}
        selectedTrackId={selectedTrackId}
        onSelectTrack={handleSelectTrack}
        onDuplicateTrack={handleDuplicateTrack}
        onReorderTrack={handleReorderTrack}
        onMoveClipsToNewTrack={handleMoveClipsToNewTrack}
        downloadedTransitionIds={downloadedTransitionIds}
        onApplySeamTransition={handleApplySeamTransition}
        onApplyTransitionToAll={handleApplyTransitionToAll}
        onResizeTransition={handleResizeTransition}
        onChangeClipVolume={handleChangeClipVolume}
        onChangeTrackVolume={handleChangeTrackVolume}
        onSetBatchDuration={handleSetBatchDuration}
        onExtractAudio={() => void handleExtractAudioFromClips()}
        isExtractingAudio={isExtractingAudio}
        onCreateCompound={() => handleCreateCompoundClip()}
        onDecomposeCompound={() => handleDecomposeCompoundClip()}
        onSaveCompoundToBin={() => handleSaveCompoundClipToBin()}
        onExtendClipToPlayhead={handleExtendClipToPlayhead}
        prerenderStatus={prerenderStatus}
        onManualRender={handleManualRender}
        markers={markers}
        onAddMarker={handleAddMarker}
        onDeleteMarker={handleDeleteMarker}
        onJumpMarker={handleJumpMarker}
        onFreezeFrame={handleFreezeFrameAtPlayhead}
        onAutoCutSilence={() => void handleAutoCutSilence()}
        onDetectBeatMarkers={() => void handleDetectBeatMarkers()}
        isDetectingSilenceOrBeats={isDetectingSilenceOrBeats}
        onRippleDeleteSelected={handleRippleDeleteSelected}
        isRecordingVoiceover={isRecordingVoiceover}
        voiceoverRecordSeconds={voiceoverRecordSeconds}
        onToggleVoiceoverRecord={() => void handleToggleVoiceoverRecord()}
        workAreaIn={workAreaIn}
        workAreaOut={workAreaOut}
        onCloseAllGaps={handleCloseAllGaps}
        height={panelSizes.timelineHeight}
        isTimelineExpanded={panelSizes.timelineHeight >= 340}
        onToggleTimelineExpand={() => {
          const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
          const minPreviewH = Math.min(220, Math.max(150, Math.floor(vh * 0.28)));
          const expandedH = Math.round(clamp(Math.floor(vh * 0.44), 340, Math.max(340, vh - minPreviewH - 56)));
          setPanelSizes((p) => {
            if (p.timelineHeight >= 340) {
              const restore = prevTimelineHeightRef.current < 340 ? prevTimelineHeightRef.current : 256;
              return { ...p, timelineHeight: restore };
            }
            prevTimelineHeightRef.current = p.timelineHeight;
            return { ...p, timelineHeight: expandedH };
          });
        }}
      />
      </div>

      <FamousFontsModal
        isOpen={isFontLibraryOpen}
        onClose={() => setIsFontLibraryOpen(false)}
        customFonts={customFonts}
        hasSelectedTitle={selectedClips.some((c) => !isAudioTrack(c.track) && Boolean(c.textConfig))}
        onDownloadAutoFont={handleDownloadAutoFont}
        onImportFonts={handleImportFonts}
        onRemoveCustomFont={handleRemoveCustomFont}
        onUseFont={(family) => {
          const selectedTitleIds = selectedClips
            .filter(
              (c) =>
                !isAudioTrack(c.track) &&
                Boolean(c.textConfig) &&
                !getTrackControl(trackSettingsRef.current, c.track).locked
            )
            .map((c) => c.id);
          if (selectedTitleIds.length > 0) {
            const idSet = new Set(selectedTitleIds);
            commitClips((prev) =>
              prev.map((c) =>
                idSet.has(c.id) && c.textConfig
                  ? { ...c, textConfig: { ...c.textConfig, fontFamily: family } }
                  : c
              )
            );
          } else {
            handleAddTitleTemplate(family, {
              text: family,
              fontFamily: family,
              fontSize: 72,
              fontWeight: 700,
              color: '#FFFFFF',
              align: 'center',
              hasScrim: false,
              scrimOpacity: 60,
              animation: 'slide-up',
            });
          }
        }}
      />

      <CustomMaskModal
        isOpen={isCustomMaskModalOpen}
        hasSelectedVisualClip={selectedClips.some((c) => isVisualPayloadClip(c))}
        onClose={() => setIsCustomMaskModalOpen(false)}
        onSaveCustomMask={handleSaveCustomMask}
      />

      <PropertiesModal
        target={propertiesTarget}
        onClose={() => setPropertiesTarget(null)}
        assets={assets}
        clips={clips}
        selectedClips={selectedClips}
        customFonts={customFonts}
        customMasks={customMasks}
        downloadedTransitionIds={downloadedTransitionIds}
        downloadedEffectKeys={downloadedEffectKeys}
        aspectRatio={aspectRatio}
        fps={fps}
        projectName={projectName}
        currentTime={currentTime}
        totalDuration={totalDuration}
        snapEnabled={snapEnabled}
        timelineZoom={timelineZoom}
        isPlaying={isPlaying}
        isMuted={isMuted}
        previewVolume={previewVolume}
        previewScale={previewScale}
        hasSavedOnce={hasSavedOnce}
        savedFileName={savedFileName}
        onUpdateAsset={handleUpdateAsset}
        onSyncAssetToClips={handleSyncAssetToClips}
        onAddAssetToTimeline={(asset) => handleAddAssetToTimeline(asset)}
        onDeleteAsset={handleDeleteAsset}
        onUpdateClip={handleUpdateClip}
        onDuplicateClip={handleDuplicateSingleClip}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onDeleteClip={handleDeleteSingleClip}
        onApplyEffectWithSettings={handleApplyEffectWithSettings}
        onApplyFrameWithSettings={handleApplyFrameWithSettings}
        onApplyMaskWithSettings={handleApplyMaskWithSettings}
        onApplyTransitionWithSettings={handleApplyTransitionWithSettings}
        onApplyTransitionToAll={handleApplyTransitionToAll}
        onApplyAnimationWithSettings={handleApplyAnimationWithSettings}
        onDownloadEffectItem={handleDownloadEffectItem}
        onDownloadTransition={handleDownloadTransition}
        onAddTitleTemplate={handleAddTitleTemplate}
        defaultCaptionConfig={defaultCaptionConfig}
        onChangeDefaultCaptionConfig={handleChangeDefaultCaptionConfig}
        onApplyCaptionStyleToAll={handleApplyCaptionStyleToAll}
        onChangeAspectRatio={handleChangeAspectRatio}
        onChangeFps={setFps}
        onChangeProjectName={setProjectName}
        onChangeSnapEnabled={setSnapEnabled}
        onChangeTimelineZoom={setTimelineZoom}
        onChangePreviewVolume={handleChangePreviewVolume}
        onTriggerToolAction={handleTriggerToolAction}
      />

      <ExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        projectId={activeProjectId ?? undefined}
        projectName={projectName}
        aspectRatio={aspectRatio}
        defaultFps={fps}
        clips={clips}
        assets={allAssets}
        totalDuration={totalDuration}
        trackSettings={effectiveTrackMasks.effectiveTrackSettings}
        trackOrder={trackOrder}
        markers={markers}
        workAreaIn={workAreaIn}
        workAreaOut={workAreaOut}
        onRenderingChange={setIsExportRendering}
        prerenderStatus={prerenderStatus}
        onManualRender={handleManualRender}
        resumeJob={pendingExportResume}
        onResumeConsumed={() => setPendingExportResume(null)}
      />

      <SaveLocationModal
        isOpen={isSaveLocationOpen}
        mode={saveModalMode}
        projectName={projectName}
        defaultFileName={defaultSaveFileName}
        defaultFolderPath={savedFolderPath ?? undefined}
        mediaCount={assets.filter((a) => a.type !== 'motion' && a.id !== 'sample_ambient_audio').length}
        hasLinkedSystemFolder={Boolean(projectDirHandleRef.current)}
        onClose={() => setIsSaveLocationOpen(false)}
        onSaveProjectFolder={handleSaveProjectFolder}
        onDownloadProjectJson={(fileName) => void handleDownloadProjectJson(fileName)}
      />

      <CaptionStudioModal
        isOpen={isCaptionStudioOpen}
        onClose={() => setIsCaptionStudioOpen(false)}
        captionCount={captionCount}
        customFonts={customFonts}
        downloadedEffectKeys={downloadedEffectKeys}
        onDownloadEffectItem={handleDownloadEffectItem}
        onDownloadAllCaptionPresets={handleDownloadAllCaptionPresets}
        defaultCaptionConfig={defaultCaptionConfig}
        autoSyncCaptions={autoSyncCaptions}
        onChangeAutoSyncCaptions={setAutoSyncCaptions}
        onChangeDefaultCaptionConfig={handleChangeDefaultCaptionConfig}
        onApplyCaptionStyleToAll={handleApplyCaptionStyleToAll}
        onGenerateCaptions={handleGenerateCaptions}
        onAddSingleCaptionCue={handleAddSingleCaptionCue}
        onAutoDetectAudioCaptions={handleAutoDetectAudioCaptions}
        onOfflineWhisperCaptions={handleOfflineWhisperCaptions}
        onOfflineSyncAudioCaptions={handleOfflineSyncAudioCaptions}
        onConvertTextScriptToCaptions={handleConvertTextScriptToCaptions}
        onTranslateCaptions={handleTranslateCaptions}
        isAutoCaptionLoading={isAutoCaptionLoading}
        autoCaptionStatus={autoCaptionStatus}
        onDismissAutoCaptionStatus={() => setAutoCaptionStatus(null)}
        onExportCaptionsSrt={handleExportCaptionsSrt}
        onExportCaptionsVtt={handleExportCaptionsVtt}
        onExportCaptionsAss={handleExportCaptionsAss}
        onExportCaptionsTxt={handleExportCaptionsTxt}
        onClearCaptions={handleClearCaptions}
        captionClips={captionClips}
        currentTime={currentTime}
        onSeek={handleSeek}
        onUpdateCaptionText={handleUpdateCaptionCueText}
        onDeleteCaptionCue={handleDeleteCaptionCue}
        onRemoveCaptionGaps={handleRemoveCaptionGaps}
        onOpenAutoFonts={() => setIsFontLibraryOpen(true)}
      />

      <AutoSyncCommandModal
        isOpen={isAutoSyncCmdOpen}
        onClose={() => setIsAutoSyncCmdOpen(false)}
        playheadTime={currentTime}
        existingClipCount={clips.length}
        onExecuteAutoSync={handleExecuteAutoSyncFromFolder}
      />

      <TextStudioModal
        isOpen={isTextStudioOpen}
        onClose={() => setIsTextStudioOpen(false)}
        initialSeed={textStudioSeed}
        currentTime={currentTime}
        customFonts={customFonts}
        availableTitleTracks={getOrderedTracks(clips, extraTrackIds, trackSettings, trackOrder)
          .filter((t) => t.kind !== 'A')
          .map((t) => t.id)}
        selectedTextClip={
          selectedClips.find((c) => !isAudioTrack(c.track) && Boolean(c.textConfig)) ?? null
        }
        onOpenAutoFonts={() => setIsFontLibraryOpen(true)}
        onInsertAdvancedText={handleInsertAdvancedText}
        onUpdateSelectedTextClip={(id, patch) => handleUpdateClip(id, patch, true)}
        onSaveAsTemplate={handleSaveCustomTitleTemplate}
        onRescaleAllText={(nextScale, nextFontSize) => {
          const clampedScale = clamp(nextScale, 10, 600);
          commitClips((prev) =>
            prev.map((c) => {
              if (
                isAudioTrack(c.track) ||
                !c.textConfig ||
                c.textConfig.isCaption ||
                getTrackControl(trackSettingsRef.current, c.track).locked
              ) {
                return c;
              }
              return {
                ...c,
                scale: clampedScale,
                textConfig:
                  nextFontSize !== undefined
                    ? { ...c.textConfig, fontSize: clamp(nextFontSize, 4, 600) }
                    : c.textConfig,
              };
            })
          );
        }}
      />

      {isClearConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
          <div className="animate-fc-modal-pop w-full max-w-sm studio-panel border border-white/[0.12] rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-white/[0.08]">
              <h2 className="font-display text-sm font-semibold text-white">
                Clear Current Timeline?
              </h2>
            </div>
            <div className="p-5 space-y-2">
              <p className="text-xs text-slate-200 leading-relaxed">
                This will clear the timeline clips in the editor workspace.
              </p>
              <p className="text-[11px] text-emerald-300/90 leading-relaxed">
                A safety snapshot of your current timeline will be saved in your Backup Folder automatically before clearing.
              </p>
            </div>
            <div className="px-4 py-2.5 border-t border-white/[0.08] bg-[#0B0E16] flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setIsClearConfirmOpen(false)}
                className="glow-btn px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white rounded-md whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeClearProject()}
                className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-md whitespace-nowrap"
              >
                Backup &amp; Clear
              </button>
            </div>
          </div>
        </div>
      )}

      <CommandPaletteModal
        open={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        actions={
          [
            {
              id: 'play-pause',
              label: isPlaying ? 'Pause Playback' : 'Play Sequence',
              category: 'View',
              shortcut: 'Space',
              onRun: handleTogglePlay,
            },
            {
              id: 'shuttle-ff',
              label: 'Shuttle Fast-Forward (1×–4×)',
              category: 'View',
              shortcut: 'L',
              onRun: handleShuttleForward,
            },
            {
              id: 'shuttle-rev',
              label: 'Shuttle Rewind (-1× to -4×)',
              category: 'View',
              shortcut: 'J',
              onRun: handleShuttleReverse,
            },
            {
              id: 'split-selected',
              label: 'Split Clip at Playhead',
              category: 'Edit',
              shortcut: 'S / Ctrl+B',
              onRun: () => handleSplitAtPlayhead(false),
            },
            {
              id: 'split-all',
              label: 'Split ALL Unlocked Tracks at Playhead',
              category: 'Edit',
              shortcut: 'Ctrl+Shift+B',
              onRun: () => handleSplitAtPlayhead(true),
            },
            {
              id: 'split-at-markers',
              label: 'Split Clips at ALL Timeline Markers',
              category: 'Timeline',
              keywords: 'beat sync montage cut markers auto',
              onRun: handleSplitAtAllMarkers,
            },
            {
              id: 'select-forward',
              label: 'Select All Clips Right of Playhead',
              category: 'Timeline',
              shortcut: 'A',
              keywords: 'forward track select shift insert intro',
              onRun: () => handleSelectRelativeToPlayhead('forward'),
            },
            {
              id: 'select-backward',
              label: 'Select All Clips Left of Playhead',
              category: 'Timeline',
              shortcut: 'Shift+A',
              keywords: 'backward track select',
              onRun: () => handleSelectRelativeToPlayhead('backward'),
            },
            {
              id: 'jump-prev-cut',
              label: 'Jump to Previous Cut / Edit Point',
              category: 'View',
              shortcut: 'PgUp',
              onRun: () => handleJumpEditPoint('prev'),
            },
            {
              id: 'jump-next-cut',
              label: 'Jump to Next Cut / Edit Point',
              category: 'View',
              shortcut: 'PgDn',
              onRun: () => handleJumpEditPoint('next'),
            },
            {
              id: 'freeze-frame',
              label: 'Insert Freeze Frame at Playhead',
              category: 'Edit',
              keywords: 'still pause photo hold',
              onRun: handleFreezeFrameAtPlayhead,
            },
            {
              id: 'close-gaps',
              label: 'Close All Timeline Gaps',
              category: 'Timeline',
              keywords: 'ripple tighten remove empty space',
              onRun: handleCloseAllGaps,
            },
            {
              id: 'ripple-delete',
              label: 'Ripple Delete Selected Clips',
              category: 'Timeline',
              shortcut: 'Shift+Del',
              disabled: selectedClipIds.length === 0,
              onRun: handleRippleDeleteSelected,
            },
            {
              id: 'trim-left',
              label: 'Trim Clip Head to Playhead',
              category: 'Edit',
              shortcut: 'Q',
              disabled: selectedClipIds.length === 0,
              onRun: () => handleTrimClipToPlayhead('left'),
            },
            {
              id: 'trim-right',
              label: 'Trim Clip Tail to Playhead',
              category: 'Edit',
              shortcut: 'W',
              disabled: selectedClipIds.length === 0,
              onRun: () => handleTrimClipToPlayhead('right'),
            },
            {
              id: 'group-clips',
              label: 'Group / Link Selected Clips',
              category: 'Timeline',
              shortcut: 'Ctrl+G',
              disabled: selectedClipIds.length < 2,
              onRun: handleGroupSelected,
            },
            {
              id: 'ungroup-clips',
              label: 'Ungroup Selected Clips',
              category: 'Timeline',
              shortcut: 'Ctrl+Shift+G',
              disabled: selectedClipIds.length === 0,
              onRun: handleUngroupSelected,
            },
            {
              id: 'auto-cut-silence',
              label: 'Auto Cut Silence / Pauses',
              category: 'AI / Pro',
              keywords: 'dead air jump cut speech',
              onRun: () => void handleAutoCutSilence(),
            },
            {
              id: 'auto-beat-markers',
              label: 'Auto Detect Music Beat Markers',
              category: 'AI / Pro',
              keywords: 'rhythm tempo sync music',
              onRun: () => void handleDetectBeatMarkers(),
            },
            {
              id: 'add-marker',
              label: 'Add Timeline Marker at Playhead',
              category: 'Timeline',
              shortcut: 'Shift+M',
              onRun: () => handleAddMarker(),
            },
            {
              id: 'zoom-fit',
              label: 'Zoom Timeline to Fit All',
              category: 'View',
              shortcut: 'Shift+Z',
              onRun: () => {
                const approxW = Math.max(360, window.innerWidth - 220);
                setTimelineZoom(clamp(Math.floor(approxW / Math.max(1, totalDuration || 10)), 2, 160));
              },
            },
            {
              id: 'auto-enhance-color',
              label: 'Auto Enhance Color (Selected Clip)',
              category: 'Color',
              keywords: 'exposure brightness contrast saturation balance',
              disabled: !primarySelectedClipId,
              onRun: () => {
                if (primarySelectedClipId) handleAutoEnhanceColor(primarySelectedClipId);
              },
            },
            {
              id: 'normalize-audio',
              label: 'Normalize Audio Loudness (-16 dBFS)',
              category: 'Audio',
              keywords: 'volume level balance peak broadcast',
              disabled: selectedClipIds.length === 0,
              onRun: () => void handleNormalizeAudio(selectedClipIds),
            },
            {
              id: 'auto-fade-audio',
              label: 'Auto-Fade All Audio Clips (0.25s Click-Free)',
              category: 'Audio',
              keywords: 'smooth pop click jump cut fade in out',
              onRun: handleAutoFadeAllAudio,
            },
            {
              id: 'auto-duck-bgm',
              label: 'Auto-Duck All Background Music Under Voice',
              category: 'Audio',
              keywords: 'bgm music lower dip speech podcast',
              onRun: handleAutoDuckAllBgm,
            },
            {
              id: 'eq-podcast',
              label: 'Apply Podcast Voice EQ Preset',
              category: 'Audio',
              keywords: 'mic enhance studio compressor',
              disabled: !primarySelectedClipId,
              onRun: () => {
                if (primarySelectedClipId) handleUpdateClip(primarySelectedClipId, { audioEqPreset: 'podcast' });
              },
            },
            {
              id: 'eq-noise-cut',
              label: 'Apply Voice Clean / Noise Cut EQ',
              category: 'Audio',
              keywords: 'denoise rumble hiss clean',
              disabled: !primarySelectedClipId,
              onRun: () => {
                if (primarySelectedClipId) handleUpdateClip(primarySelectedClipId, { audioEqPreset: 'noise-cut' });
              },
            },
            {
              id: 'copy-style',
              label: 'Copy Clip Style (Color/FX/Transform)',
              category: 'Edit',
              shortcut: 'Ctrl+Shift+C',
              disabled: !primarySelectedClipId,
              onRun: () => {
                if (primarySelectedClipId) handleCopyClipStyle(primarySelectedClipId);
              },
            },
            {
              id: 'paste-style',
              label: 'Paste Clip Style to Selected',
              category: 'Edit',
              shortcut: 'Ctrl+Shift+V',
              disabled: !copiedClipStyle || selectedClipIds.length === 0,
              onRun: handlePasteClipStyle,
            },
            {
              id: 'flip-h',
              label: 'Flip Clip Horizontally (Mirror)',
              category: 'Edit',
              disabled: !primarySelectedClipId,
              onRun: () => {
                if (!primarySelectedClipId) return;
                const c = clipsRef.current.find((x) => x.id === primarySelectedClipId);
                if (c) handleUpdateClip(c.id, { flipH: !c.flipH });
              },
            },
            {
              id: 'flip-v',
              label: 'Flip Clip Vertically',
              category: 'Edit',
              disabled: !primarySelectedClipId,
              onRun: () => {
                if (!primarySelectedClipId) return;
                const c = clipsRef.current.find((x) => x.id === primarySelectedClipId);
                if (c) handleUpdateClip(c.id, { flipV: !c.flipV });
              },
            },
            {
              id: 'toggle-loop',
              label: loopEnabled ? 'Disable Loop Playback' : 'Enable Loop Playback',
              category: 'View',
              onRun: () => setLoopEnabled((v) => !v),
            },
            {
              id: 'snapshot-png',
              label: 'Save Current Frame as PNG Snapshot',
              category: 'Project',
              keywords: 'thumbnail screenshot export frame',
              onRun: handleCaptureSnapshotPng,
            },
            {
              id: 'open-captions',
              label: 'Open Captions Studio',
              category: 'AI / Pro',
              keywords: 'subtitles srt vtt urdu english sync',
              onRun: () => setIsCaptionStudioOpen(true),
            },
            {
              id: 'open-text-studio',
              label: 'Open Text & Lower Third Studio',
              category: 'Edit',
              keywords: 'title social animated template',
              onRun: () => {
                setTextStudioSeed(TEXT_STUDIO_PRESETS[0]);
                setIsTextStudioOpen(true);
              },
            },
            {
              id: 'save-project',
              label: 'Save Project',
              category: 'Project',
              shortcut: 'Ctrl+S',
              onRun: () => void handleSaveProject(),
            },
            {
              id: 'copy-youtube-chapters',
              label: 'Copy YouTube Chapters (from Markers)',
              category: 'Project',
              keywords: 'timestamps youtube description chapters markers',
              onRun: () => {
                const text = formatYouTubeChapters(markersRef.current, totalDuration);
                void navigator.clipboard?.writeText(text).catch(() => {});
                setExtractAudioBanner({
                  kind: 'success',
                  title: 'YouTube Chapters Ready',
                  message: `Copied ${text.split('\n').length} chapter timestamps to clipboard.`,
                });
              },
            },
            {
              id: 'download-srt',
              label: 'Download Subtitles (.SRT)',
              category: 'Project',
              keywords: 'captions subtitles srt export text',
              onRun: () => {
                const { srt, cueCount } = buildSrtFromTimelineClips(clipsRef.current);
                if (cueCount === 0) {
                  setExtractAudioBanner({
                    kind: 'error',
                    title: 'No Captions Found',
                    message: 'Add caption clips to the timeline before exporting .SRT subtitles.',
                  });
                  return;
                }
                const safeBase = (projectName || 'captions').replace(/[^\w\- ]+/g, '').trim() || 'captions';
                triggerBlobDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), `${safeBase}.srt`);
              },
            },
            {
              id: 'create-compound',
              label: 'Create Compound Clip from Selected',
              category: 'Edit',
              keywords: 'nested sequence group bundle compound',
              disabled: selectedClipIds.length === 0,
              onRun: () => handleCreateCompoundClip(),
            },
            {
              id: 'decompose-compound',
              label: 'Decompose Compound Clip',
              category: 'Edit',
              keywords: 'uncompound explode flatten nested',
              disabled: !(
                selectedClipIds.length === 1 &&
                Boolean(clipsRef.current.find((c) => c.id === selectedClipIds[0])?.isCompound)
              ),
              onRun: () => handleDecomposeCompoundClip(),
            },
            {
              id: 'extend-playhead',
              label: 'Extend Selected Clip End to Playhead',
              category: 'Edit',
              shortcut: 'E',
              disabled: selectedClipIds.length === 0,
              onRun: handleExtendClipToPlayhead,
            },
            {
              id: 'select-track-clips',
              label: 'Select All Clips on Active Track',
              category: 'Timeline',
              shortcut: 'Ctrl+Shift+A',
              onRun: () => handleSelectTrackClips(),
            },
            {
              id: 'fit-work-area',
              label: 'Fit Selected Clip(s) to In/Out Work Area',
              category: 'Edit',
              disabled:
                selectedClipIds.length === 0 ||
                workAreaIn === null ||
                workAreaOut === null ||
                workAreaOut <= workAreaIn + 0.1,
              onRun: handleFitClipToWorkArea,
            },
            {
              id: 'toggle-track-solo',
              label: 'Toggle Solo (S) on Active Track',
              category: 'Timeline',
              shortcut: 'Shift+S',
              onRun: () => {
                const activeT =
                  selectedTrackIdRef.current ??
                  clipsRef.current.find((c) => c.id === selectedClipIdsRef.current[0])?.track ??
                  null;
                if (activeT) handleToggleTrackSolo(activeT);
              },
            },
            {
              id: 'clear-all-solos',
              label: 'Clear All Track Solos',
              category: 'Timeline',
              disabled: !effectiveTrackMasks.hasAnySolo,
              onRun: handleClearAllTrackSolos,
            },
            {
              id: 'keyboard-shortcuts',
              label: 'Open Keyboard Shortcuts Reference',
              category: 'View',
              shortcut: '? / F1',
              onRun: () => setIsShortcutsOpen(true),
            },
            {
              id: 'export-video',
              label: 'Export Video (MP4 / WebM)',
              category: 'Project',
              shortcut: 'Ctrl+E',
              onRun: () => {
                setIsPlaying(false);
                setIsExportOpen(true);
              },
            },
          ] satisfies CommandPaletteAction[]
        }
      />

      <KeyboardShortcutsModal
        open={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />

      <OfflineIndicator />
    </div>
  );
}
