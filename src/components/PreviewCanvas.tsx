import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Crop,
  Frame,
  Grid3X3,
  Maximize2,
  Minimize2,
  Monitor,
  Move,
  Music,
  Pause,
  PenTool,
  Play,
  Plus,
  RotateCcw,
  Shapes,
  SkipBack,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import {
  ASPECT_RATIO_DIMENSIONS,
  AspectRatio,
  ContextPropertiesTarget,
  getTrackControl,
  getTrackLayerRank,
  isAudioTrack,
  isVisualPayloadClip,
  MediaAsset,
  SourcePreviewItem,
  TimelineClip,
  TrackId,
  TrackSettingsMap,
} from '../types/editor';
import { synthesizeMusicTrack, synthesizeSfxTrack } from '../utils/audioSynth';
import {
  LoadedMediaMap,
  measureStickerSelectionBox,
  measureTextSelectionBox,
  measureVisualSelectionBox,
  renderFrameToContext,
} from '../utils/compositor';
import { clamp, formatTimecode } from '../utils/time';

interface PreviewCanvasProps {
  aspectRatio: AspectRatio;
  fps: 24 | 30 | 60;
  currentTime: number;
  subscribePlaybackTime?: (listener: (time: number) => void) => () => void;
  totalDuration: number;
  isPlaying: boolean;
  isMuted: boolean;
  previewVolume?: number;
  previewScale?: 'auto' | 'half';
  clips: TimelineClip[];
  assets: MediaAsset[];
  mediaMap: LoadedMediaMap;
  selectedClipId: string | null;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onToggleMute: () => void;
  onChangePreviewVolume?: (vol: number) => void;
  onTogglePreviewScale?: () => void;
  onSelectClip: (id: string | null) => void;
  onUpdateClipPosition: (id: string, x: number, y: number) => void;
  onUpdateClipScale?: (id: string, scale: number, isCaption?: boolean) => void;
  onUpdateClipPatch?: (id: string, patch: Partial<TimelineClip>, recordHistory?: boolean) => void;
  onUpdateTextFontSize: (id: string, fontSize: number) => void;
  onUpdateStickerSize?: (id: string, size: number) => void;
  onOpenProperties: (target: ContextPropertiesTarget) => void;
  canvasEditMode?: 'transform' | 'crop' | 'freehand';
  onChangeCanvasEditMode?: (mode: 'transform' | 'crop' | 'freehand') => void;
  fontRevision?: number;
  mediaRevision?: number;
  trackSettings?: TrackSettingsMap;
  trackOrder?: TrackId[];
  sourcePreviewAsset?: MediaAsset | null;
  sourcePreviewItem?: SourcePreviewItem | null;
  onCloseSourcePreview?: () => void;
  onAddSourceAssetToTimeline?: (asset: MediaAsset) => void;
  onAddSourcePreviewItem?: (item: SourcePreviewItem) => void;
}

type BoxHandle = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

function getPreviewTitleAndMeta(item: SourcePreviewItem): {
  badge: string;
  title: string;
  actionLabel: string;
  accentClass: string;
} {
  switch (item.kind) {
    case 'asset':
      return {
        badge: 'Media',
        title: item.asset.name,
        actionLabel: 'Add',
        accentClass: 'bg-sky-500/20 border-sky-400/45 text-sky-200',
      };
    case 'stock':
      return {
        badge: item.item.type === 'video' ? 'Stock Video' : 'Stock Image',
        title: item.item.title,
        actionLabel: 'Use',
        accentClass: 'bg-cyan-500/20 border-cyan-400/45 text-cyan-200',
      };
    case 'title':
      return {
        badge: 'Title',
        title: item.name,
        actionLabel: 'Add',
        accentClass: 'bg-indigo-500/20 border-indigo-400/45 text-indigo-200',
      };
    case 'sticker':
      return {
        badge: 'Sticker',
        title: item.preset.label,
        actionLabel: 'Add',
        accentClass: 'bg-teal-500/20 border-teal-400/45 text-teal-200',
      };
    case 'fx':
      return {
        badge: 'FX Effect',
        title: item.fx.label,
        actionLabel: 'Apply',
        accentClass: 'bg-cyan-500/20 border-cyan-400/45 text-cyan-200',
      };
    case 'frame':
      return {
        badge: 'Frame',
        title: item.frame.label,
        actionLabel: 'Apply',
        accentClass: 'bg-amber-500/20 border-amber-400/45 text-amber-200',
      };
    case 'mask':
      return {
        badge: 'Mask',
        title: item.mask.label,
        actionLabel: 'Apply',
        accentClass: 'bg-purple-500/20 border-purple-400/45 text-purple-200',
      };
    case 'animation':
      return {
        badge: `Anim · ${item.animation.category}`,
        title: item.animation.label,
        actionLabel: 'Apply',
        accentClass: 'bg-fuchsia-500/20 border-fuchsia-400/45 text-fuchsia-200',
      };
    case 'transition':
      return {
        badge: 'Transition',
        title: item.transition.label,
        actionLabel: 'Add',
        accentClass: 'bg-sky-500/20 border-sky-400/45 text-sky-200',
      };
    case 'sfx':
      return {
        badge: 'SFX',
        title: item.label,
        actionLabel: 'Add',
        accentClass: 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200',
      };
    case 'music':
      return {
        badge: 'Music',
        title: item.label,
        actionLabel: 'Add',
        accentClass: 'bg-violet-500/20 border-violet-400/45 text-violet-200',
      };
  }
}

function getMaskPreviewClipPath(maskId: string): string {
  const id = maskId.toLowerCase();
  if (id.includes('circle') || id.includes('iris')) return 'circle(38% at 50% 50%)';
  if (id.includes('ellipse') || id.includes('oval')) return 'ellipse(42% 30% at 50% 50%)';
  if (id.includes('diamond')) return 'polygon(50% 10%, 84% 50%, 50% 90%, 16% 50%)';
  if (id.includes('triangle')) return 'polygon(50% 12%, 86% 86%, 14% 86%)';
  if (id.includes('star'))
    return 'polygon(50% 8%, 61% 36%, 91% 36%, 67% 55%, 76% 84%, 50% 66%, 24% 84%, 33% 55%, 9% 36%, 39% 36%)';
  if (id.includes('heart'))
    return 'polygon(50% 86%, 14% 48%, 14% 26%, 32% 14%, 50% 30%, 68% 14%, 86% 26%, 86% 48%)';
  if (id.includes('split') || id.includes('half')) return 'inset(0 50% 0 0)';
  if (id.includes('cinema') || id.includes('filmstrip') || id.includes('letterbox'))
    return 'inset(18% 0 18% 0)';
  if (id.includes('mirror') || id.includes('strip')) return 'inset(12% 18% 12% 18%)';
  if (id.includes('hex'))
    return 'polygon(25% 12%, 75% 12%, 94% 50%, 75% 88%, 25% 88%, 6% 50%)';
  return 'inset(10% 12% 10% 12% round 22px)';
}

function getFxPreviewFilter(fxId: string, accent: string): { filter: string; overlayStyle?: React.CSSProperties } {
  const id = fxId.toLowerCase();
  if (id.includes('blur') || id.includes('bokeh') || id.includes('frosted')) {
    return {
      filter: 'blur(4px) saturate(1.18)',
      overlayStyle: { background: `radial-gradient(circle at 50% 50%, transparent 25%, ${accent}33 100%)` },
    };
  }
  if (id.includes('mosaic') || id.includes('pixel') || id.includes('halftone') || id.includes('led')) {
    return {
      filter: 'contrast(1.25) saturate(1.3)',
      overlayStyle: {
        backgroundImage:
          'linear-gradient(rgba(255,255,255,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.12) 1px, transparent 1px)',
        backgroundSize: '14px 14px',
      },
    };
  }
  if (id.includes('noir') || id.includes('bw') || id.includes('sketch')) {
    return { filter: 'grayscale(1) contrast(1.45)' };
  }
  if (id.includes('sepia') || id.includes('vintage') || id.includes('grain')) {
    return { filter: 'sepia(0.68) contrast(1.12) brightness(0.98)' };
  }
  if (id.includes('matrix') || id.includes('night-vision')) {
    return {
      filter: 'hue-rotate(85deg) saturate(2.1) contrast(1.2)',
      overlayStyle: {
        backgroundImage: 'repeating-linear-gradient(0deg, rgba(16,185,129,0.12) 0px, transparent 2px, transparent 4px)',
      },
    };
  }
  if (id.includes('thermal')) {
    return { filter: 'hue-rotate(190deg) saturate(3.2) contrast(1.4)' };
  }
  if (id.includes('scan') || id.includes('vhs') || id.includes('tv-static') || id.includes('noise')) {
    return {
      filter: 'contrast(1.18) saturate(1.25)',
      overlayStyle: {
        backgroundImage: 'repeating-linear-gradient(0deg, rgba(255,255,255,0.12) 0px, rgba(0,0,0,0.22) 2px, transparent 4px)',
      },
    };
  }
  if (id.includes('black-fade')) {
    return {
      filter: 'brightness(0.75) contrast(1.15)',
      overlayStyle: { background: 'radial-gradient(circle, transparent 35%, rgba(0,0,0,0.88) 100%)' },
    };
  }
  if (id.includes('electro') || id.includes('border') || id.includes('outline')) {
    return {
      filter: 'saturate(1.25)',
      overlayStyle: { boxShadow: `inset 0 0 0 6px ${accent}, inset 0 0 28px ${accent}` },
    };
  }
  if (id.includes('teal-orange')) {
    return { filter: 'contrast(1.22) saturate(1.45) hue-rotate(-12deg)' };
  }
  return {
    filter: 'saturate(1.35) contrast(1.12) brightness(1.06)',
    overlayStyle: { background: `radial-gradient(circle at 30% 30%, ${accent}44, transparent 60%)` },
  };
}

function getAnimPreviewStyle(animId: string, category: string): React.CSSProperties {
  const id = animId.toLowerCase();
  if (id.includes('spin') || id.includes('swirl') || id.includes('orbit')) {
    return { animation: 'hbl-preview-spin 2.8s linear infinite' };
  }
  if (id.includes('wiggle') || id.includes('pendulum') || id.includes('tada')) {
    return { animation: 'hbl-preview-wiggle 0.9s ease-in-out infinite' };
  }
  if (id.includes('shake') || id.includes('glitch')) {
    return { animation: 'hbl-preview-wiggle 0.18s linear infinite' };
  }
  if (id.includes('slide-up') || id.includes('drop') || id.includes('slide-down')) {
    return { animation: 'hbl-preview-slide-up 1.9s ease-in-out infinite' };
  }
  if (id.includes('slide-left') || id.includes('slide-right') || id.includes('pan-horizontal')) {
    return { animation: 'hbl-preview-slide-left 2s ease-in-out infinite' };
  }
  if (id.includes('zoom') || id.includes('elastic') || id.includes('rubber') || id.includes('pop')) {
    return { animation: 'hbl-preview-zoom 1.8s ease-in-out infinite' };
  }
  if (id.includes('pulse') || id.includes('heartbeat') || id.includes('flash') || id.includes('blink')) {
    return { animation: 'hbl-preview-pulse 1.1s ease-in-out infinite' };
  }
  if (category === 'Out') {
    return { animation: 'hbl-preview-trans-fade 2s ease-in-out infinite reverse' };
  }
  return { animation: 'hbl-preview-float 2.2s ease-in-out infinite' };
}

function SynthesizedAudioPreview({
  item,
  isMuted,
}: {
  item: Extract<SourcePreviewItem, { kind: 'sfx' | 'music' }>;
  isMuted: boolean;
}) {
  const audioData = useMemo(() => {
    try {
      return item.kind === 'sfx'
        ? synthesizeSfxTrack(item.id)
        : synthesizeMusicTrack(item.id, Math.min(30, Math.max(12, item.duration ?? 25)));
    } catch {
      return null;
    }
  }, [item.kind, item.id, item.duration]);

  const accent = item.kind === 'music' ? item.accent || '#8B5CF6' : '#10B981';

  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-4 px-6 bg-gradient-to-b from-[#0C1220] to-[#05070C]">
      <div
        className="w-16 h-16 rounded-2xl border flex items-center justify-center"
        style={{
          background: `${accent}22`,
          borderColor: `${accent}70`,
          boxShadow: `0 0 30px ${accent}40`,
        }}
      >
        <Music className="w-8 h-8" style={{ color: accent }} />
      </div>
      <div className="flex items-end justify-center gap-1 h-10">
        {Array.from({ length: 18 }).map((_, idx) => (
          <span
            key={idx}
            className="w-1.5 rounded-full"
            style={{
              height: `${24 + ((idx * 17) % 72)}%`,
              background:
                item.kind === 'music'
                  ? 'linear-gradient(to top, #06b6d4, #8b5cf6, #ec4899)'
                  : 'linear-gradient(to top, #10b981, #22d3ee)',
              animation: `hbl-preview-wave ${0.55 + (idx % 5) * 0.14}s ease-in-out ${idx * 0.05}s infinite`,
            }}
          />
        ))}
      </div>
      <div className="text-center max-w-sm">
        <div className="text-sm font-semibold text-slate-100 truncate">{item.label}</div>
        <div className="text-[11px] font-mono text-slate-400 mt-0.5">
          {item.category || (item.kind === 'sfx' ? 'Sound FX' : 'Music')} ·{' '}
          {(audioData?.duration ?? item.duration ?? 0).toFixed(1)}s
        </div>
        {item.description && (
          <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">{item.description}</div>
        )}
      </div>
      {audioData?.url && (
        <audio
          key={`${item.kind}-${item.id}`}
          src={audioData.url}
          controls
          autoPlay
          muted={isMuted}
          className="w-full max-w-sm"
        />
      )}
    </div>
  );
}

export function PreviewCanvas({
  aspectRatio,
  fps,
  currentTime,
  subscribePlaybackTime,
  totalDuration,
  isPlaying,
  isMuted,
  previewVolume = 100,
  previewScale: controlledPreviewScale,
  clips,
  assets,
  mediaMap,
  selectedClipId,
  onTogglePlay,
  onSeek,
  onToggleMute,
  onChangePreviewVolume,
  onTogglePreviewScale,
  onSelectClip,
  onUpdateClipPosition,
  onUpdateClipScale,
  onUpdateClipPatch,
  onUpdateTextFontSize,
  onUpdateStickerSize,
  onOpenProperties,
  canvasEditMode: controlledCanvasEditMode,
  onChangeCanvasEditMode,
  fontRevision = 0,
  mediaRevision = 0,
  trackSettings,
  trackOrder,
  sourcePreviewAsset = null,
  sourcePreviewItem = null,
  onCloseSourcePreview,
  onAddSourceAssetToTimeline,
  onAddSourcePreviewItem,
}: PreviewCanvasProps) {
  const activeSourcePreview: SourcePreviewItem | null =
    sourcePreviewItem ?? (sourcePreviewAsset ? { kind: 'asset', asset: sourcePreviewAsset } : null);
  const sectionRef = useRef<HTMLElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cachedCtxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cachedCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const lastPlaybackPaintPerfRef = useRef(0);
  const dragRafRef = useRef<number | null>(null);
  const pendingDragActionRef = useRef<(() => void) | null>(null);
  const progressFillRef = useRef<HTMLDivElement>(null);
  const seekInputRef = useRef<HTMLInputElement>(null);
  const timecodePrimaryRef = useRef<HTMLSpanElement>(null);
  const latestTimeRef = useRef(currentTime);
  if (!isPlaying) {
    latestTimeRef.current = currentTime;
  }
  const [stageSize, setStageSize] = useState({ width: 640, height: 360 });
  useEffect(() => {
    if (!activeSourcePreview || !onCloseSourcePreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseSourcePreview();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeSourcePreview, onCloseSourcePreview]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showGuides, setShowGuides] = useState(false);
  const [internalCanvasEditMode, setInternalCanvasEditMode] = useState<'transform' | 'crop' | 'freehand'>('transform');
  const activeCanvasMode = controlledCanvasEditMode ?? internalCanvasEditMode;
  const setCanvasEditMode = (mode: 'transform' | 'crop' | 'freehand') => {
    if (onChangeCanvasEditMode) onChangeCanvasEditMode(mode);
    else setInternalCanvasEditMode(mode);
  };
  const [freehandDraftPoints, setFreehandDraftPoints] = useState<Array<{ x: number; y: number }>>([]);
  const isDrawingFreehandRef = useRef(false);
  const [internalPreviewScale, setInternalPreviewScale] = useState<'auto' | 'half'>('auto');
  const previewScale = controlledPreviewScale ?? internalPreviewScale;
  const handleToggleScale = () => {
    if (onTogglePreviewScale) onTogglePreviewScale();
    else setInternalPreviewScale((prev) => (prev === 'auto' ? 'half' : 'auto'));
  };
  const [canvasCursor, setCanvasCursor] = useState<string>('default');
  const canvasCursorRef = useRef<string>('default');
  const updateCanvasCursor = (next: string) => {
    if (canvasCursorRef.current !== next) {
      canvasCursorRef.current = next;
      setCanvasCursor(next);
    }
  };

  const getCached2dContext = (canvas: HTMLCanvasElement): CanvasRenderingContext2D | null => {
    if (cachedCtxCanvasRef.current === canvas && cachedCtxRef.current) {
      return cachedCtxRef.current;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    cachedCtxCanvasRef.current = canvas;
    cachedCtxRef.current = ctx;
    return ctx;
  };

  const handleToggleFullscreen = async () => {
    const el = sectionRef.current;
    if (!isFullscreen) {
      setIsFullscreen(true);
      if (el && typeof el.requestFullscreen === 'function') {
        try {
          await el.requestFullscreen();
        } catch {
          // Fallback to full-viewport CSS fullscreen overlay when iframe blocks native fullscreen
        }
      }
    } else {
      setIsFullscreen(false);
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // ignore
        }
      }
    }
  };

  useEffect(() => {
    const onFsChange = () => {
      const el = sectionRef.current;
      if (typeof document !== 'undefined' && document.fullscreenElement === el) {
        setIsFullscreen(true);
      } else if (typeof document !== 'undefined' && !document.fullscreenElement) {
        setIsFullscreen((prev) => (prev ? false : prev));
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        setIsFullscreen(false);
        if (typeof document !== 'undefined' && document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen]);
  const dragStateRef = useRef<
    | {
        mode: 'move';
        clipId: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
      }
    | {
        mode: 'resize';
        handle: BoxHandle;
        kind: 'text' | 'sticker' | 'visual';
        clipId: string;
        isCaption?: boolean;
        anchorX: number;
        anchorY: number;
        startCanvasX: number;
        startCanvasY: number;
        origSize: number;
        origScale: number;
        origScaleX: number;
        origScaleY: number;
        origBoxW: number;
        origBoxH: number;
      }
    | {
        mode: 'crop';
        handle: BoxHandle;
        clipId: string;
        startCanvasX: number;
        startCanvasY: number;
        fullBoxW: number;
        fullBoxH: number;
        origCropLeft: number;
        origCropRight: number;
        origCropTop: number;
        origCropBottom: number;
      }
    | null
  >(null);

  const dims = ASPECT_RATIO_DIMENSIONS[aspectRatio];

  // ResizeObserver to fit canvas perfectly inside available center stage without distortion or overflow
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const pad = Math.min(12, Math.max(4, Math.floor(Math.min(rect.width, rect.height) * 0.02)));
      const availW = Math.max(40, rect.width - pad);
      const availH = Math.max(40, rect.height - pad);
      const targetRatio = dims.width / dims.height;

      let w = availW;
      let h = w / targetRatio;
      if (h > availH) {
        h = availH;
        w = h * targetRatio;
      }
      setStageSize({ width: Math.max(32, Math.floor(w)), height: Math.max(24, Math.floor(h)) });
    };

    updateSize();
    const obs = new ResizeObserver(updateSize);
    obs.observe(el);
    return () => obs.disconnect();
  }, [dims.width, dims.height, isFullscreen]);

  const renderStateRef = useRef({
    clips,
    assets,
    mediaMap,
    dimsWidth: dims.width,
    dimsHeight: dims.height,
    stageWidth: stageSize.width,
    previewScale,
    selectedClipId,
    canvasEditMode: activeCanvasMode,
    isPlaying,
    isFullscreen,
    trackSettings,
    trackOrder,
    totalDuration,
    fps,
  });
  renderStateRef.current = {
    clips,
    assets,
    mediaMap,
    dimsWidth: dims.width,
    dimsHeight: dims.height,
    stageWidth: stageSize.width,
    previewScale,
    selectedClipId,
    canvasEditMode: activeCanvasMode,
    isPlaying,
    isFullscreen,
    trackSettings,
    trackOrder,
    totalDuration,
    fps,
  };

  const paintAtTimeRef = useRef<(time: number, skipCanvas?: boolean) => void>(() => {});
  paintAtTimeRef.current = (time: number, skipCanvas = false) => {
    const st = renderStateRef.current;
    const pct = st.totalDuration > 0 ? clamp((time / st.totalDuration) * 100, 0, 100) : 0;
    if (progressFillRef.current) {
      progressFillRef.current.style.width = `${pct}%`;
    }
    if (seekInputRef.current) {
      const clampedVal = st.totalDuration > 0 ? clamp(time, 0, st.totalDuration) : 0;
      seekInputRef.current.value = String(clampedVal);
    }
    const formatted = formatTimecode(time, st.fps);
    if (timecodePrimaryRef.current) {
      timecodePrimaryRef.current.textContent = formatted;
    }
    if (skipCanvas) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = getCached2dContext(canvas);
    if (!ctx) return;

    const scaleFactor = st.previewScale === 'half' ? 0.5 : st.isFullscreen ? 1 : 0.667;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
    const targetRenderW = Math.round(st.dimsWidth * scaleFactor);
    const stageBoundW = st.isFullscreen
      ? targetRenderW
      : Math.max(480, Math.round(st.stageWidth * dpr));
    const renderW = Math.max(320, Math.min(targetRenderW, stageBoundW));
    const renderH = Math.max(180, Math.round(renderW * (st.dimsHeight / st.dimsWidth)));

    if (canvas.width !== renderW || canvas.height !== renderH) {
      canvas.width = renderW;
      canvas.height = renderH;
    }

    const selectedClip = st.clips.find((c) => c.id === st.selectedClipId);
    const selCtrl = selectedClip ? getTrackControl(st.trackSettings, selectedClip.track) : null;
    const selectedTextClipId =
      selectedClip &&
      Boolean(selectedClip.textConfig || selectedClip.stickerConfig) &&
      !isAudioTrack(selectedClip.track) &&
      selCtrl &&
      !selCtrl.hidden &&
      !selCtrl.locked
        ? selectedClip.id
        : null;
    const selectedVisualClipId =
      selectedClip &&
      isVisualPayloadClip(selectedClip) &&
      selCtrl &&
      !selCtrl.hidden &&
      !selCtrl.locked
        ? selectedClip.id
        : null;

    const hiddenTracks = st.trackSettings
      ? Object.fromEntries(Object.entries(st.trackSettings).map(([k, v]) => [k, Boolean(v.hidden)]))
      : undefined;

    renderFrameToContext(ctx, renderW, renderH, time, st.clips, st.assets, st.mediaMap, {
      selectedTextClipId,
      selectedVisualClipId,
      canvasEditMode: st.canvasEditMode,
      hideSelectionOutline: st.isPlaying,
      livePlayback: st.isPlaying,
      hiddenTracks,
      trackOrder: st.trackOrder,
    });
  };

  // Subscribe directly to 60fps playhead clock for both live playback and instant paused scrubbing/arrow stepping
  useEffect(() => {
    if (!subscribePlaybackTime) return;
    lastPlaybackPaintPerfRef.current = 0;
    return subscribePlaybackTime((t) => {
      latestTimeRef.current = t;
      const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const skipCanvas =
        isPlaying &&
        lastPlaybackPaintPerfRef.current > 0 &&
        nowPerf - lastPlaybackPaintPerfRef.current < 14;
      if (!skipCanvas) {
        lastPlaybackPaintPerfRef.current = nowPerf;
      }
      paintAtTimeRef.current(t, skipCanvas);
    });
  }, [isPlaying, subscribePlaybackTime]);

  // Render external paused time changes without duplicate repaints during direct scrubbing/playback
  useEffect(() => {
    if (subscribePlaybackTime && (isPlaying || Math.abs(currentTime - latestTimeRef.current) < 0.0005)) {
      return;
    }
    latestTimeRef.current = currentTime;
    paintAtTimeRef.current(currentTime, false);
  }, [currentTime, isPlaying, subscribePlaybackTime]);

  // Repaint when clips, assets, geometry, or selection change
  useEffect(() => {
    lastPlaybackPaintPerfRef.current =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    paintAtTimeRef.current(latestTimeRef.current, false);
  }, [
    clips,
    assets,
    mediaMap,
    dims.width,
    dims.height,
    stageSize.width,
    previewScale,
    selectedClipId,
    activeCanvasMode,
    isPlaying,
    isFullscreen,
    fontRevision,
    mediaRevision,
    trackSettings,
    trackOrder,
  ]);

  // Cancel any pending drag RAF on unmount
  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      pendingDragActionRef.current = null;
    };
  }, []);

  const getCanvasPoint = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
      hitRadius: Math.max(16, scaleX * 16),
    };
  };

  const hitTestHandles = (
    box: { boxX: number; boxY: number; boxW: number; boxH: number },
    px: number,
    py: number,
    hitRadius: number,
    canvasW: number,
    canvasH: number
  ): BoxHandle | null => {
    const edgePad = Math.max(8, hitRadius * 0.45);
    const clampX = (v: number) => clamp(v, edgePad, Math.max(edgePad, canvasW - edgePad));
    const clampY = (v: number) => clamp(v, edgePad, Math.max(edgePad, canvasH - edgePad));
    const left = clampX(box.boxX);
    const right = clampX(box.boxX + box.boxW);
    const top = clampY(box.boxY);
    const bottom = clampY(box.boxY + box.boxH);

    // 1. Prioritize 4 corners
    const corners: Array<{ key: BoxHandle; cx: number; cy: number }> = [
      { key: 'nw', cx: left, cy: top },
      { key: 'ne', cx: right, cy: top },
      { key: 'sw', cx: left, cy: bottom },
      { key: 'se', cx: right, cy: bottom },
    ];
    for (const c of corners) {
      if (Math.abs(px - c.cx) <= hitRadius && Math.abs(py - c.cy) <= hitRadius) {
        return c.key;
      }
    }

    // 2. Hit-test full Left / Right / Top / Bottom edges (plus midpoint handles) for effortless side dragging
    const sideTol = Math.max(18, hitRadius * 1.25);
    if (px >= left - sideTol && px <= right + sideTol) {
      if (Math.abs(py - top) <= sideTol) return 'n';
      if (Math.abs(py - bottom) <= sideTol) return 's';
    }
    if (py >= top - sideTol && py <= bottom + sideTol) {
      if (Math.abs(px - left) <= sideTol) return 'w';
      if (Math.abs(px - right) <= sideTol) return 'e';
    }

    return null;
  };

  const measureElementBox = (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    time: number,
    clip: TimelineClip
  ) => {
    if (clip.textConfig) return measureTextSelectionBox(ctx, width, height, time, clip);
    if (clip.stickerConfig) return measureStickerSelectionBox(ctx, width, height, time, clip);
    if (isVisualPayloadClip(clip)) {
      return measureVisualSelectionBox(width, height, time, clip, assets, mediaMap);
    }
    return null;
  };

  const getActiveInteractiveClips = (time: number): TimelineClip[] => {
    const getPayloadRank = (c: TimelineClip) => (c.stickerConfig ? 2 : c.textConfig ? 1 : 0);
    return clips
      .filter(
        (c) =>
          !isAudioTrack(c.track) &&
          !getTrackControl(trackSettings, c.track).hidden &&
          time >= c.startTime &&
          time < c.startTime + c.duration
      )
      .sort((a, b) => {
        const rankDiff =
          getTrackLayerRank(a.track, trackOrder) - getTrackLayerRank(b.track, trackOrder);
        if (rankDiff !== 0) return rankDiff;
        const kindDiff = getPayloadRank(a) - getPayloadRank(b);
        if (kindDiff !== 0) return kindDiff;
        return a.startTime - b.startTime;
      });
  };

  // Dragging or resizing ANY active element (video, image, motion, text, sticker) directly on preview canvas
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.focus({ preventScroll: true });
    const canvas = canvasRef.current;
    const pt = getCanvasPoint(e);
    if (!canvas || !pt) return;
    const ctx = getCached2dContext(canvas);
    if (!ctx) return;

    const activeClips = getActiveInteractiveClips(currentTime);
    if (activeClips.length === 0) return;

    // 1. Check 8 corner & side handles on currently selected visual / text / sticker clip
    if (!isPlaying && selectedClipId) {
      const selectedItem = activeClips.find((c) => c.id === selectedClipId);
      if (selectedItem && !getTrackControl(trackSettings, selectedItem.track).locked) {
        const box = measureElementBox(ctx, canvas.width, canvas.height, currentTime, selectedItem);
        if (box) {
          const handle = hitTestHandles(box, pt.x, pt.y, pt.hitRadius, canvas.width, canvas.height);
          if (handle) {
            e.currentTarget.setPointerCapture(e.pointerId);
            const isVisual = isVisualPayloadClip(selectedItem);
            if (isVisual && activeCanvasMode === 'crop') {
              const vBox = box as { fullBoxW?: number; fullBoxH?: number; boxW: number; boxH: number };
              dragStateRef.current = {
                mode: 'crop',
                handle,
                clipId: selectedItem.id,
                startCanvasX: pt.x,
                startCanvasY: pt.y,
                fullBoxW: Math.max(24, vBox.fullBoxW ?? vBox.boxW),
                fullBoxH: Math.max(24, vBox.fullBoxH ?? vBox.boxH),
                origCropLeft: selectedItem.cropLeft ?? 0,
                origCropRight: selectedItem.cropRight ?? 0,
                origCropTop: selectedItem.cropTop ?? 0,
                origCropBottom: selectedItem.cropBottom ?? 0,
              };
            } else {
              dragStateRef.current = {
                mode: 'resize',
                handle,
                kind: selectedItem.textConfig
                  ? 'text'
                  : selectedItem.stickerConfig
                  ? 'sticker'
                  : 'visual',
                clipId: selectedItem.id,
                isCaption: Boolean(selectedItem.textConfig?.isCaption),
                anchorX: box.centerX,
                anchorY: box.centerY,
                startCanvasX: pt.x,
                startCanvasY: pt.y,
                origSize: selectedItem.textConfig
                  ? selectedItem.textConfig.fontSize
                  : selectedItem.stickerConfig
                  ? selectedItem.stickerConfig.size
                  : 100,
                origScale: selectedItem.scale ?? 100,
                origScaleX: selectedItem.scaleX ?? 100,
                origScaleY: selectedItem.scaleY ?? 100,
                origBoxW: Math.max(24, box.boxW),
                origBoxH: Math.max(24, box.boxH),
              };
            }
            return;
          }
        }
      }
    }

    // 2. Check if pointer is inside any active element bounding box (top-most layer first)
    let hitClip: TimelineClip | null = null;
    for (let i = activeClips.length - 1; i >= 0; i--) {
      const candidate = activeClips[i];
      const pad = candidate.textConfig || candidate.stickerConfig ? 14 : 4;
      const box = measureElementBox(ctx, canvas.width, canvas.height, currentTime, candidate);
      if (
        box &&
        pt.x >= box.boxX - pad &&
        pt.x <= box.boxX + box.boxW + pad &&
        pt.y >= box.boxY - pad &&
        pt.y <= box.boxY + box.boxH + pad
      ) {
        hitClip = candidate;
        break;
      }
    }

    if (!hitClip) {
      if (e.button === 0) onSelectClip(null);
      return;
    }

    onSelectClip(hitClip.id);
    if (getTrackControl(trackSettings, hitClip.track).locked) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      mode: 'move',
      clipId: hitClip.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: hitClip.x,
      origY: hitClip.y,
    };
  };

  const scheduleDragCommit = (fn: () => void) => {
    pendingDragActionRef.current = fn;
    if (dragRafRef.current !== null) return;
    dragRafRef.current = requestAnimationFrame(() => {
      dragRafRef.current = null;
      const pending = pendingDragActionRef.current;
      pendingDragActionRef.current = null;
      if (pending) pending();
    });
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!drag) {
      if (isPlaying) {
        updateCanvasCursor('default');
        return;
      }
      const pt = getCanvasPoint(e);
      const ctx = getCached2dContext(canvas);
      if (!pt || !ctx) return;

      const activeClips = getActiveInteractiveClips(currentTime);

      const selectedItem = activeClips.find((c) => c.id === selectedClipId);
      if (selectedItem && !getTrackControl(trackSettings, selectedItem.track).locked) {
        const box = measureElementBox(ctx, canvas.width, canvas.height, currentTime, selectedItem);
        if (box) {
          const handle = hitTestHandles(box, pt.x, pt.y, pt.hitRadius, canvas.width, canvas.height);
          if (handle === 'nw' || handle === 'se') {
            updateCanvasCursor('nwse-resize');
            return;
          }
          if (handle === 'ne' || handle === 'sw') {
            updateCanvasCursor('nesw-resize');
            return;
          }
          if (handle === 'n' || handle === 's') {
            updateCanvasCursor('ns-resize');
            return;
          }
          if (handle === 'e' || handle === 'w') {
            updateCanvasCursor('ew-resize');
            return;
          }
        }
      }

      for (let i = activeClips.length - 1; i >= 0; i--) {
        const cand = activeClips[i];
        if (getTrackControl(trackSettings, cand.track).locked) continue;
        const pad = cand.textConfig || cand.stickerConfig ? 14 : 4;
        const box = measureElementBox(
          ctx,
          canvas.width,
          canvas.height,
          currentTime,
          cand
        );
        if (
          box &&
          pt.x >= box.boxX - pad &&
          pt.x <= box.boxX + box.boxW + pad &&
          pt.y >= box.boxY - pad &&
          pt.y <= box.boxY + box.boxH + pad
        ) {
          updateCanvasCursor('move');
          return;
        }
      }
      updateCanvasCursor('default');
      return;
    }

    if (drag.mode === 'crop') {
      const pt = getCanvasPoint(e);
      if (!pt) return;
      const dxPct = ((pt.x - drag.startCanvasX) / drag.fullBoxW) * 100;
      const dyPct = ((pt.y - drag.startCanvasY) / drag.fullBoxH) * 100;
      let nextL = drag.origCropLeft;
      let nextR = drag.origCropRight;
      let nextT = drag.origCropTop;
      let nextB = drag.origCropBottom;

      if (drag.handle === 'w' || drag.handle === 'nw' || drag.handle === 'sw') {
        nextL = Math.round(clamp(drag.origCropLeft + dxPct, 0, Math.max(0, 94 - nextR)));
      }
      if (drag.handle === 'e' || drag.handle === 'ne' || drag.handle === 'se') {
        nextR = Math.round(clamp(drag.origCropRight - dxPct, 0, Math.max(0, 94 - nextL)));
      }
      if (drag.handle === 'n' || drag.handle === 'nw' || drag.handle === 'ne') {
        nextT = Math.round(clamp(drag.origCropTop + dyPct, 0, Math.max(0, 94 - nextB)));
      }
      if (drag.handle === 's' || drag.handle === 'sw' || drag.handle === 'se') {
        nextB = Math.round(clamp(drag.origCropBottom - dyPct, 0, Math.max(0, 94 - nextT)));
      }
      scheduleDragCommit(() =>
        onUpdateClipPatch?.(
          drag.clipId,
          { cropLeft: nextL, cropRight: nextR, cropTop: nextT, cropBottom: nextB },
          false
        )
      );
      return;
    }

    if (drag.mode === 'resize') {
      const pt = getCanvasPoint(e);
      if (!pt) return;

      // Side handles preserve true aspect ratio by default; hold Shift to stretch width/height independently
      if (drag.kind === 'visual' && (drag.handle === 'e' || drag.handle === 'w')) {
        const sideSign = drag.handle === 'e' ? 1 : -1;
        const dx = (pt.x - drag.startCanvasX) * sideSign;
        const ratio = Math.max(0.08, 1 + (dx * 2) / drag.origBoxW);
        if (e.shiftKey) {
          const nextScaleX = Math.round(clamp(drag.origScaleX * ratio, 10, 500));
          scheduleDragCommit(() => onUpdateClipPatch?.(drag.clipId, { scaleX: nextScaleX }, false));
        } else {
          const nextScale = Math.round(clamp(drag.origScale * ratio, 10, 500));
          scheduleDragCommit(() => onUpdateClipScale?.(drag.clipId, nextScale, false));
        }
        return;
      }
      if (drag.kind === 'visual' && (drag.handle === 'n' || drag.handle === 's')) {
        const sideSign = drag.handle === 's' ? 1 : -1;
        const dy = (pt.y - drag.startCanvasY) * sideSign;
        const ratio = Math.max(0.08, 1 + (dy * 2) / drag.origBoxH);
        if (e.shiftKey) {
          const nextScaleY = Math.round(clamp(drag.origScaleY * ratio, 10, 500));
          scheduleDragCommit(() => onUpdateClipPatch?.(drag.clipId, { scaleY: nextScaleY }, false));
        } else {
          const nextScale = Math.round(clamp(drag.origScale * ratio, 10, 500));
          scheduleDragCommit(() => onUpdateClipScale?.(drag.clipId, nextScale, false));
        }
        return;
      }

      const dirX = drag.startCanvasX - drag.anchorX;
      const dirY = drag.startCanvasY - drag.anchorY;
      const distStart = Math.hypot(dirX, dirY) || 1;
      const projected = ((pt.x - drag.anchorX) * dirX + (pt.y - drag.anchorY) * dirY) / distStart;
      const ratio = Math.max(0.08, projected / distStart);
      if (drag.kind === 'visual') {
        const nextScale = Math.round(clamp(drag.origScale * ratio, 10, 500));
        scheduleDragCommit(() => onUpdateClipScale?.(drag.clipId, nextScale, false));
      } else if (drag.kind === 'text') {
        if (onUpdateClipScale) {
          const nextScale = Math.round(clamp(drag.origScale * ratio, 15, 500));
          scheduleDragCommit(() => onUpdateClipScale(drag.clipId, nextScale, drag.isCaption));
        } else {
          const nextFontSize = Math.round(clamp(drag.origSize * ratio, 6, 2000));
          scheduleDragCommit(() => onUpdateTextFontSize(drag.clipId, nextFontSize));
        }
      } else {
        const nextStickerSize = Math.round(clamp(drag.origSize * ratio, 24, 360));
        scheduleDragCommit(() => onUpdateStickerSize?.(drag.clipId, nextStickerSize));
      }
      return;
    }

    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dxPct = ((e.clientX - drag.startClientX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.startClientY) / rect.height) * 100;
    const nextX = clamp(Number((drag.origX + dxPct).toFixed(1)), -100, 100);
    const nextY = clamp(Number((drag.origY + dyPct).toFixed(1)), -100, 100);
    scheduleDragCommit(() => onUpdateClipPosition(drag.clipId, nextX, nextY));
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    const pending = pendingDragActionRef.current;
    pendingDragActionRef.current = null;
    if (pending) pending();

    if (dragStateRef.current) {
      dragStateRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const stepFrame = (dir: -1 | 1) => {
    const delta = 1 / fps;
    onSeek(clamp(currentTime + dir * delta, 0, Math.max(0, totalDuration)));
  };

  const sliderTime = isPlaying && subscribePlaybackTime ? latestTimeRef.current : currentTime;
  const isAudioMuted = isMuted || previewVolume === 0;

  return (
    <section
      ref={sectionRef}
      className={
        isFullscreen
          ? '@container fixed inset-0 z-50 w-screen h-[100dvh] bg-[#05070C] flex flex-col'
          : '@container flex-1 min-w-0 min-h-0 bg-[#06090F] flex flex-col h-full'
      }
    >
      {/* Top Monitor Header Bar — compact single strip, nothing overlaps the video */}
      <div className="h-8 shrink-0 px-2.5 bg-[#0C101A] border-b border-white/[0.08] flex items-center justify-between gap-2 min-w-0">
        <div
          className="flex items-center gap-1.5 min-w-0"
          data-source-preview-keep={activeSourcePreview ? 'true' : undefined}
        >
          <span
            className={`w-4.5 h-4.5 rounded border flex items-center justify-center shrink-0 ${
              activeSourcePreview
                ? 'bg-sky-500/20 border-sky-400/45 text-sky-300'
                : 'bg-teal-500/15 border-teal-400/35 text-teal-300'
            }`}
          >
            <Monitor className="w-2.5 h-2.5" aria-hidden="true" />
          </span>
          {activeSourcePreview ? (
            (() => {
              const meta = getPreviewTitleAndMeta(activeSourcePreview);
              return (
                <>
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold tracking-wide whitespace-nowrap shrink-0 ${meta.accentClass}`}
                  >
                    {meta.badge}
                  </span>
                  <span
                    className="min-w-0 truncate max-w-[200px] px-1.5 py-0.5 rounded bg-[#070A11] border border-white/[0.12] text-[10px] font-mono text-slate-200"
                    title={meta.title}
                  >
                    {meta.title}
                  </span>
                  {(onAddSourcePreviewItem || (activeSourcePreview.kind === 'asset' && onAddSourceAssetToTimeline)) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (activeSourcePreview.kind === 'asset' && onAddSourceAssetToTimeline) {
                          onAddSourceAssetToTimeline(activeSourcePreview.asset);
                        } else if (onAddSourcePreviewItem) {
                          onAddSourcePreviewItem(activeSourcePreview);
                        }
                      }}
                      className="glow-btn-prism h-5.5 px-2 rounded text-[10px] font-semibold text-white flex items-center gap-1 whitespace-nowrap shrink-0"
                      title={`${meta.actionLabel} to timeline`}
                    >
                      <Plus className="w-2.5 h-2.5" />
                      <span>{meta.actionLabel}</span>
                    </button>
                  )}
                  {onCloseSourcePreview && (
                    <button
                      type="button"
                      onClick={onCloseSourcePreview}
                      className="glow-btn h-5.5 px-1.5 rounded bg-white/[0.06] hover:bg-white/[0.14] border border-white/[0.12] text-[10px] font-medium text-slate-200 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0"
                      title="Back to timeline program preview (Esc)"
                    >
                      <X className="w-2.5 h-2.5" />
                      <span className="hidden @[480px]:inline">Timeline</span>
                    </button>
                  )}
                </>
              );
            })()
          ) : (
            <>
              <span className="text-[11px] font-semibold text-slate-100 tracking-wide whitespace-nowrap">
                Program Monitor
              </span>
              <span className="hidden @[440px]:inline-flex items-center px-1.5 py-0.5 rounded bg-[#070A11] border border-white/[0.08] text-[9.5px] font-mono text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                {aspectRatio} · {fps}fps
              </span>
              <span className="hidden @[620px]:inline-flex items-center px-1.5 py-0.5 rounded bg-[#070A11] border border-white/[0.06] text-[9.5px] font-mono text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                {dims.width}×{dims.height}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Transform / Crop / Free-Hand Canvas Mode Controls (when a visual clip is selected) */}
          {!activeSourcePreview &&
            (() => {
              const selVisual = clips.find(
                (c) =>
                  c.id === selectedClipId &&
                  isVisualPayloadClip(c) &&
                  !getTrackControl(trackSettings, c.track).hidden &&
                  !getTrackControl(trackSettings, c.track).locked &&
                  currentTime >= c.startTime &&
                  currentTime < c.startTime + c.duration
              );
              if (!selVisual) return null;
              return (
                <div className="flex items-center gap-0.5 p-0.5 rounded bg-[#070A11] border border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setCanvasEditMode('transform')}
                    title="Transform & Resize from any side or corner"
                    className={`glow-btn h-4.5 px-1.5 rounded text-[9.5px] font-medium flex items-center gap-1 ${
                      activeCanvasMode === 'transform'
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/45'
                        : 'text-slate-400 hover:text-white border border-transparent'
                    }`}
                  >
                    <Move className="w-2.5 h-2.5 shrink-0" />
                    <span className="hidden @[520px]:inline">Transform</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCanvasEditMode('crop')}
                    title="Crop video from Left, Right, Top, Bottom or corners"
                    className={`glow-btn h-4.5 px-1.5 rounded text-[9.5px] font-medium flex items-center gap-1 ${
                      activeCanvasMode === 'crop'
                        ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                        : 'text-slate-400 hover:text-white border border-transparent'
                    }`}
                  >
                    <Crop className="w-2.5 h-2.5 shrink-0" />
                    <span className="hidden @[520px]:inline">Crop</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCanvasEditMode('freehand')}
                    title="Draw Free-Hand shape directly on video"
                    className={`glow-btn h-4.5 px-1.5 rounded text-[9.5px] font-medium flex items-center gap-1 ${
                      activeCanvasMode === 'freehand'
                        ? 'bg-sky-500/20 text-sky-200 border border-sky-400/45'
                        : 'text-slate-400 hover:text-white border border-transparent'
                    }`}
                  >
                    <PenTool className="w-2.5 h-2.5 shrink-0" />
                    <span className="hidden @[520px]:inline">Free-Hand</span>
                  </button>
                  {activeCanvasMode === 'crop' &&
                    ((selVisual.cropLeft ?? 0) > 0 ||
                      (selVisual.cropRight ?? 0) > 0 ||
                      (selVisual.cropTop ?? 0) > 0 ||
                      (selVisual.cropBottom ?? 0) > 0) && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateClipPatch?.(
                            selVisual.id,
                            { cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0 },
                            true
                          )
                        }
                        title="Reset crop"
                        className="glow-btn h-4.5 px-1 rounded text-[9px] text-rose-300 hover:text-white"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                      </button>
                    )}
                </div>
              );
            })()}

          {/* Safe Area & Rule-of-Thirds Grid Overlay Toggle */}
          <button
            type="button"
            onClick={() => setShowGuides((prev) => !prev)}
            aria-pressed={showGuides}
            title={showGuides ? 'Hide safe guides & grid' : 'Show safe guides & grid'}
            aria-label={showGuides ? 'Hide safe guides & grid' : 'Show safe guides & grid'}
            className={`glow-btn h-5.5 px-1.5 rounded border text-[10px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              showGuides
                ? 'bg-sky-500/18 text-sky-300 border-sky-400/45'
                : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-slate-100 hover:border-white/[0.18]'
            }`}
          >
            <Grid3X3 className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
            <span className="hidden @[560px]:inline">Guides</span>
          </button>

          {/* Preview Quality Toggle */}
          <button
            type="button"
            onClick={handleToggleScale}
            aria-pressed={previewScale === 'auto'}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenProperties({
                kind: 'tool',
                toolId: 'preview-quality',
                title: 'Preview Render Resolution',
                description:
                  'Switch between HD Preview and 1/2 Res for faster scrubbing with heavy effects.',
              });
            }}
            className={`glow-btn h-5.5 px-1.5 rounded text-[10px] font-medium border flex items-center gap-1 whitespace-nowrap shrink-0 ${
              previewScale === 'half'
                ? 'text-amber-300 bg-amber-500/14 border-amber-400/35'
                : 'text-teal-300 bg-teal-500/14 border-teal-400/35'
            }`}
            title="Toggle preview render resolution (HD Preview / 1/2 Res)"
          >
            <span>{previewScale === 'half' ? '1/2 Res' : 'HD'}</span>
          </button>

          {/* Fullscreen Toggle */}
          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen Preview'}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Preview'}
            className={`glow-btn h-5.5 px-1.5 rounded border flex items-center gap-1 whitespace-nowrap shrink-0 ${
              isFullscreen
                ? 'bg-teal-500/18 text-teal-200 border-teal-400/45'
                : 'bg-white/[0.04] text-slate-300 border-white/[0.08] hover:text-white hover:border-white/[0.2]'
            }`}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-2.5 h-2.5 text-teal-300 shrink-0" aria-hidden="true" />
                <span className="text-[10px] font-medium">Exit</span>
              </>
            ) : (
              <Maximize2 className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Unobstructed Viewport Canvas Stage */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 min-w-0 flex items-center justify-center relative overflow-hidden p-1.5 @[420px]:p-2 bg-[#05070C] studio-stage-aura"
      >
        <div
          className="relative rounded-md overflow-hidden border border-white/[0.12] bg-black shadow-[0_24px_56px_-18px_rgba(0,0,0,0.92)] max-w-full max-h-full"
          style={{
            width: stageSize.width,
            height: stageSize.height,
            aspectRatio: `${dims.width} / ${dims.height}`,
          }}
        >
          <canvas
            ref={canvasRef}
            tabIndex={-1}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerLeave={() => {
              if (!dragStateRef.current) updateCanvasCursor('default');
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const canvas = canvasRef.current;
              const pt = getCanvasPoint(e);
              const ctx = canvas ? getCached2dContext(canvas) : null;
              if (canvas && pt && ctx) {
                const activeSorted = getActiveInteractiveClips(currentTime);
                for (let i = activeSorted.length - 1; i >= 0; i--) {
                  const cand = activeSorted[i];
                  const box = measureElementBox(ctx, canvas.width, canvas.height, currentTime, cand);
                  const pad = cand.textConfig || cand.stickerConfig ? 8 : 4;
                  if (
                    box &&
                    pt.x >= box.boxX - pad &&
                    pt.x <= box.boxX + box.boxW + pad &&
                    pt.y >= box.boxY - pad &&
                    pt.y <= box.boxY + box.boxH + pad
                  ) {
                    onSelectClip(cand.id);
                    onOpenProperties({ kind: 'clip', clipId: cand.id });
                    return;
                  }
                }
              }
              const visibleActiveVisuals = clips
                .filter(
                  (c) =>
                    isVisualPayloadClip(c) &&
                    !getTrackControl(trackSettings, c.track).hidden &&
                    currentTime >= c.startTime &&
                    currentTime < c.startTime + c.duration
                )
                .sort(
                  (a, b) =>
                    getTrackLayerRank(b.track, trackOrder) -
                    getTrackLayerRank(a.track, trackOrder)
                );
              const activeVisual =
                visibleActiveVisuals.find((c) => c.id === selectedClipId) ??
                visibleActiveVisuals[0];
              if (activeVisual) {
                onSelectClip(activeVisual.id);
                onOpenProperties({ kind: 'clip', clipId: activeVisual.id });
              } else {
                onOpenProperties({
                  kind: 'tool',
                  toolId: 'aspect-ratio',
                  title: 'Preview Stage Settings',
                  description: 'Configure canvas aspect ratio, resolution, and frame rate.',
                });
              }
            }}
            style={{ cursor: canvasCursor }}
            data-framecut-preview="true"
            className="w-full h-full block touch-none outline-none"
          />

          {/* Interactive Free-Hand Lasso Mask Drawing Overlay */}
          {!activeSourcePreview &&
            !isPlaying &&
            activeCanvasMode === 'freehand' &&
            (() => {
              const selVisual = clips.find(
                (c) =>
                  c.id === selectedClipId &&
                  isVisualPayloadClip(c) &&
                  !getTrackControl(trackSettings, c.track).hidden &&
                  !getTrackControl(trackSettings, c.track).locked &&
                  currentTime >= c.startTime &&
                  currentTime < c.startTime + c.duration
              );
              if (!selVisual) return null;
              const previewPts =
                freehandDraftPoints.length >= 2
                  ? freehandDraftPoints
                  : selVisual.maskShape === 'freehand' && selVisual.freehandPoints
                  ? selVisual.freehandPoints
                  : [];
              const polyAttr = previewPts
                .map((p) => `${(p.x * 100).toFixed(2)},${(p.y * 100).toFixed(2)}`)
                .join(' ');
              const getNormPt = (ev: React.PointerEvent<SVGSVGElement>) => {
                const r = ev.currentTarget.getBoundingClientRect();
                if (r.width <= 0 || r.height <= 0) return { x: 0.5, y: 0.5 };
                return {
                  x: clamp((ev.clientX - r.left) / r.width, 0, 1),
                  y: clamp((ev.clientY - r.top) / r.height, 0, 1),
                };
              };
              return (
                <div className="absolute inset-0 z-20">
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="w-full h-full cursor-crosshair touch-none block"
                    onPointerDown={(ev) => {
                      ev.preventDefault();
                      ev.currentTarget.setPointerCapture(ev.pointerId);
                      isDrawingFreehandRef.current = true;
                      const pt = getNormPt(ev);
                      setFreehandDraftPoints([pt]);
                    }}
                    onPointerMove={(ev) => {
                      if (!isDrawingFreehandRef.current) return;
                      const pt = getNormPt(ev);
                      setFreehandDraftPoints((prev) => {
                        const last = prev[prev.length - 1];
                        if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.008) {
                          return prev;
                        }
                        return [...prev, pt];
                      });
                    }}
                    onPointerUp={(ev) => {
                      if (!isDrawingFreehandRef.current) return;
                      isDrawingFreehandRef.current = false;
                      try {
                        ev.currentTarget.releasePointerCapture(ev.pointerId);
                      } catch {
                        // ignore
                      }
                      setFreehandDraftPoints((pts) => {
                        if (pts.length >= 3) {
                          onUpdateClipPatch?.(
                            selVisual.id,
                            {
                              maskShape: 'freehand',
                              freehandPoints: pts,
                              maskCenterX: 0,
                              maskCenterY: 0,
                              maskFeather: selVisual.maskFeather ?? 4,
                            },
                            true
                          );
                        }
                        return [];
                      });
                    }}
                  >
                    {previewPts.length >= 2 && (
                      <polygon
                        points={polyAttr}
                        fill="rgba(52, 211, 153, 0.14)"
                        stroke="#34D399"
                        strokeWidth="0.6"
                        strokeDasharray="1.8 1.2"
                      />
                    )}
                  </svg>
                </div>
              );
            })()}

          {/* Optional Safe Guides & Rule-of-Thirds Overlay */}
          {showGuides && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              {/* Rule-of-thirds lines */}
              <div className="absolute inset-y-0 left-1/3 w-px bg-sky-300/30" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-sky-300/30" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-sky-300/30" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-sky-300/30" />
              {/* Action-safe frame (90%) */}
              <div className="absolute inset-[5%] border border-white/25 border-dashed rounded-[2px]" />
              {/* Title-safe frame (80%) */}
              <div className="absolute inset-[10%] border border-teal-300/35 rounded-[2px]" />
              {/* Center crosshair */}
              <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-px bg-teal-300/60" />
              <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-5 w-px bg-teal-300/60" />
            </div>
          )}

          {clips.length === 0 && !activeSourcePreview && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 pointer-events-none bg-[#05070C]/70">
              <div className="w-10 h-10 rounded-xl bg-white/[0.04] border border-white/[0.1] flex items-center justify-center mb-3">
                <Monitor className="w-5 h-5 text-slate-400" aria-hidden="true" />
              </div>
              <p className="text-sm font-medium text-slate-200">
                No media on the timeline
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-xs">
                Import media or double-click any item, sticker, title, effect, or sound to preview
              </p>
            </div>
          )}

          {activeSourcePreview && (
            <div
              data-source-preview-keep="true"
              className="absolute inset-0 z-30 bg-[#05070C] flex flex-col items-center justify-center overflow-hidden"
            >
              {activeSourcePreview.kind === 'asset' &&
                (activeSourcePreview.asset.type === 'video' ? (
                  <video
                    key={activeSourcePreview.asset.id}
                    src={activeSourcePreview.asset.url}
                    controls
                    autoPlay
                    playsInline
                    muted={isAudioMuted}
                    className="w-full h-full object-contain bg-black"
                  />
                ) : activeSourcePreview.asset.type === 'image' ? (
                  <img
                    key={activeSourcePreview.asset.id}
                    src={activeSourcePreview.asset.url || activeSourcePreview.asset.thumbnailUrl}
                    alt={activeSourcePreview.asset.name}
                    className="w-full h-full object-contain bg-black"
                  />
                ) : activeSourcePreview.asset.type === 'audio' ? (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-4 px-6 bg-gradient-to-b from-[#0C1220] to-[#05070C]">
                    <div className="w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center shadow-[0_0_28px_rgba(16,185,129,0.22)]">
                      <Music className="w-8 h-8 text-emerald-300" />
                    </div>
                    <div className="text-center max-w-sm">
                      <div className="text-sm font-semibold text-slate-100 truncate">
                        {activeSourcePreview.asset.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 mt-1">
                        Audio Preview ·{' '}
                        {activeSourcePreview.asset.duration > 0
                          ? `${activeSourcePreview.asset.duration.toFixed(1)}s`
                          : 'Ready'}
                      </div>
                    </div>
                    <audio
                      key={activeSourcePreview.asset.id}
                      src={activeSourcePreview.asset.url}
                      controls
                      autoPlay
                      muted={isAudioMuted}
                      className="w-full max-w-sm"
                    />
                  </div>
                ) : (
                  <div
                    className="w-full h-full flex flex-col items-center justify-center gap-3 px-6 text-center"
                    style={{
                      background:
                        activeSourcePreview.asset.motionVariant === 'amber-horizon'
                          ? 'linear-gradient(135deg, #0F172A, #92400E, #F59E0B)'
                          : activeSourcePreview.asset.motionVariant === 'kinetic-grid'
                          ? 'radial-gradient(circle, rgba(59,130,246,0.55), #05070C)'
                          : 'linear-gradient(135deg, #0B1120, #1D4ED8, #0F172A)',
                    }}
                  >
                    <Sparkles
                      className="w-9 h-9 text-white/90"
                      style={{ animation: 'hbl-preview-pulse 2s ease-in-out infinite' }}
                    />
                    <div className="text-base font-bold text-white drop-shadow">
                      {activeSourcePreview.asset.name}
                    </div>
                    <div className="text-xs font-mono text-white/75">
                      Motion Backdrop · {activeSourcePreview.asset.duration.toFixed(1)}s
                    </div>
                  </div>
                ))}

              {activeSourcePreview.kind === 'stock' &&
                (activeSourcePreview.item.type === 'video' && activeSourcePreview.item.previewUrl ? (
                  <video
                    key={activeSourcePreview.item.id}
                    src={activeSourcePreview.item.previewUrl}
                    poster={activeSourcePreview.item.thumbUrl}
                    controls
                    autoPlay
                    loop
                    playsInline
                    muted={isAudioMuted}
                    className="w-full h-full object-contain bg-black"
                  />
                ) : (
                  <img
                    key={activeSourcePreview.item.id}
                    src={activeSourcePreview.item.previewUrl || activeSourcePreview.item.thumbUrl}
                    alt={activeSourcePreview.item.title}
                    className="w-full h-full object-contain bg-black"
                  />
                ))}

              {activeSourcePreview.kind === 'title' && (
                <div className="w-full h-full flex flex-col items-center justify-center px-6 bg-[radial-gradient(circle_at_50%_40%,#172033,#05070C)]">
                  <div
                    className="max-w-[85%] px-5 py-3 rounded-lg text-center shadow-2xl border border-white/10"
                    style={{
                      backgroundColor: activeSourcePreview.config.hasScrim
                        ? activeSourcePreview.config.captionBgColor || 'rgba(5,7,12,0.78)'
                        : 'transparent',
                      animation: 'hbl-preview-slide-up 2.6s ease-in-out infinite',
                    }}
                  >
                    <div
                      className="font-bold whitespace-pre-wrap break-words leading-snug"
                      style={{
                        color: activeSourcePreview.config.color || '#FFFFFF',
                        fontFamily: activeSourcePreview.config.fontFamily || 'inherit',
                        fontSize: 'clamp(16px, 4.2vw, 38px)',
                        direction: activeSourcePreview.config.textDirection === 'rtl' ? 'rtl' : 'ltr',
                        textShadow: '0 4px 18px rgba(0,0,0,0.65)',
                      }}
                    >
                      {activeSourcePreview.config.text || activeSourcePreview.name}
                    </div>
                  </div>
                  <div className="mt-4 text-[11px] font-mono text-slate-400">
                    {activeSourcePreview.category || 'Title Template'} · Double-click Preview
                  </div>
                </div>
              )}

              {activeSourcePreview.kind === 'sticker' && (
                <div className="w-full h-full flex flex-col items-center justify-center gap-4 px-6 bg-[radial-gradient(circle_at_50%_45%,#151c2e,#05070C)]">
                  <div
                    style={{
                      animation:
                        activeSourcePreview.preset.kind === 'audio-wave'
                          ? undefined
                          : 'hbl-preview-pulse 1.4s ease-in-out infinite',
                    }}
                  >
                    {activeSourcePreview.preset.kind === 'subscribe-btn' ? (
                      <div
                        className="px-7 py-3 rounded-full font-extrabold tracking-wider text-base sm:text-xl flex items-center gap-2.5 border-2 shadow-2xl"
                        style={{
                          background: activeSourcePreview.preset.primaryColor || '#EF4444',
                          borderColor: activeSourcePreview.preset.accentColor || '#FFFFFF',
                          color: activeSourcePreview.preset.textColor || '#FFFFFF',
                          boxShadow: `0 0 36px ${activeSourcePreview.preset.primaryColor || '#EF4444'}66`,
                        }}
                      >
                        {activeSourcePreview.preset.emoji && (
                          <span>{activeSourcePreview.preset.emoji}</span>
                        )}
                        <span>
                          {activeSourcePreview.preset.subscribeVariant === 'urdu-bell'
                            ? 'سبسکرائب'
                            : activeSourcePreview.preset.label}
                        </span>
                      </div>
                    ) : activeSourcePreview.preset.kind === 'audio-wave' ? (
                      <div className="flex items-end justify-center gap-1.5 h-20 px-4">
                        {Array.from({ length: 16 }).map((_, idx) => (
                          <span
                            key={idx}
                            className="w-2 rounded-full"
                            style={{
                              height: `${28 + ((idx * 19) % 70)}%`,
                              background: `linear-gradient(to top, ${activeSourcePreview.preset.primaryColor}, ${activeSourcePreview.preset.accentColor})`,
                              animation: `hbl-preview-wave ${0.5 + (idx % 4) * 0.16}s ease-in-out ${idx * 0.06}s infinite`,
                            }}
                          />
                        ))}
                      </div>
                    ) : (
                      <div
                        className="flex flex-col items-center justify-center gap-2 px-6 py-4 rounded-2xl border border-white/10"
                        style={{
                          background: activeSourcePreview.preset.showBadgeBg
                            ? `${activeSourcePreview.preset.primaryColor}28`
                            : 'transparent',
                        }}
                      >
                        <span className="text-6xl leading-none drop-shadow-2xl">
                          {activeSourcePreview.preset.emoji || '✨'}
                        </span>
                        <span className="text-sm font-bold text-slate-100">
                          {activeSourcePreview.preset.label}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 text-center max-w-sm">
                    {activeSourcePreview.preset.category} · {activeSourcePreview.preset.description}
                  </div>
                </div>
              )}

              {activeSourcePreview.kind === 'fx' &&
                (() => {
                  const fxStyle = getFxPreviewFilter(
                    activeSourcePreview.fx.id,
                    activeSourcePreview.fx.accent
                  );
                  return (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-3 px-6 bg-[#070A12]">
                      <div className="relative w-full max-w-md aspect-video rounded-xl overflow-hidden border border-white/15 shadow-2xl">
                        <div
                          className="w-full h-full bg-gradient-to-br from-sky-500 via-indigo-700 to-rose-500 flex items-center justify-center"
                          style={{ filter: fxStyle.filter }}
                        >
                          <div className="text-center">
                            <Sparkles className="w-8 h-8 text-white mx-auto drop-shadow" />
                            <div className="text-lg font-extrabold tracking-wide text-white mt-1 drop-shadow">
                              {activeSourcePreview.fx.label}
                            </div>
                          </div>
                        </div>
                        {fxStyle.overlayStyle && (
                          <div className="absolute inset-0 pointer-events-none" style={fxStyle.overlayStyle} />
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 text-center max-w-md">
                        {activeSourcePreview.fx.category} FX · {activeSourcePreview.fx.description}
                      </div>
                    </div>
                  );
                })()}

              {activeSourcePreview.kind === 'frame' && (
                <div className="w-full h-full flex flex-col items-center justify-center gap-3 px-6 bg-[#070A12]">
                  <div
                    className="relative w-full max-w-md aspect-video rounded-lg overflow-hidden bg-gradient-to-br from-slate-800 via-sky-900 to-slate-950 flex items-center justify-center"
                    style={{
                      border: `6px solid ${activeSourcePreview.frame.accent}`,
                      boxShadow: `0 0 28px ${activeSourcePreview.frame.accent}55`,
                    }}
                  >
                    <Frame className="w-9 h-9 text-white/85" />
                    <span className="ml-2 text-base font-bold text-white">
                      {activeSourcePreview.frame.label}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 text-center max-w-md">
                    Frame Preset · {activeSourcePreview.frame.description}
                  </div>
                </div>
              )}

              {activeSourcePreview.kind === 'mask' && (
                <div className="w-full h-full flex flex-col items-center justify-center gap-3 px-6 bg-[#070A12]">
                  <div className="relative w-full max-w-md aspect-video rounded-xl overflow-hidden border border-white/10 bg-[repeating-conic-gradient(#111827_0%_25%,#0b0f19_0%_50%)] bg-[length:20px_20px] flex items-center justify-center">
                    <div
                      className="w-full h-full bg-gradient-to-br from-purple-500 via-sky-500 to-emerald-400 flex items-center justify-center"
                      style={{ clipPath: getMaskPreviewClipPath(activeSourcePreview.mask.id) }}
                    >
                      <Shapes className="w-9 h-9 text-white drop-shadow" />
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 text-center max-w-md">
                    Mask Shape · {activeSourcePreview.mask.label} — {activeSourcePreview.mask.description}
                  </div>
                </div>
              )}

              {activeSourcePreview.kind === 'animation' && (
                <div className="w-full h-full flex flex-col items-center justify-center gap-4 px-6 bg-[radial-gradient(circle_at_50%_45%,#171b30,#05070C)]">
                  <div
                    className="w-48 h-28 rounded-xl border border-white/25 flex flex-col items-center justify-center gap-1.5 shadow-2xl"
                    style={{
                      background: `linear-gradient(135deg, ${activeSourcePreview.animation.accent}cc, #0f172a)`,
                      ...getAnimPreviewStyle(
                        activeSourcePreview.animation.id,
                        activeSourcePreview.animation.category
                      ),
                    }}
                  >
                    <Wand2 className="w-6 h-6 text-white" />
                    <span className="text-xs font-bold text-white px-2 text-center truncate max-w-full">
                      {activeSourcePreview.animation.label}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 text-center max-w-md">
                    {activeSourcePreview.animation.category} Animation ·{' '}
                    {activeSourcePreview.animation.description}
                  </div>
                </div>
              )}

              {activeSourcePreview.kind === 'transition' && (
                <div className="w-full h-full flex flex-col items-center justify-center gap-3 px-6 bg-[#070A12]">
                  <div className="relative w-full max-w-md aspect-video rounded-xl overflow-hidden border border-white/15 shadow-2xl">
                    <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-indigo-950 flex items-center justify-center">
                      <span className="text-2xl font-black text-white/35 tracking-widest">CLIP A</span>
                    </div>
                    <div
                      className="absolute inset-0 bg-gradient-to-br from-cyan-500 via-blue-600 to-violet-700 flex items-center justify-center"
                      style={{
                        animation: activeSourcePreview.transition.id.toLowerCase().includes('fade')
                          ? 'hbl-preview-trans-fade 2.1s ease-in-out infinite'
                          : 'hbl-preview-trans-wipe 2.1s ease-in-out infinite',
                      }}
                    >
                      <span className="text-2xl font-black text-white tracking-widest drop-shadow">
                        CLIP B
                      </span>
                    </div>
                    <div className="absolute bottom-2 inset-x-0 flex justify-center">
                      <span className="px-2 py-0.5 rounded bg-black/70 border border-white/15 text-[10px] font-mono text-cyan-200 flex items-center gap-1">
                        <ArrowLeftRight className="w-3 h-3" />
                        {activeSourcePreview.transition.label} ·{' '}
                        {activeSourcePreview.transition.defaultDuration.toFixed(1)}s
                      </span>
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 text-center max-w-md">
                    {activeSourcePreview.transition.category} Transition ·{' '}
                    {activeSourcePreview.transition.description}
                  </div>
                </div>
              )}

              {(activeSourcePreview.kind === 'sfx' || activeSourcePreview.kind === 'music') && (
                <SynthesizedAudioPreview item={activeSourcePreview} isMuted={isAudioMuted} />
              )}
            </div>
          )}
        </div>
      </div>

      {/* Compact Single-Line Preview Transport Bar — Small Buttons + Slider in One Row */}
      <div className="h-9 shrink-0 bg-[#0C101A] border-t border-white/[0.08] px-2 flex items-center flex-nowrap gap-1.5 min-w-0">
        {/* Small Playback Transport Buttons */}
        <div className="flex items-center gap-0.5 shrink-0 bg-[#070A11] border border-white/[0.08] rounded-md p-0.5">
          <button
            type="button"
            onClick={() => onSeek(0)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenProperties({
                kind: 'tool',
                toolId: 'playback',
                title: 'Playback Controls',
                description: 'Jump to sequence start, step frame-by-frame, or toggle playback.',
                shortcut: 'Home / Space',
              });
            }}
            className="glow-btn w-5.5 h-5.5 rounded text-slate-400 hover:text-white border border-transparent flex items-center justify-center"
            title="Jump to start (Home)"
            aria-label="Jump to start"
          >
            <SkipBack className="w-3 h-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => stepFrame(-1)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenProperties({
                kind: 'tool',
                toolId: 'playback',
                title: 'Previous Frame Step',
                description: 'Step backward by one frame at the active sequence FPS.',
                shortcut: 'Left Arrow',
              });
            }}
            className="glow-btn w-5.5 h-5.5 rounded text-slate-400 hover:text-white border border-transparent flex items-center justify-center"
            title="Previous frame (Left Arrow)"
            aria-label="Previous frame"
          >
            <ChevronLeft className="w-3 h-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenProperties({
                kind: 'tool',
                toolId: 'playback',
                title: 'Play / Pause Sequence',
                description: 'Toggle real-time canvas & audio playback from the playhead.',
                shortcut: 'Space',
              });
            }}
            className="glow-btn-prism w-6.5 h-5.5 rounded text-white flex items-center justify-center"
            title="Play / Pause (Space)"
            aria-label={isPlaying ? 'Pause playback' : 'Start playback'}
          >
            {isPlaying ? (
              <Pause className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Play className="w-3 h-3 ml-0.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => stepFrame(1)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenProperties({
                kind: 'tool',
                toolId: 'playback',
                title: 'Next Frame Step',
                description: 'Step forward by one frame at the active sequence FPS.',
                shortcut: 'Right Arrow',
              });
            }}
            className="glow-btn w-5.5 h-5.5 rounded text-slate-400 hover:text-white border border-transparent flex items-center justify-center"
            title="Next frame (Right Arrow)"
            aria-label="Next frame"
          >
            <ChevronRight className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>

        {/* Current Timecode */}
        <span
          ref={timecodePrimaryRef}
          className="font-mono text-[10px] font-medium tabular-nums text-teal-300 bg-[#070A11] border border-white/[0.08] rounded px-1.5 py-0.5 shrink-0 min-w-[60px] text-center"
        >
          {formatTimecode(sliderTime, fps)}
        </span>

        {/* Inline Seek Slider with glowing cyan→violet gradient */}
        <div className="relative flex-1 min-w-[54px] flex items-center h-5 group">
          <div className="pointer-events-none absolute inset-x-0 h-1.5 rounded-full bg-[#070A11] border border-white/[0.08] overflow-hidden">
            <div
              ref={progressFillRef}
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-violet-500 shadow-[0_0_8px_rgba(34,211,238,0.65)]"
              style={{
                width: `${totalDuration > 0 ? clamp((sliderTime / totalDuration) * 100, 0, 100) : 0}%`,
              }}
            />
          </div>
          <input
            ref={seekInputRef}
            data-preview-seek="true"
            type="range"
            min={0}
            max={Math.max(0.01, Number(totalDuration.toFixed(3)))}
            step={Number((1 / fps).toFixed(4))}
            disabled={totalDuration <= 0}
            value={totalDuration > 0 ? clamp(sliderTime, 0, totalDuration) : 0}
            onChange={(e) => {
              const nextTime = Number(e.target.value);
              latestTimeRef.current = nextTime;
              paintAtTimeRef.current(nextTime, false);
              onSeek(nextTime);
            }}
            aria-label="Preview playback position"
            title="Scrub video playback (linked with timeline playhead)"
            className="relative z-10 w-full studio-slider !bg-transparent cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          />
        </div>

        {/* Total Duration */}
        <span className="hidden @[480px]:inline font-mono text-[10px] tabular-nums text-slate-400 bg-[#070A11] border border-white/[0.06] rounded px-1.5 py-0.5 shrink-0 min-w-[58px] text-center">
          {formatTimecode(totalDuration, fps)}
        </span>

        {/* Compact Master Mute & Volume Slider */}
        <div
          className={`flex items-center gap-1 h-6.5 px-1 rounded-md border transition-colors shrink-0 ${
            isAudioMuted
              ? 'bg-rose-950/35 border-rose-500/45'
              : 'bg-[#070A11] border-white/[0.08]'
          }`}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpenProperties({
              kind: 'tool',
              toolId: 'preview-audio',
              title: 'Preview Audio Output',
              description: 'Adjust master preview volume or mute live audio playback.',
            });
          }}
        >
          <button
            type="button"
            onClick={onToggleMute}
            aria-pressed={isAudioMuted}
            className={`relative w-5.5 h-4.5 rounded border flex items-center justify-center shrink-0 overflow-hidden transition-colors ${
              isAudioMuted
                ? 'bg-rose-500/25 text-rose-400 border-rose-400/80 shadow-[0_0_6px_rgba(244,63,94,0.3)] hover:bg-rose-500/35'
                : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/45 hover:bg-emerald-500/25 hover:text-emerald-200'
            }`}
            title={isAudioMuted ? 'Unmute preview audio' : 'Mute preview audio'}
            aria-label={isAudioMuted ? 'Unmute preview audio' : 'Mute preview audio'}
          >
            {isAudioMuted ? (
              <>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-rose-400"
                />
                <VolumeX className="w-2.5 h-2.5 text-rose-400" aria-hidden="true" />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute w-3.5 h-[1.5px] bg-rose-400 -rotate-45 rounded-full"
                />
              </>
            ) : (
              <Volume2 className="w-2.5 h-2.5" aria-hidden="true" />
            )}
          </button>

          <input
            type="range"
            min={0}
            max={100}
            value={isMuted ? 0 : previewVolume}
            onChange={(e) => onChangePreviewVolume?.(Number(e.target.value))}
            className={`w-12 @[520px]:w-16 @[680px]:w-20 audio-glow-slider cursor-pointer ${
              isAudioMuted ? 'audio-glow-slider-muted' : ''
            }`}
            style={{
              background: isAudioMuted
                ? 'linear-gradient(90deg, rgba(244,63,94,0.65) 0%, rgba(15,23,42,0.85) 100%)'
                : `linear-gradient(90deg, #10b981 0%, #06b6d4 ${Math.max(
                    10,
                    previewVolume * 0.45
                  )}%, #3b82f6 ${Math.max(
                    20,
                    previewVolume * 0.78
                  )}%, #8b5cf6 ${previewVolume}%, rgba(30,41,59,0.92) ${previewVolume}%)`,
              boxShadow: isAudioMuted
                ? '0 0 8px rgba(244,63,94,0.35)'
                : previewVolume > 0
                ? '0 0 10px rgba(34,211,238,0.45), 0 0 14px rgba(139,92,246,0.28)'
                : 'none',
            }}
            aria-label="Preview audio volume"
            title={`Preview audio volume: ${isMuted ? 0 : previewVolume}%`}
          />

          <span
            className={`hidden @[580px]:inline font-mono text-[9.5px] font-semibold tabular-nums w-8 text-right shrink-0 ${
              isAudioMuted
                ? 'text-rose-400'
                : 'bg-gradient-to-r from-emerald-300 via-cyan-300 to-violet-300 bg-clip-text text-transparent'
            }`}
          >
            {isAudioMuted ? 'MUTE' : `${previewVolume}%`}
          </span>
        </div>
      </div>
    </section>
  );
}
