import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Grid3X3,
  Maximize2,
  Minimize2,
  Monitor,
  Pause,
  Play,
  SkipBack,
  Volume2,
  VolumeX,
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
  TimelineClip,
  TrackId,
  TrackSettingsMap,
} from '../types/editor';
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
  onUpdateTextFontSize: (id: string, fontSize: number) => void;
  onUpdateStickerSize?: (id: string, size: number) => void;
  onOpenProperties: (target: ContextPropertiesTarget) => void;
  fontRevision?: number;
  mediaRevision?: number;
  trackSettings?: TrackSettingsMap;
  trackOrder?: TrackId[];
}

type CornerHandle = 'nw' | 'ne' | 'sw' | 'se';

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
  onUpdateTextFontSize,
  onUpdateStickerSize,
  onOpenProperties,
  fontRevision = 0,
  mediaRevision = 0,
  trackSettings,
  trackOrder,
}: PreviewCanvasProps) {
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
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showGuides, setShowGuides] = useState(false);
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
        kind: 'text' | 'sticker' | 'visual';
        clipId: string;
        isCaption?: boolean;
        anchorX: number;
        anchorY: number;
        startCanvasX: number;
        startCanvasY: number;
        origSize: number;
        origScale: number;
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
      hideSelectionOutline: st.isPlaying,
      hiddenTracks,
      trackOrder: st.trackOrder,
    });
  };

  // Subscribe directly to 60fps RAF playback clock when playing (bypasses React reconciliation overhead)
  useEffect(() => {
    if (!isPlaying || !subscribePlaybackTime) return;
    lastPlaybackPaintPerfRef.current = 0;
    return subscribePlaybackTime((t) => {
      latestTimeRef.current = t;
      const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const skipCanvas =
        lastPlaybackPaintPerfRef.current > 0 && nowPerf - lastPlaybackPaintPerfRef.current < 14;
      if (!skipCanvas) {
        lastPlaybackPaintPerfRef.current = nowPerf;
      }
      paintAtTimeRef.current(t, skipCanvas);
    });
  }, [isPlaying, subscribePlaybackTime]);

  // Render paused scrubbing time without causing duplicate repaints during 60fps RAF playback
  useEffect(() => {
    if (isPlaying && subscribePlaybackTime) return;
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

  const hitTestCorners = (
    box: { boxX: number; boxY: number; boxW: number; boxH: number },
    px: number,
    py: number,
    hitRadius: number,
    canvasW: number,
    canvasH: number
  ): CornerHandle | null => {
    const edgePad = Math.max(8, hitRadius * 0.45);
    const clampX = (v: number) => clamp(v, edgePad, Math.max(edgePad, canvasW - edgePad));
    const clampY = (v: number) => clamp(v, edgePad, Math.max(edgePad, canvasH - edgePad));
    const corners: Array<{ key: CornerHandle; cx: number; cy: number }> = [
      { key: 'nw', cx: clampX(box.boxX), cy: clampY(box.boxY) },
      { key: 'ne', cx: clampX(box.boxX + box.boxW), cy: clampY(box.boxY) },
      { key: 'sw', cx: clampX(box.boxX), cy: clampY(box.boxY + box.boxH) },
      { key: 'se', cx: clampX(box.boxX + box.boxW), cy: clampY(box.boxY + box.boxH) },
    ];
    for (const c of corners) {
      if (Math.abs(px - c.cx) <= hitRadius && Math.abs(py - c.cy) <= hitRadius) {
        return c.key;
      }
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

    // 1. Check resize corner handles on currently selected visual / text / sticker clip
    if (!isPlaying && selectedClipId) {
      const selectedItem = activeClips.find((c) => c.id === selectedClipId);
      if (selectedItem && !getTrackControl(trackSettings, selectedItem.track).locked) {
        const box = measureElementBox(ctx, canvas.width, canvas.height, currentTime, selectedItem);
        if (box) {
          const corner = hitTestCorners(box, pt.x, pt.y, pt.hitRadius, canvas.width, canvas.height);
          if (corner) {
            e.currentTarget.setPointerCapture(e.pointerId);
            dragStateRef.current = {
              mode: 'resize',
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
            };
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
          const corner = hitTestCorners(box, pt.x, pt.y, pt.hitRadius, canvas.width, canvas.height);
          if (corner === 'nw' || corner === 'se') {
            updateCanvasCursor('nwse-resize');
            return;
          }
          if (corner === 'ne' || corner === 'sw') {
            updateCanvasCursor('nesw-resize');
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

    if (drag.mode === 'resize') {
      const pt = getCanvasPoint(e);
      if (!pt) return;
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
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-4.5 h-4.5 rounded bg-teal-500/15 border border-teal-400/35 text-teal-300 flex items-center justify-center shrink-0">
            <Monitor className="w-2.5 h-2.5" aria-hidden="true" />
          </span>
          <span className="text-[11px] font-semibold text-slate-100 tracking-wide whitespace-nowrap">
            Program Monitor
          </span>
          <span className="hidden @[440px]:inline-flex items-center px-1.5 py-0.5 rounded bg-[#070A11] border border-white/[0.08] text-[9.5px] font-mono text-slate-400 tabular-nums whitespace-nowrap shrink-0">
            {aspectRatio} · {fps}fps
          </span>
          <span className="hidden @[620px]:inline-flex items-center px-1.5 py-0.5 rounded bg-[#070A11] border border-white/[0.06] text-[9.5px] font-mono text-slate-500 tabular-nums whitespace-nowrap shrink-0">
            {dims.width}×{dims.height}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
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
        className="flex-1 min-h-0 min-w-0 flex items-center justify-center relative overflow-hidden p-2.5 @[420px]:p-3.5 bg-[#05070C] studio-stage-aura"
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

          {clips.length === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 pointer-events-none bg-[#05070C]/70">
              <div className="w-10 h-10 rounded-xl bg-white/[0.04] border border-white/[0.1] flex items-center justify-center mb-3">
                <Monitor className="w-5 h-5 text-slate-400" aria-hidden="true" />
              </div>
              <p className="text-sm font-medium text-slate-200">
                No media on the timeline
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-xs">
                Import video, image, or audio from the Media panel or drop a Title overlay to preview
              </p>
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

        {/* Inline Seek Slider */}
        <div className="relative flex-1 min-w-[54px] flex items-center h-5 group">
          <div className="pointer-events-none absolute inset-x-0 h-1 rounded-full bg-[#070A11] border border-white/[0.08] overflow-hidden">
            <div
              ref={progressFillRef}
              className="h-full rounded-full bg-teal-400"
              style={{
                width: `${totalDuration > 0 ? clamp((sliderTime / totalDuration) * 100, 0, 100) : 0}%`,
              }}
            />
          </div>
          <input
            ref={seekInputRef}
            type="range"
            min={0}
            max={Math.max(0.01, Number(totalDuration.toFixed(3)))}
            step={Number((1 / fps).toFixed(4))}
            disabled={totalDuration <= 0}
            value={totalDuration > 0 ? clamp(sliderTime, 0, totalDuration) : 0}
            onChange={(e) => onSeek(Number(e.target.value))}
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
            className="w-12 @[520px]:w-16 @[680px]:w-20 studio-slider cursor-pointer"
            aria-label="Preview audio volume"
            title={`Preview audio volume: ${isMuted ? 0 : previewVolume}%`}
          />

          <span
            className={`hidden @[580px]:inline font-mono text-[9.5px] font-semibold tabular-nums w-8 text-right shrink-0 ${
              isAudioMuted ? 'text-rose-400' : 'text-slate-300'
            }`}
          >
            {isAudioMuted ? 'MUTE' : `${previewVolume}%`}
          </span>
        </div>
      </div>
    </section>
  );
}
