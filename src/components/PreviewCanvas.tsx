import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Monitor,
  Pause,
  Play,
  SkipBack,
  Volume1,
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

  return (
    <section
      ref={sectionRef}
      className={
        isFullscreen
          ? '@container fixed inset-0 z-50 w-screen h-[100dvh] bg-[#05070B] flex flex-col'
          : '@container flex-1 min-w-0 min-h-0 bg-[#07090F] flex flex-col h-full'
      }
    >
      {/* Player Header Strip */}
      <div className="h-8 shrink-0 px-3 bg-[#12151C] border-b border-white/[0.06] flex items-center justify-between">
        <span className="text-[11px] font-medium text-slate-300 tracking-wide">Player</span>
        <span className="text-[11px] font-mono text-slate-500 tabular-nums">
          {aspectRatio} · {fps}fps
        </span>
      </div>

      {/* Viewport Canvas Stage */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 min-w-0 flex items-center justify-center relative overflow-hidden p-2 @[420px]:p-3 studio-stage-aura"
      >
        <button
          type="button"
          onClick={() => void handleToggleFullscreen()}
          title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen Preview'}
          aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Preview'}
          className="glow-btn absolute top-2.5 right-2.5 z-20 h-7 px-2 rounded-md bg-[#12151C]/90 hover:bg-[#1B202B] backdrop-blur-sm border border-white/[0.1] text-slate-300 hover:text-white flex items-center gap-1.5"
        >
          {isFullscreen ? (
            <>
              <Minimize2 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              <span className="text-[11px] font-medium">Exit Fullscreen</span>
            </>
          ) : (
            <Maximize2 className="w-3.5 h-3.5 text-slate-300 shrink-0" />
          )}
        </button>
        <div
          className="relative rounded-md overflow-hidden border border-white/[0.1] bg-black shadow-[0_20px_50px_-14px_rgba(0,0,0,0.85)] max-w-full max-h-full"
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
          {clips.length === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 pointer-events-none">
              <p className="text-sm font-medium text-slate-300">
                Timeline is empty
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Import video, image, or audio from the Media panel or add a Title overlay
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Unified Single-Line Preview Controls: Play/Transport, Seek Slider & Audio Slider */}
      <div className="h-10 shrink-0 studio-panel border-t border-white/[0.08] px-2 @[480px]:px-3 flex items-center flex-nowrap gap-1.5 @[520px]:gap-2 min-w-0">
        {/* Playback Transport Controls */}
        <div className="flex items-center gap-0.5 @[480px]:gap-1 shrink-0">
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
            className="glow-btn w-6 h-6 @[520px]:w-7 @[520px]:h-7 rounded-md text-slate-400 hover:text-white border border-transparent flex items-center justify-center"
            title="Jump to start (Home)"
          >
            <SkipBack className="w-3.5 h-3.5" />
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
            className="hidden @[460px]:flex glow-btn w-6 h-6 @[520px]:w-7 @[520px]:h-7 rounded-md text-slate-400 hover:text-white border border-transparent items-center justify-center"
            title="Previous frame (Left Arrow)"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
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
            className="glow-btn-prism w-7 h-6 @[480px]:w-8 @[480px]:h-7 rounded-md text-white flex items-center justify-center"
            title="Play / Pause (Space)"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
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
            className="hidden @[460px]:flex glow-btn w-6 h-6 @[520px]:w-7 @[520px]:h-7 rounded-md text-slate-400 hover:text-white border border-transparent items-center justify-center"
            title="Next frame (Right Arrow)"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Current Timecode */}
        <span
          ref={timecodePrimaryRef}
          className="font-mono text-[10.5px] tabular-nums text-teal-400 shrink-0 min-w-[54px] @[520px]:min-w-[62px]"
        >
          {formatTimecode(sliderTime, fps)}
        </span>

        {/* Preview Seek Slider */}
        <div className="relative flex-1 min-w-[64px] flex items-center h-5 group">
          <div className="pointer-events-none absolute inset-x-0 h-1 rounded-full bg-white/[0.08] overflow-hidden">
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
        <span className="hidden @[500px]:inline font-mono text-[10px] @[520px]:text-[10.5px] tabular-nums text-slate-400 shrink-0">
          {formatTimecode(totalDuration, fps)}
        </span>

        {/* Audio Volume Slider + Mute */}
        <div
          className="flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/[0.03] border border-white/[0.08] shrink-0"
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
            aria-pressed={isMuted}
            className={`glow-btn w-6 h-6 rounded border flex items-center justify-center ${
              isMuted || previewVolume === 0
                ? 'text-rose-300 bg-rose-500/12 border-rose-400/30'
                : 'text-slate-200 bg-white/[0.04] border-white/[0.08] hover:text-white'
            }`}
            title={isMuted ? 'Unmute preview audio' : 'Mute preview audio'}
            aria-label={isMuted ? 'Unmute preview audio' : 'Mute preview audio'}
          >
            {isMuted || previewVolume === 0 ? (
              <VolumeX className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            ) : previewVolume <= 50 ? (
              <Volume1 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            )}
          </button>

          <input
            type="range"
            min={0}
            max={100}
            value={isMuted ? 0 : previewVolume}
            onChange={(e) => onChangePreviewVolume?.(Number(e.target.value))}
            className="w-12 @[440px]:w-16 @[640px]:w-20 studio-slider cursor-pointer"
            aria-label="Preview audio volume"
            title={`Preview audio volume: ${isMuted ? 0 : previewVolume}%`}
          />
          <span className="hidden @[760px]:inline font-mono text-[10px] text-slate-400 w-7 text-right">
            {isMuted ? 0 : previewVolume}%
          </span>
        </div>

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
          className={`glow-btn h-6 @[520px]:h-7 px-1.5 @[520px]:px-2 rounded-md text-[10.5px] font-medium border flex items-center gap-1 whitespace-nowrap shrink-0 ${
            previewScale === 'half'
              ? 'text-amber-300 bg-amber-500/12 border-amber-400/30'
              : 'text-teal-300 bg-teal-500/12 border-teal-400/30'
          }`}
          title="Toggle preview render resolution (HD Preview / 1/2 Res)"
        >
          <Monitor className="w-3 h-3 shrink-0" />
          <span className="@[620px]:hidden">{previewScale === 'half' ? '1/2' : 'HD'}</span>
          <span className="hidden @[620px]:inline">
            {previewScale === 'half' ? '1/2 Res' : 'HD'}
          </span>
        </button>
      </div>
    </section>
  );
}
