import {
  ASPECT_RATIO_DIMENSIONS,
  AspectRatio,
  ClipKeyframe,
  MediaAsset,
  TimelineClip,
  TrackControlState,
  isAudioTrack,
  isVisualPayloadClip,
} from '../types/editor';
import { hasVisibleMaskAlpha, resolveCutoutMaskCanvas } from './aiCutoutEngine';

export interface SceneFocusPoint {
  /** Normalized horizontal focal center in source media [0..1] (0=left, 0.5=center, 1=right) */
  u: number;
  /** Normalized vertical focal center in source media [0..1] (0=top, 0.5=center, 1=bottom) */
  v: number;
  /** Detection confidence [0..1] */
  confidence: number;
  method: 'cutout-mask' | 'motion-saliency' | 'saliency' | 'fallback';
}

export interface SampledSceneFocusFrame {
  localTime: number;
  focus: SceneFocusPoint;
}

const SAMPLE_W = 96;
const SAMPLE_H = 54;
let sharedSampleCanvas: HTMLCanvasElement | null = null;
let sharedSampleCtx: CanvasRenderingContext2D | null = null;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function getSampleContext(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  if (!sharedSampleCanvas) {
    sharedSampleCanvas = document.createElement('canvas');
    sharedSampleCanvas.width = SAMPLE_W;
    sharedSampleCanvas.height = SAMPLE_H;
    sharedSampleCtx = sharedSampleCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!sharedSampleCtx) return null;
  return { canvas: sharedSampleCanvas, ctx: sharedSampleCtx };
}

/**
 * Pure RGBA pixel-buffer main-scene focal point detector.
 * Optionally blends frame-to-frame motion difference (`prevData`) so moving
 * subjects (walking speakers, cars, characters) are actively tracked cleanly.
 */
export function detectSceneFocusFromRgba(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  prevData?: Uint8ClampedArray | null
): SceneFocusPoint {
  if (!data || data.length < w * h * 4 || w < 8 || h < 8) {
    return { u: 0.5, v: 0.45, confidence: 0, method: 'fallback' };
  }

  const hasPrev = Boolean(prevData && prevData.length >= w * h * 4);

  // Estimate border / background reference color from outer margin (skip pure black letterbox)
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgSamples = 0;
  const lum = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const isOuterY =
      y < Math.max(2, Math.floor(h * 0.1)) || y >= h - Math.max(2, Math.floor(h * 0.1));
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      const yLum = 0.299 * r + 0.587 * g + 0.114 * b;
      lum[y * w + x] = yLum;

      const isOuterX =
        x < Math.max(2, Math.floor(w * 0.08)) || x >= w - Math.max(2, Math.floor(w * 0.08));
      if ((isOuterX || isOuterY) && a > 32 && yLum > 8) {
        bgR += r;
        bgG += g;
        bgB += b;
        bgSamples += 1;
      }
    }
  }

  if (bgSamples > 0) {
    bgR /= bgSamples;
    bgG /= bgSamples;
    bgB /= bgSamples;
  }

  const GRID_X = 8;
  const GRID_Y = 6;
  const cellScore = new Float64Array(GRID_X * GRID_Y);
  const cellU = new Float64Array(GRID_X * GRID_Y);
  const cellV = new Float64Array(GRID_X * GRID_Y);

  let totalScore = 0;
  let sumU = 0;
  let sumV = 0;
  let motionEnergySum = 0;

  for (let y = 1; y < h - 1; y++) {
    const ny = (y + 0.5) / h;
    if (ny < 0.04 || ny > 0.96) continue;
    const gy = Math.min(GRID_Y - 1, Math.floor(ny * GRID_Y));

    for (let x = 1; x < w - 1; x++) {
      const nx = (x + 0.5) / w;
      if (nx < 0.04 || nx > 0.96) continue;

      const p = y * w + x;
      const idx = p * 4;
      const a = data[idx + 3];
      if (a < 32) continue;

      const yLum = lum[p];
      if (yLum < 7) continue;

      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      const gxLum = Math.abs(lum[p + 1] - lum[p - 1]);
      const gyLum = Math.abs(lum[p + w] - lum[p - w]);
      const edgeEnergy = Math.min(255, (gxLum + gyLum) * 0.85) / 255;

      const bgContrast =
        bgSamples > 0
          ? (Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB)) / (3 * 255)
          : 0;

      let motionBoost = 0;
      if (hasPrev && prevData) {
        const diff =
          (Math.abs(r - prevData[idx]) +
            Math.abs(g - prevData[idx + 1]) +
            Math.abs(b - prevData[idx + 2])) /
          (3 * 255);
        if (diff > 0.055) {
          motionBoost = Math.min(1, (diff - 0.055) * 2.4);
          motionEnergySum += motionBoost;
        }
      }

      const isWarmSkin =
        r > 70 &&
        g > 40 &&
        b > 20 &&
        r > g &&
        g >= b * 0.92 &&
        r - Math.min(g, b) > 14 &&
        ny >= 0.1 &&
        ny <= 0.72;
      const skinBoost = isWarmSkin ? 0.35 : 0;

      const dx = (nx - 0.5) / 0.5;
      const dy = (ny - 0.45) / 0.55;
      const centerWeight = 0.55 + 0.45 * Math.exp(-(dx * dx * 0.65 + dy * dy * 0.65));

      const rawScore =
        motionBoost * 1.85 + edgeEnergy * 1.05 + bgContrast * 0.85 + skinBoost;
      const score =
        rawScore > 0.14 ? Math.pow(rawScore, 1.35) * centerWeight * (a / 255) : 0;
      if (score <= 0) continue;

      totalScore += score;
      sumU += nx * score;
      sumV += ny * score;

      const gx = Math.min(GRID_X - 1, Math.floor(nx * GRID_X));
      const cIdx = gy * GRID_X + gx;
      cellScore[cIdx] += score;
      cellU[cIdx] += nx * score;
      cellV[cIdx] += ny * score;
    }
  }

  if (totalScore <= 0.001) {
    return { u: 0.5, v: 0.45, confidence: 0.1, method: 'fallback' };
  }

  const globalU = sumU / totalScore;
  const globalV = sumV / totalScore;

  let bestClusterScore = -1;
  let bestClusterU = globalU;
  let bestClusterV = globalV;

  for (let cy = 0; cy < GRID_Y - 1; cy++) {
    for (let cx = 0; cx < GRID_X - 1; cx++) {
      let cs = 0;
      let cu = 0;
      let cv = 0;
      for (let oy = 0; oy < 2; oy++) {
        for (let ox = 0; ox < 2; ox++) {
          const ci = (cy + oy) * GRID_X + (cx + ox);
          cs += cellScore[ci];
          cu += cellU[ci];
          cv += cellV[ci];
        }
      }
      if (cs > bestClusterScore) {
        bestClusterScore = cs;
        bestClusterU = cs > 0 ? cu / cs : globalU;
        bestClusterV = cs > 0 ? cv / cs : globalV;
      }
    }
  }

  const blendedU = clamp(bestClusterU * 0.68 + globalU * 0.32, 0.08, 0.92);
  const blendedV = clamp(bestClusterV * 0.68 + globalV * 0.32, 0.12, 0.86);
  const confidence = clamp(bestClusterScore / Math.max(totalScore * 0.45, 0.001), 0.25, 1);

  return {
    u: Math.round(blendedU * 1000) / 1000,
    v: Math.round(blendedV * 1000) / 1000,
    confidence: Math.round(confidence * 100) / 100,
    method: hasPrev && motionEnergySum > 8 ? 'motion-saliency' : 'saliency',
  };
}

export function detectSceneFocusFromMaskCanvas(mask: HTMLCanvasElement): SceneFocusPoint | null {
  if (typeof document === 'undefined' || !hasVisibleMaskAlpha(mask)) return null;
  const sampler = getSampleContext();
  if (!sampler) return null;
  const { ctx } = sampler;
  ctx.clearRect(0, 0, SAMPLE_W, SAMPLE_H);
  ctx.drawImage(mask, 0, 0, SAMPLE_W, SAMPLE_H);
  const imgData = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;

  let alphaSum = 0;
  let uSum = 0;
  let vSum = 0;
  for (let y = 0; y < SAMPLE_H; y++) {
    const ny = (y + 0.5) / SAMPLE_H;
    for (let x = 0; x < SAMPLE_W; x++) {
      const a = imgData[(y * SAMPLE_W + x) * 4 + 3];
      if (a < 28) continue;
      const w = a / 255;
      alphaSum += w;
      uSum += ((x + 0.5) / SAMPLE_W) * w;
      vSum += ny * w;
    }
  }
  if (alphaSum <= 1) return null;
  return {
    u: clamp(Math.round((uSum / alphaSum) * 1000) / 1000, 0.08, 0.92),
    v: clamp(Math.round((vSum / alphaSum) * 1000) / 1000, 0.12, 0.86),
    confidence: 0.95,
    method: 'cutout-mask',
  };
}

export function captureSampleFrameRgba(el: CanvasImageSource | undefined): Uint8ClampedArray | null {
  if (!el || typeof document === 'undefined') return null;

  let ready = false;
  if (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement) {
    ready = el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0;
  } else if (typeof HTMLImageElement !== 'undefined' && el instanceof HTMLImageElement) {
    ready = el.complete && el.naturalWidth > 0 && el.naturalHeight > 0;
  } else if (typeof ImageBitmap !== 'undefined' && el instanceof ImageBitmap) {
    ready = el.width > 0 && el.height > 0;
  } else if (typeof HTMLCanvasElement !== 'undefined' && el instanceof HTMLCanvasElement) {
    ready = el.width > 0 && el.height > 0;
  }

  if (!ready) return null;
  const sampler = getSampleContext();
  if (!sampler) return null;
  try {
    const { ctx } = sampler;
    ctx.clearRect(0, 0, SAMPLE_W, SAMPLE_H);
    ctx.drawImage(el, 0, 0, SAMPLE_W, SAMPLE_H);
    return new Uint8ClampedArray(ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data);
  } catch {
    return null;
  }
}

export function detectMediaSceneFocus(
  el: CanvasImageSource | undefined,
  clip: TimelineClip,
  mediaTime: number,
  prevFrameRgba?: Uint8ClampedArray | null
): SceneFocusPoint {
  if (clip.bgRemovalCutout && el && typeof document !== 'undefined') {
    const { srcW, srcH } = resolveSourceDimensions(el, {
      id: clip.assetId,
      name: clip.name,
      type: 'video',
      url: '',
      duration: clip.duration,
    });
    const cachedMask = resolveCutoutMaskCanvas({
      clipKey: `${clip.id}:${clip.assetId}`,
      assetId: clip.assetId,
      assetType: 'video',
      source: el,
      srcW,
      srcH,
      mediaTime,
      cutoutModel: clip.cutoutModel ?? 'auto',
      isLivePlayback: true,
    });
    if (cachedMask) {
      const maskFocus = detectSceneFocusFromMaskCanvas(cachedMask);
      if (maskFocus) return maskFocus;
    }
  }

  const frameData = captureSampleFrameRgba(el);
  if (!frameData) {
    return { u: 0.5, v: 0.45, confidence: 0, method: 'fallback' };
  }
  return detectSceneFocusFromRgba(frameData, SAMPLE_W, SAMPLE_H, prevFrameRgba);
}

export function resolveSourceDimensions(
  el: CanvasImageSource | undefined,
  _asset: MediaAsset,
  fallbackRatio: AspectRatio = '16:9'
): { srcW: number; srcH: number } {
  if (el) {
    if (
      typeof HTMLVideoElement !== 'undefined' &&
      el instanceof HTMLVideoElement &&
      el.videoWidth > 0 &&
      el.videoHeight > 0
    ) {
      return { srcW: el.videoWidth, srcH: el.videoHeight };
    }
    if (
      typeof HTMLImageElement !== 'undefined' &&
      el instanceof HTMLImageElement &&
      el.naturalWidth > 0 &&
      el.naturalHeight > 0
    ) {
      return { srcW: el.naturalWidth, srcH: el.naturalHeight };
    }
    if (
      typeof ImageBitmap !== 'undefined' &&
      el instanceof ImageBitmap &&
      el.width > 0 &&
      el.height > 0
    ) {
      return { srcW: el.width, srcH: el.height };
    }
    if (
      typeof HTMLCanvasElement !== 'undefined' &&
      el instanceof HTMLCanvasElement &&
      el.width > 0 &&
      el.height > 0
    ) {
      return { srcW: el.width, srcH: el.height };
    }
  }
  const dims = ASPECT_RATIO_DIMENSIONS[fallbackRatio];
  return { srcW: dims.width, srcH: dims.height };
}

function focusToClipCoords(params: {
  focus: SceneFocusPoint;
  srcW: number;
  srcH: number;
  targetDims: { width: number; height: number };
  scalePct: number;
  sxMult: number;
  syMult: number;
}): { x: number; y: number; maxShiftX: number; maxShiftY: number } {
  const { focus, srcW, srcH, targetDims, scalePct, sxMult, syMult } = params;
  const baseScale = Math.max(
    targetDims.width / Math.max(1, srcW),
    targetDims.height / Math.max(1, srcH)
  );
  const drawW = srcW * baseScale * (scalePct / 100) * sxMult;
  const drawH = srcH * baseScale * (scalePct / 100) * syMult;

  const rawX = -(focus.u - 0.5) * (drawW / targetDims.width) * 100;
  const rawY = -(focus.v - 0.5) * (drawH / targetDims.height) * 100;

  const maxShiftX = Math.max(0, (drawW - targetDims.width) / (2 * targetDims.width)) * 100;
  const maxShiftY = Math.max(0, (drawH - targetDims.height) / (2 * targetDims.height)) * 100;

  const x = maxShiftX < 0.05 ? 0 : clamp(round1(rawX), -round1(maxShiftX), round1(maxShiftX));
  const y = maxShiftY < 0.05 ? 0 : clamp(round1(rawY), -round1(maxShiftY), round1(maxShiftY));

  return { x, y, maxShiftX, maxShiftY };
}

/**
 * Builds smooth motion-following keyframes across sampled timeline frames so
 * camera framing tracks moving subjects automatically across Preview and Export.
 */
export function buildMotionTrackingClipPatch(params: {
  clip: TimelineClip;
  asset: MediaAsset;
  targetRatio: AspectRatio;
  samples: SampledSceneFocusFrame[];
  srcW: number;
  srcH: number;
}): Partial<TimelineClip> | null {
  const { clip, asset, targetRatio, samples, srcW, srcH } = params;
  if (!isVisualPayloadClip(clip) || asset.type === 'motion' || samples.length === 0) {
    return null;
  }

  const targetDims = ASPECT_RATIO_DIMENSIONS[targetRatio];
  const nextScale = Math.max(100, clip.scale ?? 100);
  const sxMult = clamp((clip.scaleX ?? 100) / 100, 0.05, 5);
  const syMult = clamp((clip.scaleY ?? 100) / 100, 0.05, 5);

  const sorted = [...samples].sort((a, b) => a.localTime - b.localTime);

  // Temporal EMA + deadzone smoothing to eliminate micro-jitter while preserving real motion pans
  const smoothedFocus: Array<{ localTime: number; u: number; v: number }> = [];
  let emaU = sorted[0].focus.u;
  let emaV = sorted[0].focus.v;
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    const du = s.focus.u - emaU;
    const dv = s.focus.v - emaV;
    const dist = Math.hypot(du, dv);
    if (dist > 0.032) {
      const alpha = dist > 0.22 ? 0.78 : 0.56;
      emaU += du * alpha;
      emaV += dv * alpha;
    }
    smoothedFocus.push({ localTime: s.localTime, u: emaU, v: emaV });
  }

  const rawPoints = smoothedFocus.map((pt) => {
    const coords = focusToClipCoords({
      focus: { u: pt.u, v: pt.v, confidence: 1, method: 'motion-saliency' },
      srcW,
      srcH,
      targetDims,
      scalePct: nextScale,
      sxMult,
      syMult,
    });
    return {
      time: clamp(round2(pt.localTime), 0, Math.max(0.05, clip.duration)),
      x: coords.x,
      y: coords.y,
      maxShiftX: coords.maxShiftX,
      maxShiftY: coords.maxShiftY,
    };
  });

  const first = rawPoints[0];
  if (first.maxShiftX < 0.05 && first.maxShiftY < 0.05) {
    return {
      mediaFitMode: 'cover',
      scale: nextScale,
      x: 0,
      y: 0,
      keyframes: undefined,
      smartReframe: true,
    };
  }

  // Collapse static tracks into a clean fixed focus point
  let minX = first.x;
  let maxX = first.x;
  let minY = first.y;
  let maxY = first.y;
  for (const pt of rawPoints) {
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y);
    maxY = Math.max(maxY, pt.y);
  }

  if (maxX - minX < 2.2 && maxY - minY < 2.2) {
    const avgX = round1(rawPoints.reduce((s, p) => s + p.x, 0) / rawPoints.length);
    const avgY = round1(rawPoints.reduce((s, p) => s + p.y, 0) / rawPoints.length);
    return {
      mediaFitMode: 'cover',
      scale: nextScale,
      x: avgX,
      y: avgY,
      keyframes: undefined,
      smartReframe: true,
    };
  }

  // Keep keyframe waypoints at meaningful changes + endpoints
  const compact: Array<{ time: number; x: number; y: number }> = [
    { time: 0, x: rawPoints[0].x, y: rawPoints[0].y },
  ];
  for (let i = 1; i < rawPoints.length - 1; i++) {
    const prev = compact[compact.length - 1];
    const cur = rawPoints[i];
    if (
      cur.time - prev.time >= 0.35 &&
      (Math.abs(cur.x - prev.x) >= 2.0 || Math.abs(cur.y - prev.y) >= 2.0)
    ) {
      compact.push({ time: cur.time, x: cur.x, y: cur.y });
    }
  }
  const lastRaw = rawPoints[rawPoints.length - 1];
  const endTime = round2(Math.max(0.1, clip.duration));
  if (endTime - compact[compact.length - 1].time < 0.2 && compact.length > 1) {
    compact[compact.length - 1] = { time: endTime, x: lastRaw.x, y: lastRaw.y };
  } else {
    compact.push({ time: endTime, x: lastRaw.x, y: lastRaw.y });
  }

  const keyframes: ClipKeyframe[] = compact.map((pt, idx) => ({
    id: `kf_track_${clip.id}_${idx}`,
    time: pt.time,
    x: pt.x,
    y: pt.y,
    scale: nextScale,
    opacity: clip.opacity ?? 100,
    rotation: clip.rotation ?? 0,
    easing: 'ease-in-out',
  }));

  return {
    mediaFitMode: 'cover',
    scale: nextScale,
    x: keyframes[0].x,
    y: keyframes[0].y,
    keyframes: keyframes.length >= 2 ? keyframes : undefined,
    smartReframe: true,
  };
}

/**
 * Computes immediate synchronous clip transform updates to focus cleanly on the main
 * scene when targeting a new canvas aspect ratio (e.g., converting 16:9 to 9:16).
 */
export function computeReframedClipPatch(params: {
  clip: TimelineClip;
  asset: MediaAsset;
  targetRatio: AspectRatio;
  mediaEl?: CanvasImageSource;
  focus?: SceneFocusPoint;
  mediaTime?: number;
  prevRatio?: AspectRatio;
  forceFocus?: boolean;
}): Partial<TimelineClip> | null {
  const {
    clip,
    asset,
    targetRatio,
    mediaEl,
    mediaTime = 0,
    prevRatio = '16:9',
    forceFocus = false,
  } = params;
  if (!isVisualPayloadClip(clip) || asset.type === 'motion') return null;

  const targetDims = ASPECT_RATIO_DIMENSIONS[targetRatio];
  const { srcW, srcH } = resolveSourceDimensions(mediaEl, asset, prevRatio);

  const isForegroundCutoutOrPip =
    Boolean(clip.bgRemovalCutout || clip.chromaKeyEnabled) ||
    ((clip.scale ?? 100) < 75 && clip.track !== 'V1' && !forceFocus);

  if (isForegroundCutoutOrPip) {
    const safeX = clamp(round1(clip.x), -36, 36);
    const safeY = clamp(round1(clip.y), -40, 40);
    if (safeX === clip.x && safeY === clip.y && clip.smartReframe) return null;
    return {
      x: safeX,
      y: safeY,
      smartReframe: true,
    };
  }

  const focus = params.focus ?? detectMediaSceneFocus(mediaEl, clip, mediaTime);
  const nextScale = Math.max(100, clip.scale ?? 100);
  const sxMult = clamp((clip.scaleX ?? 100) / 100, 0.05, 5);
  const syMult = clamp((clip.scaleY ?? 100) / 100, 0.05, 5);

  const { x: nextX, y: nextY, maxShiftX, maxShiftY } = focusToClipCoords({
    focus,
    srcW,
    srcH,
    targetDims,
    scalePct: nextScale,
    sxMult,
    syMult,
  });

  const patch: Partial<TimelineClip> = {
    mediaFitMode: 'cover',
    scale: nextScale,
    x: nextX,
    y: nextY,
    smartReframe: true,
  };

  if (maxShiftX < 0.05 && maxShiftY < 0.05 && clip.keyframes?.some((k) => k.id.startsWith('kf_track_'))) {
    patch.keyframes = undefined;
  } else if (clip.keyframes && clip.keyframes.length >= 2) {
    patch.keyframes = clip.keyframes.map((kf) => ({
      ...kf,
      scale: Math.max(100, kf.scale),
      x:
        maxShiftX < 0.05
          ? 0
          : clamp(round1(kf.x + (nextX - clip.x)), -round1(maxShiftX), round1(maxShiftX)),
      y:
        maxShiftY < 0.05
          ? 0
          : clamp(round1(kf.y + (nextY - clip.y)), -round1(maxShiftY), round1(maxShiftY)),
    }));
  }

  return patch;
}

export function reframeTimelineClipsForAspectRatio(params: {
  clips: TimelineClip[];
  assetById: Map<string, MediaAsset>;
  targetRatio: AspectRatio;
  prevRatio: AspectRatio;
  mediaMap?: Map<string, CanvasImageSource>;
  currentTime: number;
  trackSettings?: Record<string, TrackControlState>;
}): { clips: TimelineClip[]; reframedCount: number } {
  const { clips, assetById, targetRatio, prevRatio, mediaMap, currentTime, trackSettings } = params;
  const prevDims = ASPECT_RATIO_DIMENSIONS[prevRatio];
  const targetDims = ASPECT_RATIO_DIMENSIONS[targetRatio];
  const narrowedWidth = targetDims.width / targetDims.height < prevDims.width / prevDims.height - 0.05;

  let reframedCount = 0;

  const nextClips = clips.map((clip) => {
    if (isAudioTrack(clip.track)) return clip;
    if (trackSettings?.[clip.track]?.locked) return clip;

    if (clip.textConfig || clip.stickerConfig) {
      if (!narrowedWidth) return clip;
      const clampedX = clamp(round1(clip.x), -34, 34);
      const clampedY = clamp(round1(clip.y), -44, 44);
      if (clampedX === clip.x && clampedY === clip.y) return clip;
      return { ...clip, x: clampedX, y: clampedY };
    }

    const asset = assetById.get(clip.assetId);
    if (!asset || asset.type === 'motion') return clip;

    const el = mediaMap?.get(asset.id);
    const localT = clamp(currentTime - clip.startTime, 0, clip.duration);
    const mediaTime = Math.max(0, (clip.sourceOffset ?? 0) + localT * (clip.speed ?? 1));

    const patch = computeReframedClipPatch({
      clip,
      asset,
      targetRatio,
      mediaEl: el,
      mediaTime,
      prevRatio,
    });

    if (!patch) return clip;
    reframedCount += 1;
    return { ...clip, ...patch };
  });

  return { clips: nextClips, reframedCount };
}
