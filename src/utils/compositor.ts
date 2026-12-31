import {
  AudioWaveStyle,
  BlendMode,
  CaptionActiveMode,
  FILTER_PRESET_VALUES,
  FramePreset,
  getTrackLayerRank,
  isCustomPixelBlendMode,
  isRenderablePayloadClip,
  isVisualPayloadClip,
  KeyframeEasing,
  LowerThirdBadgeIcon,
  LowerThirdVariant,
  MediaAsset,
  OutlineEffectPreset,
  SOCIAL_PLATFORM_CATALOG,
  SocialPlatformId,
  SubscribeButtonVariant,
  TimelineClip,
  toCanvasBlendOperation,
  TrackId,
} from '../types/editor';
import {
  applySilhouetteBorderToCanvas,
  buildRefinedCutoutMask,
  hasSourceAlphaTransparency,
  hasVisibleMaskAlpha,
  resolveCutoutDecontaminatedSource,
  resolveCutoutMaskCanvas,
} from './aiCutoutEngine';
import {
  buildCanvasFontFamilyStack,
  ensureScriptFontLoaded,
  isRtlText,
} from './languageSupport';
import { resolveActiveBoxTextColor } from './captions';
import { expandCompoundClips } from './compoundClips';
import { clamp } from './time';

/**
 * Computes active spoken word index weighted 50% by word count and 50% by character length
 * so short words and longer words track natural speech cadence smoothly.
 */
export function getWeightedActiveWordIndex(
  words: string[],
  localTime: number,
  clipDuration: number
): number {
  if (words.length === 0) return -1;
  if (words.length === 1) return 0;
  const safeLocal = Number.isFinite(localTime) ? localTime : 0;
  const safeDur = Number.isFinite(clipDuration) ? Math.max(0.05, clipDuration) : 0.05;
  const progressNorm = clamp(safeLocal / safeDur, 0, 0.9999);
  const weights = words.map((w) => {
    const cleanLen = Math.max(1, w.replace(/[\s.,!?;:'"()-]/g, '').length);
    return 2.5 + clamp(cleanLen, 1, 12);
  });
  const totalW = weights.reduce((acc, val) => acc + val, 0);
  const targetW = progressNorm * totalW;
  let accum = 0;
  for (let i = 0; i < words.length; i++) {
    accum += weights[i];
    if (targetW < accum) return i;
  }
  return words.length - 1;
}

function drawRoundedOrRectPath(
  cCtx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  cCtx.beginPath();
  if (typeof cCtx.roundRect === 'function' && radius > 0) {
    cCtx.roundRect(x, y, w, h, radius);
  } else {
    cCtx.rect(x, y, w, h);
  }
}

export function drawUnifiedFrameBorder(
  cCtx: CanvasRenderingContext2D,
  srcW: number,
  srcH: number,
  options: {
    effect: OutlineEffectPreset;
    color: string;
    secondaryColor: string;
    widthPx: number;
    roundedPx: number;
    opacity: number;
    timeSec: number;
  }
): void {
  const { effect, color, secondaryColor, widthPx, roundedPx, opacity, timeSec } = options;
  const bw = clamp(widthPx, 1, Math.min(srcW, srcH) * 0.25);
  const bo = clamp(opacity, 0, 1);
  if (bo <= 0.01) return;

  // Clip media corners cleanly when rounded corner radius > 0
  if (roundedPx > 0) {
    cCtx.save();
    cCtx.globalCompositeOperation = 'destination-in';
    cCtx.fillStyle = '#FFFFFF';
    drawRoundedOrRectPath(cCtx, 0, 0, srcW, srcH, roundedPx);
    cCtx.fill();
    cCtx.restore();
  }

  cCtx.save();
  cCtx.globalAlpha = bo;
  const half = bw / 2;
  const boxW = Math.max(2, srcW - bw);
  const boxH = Math.max(2, srcH - bw);
  const r = Math.max(0, roundedPx - half * 0.5);

  if (effect === 'double') {
    const outerW = Math.max(1.5, bw * 0.45);
    const outerHalf = outerW / 2;
    cCtx.strokeStyle = color;
    cCtx.lineWidth = outerW;
    drawRoundedOrRectPath(
      cCtx,
      outerHalf,
      outerHalf,
      Math.max(2, srcW - outerW),
      Math.max(2, srcH - outerW),
      Math.max(0, roundedPx - outerHalf * 0.5)
    );
    cCtx.stroke();

    const inset = bw * 1.15;
    const innerW = Math.max(1.2, bw * 0.34);
    if (srcW > inset * 2 + 4 && srcH > inset * 2 + 4) {
      cCtx.strokeStyle = secondaryColor;
      cCtx.lineWidth = innerW;
      drawRoundedOrRectPath(
        cCtx,
        inset,
        inset,
        srcW - inset * 2,
        srcH - inset * 2,
        Math.max(0, roundedPx - inset)
      );
      cCtx.stroke();
    }
    cCtx.restore();
    return;
  }

  if (effect === 'dashed' && typeof cCtx.setLineDash === 'function') {
    cCtx.setLineDash([Math.max(6, bw * 2.1), Math.max(4, bw * 1.35)]);
  }

  if (effect === 'gradient' || effect === 'electro') {
    const grad = cCtx.createLinearGradient(0, 0, srcW, srcH);
    if (effect === 'electro') {
      const shift = 0.5 + 0.4 * Math.sin(timeSec * 5.2);
      grad.addColorStop(0, color);
      grad.addColorStop(clamp(shift, 0.15, 0.85), secondaryColor);
      grad.addColorStop(1, '#FFFFFF');
    } else {
      grad.addColorStop(0, color);
      grad.addColorStop(0.55, secondaryColor);
      grad.addColorStop(1, color);
    }
    cCtx.strokeStyle = grad;
  } else {
    cCtx.strokeStyle = color;
  }

  if (effect === 'neon' || effect === 'electro') {
    const pulse = effect === 'electro' ? 0.8 + 0.35 * Math.sin(timeSec * 8) : 1;
    cCtx.shadowColor = effect === 'electro' ? secondaryColor : color;
    cCtx.shadowBlur = Math.max(8, bw * 2.2 * pulse);
  } else if (effect === 'shadow') {
    cCtx.shadowColor = secondaryColor;
    cCtx.shadowBlur = Math.max(8, bw * 1.6);
    cCtx.shadowOffsetX = Math.max(2, bw * 0.45);
    cCtx.shadowOffsetY = Math.max(3, bw * 0.55);
  }

  cCtx.lineWidth = bw;
  drawRoundedOrRectPath(cCtx, half, half, boxW, boxH, r);
  cCtx.stroke();

  if (effect === 'neon' || effect === 'electro') {
    cCtx.shadowBlur = Math.max(3, bw * 0.7);
    cCtx.stroke();
  }

  cCtx.restore();
}

export type LoadedMediaMap = Map<string, HTMLImageElement | HTMLVideoElement | ImageBitmap>;

export interface CachedVideoFrame {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  assetId: string;
  mediaTime: number;
  lastUsedSeq: number;
}

const MAX_VIDEO_FRAME_CACHE_ENTRIES = 24;
const lastVideoFrameCache = new Map<string, CachedVideoFrame>();
let videoFrameSeq = 0;

interface CachedStaticCutoutResult {
  canvas: HTMLCanvasElement;
  maskRef: HTMLCanvasElement | null;
  decontamRef: HTMLCanvasElement | null;
  signature: string;
  lastUsedSeq: number;
}
const MAX_STATIC_CUTOUT_CACHE_ENTRIES = 16;
const staticCutoutEffectCache = new Map<string, CachedStaticCutoutResult>();
let staticCutoutSeq = 0;

interface CachedRefinedVideoMask {
  canvas: HTMLCanvasElement;
  rawMaskRef: HTMLCanvasElement;
  signature: string;
}
const MAX_REFINED_VIDEO_MASK_ENTRIES = 8;
const refinedVideoMaskCache = new Map<string, CachedRefinedVideoMask>();

export function clearLastVideoFrameCache(): void {
  lastVideoFrameCache.clear();
  staticCutoutEffectCache.clear();
  refinedVideoMaskCache.clear();
  videoFrameSeq = 0;
  staticCutoutSeq = 0;
}

export interface ResolvedVideoSource {
  source: CanvasImageSource;
  srcW: number;
  srcH: number;
  fromCache: boolean;
}

/**
 * Resolves a decodable draw source for an HTMLVideoElement.
 * Captures the latest valid decoded frame per clip (`clipKey`), and returns that
 * cached frame whenever the browser clears the video surface during `seeking` or
 * `readyState < 2`, preventing black flashes during scrubbing, playback, or cuts.
 */
export function resolveVideoVisualSource(
  clipKey: string,
  assetId: string,
  el: HTMLVideoElement,
  allowAssetFallback: boolean,
  createCanvas: (w: number, h: number) => HTMLCanvasElement | null = (w, h) => {
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  },
  isLivePlayback = false,
  skipSnapshotCache = false
): ResolvedVideoSource | null {
  const ready =
    el.readyState >= 2 &&
    !el.seeking &&
    el.videoWidth > 0 &&
    el.videoHeight > 0;

  if (ready) {
    if (skipSnapshotCache) {
      return {
        source: el,
        srcW: el.videoWidth,
        srcH: el.videoHeight,
        fromCache: false,
      };
    }
    const existing = lastVideoFrameCache.get(clipKey);
    const curTime = Number.isFinite(el.currentTime) ? el.currentTime : 0;
    const minDelta = isLivePlayback ? 0.18 : 0.02;
    const shouldSnapshot =
      !existing ||
      existing.assetId !== assetId ||
      existing.width !== el.videoWidth ||
      existing.height !== el.videoHeight ||
      Math.abs(existing.mediaTime - curTime) >= minDelta;

    if (shouldSnapshot) {
      const maxDim = isLivePlayback ? 640 : 1280;
      const scale = Math.min(1, maxDim / Math.max(el.videoWidth, el.videoHeight, 1));
      const snapW = Math.max(2, Math.round(el.videoWidth * scale));
      const snapH = Math.max(2, Math.round(el.videoHeight * scale));
      const snapCanvas = existing?.canvas ?? createCanvas(snapW, snapH);
      if (snapCanvas) {
        if (snapCanvas.width !== snapW || snapCanvas.height !== snapH) {
          snapCanvas.width = snapW;
          snapCanvas.height = snapH;
        }
        const sCtx = snapCanvas.getContext('2d');
        if (sCtx) {
          try {
            sCtx.clearRect(0, 0, snapW, snapH);
            sCtx.drawImage(el, 0, 0, snapW, snapH);
            if (!existing && lastVideoFrameCache.size >= MAX_VIDEO_FRAME_CACHE_ENTRIES) {
              let oldestKey: string | null = null;
              let oldestSeq = Infinity;
              for (const [k, entry] of lastVideoFrameCache.entries()) {
                if (entry.lastUsedSeq < oldestSeq) {
                  oldestSeq = entry.lastUsedSeq;
                  oldestKey = k;
                }
              }
              if (oldestKey) lastVideoFrameCache.delete(oldestKey);
            }
            lastVideoFrameCache.set(clipKey, {
              canvas: snapCanvas,
              width: el.videoWidth,
              height: el.videoHeight,
              assetId,
              mediaTime: curTime,
              lastUsedSeq: ++videoFrameSeq,
            });
          } catch {
            // Ignore cross-origin / transient draw failures
          }
        }
      }
    } else if (existing) {
      existing.lastUsedSeq = ++videoFrameSeq;
    }

    return {
      source: el,
      srcW: el.videoWidth,
      srcH: el.videoHeight,
      fromCache: false,
    };
  }

  // Video is seeking or buffering (< HAVE_CURRENT_DATA): draw cached last-good frame instead of black!
  const cached = lastVideoFrameCache.get(clipKey);
  if (cached && cached.assetId === assetId && cached.canvas.width > 0 && cached.canvas.height > 0) {
    cached.lastUsedSeq = ++videoFrameSeq;
    return {
      source: cached.canvas,
      srcW: cached.width || cached.canvas.width,
      srcH: cached.height || cached.canvas.height,
      fromCache: true,
    };
  }

  if (allowAssetFallback) {
    const curTime = Number.isFinite(el.currentTime) ? el.currentTime : 0;
    let bestEntry: CachedVideoFrame | null = null;
    let bestDelta = Infinity;
    for (const entry of lastVideoFrameCache.values()) {
      if (entry.assetId !== assetId || entry.canvas.width <= 0) continue;
      const delta = Math.abs(entry.mediaTime - curTime);
      if (delta < 2.0 && delta < bestDelta) {
        bestDelta = delta;
        bestEntry = entry;
      }
    }
    if (bestEntry) {
      bestEntry.lastUsedSeq = ++videoFrameSeq;
      return {
        source: bestEntry.canvas,
        srcW: bestEntry.width || bestEntry.canvas.width,
        srcH: bestEntry.height || bestEntry.canvas.height,
        fromCache: true,
      };
    }
  }

  return null;
}

const assetMapCache = new WeakMap<MediaAsset[], Map<string, MediaAsset>>();
function getAssetByIdMap(assets: MediaAsset[]): Map<string, MediaAsset> {
  let map = assetMapCache.get(assets);
  if (!map) {
    map = new Map(assets.map((a) => [a.id, a]));
    assetMapCache.set(assets, map);
  }
  return map;
}

const scratchCanvases: Record<string, HTMLCanvasElement> = {};
const staticChromaKeyCache = new Map<string, HTMLCanvasElement>();
const MAX_STATIC_CHROMA_ENTRIES = 12;

function getScratchCanvas(key: string, width: number, height: number): HTMLCanvasElement {
  let c = scratchCanvases[key];
  if (!c) {
    c = document.createElement('canvas');
    scratchCanvases[key] = c;
  }
  const w = Math.max(2, Math.round(width));
  const h = Math.max(2, Math.round(height));
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
}

function drawFastBlurredImage(
  targetCtx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  blurPx: number,
  extraFilter = '',
  downsampleFactor = 4
): boolean {
  if (typeof document === 'undefined' || dw < 8 || dh < 8 || blurPx <= 0.4) return false;
  const factor = clamp(downsampleFactor, 2, 8);
  const smallW = Math.max(24, Math.round(dw / factor));
  const smallH = Math.max(24, Math.round(dh / factor));
  const buf = getScratchCanvas('fastBlurBuf', smallW, smallH);
  const bCtx = buf.getContext('2d');
  if (!bCtx) return false;
  bCtx.save();
  bCtx.imageSmoothingEnabled = true;
  bCtx.imageSmoothingQuality = 'low';
  bCtx.clearRect(0, 0, smallW, smallH);
  const scaledBlur = Math.max(0.6, blurPx / factor);
  bCtx.filter = extraFilter
    ? `blur(${scaledBlur.toFixed(1)}px) ${extraFilter}`
    : `blur(${scaledBlur.toFixed(1)}px)`;
  bCtx.drawImage(source, 0, 0, smallW, smallH);
  bCtx.filter = 'none';
  bCtx.restore();

  targetCtx.save();
  targetCtx.imageSmoothingEnabled = true;
  targetCtx.imageSmoothingQuality = 'medium';
  targetCtx.drawImage(buf, dx, dy, dw, dh);
  targetCtx.restore();
  return true;
}

function getOrComputeStaticChromaKeyCanvas(
  cacheKey: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  chromaColor: string,
  chromaTolerance: number,
  chromaSpill: number
): HTMLCanvasElement {
  const existing = staticChromaKeyCache.get(cacheKey);
  if (existing) {
    // Refresh LRU position
    staticChromaKeyCache.delete(cacheKey);
    staticChromaKeyCache.set(cacheKey, existing);
    return existing;
  }

  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(srcW));
  c.height = Math.max(2, Math.round(srcH));
  const cCtx = c.getContext('2d', { willReadFrequently: true });
  if (cCtx) {
    cCtx.drawImage(source, 0, 0, c.width, c.height);
    applyChromaKeyToContext(cCtx, c.width, c.height, chromaColor, chromaTolerance, chromaSpill);
  }

  if (staticChromaKeyCache.size >= MAX_STATIC_CHROMA_ENTRIES) {
    const oldest = staticChromaKeyCache.keys().next().value;
    if (oldest) staticChromaKeyCache.delete(oldest);
  }
  staticChromaKeyCache.set(cacheKey, c);
  return c;
}

function applyChromaKeyToContext(
  cCtx: CanvasRenderingContext2D,
  srcW: number,
  srcH: number,
  chromaColor: string,
  chromaTolerance: number,
  chromaSpill: number
): void {
  try {
    const imgData = cCtx.getImageData(0, 0, srcW, srcH);
    const data = imgData.data;
    const hex = chromaColor || '#00b140';
    const rKey = parseInt(hex.slice(1, 3), 16) || 0;
    const gKey = parseInt(hex.slice(3, 5), 16) || 255;
    const bKey = parseInt(hex.slice(5, 7), 16) || 0;
    const tol = clamp((chromaTolerance ?? 35) / 100, 0.05, 0.95);
    const spill = clamp((chromaSpill ?? 20) / 100, 0, 1);
    const outerDist = Math.sqrt(255 * 255 * 3) * tol;
    const innerDist = outerDist * 0.55;
    const outerDistSq = outerDist * outerDist;
    const innerDistSq = innerDist * innerDist;
    const band = Math.max(1, outerDist - innerDist);
    const isBlueKey = bKey > gKey && bKey > rKey;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const dr = r - rKey;
      const dg = g - gKey;
      const db = b - bKey;
      const distSq = dr * dr + dg * dg + db * db;
      if (distSq <= innerDistSq) {
        data[i + 3] = 0;
        continue;
      }
      if (distSq < outerDistSq) {
        const factor = clamp((Math.sqrt(distSq) - innerDist) / band, 0, 1);
        data[i + 3] = Math.round(data[i + 3] * factor);
      }

      if (data[i + 3] > 0 && spill > 0) {
        if (isBlueKey && b > r && b > g) {
          const avgRg = (r + g) * 0.5;
          if (b > avgRg) data[i + 2] = Math.round(b - (b - avgRg) * spill);
        } else if (!isBlueKey && g > r && g > b) {
          const avgRb = (r + b) * 0.5;
          if (g > avgRb) data[i + 1] = Math.round(g - (g - avgRb) * spill);
        }
      }
    }
    cCtx.putImageData(imgData, 0, 0);
  } catch {
    // Ignore cross-origin issues
  }
}

function needsBlendScratchCanvas(mode?: BlendMode, intensity?: number): boolean {
  if (!mode || mode === 'normal') return false;
  const strength = intensity === undefined ? 100 : clamp(intensity, 0, 100);
  return strength > 0.1;
}

function compositeLayerWithBlend(
  outerCtx: CanvasRenderingContext2D,
  fgCanvas: HTMLCanvasElement,
  width: number,
  height: number,
  blendMode?: BlendMode,
  blendIntensity?: number
): void {
  const mode = blendMode ?? 'normal';
  const strength = clamp((blendIntensity ?? 100) / 100, 0, 1);

  if (mode === 'normal' || strength <= 0.001) {
    outerCtx.save();
    outerCtx.globalCompositeOperation = 'source-over';
    outerCtx.drawImage(fgCanvas, 0, 0, width, height);
    outerCtx.restore();
    return;
  }

  const isCustom = isCustomPixelBlendMode(mode);
  const nativeOp = toCanvasBlendOperation(mode);

  // Fast GPU path for all native Canvas2D blend modes at full strength
  if (!isCustom && strength >= 0.995) {
    outerCtx.save();
    outerCtx.globalCompositeOperation = nativeOp;
    outerCtx.drawImage(fgCanvas, 0, 0, width, height);
    outerCtx.restore();
    return;
  }

  // GPU strength-mixed path for native Canvas2D blend modes when Splice Strength < 100%
  if (!isCustom) {
    const normalMix = getScratchCanvas('blendNormalMix', width, height);
    const nCtx = normalMix.getContext('2d');
    const blendMix = getScratchCanvas('blendTargetMix', width, height);
    const bCtx = blendMix.getContext('2d');
    if (nCtx && bCtx) {
      nCtx.clearRect(0, 0, width, height);
      nCtx.globalCompositeOperation = 'source-over';
      nCtx.drawImage(outerCtx.canvas, 0, 0, width, height);
      nCtx.drawImage(fgCanvas, 0, 0, width, height);

      bCtx.clearRect(0, 0, width, height);
      bCtx.globalCompositeOperation = 'source-over';
      bCtx.drawImage(outerCtx.canvas, 0, 0, width, height);
      bCtx.globalCompositeOperation = nativeOp;
      bCtx.drawImage(fgCanvas, 0, 0, width, height);
      bCtx.globalCompositeOperation = 'source-over';

      outerCtx.save();
      outerCtx.globalCompositeOperation = 'copy';
      outerCtx.drawImage(normalMix, 0, 0, width, height);
      outerCtx.globalCompositeOperation = 'source-over';
      outerCtx.globalAlpha = strength;
      outerCtx.drawImage(blendMix, 0, 0, width, height);
      outerCtx.restore();
      return;
    }
  }

  // Exact per-pixel compositor for extended Splice modes (Linear Burn, Darker/Lighter Color,
  // Vivid Light, Linear Light, Pin Light, Hard Mix, Subtract, Divide)
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const fgCtx = fgCanvas.getContext('2d');
  if (!fgCtx) {
    outerCtx.drawImage(fgCanvas, 0, 0, width, height);
    return;
  }

  const dstImg = outerCtx.getImageData(0, 0, w, h);
  const srcImg = fgCtx.getImageData(0, 0, w, h);
  const dst = dstImg.data;
  const src = srcImg.data;
  const len = dst.length;

  const mixChannel = (b: number, s: number): number => {
    switch (mode) {
      case 'linear-burn':
        return Math.max(0, b + s - 255);
      case 'vivid-light':
        if (s <= 127) {
          if (s === 0) return 0;
          return Math.max(0, Math.min(255, 255 - ((255 - b) * 255) / (2 * s)));
        }
        if (s === 255) return 255;
        return Math.max(0, Math.min(255, (b * 255) / (2 * (255 - s))));
      case 'linear-light':
        return Math.max(0, Math.min(255, b + 2 * s - 255));
      case 'pin-light':
        return s < 128 ? Math.min(b, 2 * s) : Math.max(b, 2 * (s - 128));
      case 'hard-mix':
        return b + s >= 255 ? 255 : 0;
      case 'subtract':
        return Math.max(0, b - s);
      case 'divide':
        return s === 0 ? 255 : Math.min(255, (b * 256) / s);
      default:
        return s;
    }
  };

  for (let i = 0; i < len; i += 4) {
    const srcA = src[i + 3];
    if (srcA === 0) continue;

    const sa = srcA / 255;
    const sr = src[i];
    const sg = src[i + 1];
    const sb = src[i + 2];

    const dstA = dst[i + 3];
    if (dstA === 0) {
      dst[i] = sr;
      dst[i + 1] = sg;
      dst[i + 2] = sb;
      dst[i + 3] = srcA;
      continue;
    }

    const da = dstA / 255;
    const br = dst[i];
    const bg = dst[i + 1];
    const bb = dst[i + 2];

    let mr: number;
    let mg: number;
    let mb: number;

    if (mode === 'darker-color') {
      const lumSrc = 0.299 * sr + 0.587 * sg + 0.114 * sb;
      const lumDst = 0.299 * br + 0.587 * bg + 0.114 * bb;
      if (lumSrc < lumDst) {
        mr = sr;
        mg = sg;
        mb = sb;
      } else {
        mr = br;
        mg = bg;
        mb = bb;
      }
    } else if (mode === 'lighter-color') {
      const lumSrc = 0.299 * sr + 0.587 * sg + 0.114 * sb;
      const lumDst = 0.299 * br + 0.587 * bg + 0.114 * bb;
      if (lumSrc > lumDst) {
        mr = sr;
        mg = sg;
        mb = sb;
      } else {
        mr = br;
        mg = bg;
        mb = bb;
      }
    } else {
      mr = mixChannel(br, sr);
      mg = mixChannel(bg, sg);
      mb = mixChannel(bb, sb);
    }

    const blendedR = sr + (mr - sr) * strength;
    const blendedG = sg + (mg - sg) * strength;
    const blendedB = sb + (mb - sb) * strength;

    const outA = sa + da * (1 - sa);
    if (outA <= 0.0001) continue;

    const invDa = 1 - da;
    const invSa = 1 - sa;
    dst[i] = Math.round((invDa * sr * sa + da * blendedR * sa + invSa * br * da) / outA);
    dst[i + 1] = Math.round((invDa * sg * sa + da * blendedG * sa + invSa * bg * da) / outA);
    dst[i + 2] = Math.round((invDa * sb * sa + da * blendedB * sa + invSa * bb * da) / outA);
    dst[i + 3] = Math.round(outA * 255);
  }

  outerCtx.putImageData(dstImg, 0, 0);
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function easeOutElastic(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
}

function easeOutBounceSimple(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) {
    const x = t - 1.5 / d1;
    return n1 * x * x + 0.75;
  }
  if (t < 2.5 / d1) {
    const x = t - 2.25 / d1;
    return n1 * x * x + 0.9375;
  }
  const x = t - 2.625 / d1;
  return n1 * x * x + 0.984375;
}

function applyKeyframeEasing(mode: KeyframeEasing | undefined, rawT: number): number {
  const t = clamp(rawT, 0, 1);
  switch (mode) {
    case 'linear':
      return t;
    case 'ease-in':
      return t * t * t;
    case 'ease-out':
      return 1 - Math.pow(1 - t, 3);
    case 'cubic-bezier':
      return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
    case 'bounce':
      return easeOutBounceSimple(t);
    case 'hold':
      return t >= 1 ? 1 : 0;
    case 'ease-in-out':
    default:
      return easeInOutSine(t);
  }
}

function drawDirectionalMotionBlur(
  targetCtx: CanvasRenderingContext2D,
  srcCanvas: HTMLCanvasElement,
  width: number,
  height: number,
  strength: number,
  baseAlpha: number
) {
  if (baseAlpha <= 0.001) return;
  const s = clamp(strength, 0, 1);
  if (s <= 0.01) {
    targetCtx.save();
    targetCtx.globalAlpha = baseAlpha;
    targetCtx.drawImage(srcCanvas, 0, 0, width, height);
    targetCtx.restore();
    return;
  }
  const maxShift = Math.max(2, width * 0.055 * s);
  const overscanScale = 1 + (maxShift * 2) / Math.max(1, width);
  const dw = width * overscanScale;
  const dh = height * overscanScale;
  const baseY = (height - dh) / 2;
  const baseX = (width - dw) / 2;

  const taps = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];
  const weights = [0.05, 0.08, 0.11, 0.14, 0.24, 0.14, 0.11, 0.08, 0.05];

  targetCtx.save();
  for (let i = 0; i < taps.length; i++) {
    targetCtx.globalAlpha = baseAlpha * weights[i];
    targetCtx.drawImage(srcCanvas, baseX + taps[i] * maxShift, baseY, dw, dh);
  }
  targetCtx.restore();
}

const STAB_W = 64;
const STAB_H = 36;

interface ClipStabilizationState {
  prevLuma: Uint8Array;
  lastSampleTime: number;
  lastVideoClock: number;
  rawX: number;
  rawY: number;
  smoothX: number;
  smoothY: number;
  lastOffsetX: number;
  lastOffsetY: number;
  lastCropScale: number;
}

const stabilizationStateMap = new Map<string, ClipStabilizationState>();
let stabCanvas: HTMLCanvasElement | null = null;
let stabCtx: CanvasRenderingContext2D | null = null;

function getStabilizationContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!stabCanvas) {
    stabCanvas = document.createElement('canvas');
    stabCanvas.width = STAB_W;
    stabCanvas.height = STAB_H;
    stabCtx = stabCanvas.getContext('2d', { willReadFrequently: true });
  }
  return stabCtx;
}

function captureVideoLuma(videoEl: HTMLVideoElement): Uint8Array | null {
  const sCtx = getStabilizationContext();
  if (!sCtx) return null;
  try {
    sCtx.drawImage(videoEl, 0, 0, STAB_W, STAB_H);
    const data = sCtx.getImageData(0, 0, STAB_W, STAB_H).data;
    const luma = new Uint8Array(STAB_W * STAB_H);
    for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
      luma[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }
    return luma;
  } catch {
    return null;
  }
}

function computePatchSad(
  curr: Uint8Array,
  prev: Uint8Array,
  dx: number,
  dy: number
): number {
  let sad = 0;
  // Interior ROI leaving 6px X / 5px Y margin for max shift search
  for (let y = 6; y < STAB_H - 6; y += 2) {
    const py = y + dy;
    const currRow = y * STAB_W;
    const prevRow = py * STAB_W;
    for (let x = 8; x < STAB_W - 8; x += 2) {
      const diff = curr[currRow + x] - prev[prevRow + x + dx];
      sad += diff < 0 ? -diff : diff;
    }
  }
  return sad;
}

function estimateVideoFrameShift(
  clipKey: string,
  videoEl: HTMLVideoElement,
  sampleTime: number,
  strength: number,
  outWidth: number,
  outHeight: number
): { offsetX: number; offsetY: number; cropScale: number } {
  const s = clamp(strength, 0, 1);
  if (s <= 0.01) {
    stabilizationStateMap.delete(clipKey);
    return { offsetX: 0, offsetY: 0, cropScale: 1 };
  }

  const cropScale = 1 + 0.09 * s;
  const videoClock = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : sampleTime;
  const existing = stabilizationStateMap.get(clipKey);

  // Deterministic guard: repeated draws at the same timestamp return cached shift
  if (
    existing &&
    Math.abs(existing.lastSampleTime - sampleTime) < 0.008 &&
    Math.abs(existing.lastVideoClock - videoClock) < 0.008
  ) {
    return {
      offsetX: existing.lastOffsetX,
      offsetY: existing.lastOffsetY,
      cropScale: existing.lastCropScale,
    };
  }

  const currLuma = captureVideoLuma(videoEl);
  if (!currLuma) {
    return { offsetX: 0, offsetY: 0, cropScale };
  }

  const isJump =
    !existing ||
    Math.abs(sampleTime - existing.lastSampleTime) > 0.35 ||
    Math.abs(videoClock - existing.lastVideoClock) > 0.5;

  if (isJump) {
    if (stabilizationStateMap.size > 32) {
      const firstKey = stabilizationStateMap.keys().next().value;
      if (firstKey !== undefined) stabilizationStateMap.delete(firstKey);
    }
    stabilizationStateMap.set(clipKey, {
      prevLuma: currLuma,
      lastSampleTime: sampleTime,
      lastVideoClock: videoClock,
      rawX: 0,
      rawY: 0,
      smoothX: 0,
      smoothY: 0,
      lastOffsetX: 0,
      lastOffsetY: 0,
      lastCropScale: cropScale,
    });
    return { offsetX: 0, offsetY: 0, cropScale };
  }

  const prevLuma = existing.prevLuma;
  const zeroSad = computePatchSad(currLuma, prevLuma, 0, 0);

  // Coarse 2px block-matching search
  let bestDx = 0;
  let bestDy = 0;
  let bestSad = zeroSad;
  for (let dy = -4; dy <= 4; dy += 2) {
    for (let dx = -6; dx <= 6; dx += 2) {
      if (dx === 0 && dy === 0) continue;
      const sad = computePatchSad(currLuma, prevLuma, dx, dy);
      if (sad < bestSad) {
        bestSad = sad;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // Fine +-1px refinement around coarse winner
  const coarseDx = bestDx;
  const coarseDy = bestDy;
  for (let dy = coarseDy - 1; dy <= coarseDy + 1; dy++) {
    if (dy < -5 || dy > 5) continue;
    for (let dx = coarseDx - 1; dx <= coarseDx + 1; dx++) {
      if (dx < -7 || dx > 7) continue;
      const sad = computePatchSad(currLuma, prevLuma, dx, dy);
      if (sad < bestSad) {
        bestSad = sad;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  let subDx = bestDx;
  let subDy = bestDy;

  // Deadband ignores micro sensor noise when frame is practically static
  if (bestSad >= zeroSad * 0.96) {
    subDx = 0;
    subDy = 0;
  } else {
    // Parabolic sub-pixel refinement for smooth fractional shifts
    if (bestDx > -7 && bestDx < 7) {
      const sL = computePatchSad(currLuma, prevLuma, bestDx - 1, bestDy);
      const sR = computePatchSad(currLuma, prevLuma, bestDx + 1, bestDy);
      const denomX = 2 * (sL - 2 * bestSad + sR);
      if (denomX > 1) {
        subDx += clamp((sL - sR) / denomX, -0.5, 0.5);
      }
    }
    if (bestDy > -5 && bestDy < 5) {
      const sU = computePatchSad(currLuma, prevLuma, bestDx, bestDy - 1);
      const sD = computePatchSad(currLuma, prevLuma, bestDx, bestDy + 1);
      const denomY = 2 * (sU - 2 * bestSad + sD);
      if (denomY > 1) {
        subDy += clamp((sU - sD) / denomY, -0.5, 0.5);
      }
    }
  }

  // Convert 64x36 motion vector to output pixel displacement
  const frameDeltaX = -subDx * (outWidth / STAB_W);
  const frameDeltaY = -subDy * (outHeight / STAB_H);

  // High-pass shake isolation: raw path with gentle pan recenter minus low-pass smoothed path
  const rawX = existing.rawX * 0.95 + frameDeltaX;
  const rawY = existing.rawY * 0.95 + frameDeltaY;
  const smoothAlpha = 0.72 + 0.23 * s;
  const smoothX = existing.smoothX * smoothAlpha + rawX * (1 - smoothAlpha);
  const smoothY = existing.smoothY * smoothAlpha + rawY * (1 - smoothAlpha);

  const maxShiftX = outWidth * 0.042 * s;
  const maxShiftY = outHeight * 0.042 * s;
  const gain = 0.5 + 0.5 * s;
  const offsetX = clamp((smoothX - rawX) * gain, -maxShiftX, maxShiftX);
  const offsetY = clamp((smoothY - rawY) * gain, -maxShiftY, maxShiftY);

  existing.prevLuma = currLuma;
  existing.lastSampleTime = sampleTime;
  existing.lastVideoClock = videoClock;
  existing.rawX = rawX;
  existing.rawY = rawY;
  existing.smoothX = smoothX;
  existing.smoothY = smoothY;
  existing.lastOffsetX = offsetX;
  existing.lastOffsetY = offsetY;
  existing.lastCropScale = cropScale;

  return { offsetX, offsetY, cropScale };
}

interface EvaluatedClipTransform {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  rotation: number;
}

function evaluateClipTransform(clip: TimelineClip, localTime: number): EvaluatedClipTransform {
  const base: EvaluatedClipTransform = {
    x: clip.x,
    y: clip.y,
    scale: clip.scale,
    opacity: clip.opacity,
    rotation: clip.rotation ?? 0,
  };

  const kfs = clip.keyframes;
  if (!kfs || kfs.length === 0) return base;

  const sorted = kfs.length === 1 ? kfs : [...kfs].sort((a, b) => a.time - b.time);
  if (localTime <= sorted[0].time) {
    const k = sorted[0];
    return { x: k.x, y: k.y, scale: k.scale, opacity: k.opacity, rotation: k.rotation };
  }
  const last = sorted[sorted.length - 1];
  if (localTime >= last.time) {
    return {
      x: last.x,
      y: last.y,
      scale: last.scale,
      opacity: last.opacity,
      rotation: last.rotation,
    };
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localTime >= a.time && localTime <= b.time) {
      const span = Math.max(0.0001, b.time - a.time);
      const rawT = clamp((localTime - a.time) / span, 0, 1);
      const t = applyKeyframeEasing(b.easing, rawT);
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        scale: a.scale + (b.scale - a.scale) * t,
        opacity: a.opacity + (b.opacity - a.opacity) * t,
        rotation: a.rotation + (b.rotation - a.rotation) * t,
      };
    }
  }

  return base;
}

function drawProceduralMotion(
  ctx: CanvasRenderingContext2D,
  variant: MediaAsset['motionVariant'],
  width: number,
  height: number,
  progress: number,
  time: number
) {
  if (variant === 'amber-horizon') {
    const shift = Math.sin(progress * Math.PI * 2) * 0.12;
    const grad = ctx.createLinearGradient(0, 0, width * (0.6 + shift), height);
    grad.addColorStop(0, '#0F172A');
    grad.addColorStop(0.52, '#1E293B');
    grad.addColorStop(0.82, '#92400E');
    grad.addColorStop(1, '#F59E0B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const glowX = width * (0.5 + Math.sin(time * 0.6) * 0.18);
    const glowY = height * (0.65 + Math.cos(time * 0.45) * 0.1);
    const radial = ctx.createRadialGradient(glowX, glowY, 0, glowX, glowY, width * 0.55);
    radial.addColorStop(0, 'rgba(251, 191, 36, 0.35)');
    radial.addColorStop(0.5, 'rgba(217, 119, 6, 0.12)');
    radial.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  if (variant === 'kinetic-grid') {
    ctx.fillStyle = '#090D14';
    ctx.fillRect(0, 0, width, height);

    const cell = Math.max(40, Math.round(width / 16));
    const offsetX = (time * 36) % cell;
    const offsetY = (time * 22) % cell;

    ctx.strokeStyle = 'rgba(59, 130, 246, 0.16)';
    ctx.lineWidth = Math.max(1, width / 960);

    for (let x = -cell + offsetX; x < width + cell; x += cell) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = -cell + offsetY; y < height + cell; y += cell) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const sweep = ctx.createRadialGradient(
      width * (0.5 + Math.cos(time * 0.8) * 0.2),
      height * (0.5 + Math.sin(time * 0.6) * 0.15),
      0,
      width * 0.5,
      height * 0.5,
      width * 0.65
    );
    sweep.addColorStop(0, 'rgba(59, 130, 246, 0.22)');
    sweep.addColorStop(1, 'rgba(9, 13, 20, 0)');
    ctx.fillStyle = sweep;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  // Default: 'slate-sweep'
  const angleOffset = Math.sin(time * 0.5) * width * 0.25;
  const grad = ctx.createLinearGradient(angleOffset, 0, width - angleOffset, height);
  grad.addColorStop(0, '#0B1120');
  grad.addColorStop(0.5, '#172554');
  grad.addColorStop(1, '#0F172A');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  const orbX = width * (0.35 + Math.sin(time * 0.7) * 0.15);
  const orbY = height * (0.4 + Math.cos(time * 0.5) * 0.12);
  const orb = ctx.createRadialGradient(orbX, orbY, 0, orbX, orbY, width * 0.5);
  orb.addColorStop(0, 'rgba(96, 165, 250, 0.26)');
  orb.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, width, height);
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 56, g: 189, b: 248 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function buildFilterString(clip: TimelineClip, canvasWidth: number, extraBlurPx = 0): string {
  const parts: string[] = [];
  const fx = clip.fxPreset ?? 'none';
  const fxMult = clamp((clip.fxIntensity ?? 75) / 100, 0, 1);

  let bright = clip.brightness;
  let contr = clip.contrast;
  let sat = clip.saturation;
  let fxBlurPx = 0;

  if (fx === 'neon-bloom') {
    bright += Math.round(12 * fxMult);
    contr += Math.round(10 * fxMult);
    sat += Math.round(20 * fxMult);
  } else if (fx === 'cyber-glow') {
    contr += Math.round(16 * fxMult);
    sat += Math.round(28 * fxMult);
  } else if (fx === 'golden-aura') {
    bright += Math.round(8 * fxMult);
    sat += Math.round(14 * fxMult);
  } else if (fx === 'dream-halation' || fx === 'soft-glow-pro') {
    bright += Math.round(10 * fxMult);
    contr -= Math.round(6 * fxMult);
  } else if (fx === 'duo-neon') {
    contr += Math.round(20 * fxMult);
    sat = Math.round(sat * (1 - 0.35 * fxMult));
  } else if (fx === 'cinema-grain') {
    contr += Math.round(10 * fxMult);
    sat -= Math.round(8 * fxMult);
  } else if (fx === 'gaussian-blur') {
    fxBlurPx = 24 * fxMult;
  } else if (fx === 'frosted-glass') {
    fxBlurPx = 18 * fxMult;
    bright += Math.round(8 * fxMult);
    sat -= Math.round(10 * fxMult);
  } else if (fx === 'bokeh-blur') {
    fxBlurPx = 10 * fxMult;
    bright += Math.round(6 * fxMult);
    sat += Math.round(12 * fxMult);
  } else if (fx === 'pixel-8bit') {
    contr += Math.round(24 * fxMult);
    sat += Math.round(32 * fxMult);
  } else if (fx === 'teal-orange') {
    contr += Math.round(16 * fxMult);
    sat += Math.round(18 * fxMult);
  } else if (fx === 'vintage-sepia') {
    contr -= Math.round(8 * fxMult);
    bright += Math.round(5 * fxMult);
    sat -= Math.round(22 * fxMult);
    parts.push(`sepia(${Math.round(58 * fxMult)}%)`);
  } else if (fx === 'noir-cinema') {
    sat = 0;
    contr += Math.round(45 * fxMult);
    bright += Math.round(4 * fxMult);
  } else if (fx === 'night-vision') {
    bright += Math.round(18 * fxMult);
    contr += Math.round(28 * fxMult);
    sat = Math.round(sat * (1 - 0.6 * fxMult));
  } else if (fx === 'matrix-code') {
    contr += Math.round(22 * fxMult);
    sat = Math.round(sat * (1 - 0.3 * fxMult));
  } else if (fx === 'thermal-cam') {
    contr += Math.round(35 * fxMult);
    sat += Math.round(85 * fxMult);
    parts.push(`hue-rotate(${Math.round(190 * fxMult)}deg)`);
  } else if (fx === 'sketch-ink') {
    sat = 0;
    contr += Math.round(120 * fxMult);
    bright += Math.round(16 * fxMult);
  } else if (fx === 'pop-poster') {
    contr += Math.round(48 * fxMult);
    sat += Math.round(95 * fxMult);
  } else if (fx === 'black-noise') {
    contr += Math.round(14 * fxMult);
    bright -= Math.round(6 * fxMult);
  } else if (fx === 'white-noise') {
    contr += Math.round(12 * fxMult);
    bright += Math.round(6 * fxMult);
  } else if (fx === 'bw-dust-noise') {
    sat = Math.round(sat * (1 - 0.94 * fxMult));
    contr += Math.round(20 * fxMult);
  } else if (fx === 'black-noise-dust') {
    sat = Math.round(sat * (1 - 0.35 * fxMult));
    contr += Math.round(10 * fxMult);
    bright -= Math.round(4 * fxMult);
  } else if (fx === 'black-fade') {
    contr += Math.round(8 * fxMult);
    bright -= Math.round(10 * fxMult);
  } else if (fx === 'viral-vlog-pop') {
    bright += Math.round(7 * fxMult);
    contr += Math.round(14 * fxMult);
    sat += Math.round(16 * fxMult);
  } else if (fx === 'y2k-dream-bloom') {
    bright += Math.round(11 * fxMult);
    contr -= Math.round(4 * fxMult);
    sat += Math.round(18 * fxMult);
  } else if (fx === 'velocity-flash') {
    contr += Math.round(18 * fxMult);
  } else if (fx === 'rgb-beat-split') {
    contr += Math.round(14 * fxMult);
    sat += Math.round(22 * fxMult);
  } else if (fx === 'dark-luxury-lut') {
    bright -= Math.round(8 * fxMult);
    contr += Math.round(28 * fxMult);
    sat += Math.round(10 * fxMult);
    parts.push(`sepia(${Math.round(18 * fxMult)}%)`);
  } else if (fx === 'warm-retro-90s') {
    bright += Math.round(4 * fxMult);
    contr += Math.round(10 * fxMult);
    sat -= Math.round(10 * fxMult);
    parts.push(`sepia(${Math.round(32 * fxMult)}%)`);
  }

  if (bright !== 100) parts.push(`brightness(${bright}%)`);
  if (contr !== 100) parts.push(`contrast(${contr}%)`);
  if (sat !== 100) parts.push(`saturate(${sat}%)`);

  if (clip.warmth > 0) {
    parts.push(`sepia(${Math.round(clip.warmth * 0.75)}%)`);
  } else if (clip.warmth < 0) {
    parts.push(`hue-rotate(${Math.round(clip.warmth * 0.5)}deg)`);
  }

  const filterCfg = FILTER_PRESET_VALUES[clip.filterPreset];
  if (filterCfg?.sepia && filterCfg.sepia > 0) {
    parts.push(`sepia(${filterCfg.sepia}%)`);
  }
  if (filterCfg?.hueRotate && filterCfg.hueRotate !== 0) {
    parts.push(`hue-rotate(${filterCfg.hueRotate}deg)`);
  }

  const totalBlur = clip.blur + extraBlurPx + fxBlurPx;
  if (totalBlur > 0.1) {
    const scaledBlur = (totalBlur * canvasWidth) / 1280;
    parts.push(`blur(${scaledBlur.toFixed(1)}px)`);
  }

  return parts.length > 0 ? parts.join(' ') : 'none';
}

function computeFadeAlpha(clip: TimelineClip, localTime: number, baseOpacityPct = clip.opacity): number {
  let alpha = clamp(baseOpacityPct / 100, 0, 1);
  if (clip.fadeIn > 0 && localTime < clip.fadeIn) {
    alpha *= clamp(localTime / clip.fadeIn, 0, 1);
  }
  const remaining = clip.duration - localTime;
  if (clip.fadeOut > 0 && remaining < clip.fadeOut) {
    alpha *= clamp(remaining / clip.fadeOut, 0, 1);
  }
  return clamp(alpha, 0, 1);
}

interface ActiveTransitionEffect {
  alphaMult: number;
  offsetX: number;
  offsetY: number;
  scaleMult: number;
  rotateRad: number;
  extraBlurPx: number;
  clipMode?:
    | { kind: 'rect'; x: number; y: number; w: number; h: number }
    | { kind: 'circle'; cx: number; cy: number; r: number };
  overlayKind?: 'dip-black' | 'flash-white' | 'film-burn' | 'glitch-rgb';
  overlayStrength: number;
}

function computeClipTransitionEffect(
  clip: TimelineClip,
  localTime: number,
  width: number,
  height: number
): { effect: ActiveTransitionEffect; isEntering: boolean } {
  const effect: ActiveTransitionEffect = {
    alphaMult: 1,
    offsetX: 0,
    offsetY: 0,
    scaleMult: 1,
    rotateRad: 0,
    extraBlurPx: 0,
    overlayStrength: 0,
  };

  let isEntering = false;

  const applyOne = (
    type: TimelineClip['transitionIn'],
    rawProgress: number,
    isOut: boolean
  ) => {
    if (!type || type === 'none' || rawProgress >= 1) return;
    const eased = easeInOutSine(clamp(rawProgress, 0, 1));
    const inv = 1 - eased;

    switch (type) {
      case 'dissolve':
        effect.alphaMult *= eased;
        break;
      case 'dip-black':
        effect.alphaMult *= eased;
        effect.overlayKind = 'dip-black';
        effect.overlayStrength = Math.max(effect.overlayStrength, inv * 0.85);
        break;
      case 'slide-left':
        effect.offsetX += (isOut ? -1 : 1) * inv * width;
        break;
      case 'slide-right':
        effect.offsetX += (isOut ? 1 : -1) * inv * width;
        break;
      case 'slide-up':
        effect.offsetY += (isOut ? -1 : 1) * inv * height;
        break;
      case 'slide-down':
        effect.offsetY += (isOut ? 1 : -1) * inv * height;
        break;
      case 'wipe-left':
        effect.clipMode = isOut
          ? { kind: 'rect', x: 0, y: 0, w: width * eased, h: height }
          : { kind: 'rect', x: width * inv, y: 0, w: width * eased, h: height };
        break;
      case 'wipe-right':
        effect.clipMode = isOut
          ? { kind: 'rect', x: width * inv, y: 0, w: width * eased, h: height }
          : { kind: 'rect', x: 0, y: 0, w: width * eased, h: height };
        break;
      case 'wipe-up':
        effect.clipMode = isOut
          ? { kind: 'rect', x: 0, y: 0, w: width, h: height * eased }
          : { kind: 'rect', x: 0, y: height * inv, w: width, h: height * eased };
        break;
      case 'iris-circle':
        effect.clipMode = {
          kind: 'circle',
          cx: width / 2,
          cy: height / 2,
          r: Math.hypot(width, height) * 0.55 * eased,
        };
        break;
      case 'zoom-in':
        effect.scaleMult *= isOut ? 1 + 0.45 * inv : 0.65 + 0.35 * eased;
        effect.alphaMult *= eased;
        break;
      case 'zoom-out':
        effect.scaleMult *= isOut ? 0.72 + 0.28 * eased : 1 + 0.45 * inv;
        effect.alphaMult *= eased;
        break;
      case 'spin-zoom':
        effect.scaleMult *= 0.72 + 0.28 * eased;
        effect.rotateRad += (isOut ? -1 : 1) * inv * 0.36;
        effect.alphaMult *= eased;
        break;
      case 'blur-dissolve':
        effect.extraBlurPx += inv * 26;
        effect.alphaMult *= eased;
        break;
      case 'flash-white':
        effect.alphaMult *= clamp(eased * 1.35, 0, 1);
        effect.overlayKind = 'flash-white';
        effect.overlayStrength = Math.max(effect.overlayStrength, inv * 0.92);
        break;
      case 'film-burn':
        effect.alphaMult *= clamp(eased * 1.2, 0, 1);
        effect.overlayKind = 'film-burn';
        effect.overlayStrength = Math.max(effect.overlayStrength, inv);
        break;
      case 'glitch-rgb':
        effect.offsetX += Math.sin(rawProgress * 45) * inv * width * 0.04;
        effect.alphaMult *= clamp(eased * 1.3, 0, 1);
        effect.overlayKind = 'glitch-rgb';
        effect.overlayStrength = Math.max(effect.overlayStrength, inv);
        break;
    }
  };

  if (clip.transitionIn && clip.transitionIn !== 'none') {
    const durIn = clamp(clip.transitionInDuration ?? 0.5, 0.05, Math.max(0.05, clip.duration * 0.85));
    if (localTime < durIn) {
      isEntering = true;
      applyOne(clip.transitionIn, localTime / durIn, false);
    }
  }

  if (clip.transitionOut && clip.transitionOut !== 'none') {
    const durOut = clamp(clip.transitionOutDuration ?? 0.5, 0.05, Math.max(0.05, clip.duration * 0.85));
    const rem = clip.duration - localTime;
    if (rem < durOut) {
      applyOne(clip.transitionOut, rem / durOut, true);
    }
  }

  return { effect, isEntering };
}

interface ActiveClipAnimationEffect {
  alphaMult: number;
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
  rotateRad: number;
  skewXRad: number;
  clipCenterFracX?: number; // 0..1 horizontal curtain reveal around center
  extraBlurPx: number;
}

function easeOutBounce(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) {
    return n1 * t * t;
  } else if (t < 2 / d1) {
    const x = t - 1.5 / d1;
    return n1 * x * x + 0.75;
  } else if (t < 2.5 / d1) {
    const x = t - 2.25 / d1;
    return n1 * x * x + 0.9375;
  }
  const x = t - 2.625 / d1;
  return n1 * x * x + 0.984375;
}

function computeClipAnimationEffect(
  clip: TimelineClip,
  localTime: number,
  width: number,
  height: number
): ActiveClipAnimationEffect {
  const res: ActiveClipAnimationEffect = {
    alphaMult: 1,
    offsetX: 0,
    offsetY: 0,
    scaleX: 1,
    scaleY: 1,
    rotateRad: 0,
    skewXRad: 0,
    extraBlurPx: 0,
  };

  const intensity = clamp((clip.animationIntensity ?? 75) / 100, 0.1, 1.5);

  // 1. In Animation
  const animIn = clip.animationIn;
  if (animIn && animIn !== 'none') {
    const durIn = clamp(
      clip.animationInDuration ?? 0.5,
      0.08,
      Math.max(0.08, clip.duration * 0.85)
    );
    if (localTime < durIn) {
      const p = clamp(localTime / durIn, 0, 1);
      const eCubic = easeOutCubic(p);
      const eSine = easeInOutSine(p);
      const inv = 1 - eCubic;

      switch (animIn) {
        case 'fade-in':
          res.alphaMult *= eSine;
          break;
        case 'pop-bounce': {
          const b = easeOutBack(p);
          const s = Math.max(0.05, 1 - 0.55 * intensity + 0.55 * intensity * b);
          res.scaleX *= s;
          res.scaleY *= s;
          res.alphaMult *= clamp(p * 3.2, 0, 1);
          break;
        }
        case 'drop-bounce': {
          const b = easeOutBounce(p);
          res.offsetY -= (1 - b) * height * 0.34 * intensity;
          res.alphaMult *= clamp(p * 3.2, 0, 1);
          break;
        }
        case 'slide-up-in':
          res.offsetY += inv * height * 0.22 * intensity;
          res.alphaMult *= clamp(p * 2.2, 0, 1);
          break;
        case 'slide-down-in':
          res.offsetY -= inv * height * 0.22 * intensity;
          res.alphaMult *= clamp(p * 2.2, 0, 1);
          break;
        case 'slide-left-in':
          res.offsetX += inv * width * 0.26 * intensity;
          res.alphaMult *= clamp(p * 2.4, 0, 1);
          break;
        case 'slide-right-in':
          res.offsetX -= inv * width * 0.26 * intensity;
          res.alphaMult *= clamp(p * 2.4, 0, 1);
          break;
        case 'zoom-punch-in': {
          const s = 1 + inv * 0.85 * intensity;
          res.scaleX *= s;
          res.scaleY *= s;
          res.alphaMult *= clamp(p * 2.8, 0, 1);
          res.extraBlurPx += inv * 12 * intensity;
          break;
        }
        case 'zoom-rotate-in': {
          const b = easeOutBack(p);
          const s = Math.max(0.08, 0.22 + 0.78 * b);
          res.scaleX *= s;
          res.scaleY *= s;
          res.rotateRad -= inv * 0.65 * intensity;
          res.alphaMult *= clamp(p * 2.6, 0, 1);
          break;
        }
        case 'elastic-snap': {
          const el = easeOutElastic(p);
          const s = Math.max(0.1, 1 - 0.45 * intensity + 0.45 * intensity * el);
          res.scaleX *= s;
          res.scaleY *= s;
          res.alphaMult *= clamp(p * 3.5, 0, 1);
          break;
        }
        case 'spin-in': {
          const s = Math.max(0.1, 0.35 + 0.65 * eCubic);
          res.scaleX *= s;
          res.scaleY *= s;
          res.rotateRad -= inv * Math.PI * 1.15 * intensity;
          res.alphaMult *= clamp(p * 2.4, 0, 1);
          break;
        }
        case 'swirl-in': {
          const s = Math.max(0.05, 0.1 + 0.9 * eCubic);
          res.scaleX *= s;
          res.scaleY *= s;
          res.rotateRad += inv * Math.PI * 2.1 * intensity;
          res.extraBlurPx += inv * 10 * intensity;
          res.alphaMult *= clamp(p * 2.2, 0, 1);
          break;
        }
        case 'skew-snap-in': {
          const b = easeOutBack(p);
          res.offsetX += inv * width * 0.28 * intensity;
          res.skewXRad += (1 - b) * 0.42 * intensity;
          res.alphaMult *= clamp(p * 2.6, 0, 1);
          break;
        }
        case 'flip-in': {
          res.scaleX *= Math.max(0.04, eCubic);
          res.scaleY *= 0.85 + 0.15 * eCubic;
          res.alphaMult *= clamp(p * 2.6, 0, 1);
          break;
        }
        case 'curtain-wipe-in': {
          res.clipCenterFracX = Math.max(0.02, eCubic);
          res.alphaMult *= clamp(p * 3.0, 0, 1);
          break;
        }
        case 'glitch-in': {
          const jitter = Math.sin(p * 52) * inv * width * 0.045 * intensity;
          res.offsetX += jitter;
          res.offsetY += Math.cos(p * 39) * inv * height * 0.02 * intensity;
          res.alphaMult *= clamp(p * 3, 0, 1) * (Math.sin(p * 42) > -0.45 ? 1 : 0.4);
          break;
        }
        case 'cinematic-reveal': {
          res.alphaMult *= eSine;
          res.extraBlurPx += (1 - eSine) * 24 * intensity;
          const s = 1 + (1 - eSine) * 0.08 * intensity;
          res.scaleX *= s;
          res.scaleY *= s;
          break;
        }
        case 'zoom-bounce-in': {
          const back = easeOutBack(p);
          const s = Math.max(0.1, 0.35 + 0.65 * back);
          res.scaleX *= s;
          res.scaleY *= s;
          res.alphaMult *= clamp(p * 2.4, 0, 1);
          break;
        }
        case 'stomp-slam-in': {
          const e = 1 - Math.pow(1 - p, 4);
          const s = 2.15 - 1.15 * e;
          res.scaleX *= s;
          res.scaleY *= s;
          res.alphaMult *= clamp(p * 3, 0, 1);
          if (p < 0.7) {
            res.offsetY += Math.sin(p * 42) * height * 0.015 * (1 - p);
          }
          break;
        }
        case 'spiral-pop-in': {
          const s = 0.25 + 0.75 * eCubic;
          res.scaleX *= s;
          res.scaleY *= s;
          res.rotateRad += (1 - eCubic) * Math.PI * 1.5;
          res.alphaMult *= clamp(p * 2.2, 0, 1);
          break;
        }
        case 'whip-zoom-in': {
          const swoop = 1 - Math.pow(1 - p, 4);
          const s = 0.16 + 0.84 * swoop;
          res.scaleX *= s;
          res.scaleY *= s;
          res.extraBlurPx += (1 - swoop) * 20 * intensity;
          res.alphaMult *= clamp(p * 3.5, 0, 1);
          break;
        }
        case 'flash-pop-in': {
          const b = easeOutBack(p);
          const s = Math.max(0.12, 0.45 + 0.55 * b);
          res.scaleX *= s;
          res.scaleY *= s;
          res.alphaMult *= clamp(p * 4.5, 0, 1);
          break;
        }
        case 'blur-slide-up-in': {
          const swoop = 1 - Math.pow(1 - p, 3.5);
          res.offsetY += (1 - swoop) * height * 0.36 * intensity;
          res.extraBlurPx += (1 - swoop) * 16 * intensity;
          res.alphaMult *= clamp(p * 2.8, 0, 1);
          break;
        }
      }
    }
  }

  // 2. Out Animation
  const animOut = clip.animationOut;
  if (animOut && animOut !== 'none') {
    const durOut = clamp(
      clip.animationOutDuration ?? 0.5,
      0.08,
      Math.max(0.08, clip.duration * 0.85)
    );
    const rem = clip.duration - localTime;
    if (rem < durOut) {
      const p = clamp(rem / durOut, 0, 1); // 1 -> 0 at end
      const eCubic = easeOutCubic(p);
      const eSine = easeInOutSine(p);
      const outProg = 1 - eCubic;

      switch (animOut) {
        case 'fade-out':
          res.alphaMult *= eSine;
          break;
        case 'zoom-out-exit': {
          const s = Math.max(0.08, 1 - outProg * 0.65 * intensity);
          res.scaleX *= s;
          res.scaleY *= s;
          res.alphaMult *= clamp(p * 1.4, 0, 1);
          break;
        }
        case 'bounce-out': {
          const outT = 1 - p;
          const b = easeOutBounce(outT);
          res.offsetY += b * height * 0.34 * intensity;
          const s = Math.max(0.2, 1 - outT * 0.35 * intensity);
          res.scaleX *= s;
          res.scaleY *= s;
          res.alphaMult *= clamp(p * 1.8, 0, 1);
          break;
        }
        case 'slide-up-out':
          res.offsetY -= outProg * height * 0.24 * intensity;
          res.alphaMult *= clamp(p * 1.6, 0, 1);
          break;
        case 'slide-down-out':
          res.offsetY += outProg * height * 0.24 * intensity;
          res.alphaMult *= clamp(p * 1.6, 0, 1);
          break;
        case 'slide-left-out':
          res.offsetX -= outProg * width * 0.26 * intensity;
          res.alphaMult *= clamp(p * 1.6, 0, 1);
          break;
        case 'slide-right-out':
          res.offsetX += outProg * width * 0.26 * intensity;
          res.alphaMult *= clamp(p * 1.6, 0, 1);
          break;
        case 'spin-out': {
          const s = Math.max(0.08, 1 - outProg * 0.72 * intensity);
          res.scaleX *= s;
          res.scaleY *= s;
          res.rotateRad += outProg * Math.PI * 1.1 * intensity;
          res.alphaMult *= clamp(p * 1.5, 0, 1);
          break;
        }
        case 'swirl-out': {
          const s = Math.max(0.05, 1 - outProg * 0.88 * intensity);
          res.scaleX *= s;
          res.scaleY *= s;
          res.rotateRad -= outProg * Math.PI * 2.1 * intensity;
          res.extraBlurPx += outProg * 12 * intensity;
          res.alphaMult *= clamp(p * 1.5, 0, 1);
          break;
        }
        case 'curtain-wipe-out': {
          const frac = Math.max(0.02, eCubic);
          res.clipCenterFracX =
            res.clipCenterFracX !== undefined ? Math.min(res.clipCenterFracX, frac) : frac;
          res.alphaMult *= clamp(p * 1.6, 0, 1);
          break;
        }
        case 'flicker-out': {
          const flick = Math.sin(p * 48) > -0.15 ? 1 : 0.18;
          res.alphaMult *= eSine * flick;
          res.offsetX += Math.cos(p * 37) * outProg * width * 0.015 * intensity;
          break;
        }
        case 'shrink-drop': {
          const s = Math.max(0.15, 1 - outProg * 0.42 * intensity);
          res.scaleX *= s;
          res.scaleY *= s;
          res.extraBlurPx += outProg * 18 * intensity;
          res.alphaMult *= eSine;
          break;
        }
        case 'blur-fade-out': {
          const s = 1 + 0.14 * outProg * intensity;
          res.scaleX *= s;
          res.scaleY *= s;
          res.extraBlurPx += outProg * 16 * intensity;
          res.alphaMult *= eSine;
          break;
        }
        case 'glitch-out': {
          res.offsetX += Math.sin(p * 65) * width * 0.04 * outProg * intensity;
          res.alphaMult *= eSine * (Math.sin(p * 52) > -0.3 ? 1 : 0.2);
          break;
        }
        case 'whip-zoom-out': {
          const pull = Math.pow(outProg, 2.2);
          const s = Math.max(0.08, 1 - pull * 0.85 * intensity);
          res.scaleX *= s;
          res.scaleY *= s;
          res.extraBlurPx += pull * 22 * intensity;
          res.alphaMult *= clamp(p * 1.6, 0, 1);
          break;
        }
        case 'drop-bounce-out': {
          const outT = 1 - p;
          const lift = outT < 0.25 ? -Math.sin((outT / 0.25) * Math.PI) * height * 0.06 : 0;
          const fall = outT >= 0.25 ? Math.pow((outT - 0.25) / 0.75, 2) * height * 0.44 : 0;
          res.offsetY += (lift + fall) * intensity;
          res.rotateRad += outT * 0.14 * intensity;
          res.alphaMult *= clamp(p * 1.8, 0, 1);
          break;
        }
      }
    }
  }

  // 3. Combo / Continuous Loop Animation
  const animCombo = clip.animationCombo;
  if (animCombo && animCombo !== 'none') {
    switch (animCombo) {
      case 'pulse-beat': {
        const beat = Math.pow(Math.max(0, Math.sin(localTime * Math.PI * 2.2)), 4);
        const s = 1 + beat * 0.085 * intensity;
        res.scaleX *= s;
        res.scaleY *= s;
        break;
      }
      case 'heartbeat-loop': {
        const cycle = (localTime * 1.25) % 1;
        const p1 = cycle < 0.18 ? Math.sin((cycle / 0.18) * Math.PI) : 0;
        const p2 = cycle >= 0.24 && cycle < 0.42 ? Math.sin(((cycle - 0.24) / 0.18) * Math.PI) * 0.72 : 0;
        const s = 1 + (p1 + p2) * 0.13 * intensity;
        res.scaleX *= s;
        res.scaleY *= s;
        break;
      }
      case 'rubber-band': {
        const w = Math.sin(localTime * 7.2);
        const stretch = 0.095 * intensity * w;
        res.scaleX *= 1 + stretch;
        res.scaleY *= 1 - stretch * 0.85;
        break;
      }
      case 'float-hover': {
        res.offsetY += Math.sin(localTime * 2.4) * height * 0.018 * intensity;
        res.offsetX += Math.cos(localTime * 1.3) * width * 0.008 * intensity;
        res.rotateRad += Math.sin(localTime * 1.8) * 0.025 * intensity;
        break;
      }
      case 'wiggle-jiggle': {
        res.rotateRad += Math.sin(localTime * 10.5) * 0.045 * intensity;
        res.offsetX += Math.cos(localTime * 8.2) * width * 0.006 * intensity;
        break;
      }
      case 'pendulum-swing': {
        res.rotateRad += Math.sin(localTime * 2.8) * 0.095 * intensity;
        break;
      }
      case 'tada-celebrate': {
        const phase = (localTime * 1.35) % 1;
        if (phase < 0.55) {
          const burst = Math.sin((phase / 0.55) * Math.PI);
          res.scaleX *= 1 + burst * 0.1 * intensity;
          res.scaleY *= 1 + burst * 0.1 * intensity;
          res.rotateRad += Math.sin(phase * 28) * 0.075 * intensity;
        }
        break;
      }
      case 'shake-quake': {
        res.offsetX += Math.sin(localTime * 38) * width * 0.012 * intensity;
        res.offsetY += Math.cos(localTime * 31) * height * 0.01 * intensity;
        res.rotateRad += Math.sin(localTime * 27) * 0.018 * intensity;
        break;
      }
      case 'glitch-jitter': {
        const gate = Math.sin(localTime * 9.3) > 0.35 ? 1 : 0;
        if (gate) {
          res.offsetX += Math.sin(localTime * 67) * width * 0.022 * intensity;
          res.offsetY += Math.cos(localTime * 53) * height * 0.01 * intensity;
          res.skewXRad += Math.sin(localTime * 41) * 0.09 * intensity;
        }
        break;
      }
      case 'cinematic-breathe': {
        const s = 1 + (0.5 + 0.5 * Math.sin(localTime * 1.5)) * 0.075 * intensity;
        res.scaleX *= s;
        res.scaleY *= s;
        break;
      }
      case 'flash-pulse': {
        const wave = 0.5 + 0.5 * Math.sin(localTime * Math.PI * 3.0);
        res.alphaMult *= 1 - 0.35 * intensity * wave;
        break;
      }
      case 'blink-strobe': {
        const on = Math.sin(localTime * Math.PI * 3.4) > -0.15;
        res.alphaMult *= on ? 1 : clamp(0.18 + (1 - intensity) * 0.5, 0.08, 0.75);
        break;
      }
      case 'spin-orbit': {
        res.rotateRad += localTime * Math.PI * 0.45 * intensity;
        break;
      }
      case 'pan-horizontal': {
        const overscan = 1 + 0.14 * intensity;
        res.scaleX *= overscan;
        res.scaleY *= overscan;
        res.offsetX += Math.sin(localTime * 1.15) * width * 0.065 * intensity;
        break;
      }
      case 'pan-vertical': {
        const overscan = 1 + 0.14 * intensity;
        res.scaleX *= overscan;
        res.scaleY *= overscan;
        res.offsetY += Math.sin(localTime * 1.15) * height * 0.065 * intensity;
        break;
      }
      case 'pan-diagonal': {
        const overscan = 1 + 0.16 * intensity;
        res.scaleX *= overscan;
        res.scaleY *= overscan;
        const wave = Math.sin(localTime * 1.05);
        res.offsetX += wave * width * 0.055 * intensity;
        res.offsetY += wave * height * 0.055 * intensity;
        break;
      }
      case 'pan-ken-loop': {
        const zoomWave = 0.5 + 0.5 * Math.sin(localTime * 0.9);
        const s = 1 + (0.12 + 0.08 * zoomWave) * intensity;
        res.scaleX *= s;
        res.scaleY *= s;
        res.offsetX += Math.sin(localTime * 0.85) * width * 0.052 * intensity;
        res.offsetY += Math.sin(localTime * 1.7) * height * 0.036 * intensity;
        break;
      }
      case 'jello-loop': {
        const wave = Math.sin(localTime * 7.5);
        res.scaleX *= 1 + wave * 0.11 * intensity;
        res.scaleY *= 1 - wave * 0.11 * intensity;
        break;
      }
      case 'wave-drift-loop': {
        res.offsetX += Math.sin(localTime * 1.3) * width * 0.026 * intensity;
        res.offsetY += Math.cos(localTime * 2.1) * height * 0.022 * intensity;
        res.rotateRad += Math.sin(localTime * 1.1) * 0.055 * intensity;
        break;
      }
      case 'spotlight-pulse': {
        const beat = Math.pow(Math.max(0, Math.sin(localTime * Math.PI * 2.4)), 3);
        const s = 1 + beat * 0.095 * intensity;
        res.scaleX *= s;
        res.scaleY *= s;
        res.alphaMult *= 0.86 + 0.14 * beat;
        break;
      }
      case 'reels-beat-pump': {
        const beatIdx = Math.floor(localTime * 2.1);
        const phase = (localTime * 2.1) % 1;
        const kick = Math.exp(-phase * 5.2);
        const s = 1 + kick * 0.11 * intensity;
        res.scaleX *= s;
        res.scaleY *= s;
        res.rotateRad += (beatIdx % 2 === 0 ? 1 : -1) * kick * 0.028 * intensity;
        break;
      }
      case 'handheld-cam': {
        const s = 1 + 0.05 * intensity;
        res.scaleX *= s;
        res.scaleY *= s;
        res.offsetX += (Math.sin(localTime * 1.7) * 0.65 + Math.cos(localTime * 3.1) * 0.35) * width * 0.014 * intensity;
        res.offsetY += (Math.cos(localTime * 1.4) * 0.7 + Math.sin(localTime * 2.7) * 0.3) * height * 0.014 * intensity;
        res.rotateRad += Math.sin(localTime * 1.9) * 0.016 * intensity;
        break;
      }
      case 'neon-flicker-loop': {
        const s1 = Math.sin(localTime * 29);
        const s2 = Math.cos(localTime * 47);
        const dip = s1 > 0.72 && s2 > 0.2 ? 0.38 : 1;
        res.alphaMult *= clamp(1 - (1 - dip) * intensity, 0.2, 1);
        break;
      }
    }
  }

  return res;
}

function drawFrameOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  framePreset: FramePreset,
  frameColor: string,
  frameThicknessPct: number,
  sampleTime: number
) {
  if (!framePreset || framePreset === 'none') return;
  const scaleT = clamp(frameThicknessPct / 50, 0.25, 2.2);
  const minDim = Math.min(width, height);
  const rgb = hexToRgb(frameColor || '#38BDF8');

  ctx.save();
  ctx.filter = 'none';

  switch (framePreset) {
    case 'cinema-bars': {
      const barH = Math.round(height * 0.115 * clamp(scaleT, 0.5, 1.7));
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#050608';
      ctx.fillRect(0, 0, width, barH);
      ctx.fillRect(0, height - barH, width, barH);
      break;
    }

    case 'polaroid': {
      const side = Math.round(minDim * 0.045 * scaleT);
      const bottom = Math.round(minDim * 0.145 * scaleT);
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#F8FAFC';
      ctx.fillRect(0, 0, width, side);
      ctx.fillRect(0, 0, side, height);
      ctx.fillRect(width - side, 0, side, height);
      ctx.fillRect(0, height - bottom, width, bottom);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.18)';
      ctx.lineWidth = Math.max(1, minDim * 0.002);
      ctx.strokeRect(side, side, width - side * 2, height - side - bottom);
      break;
    }

    case 'neon-border': {
      const pad = Math.round(minDim * 0.025);
      const lineW = Math.max(2, Math.round(minDim * 0.008 * scaleT));
      ctx.strokeStyle = `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
      ctx.lineWidth = lineW;
      ctx.shadowColor = `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
      ctx.shadowBlur = Math.max(12, Math.round(minDim * 0.045 * scaleT));
      ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);
      ctx.shadowBlur = Math.max(4, Math.round(minDim * 0.015));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = Math.max(1, lineW * 0.35);
      ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);
      break;
    }

    case 'rounded-card': {
      const margin = Math.round(minDim * 0.04 * scaleT);
      const radius = Math.round(minDim * 0.045);
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#05070C';
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.roundRect(margin, margin, width - margin * 2, height - margin * 2, radius);
      ctx.fill('evenodd');

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = Math.max(1.5, minDim * 0.003);
      ctx.beginPath();
      ctx.roundRect(margin, margin, width - margin * 2, height - margin * 2, radius);
      ctx.stroke();
      break;
    }

    case 'rec-viewfinder': {
      const pad = Math.round(minDim * 0.055);
      const len = Math.round(minDim * 0.075 * scaleT);
      const lw = Math.max(2, Math.round(minDim * 0.0045));
      const strokeCol = frameColor || '#FFFFFF';
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = lw;

      // 4 L-shaped corner brackets
      ctx.beginPath();
      ctx.moveTo(pad, pad + len);
      ctx.lineTo(pad, pad);
      ctx.lineTo(pad + len, pad);

      ctx.moveTo(width - pad - len, pad);
      ctx.lineTo(width - pad, pad);
      ctx.lineTo(width - pad, pad + len);

      ctx.moveTo(pad, height - pad - len);
      ctx.lineTo(pad, height - pad);
      ctx.lineTo(pad + len, height - pad);

      ctx.moveTo(width - pad - len, height - pad);
      ctx.lineTo(width - pad, height - pad);
      ctx.lineTo(width - pad, height - pad - len);
      ctx.stroke();

      // Subtle center focus crosshair
      const cx = width / 2;
      const cy = height / 2;
      const ch = Math.round(minDim * 0.022);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.lineWidth = Math.max(1, lw * 0.6);
      ctx.beginPath();
      ctx.moveTo(cx - ch, cy);
      ctx.lineTo(cx + ch, cy);
      ctx.moveTo(cx, cy - ch);
      ctx.lineTo(cx, cy + ch);
      ctx.stroke();

      // Blinking REC dot
      const pulse = Math.sin(sampleTime * 4) > -0.3 ? 1 : 0.3;
      const recR = Math.max(4, Math.round(minDim * 0.01));
      ctx.fillStyle = `rgba(244, 63, 94, ${pulse})`;
      ctx.beginPath();
      ctx.arc(pad + recR * 2, pad + recR * 2, recR, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = `600 ${Math.max(11, Math.round(minDim * 0.022))}px "JetBrains Mono", monospace`;
      ctx.fillStyle = strokeCol;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText('REC', pad + recR * 3.8, pad + recR * 2 + 1);
      break;
    }

    case 'film-strip': {
      const railW = Math.round(width * 0.068 * clamp(scaleT, 0.6, 1.5));
      const railColor = frameColor && frameColor !== '#38BDF8' ? frameColor : '#090B0F';
      ctx.fillStyle = railColor;
      ctx.fillRect(0, 0, railW, height);
      ctx.fillRect(width - railW, 0, railW, height);

      const holeW = Math.round(railW * 0.46);
      const holeH = Math.round(holeW * 0.72);
      const stepY = Math.max(holeH * 2, Math.round(height / 10));
      const offsetY = (sampleTime * 55) % stepY;
      ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';

      for (let y = -stepY + offsetY; y < height + stepY; y += stepY) {
        ctx.beginPath();
        ctx.roundRect((railW - holeW) / 2, y, holeW, holeH, Math.max(2, holeW * 0.2));
        ctx.roundRect(width - railW + (railW - holeW) / 2, y, holeW, holeH, Math.max(2, holeW * 0.2));
        ctx.fill();
      }
      break;
    }

    case 'double-gold': {
      const outer = Math.round(minDim * 0.032);
      const inner = Math.round(minDim * 0.048 * scaleT);
      const col = frameColor || '#FBBF24';
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(1.5, minDim * 0.004);
      ctx.strokeRect(outer, outer, width - outer * 2, height - outer * 2);
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = Math.max(1, minDim * 0.002);
      ctx.strokeRect(inner, inner, width - inner * 2, height - inner * 2);
      break;
    }

    case 'vhs-cam': {
      const pad = Math.round(minDim * 0.05);
      const stroke = frameColor || '#22D3EE';
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(2, minDim * 0.0035);
      const bracket = Math.round(minDim * 0.055 * scaleT);

      ctx.beginPath();
      ctx.moveTo(pad, pad + bracket);
      ctx.lineTo(pad, pad);
      ctx.lineTo(pad + bracket, pad);
      ctx.moveTo(width - pad - bracket, height - pad);
      ctx.lineTo(width - pad, height - pad);
      ctx.lineTo(width - pad, height - pad - bracket);
      ctx.stroke();

      ctx.font = `700 ${Math.max(12, Math.round(minDim * 0.024))}px "JetBrains Mono", monospace`;
      ctx.fillStyle = stroke;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText('PLAY ▶', pad + 10, pad + 8);
      ctx.textAlign = 'right';
      ctx.fillText('SP · HQ', width - pad - 10, pad + 8);
      break;
    }

    case 'split-mat': {
      const border = Math.round(minDim * 0.062 * scaleT);
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#F1F5F9';
      ctx.fillRect(0, 0, width, border);
      ctx.fillRect(0, height - border, width, border);
      ctx.fillRect(0, 0, border, height);
      ctx.fillRect(width - border, 0, border, height);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
      ctx.lineWidth = Math.max(1, minDim * 0.0025);
      ctx.strokeRect(border, border, width - border * 2, height - border * 2);
      break;
    }

    case 'glow-bezel': {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#22D3EE');
      grad.addColorStop(0.5, frameColor || '#A855F7');
      grad.addColorStop(1, '#EC4899');
      const pad = Math.round(minDim * 0.02);
      const lw = Math.max(3, Math.round(minDim * 0.012 * scaleT));
      ctx.strokeStyle = grad;
      ctx.lineWidth = lw;
      ctx.shadowColor = frameColor || '#A855F7';
      ctx.shadowBlur = Math.max(16, Math.round(minDim * 0.05));
      ctx.beginPath();
      ctx.roundRect(pad, pad, width - pad * 2, height - pad * 2, Math.round(minDim * 0.025));
      ctx.stroke();
      break;
    }

    case 'electro-frame': {
      const pad = Math.round(minDim * 0.028);
      const amp = Math.max(4, minDim * 0.018 * scaleT);
      const col = frameColor || '#22D3EE';
      const segs = 28;
      const tick = Math.floor(sampleTime * 22);

      const traceElectricEdge = (x1: number, y1: number, x2: number, y2: number, seed: number) => {
        ctx.moveTo(x1, y1);
        for (let i = 1; i < segs; i++) {
          const t = i / segs;
          const n = Math.sin(tick * 13.7 + i * 7.1 + seed) * Math.cos(tick * 5.3 + i * 3.9);
          const bx = x1 + (x2 - x1) * t;
          const by = y1 + (y2 - y1) * t;
          const isHoriz = Math.abs(x2 - x1) > Math.abs(y2 - y1);
          ctx.lineTo(bx + (isHoriz ? 0 : n * amp), by + (isHoriz ? n * amp : 0));
        }
        ctx.lineTo(x2, y2);
      };

      // Outer plasma glow
      ctx.beginPath();
      traceElectricEdge(pad, pad, width - pad, pad, 1.1);
      traceElectricEdge(width - pad, pad, width - pad, height - pad, 2.3);
      traceElectricEdge(width - pad, height - pad, pad, height - pad, 3.7);
      traceElectricEdge(pad, height - pad, pad, pad, 5.1);

      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(3, minDim * 0.009 * scaleT);
      ctx.shadowColor = col;
      ctx.shadowBlur = Math.max(18, minDim * 0.055 * scaleT);
      ctx.stroke();

      // Inner white-hot lightning core
      ctx.shadowBlur = Math.max(6, minDim * 0.015);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = Math.max(1.2, minDim * 0.003);
      ctx.stroke();

      // Corner spark nodes
      const corners = [
        [pad, pad],
        [width - pad, pad],
        [width - pad, height - pad],
        [pad, height - pad],
      ];
      ctx.fillStyle = '#FFFFFF';
      for (const [cx, cy] of corners) {
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(3, minDim * 0.008 * scaleT), 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'electro-pulse': {
      const pad = Math.round(minDim * 0.025);
      const pulse = 0.65 + 0.35 * Math.sin(sampleTime * 6);
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#22D3EE');
      grad.addColorStop(0.5, frameColor || '#A855F7');
      grad.addColorStop(1, '#EC4899');

      ctx.strokeStyle = grad;
      ctx.lineWidth = Math.max(2.5, minDim * 0.008 * scaleT);
      ctx.shadowColor = frameColor || '#A855F7';
      ctx.shadowBlur = Math.max(14, minDim * 0.045 * pulse);
      ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);

      // Animated traveling energy dots along perimeter
      const segLen = Math.max(18, minDim * 0.055);
      ctx.setLineDash([segLen, segLen * 1.4]);
      ctx.lineDashOffset = -sampleTime * width * 0.28;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = Math.max(1.5, minDim * 0.0035);
      ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);
      ctx.setLineDash([]);
      break;
    }

    case 'solid-thin': {
      const lw = Math.max(2, Math.round(minDim * 0.006 * scaleT));
      const pad = Math.round(minDim * 0.022) + lw / 2;
      ctx.strokeStyle = frameColor || '#FFFFFF';
      ctx.lineWidth = lw;
      ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);
      break;
    }

    case 'solid-thick': {
      const border = Math.max(6, Math.round(minDim * 0.042 * scaleT));
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#FFFFFF';
      ctx.fillRect(0, 0, width, border);
      ctx.fillRect(0, height - border, width, border);
      ctx.fillRect(0, 0, border, height);
      ctx.fillRect(width - border, 0, border, height);
      break;
    }

    case 'double-line': {
      const pad1 = Math.round(minDim * 0.022);
      const pad2 = pad1 + Math.max(6, Math.round(minDim * 0.018 * scaleT));
      const col = frameColor || '#FFFFFF';
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(1.5, minDim * 0.004 * clamp(scaleT, 0.7, 1.5));
      ctx.strokeRect(pad1, pad1, width - pad1 * 2, height - pad1 * 2);
      ctx.globalAlpha = 0.78;
      ctx.lineWidth = Math.max(1, minDim * 0.0025 * clamp(scaleT, 0.7, 1.5));
      ctx.strokeRect(pad2, pad2, width - pad2 * 2, height - pad2 * 2);
      break;
    }

    case 'dashed-border': {
      const pad = Math.round(minDim * 0.028);
      const lw = Math.max(2, Math.round(minDim * 0.0065 * scaleT));
      const dash = Math.max(10, Math.round(minDim * 0.032));
      const gap = Math.max(7, Math.round(minDim * 0.02));
      ctx.strokeStyle = frameColor || '#38BDF8';
      ctx.lineWidth = lw;
      ctx.setLineDash([dash, gap]);
      ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);
      ctx.setLineDash([]);
      break;
    }

    case 'dotted-border': {
      const pad = Math.round(minDim * 0.03);
      const dotR = Math.max(2, Math.round(minDim * 0.0055 * scaleT));
      const spacing = Math.max(dotR * 3.4, minDim * 0.025);
      ctx.fillStyle = frameColor || '#F8FAFC';
      const innerW = width - pad * 2;
      const innerH = height - pad * 2;
      const nx = Math.max(2, Math.round(innerW / spacing));
      const ny = Math.max(2, Math.round(innerH / spacing));
      for (let i = 0; i <= nx; i++) {
        const x = pad + (innerW * i) / nx;
        ctx.beginPath();
        ctx.arc(x, pad, dotR, 0, Math.PI * 2);
        ctx.arc(x, height - pad, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let j = 1; j < ny; j++) {
        const y = pad + (innerH * j) / ny;
        ctx.beginPath();
        ctx.arc(pad, y, dotR, 0, Math.PI * 2);
        ctx.arc(width - pad, y, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'inset-bevel': {
      const b = Math.max(8, Math.round(minDim * 0.038 * scaleT));
      // Outer metallic face
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#64748B';
      ctx.fillRect(0, 0, width, b);
      ctx.fillRect(0, height - b, width, b);
      ctx.fillRect(0, 0, b, height);
      ctx.fillRect(width - b, 0, b, height);

      // Top/Left highlight bevel
      ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(width, 0);
      ctx.lineTo(width - b, b);
      ctx.lineTo(b, b);
      ctx.lineTo(b, height - b);
      ctx.lineTo(0, height);
      ctx.closePath();
      ctx.fill();

      // Bottom/Right shadow bevel
      ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
      ctx.beginPath();
      ctx.moveTo(width, height);
      ctx.lineTo(0, height);
      ctx.lineTo(b, height - b);
      ctx.lineTo(width - b, height - b);
      ctx.lineTo(width - b, b);
      ctx.lineTo(width, 0);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = Math.max(1, minDim * 0.002);
      ctx.strokeRect(b, b, width - b * 2, height - b * 2);
      break;
    }

    case 'soft-vignette-border': {
      const c = frameColor && frameColor !== '#38BDF8' ? hexToRgb(frameColor) : { r: 2, g: 6, b: 23 };
      const band = Math.round(minDim * 0.14 * clamp(scaleT, 0.5, 1.8));
      const topG = ctx.createLinearGradient(0, 0, 0, band);
      topG.addColorStop(0, `rgba(${c.r}, ${c.g}, ${c.b}, 0.92)`);
      topG.addColorStop(1, `rgba(${c.r}, ${c.g}, ${c.b}, 0)`);
      ctx.fillStyle = topG;
      ctx.fillRect(0, 0, width, band);

      const botG = ctx.createLinearGradient(0, height, 0, height - band);
      botG.addColorStop(0, `rgba(${c.r}, ${c.g}, ${c.b}, 0.92)`);
      botG.addColorStop(1, `rgba(${c.r}, ${c.g}, ${c.b}, 0)`);
      ctx.fillStyle = botG;
      ctx.fillRect(0, height - band, width, band);

      const leftG = ctx.createLinearGradient(0, 0, band, 0);
      leftG.addColorStop(0, `rgba(${c.r}, ${c.g}, ${c.b}, 0.88)`);
      leftG.addColorStop(1, `rgba(${c.r}, ${c.g}, ${c.b}, 0)`);
      ctx.fillStyle = leftG;
      ctx.fillRect(0, 0, band, height);

      const rightG = ctx.createLinearGradient(width, 0, width - band, 0);
      rightG.addColorStop(0, `rgba(${c.r}, ${c.g}, ${c.b}, 0.88)`);
      rightG.addColorStop(1, `rgba(${c.r}, ${c.g}, ${c.b}, 0)`);
      ctx.fillStyle = rightG;
      ctx.fillRect(width - band, 0, band, height);
      break;
    }

    case 'shadow-frame': {
      const pad = Math.round(minDim * 0.048 * scaleT);
      const r = Math.round(minDim * 0.015);
      // Outer crisp backdrop mat
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#F8FAFC';
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.roundRect(pad, pad, width - pad * 2, height - pad * 2, r);
      ctx.fill('evenodd');

      // Subtle inner drop shadow onto footage
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(pad, pad, width - pad * 2, height - pad * 2, r);
      ctx.clip();
      ctx.strokeStyle = 'rgba(2, 6, 23, 0.45)';
      ctx.lineWidth = Math.max(4, minDim * 0.014);
      ctx.shadowColor = 'rgba(2, 6, 23, 0.6)';
      ctx.shadowBlur = Math.max(10, minDim * 0.03);
      ctx.strokeRect(pad - 2, pad - 2, width - pad * 2 + 4, height - pad * 2 + 4);
      ctx.restore();
      break;
    }

    case 'wood-gallery': {
      const b = Math.max(10, Math.round(minDim * 0.055 * scaleT));
      const baseCol = frameColor && frameColor !== '#38BDF8' ? frameColor : '#78350F';
      const wRgb = hexToRgb(baseCol);
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, `rgb(${Math.min(255, wRgb.r + 28)}, ${Math.min(255, wRgb.g + 18)}, ${Math.min(255, wRgb.b + 10)})`);
      grad.addColorStop(0.5, baseCol);
      grad.addColorStop(1, `rgb(${Math.max(0, wRgb.r - 32)}, ${Math.max(0, wRgb.g - 20)}, ${Math.max(0, wRgb.b - 12)})`);

      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, b);
      ctx.fillRect(0, height - b, width, b);
      ctx.fillRect(0, 0, b, height);
      ctx.fillRect(width - b, 0, b, height);

      // Mitered corner diagonal lines
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.lineWidth = Math.max(1, minDim * 0.0025);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(b, b);
      ctx.moveTo(width, 0); ctx.lineTo(width - b, b);
      ctx.moveTo(0, height); ctx.lineTo(b, height - b);
      ctx.moveTo(width, height); ctx.lineTo(width - b, height - b);
      ctx.stroke();

      // Inner gold museum fillet
      const fillet = Math.max(2, Math.round(b * 0.16));
      ctx.strokeStyle = '#FBBF24';
      ctx.lineWidth = fillet;
      ctx.strokeRect(b - fillet / 2, b - fillet / 2, width - (b - fillet / 2) * 2, height - (b - fillet / 2) * 2);
      break;
    }

    case 'rainbow-border': {
      const pad = Math.round(minDim * 0.022);
      const lw = Math.max(4, Math.round(minDim * 0.015 * scaleT));
      const phase = (sampleTime * 0.35) % 1;
      const grad = ctx.createLinearGradient(0, 0, width, height);
      const hues = [0, 60, 120, 180, 240, 300, 360];
      for (let i = 0; i < hues.length; i++) {
        const hue = (hues[i] + phase * 360) % 360;
        grad.addColorStop(i / (hues.length - 1), `hsl(${hue}, 92%, 60%)`);
      }
      ctx.strokeStyle = grad;
      ctx.lineWidth = lw;
      ctx.shadowColor = `hsl(${(phase * 360) % 360}, 90%, 60%)`;
      ctx.shadowBlur = Math.max(12, minDim * 0.038);
      ctx.beginPath();
      ctx.roundRect(pad, pad, width - pad * 2, height - pad * 2, Math.round(minDim * 0.02));
      ctx.stroke();
      break;
    }

    case 'rgb-gaming': {
      const pad = Math.round(minDim * 0.02);
      const lw = Math.max(3, Math.round(minDim * 0.012 * scaleT));
      const angle = sampleTime * 2.4;
      const r = Math.max(width, height) * 0.75;
      const cx = width / 2;
      const cy = height / 2;
      const grad = ctx.createLinearGradient(
        cx + Math.cos(angle) * r,
        cy + Math.sin(angle) * r,
        cx - Math.cos(angle) * r,
        cy - Math.sin(angle) * r
      );
      grad.addColorStop(0, '#00F5FF');
      grad.addColorStop(0.33, '#8B5CF6');
      grad.addColorStop(0.66, '#FF007A');
      grad.addColorStop(1, '#00FF88');

      ctx.strokeStyle = grad;
      ctx.lineWidth = lw;
      ctx.shadowColor = '#22D3EE';
      ctx.shadowBlur = Math.max(16, minDim * 0.048);
      ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);

      // Sharp tech notched inner line
      const inset = pad + lw * 0.9;
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = Math.max(1, minDim * 0.0022);
      ctx.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
      break;
    }

    case 'fire-border': {
      const edge = Math.max(14, Math.round(minDim * 0.075 * scaleT));
      const flicker = 0.8 + 0.2 * Math.sin(sampleTime * 19) * Math.cos(sampleTime * 7.3);
      const c = frameColor && frameColor !== '#38BDF8' ? hexToRgb(frameColor) : { r: 249, g: 115, b: 22 };

      const drawFlameEdge = (x0: number, y0: number, x1: number, y1: number, rx: number, ry: number, rw: number, rh: number) => {
        const g = ctx.createLinearGradient(x0, y0, x1, y1);
        g.addColorStop(0, `rgba(254, 240, 138, ${0.88 * flicker})`);
        g.addColorStop(0.28, `rgba(${c.r}, ${c.g}, ${c.b}, ${0.72 * flicker})`);
        g.addColorStop(0.68, `rgba(185, 28, 28, ${0.38 * flicker})`);
        g.addColorStop(1, 'rgba(185, 28, 28, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(rx, ry, rw, rh);
      };
      drawFlameEdge(0, 0, 0, edge, 0, 0, width, edge);
      drawFlameEdge(0, height, 0, height - edge, 0, height - edge, width, edge);
      drawFlameEdge(0, 0, edge, 0, 0, 0, edge, height);
      drawFlameEdge(width, 0, width - edge, 0, width - edge, 0, edge, height);

      // Animated ember sparks along border
      const count = 24;
      for (let i = 0; i < count; i++) {
        const t = ((i / count) + sampleTime * 0.14) % 1;
        const side = i % 4;
        const jitter = (Math.sin(sampleTime * 11 + i * 3.1) * 0.5 + 0.5) * edge * 0.55;
        let sx = 0;
        let sy = 0;
        if (side === 0) { sx = t * width; sy = jitter; }
        else if (side === 1) { sx = width - jitter; sy = t * height; }
        else if (side === 2) { sx = (1 - t) * width; sy = height - jitter; }
        else { sx = jitter; sy = (1 - t) * height; }
        ctx.fillStyle = i % 2 === 0 ? 'rgba(254, 240, 138, 0.9)' : `rgba(${c.r}, ${c.g}, ${c.b}, 0.85)`;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(1.5, minDim * 0.004 * flicker), 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'laser-scan': {
      const pad = Math.round(minDim * 0.025);
      const w = width - pad * 2;
      const h = height - pad * 2;
      const col = frameColor || '#10B981';

      // Faint rail
      ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.28)`;
      ctx.lineWidth = Math.max(1.5, minDim * 0.004 * scaleT);
      ctx.strokeRect(pad, pad, w, h);

      // Dual chasing laser beams
      const perim = (w + h) * 2;
      const beamLen = perim * 0.14;
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(2.5, minDim * 0.0075 * scaleT);
      ctx.shadowColor = col;
      ctx.shadowBlur = Math.max(14, minDim * 0.04);
      ctx.setLineDash([beamLen, perim / 2 - beamLen]);
      ctx.lineDashOffset = -(sampleTime * perim * 0.45);
      ctx.strokeRect(pad, pad, w, h);

      ctx.shadowBlur = 4;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(1, minDim * 0.0025);
      ctx.strokeRect(pad, pad, w, h);
      ctx.setLineDash([]);
      break;
    }

    case 'glitter-sparkle': {
      const pad = Math.round(minDim * 0.024);
      const lw = Math.max(3, Math.round(minDim * 0.01 * scaleT));
      const col = frameColor || '#FDE047';
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.shadowColor = col;
      ctx.shadowBlur = Math.max(10, minDim * 0.025);
      ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);

      // Twinkling 4-point star sparkles around the perimeter
      ctx.shadowBlur = 8;
      const sparkCount = 28;
      for (let i = 0; i < sparkCount; i++) {
        const u = i / sparkCount;
        const perimPos = u * 4;
        let sx = pad;
        let sy = pad;
        if (perimPos < 1) {
          sx = pad + (width - pad * 2) * perimPos;
          sy = pad;
        } else if (perimPos < 2) {
          sx = width - pad;
          sy = pad + (height - pad * 2) * (perimPos - 1);
        } else if (perimPos < 3) {
          sx = width - pad - (width - pad * 2) * (perimPos - 2);
          sy = height - pad;
        } else {
          sx = pad;
          sy = height - pad - (height - pad * 2) * (perimPos - 3);
        }
        const twinkle = Math.max(0, Math.sin(sampleTime * 7 + i * 2.37));
        if (twinkle < 0.25) continue;
        const sr = Math.max(3, minDim * 0.016 * twinkle * clamp(scaleT, 0.7, 1.5));
        ctx.fillStyle = `rgba(255, 255, 255, ${0.45 + 0.55 * twinkle})`;
        ctx.beginPath();
        ctx.moveTo(sx, sy - sr);
        ctx.quadraticCurveTo(sx, sy, sx + sr, sy);
        ctx.quadraticCurveTo(sx, sy, sx, sy + sr);
        ctx.quadraticCurveTo(sx, sy, sx - sr, sy);
        ctx.quadraticCurveTo(sx, sy, sx, sy - sr);
        ctx.fill();
      }
      break;
    }

    case 'frosted-border': {
      const b = Math.max(12, Math.round(minDim * 0.055 * scaleT));
      const c = frameColor && frameColor !== '#38BDF8' ? hexToRgb(frameColor) : { r: 224, g: 242, b: 254 };
      ctx.fillStyle = `rgba(${c.r}, ${c.g}, ${c.b}, 0.26)`;
      ctx.fillRect(0, 0, width, b);
      ctx.fillRect(0, height - b, width, b);
      ctx.fillRect(0, b, b, height - b * 2);
      ctx.fillRect(width - b, b, b, height - b * 2);

      // Subtle diagonal glass sheen
      const sheen = ctx.createLinearGradient(0, 0, width, height);
      sheen.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
      sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0.04)');
      sheen.addColorStop(1, 'rgba(255, 255, 255, 0.2)');
      ctx.strokeStyle = sheen;
      ctx.lineWidth = Math.max(2, minDim * 0.004);
      ctx.strokeRect(b, b, width - b * 2, height - b * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.lineWidth = Math.max(1, minDim * 0.002);
      ctx.strokeRect(b - 1, b - 1, width - b * 2 + 2, height - b * 2 + 2);
      break;
    }

    case 'ornate-royal': {
      const pad = Math.round(minDim * 0.032);
      const inner = pad + Math.max(6, Math.round(minDim * 0.014));
      const col = frameColor || '#FBBF24';
      const arm = Math.round(minDim * 0.08 * clamp(scaleT, 0.7, 1.5));

      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(2, minDim * 0.0045);
      ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);
      ctx.lineWidth = Math.max(1, minDim * 0.0022);
      ctx.strokeRect(inner, inner, width - inner * 2, height - inner * 2);

      // Ornate diamond & flourish corner accents
      const drawCornerFlourish = (cx: number, cy: number, sx: number, sy: number) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(sx, sy);
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = Math.max(1.5, minDim * 0.0035);
        ctx.beginPath();
        ctx.moveTo(0, arm);
        ctx.quadraticCurveTo(0, 0, arm, 0);
        ctx.moveTo(arm * 0.22, arm * 0.65);
        ctx.quadraticCurveTo(arm * 0.22, arm * 0.22, arm * 0.65, arm * 0.22);
        ctx.stroke();

        // Corner diamond rosette
        const d = arm * 0.16;
        ctx.beginPath();
        ctx.moveTo(d, 0);
        ctx.lineTo(d * 2, d);
        ctx.lineTo(d, d * 2);
        ctx.lineTo(0, d);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };
      drawCornerFlourish(pad, pad, 1, 1);
      drawCornerFlourish(width - pad, pad, -1, 1);
      drawCornerFlourish(pad, height - pad, 1, -1);
      drawCornerFlourish(width - pad, height - pad, -1, -1);
      break;
    }

    case 'corner-accents': {
      const pad = Math.round(minDim * 0.045);
      const len = Math.round(minDim * 0.085 * scaleT);
      const lw = Math.max(2.5, Math.round(minDim * 0.006 * clamp(scaleT, 0.7, 1.5)));
      const col = frameColor || '#38BDF8';
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.shadowColor = col;
      ctx.shadowBlur = Math.max(6, minDim * 0.015);
      ctx.beginPath();
      ctx.moveTo(pad, pad + len); ctx.lineTo(pad, pad); ctx.lineTo(pad + len, pad);
      ctx.moveTo(width - pad - len, pad); ctx.lineTo(width - pad, pad); ctx.lineTo(width - pad, pad + len);
      ctx.moveTo(pad, height - pad - len); ctx.lineTo(pad, height - pad); ctx.lineTo(pad + len, height - pad);
      ctx.moveTo(width - pad - len, height - pad); ctx.lineTo(width - pad, height - pad); ctx.lineTo(width - pad, height - pad - len);
      ctx.stroke();

      // Subtle mid-edge alignment ticks
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = Math.max(1.5, lw * 0.55);
      const tickLen = Math.max(6, len * 0.22);
      ctx.beginPath();
      ctx.moveTo(width / 2 - tickLen, pad); ctx.lineTo(width / 2 + tickLen, pad);
      ctx.moveTo(width / 2 - tickLen, height - pad); ctx.lineTo(width / 2 + tickLen, height - pad);
      ctx.moveTo(pad, height / 2 - tickLen); ctx.lineTo(pad, height / 2 + tickLen);
      ctx.moveTo(width - pad, height / 2 - tickLen); ctx.lineTo(width - pad, height / 2 + tickLen);
      ctx.stroke();
      break;
    }

    case 'crt-tv': {
      const marginX = Math.round(width * 0.042 * clamp(scaleT, 0.6, 1.5));
      const marginY = Math.round(height * 0.045 * clamp(scaleT, 0.6, 1.5));
      const radius = Math.round(minDim * 0.11);
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#0B0F17';
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.roundRect(marginX, marginY, width - marginX * 2, height - marginY * 2, radius);
      ctx.fill('evenodd');

      // CRT curved inner glass highlight & shadow
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = Math.max(2, minDim * 0.005);
      ctx.beginPath();
      ctx.roundRect(marginX, marginY, width - marginX * 2, height - marginY * 2, radius);
      ctx.stroke();

      // Subtle CRT scanline sheen
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      const step = Math.max(4, Math.round(height / 90));
      for (let y = marginY; y < height - marginY; y += step * 2) {
        ctx.fillRect(marginX, y, width - marginX * 2, 1);
      }
      break;
    }

    case 'split-bars-vertical': {
      const barW = Math.round(width * 0.105 * clamp(scaleT, 0.5, 1.7));
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#050608';
      ctx.fillRect(0, 0, barW, height);
      ctx.fillRect(width - barW, 0, barW, height);
      break;
    }

    case 'newspaper-print': {
      const border = Math.max(12, Math.round(minDim * 0.055 * scaleT));
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#F5F5F4';
      ctx.fillRect(0, 0, width, border);
      ctx.fillRect(0, height - border, width, border);
      ctx.fillRect(0, 0, border, height);
      ctx.fillRect(width - border, 0, border, height);

      // Double editorial ink rules
      ctx.strokeStyle = '#1C1917';
      ctx.lineWidth = Math.max(2, minDim * 0.004);
      ctx.strokeRect(border * 0.72, border * 0.72, width - border * 1.44, height - border * 1.44);
      ctx.lineWidth = Math.max(1, minDim * 0.002);
      ctx.strokeRect(border, border, width - border * 2, height - border * 2);
      break;
    }

    case 'torn-paper': {
      const b = Math.max(10, Math.round(minDim * 0.048 * scaleT));
      const amp = Math.max(3, b * 0.36);
      const col = frameColor && frameColor !== '#38BDF8' ? frameColor : '#F8FAFC';

      // Build jagged inner cutout
      ctx.save();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.rect(0, 0, width, height);

      const step = Math.max(8, Math.round(minDim * 0.022));
      ctx.moveTo(b, b);
      for (let x = b; x < width - b; x += step) {
        const j = (Math.sin(x * 0.19) * 0.6 + Math.cos(x * 0.43) * 0.4) * amp;
        ctx.lineTo(x, b + j);
      }
      for (let y = b; y < height - b; y += step) {
        const j = (Math.sin(y * 0.23 + 1.5) * 0.6 + Math.cos(y * 0.47) * 0.4) * amp;
        ctx.lineTo(width - b + j, y);
      }
      for (let x = width - b; x > b; x -= step) {
        const j = (Math.sin(x * 0.21 + 3.1) * 0.6 + Math.cos(x * 0.51) * 0.4) * amp;
        ctx.lineTo(x, height - b + j);
      }
      for (let y = height - b; y > b; y -= step) {
        const j = (Math.sin(y * 0.17 + 4.7) * 0.6 + Math.cos(y * 0.39) * 0.4) * amp;
        ctx.lineTo(b + j, y);
      }
      ctx.closePath();
      ctx.fill('evenodd');
      ctx.restore();
      break;
    }

    case 'comic-halftone': {
      const b = Math.max(8, Math.round(minDim * 0.036 * scaleT));
      const outerCol = frameColor && frameColor !== '#38BDF8' ? frameColor : '#09090B';
      // Yellow comic highlight mat + bold black ink frame
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(0, 0, width, b);
      ctx.fillRect(0, height - b, width, b);
      ctx.fillRect(0, 0, b, height);
      ctx.fillRect(width - b, 0, b, height);

      ctx.strokeStyle = outerCol;
      ctx.lineWidth = Math.max(4, minDim * 0.01 * scaleT);
      ctx.strokeRect(b, b, width - b * 2, height - b * 2);

      // Halftone corner dots
      ctx.fillStyle = outerCol;
      const dotStep = Math.max(6, Math.round(minDim * 0.016));
      for (let row = 0; row < 4; row++) {
        for (let colI = 0; colI < 4 - row; colI++) {
          const r = Math.max(1.5, (4 - row - colI) * minDim * 0.0014);
          const dx = b + dotStep * (colI + 1);
          const dy = b + dotStep * (row + 1);
          ctx.beginPath();
          ctx.arc(dx, dy, r, 0, Math.PI * 2);
          ctx.arc(width - dx, height - dy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }

    case 'glitch-border': {
      const pad = Math.round(minDim * 0.025);
      const lw = Math.max(3, Math.round(minDim * 0.008 * scaleT));
      const tick = Math.floor(sampleTime * 16);
      const jx = Math.sin(tick * 12.9) * minDim * 0.012;
      const jy = Math.cos(tick * 7.7) * minDim * 0.012;

      ctx.lineWidth = lw;
      ctx.strokeStyle = 'rgba(244, 63, 94, 0.85)';
      ctx.strokeRect(pad - jx, pad + jy * 0.5, width - pad * 2, height - pad * 2);

      ctx.strokeStyle = frameColor || '#22D3EE';
      ctx.strokeRect(pad + jx, pad - jy * 0.5, width - pad * 2, height - pad * 2);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = Math.max(1.2, lw * 0.4);
      ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);
      break;
    }

    case 'tape-corners': {
      const b = Math.round(minDim * 0.044 * scaleT);
      ctx.fillStyle = frameColor && frameColor !== '#38BDF8' ? frameColor : '#FEF3C7';
      ctx.fillRect(0, 0, width, b);
      ctx.fillRect(0, height - b, width, b);
      ctx.fillRect(0, 0, b, height);
      ctx.fillRect(width - b, 0, b, height);

      ctx.strokeStyle = 'rgba(120, 53, 15, 0.22)';
      ctx.lineWidth = Math.max(1, minDim * 0.002);
      ctx.strokeRect(b, b, width - b * 2, height - b * 2);

      const tapeW = Math.round(minDim * 0.14);
      const tapeH = Math.round(minDim * 0.042);
      const drawTape = (cx: number, cy: number, angleRad: number) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angleRad);
        ctx.fillStyle = 'rgba(251, 191, 36, 0.72)';
        ctx.fillRect(-tapeW / 2, -tapeH / 2, tapeW, tapeH);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(-tapeW / 2, -tapeH / 2, tapeW, tapeH);
        ctx.restore();
      };
      drawTape(b * 1.15, b * 1.15, -Math.PI / 4);
      drawTape(width - b * 1.15, b * 1.15, Math.PI / 4);
      drawTape(b * 1.15, height - b * 1.15, Math.PI / 4);
      drawTape(width - b * 1.15, height - b * 1.15, -Math.PI / 4);
      break;
    }
  }

  ctx.restore();
}

function drawMaskShapePath(
  ctx: CanvasRenderingContext2D,
  shape: NonNullable<TimelineClip['maskShape']>,
  cx: number,
  cy: number,
  mw: number,
  mh: number
) {
  ctx.beginPath();
  switch (shape) {
    case 'circle': {
      const r = Math.min(mw, mh) / 2;
      ctx.arc(cx, cy, Math.max(4, r), 0, Math.PI * 2);
      ctx.closePath();
      break;
    }
    case 'ellipse': {
      ctx.ellipse(cx, cy, Math.max(4, mw / 2), Math.max(4, mh / 2), 0, 0, Math.PI * 2);
      ctx.closePath();
      break;
    }
    case 'rectangle': {
      ctx.rect(cx - mw / 2, cy - mh / 2, mw, mh);
      break;
    }
    case 'rounded-rect': {
      const r = Math.min(mw, mh) * 0.18;
      ctx.roundRect(cx - mw / 2, cy - mh / 2, mw, mh, r);
      break;
    }
    case 'diamond': {
      ctx.moveTo(cx, cy - mh / 2);
      ctx.lineTo(cx + mw / 2, cy);
      ctx.lineTo(cx, cy + mh / 2);
      ctx.lineTo(cx - mw / 2, cy);
      ctx.closePath();
      break;
    }
    case 'star': {
      const spikes = 5;
      const outerR = Math.min(mw, mh) / 2;
      const innerR = outerR * 0.44;
      for (let i = 0; i < spikes * 2; i++) {
        const rad = i % 2 === 0 ? outerR : innerR;
        const angle = (i * Math.PI) / spikes - Math.PI / 2;
        const px = cx + Math.cos(angle) * rad;
        const py = cy + Math.sin(angle) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case 'heart': {
      const size = Math.min(mw, mh) / 2;
      ctx.moveTo(cx, cy + size * 0.85);
      ctx.bezierCurveTo(
        cx - size * 1.4,
        cy + size * 0.1,
        cx - size * 0.9,
        cy - size * 0.95,
        cx,
        cy - size * 0.3
      );
      ctx.bezierCurveTo(
        cx + size * 0.9,
        cy - size * 0.95,
        cx + size * 1.4,
        cy + size * 0.1,
        cx,
        cy + size * 0.85
      );
      ctx.closePath();
      break;
    }
    case 'split-horizontal': {
      ctx.rect(0, cy - mh / 2, cx * 2 + 2000, mh);
      break;
    }
    case 'split-vertical': {
      ctx.rect(cx - mw / 2, 0, mw, cy * 2 + 2000);
      break;
    }
    case 'diagonal-slash': {
      const skew = mh * 0.35;
      ctx.moveTo(cx - mw / 2 + skew, cy - mh / 2);
      ctx.lineTo(cx + mw / 2 + skew, cy - mh / 2);
      ctx.lineTo(cx + mw / 2 - skew, cy + mh / 2);
      ctx.lineTo(cx - mw / 2 - skew, cy + mh / 2);
      ctx.closePath();
      break;
    }
    case 'cinema-239': {
      const ch = Math.min(mh, mw / 2.39);
      ctx.rect(cx - mw / 2, cy - ch / 2, mw, ch);
      break;
    }
    case 'film-strip-holes': {
      const r = Math.min(mw, mh) * 0.08;
      ctx.roundRect(cx - mw / 2, cy - mh * 0.44, mw, mh * 0.88, r);
      break;
    }
    case 'starburst': {
      const spikes = 12;
      const outerR = Math.min(mw, mh) / 2;
      const innerR = outerR * 0.56;
      for (let i = 0; i < spikes * 2; i++) {
        const rad = i % 2 === 0 ? outerR : innerR;
        const angle = (i * Math.PI) / spikes - Math.PI / 2;
        const px = cx + Math.cos(angle) * rad;
        const py = cy + Math.sin(angle) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case 'triangle': {
      ctx.moveTo(cx, cy - mh / 2);
      ctx.lineTo(cx + mw / 2, cy + mh / 2);
      ctx.lineTo(cx - mw / 2, cy + mh / 2);
      ctx.closePath();
      break;
    }
    case 'hexagon': {
      const rx = mw / 2;
      const ry = mh / 2;
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 2;
        const px = cx + Math.cos(a) * rx;
        const py = cy + Math.sin(a) * ry;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case 'octagon': {
      const hw = mw / 2;
      const hh = mh / 2;
      const cutX = hw * 0.42;
      const cutY = hh * 0.42;
      ctx.moveTo(cx - hw + cutX, cy - hh);
      ctx.lineTo(cx + hw - cutX, cy - hh);
      ctx.lineTo(cx + hw, cy - hh + cutY);
      ctx.lineTo(cx + hw, cy + hh - cutY);
      ctx.lineTo(cx + hw - cutX, cy + hh);
      ctx.lineTo(cx - hw + cutX, cy + hh);
      ctx.lineTo(cx - hw, cy + hh - cutY);
      ctx.lineTo(cx - hw, cy - hh + cutY);
      ctx.closePath();
      break;
    }
    case 'pill-capsule': {
      const r = Math.min(mw, mh) / 2;
      ctx.roundRect(cx - mw / 2, cy - mh / 2, mw, mh, r);
      break;
    }
    case 'arch-window': {
      const hw = mw / 2;
      const hh = mh / 2;
      const archR = Math.min(hw, hh);
      ctx.moveTo(cx - hw, cy + hh);
      ctx.lineTo(cx - hw, cy - hh + archR);
      ctx.ellipse(cx, cy - hh + archR, hw, archR, 0, Math.PI, 0, false);
      ctx.lineTo(cx + hw, cy + hh);
      ctx.closePath();
      break;
    }
    case 'keyhole': {
      const r = Math.min(mw, mh) * 0.28;
      const headY = cy - mh * 0.14;
      const botY = cy + mh * 0.46;
      ctx.arc(cx, headY, r, Math.PI * 0.65, Math.PI * 0.35, false);
      ctx.lineTo(cx + r * 0.95, botY);
      ctx.lineTo(cx - r * 0.95, botY);
      ctx.closePath();
      break;
    }
    case 'cloud': {
      const rx = mw * 0.5;
      const ry = mh * 0.5;
      ctx.moveTo(cx - rx * 0.55, cy + ry * 0.38);
      ctx.bezierCurveTo(cx - rx * 0.98, cy + ry * 0.38, cx - rx * 0.98, cy - ry * 0.22, cx - rx * 0.52, cy - ry * 0.26);
      ctx.bezierCurveTo(cx - rx * 0.45, cy - ry * 0.88, cx + rx * 0.35, cy - ry * 0.92, cx + rx * 0.42, cy - ry * 0.3);
      ctx.bezierCurveTo(cx + rx * 0.96, cy - ry * 0.28, cx + rx * 0.96, cy + ry * 0.38, cx + rx * 0.5, cy + ry * 0.38);
      ctx.closePath();
      break;
    }
    case 'cross-plus': {
      const armW = mw * 0.34;
      const armH = mh * 0.34;
      ctx.moveTo(cx - armW / 2, cy - mh / 2);
      ctx.lineTo(cx + armW / 2, cy - mh / 2);
      ctx.lineTo(cx + armW / 2, cy - armH / 2);
      ctx.lineTo(cx + mw / 2, cy - armH / 2);
      ctx.lineTo(cx + mw / 2, cy + armH / 2);
      ctx.lineTo(cx + armW / 2, cy + armH / 2);
      ctx.lineTo(cx + armW / 2, cy + mh / 2);
      ctx.lineTo(cx - armW / 2, cy + mh / 2);
      ctx.lineTo(cx - armW / 2, cy + armH / 2);
      ctx.lineTo(cx - mw / 2, cy + armH / 2);
      ctx.lineTo(cx - mw / 2, cy - armH / 2);
      ctx.lineTo(cx - armW / 2, cy - armH / 2);
      ctx.closePath();
      break;
    }
    case 'arrow-right': {
      const shaftH = mh * 0.36;
      const headStartX = cx + mw * 0.05;
      ctx.moveTo(cx - mw / 2, cy - shaftH / 2);
      ctx.lineTo(headStartX, cy - shaftH / 2);
      ctx.lineTo(headStartX, cy - mh / 2);
      ctx.lineTo(cx + mw / 2, cy);
      ctx.lineTo(headStartX, cy + mh / 2);
      ctx.lineTo(headStartX, cy + shaftH / 2);
      ctx.lineTo(cx - mw / 2, cy + shaftH / 2);
      ctx.closePath();
      break;
    }
    default:
      ctx.rect(cx - mw / 2, cy - mh / 2, mw, mh);
  }
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(' ');
    let current = words[0] ?? '';
    for (let i = 1; i < words.length; i++) {
      const test = `${current} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

export interface TextSelectionBox {
  clipId: string;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  centerX: number;
  centerY: number;
  fullBoxX?: number;
  fullBoxY?: number;
  fullBoxW?: number;
  fullBoxH?: number;
}

interface ComputedSocialLowerThirdLayout {
  platform?: SocialPlatformId;
  badgeIcon?: LowerThirdBadgeIcon;
  variant: LowerThirdVariant;
  primaryColor: string;
  accentColor: string;
  badgeR: number;
  badgeX: number;
  barLeft: number;
  barMaxRight: number;
  barH: number;
  curBarRight: number;
  curBarW: number;
  barRadius: number;
  iconScale: number;
  barReveal: number;
  floatBobY: number;
  sizePx: number;
  textStartX: number;
  textEndX: number;
  textCenterX: number;
  textAnchorX: number;
  textYOffset: number;
  boxRightExtra?: number;
}

interface ComputedTextLayout {
  alpha: number;
  fontSizePx: number;
  lineHeight: number;
  lines: string[];
  totalHeight: number;
  maxLineW: number;
  posX: number;
  posY: number;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  socialLowerThird?: ComputedSocialLowerThirdLayout;
}

function computeTextLayout(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  clip: TimelineClip
): ComputedTextLayout | null {
  const cfg = clip.textConfig;
  const hasSocialLt = Boolean(
    cfg?.lowerThirdVariant && (cfg.socialPlatform || cfg.lowerThirdBadgeIcon)
  );
  if (!cfg || (!hasSocialLt && !cfg.text.trim())) return null;
  if (time < clip.startTime || time >= clip.startTime + clip.duration) return null;

  const localTime = clamp(time - clip.startTime, 0, clip.duration);
  const evalT = evaluateClipTransform(clip, localTime);
  let alpha = computeFadeAlpha(clip, localTime, evalT.opacity);
  let animOffsetY = 0;
  let animScale = 1;

  const enterDuration = Math.min(0.45, clip.duration * 0.3);
  const enterProgress = enterDuration > 0 ? clamp(localTime / enterDuration, 0, 1) : 1;
  const easedEnter = easeInOutSine(enterProgress);

  if (cfg.animation === 'slide-up') {
    animOffsetY = (1 - easedEnter) * height * 0.035;
    alpha *= easedEnter;
  } else if (cfg.animation === 'scale') {
    animScale = 0.9 + 0.1 * easedEnter;
    alpha *= easedEnter;
  } else if (cfg.animation === 'fade') {
    alpha *= easedEnter;
  }

  const { effect: trans } = computeClipTransitionEffect(clip, localTime, width, height);
  const animFx = computeClipAnimationEffect(clip, localTime, width, height);
  alpha *= trans.alphaMult * animFx.alphaMult;
  animScale *= trans.scaleMult * ((animFx.scaleX + animFx.scaleY) / 2);

  if (alpha <= 0.001) return null;

  const scaleFactor = Math.min(width, height) / 1080;
  const userScale = clamp(evalT.scale, 10, 1000) / 100;
  let baseFontSizePx = Math.max(4, cfg.fontSize * scaleFactor);

  let sourceText = cfg.captionUppercase ? cfg.text.toUpperCase() : cfg.text;
  const lineMode = cfg.captionLineMode;
  if (lineMode === 'word-by-word') {
    const allWords = sourceText.trim().split(/\s+/).filter(Boolean);
    if (allWords.length > 0) {
      const wordIdx = getWeightedActiveWordIndex(allWords, localTime, clip.duration);
      sourceText = allWords[wordIdx] ?? allWords[0];
    }
  } else if (lineMode === 'single-line') {
    sourceText = sourceText.replace(/\s*\n+\s*/g, ' ').trim();
  }

  ensureScriptFontLoaded(sourceText);
  const isRtl =
    cfg.textDirection === 'rtl'
      ? true
      : cfg.textDirection === 'ltr'
      ? false
      : isRtlText(sourceText);

  const fontStack = buildCanvasFontFamilyStack(cfg.fontFamily, sourceText);
  ctx.font = `${cfg.fontWeight} ${Math.round(baseFontSizePx)}px ${fontStack}`;
  ctx.direction = isRtl ? 'rtl' : 'ltr';
  ctx.textBaseline = 'middle';
  ctx.textAlign = cfg.align;

  let fontSizePx = Math.max(4, Math.round(baseFontSizePx * userScale * animScale));
  let lines: string[];
  const maxTextWidth = hasSocialLt
    ? width * 0.7
    : lineMode === 'two-line'
    ? width * 0.74
    : width * 0.82;

  if (hasSocialLt && !sourceText.trim()) {
    lines = [];
  } else if (lineMode === 'single-line') {
    const measuredBaseW = ctx.measureText(sourceText).width;
    const singleMaxW = width * 0.88;
    if (measuredBaseW > singleMaxW && measuredBaseW > 0) {
      baseFontSizePx = Math.max(6, baseFontSizePx * (singleMaxW / measuredBaseW));
    }
    fontSizePx = Math.max(4, Math.round(baseFontSizePx * userScale * animScale));
    ctx.font = `${cfg.fontWeight} ${fontSizePx}px ${fontStack}`;
    lines = [sourceText];
  } else {
    ctx.font = `${cfg.fontWeight} ${fontSizePx}px ${fontStack}`;
    if (lineMode === 'two-line') {
      const wrapped = wrapTextLines(ctx, sourceText, maxTextWidth);
      if (wrapped.length <= 2) {
        lines = wrapped;
      } else {
        const words = wrapped.join(' ').split(/\s+/).filter(Boolean);
        const splitIdx = Math.ceil(words.length / 2);
        lines = [words.slice(0, splitIdx).join(' '), words.slice(splitIdx).join(' ')].filter(Boolean);
      }
    } else {
      lines = wrapTextLines(ctx, sourceText, maxTextWidth);
    }
  }

  const lineHeight = fontSizePx * 1.24;
  const totalHeight = Math.max(lineHeight, lines.length * lineHeight);

  let maxLineW = 0;
  for (const l of lines) {
    const w = ctx.measureText(l).width;
    if (w > maxLineW) maxLineW = w;
  }

  const posX = width / 2 + (evalT.x / 100) * width + trans.offsetX + animFx.offsetX;
  const posY = height / 2 + (evalT.y / 100) * height + animOffsetY + trans.offsetY + animFx.offsetY;

  if (hasSocialLt && cfg.lowerThirdVariant) {
    const platform = cfg.socialPlatform;
    const badgeIcon = cfg.lowerThirdBadgeIcon;
    const hasBadge = Boolean(platform || (badgeIcon && badgeIcon !== 'none'));
    const variant = cfg.lowerThirdVariant;
    const catPlat = platform
      ? SOCIAL_PLATFORM_CATALOG.find((p) => p.id === platform)
      : undefined;
    const primaryColor = cfg.lowerThirdPrimaryColor || catPlat?.primaryColor || '#DC2626';
    const accentColor = cfg.lowerThirdAccentColor || catPlat?.accentColor || '#38BDF8';
    const safeDur = Math.max(0.6, clip.duration);

    const easeOutBack = (t: number) => {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      const u = t - 1;
      return 1 + c3 * u * u * u + c1 * u * u;
    };
    const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
    const easeInCubic = (t: number) => t * t * t;

    const enterP = clamp(localTime / 0.42, 0, 1);
    const exitBadgeStart = Math.max(0.42, safeDur - 0.34);
    const exitBadgeP =
      localTime > exitBadgeStart ? clamp((localTime - exitBadgeStart) / 0.34, 0, 1) : 0;
    const iconScale = Math.max(0, easeOutBack(enterP) * (1 - easeInCubic(exitBadgeP)));

    const barEnterP = clamp((localTime - 0.16) / 0.5, 0, 1);
    const exitBarStart = Math.max(0.5, safeDur - 0.52);
    const barExitP =
      localTime > exitBarStart ? clamp((localTime - exitBarStart) / 0.34, 0, 1) : 0;
    const barReveal = clamp(easeOutCubic(barEnterP) * (1 - easeInCubic(barExitP)), 0, 1);

    const badgeR = clamp(
      Math.max(fontSizePx * 0.92, totalHeight * 0.58) *
        (variant === 'ring-orbit' || variant === 'pulse-radar' ? 1.03 : 1),
      14 * scaleFactor * userScale,
      Math.min(width, height) * 0.16
    );
    const sizePx = badgeR / 0.34;
    const isLineBottomStyle = variant === 'minimal-line' || variant === 'underline-brush';
    const singleBarH =
      badgeR *
      (variant === 'ring-orbit'
        ? 1.5
        : isLineBottomStyle
        ? 0.24
        : variant === 'kinetic-ribbon' || variant === 'double-slash'
        ? 1.44
        : variant === 'editorial-brackets'
        ? 1.58
        : 1.42);
    const barH =
      isLineBottomStyle
        ? singleBarH
        : Math.max(singleBarH, totalHeight + fontSizePx * 0.54);
    const barRadius =
      variant === 'ring-orbit' || variant === 'breaking-ticker'
        ? Math.min(barH * 0.34, badgeR * 0.52)
        : variant === 'split-flap' || variant === 'cyber-hud'
        ? Math.min(barH * 0.22, badgeR * 0.36)
        : variant === 'kinetic-ribbon' || variant === 'double-slash' || variant === 'editorial-brackets'
        ? 0
        : barH * 0.5;

    const badgeLead = hasBadge ? badgeR * 1.32 : badgeR * 0.45;
    const badgeTextGap = hasBadge ? badgeR * 1.2 : badgeR * 0.42;
    const eqExtra = variant === 'podcast-wave' ? badgeR * 1.55 : 0;
    const cursorExtra = variant === 'typewriter-tag' ? badgeR * 0.72 : 0;
    const padRight = Math.max(20 * scaleFactor * userScale, badgeR * 0.88) + eqExtra + cursorExtra;
    const skewExtra =
      variant === 'kinetic-ribbon' || variant === 'double-slash' ? sizePx * 0.15 : 0;
    const contentW = Math.max(badgeR * 2.5, maxLineW + padRight + skewExtra);
    const boxW = badgeLead + badgeTextGap + contentW;
    const boxH = Math.max(badgeR * 2.45, barH + badgeR * 0.48);

    const badgeX = -boxW / 2 + badgeLead;
    const barLeft = hasBadge ? badgeX - badgeR * 0.28 : -boxW / 2 + badgeR * 0.18;
    const barMaxRight = boxW / 2 - badgeR * 0.14;
    const curBarRight = barLeft + (barMaxRight - barLeft) * barReveal;
    const curBarW = curBarRight - barLeft;
    const floatBobY =
      variant === 'floating-card-3d' ? Math.sin(localTime * 3.2) * sizePx * 0.035 : 0;

    const textStartX = posX + badgeX + badgeTextGap;
    const textEndX = posX + barMaxRight - (padRight - eqExtra - cursorExtra) * 0.52 - eqExtra - cursorExtra;
    const textCenterX = (textStartX + textEndX) / 2;
    const textAnchorX =
      cfg.align === 'left' ? textStartX : cfg.align === 'right' ? textEndX : textCenterX;
    const textYOffset = isLineBottomStyle ? -badgeR * 0.16 : 1;

    return {
      alpha,
      fontSizePx,
      lineHeight,
      lines,
      totalHeight,
      maxLineW,
      posX,
      posY,
      boxX: posX - boxW / 2,
      boxY: posY - boxH / 2,
      boxW,
      boxH,
      socialLowerThird: {
        platform,
        badgeIcon,
        variant,
        primaryColor,
        accentColor,
        badgeR,
        badgeX,
        barLeft,
        barMaxRight,
        barH,
        curBarRight,
        curBarW,
        barRadius,
        iconScale,
        barReveal,
        floatBobY,
        sizePx,
        textStartX,
        textEndX,
        textCenterX,
        textAnchorX,
        textYOffset,
        boxRightExtra: skewExtra,
      },
    };
  }

  const padX = Math.max(8, fontSizePx * 0.45);
  const padY = Math.max(6, fontSizePx * 0.25);
  const boxW = Math.max(48, maxLineW) + padX * 2;
  const boxH = Math.max(24, totalHeight) + padY * 2;
  let boxX = posX - boxW / 2;
  if (cfg.align === 'left') boxX = posX - padX;
  if (cfg.align === 'right') boxX = posX - Math.max(48, maxLineW) - padX;
  const boxY = posY - boxH / 2;

  return {
    alpha,
    fontSizePx,
    lineHeight,
    lines,
    totalHeight,
    maxLineW,
    posX,
    posY,
    boxX,
    boxY,
    boxW,
    boxH,
  };
}

export function measureTextSelectionBox(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  clip: TimelineClip
): TextSelectionBox | null {
  ctx.save();
  const layout = computeTextLayout(ctx, width, height, time, clip);
  ctx.restore();
  if (!layout) return null;
  return {
    clipId: clip.id,
    boxX: layout.boxX,
    boxY: layout.boxY,
    boxW: layout.boxW,
    boxH: layout.boxH,
    centerX: layout.boxX + layout.boxW / 2,
    centerY: layout.boxY + layout.boxH / 2,
  };
}

function drawSelectionBoxOutline(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  strokeColor = 'rgba(56, 189, 248, 0.95)',
  handleStrokeColor = '#38BDF8',
  handleRatio = 0.014
) {
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.filter = 'none';
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  const strokeW = Math.max(1.5, width / 640);
  const drawX = clamp(boxX, strokeW, Math.max(strokeW, width - strokeW));
  const drawY = clamp(boxY, strokeW, Math.max(strokeW, height - strokeW));
  const drawRight = clamp(boxX + boxW, drawX + 2, width - strokeW);
  const drawBottom = clamp(boxY + boxH, drawY + 2, height - strokeW);

  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = strokeW;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(drawX, drawY, drawRight - drawX, drawBottom - drawY);
  ctx.setLineDash([]);

  const handleSize = clamp(Math.round(Math.min(width, height) * handleRatio), 8, 14);
  const half = handleSize / 2;
  const minCenter = half + 2;
  const maxCenterX = Math.max(minCenter, width - half - 2);
  const maxCenterY = Math.max(minCenter, height - half - 2);
  const clampedLeft = clamp(boxX, minCenter, maxCenterX);
  const clampedRight = clamp(boxX + boxW, minCenter, maxCenterX);
  const clampedTop = clamp(boxY, minCenter, maxCenterY);
  const clampedBottom = clamp(boxY + boxH, minCenter, maxCenterY);
  const midX = clamp(boxX + boxW / 2, minCenter, maxCenterX);
  const midY = clamp(boxY + boxH / 2, minCenter, maxCenterY);

  // Side edge handles (Top, Bottom, Left, Right) for easy side crop/mask/transform
  const edgeLen = clamp(Math.round(handleSize * 2.1), 16, 28);
  const edgeThick = clamp(Math.round(handleSize * 0.52), 5, 8);
  const sideHandles: Array<{ cx: number; cy: number; w: number; h: number }> = [
    { cx: midX, cy: clampedTop, w: edgeLen, h: edgeThick },
    { cx: midX, cy: clampedBottom, w: edgeLen, h: edgeThick },
    { cx: clampedLeft, cy: midY, w: edgeThick, h: edgeLen },
    { cx: clampedRight, cy: midY, w: edgeThick, h: edgeLen },
  ];
  for (const sh of sideHandles) {
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(sh.cx - sh.w / 2, sh.cy - sh.h / 2, sh.w, sh.h, 2);
    ctx.fill();
    ctx.strokeStyle = handleStrokeColor;
    ctx.lineWidth = strokeW;
    ctx.stroke();
  }

  // 4 corner square handles
  const corners = [
    [clampedLeft, clampedTop],
    [clampedRight, clampedTop],
    [clampedLeft, clampedBottom],
    [clampedRight, clampedBottom],
  ];
  for (const [cx, cy] of corners) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(cx - half, cy - half, handleSize, handleSize);
    ctx.strokeStyle = handleStrokeColor;
    ctx.lineWidth = strokeW;
    ctx.strokeRect(cx - half, cy - half, handleSize, handleSize);
  }
  ctx.restore();
}

export function measureVisualSelectionBox(
  width: number,
  height: number,
  time: number,
  clip: TimelineClip,
  assets: MediaAsset[],
  mediaMap: LoadedMediaMap
): TextSelectionBox | null {
  if (!isVisualPayloadClip(clip)) return null;
  if (time < clip.startTime || time >= clip.startTime + clip.duration) return null;

  const asset = getAssetByIdMap(assets).get(clip.assetId);
  if (!asset) return null;

  const localTime = clamp(time - clip.startTime, 0, clip.duration);
  const progress = clip.duration > 0 ? clamp(localTime / clip.duration, 0, 1) : 0;
  const evalT = evaluateClipTransform(clip, localTime);
  const trans = computeClipTransitionEffect(clip, localTime, width, height).effect;
  const animFx = computeClipAnimationEffect(clip, localTime, width, height);

  let srcW = asset.width || width;
  let srcH = asset.height || height;
  if (asset.type !== 'motion') {
    const el = mediaMap.get(asset.id);
    if (el instanceof HTMLVideoElement && el.videoWidth > 0 && el.videoHeight > 0) {
      srcW = el.videoWidth;
      srcH = el.videoHeight;
    } else if (el instanceof HTMLImageElement && el.naturalWidth > 0 && el.naturalHeight > 0) {
      srcW = el.naturalWidth;
      srcH = el.naturalHeight;
    } else if (typeof ImageBitmap !== 'undefined' && el instanceof ImageBitmap && el.width > 0) {
      srcW = el.width;
      srcH = el.height;
    } else {
      const cached = lastVideoFrameCache.get(`${clip.id}:${asset.id}`);
      if (cached && cached.width > 0 && cached.height > 0) {
        srcW = cached.width;
        srcH = cached.height;
      }
    }
  }

  const baseScale =
    asset.type === 'motion'
      ? 1
      : clip.mediaFitMode === 'contain'
        ? Math.min(width / Math.max(1, srcW), height / Math.max(1, srcH))
        : Math.max(width / Math.max(1, srcW), height / Math.max(1, srcH));
  const userScale = clamp(evalT.scale, 10, 1000) / 100;
  const sxMult = clamp((clip.scaleX ?? 100) / 100, 0.05, 5);
  const syMult = clamp((clip.scaleY ?? 100) / 100, 0.05, 5);
  const eased = applyKeyframeEasing(clip.panZoomEasing, progress);

  let kbScale = 1;
  let kbPanX = 0;
  let kbPanY = 0;
  if (clip.kenBurns === 'zoom-in') {
    kbScale = 1 + 0.12 * eased;
  } else if (clip.kenBurns === 'zoom-out') {
    kbScale = 1.12 - 0.12 * eased;
  } else if (clip.kenBurns === 'pan-left') {
    kbScale = 1.1;
    kbPanX = (0.04 - 0.08 * eased) * width;
  } else if (clip.kenBurns === 'pan-right') {
    kbScale = 1.1;
    kbPanX = (-0.04 + 0.08 * eased) * width;
  } else if (clip.kenBurns === 'pan-zoom' && (!clip.keyframes || clip.keyframes.length < 2)) {
    const startS = clamp(clip.panZoomStartScale ?? 100, 10, 600);
    const endS = clamp(clip.panZoomEndScale ?? 122, 10, 600);
    const startX = clip.panZoomStartX ?? 0;
    const startY = clip.panZoomStartY ?? 0;
    const endX = clip.panZoomEndX ?? 0;
    const endY = clip.panZoomEndY ?? 0;
    const baseSafeScale = Math.max(10, evalT.scale || 100);
    const interpS = startS + (endS - startS) * eased;
    kbScale = interpS / baseSafeScale;
    kbPanX = (((startX + (endX - startX) * eased) - evalT.x) / 100) * width;
    kbPanY = (((startY + (endY - startY) * eased) - evalT.y) / 100) * height;
  }

  const totalScaleX = (trans?.scaleMult ?? 1) * animFx.scaleX;
  const totalScaleY = (trans?.scaleMult ?? 1) * animFx.scaleY;
  const rawW = (asset.type === 'motion' ? width : srcW * baseScale) * userScale * sxMult * kbScale * totalScaleX;
  const rawH = (asset.type === 'motion' ? height : srcH * baseScale) * userScale * syMult * kbScale * totalScaleY;

  const centerX =
    width / 2 + (evalT.x / 100) * width + kbPanX + (trans?.offsetX ?? 0) + animFx.offsetX;
  const centerY =
    height / 2 + (evalT.y / 100) * height + kbPanY + (trans?.offsetY ?? 0) + animFx.offsetY;

  const fullBoxW = Math.max(24, rawW);
  const fullBoxH = Math.max(24, rawH);
  const fullBoxX = centerX - fullBoxW / 2;
  const fullBoxY = centerY - fullBoxH / 2;

  const cL = clamp(clip.cropLeft ?? 0, 0, 94) / 100;
  const cR = clamp(clip.cropRight ?? 0, 0, Math.max(0, 0.95 - cL) * 100) / 100;
  const cT = clamp(clip.cropTop ?? 0, 0, 94) / 100;
  const cB = clamp(clip.cropBottom ?? 0, 0, Math.max(0, 0.95 - cT) * 100) / 100;

  const boxX = fullBoxX + fullBoxW * cL;
  const boxY = fullBoxY + fullBoxH * cT;
  const boxW = Math.max(16, fullBoxW * (1 - cL - cR));
  const boxH = Math.max(16, fullBoxH * (1 - cT - cB));

  return {
    clipId: clip.id,
    boxX,
    boxY,
    boxW,
    boxH,
    centerX: boxX + boxW / 2,
    centerY: boxY + boxH / 2,
    fullBoxX,
    fullBoxY,
    fullBoxW,
    fullBoxH,
  };
}

interface ComputedStickerLayout {
  alpha: number;
  sizePx: number;
  posX: number;
  posY: number;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  totalRotRad: number;
  scaleRatioX: number;
  scaleRatioY: number;
  skewXRad: number;
  clipCenterFracX?: number;
  extraBlurPx: number;
}

function computeStickerLayout(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  clip: TimelineClip
): ComputedStickerLayout | null {
  const sc = clip.stickerConfig;
  if (!sc) return null;
  if (time < clip.startTime || time >= clip.startTime + clip.duration) return null;

  const localTime = clamp(time - clip.startTime, 0, clip.duration);
  const evalT = evaluateClipTransform(clip, localTime);
  let alpha = computeFadeAlpha(clip, localTime, evalT.opacity);
  const { effect: trans } = computeClipTransitionEffect(clip, localTime, width, height);
  const animFx = computeClipAnimationEffect(clip, localTime, width, height);

  alpha *= trans.alphaMult * animFx.alphaMult;
  if (alpha <= 0.001) return null;

  const scaleFactor = Math.min(width, height) / 1080;
  const userScale = clamp(evalT.scale, 10, 1000) / 100;
  const avgAnimScale = Math.max(0.05, (animFx.scaleX + animFx.scaleY) / 2);
  const sizePx = Math.max(24, sc.size * scaleFactor * userScale * trans.scaleMult * avgAnimScale);

  let boxW = sizePx * 1.4;
  let boxH = sizePx * 0.9;

  if (sc.kind === 'emoji-badge') {
    if (sc.showBadgeBg) {
      boxW = sizePx * 2.25;
      boxH = sizePx * 1.05;
    } else {
      boxW = sizePx * 1.12;
      boxH = sizePx * 1.12;
    }
  } else if (sc.kind === 'arrow-vector') {
    boxW = sizePx * 1.45;
    boxH = sizePx * 1.1;
  } else if (sc.kind === 'star-rating') {
    boxW = sizePx * 2.55;
    boxH = sizePx * 0.92;
  } else if (sc.kind === 'audio-wave') {
    const style = sc.waveStyle ?? 'classic-bars';
    const isCircular =
      style === 'circular-ring' || style === 'bass-ripples' || style === 'ai-orb';
    if (isCircular) {
      boxW = sizePx * 1.55;
      boxH = sizePx * 1.55;
    } else if (style === 'mp3-player' || style === 'mp3-player-borderless') {
      boxW = sizePx * 2.95;
      boxH = sizePx * 1.48;
    } else {
      boxW = sizePx * 2.85;
      boxH = sizePx * 1.05;
    }
  } else if (sc.kind === 'subscribe-btn') {
    const variant = sc.subscribeVariant ?? 'classic-red';
    if (variant === 'like-sub-bar') {
      boxW = sizePx * 3.7;
      boxH = sizePx * 0.88;
    } else if (variant === 'channel-card') {
      boxW = sizePx * 4.05;
      boxH = sizePx * 1.05;
    } else if (variant === 'join-duo') {
      boxW = sizePx * 3.35;
      boxH = sizePx * 0.84;
    } else if (variant === 'shorts-cta' || variant === 'teal-studio') {
      boxW = sizePx * 2.85;
      boxH = sizePx * 0.84;
    } else if (variant === 'cursor-click' || variant === 'dark-bell' || variant === 'white-click') {
      boxW = sizePx * 2.95;
      boxH = sizePx * 0.86;
    } else if (variant === 'urdu-bell') {
      boxW = sizePx * 2.8;
      boxH = sizePx * 0.88;
    } else {
      boxW = sizePx * 2.55;
      boxH = sizePx * 0.82;
    }
  } else if (sc.kind === 'social-lower-third') {
    boxW = sizePx * 4.25;
    boxH = sizePx * 1.15;
  } else {
    const labelStr = (sc.label || 'STICKER').trim();
    const emojiStr = sc.emoji ? `${sc.emoji} ` : '';
    const fontPx = Math.max(12, Math.round(sizePx * 0.34));
    ctx.font = `800 ${fontPx}px "Plus Jakarta Sans", sans-serif`;
    const measuredW = ctx.measureText(`${emojiStr}${labelStr}`).width;
    boxW = Math.max(sizePx * 1.15, measuredW + sizePx * 0.64);
    boxH = sizePx * 0.78;
    if (sc.kind === 'hud-indicator' && !sc.showBadgeBg) {
      boxW = sizePx * 1.35;
      boxH = sizePx * 1.35;
    }
  }

  const posX = width / 2 + (evalT.x / 100) * width + trans.offsetX + animFx.offsetX;
  const posY = height / 2 + (evalT.y / 100) * height + trans.offsetY + animFx.offsetY;

  return {
    alpha,
    sizePx,
    posX,
    posY,
    boxX: posX - boxW / 2,
    boxY: posY - boxH / 2,
    boxW,
    boxH,
    totalRotRad: (evalT.rotation * Math.PI) / 180 + (trans.rotateRad ?? 0) + animFx.rotateRad,
    scaleRatioX: animFx.scaleX / avgAnimScale,
    scaleRatioY: animFx.scaleY / avgAnimScale,
    skewXRad: animFx.skewXRad,
    clipCenterFracX: animFx.clipCenterFracX,
    extraBlurPx: (trans.extraBlurPx ?? 0) + animFx.extraBlurPx,
  };
}

function synthWaveLevel(index: number, count: number, t: number): number {
  const norm = count > 1 ? index / (count - 1) : 0.5;
  const envelope = 0.52 + 0.48 * Math.sin(norm * Math.PI);
  const beat = Math.pow(Math.max(0, Math.sin(t * Math.PI * 2.15)), 4);
  const w1 = Math.sin(t * 7.4 + index * 0.67) * 0.5 + 0.5;
  const w2 = Math.cos(t * 11.8 - index * 0.49) * 0.5 + 0.5;
  const w3 = Math.sin(t * 4.3 + index * 1.15) * 0.5 + 0.5;
  const combined = w1 * 0.42 + w2 * 0.33 + w3 * 0.25;
  return clamp((0.14 + combined * 0.72 + beat * 0.24) * envelope, 0.1, 1);
}

function drawAudioWaveSticker(
  ctx: CanvasRenderingContext2D,
  boxW: number,
  boxH: number,
  sizePx: number,
  time: number,
  clipStart: number,
  clipDuration: number,
  waveStyle: AudioWaveStyle,
  primaryColor: string,
  accentColor: string,
  textColor: string,
  label: string,
  emoji: string,
  showBadgeBg: boolean
) {
  const halfW = boxW / 2;
  const halfH = boxH / 2;
  const localT = Math.max(0, time - clipStart);
  const clipProgress = clipDuration > 0 ? clamp(localT / clipDuration, 0, 1) : 0.5;
  const isCircular =
    waveStyle === 'circular-ring' || waveStyle === 'bass-ripples' || waveStyle === 'ai-orb';

  const isBorderlessPlayer = waveStyle === 'mp3-player-borderless';
  const isPureWave = waveStyle === 'pure-wave';
  const isWhiteMicWave = waveStyle === 'white-mic-wave';

  if (showBadgeBg && !isBorderlessPlayer && !isPureWave && !isWhiteMicWave) {
    const radius = isCircular ? halfH : Math.max(10, sizePx * 0.16);
    ctx.fillStyle = 'rgba(8, 12, 22, 0.86)';
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.fill();

    const borderGrad = ctx.createLinearGradient(-halfW, -halfH, halfW, halfH);
    borderGrad.addColorStop(0, primaryColor);
    borderGrad.addColorStop(1, accentColor);
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = Math.max(1.8, sizePx * 0.024);
    ctx.stroke();
  }

  const grad = ctx.createLinearGradient(-halfW, -halfH, halfW, halfH);
  grad.addColorStop(0, primaryColor);
  grad.addColorStop(1, accentColor);

  const hasLabel = !isPureWave && !isWhiteMicWave && label.trim().length > 0;
  const waveTopOffset = hasLabel && !isCircular ? -boxH * 0.08 : 0;
  const innerW = boxW * (isPureWave || isWhiteMicWave ? 0.92 : 0.82);
  const innerH = boxH * (isPureWave || isWhiteMicWave ? 0.86 : hasLabel && !isCircular ? 0.56 : 0.72);

  if (waveStyle === 'classic-bars') {
    const count = 18;
    const step = innerW / count;
    const barW = Math.max(2, step * 0.58);
    const baseline = waveTopOffset + innerH * 0.45;
    ctx.fillStyle = grad;
    for (let i = 0; i < count; i++) {
      const amp = synthWaveLevel(i, count, time);
      const bh = Math.max(barW, amp * innerH * 0.88);
      const bx = -innerW / 2 + i * step + (step - barW) / 2;
      ctx.beginPath();
      ctx.roundRect(bx, baseline - bh, barW, bh, barW / 2);
      ctx.fill();
    }
  } else if (waveStyle === 'mirror-eq') {
    const count = 21;
    const step = innerW / count;
    const barW = Math.max(2, step * 0.56);
    ctx.fillStyle = grad;
    for (let i = 0; i < count; i++) {
      const amp = synthWaveLevel(i, count, time);
      const bh = Math.max(barW, amp * innerH * 0.92);
      const bx = -innerW / 2 + i * step + (step - barW) / 2;
      ctx.beginPath();
      ctx.roundRect(bx, waveTopOffset - bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
  } else if (waveStyle === 'smooth-sine') {
    const layers = [
      { freq: 3.1, speed: 6.2, amp: 0.42, alpha: 0.95, color: primaryColor, lw: 0.042 },
      { freq: 4.7, speed: -4.8, amp: 0.34, alpha: 0.75, color: accentColor, lw: 0.032 },
      { freq: 2.2, speed: 3.9, amp: 0.28, alpha: 0.55, color: '#FFFFFF', lw: 0.022 },
    ];
    const pts = 44;
    for (const layer of layers) {
      ctx.save();
      ctx.strokeStyle = layer.color;
      ctx.globalAlpha *= layer.alpha;
      ctx.lineWidth = Math.max(2, sizePx * layer.lw);
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i <= pts; i++) {
        const u = i / pts;
        const env = Math.sin(u * Math.PI);
        const px = -innerW / 2 + u * innerW;
        const py =
          waveTopOffset +
          Math.sin(u * Math.PI * layer.freq + time * layer.speed) * innerH * layer.amp * env;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    }
  } else if (waveStyle === 'circular-ring') {
    const beat = Math.pow(Math.max(0, Math.sin(time * Math.PI * 2.15)), 4);
    const baseR = Math.min(boxW, boxH) * (0.26 + beat * 0.025);
    const maxBar = Math.min(boxW, boxH) * 0.19;
    const count = 40;

    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(2, sizePx * 0.028);
    ctx.beginPath();
    ctx.arc(0, 0, baseR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2, (2 * Math.PI * baseR) / count * 0.48);
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 - Math.PI / 2;
      const amp = synthWaveLevel(i % 20, 20, time + (i >= 20 ? 0.4 : 0));
      const len = maxBar * amp;
      const r1 = baseR + sizePx * 0.025;
      const r2 = r1 + len;
      ctx.strokeStyle = i % 2 === 0 ? primaryColor : accentColor;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
      ctx.lineTo(Math.cos(ang) * r2, Math.sin(ang) * r2);
      ctx.stroke();
    }

    if (emoji || hasLabel) {
      ctx.fillStyle = textColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (emoji) {
        ctx.font = `${Math.max(14, Math.round(sizePx * 0.28))}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
        ctx.fillText(emoji, 0, hasLabel ? -sizePx * 0.07 : 0);
      }
      if (hasLabel) {
        ctx.font = `800 ${Math.max(9, Math.round(sizePx * 0.12))}px "Plus Jakarta Sans", sans-serif`;
        ctx.fillText(label, 0, emoji ? sizePx * 0.13 : 0);
      }
    }
    return;
  } else if (waveStyle === 'voice-note') {
    const playR = Math.max(8, innerH * 0.34);
    const playCx = -innerW / 2 + playR;
    ctx.fillStyle = primaryColor;
    ctx.beginPath();
    ctx.arc(playCx, 0, playR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#070B12';
    ctx.beginPath();
    ctx.moveTo(playCx - playR * 0.25, -playR * 0.38);
    ctx.lineTo(playCx + playR * 0.44, 0);
    ctx.lineTo(playCx - playR * 0.25, playR * 0.38);
    ctx.closePath();
    ctx.fill();

    const waveStart = playCx + playR + sizePx * 0.08;
    const waveEnd = halfW * 0.84 - (hasLabel ? sizePx * 0.48 : 0);
    const span = Math.max(24, waveEnd - waveStart);
    const count = 20;
    const step = span / count;
    const barW = Math.max(2, step * 0.56);

    for (let i = 0; i < count; i++) {
      const frac = i / (count - 1);
      const amp = synthWaveLevel(i, count, time);
      const bh = Math.max(barW * 1.2, amp * innerH * 0.72);
      const bx = waveStart + i * step;
      ctx.fillStyle = frac <= clipProgress ? primaryColor : 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.roundRect(bx, -bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }

    if (hasLabel) {
      ctx.fillStyle = textColor;
      ctx.font = `700 ${Math.max(9, Math.round(sizePx * 0.16))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, halfW * 0.86, 0);
    }
    return;
  } else if (waveStyle === 'spotify-bar') {
    const iconR = Math.max(9, innerH * 0.34);
    const iconCx = -innerW / 2 + iconR;
    ctx.fillStyle = primaryColor;
    ctx.beginPath();
    ctx.arc(iconCx, waveTopOffset, iconR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#070B12';
    ctx.lineWidth = Math.max(1.8, iconR * 0.18);
    ctx.lineCap = 'round';
    for (let arcIdx = 0; arcIdx < 3; arcIdx++) {
      const rr = iconR * (0.42 + arcIdx * 0.2);
      ctx.beginPath();
      ctx.arc(iconCx, waveTopOffset + iconR * 0.12, rr, -Math.PI * 0.78, -Math.PI * 0.22);
      ctx.stroke();
    }

    const waveStart = iconCx + iconR + sizePx * 0.1;
    const waveSpan = Math.max(30, innerW - iconR * 2 - sizePx * 0.12);
    const count = 22;
    const step = waveSpan / count;
    const barW = Math.max(2, step * 0.56);
    ctx.fillStyle = textColor;
    for (let i = 0; i < count; i++) {
      const amp = synthWaveLevel(i, count, time);
      const bh = Math.max(barW, amp * innerH * 0.8);
      ctx.beginPath();
      ctx.roundRect(waveStart + i * step, waveTopOffset - bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
  } else if (waveStyle === 'podcast-mic') {
    const micW = Math.max(10, sizePx * 0.16);
    const micH = Math.max(16, innerH * 0.62);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(-micW / 2, waveTopOffset - micH * 0.55, micW, micH * 0.72, micW / 2);
    ctx.fill();
    ctx.strokeStyle = textColor;
    ctx.lineWidth = Math.max(1.6, sizePx * 0.022);
    ctx.beginPath();
    ctx.arc(0, waveTopOffset - micH * 0.05, micW * 0.82, 0.15, Math.PI - 0.15);
    ctx.moveTo(0, waveTopOffset + micH * 0.28);
    ctx.lineTo(0, waveTopOffset + micH * 0.48);
    ctx.moveTo(-micW * 0.5, waveTopOffset + micH * 0.48);
    ctx.lineTo(micW * 0.5, waveTopOffset + micH * 0.48);
    ctx.stroke();

    const sideCount = 7;
    const sideSpan = innerW * 0.36;
    const step = sideSpan / sideCount;
    const barW = Math.max(2, step * 0.52);
    ctx.fillStyle = grad;
    for (let i = 0; i < sideCount; i++) {
      const amp = synthWaveLevel(i, sideCount, time);
      const bh = Math.max(barW, amp * innerH * 0.78);
      const offset = sizePx * 0.22 + i * step;
      ctx.beginPath();
      ctx.roundRect(-offset - barW, waveTopOffset - bh / 2, barW, bh, barW / 2);
      ctx.roundRect(offset, waveTopOffset - bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
  } else if (waveStyle === 'cyber-led') {
    const cols = 14;
    const rows = 7;
    const colW = innerW / cols;
    const cellW = Math.max(3, colW * 0.68);
    const cellH = Math.max(2, (innerH / rows) * 0.66);
    const rowStep = innerH / rows;
    const bottomY = waveTopOffset + innerH * 0.46;

    for (let c = 0; c < cols; c++) {
      const amp = synthWaveLevel(c, cols, time);
      const activeRows = Math.max(1, Math.round(amp * rows));
      const bx = -innerW / 2 + c * colW + (colW - cellW) / 2;
      for (let r = 0; r < rows; r++) {
        const isLit = r < activeRows;
        const by = bottomY - (r + 1) * rowStep;
        if (!isLit) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
        } else if (r >= rows - 2) {
          ctx.fillStyle = accentColor;
        } else if (r >= rows - 4) {
          ctx.fillStyle = '#FACC15';
        } else {
          ctx.fillStyle = primaryColor;
        }
        ctx.fillRect(bx, by, cellW, cellH);
      }
    }
  } else if (waveStyle === 'oscilloscope') {
    const pts = 52;
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(2, sizePx * 0.036);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i <= pts; i++) {
      const u = i / pts;
      const env = Math.pow(Math.sin(u * Math.PI), 0.7);
      const spike =
        Math.sin(u * 26 + time * 15) * 0.55 +
        Math.cos(u * 43 - time * 21) * 0.3 +
        Math.sin(u * 11 + time * 7) * 0.35;
      const px = -innerW / 2 + u * innerW;
      const py = waveTopOffset + spike * innerH * 0.42 * env;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  } else if (waveStyle === 'bass-ripples') {
    const baseR = Math.min(boxW, boxH) * 0.14;
    const maxR = Math.min(boxW, boxH) * 0.46;
    const beat = Math.pow(Math.max(0, Math.sin(time * Math.PI * 2.15)), 4);
    for (let ring = 0; ring < 4; ring++) {
      const phase = (time * 1.15 + ring * 0.25) % 1;
      const r = baseR + phase * (maxR - baseR);
      ctx.save();
      ctx.globalAlpha *= (1 - phase) * 0.85;
      ctx.strokeStyle = ring % 2 === 0 ? primaryColor : accentColor;
      ctx.lineWidth = Math.max(2, sizePx * (0.04 - phase * 0.022));
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, baseR * (1 + beat * 0.25), 0, Math.PI * 2);
    ctx.fill();
    if (emoji) {
      ctx.fillStyle = textColor;
      ctx.font = `${Math.max(14, Math.round(sizePx * 0.26))}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(emoji, 0, 1);
    }
    return;
  } else if (waveStyle === 'vu-meter') {
    const dialCount = 2;
    const dialSpan = innerW * 0.45;
    for (let d = 0; d < dialCount; d++) {
      const cx = (d === 0 ? -1 : 1) * (dialSpan * 0.56);
      const cy = waveTopOffset + innerH * 0.36;
      const r = Math.min(dialSpan * 0.56, innerH * 0.72);
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = Math.max(1.5, sizePx * 0.02);
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI * 0.82, -Math.PI * 0.18);
      ctx.stroke();

      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(2, sizePx * 0.025);
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI * 0.35, -Math.PI * 0.18);
      ctx.stroke();

      const level = synthWaveLevel(d * 3 + 2, 8, time);
      const needleAng = -Math.PI * 0.8 + level * (Math.PI * 0.6);
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = Math.max(2, sizePx * 0.022);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(needleAng) * r * 0.92, cy + Math.sin(needleAng) * r * 0.92);
      ctx.stroke();

      ctx.fillStyle = textColor;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(2.5, sizePx * 0.028), 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (waveStyle === 'tiktok-rgb') {
    const count = 20;
    const step = innerW / count;
    const barW = Math.max(2, step * 0.54);
    const shift = Math.max(2, sizePx * 0.026);
    for (let i = 0; i < count; i++) {
      const amp = synthWaveLevel(i, count, time);
      const bh = Math.max(barW, amp * innerH * 0.88);
      const bx = -innerW / 2 + i * step + (step - barW) / 2;
      ctx.fillStyle = primaryColor;
      ctx.beginPath();
      ctx.roundRect(bx - shift, waveTopOffset - bh / 2, barW, bh, barW / 2);
      ctx.fill();

      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.roundRect(bx + shift, waveTopOffset - bh / 2, barW, bh, barW / 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(bx, waveTopOffset - bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
  } else if (waveStyle === 'liquid-ribbon') {
    const pts = 32;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-innerW / 2, waveTopOffset + innerH * 0.35);
    for (let i = 0; i <= pts; i++) {
      const u = i / pts;
      const env = Math.sin(u * Math.PI);
      const amp =
        (Math.sin(u * Math.PI * 3.5 + time * 5.2) * 0.5 + 0.5) * 0.65 +
        (Math.cos(u * Math.PI * 6 - time * 7.5) * 0.5 + 0.5) * 0.35;
      const px = -innerW / 2 + u * innerW;
      const py = waveTopOffset + innerH * 0.35 - amp * innerH * 0.78 * env;
      ctx.lineTo(px, py);
    }
    ctx.lineTo(innerW / 2, waveTopOffset + innerH * 0.35);
    ctx.closePath();
    ctx.fill();
  } else if (waveStyle === 'dot-matrix') {
    const cols = 16;
    const maxDots = 6;
    const colW = innerW / cols;
    const dotR = Math.max(2, Math.min(colW, innerH / maxDots) * 0.28);
    const spacingY = innerH / maxDots;
    for (let c = 0; c < cols; c++) {
      const amp = synthWaveLevel(c, cols, time);
      const lit = Math.max(1, Math.round(amp * maxDots));
      const cx = -innerW / 2 + (c + 0.5) * colW;
      for (let d = 0; d < lit; d++) {
        const frac = d / Math.max(1, maxDots - 1);
        ctx.fillStyle = frac > 0.6 ? accentColor : primaryColor;
        const offset = (d - (lit - 1) / 2) * spacingY;
        ctx.beginPath();
        ctx.arc(cx, waveTopOffset + offset, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (waveStyle === 'dj-strip') {
    const count = 42;
    const step = innerW / count;
    const barW = Math.max(1.5, step * 0.62);
    for (let i = 0; i < count; i++) {
      const frac = i / (count - 1);
      const amp = synthWaveLevel(i, count, time * 1.25);
      const bh = Math.max(barW, amp * innerH * 0.9);
      const bx = -innerW / 2 + i * step;
      ctx.fillStyle = frac <= clipProgress ? accentColor : primaryColor;
      ctx.beginPath();
      ctx.roundRect(bx, waveTopOffset - bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
    const needleX = -innerW / 2 + clipProgress * innerW;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(2, sizePx * 0.02);
    ctx.beginPath();
    ctx.moveTo(needleX, waveTopOffset - innerH * 0.5);
    ctx.lineTo(needleX, waveTopOffset + innerH * 0.5);
    ctx.stroke();
  } else if (waveStyle === 'ai-orb') {
    const r = Math.min(boxW, boxH) * 0.42;
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(2, sizePx * 0.025);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
    ctx.clip();
    const ribColors = [primaryColor, accentColor, '#A855F7'];
    for (let k = 0; k < 3; k++) {
      ctx.strokeStyle = ribColors[k];
      ctx.lineWidth = Math.max(2, sizePx * 0.032);
      ctx.beginPath();
      for (let i = 0; i <= 36; i++) {
        const u = i / 36;
        const env = Math.sin(u * Math.PI);
        const px = -r + u * r * 2;
        const py = Math.sin(u * Math.PI * (2.5 + k * 0.7) + time * (5 + k * 1.8)) * r * 0.42 * env;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();

    if (hasLabel) {
      ctx.fillStyle = textColor;
      ctx.font = `800 ${Math.max(9, Math.round(sizePx * 0.13))}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 0, r + sizePx * 0.14);
    }
    return;
  } else if (waveStyle === 'mp3-player' || waveStyle === 'mp3-player-borderless') {
    const padX = boxW * 0.065;
    const padY = boxH * 0.11;
    const contentLeft = -halfW + padX;
    const contentRight = halfW - padX;
    const contentW = contentRight - contentLeft;

    // 1. Top Bar: Spinning vinyl / album disc + Track Name + live timer
    const discR = Math.max(10, boxH * 0.155);
    const discCx = contentLeft + discR;
    const discCy = -halfH + padY + discR;

    ctx.save();
    ctx.translate(discCx, discCy);
    ctx.rotate(localT * 1.8);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, discR, 0, Math.PI * 2);
    ctx.fill();
    if (!isBorderlessPlayer) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.lineWidth = Math.max(1.2, sizePx * 0.014);
      ctx.beginPath();
      ctx.arc(0, 0, discR * 0.7, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#070B14';
    ctx.beginPath();
    ctx.arc(0, 0, discR * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (emoji) {
      ctx.font = `${Math.max(10, Math.round(discR * 0.92))}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(emoji, discCx, discCy + 0.5);
    }

    const titleLeft = discCx + discR + boxW * 0.038;
    const formatTimer = (sec: number) => {
      const s = Math.max(0, Math.floor(sec));
      const m = Math.floor(s / 60);
      const rem = s % 60;
      return `${m}:${rem < 10 ? '0' : ''}${rem}`;
    };
    const timerText = `${formatTimer(localT)} / ${formatTimer(Math.max(1, clipDuration))}`;

    // Track title & subtitle (omit default name text on borderless mp3-2 player)
    const rawTrimmed = label.trim();
    const isDefaultMp32Name = rawTrimmed.toLowerCase() === 'mp3-2';
    if (!isBorderlessPlayer) {
      const titleStr = (rawTrimmed || 'MP3').trim();
      ctx.fillStyle = textColor;
      ctx.font = `800 ${Math.max(10, Math.round(sizePx * 0.155))}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(titleStr, titleLeft, discCy - discR * 0.34, contentRight - titleLeft - boxW * 0.24);

      ctx.fillStyle = primaryColor;
      ctx.font = `700 ${Math.max(8, Math.round(sizePx * 0.098))}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(
        'MP3 AUDIO PLAYER',
        titleLeft,
        discCy + discR * 0.42
      );
    } else if (rawTrimmed && !isDefaultMp32Name) {
      ctx.fillStyle = textColor;
      ctx.font = `800 ${Math.max(10, Math.round(sizePx * 0.145))}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(rawTrimmed, titleLeft, discCy, contentRight - titleLeft - boxW * 0.24);
    }

    ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
    ctx.font = `600 ${Math.max(8, Math.round(sizePx * 0.105))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(timerText, contentRight, isBorderlessPlayer && (!rawTrimmed || isDefaultMp32Name) ? discCy : discCy - discR * 0.32);

    // 2. Middle Section: Live animated mirror equalizer waveform
    const waveCenterY = -boxH * 0.01;
    const waveH = boxH * 0.28;
    const waveCount = 26;
    const waveStep = contentW / waveCount;
    const barW = Math.max(1.8, waveStep * 0.56);

    for (let i = 0; i < waveCount; i++) {
      const frac = i / (waveCount - 1);
      const amp = synthWaveLevel(i, waveCount, time);
      const bh = Math.max(barW * 1.15, amp * waveH);
      const bx = contentLeft + i * waveStep + (waveStep - barW) / 2;
      ctx.fillStyle = frac <= clipProgress ? grad : 'rgba(255, 255, 255, 0.22)';
      ctx.beginPath();
      ctx.roundRect(bx, waveCenterY - bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }

    // 3. Progress scrubber bar
    const progY = boxH * 0.2;
    const progH = Math.max(2.5, sizePx * 0.026);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.roundRect(contentLeft, progY - progH / 2, contentW, progH, progH / 2);
    ctx.fill();

    const fillW = Math.max(progH, contentW * clipProgress);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(contentLeft, progY - progH / 2, fillW, progH, progH / 2);
    ctx.fill();

    const knobX = contentLeft + contentW * clipProgress;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(knobX, progY, progH * 1.1, 0, Math.PI * 2);
    ctx.fill();

    // 4. Bottom Row: Transport controls (Prev / Play-Pause / Next)
    const ctrlY = halfH - padY - boxH * 0.085;
    const playBtnR = Math.max(8, boxH * 0.115);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, ctrlY, playBtnR, 0, Math.PI * 2);
    ctx.fill();

    // Active Pause bars inside circular play button
    ctx.fillStyle = '#070B14';
    const pauseBarW = Math.max(1.8, playBtnR * 0.22);
    const pauseBarH = playBtnR * 0.78;
    const pauseGap = playBtnR * 0.18;
    ctx.beginPath();
    ctx.roundRect(-pauseGap - pauseBarW, ctrlY - pauseBarH / 2, pauseBarW, pauseBarH, 1.5);
    ctx.roundRect(pauseGap, ctrlY - pauseBarH / 2, pauseBarW, pauseBarH, 1.5);
    ctx.fill();

    // Prev & Next skip icons
    const skipOffset = playBtnR * 2.3;
    const skipSize = playBtnR * 0.48;
    ctx.fillStyle = textColor;

    // Previous (|<)
    ctx.beginPath();
    ctx.moveTo(-skipOffset - skipSize * 0.65, ctrlY);
    ctx.lineTo(-skipOffset + skipSize * 0.45, ctrlY - skipSize * 0.68);
    ctx.lineTo(-skipOffset + skipSize * 0.45, ctrlY + skipSize * 0.68);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-skipOffset - skipSize * 0.88, ctrlY - skipSize * 0.68, Math.max(1.5, skipSize * 0.24), skipSize * 1.36);

    // Next (>|)
    ctx.beginPath();
    ctx.moveTo(skipOffset + skipSize * 0.65, ctrlY);
    ctx.lineTo(skipOffset - skipSize * 0.45, ctrlY - skipSize * 0.68);
    ctx.lineTo(skipOffset - skipSize * 0.45, ctrlY + skipSize * 0.68);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(skipOffset + skipSize * 0.64, ctrlY - skipSize * 0.68, Math.max(1.5, skipSize * 0.24), skipSize * 1.36);

    return;
  } else if (waveStyle === 'spectrum-arc') {
    const bars = 28;
    const baseR = Math.min(boxW, boxH) * 0.3;
    const cy = boxH * 0.16;
    for (let i = 0; i < bars; i++) {
      const frac = i / (bars - 1);
      const ang = Math.PI + frac * Math.PI;
      const amp = synthWaveLevel(i, bars, time);
      const len = baseR * (0.28 + amp * 1.05);
      ctx.strokeStyle = `hsl(${Math.round(180 + frac * 165)}, 95%, 62%)`;
      ctx.lineWidth = Math.max(2, sizePx * 0.022);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * baseR, cy + Math.sin(ang) * baseR);
      ctx.lineTo(Math.cos(ang) * (baseR + len), cy + Math.sin(ang) * (baseR + len));
      ctx.stroke();
    }
  } else if (waveStyle === 'vinyl-spin') {
    const r = Math.min(boxW, boxH) * 0.3;
    const bars = 32;
    for (let i = 0; i < bars; i++) {
      const ang = (i / bars) * Math.PI * 2 + time * 0.8;
      const amp = synthWaveLevel(i, bars, time);
      const len = r * (0.18 + amp * 0.62);
      ctx.strokeStyle = i % 2 === 0 ? primaryColor : accentColor;
      ctx.lineWidth = Math.max(2, sizePx * 0.018);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * (r * 1.06), Math.sin(ang) * (r * 1.06));
      ctx.lineTo(Math.cos(ang) * (r * 1.06 + len), Math.sin(ang) * (r * 1.06 + len));
      ctx.stroke();
    }
    ctx.save();
    ctx.rotate(time * 2.2);
    ctx.fillStyle = '#090D16';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.36, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#090D16';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (waveStyle === 'cassette-tape') {
    const cw = boxW * 0.88;
    const ch = boxH * 0.68;
    ctx.fillStyle = 'rgba(15,23,42,0.92)';
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-cw / 2, -ch / 2, cw, ch, 8);
    ctx.fill();
    ctx.stroke();
    const reelR = ch * 0.22;
    [-cw * 0.22, cw * 0.22].forEach((rx) => {
      ctx.save();
      ctx.translate(rx, -ch * 0.05);
      ctx.rotate(time * 3.1);
      ctx.fillStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.arc(0, 0, reelR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0F172A';
      for (let s = 0; s < 3; s++) {
        const a = (s / 3) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * reelR * 0.55, Math.sin(a) * reelR * 0.55, reelR * 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    });
    const wb = 16;
    for (let i = 0; i < wb; i++) {
      const amp = synthWaveLevel(i, wb, time);
      const bx = -cw * 0.36 + i * ((cw * 0.72) / wb);
      const bh = Math.max(2, amp * ch * 0.2);
      ctx.fillStyle = i % 2 === 0 ? primaryColor : accentColor;
      ctx.fillRect(bx, ch * 0.28 - bh / 2, Math.max(2, (cw * 0.45) / wb), bh);
    }
  } else if (waveStyle === 'equalizer-3d') {
    const cols = 10;
    const rows = 8;
    const gw = boxW * 0.88;
    const gh = boxH * 0.56;
    const cw = gw / cols;
    const rh = gh / rows;
    for (let c = 0; c < cols; c++) {
      const level = Math.ceil(synthWaveLevel(c, cols, time) * rows);
      for (let r = 0; r < rows; r++) {
        const on = r < level;
        const frac = r / Math.max(1, rows - 1);
        ctx.fillStyle = on
          ? frac > 0.72
            ? '#F43F5E'
            : frac > 0.42
            ? accentColor
            : primaryColor
          : 'rgba(255,255,255,0.08)';
        ctx.beginPath();
        ctx.roundRect(-gw / 2 + c * cw + 2, gh / 2 - (r + 1) * rh + 1.5, Math.max(3, cw - 4), Math.max(2, rh - 3), 2);
        ctx.fill();
      }
    }
  } else if (waveStyle === 'heart-ecg') {
    const w = boxW * 0.9;
    const h = boxH * 0.48;
    ctx.strokeStyle = primaryColor;
    ctx.shadowColor = primaryColor;
    ctx.shadowBlur = 10;
    ctx.lineWidth = Math.max(2, sizePx * 0.02);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const x = -w / 2 + frac * w;
      const phase = (frac * 2.2 - time * 1.15) % 1;
      const p = phase < 0 ? phase + 1 : phase;
      let y = 0;
      if (p > 0.35 && p < 0.42) y = -h * 0.18;
      else if (p >= 0.42 && p < 0.47) y = h * 0.28;
      else if (p >= 0.47 && p < 0.53) y = -h * 0.88;
      else if (p >= 0.53 && p < 0.59) y = h * 0.44;
      else if (p >= 0.63 && p < 0.72) y = -h * 0.24 * Math.sin(((p - 0.63) / 0.09) * Math.PI);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  } else if (waveStyle === 'neon-pill-eq') {
    const pw = boxW * 0.92;
    const ph = boxH * 0.5;
    ctx.fillStyle = 'rgba(7,12,24,0.82)';
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-pw / 2, -ph / 2, pw, ph, ph / 2);
    ctx.fill();
    ctx.stroke();
    const bars = 20;
    const innerW = pw * 0.78;
    const step = innerW / bars;
    for (let i = 0; i < bars; i++) {
      const amp = synthWaveLevel(i, bars, time);
      const bh = Math.max(4, amp * ph * 0.68);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(-innerW / 2 + i * step + step * 0.15, -bh / 2, Math.max(2, step * 0.7), bh, 999);
      ctx.fill();
    }
  } else if (waveStyle === 'stereo-wings') {
    const halfBars = 14;
    const maxW = boxW * 0.44;
    const step = maxW / halfBars;
    for (let i = 0; i < halfBars; i++) {
      const amp = synthWaveLevel(i, halfBars, time) * (1 - i / (halfBars * 1.45));
      const bh = Math.max(4, amp * boxH * 0.68);
      const bw = Math.max(2, step * 0.64);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(i * step + 3, -bh / 2, bw, bh, bw / 2);
      ctx.roundRect(-(i + 1) * step - 3, -bh / 2, bw, bh, bw / 2);
      ctx.fill();
    }
  } else if (waveStyle === 'beat-rings') {
    const maxR = Math.min(boxW, boxH) * 0.42;
    for (let i = 0; i < 3; i++) {
      const pulse = 0.55 + 0.45 * Math.abs(Math.sin(time * 2.8 + i * 0.9));
      const rr = maxR * (0.35 + i * 0.28) * (0.88 + 0.18 * pulse);
      ctx.strokeStyle = i % 2 === 0 ? primaryColor : accentColor;
      ctx.globalAlpha = clamp(0.88 - i * 0.22, 0.2, 0.95);
      ctx.lineWidth = Math.max(2, sizePx * (0.028 - i * 0.005));
      ctx.beginPath();
      ctx.arc(0, 0, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (waveStyle === 'pure-wave') {
    const count = 25;
    const step = innerW / count;
    const barW = Math.max(2, step * 0.56);
    ctx.fillStyle = grad;
    for (let i = 0; i < count; i++) {
      const centerDist = Math.abs(i - (count - 1) / 2) / ((count - 1) / 2);
      const envelope = 0.35 + 0.65 * Math.cos(centerDist * Math.PI * 0.48);
      const amp = synthWaveLevel(i, count, time) * envelope;
      const bh = Math.max(barW * 1.1, amp * innerH * 0.96);
      const bx = -innerW / 2 + i * step + (step - barW) / 2;
      ctx.beginPath();
      ctx.roundRect(bx, -bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
  } else if (waveStyle === 'white-mic-wave') {
    const micColor = primaryColor || '#FFFFFF';
    const waveColor = accentColor || micColor;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
    ctx.shadowBlur = Math.max(4, sizePx * 0.04);

    // Crisp left-side microphone icon
    const micCenterX = -innerW * 0.38;
    const micScale = Math.min(innerH * 0.88, sizePx * 0.72);
    const capW = micScale * 0.42;
    const capH = micScale * 0.62;
    const capTop = -micScale * 0.44;
    const strokeW = Math.max(2, micScale * 0.095);

    ctx.fillStyle = micColor;
    ctx.beginPath();
    ctx.roundRect(micCenterX - capW / 2, capTop, capW, capH, capW / 2);
    ctx.fill();

    // U-shaped cradle, vertical stem, and rounded base
    ctx.strokeStyle = micColor;
    ctx.lineWidth = strokeW;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const cradleR = capW * 0.8;
    const cradleCy = capTop + capH * 0.62;
    ctx.beginPath();
    ctx.arc(micCenterX, cradleCy, cradleR, 0.08, Math.PI - 0.08);
    ctx.stroke();

    const stemTop = cradleCy + cradleR;
    const stemBot = micScale * 0.46;
    ctx.beginPath();
    ctx.moveTo(micCenterX, stemTop);
    ctx.lineTo(micCenterX, stemBot);
    ctx.moveTo(micCenterX - capW * 0.62, stemBot);
    ctx.lineTo(micCenterX + capW * 0.62, stemBot);
    ctx.stroke();

    // Animated pure-white audio wave bars to the right of the mic
    const waveStartX = -innerW * 0.21;
    const waveSpanW = innerW * 0.71;
    const count = 18;
    const step = waveSpanW / count;
    const barW = Math.max(2.2, step * 0.56);
    ctx.fillStyle = waveColor;
    for (let i = 0; i < count; i++) {
      const pos = i / Math.max(1, count - 1);
      const envelope = 0.28 + 0.72 * Math.sin(pos * Math.PI);
      const amp = synthWaveLevel(i, count, time) * envelope;
      const bh = Math.max(barW * 1.15, amp * innerH * 0.9);
      const bx = waveStartX + i * step + (step - barW) / 2;
      ctx.beginPath();
      ctx.roundRect(bx, -bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if (hasLabel) {
    const labelPx = Math.max(9, Math.round(sizePx * 0.165));
    ctx.font = `800 ${labelPx}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fullText = `${emoji ? `${emoji} ` : ''}${label}`;
    ctx.fillText(fullText, 0, halfH * 0.62);
  }
}

export function measureStickerSelectionBox(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  clip: TimelineClip
): TextSelectionBox | null {
  ctx.save();
  const layout = computeStickerLayout(ctx, width, height, time, clip);
  ctx.restore();
  if (!layout) return null;
  return {
    clipId: clip.id,
    boxX: layout.boxX,
    boxY: layout.boxY,
    boxW: layout.boxW,
    boxH: layout.boxH,
    centerX: layout.posX,
    centerY: layout.posY,
  };
}

function drawSubPlayIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.65, cy - r * 0.78);
  ctx.lineTo(cx + r * 0.85, cy);
  ctx.lineTo(cx - r * 0.65, cy + r * 0.78);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSubCheckIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, r * 0.34);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.68, cy + r * 0.05);
  ctx.lineTo(cx - r * 0.12, cy + r * 0.58);
  ctx.lineTo(cx + r * 0.75, cy - r * 0.52);
  ctx.stroke();
  ctx.restore();
}

function drawSubBellIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  ringAngle = 0
) {
  ctx.save();
  ctx.translate(cx, cy - r * 0.25);
  ctx.rotate(ringAngle);
  ctx.translate(0, r * 0.25);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.88);
  ctx.bezierCurveTo(r * 0.52, -r * 0.88, r * 0.62, -r * 0.25, r * 0.66, r * 0.26);
  ctx.lineTo(r * 0.86, r * 0.5);
  ctx.lineTo(-r * 0.86, r * 0.5);
  ctx.lineTo(-r * 0.66, r * 0.26);
  ctx.bezierCurveTo(-r * 0.62, -r * 0.25, -r * 0.52, -r * 0.88, 0, -r * 0.88);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, r * 0.66, r * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSubThumbIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(cx - r * 0.82, cy - r * 0.12, r * 0.36, r * 0.82, r * 0.08);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.34, cy - r * 0.05);
  ctx.lineTo(cx - r * 0.06, cy - r * 0.78);
  ctx.quadraticCurveTo(cx + r * 0.16, cy - r * 0.82, cx + r * 0.14, cy - r * 0.44);
  ctx.lineTo(cx + r * 0.08, cy - r * 0.14);
  ctx.lineTo(cx + r * 0.64, cy - r * 0.14);
  ctx.quadraticCurveTo(cx + r * 0.85, cy - r * 0.14, cx + r * 0.76, cy + r * 0.18);
  ctx.lineTo(cx + r * 0.62, cy + r * 0.58);
  ctx.quadraticCurveTo(cx + r * 0.56, cy + r * 0.7, cx + r * 0.38, cy + r * 0.7);
  ctx.lineTo(cx - r * 0.34, cy + r * 0.7);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSubCursorIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = Math.max(4, s * 0.25);
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = Math.max(1.5, s * 0.09);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, s * 1.18);
  ctx.lineTo(s * 0.31, s * 0.88);
  ctx.lineTo(s * 0.52, s * 1.32);
  ctx.lineTo(s * 0.72, s * 1.22);
  ctx.lineTo(s * 0.5, s * 0.79);
  ctx.lineTo(s * 0.9, s * 0.76);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawSubscribeButtonSticker(
  ctx: CanvasRenderingContext2D,
  boxW: number,
  boxH: number,
  sizePx: number,
  localTime: number,
  duration: number,
  variant: SubscribeButtonVariant,
  label: string,
  primaryColor: string,
  accentColor: string,
  textColor: string
) {
  const halfW = boxW / 2;
  const halfH = boxH / 2;
  const safeDur = Math.max(0.5, duration);
  const progress = clamp(localTime / safeDur, 0, 1);

  // Subtle sheen progress
  const sheenPhase = ((localTime * 0.55) % 1.6) - 0.3;

  // Bell swing oscillation helper
  const bellRing = (tStart: number, amp = 0.24) => {
    const dt = localTime - tStart;
    if (dt < 0) return Math.sin(localTime * 5.2) * (amp * 0.3);
    const decay = Math.exp(-dt * 2.2);
    return Math.sin(dt * 26) * amp * Math.max(0.08, decay);
  };

  if (variant === 'cursor-click' || variant === 'white-click') {
    const clickAt = Math.min(1.4, safeDur * 0.36);
    const clicked = localTime >= clickAt;
    const clickDt = localTime - clickAt;
    const pressScale =
      clickDt >= -0.08 && clickDt < 0.14
        ? 0.92 + 0.08 * Math.abs((clickDt - 0.03) / 0.11)
        : 1;

    ctx.save();
    ctx.scale(pressScale, pressScale);

    const isWhite = variant === 'white-click';
    const radius = halfH;
    const btnFill = clicked
      ? isWhite
        ? '#1E293B'
        : '#27272A'
      : isWhite
      ? '#FFFFFF'
      : primaryColor || '#EF4444';

    ctx.fillStyle = btnFill;
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.fill();

    ctx.strokeStyle = clicked
      ? 'rgba(255, 255, 255, 0.22)'
      : isWhite
      ? 'rgba(15, 23, 42, 0.15)'
      : 'rgba(255, 255, 255, 0.26)';
    ctx.lineWidth = Math.max(1.8, sizePx * 0.025);
    ctx.stroke();

    // Expanding ripple burst right on click
    if (clickDt >= 0 && clickDt < 0.55) {
      const rp = clickDt / 0.55;
      ctx.save();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = isWhite ? accentColor || '#EF4444' : '#FFFFFF';
      ctx.globalAlpha = Math.max(0, (1 - rp) * 0.65);
      ctx.lineWidth = Math.max(2, sizePx * 0.035 * (1 - rp * 0.5));
      const pad = rp * sizePx * 0.3;
      ctx.beginPath();
      ctx.roundRect(-halfW - pad, -halfH - pad, boxW + pad * 2, boxH + pad * 2, radius + pad);
      ctx.stroke();
      ctx.restore();
    }

    const fg = clicked ? '#F8FAFC' : isWhite ? '#0F172A' : textColor || '#FFFFFF';
    const fontPx = Math.max(12, Math.round(sizePx * 0.27));
    ctx.font = `800 ${fontPx}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const txt = clicked ? 'SUBSCRIBED' : label || 'SUBSCRIBE';

    if (clicked) {
      drawSubCheckIcon(ctx, -halfW + sizePx * 0.42, 0, sizePx * 0.18, '#22C55E');
      ctx.fillText(txt, -sizePx * 0.02, 1);
      drawSubBellIcon(ctx, halfW - sizePx * 0.42, 0, sizePx * 0.19, '#FACC15', bellRing(clickAt, 0.32));
    } else {
      drawSubPlayIcon(
        ctx,
        -halfW + sizePx * 0.44,
        0,
        sizePx * 0.18,
        isWhite ? accentColor || '#EF4444' : '#FFFFFF'
      );
      ctx.fillText(txt, sizePx * 0.14, 1);
    }

    // Animated cursor gliding in and clicking
    const moveT = clamp(localTime / Math.max(0.2, clickAt), 0, 1);
    const ease = 1 - Math.pow(1 - moveT, 3);
    const fadeOut = clickDt > 0.75 ? clamp(1 - (clickDt - 0.75) / 0.45, 0, 1) : 1;
    if (fadeOut > 0.01) {
      const cx = (halfW * 0.95) * (1 - ease) + halfW * 0.28 * ease;
      const cy = halfH * 1.65 * (1 - ease) + halfH * 0.18 * ease;
      ctx.save();
      ctx.globalAlpha = fadeOut;
      drawSubCursorIcon(ctx, cx, cy, sizePx * (clickDt >= -0.04 && clickDt < 0.12 ? 0.32 : 0.36));
      ctx.restore();
    }

    ctx.restore();
    return;
  }

  if (variant === 'like-sub-bar') {
    ctx.fillStyle = 'rgba(12, 15, 22, 0.92)';
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, halfH);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = Math.max(1.5, sizePx * 0.02);
    ctx.stroke();

    // Left Like circle
    const likeX = -halfW + halfH * 1.05;
    const likeR = halfH * 0.72;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.beginPath();
    ctx.arc(likeX, 0, likeR, 0, Math.PI * 2);
    ctx.fill();
    drawSubThumbIcon(ctx, likeX, 0, likeR * 0.56, accentColor || '#38BDF8');

    // Center Subscribe pill
    const subW = boxW * 0.55;
    const subH = boxH * 0.68;
    const subX = -subW / 2;
    ctx.fillStyle = primaryColor || '#EF4444';
    ctx.beginPath();
    ctx.roundRect(subX, -subH / 2, subW, subH, subH / 2);
    ctx.fill();

    const fontPx = Math.max(11, Math.round(sizePx * 0.25));
    ctx.font = `800 ${fontPx}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = textColor || '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawSubPlayIcon(ctx, subX + sizePx * 0.3, 0, sizePx * 0.14, '#FFFFFF');
    ctx.fillText(label || 'SUBSCRIBE', subX + subW * 0.55, 1);

    // Right Bell circle
    const bellX = halfW - halfH * 1.05;
    ctx.fillStyle = 'rgba(250, 204, 21, 0.16)';
    ctx.beginPath();
    ctx.arc(bellX, 0, likeR, 0, Math.PI * 2);
    ctx.fill();
    drawSubBellIcon(ctx, bellX, 0, likeR * 0.56, '#FACC15', bellRing(0.5, 0.22));
    return;
  }

  if (variant === 'channel-card') {
    ctx.fillStyle = 'rgba(15, 18, 26, 0.94)';
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, Math.max(10, sizePx * 0.18));
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = Math.max(1.5, sizePx * 0.02);
    ctx.stroke();

    // Avatar badge on left
    const avR = halfH * 0.64;
    const avX = -halfW + avR + sizePx * 0.22;
    const avGrad = ctx.createLinearGradient(avX - avR, -avR, avX + avR, avR);
    avGrad.addColorStop(0, accentColor || '#14B8A6');
    avGrad.addColorStop(1, '#0EA5E9');
    ctx.fillStyle = avGrad;
    ctx.beginPath();
    ctx.arc(avX, 0, avR, 0, Math.PI * 2);
    ctx.fill();
    drawSubPlayIcon(ctx, avX + avR * 0.06, 0, avR * 0.42, '#FFFFFF');

    // Channel text
    const tx = avX + avR + sizePx * 0.18;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.max(11, Math.round(sizePx * 0.22))}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = textColor || '#F8FAFC';
    ctx.fillText(label || 'MY CHANNEL', tx, -sizePx * 0.12);
    ctx.font = `500 ${Math.max(9, Math.round(sizePx * 0.15))}px "DM Sans", sans-serif`;
    ctx.fillStyle = '#94A3B8';
    ctx.fillText('Tap to Subscribe', tx, sizePx * 0.14);

    // Subscribe button on right
    const btnW = sizePx * 1.38;
    const btnH = sizePx * 0.48;
    const btnX = halfW - btnW - sizePx * 0.2;
    ctx.fillStyle = primaryColor || '#EF4444';
    ctx.beginPath();
    ctx.roundRect(btnX, -btnH / 2, btnW, btnH, btnH / 2);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.max(9, Math.round(sizePx * 0.165))}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('SUBSCRIBE', btnX + btnW * 0.44, 0.5);
    drawSubBellIcon(ctx, btnX + btnW - sizePx * 0.17, 0, sizePx * 0.11, '#FDE047', bellRing(0.4, 0.24));
    return;
  }

  if (variant === 'join-duo') {
    const gap = sizePx * 0.14;
    const joinW = boxW * 0.34;
    const subW = boxW - joinW - gap;
    const joinX = -halfW;
    const subX = joinX + joinW + gap;

    // JOIN button
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.beginPath();
    ctx.roundRect(joinX, -halfH, joinW, boxH, halfH);
    ctx.fill();
    ctx.strokeStyle = accentColor || '#38BDF8';
    ctx.lineWidth = Math.max(2, sizePx * 0.03);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.max(10, Math.round(sizePx * 0.24))}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = '#E0F2FE';
    ctx.fillText('JOIN', joinX + joinW / 2, 1);

    // SUBSCRIBE button
    ctx.fillStyle = primaryColor || '#EF4444';
    ctx.beginPath();
    ctx.roundRect(subX, -halfH, subW, boxH, halfH);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.lineWidth = Math.max(1.5, sizePx * 0.02);
    ctx.stroke();
    ctx.fillStyle = textColor || '#FFFFFF';
    ctx.font = `800 ${Math.max(11, Math.round(sizePx * 0.24))}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText(label || 'SUBSCRIBE', subX + subW * 0.44, 1);
    drawSubBellIcon(ctx, subX + subW - sizePx * 0.3, 0, sizePx * 0.16, '#FACC15', bellRing(0.4, 0.24));
    return;
  }

  if (variant === 'button-3d') {
    const pressDown = Math.pow(Math.max(0, Math.sin(localTime * 3.8)), 8);
    const depth = sizePx * 0.11;
    const offsetY = pressDown * depth * 0.72;
    const radius = Math.max(12, sizePx * 0.2);

    // Extruded dark base
    ctx.fillStyle = accentColor || '#991B1B';
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH + depth * 0.65, boxW, boxH - depth * 0.35, radius);
    ctx.fill();

    // Raised top face
    const topGrad = ctx.createLinearGradient(0, -halfH, 0, halfH);
    topGrad.addColorStop(0, '#F87171');
    topGrad.addColorStop(0.18, primaryColor || '#EF4444');
    topGrad.addColorStop(1, '#DC2626');
    ctx.fillStyle = topGrad;
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH + offsetY, boxW, boxH - depth * 0.35, radius);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = Math.max(1.5, sizePx * 0.02);
    ctx.stroke();

    const textY = offsetY - depth * 0.16;
    drawSubPlayIcon(ctx, -halfW + sizePx * 0.42, textY, sizePx * 0.17, '#FFFFFF');
    ctx.font = `900 ${Math.max(12, Math.round(sizePx * 0.27))}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = textColor || '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label || 'SUBSCRIBE', sizePx * 0.16, textY + 1);
    return;
  }

  if (variant === 'glitch-rgb') {
    const jitter = Math.sin(localTime * 34) > 0.72 ? (Math.sin(localTime * 97) * sizePx * 0.05) : 0;
    const radius = Math.max(8, sizePx * 0.12);

    ctx.fillStyle = 'rgba(10, 12, 18, 0.94)';
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.fill();

    // Chromatic offset outlines
    ctx.save();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = primaryColor || '#06B6D4';
    ctx.lineWidth = Math.max(2, sizePx * 0.032);
    ctx.beginPath();
    ctx.roundRect(-halfW - 3 + jitter, -halfH, boxW, boxH, radius);
    ctx.stroke();
    ctx.strokeStyle = accentColor || '#F43F5E';
    ctx.beginPath();
    ctx.roundRect(-halfW + 3 - jitter, -halfH, boxW, boxH, radius);
    ctx.stroke();
    ctx.restore();

    const fontPx = Math.max(12, Math.round(sizePx * 0.28));
    ctx.font = `900 ${fontPx}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const txt = label || 'SUBSCRIBE';
    ctx.fillStyle = '#06B6D4';
    ctx.fillText(txt, -2.5 + jitter, 1);
    ctx.fillStyle = '#F43F5E';
    ctx.fillText(txt, 2.5 - jitter, 1);
    ctx.fillStyle = textColor || '#FFFFFF';
    ctx.fillText(txt, 0, 1);
    return;
  }

  // Unified pill/rounded subscribe styles with custom finishes
  const isOutline = variant === 'minimal-outline';
  const isGlass = variant === 'glass-blur';
  const isNeon = variant === 'neon-cyber';
  const isGold = variant === 'gold-vip';
  const isDarkBell = variant === 'dark-bell';
  const isUrdu = variant === 'urdu-bell';
  const isTeal = variant === 'teal-studio';
  const isShorts = variant === 'shorts-cta';
  const radius = isShorts ? Math.max(12, sizePx * 0.22) : halfH;

  if (isOutline) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.fill();
    ctx.strokeStyle = primaryColor || '#FFFFFF';
    ctx.lineWidth = Math.max(2.2, sizePx * 0.032);
    ctx.stroke();
  } else if (isGlass) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = Math.max(1.8, sizePx * 0.024);
    ctx.stroke();
  } else if (isNeon) {
    const borderGrad = ctx.createLinearGradient(-halfW, -halfH, halfW, halfH);
    borderGrad.addColorStop(0, primaryColor || '#22D3EE');
    borderGrad.addColorStop(1, accentColor || '#EC4899');
    ctx.fillStyle = 'rgba(8, 12, 22, 0.92)';
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.fill();
    ctx.shadowColor = primaryColor || '#22D3EE';
    ctx.shadowBlur = Math.max(12, sizePx * 0.24);
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = Math.max(2.6, sizePx * 0.042);
    ctx.stroke();
  } else if (isGold) {
    const g = ctx.createLinearGradient(-halfW, -halfH, halfW, halfH);
    g.addColorStop(0, '#B45309');
    g.addColorStop(0.28, '#FACC15');
    g.addColorStop(0.55, '#FEF08A');
    g.addColorStop(0.8, '#D97706');
    g.addColorStop(1, '#92400E');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 251, 235, 0.65)';
    ctx.lineWidth = Math.max(1.8, sizePx * 0.024);
    ctx.stroke();
  } else if (isDarkBell) {
    ctx.fillStyle = '#111318';
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.fill();
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
    ctx.lineWidth = Math.max(2, sizePx * 0.028);
    ctx.stroke();
  } else if (isTeal) {
    const g = ctx.createLinearGradient(-halfW, -halfH, halfW, halfH);
    g.addColorStop(0, '#0F766E');
    g.addColorStop(1, '#14B8A6');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.fill();
    ctx.strokeStyle = 'rgba(153, 246, 228, 0.45)';
    ctx.lineWidth = Math.max(1.6, sizePx * 0.024);
    ctx.stroke();
  } else {
    const g = ctx.createLinearGradient(-halfW, -halfH, halfW, halfH);
    g.addColorStop(0, primaryColor || '#EF4444');
    g.addColorStop(1, accentColor || '#B91C1C');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = Math.max(1.5, sizePx * 0.022);
    ctx.stroke();
  }

  // Soft diagonal sheen sweep for classic-red & gold-vip
  if ((variant === 'classic-red' || variant === 'gold-vip' || variant === 'shorts-cta') && sheenPhase >= 0 && sheenPhase <= 1) {
    ctx.save();
    ctx.shadowColor = 'transparent';
    ctx.beginPath();
    ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
    ctx.clip();
    const sx = -halfW + (boxW + sizePx * 0.8) * sheenPhase - sizePx * 0.4;
    const sg = ctx.createLinearGradient(sx - 24, 0, sx + 24, 0);
    sg.addColorStop(0, 'rgba(255,255,255,0)');
    sg.addColorStop(0.5, 'rgba(255,255,255,0.28)');
    sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg;
    ctx.transform(1, 0, -0.35, 1, 0, 0);
    ctx.fillRect(sx - 28, -halfH - 8, 56, boxH + 16);
    ctx.restore();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'transparent';

  if (isUrdu) {
    drawSubBellIcon(ctx, -halfW + sizePx * 0.42, 0, sizePx * 0.19, '#FACC15', bellRing(0.3, 0.24));
    ctx.font = `700 ${Math.max(13, Math.round(sizePx * 0.29))}px "Noto Nastaliq Urdu", "Segoe UI", "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = textColor || '#FFFFFF';
    ctx.fillText(label || 'سبسکرائب کریں', sizePx * 0.18, 2);
  } else if (isDarkBell) {
    // Red play circle on left
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(-halfW + sizePx * 0.42, 0, sizePx * 0.22, 0, Math.PI * 2);
    ctx.fill();
    drawSubPlayIcon(ctx, -halfW + sizePx * 0.44, 0, sizePx * 0.11, '#FFFFFF');
    ctx.font = `800 ${Math.max(12, Math.round(sizePx * 0.26))}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(label || 'SUBSCRIBE', 0, 1);
    drawSubBellIcon(ctx, halfW - sizePx * 0.4, 0, sizePx * 0.19, '#FACC15', bellRing(0.4, 0.26));
  } else if (isTeal) {
    drawSubBellIcon(ctx, halfW - sizePx * 0.38, 0, sizePx * 0.18, '#FEF08A', bellRing(0.3, 0.22));
    ctx.font = `800 ${Math.max(11, Math.round(sizePx * 0.24))}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = textColor || '#FFFFFF';
    ctx.fillText(label || 'FOLLOW & SUB', -sizePx * 0.14, 1);
  } else {
    drawSubPlayIcon(
      ctx,
      -halfW + sizePx * 0.42,
      0,
      sizePx * 0.17,
      isGlass ? '#EF4444' : isGold ? '#1C1917' : isNeon ? '#22D3EE' : isOutline ? accentColor || '#EF4444' : '#FFFFFF'
    );
    const fontPx = Math.max(11, Math.round(sizePx * (isShorts ? 0.24 : 0.27)));
    ctx.font = `800 ${fontPx}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = isGold ? '#1C1917' : textColor || '#FFFFFF';
    ctx.fillText(label || 'SUBSCRIBE', sizePx * 0.14, 1);
  }

  // Silence unused warning cleanly
  void progress;
}

function drawSocialPlatformVectorIcon(
  ctx: CanvasRenderingContext2D,
  platform: SocialPlatformId,
  variant: LowerThirdVariant,
  r: number,
  primaryColor: string,
  accentColor: string
) {
  const easeBadgeFill = () => {
    if (platform === 'instagram') {
      const igGrad = ctx.createLinearGradient(-r, r, r, -r);
      igGrad.addColorStop(0, '#FEDA75');
      igGrad.addColorStop(0.28, '#FA7E1E');
      igGrad.addColorStop(0.58, '#D62976');
      igGrad.addColorStop(0.84, '#962FBF');
      igGrad.addColorStop(1, '#4F5BD5');
      return igGrad;
    }
    return primaryColor;
  };

  const isRoundedRectBadge =
    variant === 'logo-pill' ||
    variant === 'floating-card-3d' ||
    variant === 'split-flap' ||
    variant === 'kinetic-ribbon' ||
    variant === 'breaking-ticker' ||
    variant === 'double-slash';

  if (isRoundedRectBadge) {
    // Bold platform rounded icon badge on the left
    const sqR = r * 0.94;
    const corner = platform === 'youtube' ? sqR * 0.44 : sqR * 0.48;
    const boxW = platform === 'youtube' ? sqR * 2.28 : sqR * 2.02;
    const boxH = platform === 'youtube' ? sqR * 1.62 : sqR * 1.94;

    ctx.fillStyle = easeBadgeFill();
    ctx.beginPath();
    ctx.roundRect(-boxW / 2, -boxH / 2, boxW, boxH, corner);
    ctx.fill();

    if (platform === 'tiktok') {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = Math.max(1.2, r * 0.05);
      ctx.stroke();
    }
  } else {
    // Circular colored badge with subtle inner depth
    ctx.fillStyle = easeBadgeFill();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Draw crisp vector platform mark inside
  ctx.save();
  if (platform === 'youtube') {
    if (!isRoundedRectBadge) {
      // White rounded YouTube rectangle with colored play triangle inside
      const pw = r * 1.18;
      const ph = r * 0.84;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(-pw / 2, -ph / 2, pw, ph, ph * 0.28);
      ctx.fill();

      const tri = r * 0.22;
      ctx.fillStyle = primaryColor || '#DC2626';
      ctx.beginPath();
      ctx.moveTo(-tri * 0.65, -tri * 0.95);
      ctx.lineTo(tri * 1.15, 0);
      ctx.lineTo(-tri * 0.65, tri * 0.95);
      ctx.closePath();
      ctx.fill();
    } else {
      // White play triangle centered in bold red YouTube rounded rect
      const tri = r * 0.42;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(-tri * 0.6, -tri * 0.92);
      ctx.lineTo(tri * 1.15, 0);
      ctx.lineTo(-tri * 0.6, tri * 0.92);
      ctx.closePath();
      ctx.fill();
    }
  } else if (platform === 'instagram') {
    const camSize = r * 1.02;
    const lw = Math.max(1.8, r * 0.13);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.roundRect(-camSize / 2, -camSize / 2, camSize, camSize, camSize * 0.28);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, camSize * 0.25, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(camSize * 0.27, -camSize * 0.27, Math.max(1.5, r * 0.085), 0, Math.PI * 2);
    ctx.fill();
  } else if (platform === 'tiktok') {
    const drawNote = (ox: number, oy: number, color: string) => {
      ctx.save();
      ctx.translate(ox, oy);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2, r * 0.16);
      ctx.beginPath();
      ctx.moveTo(r * 0.08, -r * 0.44);
      ctx.lineTo(r * 0.08, r * 0.24);
      ctx.arc(-r * 0.14, r * 0.24, r * 0.22, 0, Math.PI * 1.55);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(r * 0.08, -r * 0.44);
      ctx.quadraticCurveTo(r * 0.22, -r * 0.16, r * 0.44, -r * 0.14);
      ctx.stroke();
      ctx.restore();
    };
    drawNote(-r * 0.055, -r * 0.035, '#25F4EE');
    drawNote(r * 0.055, r * 0.035, '#FE2C55');
    drawNote(0, 0, '#FFFFFF');
  } else if (platform === 'facebook') {
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${Math.round(r * 1.38)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('f', r * 0.03, r * 0.14);
  } else if (platform === 'x') {
    const s = r * 0.44;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2, r * 0.16);
    ctx.beginPath();
    ctx.moveTo(-s, -s);
    ctx.lineTo(s, s);
    ctx.moveTo(s * 0.92, -s);
    ctx.lineTo(-s * 0.92, s);
    ctx.stroke();
  } else if (platform === 'whatsapp') {
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1.8, r * 0.14);
    ctx.beginPath();
    ctx.arc(0, -r * 0.02, r * 0.52, Math.PI * 0.72, Math.PI * 2.52);
    ctx.lineTo(-r * 0.44, r * 0.46);
    ctx.closePath();
    ctx.stroke();

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.8, r * 0.15);
    ctx.beginPath();
    ctx.arc(r * 0.04, -r * 0.04, r * 0.24, Math.PI * 0.2, Math.PI * 1.28);
    ctx.stroke();
  } else if (platform === 'linkedin') {
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${Math.round(r * 1.0)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('in', 0, r * 0.04);
  } else if (platform === 'snapchat') {
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = Math.max(1.8, r * 0.11);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.48);
    ctx.bezierCurveTo(r * 0.34, -r * 0.48, r * 0.34, -r * 0.02, r * 0.34, r * 0.1);
    ctx.quadraticCurveTo(r * 0.48, r * 0.24, r * 0.48, r * 0.32);
    ctx.quadraticCurveTo(r * 0.2, r * 0.34, r * 0.12, r * 0.44);
    ctx.quadraticCurveTo(0, r * 0.4, -r * 0.12, r * 0.44);
    ctx.quadraticCurveTo(-r * 0.2, r * 0.34, -r * 0.48, r * 0.32);
    ctx.quadraticCurveTo(-r * 0.48, r * 0.24, -r * 0.34, r * 0.1);
    ctx.bezierCurveTo(-r * 0.34, -r * 0.02, -r * 0.34, -r * 0.48, 0, -r * 0.48);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (platform === 'telegram') {
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(r * 0.48, -r * 0.34);
    ctx.lineTo(-r * 0.52, r * 0.02);
    ctx.lineTo(-r * 0.14, r * 0.15);
    ctx.lineTo(r * 0.28, -r * 0.16);
    ctx.lineTo(-r * 0.04, r * 0.22);
    ctx.lineTo(r * 0.26, r * 0.44);
    ctx.closePath();
    ctx.fill();
  } else if (platform === 'twitch') {
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(-r * 0.42, -r * 0.44);
    ctx.lineTo(r * 0.46, -r * 0.44);
    ctx.lineTo(r * 0.46, r * 0.12);
    ctx.lineTo(r * 0.18, r * 0.36);
    ctx.lineTo(-r * 0.04, r * 0.36);
    ctx.lineTo(-r * 0.22, r * 0.52);
    ctx.lineTo(-r * 0.22, r * 0.36);
    ctx.lineTo(-r * 0.42, r * 0.36);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = primaryColor || '#9146FF';
    const eyeW = Math.max(1.8, r * 0.12);
    const eyeH = r * 0.28;
    ctx.fillRect(-r * 0.02, -r * 0.22, eyeW, eyeH);
    ctx.fillRect(r * 0.2, -r * 0.22, eyeW, eyeH);
  } else if (platform === 'pinterest') {
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${Math.round(r * 1.24)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('P', 0, r * 0.04);
  } else {
    // Threads
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 ${Math.round(r * 1.15)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('@', 0, r * 0.02);
  }
  ctx.restore();
  void accentColor;
}

function drawBroadcastBadgeVectorIcon(
  ctx: CanvasRenderingContext2D,
  badgeIcon: LowerThirdBadgeIcon,
  variant: LowerThirdVariant,
  r: number,
  primaryColor: string,
  accentColor: string,
  localTime: number
) {
  if (badgeIcon === 'none') return;
  const isRoundedRect =
    variant === 'logo-pill' ||
    variant === 'floating-card-3d' ||
    variant === 'split-flap' ||
    variant === 'kinetic-ribbon' ||
    variant === 'double-slash' ||
    variant === 'breaking-ticker';

  ctx.fillStyle = primaryColor || '#0EA5E9';
  if (isRoundedRect) {
    const box = r * 1.92;
    ctx.beginPath();
    ctx.roundRect(-box / 2, -box / 2, box, box, r * 0.44);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.strokeStyle = '#FFFFFF';
  ctx.fillStyle = '#FFFFFF';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (badgeIcon === 'verified') {
    ctx.lineWidth = Math.max(2.2, r * 0.22);
    ctx.beginPath();
    ctx.moveTo(-r * 0.42, r * 0.04);
    ctx.lineTo(-r * 0.1, r * 0.36);
    ctx.lineTo(r * 0.44, -r * 0.3);
    ctx.stroke();
  } else if (badgeIcon === 'live' || badgeIcon === 'news') {
    const pulse = 0.65 + 0.35 * Math.sin(localTime * 6.5);
    ctx.beginPath();
    ctx.arc(0, 0, r * (0.28 + pulse * 0.07), 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = Math.max(1.8, r * 0.13);
    ctx.globalAlpha *= 0.85;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.6, -Math.PI * 0.35, Math.PI * 0.35);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.6, Math.PI * 0.65, Math.PI * 1.35);
    ctx.stroke();
  } else if (badgeIcon === 'mic') {
    const mw = r * 0.36;
    const mh = r * 0.56;
    ctx.beginPath();
    ctx.roundRect(-mw / 2, -mh * 0.72, mw, mh, mw / 2);
    ctx.fill();
    ctx.lineWidth = Math.max(1.7, r * 0.12);
    ctx.beginPath();
    ctx.arc(0, -r * 0.02, r * 0.34, 0, Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, r * 0.32);
    ctx.lineTo(0, r * 0.54);
    ctx.moveTo(-r * 0.22, r * 0.54);
    ctx.lineTo(r * 0.22, r * 0.54);
    ctx.stroke();
  } else if (badgeIcon === 'cinema') {
    const bw = r * 1.05;
    const bh = r * 0.82;
    ctx.lineWidth = Math.max(1.7, r * 0.12);
    ctx.beginPath();
    ctx.roundRect(-bw / 2, -bh / 2, bw, bh, r * 0.14);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-bw / 2, -bh * 0.12);
    ctx.lineTo(bw / 2, -bh * 0.12);
    ctx.moveTo(-bw * 0.22, -bh / 2);
    ctx.lineTo(-bw * 0.06, -bh * 0.12);
    ctx.moveTo(bw * 0.1, -bh / 2);
    ctx.lineTo(bw * 0.26, -bh * 0.12);
    ctx.stroke();
  } else if (badgeIcon === 'trophy') {
    ctx.lineWidth = Math.max(1.7, r * 0.12);
    ctx.beginPath();
    ctx.moveTo(-r * 0.34, -r * 0.38);
    ctx.lineTo(r * 0.34, -r * 0.38);
    ctx.quadraticCurveTo(r * 0.32, r * 0.12, 0, r * 0.18);
    ctx.quadraticCurveTo(-r * 0.32, r * 0.12, -r * 0.34, -r * 0.38);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, r * 0.18);
    ctx.lineTo(0, r * 0.44);
    ctx.moveTo(-r * 0.26, r * 0.44);
    ctx.lineTo(r * 0.26, r * 0.44);
    ctx.stroke();
  } else {
    // spark
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.52);
    ctx.quadraticCurveTo(r * 0.12, -r * 0.12, r * 0.52, 0);
    ctx.quadraticCurveTo(r * 0.12, r * 0.12, 0, r * 0.52);
    ctx.quadraticCurveTo(-r * 0.12, r * 0.12, -r * 0.52, 0);
    ctx.quadraticCurveTo(-r * 0.12, -r * 0.12, 0, -r * 0.52);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  void accentColor;
}

function drawSocialLowerThirdBannerLayer(
  ctx: CanvasRenderingContext2D,
  localTime: number,
  params: {
    variant: LowerThirdVariant;
    primaryColor: string;
    accentColor: string;
    badgeR: number;
    badgeX: number;
    barLeft: number;
    curBarRight: number;
    curBarW: number;
    barH: number;
    barRadius: number;
    barReveal: number;
    floatBobY: number;
    sizePx: number;
    optionalInlineLabel?: string;
    optionalTextColor?: string;
  }
) {
  const {
    variant,
    primaryColor,
    accentColor,
    badgeR,
    badgeX,
    barLeft,
    curBarRight,
    curBarW,
    barH,
    barRadius,
    barReveal,
    floatBobY,
    sizePx,
    optionalInlineLabel = '',
    optionalTextColor = '',
  } = params;

  if (barReveal <= 0.04 || curBarW <= badgeR * 0.35) return;
  const cleanText = optionalInlineLabel.trim();

  const drawLabelInsideBar = (defaultTextColor: string, offsetY = 1) => {
    if (cleanText.length === 0 || barReveal <= 0.22) return;
    const textStartX = badgeX + badgeR * 1.18;
    const textAlpha = clamp((barReveal - 0.22) / 0.45, 0, 1);
    ctx.save();
    ctx.globalAlpha *= textAlpha;
    ctx.shadowColor = defaultTextColor === '#FFFFFF' ? 'rgba(0,0,0,0.45)' : 'transparent';
    ctx.shadowBlur = defaultTextColor === '#FFFFFF' ? 4 : 0;
    const fontPx = Math.max(12, Math.round(badgeR * 0.62));
    ctx.font = `800 ${fontPx}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = optionalTextColor || defaultTextColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const textShift = (1 - barReveal) * sizePx * 0.25;
    ctx.fillText(cleanText, textStartX - textShift, offsetY);
    ctx.restore();
  };

  ctx.save();
  ctx.translate(0, floatBobY);
  ctx.globalAlpha *= clamp(barReveal * 2.2, 0, 1);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
  ctx.shadowBlur = Math.max(6, sizePx * 0.09);
  ctx.shadowOffsetY = Math.max(2, sizePx * 0.025);

  if (variant === 'minimal-line' || variant === 'underline-brush') {
    const lineY = badgeR * 0.36;
    const lineStart = badgeX + badgeR * 0.72;
    const lineW = Math.max(4, curBarRight - lineStart);
    if (variant === 'underline-brush') {
      const brushGrad = ctx.createLinearGradient(lineStart, 0, lineStart + lineW, 0);
      brushGrad.addColorStop(0, primaryColor || '#F59E0B');
      brushGrad.addColorStop(0.55, accentColor || '#FDE047');
      brushGrad.addColorStop(1, '#FFFFFF');
      ctx.strokeStyle = brushGrad;
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(4, barH * 1.15);
      ctx.beginPath();
      ctx.moveTo(lineStart, lineY + barH * 0.4);
      ctx.bezierCurveTo(
        lineStart + lineW * 0.35,
        lineY + barH * 0.05,
        lineStart + lineW * 0.7,
        lineY + barH * 0.75,
        lineStart + lineW,
        lineY + barH * 0.28
      );
      ctx.stroke();

      const tipX = lineStart + lineW * clamp(((localTime * 0.65) % 1.25), 0, 1);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(tipX, lineY + barH * 0.35, Math.max(2.6, barH * 0.55), 0, Math.PI * 2);
      ctx.fill();
    } else {
      const beamGrad = ctx.createLinearGradient(lineStart, 0, lineStart + lineW, 0);
      beamGrad.addColorStop(0, primaryColor || '#EF4444');
      beamGrad.addColorStop(0.6, '#FFFFFF');
      beamGrad.addColorStop(1, accentColor || '#38BDF8');
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.roundRect(lineStart, lineY, lineW, Math.max(4, barH), Math.max(2, barH * 0.5));
      ctx.fill();

      const dotPhase = (localTime * 0.85) % 1;
      const dotX = lineStart + lineW * dotPhase;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(dotX, lineY + Math.max(2, barH * 0.5), Math.max(3, barH * 0.65), 0, Math.PI * 2);
      ctx.fill();
    }

    drawLabelInsideBar('#FFFFFF', -badgeR * 0.14);
  } else if (variant === 'editorial-brackets') {
    const bLen = Math.min(curBarW * 0.28, Math.max(14, barH * 0.36));
    const lw = Math.max(2.5, sizePx * 0.032);
    const padY = barH * 0.48;
    const g = ctx.createLinearGradient(barLeft, -padY, curBarRight, padY);
    g.addColorStop(0, primaryColor || '#F59E0B');
    g.addColorStop(1, accentColor || '#38BDF8');
    ctx.strokeStyle = g;
    ctx.lineWidth = lw;
    ctx.lineCap = 'square';
    ctx.shadowColor = primaryColor || '#F59E0B';
    ctx.shadowBlur = Math.max(6, sizePx * 0.09);

    ctx.beginPath();
    // Top-left & bottom-left bracket
    ctx.moveTo(barLeft + bLen, -padY);
    ctx.lineTo(barLeft, -padY);
    ctx.lineTo(barLeft, padY);
    ctx.lineTo(barLeft + bLen, padY);
    // Top-right & bottom-right bracket
    ctx.moveTo(curBarRight - bLen, -padY);
    ctx.lineTo(curBarRight, -padY);
    ctx.lineTo(curBarRight, padY);
    ctx.lineTo(curBarRight - bLen, padY);
    ctx.stroke();

    drawLabelInsideBar('#FFFFFF');
  } else if (variant === 'typewriter-tag') {
    const ruleW = Math.max(3.5, sizePx * 0.042);
    const ruleGrad = ctx.createLinearGradient(0, -barH * 0.42, 0, barH * 0.42);
    ruleGrad.addColorStop(0, primaryColor || '#38BDF8');
    ruleGrad.addColorStop(1, accentColor || '#FACC15');
    ctx.fillStyle = ruleGrad;
    ctx.beginPath();
    ctx.roundRect(barLeft + badgeR * 0.1, -barH * 0.42, ruleW, barH * 0.84, ruleW / 2);
    ctx.fill();

    // Blinking typewriter cursor on right edge of reveal
    const blinkOn = Math.sin(localTime * 7.2) > -0.25;
    if (blinkOn) {
      ctx.fillStyle = accentColor || '#FACC15';
      ctx.beginPath();
      ctx.roundRect(curBarRight - ruleW * 1.4, -barH * 0.32, ruleW, barH * 0.64, ruleW / 2);
      ctx.fill();
    }
    drawLabelInsideBar('#FFFFFF');
  } else if (variant === 'outline-stroke') {
    const strokeGrad = ctx.createLinearGradient(barLeft, -barH / 2, curBarRight, barH / 2);
    const shift = 0.5 + 0.42 * Math.sin(localTime * 2.6);
    strokeGrad.addColorStop(0, primaryColor || '#22D3EE');
    strokeGrad.addColorStop(clamp(shift, 0.15, 0.85), accentColor || '#A855F7');
    strokeGrad.addColorStop(1, '#FFFFFF');
    ctx.strokeStyle = strokeGrad;
    ctx.lineWidth = Math.max(2.2, sizePx * 0.028);
    ctx.shadowColor = primaryColor || '#22D3EE';
    ctx.shadowBlur = Math.max(8, sizePx * 0.12);
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.stroke();

    drawLabelInsideBar('#FFFFFF');
  } else if (variant === 'gradient-wave') {
    const phase = 0.5 + 0.35 * Math.sin(localTime * 2.2);
    const grad = ctx.createLinearGradient(barLeft, -barH / 2, curBarRight, barH / 2);
    grad.addColorStop(0, primaryColor || '#6366F1');
    grad.addColorStop(clamp(phase, 0.2, 0.8), accentColor || '#EC4899');
    grad.addColorStop(1, primaryColor || '#6366F1');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.48)';
    ctx.lineWidth = Math.max(1.2, sizePx * 0.015);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.clip();
    const shineX = barLeft + curBarW * (((localTime * 0.6) % 1.6) - 0.3);
    const sg = ctx.createLinearGradient(shineX - 24, -barH / 2, shineX + 24, barH / 2);
    sg.addColorStop(0, 'rgba(255,255,255,0)');
    sg.addColorStop(0.5, 'rgba(255,255,255,0.34)');
    sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(barLeft, -barH / 2, curBarW, barH);
    drawLabelInsideBar('#FFFFFF');
    ctx.restore();
  } else if (variant === 'cyber-hud') {
    const cut = Math.min(barH * 0.28, sizePx * 0.14);
    ctx.fillStyle = 'rgba(8, 13, 26, 0.62)';
    ctx.beginPath();
    ctx.moveTo(barLeft + cut, -barH / 2);
    ctx.lineTo(curBarRight, -barH / 2);
    ctx.lineTo(curBarRight, barH / 2 - cut);
    ctx.lineTo(curBarRight - cut, barH / 2);
    ctx.lineTo(barLeft, barH / 2);
    ctx.lineTo(barLeft, -barH / 2 + cut);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = primaryColor || '#06B6D4';
    ctx.lineWidth = Math.max(1.6, sizePx * 0.02);
    ctx.stroke();

    // Animated telemetry progress rail along bottom edge
    const railSpan = Math.max(8, curBarW * 0.42);
    const railStart = barLeft + ((curBarW - railSpan) * (0.5 + 0.5 * Math.sin(localTime * 2.8)));
    ctx.fillStyle = accentColor || '#EC4899';
    ctx.fillRect(railStart, barH / 2 - Math.max(2.5, sizePx * 0.028), railSpan, Math.max(2.5, sizePx * 0.028));

    drawLabelInsideBar('#FFFFFF');
  } else if (variant === 'podcast-wave') {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.56)';
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.fill();

    ctx.strokeStyle = accentColor || '#22D3EE';
    ctx.lineWidth = Math.max(1.4, sizePx * 0.018);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.clip();
    drawLabelInsideBar('#FFFFFF');
    // Animated live equalizer bars on right tail of capsule
    const eqCount = 5;
    const eqW = Math.max(2.5, sizePx * 0.032);
    const eqGap = eqW * 0.9;
    const eqRight = curBarRight - badgeR * 0.42;
    for (let bi = 0; bi < eqCount; bi++) {
      const freq = 0.32 + 0.68 * Math.abs(Math.sin(localTime * (5.2 + bi * 1.1) + bi * 0.9));
      const bh = barH * 0.54 * freq;
      const bx = eqRight - (eqCount - 1 - bi) * (eqW + eqGap);
      if (bx > barLeft + badgeR) {
        ctx.fillStyle = bi % 2 === 0 ? accentColor || '#22D3EE' : primaryColor || '#8B5CF6';
        ctx.beginPath();
        ctx.roundRect(bx, -bh / 2, eqW, bh, eqW / 2);
        ctx.fill();
      }
    }
    ctx.restore();
  } else if (variant === 'double-slash') {
    const skew = sizePx * 0.16;
    const drawSkewRect = (x0: number, w0: number, fill: string | CanvasGradient) => {
      if (w0 <= 1) return;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(x0 + skew, -barH / 2);
      ctx.lineTo(x0 + w0 + skew, -barH / 2);
      ctx.lineTo(x0 + w0, barH / 2);
      ctx.lineTo(x0, barH / 2);
      ctx.closePath();
      ctx.fill();
    };
    const slashW = sizePx * 0.07;
    drawSkewRect(barLeft + curBarW - slashW * 0.25, slashW, accentColor || '#EF4444');
    drawSkewRect(barLeft + curBarW - slashW * 1.35, slashW * 0.72, primaryColor || '#F59E0B');
    drawSkewRect(barLeft, curBarW - slashW * 1.55, '#FFFFFF');

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(barLeft + skew, -barH / 2);
    ctx.lineTo(barLeft + curBarW + skew, -barH / 2);
    ctx.lineTo(barLeft + curBarW, barH / 2);
    ctx.lineTo(barLeft, barH / 2);
    ctx.closePath();
    ctx.clip();
    drawLabelInsideBar('#0F172A');
    ctx.restore();
  } else if (variant === 'breaking-ticker') {
    const tabOff = sizePx * 0.09 * barReveal;
    ctx.fillStyle = primaryColor || '#DC2626';
    ctx.beginPath();
    ctx.roundRect(barLeft + tabOff, -barH / 2, curBarW, barH, barRadius);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.clip();
    // Top thin broadcast ticker progress bar
    const tickerW = curBarW * (0.25 + 0.75 * ((localTime * 0.55) % 1));
    ctx.fillStyle = accentColor || '#FACC15';
    ctx.fillRect(barLeft, -barH / 2, tickerW, Math.max(3, sizePx * 0.032));
    drawLabelInsideBar('#0F172A');
    ctx.restore();
  } else if (variant === 'verified-creator') {
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.fill();

    ctx.strokeStyle = primaryColor || '#0EA5E9';
    ctx.lineWidth = Math.max(1.5, sizePx * 0.02);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.clip();
    const sheen = ((localTime * 0.52) % 2) - 0.5;
    const sx = barLeft + curBarW * sheen;
    const sg = ctx.createLinearGradient(sx - 24, 0, sx + 24, 0);
    sg.addColorStop(0, 'rgba(14,165,233,0)');
    sg.addColorStop(0.5, 'rgba(14,165,233,0.16)');
    sg.addColorStop(1, 'rgba(14,165,233,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(barLeft, -barH / 2, curBarW, barH);
    drawLabelInsideBar('#0F172A');
    ctx.restore();
  } else if (variant === 'neon-glow-bar') {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.fill();

    const borderGrad = ctx.createLinearGradient(barLeft, 0, curBarRight, 0);
    borderGrad.addColorStop(0, primaryColor || '#EF4444');
    borderGrad.addColorStop(0.5, accentColor || '#38BDF8');
    borderGrad.addColorStop(1, '#FFFFFF');
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = Math.max(2, sizePx * 0.024);
    ctx.shadowColor = accentColor || primaryColor || '#38BDF8';
    ctx.shadowBlur = Math.max(8, sizePx * 0.14);
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.clip();
    const pulseX = barLeft + curBarW * (((localTime * 0.72) % 1.3) - 0.15);
    const rg = ctx.createLinearGradient(pulseX - 30, 0, pulseX + 30, 0);
    rg.addColorStop(0, 'rgba(255,255,255,0)');
    rg.addColorStop(0.5, 'rgba(255,255,255,0.28)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(barLeft, -barH / 2, curBarW, barH);
    drawLabelInsideBar('#FFFFFF');
    ctx.restore();
  } else if (variant === 'glass-frosted') {
    const gFill = ctx.createLinearGradient(barLeft, -barH / 2, curBarRight, barH / 2);
    gFill.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
    gFill.addColorStop(1, 'rgba(255, 255, 255, 0.10)');
    ctx.fillStyle = gFill;
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = Math.max(1.4, sizePx * 0.016);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.clip();
    const sweep = ((localTime * 0.55) % 1.8) - 0.4;
    const gx = barLeft + curBarW * sweep;
    const sg = ctx.createLinearGradient(gx - 28, -barH / 2, gx + 28, barH / 2);
    sg.addColorStop(0, 'rgba(255,255,255,0)');
    sg.addColorStop(0.5, 'rgba(255,255,255,0.42)');
    sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(barLeft, -barH / 2, curBarW, barH);
    drawLabelInsideBar('#FFFFFF');
    ctx.restore();
  } else if (variant === 'kinetic-ribbon') {
    const skew = sizePx * 0.15;
    const drawSkewRect = (x0: number, w0: number, fill: string | CanvasGradient) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(x0 + skew, -barH / 2);
      ctx.lineTo(x0 + w0 + skew, -barH / 2);
      ctx.lineTo(x0 + w0, barH / 2);
      ctx.lineTo(x0, barH / 2);
      ctx.closePath();
      ctx.fill();
    };
    const slashW = sizePx * 0.075;
    drawSkewRect(barLeft + curBarW - slashW * 0.4, slashW, accentColor || primaryColor);
    drawSkewRect(barLeft, curBarW - slashW * 0.7, '#FFFFFF');
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(barLeft + skew, -barH / 2);
    ctx.lineTo(barLeft + curBarW + skew, -barH / 2);
    ctx.lineTo(barLeft + curBarW, barH / 2);
    ctx.lineTo(barLeft, barH / 2);
    ctx.closePath();
    ctx.clip();
    drawLabelInsideBar('#0F172A');
    ctx.restore();
  } else if (variant === 'floating-card-3d') {
    const depthX = sizePx * 0.06;
    const depthY = sizePx * 0.07;
    ctx.fillStyle = primaryColor || '#DC2626';
    ctx.beginPath();
    ctx.roundRect(barLeft + depthX, -barH / 2 + depthY, curBarW, barH, barRadius);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillRect(barLeft, -barH / 2, curBarW, barH * 0.28);
    drawLabelInsideBar('#0F172A');
    ctx.restore();
  } else if (variant === 'glitch-rgb') {
    const jitter = Math.sin(localTime * 29) * Math.cos(localTime * 17) > 0.72 ? sizePx * 0.03 : 0;
    ctx.fillStyle = 'rgba(34, 211, 238, 0.85)';
    ctx.beginPath();
    ctx.roundRect(barLeft - sizePx * 0.03 - jitter, -barH / 2 - 1, curBarW, barH, barH * 0.22);
    ctx.fill();

    ctx.fillStyle = 'rgba(254, 44, 85, 0.85)';
    ctx.beginPath();
    ctx.roundRect(barLeft + sizePx * 0.03 + jitter, -barH / 2 + 1, curBarW, barH, barH * 0.22);
    ctx.fill();

    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barH * 0.22);
    ctx.fill();

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1.2, sizePx * 0.015);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barH * 0.22);
    ctx.clip();
    const laserX = barLeft + curBarW * (((localTime * 1.1) % 1.2) - 0.1);
    ctx.fillStyle = 'rgba(34, 211, 238, 0.55)';
    ctx.fillRect(laserX - 2, -barH / 2, 4, barH);
    drawLabelInsideBar('#FFFFFF');
    ctx.restore();
  } else {
    if (variant === 'ring-orbit' || variant === 'split-flap') {
      const capTabOffset = sizePx * (variant === 'split-flap' ? 0.14 : 0.11) * barReveal;
      ctx.fillStyle = accentColor || primaryColor || '#FF4D4D';
      ctx.beginPath();
      ctx.roundRect(barLeft + capTabOffset, -barH / 2, curBarW, barH, barRadius);
      ctx.fill();
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barLeft, -barH / 2, curBarW, barH, barRadius);
    ctx.clip();

    if (variant === 'split-flap') {
      ctx.fillStyle = primaryColor || '#DC2626';
      ctx.fillRect(badgeX + badgeR * 0.85, -barH / 2, Math.max(3, sizePx * 0.03), barH);
    }

    const sheenCycle = ((localTime * 0.48) % 2.1) - 0.5;
    if (sheenCycle >= -0.2 && sheenCycle <= 1.2) {
      const sx = barLeft + curBarW * sheenCycle;
      const shW = Math.max(18, curBarW * 0.22);
      const sg = ctx.createLinearGradient(sx - shW, 0, sx + shW, 0);
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.5, 'rgba(148,163,184,0.18)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(barLeft, -barH / 2, curBarW, barH);
    }

    drawLabelInsideBar('#0F172A');
    ctx.restore();
  }

  ctx.restore();
}

function drawSocialLowerThirdBadgeLayer(
  ctx: CanvasRenderingContext2D,
  localTime: number,
  params: {
    platform?: SocialPlatformId;
    badgeIcon?: LowerThirdBadgeIcon;
    variant: LowerThirdVariant;
    primaryColor: string;
    accentColor: string;
    badgeR: number;
    badgeX: number;
    iconScale: number;
    floatBobY: number;
    sizePx: number;
  }
) {
  const {
    platform,
    badgeIcon,
    variant,
    primaryColor,
    accentColor,
    badgeR,
    badgeX,
    iconScale,
    floatBobY,
    sizePx,
  } = params;
  if (iconScale <= 0.01) return;
  if (!platform && (!badgeIcon || badgeIcon === 'none')) return;

  ctx.save();
  ctx.translate(badgeX, floatBobY);
  ctx.scale(iconScale, iconScale);

  if (variant === 'pulse-radar' || variant === 'breaking-ticker' || variant === 'podcast-wave') {
    for (let ringIdx = 0; ringIdx < 2; ringIdx++) {
      const waveP = (localTime * 0.95 + ringIdx * 0.5) % 1;
      const waveR = badgeR * (1.02 + waveP * 0.58);
      ctx.save();
      ctx.globalAlpha *= (1 - waveP) * 0.85;
      ctx.strokeStyle = ringIdx === 0 ? primaryColor || '#EF4444' : '#FFFFFF';
      ctx.lineWidth = Math.max(1.4, sizePx * 0.022 * (1 - waveP * 0.5));
      ctx.beginPath();
      ctx.arc(0, 0, waveR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  } else if (variant === 'neon-glow-bar' || variant === 'verified-creator') {
    const haloPulse = 1.12 + Math.sin(localTime * 5.2) * 0.06;
    ctx.save();
    ctx.strokeStyle = accentColor || primaryColor || '#38BDF8';
    ctx.lineWidth = Math.max(2, sizePx * 0.026);
    ctx.shadowColor = accentColor || primaryColor || '#38BDF8';
    ctx.shadowBlur = Math.max(8, sizePx * 0.16);
    ctx.beginPath();
    ctx.arc(0, 0, badgeR * haloPulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  } else if (variant === 'glass-frosted' || variant === 'gradient-wave') {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = Math.max(1.5, sizePx * 0.02);
    ctx.beginPath();
    ctx.arc(0, 0, badgeR * 1.12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.34)';
  ctx.shadowBlur = Math.max(6, sizePx * 0.1);
  ctx.shadowOffsetY = Math.max(2, sizePx * 0.025);
  if (platform) {
    drawSocialPlatformVectorIcon(ctx, platform, variant, badgeR, primaryColor, accentColor);
  } else if (badgeIcon) {
    drawBroadcastBadgeVectorIcon(ctx, badgeIcon, variant, badgeR, primaryColor, accentColor, localTime);
  }
  ctx.restore();

  if (variant === 'ring-orbit') {
    const orbitRot = localTime * 1.85;
    const pulse = 1 + Math.sin(localTime * 3.1) * 0.028;
    const ringLw = Math.max(1.5, sizePx * 0.02);

    ctx.save();
    ctx.rotate(orbitRot);
    ctx.strokeStyle = primaryColor || '#DC2626';
    ctx.lineWidth = ringLw;
    ctx.beginPath();
    ctx.ellipse(
      badgeR * 0.06,
      badgeR * 0.04,
      badgeR * 1.18 * pulse,
      badgeR * 1.13 * pulse,
      0.25,
      0,
      Math.PI * 2
    );
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.rotate(-orbitRot * 0.8 + 0.9);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = Math.max(1.2, ringLw * 0.85);
    ctx.beginPath();
    ctx.ellipse(
      -badgeR * 0.05,
      badgeR * 0.05,
      badgeR * 1.13,
      badgeR * 1.07,
      -0.35,
      0,
      Math.PI * 2
    );
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

function drawSocialLowerThirdSticker(
  ctx: CanvasRenderingContext2D,
  boxW: number,
  boxH: number,
  sizePx: number,
  localTime: number,
  duration: number,
  platform: SocialPlatformId,
  variant: LowerThirdVariant,
  label: string,
  primaryColor: string,
  accentColor: string,
  textColor: string
) {
  const halfW = boxW / 2;
  const halfH = boxH / 2;
  const safeDur = Math.max(0.6, duration);

  const easeOutBack = (t: number) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    const u = t - 1;
    return 1 + c3 * u * u * u + c1 * u * u;
  };
  const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
  const easeInCubic = (t: number) => t * t * t;

  const enterP = clamp(localTime / 0.42, 0, 1);
  const exitBadgeStart = Math.max(0.42, safeDur - 0.34);
  const exitBadgeP =
    localTime > exitBadgeStart ? clamp((localTime - exitBadgeStart) / 0.34, 0, 1) : 0;
  const iconScale = Math.max(0, easeOutBack(enterP) * (1 - easeInCubic(exitBadgeP)));
  if (iconScale <= 0.01) return;

  const barEnterP = clamp((localTime - 0.16) / 0.5, 0, 1);
  const exitBarStart = Math.max(0.5, safeDur - 0.52);
  const barExitP =
    localTime > exitBarStart ? clamp((localTime - exitBarStart) / 0.34, 0, 1) : 0;
  const barReveal = clamp(easeOutCubic(barEnterP) * (1 - easeInCubic(barExitP)), 0, 1);

  const badgeR = halfH * (variant === 'ring-orbit' || variant === 'pulse-radar' ? 0.68 : 0.66);
  const badgeX = -halfW + halfH * 0.96;
  const barLeft = badgeX - badgeR * 0.28;
  const barMaxRight =
    halfW -
    sizePx *
      (variant === 'ring-orbit' || variant === 'split-flap' || variant === 'floating-card-3d'
        ? 0.16
        : 0.08);
  const barH =
    badgeR *
    (variant === 'ring-orbit'
      ? 1.46
      : variant === 'minimal-line'
      ? 0.24
      : variant === 'kinetic-ribbon'
      ? 1.38
      : 1.36);
  const barRadius =
    variant === 'ring-orbit'
      ? barH * 0.34
      : variant === 'split-flap'
      ? barH * 0.22
      : variant === 'kinetic-ribbon'
      ? 0
      : barH * 0.5;
  const curBarRight = barLeft + (barMaxRight - barLeft) * barReveal;
  const curBarW = curBarRight - barLeft;
  const floatBobY =
    variant === 'floating-card-3d' ? Math.sin(localTime * 3.2) * sizePx * 0.035 : 0;

  drawSocialLowerThirdBannerLayer(ctx, localTime, {
    variant,
    primaryColor,
    accentColor,
    badgeR,
    badgeX,
    barLeft,
    curBarRight,
    curBarW,
    barH,
    barRadius,
    barReveal,
    floatBobY,
    sizePx,
    optionalInlineLabel: label,
    optionalTextColor: textColor,
  });

  drawSocialLowerThirdBadgeLayer(ctx, localTime, {
    platform,
    variant,
    primaryColor,
    accentColor,
    badgeR,
    badgeX,
    iconScale,
    floatBobY,
    sizePx,
  });
}

function drawStickerClip(
  outerCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  clip: TimelineClip,
  options?: {
    selectedTextClipId?: string | null;
    hideSelectionOutline?: boolean;
    livePlayback?: boolean;
  }
) {
  const sc = clip.stickerConfig;
  if (!sc) return;

  const layout = computeStickerLayout(outerCtx, width, height, time, clip);
  if (!layout) {
    return;
  }

  const needsBlend = needsBlendScratchCanvas(clip.blendMode, clip.blendIntensity);
  let ctx = outerCtx;
  let stickerScratch: HTMLCanvasElement | null = null;
  if (needsBlend) {
    stickerScratch = getScratchCanvas('stickerBlendTarget', width, height);
    const sCtx = stickerScratch.getContext('2d');
    if (sCtx) {
      sCtx.clearRect(0, 0, width, height);
      ctx = sCtx;
    }
  }

  ctx.save();

  const {
    alpha,
    sizePx,
    posX,
    posY,
    boxX,
    boxY,
    boxW,
    boxH,
    totalRotRad,
    scaleRatioX,
    scaleRatioY,
    skewXRad,
    clipCenterFracX,
    extraBlurPx,
  } = layout;

  ctx.globalAlpha = alpha;

  if (clipCenterFracX !== undefined) {
    const revealW = boxW * clamp(clipCenterFracX, 0.02, 1);
    ctx.beginPath();
    ctx.rect(posX - revealW / 2, boxY - 24, revealW, boxH + 48);
    ctx.clip();
  }

  ctx.save();
  ctx.translate(posX, posY);
  if (Math.abs(totalRotRad) > 0.002) ctx.rotate(totalRotRad);
  if (Math.abs(skewXRad) > 0.002) ctx.transform(1, 0, Math.tan(skewXRad), 1, 0, 0);
  if (Math.abs(scaleRatioX - 1) > 0.002 || Math.abs(scaleRatioY - 1) > 0.002) {
    ctx.scale(scaleRatioX, scaleRatioY);
  }

  const glowStrength = clamp((clip.glowIntensity ?? 0) / 100, 0, 1);
  const glowColor = clip.glowColor || sc.accentColor || sc.primaryColor;
  const isLiveSticker = Boolean(options?.livePlayback);
  const rawFxBlurPx = extraBlurPx > 0.3 ? (extraBlurPx * width) / 1280 : 0;
  const fxBlurPx = isLiveSticker ? Math.min(rawFxBlurPx, 4) : rawFxBlurPx;
  if (fxBlurPx > 0.3) {
    ctx.filter = `blur(${fxBlurPx.toFixed(1)}px)`;
  }

  const halfW = boxW / 2;
  const halfH = boxH / 2;

  if (glowStrength > 0.01) {
    ctx.shadowColor = glowColor;
    const gBlur = Math.max(10, sizePx * 0.42 * glowStrength);
    ctx.shadowBlur = isLiveSticker ? Math.min(8, gBlur) : gBlur;
  } else {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
    const sBlur = Math.max(6, sizePx * 0.14);
    ctx.shadowBlur = isLiveSticker ? Math.min(6, sBlur) : sBlur;
    ctx.shadowOffsetY = Math.max(2, sizePx * 0.04);
  }

  if (sc.kind === 'pill-badge' || sc.kind === 'neon-tag') {
    const radius = sc.kind === 'pill-badge' ? halfH : Math.max(10, sizePx * 0.14);
    const grad = ctx.createLinearGradient(-halfW, -halfH, halfW, halfH);
    grad.addColorStop(0, sc.primaryColor);
    grad.addColorStop(1, sc.accentColor);

    if (sc.showBadgeBg) {
      ctx.fillStyle = sc.kind === 'neon-tag' ? 'rgba(9, 13, 24, 0.86)' : grad;
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
      ctx.fill();

      ctx.strokeStyle = sc.kind === 'neon-tag' ? grad : 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = Math.max(2, sizePx * (sc.kind === 'neon-tag' ? 0.045 : 0.025));
      ctx.stroke();
    }

    const fontPx = Math.max(12, Math.round(sizePx * 0.33));
    ctx.font = `800 ${fontPx}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = sc.textColor || '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textStr = `${sc.emoji ? `${sc.emoji} ` : ''}${sc.label}`;
    ctx.fillText(textStr, 0, 1);
  } else if (sc.kind === 'callout-stamp') {
    const radius = Math.max(8, sizePx * 0.12);
    if (sc.showBadgeBg) {
      ctx.fillStyle = sc.primaryColor;
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfH, boxW, boxH, radius);
      ctx.fill();

      const inset = Math.max(4, sizePx * 0.055);
      ctx.strokeStyle = sc.accentColor || '#FFFFFF';
      ctx.lineWidth = Math.max(1.8, sizePx * 0.03);
      ctx.setLineDash([Math.max(5, sizePx * 0.08), Math.max(3, sizePx * 0.045)]);
      ctx.beginPath();
      ctx.roundRect(-halfW + inset, -halfH + inset, boxW - inset * 2, boxH - inset * 2, Math.max(4, radius - 3));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const fontPx = Math.max(12, Math.round(sizePx * 0.34));
    ctx.font = `900 ${fontPx}px "Montserrat", "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = sc.textColor || '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textStr = `${sc.emoji ? `${sc.emoji} ` : ''}${sc.label}`;
    ctx.fillText(textStr, 0, 1);
  } else if (sc.kind === 'emoji-badge') {
    if (sc.showBadgeBg) {
      const grad = ctx.createLinearGradient(-halfW, -halfH, halfW, halfH);
      grad.addColorStop(0, 'rgba(13, 18, 30, 0.9)');
      grad.addColorStop(1, 'rgba(20, 27, 45, 0.92)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfH, boxW, boxH, halfH * 0.55);
      ctx.fill();

      ctx.strokeStyle = sc.primaryColor;
      ctx.lineWidth = Math.max(2, sizePx * 0.035);
      ctx.stroke();

      const emojiPx = Math.max(16, Math.round(sizePx * 0.48));
      const labelPx = Math.max(11, Math.round(sizePx * 0.28));
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.font = `${emojiPx}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
      ctx.fillText(sc.emoji || '🔥', -halfW + sizePx * 0.24, 1);
      ctx.font = `800 ${labelPx}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = sc.textColor || '#FFFFFF';
      ctx.fillText(sc.label, -halfW + sizePx * 0.85, 1);
    } else {
      const emojiPx = Math.max(20, Math.round(sizePx * 0.82));
      ctx.font = `${emojiPx}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sc.emoji || '🔥', 0, 0);
    }
  } else if (sc.kind === 'star-rating') {
    if (sc.showBadgeBg) {
      ctx.fillStyle = 'rgba(10, 14, 24, 0.88)';
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfH, boxW, boxH, halfH);
      ctx.fill();
      ctx.strokeStyle = sc.primaryColor;
      ctx.lineWidth = Math.max(2, sizePx * 0.032);
      ctx.stroke();
    }
    const starsPx = Math.max(14, Math.round(sizePx * 0.38));
    ctx.font = `700 ${starsPx}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = sc.primaryColor || '#FACC15';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sc.emoji || '★★★★★', 0, -sizePx * 0.11);

    const subPx = Math.max(9, Math.round(sizePx * 0.19));
    ctx.font = `800 ${subPx}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = sc.textColor || '#FEF08A';
    ctx.fillText(sc.label || '5 STARS', 0, sizePx * 0.22);
  } else if (sc.kind === 'hud-indicator') {
    if (sc.showBadgeBg) {
      ctx.fillStyle = 'rgba(10, 13, 20, 0.85)';
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfH, boxW, boxH, Math.max(8, sizePx * 0.14));
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = Math.max(1.5, sizePx * 0.024);
      ctx.stroke();

      const dotR = Math.max(4, sizePx * 0.11);
      ctx.fillStyle = sc.primaryColor || '#EF4444';
      ctx.beginPath();
      ctx.arc(-halfW + sizePx * 0.32, 0, dotR, 0, Math.PI * 2);
      ctx.fill();

      const fontPx = Math.max(12, Math.round(sizePx * 0.34));
      ctx.font = `800 ${fontPx}px "JetBrains Mono", monospace`;
      ctx.fillStyle = sc.textColor || '#FFFFFF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(sc.label || 'REC', -halfW + sizePx * 0.54, 1);
    } else {
      const r = sizePx * 0.48;
      ctx.strokeStyle = sc.primaryColor || '#22D3EE';
      ctx.lineWidth = Math.max(2, sizePx * 0.04);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = sc.accentColor || '#38BDF8';
      ctx.lineWidth = Math.max(1.5, sizePx * 0.025);
      ctx.setLineDash([r * 0.45, r * 0.32]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.65, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      const tick = r * 1.24;
      ctx.beginPath();
      ctx.moveTo(-tick, 0);
      ctx.lineTo(-r * 0.4, 0);
      ctx.moveTo(r * 0.4, 0);
      ctx.lineTo(tick, 0);
      ctx.moveTo(0, -tick);
      ctx.lineTo(0, -r * 0.4);
      ctx.moveTo(0, r * 0.4);
      ctx.lineTo(0, tick);
      ctx.stroke();
    }
  } else if (sc.kind === 'arrow-vector') {
    const grad = ctx.createLinearGradient(-halfW, 0, halfW, 0);
    grad.addColorStop(0, sc.primaryColor || '#FACC15');
    grad.addColorStop(1, sc.accentColor || '#F97316');
    ctx.strokeStyle = grad;
    ctx.fillStyle = grad;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const lw = Math.max(4, sizePx * 0.09);
    ctx.lineWidth = lw;

    if (sc.stickerId === 'arrow-up') {
      ctx.beginPath();
      ctx.moveTo(0, halfH * 0.72);
      ctx.lineTo(0, -halfH * 0.58);
      ctx.moveTo(-halfW * 0.36, -halfH * 0.14);
      ctx.lineTo(0, -halfH * 0.64);
      ctx.lineTo(halfW * 0.36, -halfH * 0.14);
      ctx.stroke();
    } else if (sc.stickerId === 'arrow-curved') {
      ctx.beginPath();
      ctx.moveTo(-halfW * 0.65, halfH * 0.42);
      ctx.quadraticCurveTo(-halfW * 0.15, -halfH * 0.75, halfW * 0.58, -halfH * 0.12);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(halfW * 0.25, -halfH * 0.35);
      ctx.lineTo(halfW * 0.64, -halfH * 0.08);
      ctx.lineTo(halfW * 0.26, halfH * 0.18);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(-halfW * 0.68, 0);
      ctx.lineTo(halfW * 0.56, 0);
      ctx.moveTo(halfW * 0.18, -halfH * 0.38);
      ctx.lineTo(halfW * 0.62, 0);
      ctx.lineTo(halfW * 0.18, halfH * 0.38);
      ctx.stroke();
    }
  } else if (sc.kind === 'audio-wave') {
    drawAudioWaveSticker(
      ctx,
      boxW,
      boxH,
      sizePx,
      time,
      clip.startTime,
      clip.duration,
      sc.waveStyle ?? 'classic-bars',
      sc.primaryColor || '#38BDF8',
      sc.accentColor || '#EC4899',
      sc.textColor || '#FFFFFF',
      sc.label || '',
      sc.emoji || '',
      Boolean(sc.showBadgeBg)
    );
  } else if (sc.kind === 'subscribe-btn') {
    const localTime = clamp(time - clip.startTime, 0, clip.duration);
    drawSubscribeButtonSticker(
      ctx,
      boxW,
      boxH,
      sizePx,
      localTime,
      clip.duration,
      sc.subscribeVariant ?? 'classic-red',
      sc.label || 'SUBSCRIBE',
      sc.primaryColor || '#EF4444',
      sc.accentColor || '#B91C1C',
      sc.textColor || '#FFFFFF'
    );
  } else if (sc.kind === 'social-lower-third') {
    const localTime = clamp(time - clip.startTime, 0, clip.duration);
    drawSocialLowerThirdSticker(
      ctx,
      boxW,
      boxH,
      sizePx,
      localTime,
      clip.duration,
      sc.socialPlatform ?? 'youtube',
      sc.lowerThirdVariant ?? 'ring-orbit',
      sc.label || '',
      sc.primaryColor || '#DC2626',
      sc.accentColor || '#FF4D4D',
      sc.textColor || '#0F172A'
    );
  }

  ctx.filter = 'none';
  ctx.restore();
  ctx.restore();

  if (stickerScratch && ctx !== outerCtx) {
    compositeLayerWithBlend(outerCtx, stickerScratch, width, height, clip.blendMode, clip.blendIntensity);
  }

  if (options?.selectedTextClipId === clip.id && !options?.hideSelectionOutline) {
    drawSelectionBoxOutline(
      outerCtx,
      width,
      height,
      boxX,
      boxY,
      boxW,
      boxH,
      'rgba(56, 189, 248, 0.95)',
      '#38BDF8',
      0.013
    );
  }
}

function drawVisualFxOverlayPass(
  drawCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fx: string,
  fxStrength: number,
  sampleTime: number,
  localTime: number,
  clipDuration: number
) {
      drawCtx.save();
      drawCtx.globalCompositeOperation = 'screen';

      if (fx === 'neon-bloom' || fx === 'soft-glow-pro') {
        const bloom = drawCtx.createRadialGradient(
          width * (0.5 + Math.sin(sampleTime * 0.6) * 0.08),
          height * 0.45,
          0,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.72
        );
        bloom.addColorStop(
          0,
          fx === 'soft-glow-pro'
            ? `rgba(253, 242, 248, ${(fxStrength * 0.28).toFixed(3)})`
            : `rgba(186, 230, 253, ${(fxStrength * 0.24).toFixed(3)})`
        );
        bloom.addColorStop(
          0.5,
          fx === 'soft-glow-pro'
            ? `rgba(244, 114, 182, ${(fxStrength * 0.14).toFixed(3)})`
            : `rgba(56, 189, 248, ${(fxStrength * 0.16).toFixed(3)})`
        );
        bloom.addColorStop(1, 'rgba(15, 23, 42, 0)');
        drawCtx.fillStyle = bloom;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'cyber-glow') {
        const cyan = drawCtx.createRadialGradient(0, 0, 0, 0, 0, Math.max(width, height) * 0.75);
        cyan.addColorStop(0, `rgba(34, 211, 238, ${(fxStrength * 0.42).toFixed(3)})`);
        cyan.addColorStop(1, 'rgba(34, 211, 238, 0)');
        drawCtx.fillStyle = cyan;
        drawCtx.fillRect(0, 0, width, height);

        const magenta = drawCtx.createRadialGradient(
          width,
          height,
          0,
          width,
          height,
          Math.max(width, height) * 0.75
        );
        magenta.addColorStop(0, `rgba(236, 72, 153, ${(fxStrength * 0.42).toFixed(3)})`);
        magenta.addColorStop(1, 'rgba(236, 72, 153, 0)');
        drawCtx.fillStyle = magenta;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'golden-aura') {
        const gold = drawCtx.createRadialGradient(
          width * (0.3 + Math.sin(sampleTime * 0.45) * 0.12),
          height * 0.25,
          0,
          width * 0.4,
          height * 0.4,
          Math.max(width, height) * 0.85
        );
        gold.addColorStop(0, `rgba(254, 243, 199, ${(fxStrength * 0.36).toFixed(3)})`);
        gold.addColorStop(0.42, `rgba(245, 158, 11, ${(fxStrength * 0.22).toFixed(3)})`);
        gold.addColorStop(1, 'rgba(245, 158, 11, 0)');
        drawCtx.fillStyle = gold;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'dream-halation') {
        const halo = drawCtx.createRadialGradient(
          width * 0.5,
          height * 0.45,
          Math.min(width, height) * 0.1,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.75
        );
        halo.addColorStop(0, `rgba(251, 113, 133, ${(fxStrength * 0.18).toFixed(3)})`);
        halo.addColorStop(0.55, `rgba(253, 186, 116, ${(fxStrength * 0.16).toFixed(3)})`);
        halo.addColorStop(1, 'rgba(251, 113, 133, 0)');
        drawCtx.fillStyle = halo;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'lens-flare') {
        const fxX = width * (0.28 + Math.sin(sampleTime * 0.55) * 0.18);
        const fxY = height * 0.32;
        const streak = drawCtx.createLinearGradient(0, fxY, width, fxY);
        streak.addColorStop(0, 'rgba(56, 189, 248, 0)');
        streak.addColorStop(0.35, `rgba(56, 189, 248, ${(fxStrength * 0.5).toFixed(3)})`);
        streak.addColorStop(0.5, `rgba(224, 242, 254, ${(fxStrength * 0.75).toFixed(3)})`);
        streak.addColorStop(0.65, `rgba(56, 189, 248, ${(fxStrength * 0.5).toFixed(3)})`);
        streak.addColorStop(1, 'rgba(56, 189, 248, 0)');
        drawCtx.fillStyle = streak;
        drawCtx.fillRect(0, fxY - height * 0.04, width, height * 0.08);

        const core = drawCtx.createRadialGradient(fxX, fxY, 0, fxX, fxY, Math.min(width, height) * 0.32);
        core.addColorStop(0, `rgba(255, 255, 255, ${(fxStrength * 0.65).toFixed(3)})`);
        core.addColorStop(0.35, `rgba(56, 189, 248, ${(fxStrength * 0.35).toFixed(3)})`);
        core.addColorStop(1, 'rgba(56, 189, 248, 0)');
        drawCtx.fillStyle = core;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'light-leak') {
        const leak = drawCtx.createRadialGradient(
          width * 0.08,
          height * (0.2 + Math.sin(sampleTime * 0.7) * 0.12),
          0,
          width * 0.15,
          height * 0.3,
          Math.max(width, height) * 0.65
        );
        leak.addColorStop(0, `rgba(251, 146, 60, ${(fxStrength * 0.58).toFixed(3)})`);
        leak.addColorStop(0.45, `rgba(244, 63, 94, ${(fxStrength * 0.32).toFixed(3)})`);
        leak.addColorStop(1, 'rgba(244, 63, 94, 0)');
        drawCtx.fillStyle = leak;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'aurora-prism') {
        const shift = Math.sin(sampleTime * 0.8) * 0.15;
        const aur = drawCtx.createLinearGradient(0, 0, width, height);
        aur.addColorStop(0, `rgba(34, 211, 238, ${(fxStrength * 0.32).toFixed(3)})`);
        aur.addColorStop(clamp(0.48 + shift, 0.2, 0.8), `rgba(168, 85, 247, ${(fxStrength * 0.34).toFixed(3)})`);
        aur.addColorStop(1, `rgba(236, 72, 153, ${(fxStrength * 0.32).toFixed(3)})`);
        drawCtx.fillStyle = aur;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'bokeh-blur') {
        const orbs = [
          { x: 0.18, y: 0.25, r: 0.09, c: '253, 224, 71' },
          { x: 0.78, y: 0.22, r: 0.11, c: '56, 189, 248' },
          { x: 0.32, y: 0.72, r: 0.12, c: '244, 114, 182' },
          { x: 0.82, y: 0.68, r: 0.08, c: '251, 191, 36' },
          { x: 0.52, y: 0.44, r: 0.07, c: '192, 132, 252' },
        ];
        const minD = Math.min(width, height);
        for (let i = 0; i < orbs.length; i++) {
          const o = orbs[i];
          const ox = (o.x + Math.sin(sampleTime * 0.5 + i) * 0.03) * width;
          const oy = (o.y + Math.cos(sampleTime * 0.4 + i) * 0.03) * height;
          const rad = o.r * minD;
          const og = drawCtx.createRadialGradient(ox, oy, rad * 0.2, ox, oy, rad);
          og.addColorStop(0, `rgba(${o.c}, ${(0.18 * fxStrength).toFixed(3)})`);
          og.addColorStop(0.75, `rgba(${o.c}, ${(0.28 * fxStrength).toFixed(3)})`);
          og.addColorStop(1, `rgba(${o.c}, 0)`);
          drawCtx.fillStyle = og;
          drawCtx.beginPath();
          drawCtx.arc(ox, oy, rad, 0, Math.PI * 2);
          drawCtx.fill();
        }
      } else if (fx === 'teal-orange') {
        drawCtx.globalCompositeOperation = 'soft-light';
        const toGrad = drawCtx.createLinearGradient(0, 0, width, height);
        toGrad.addColorStop(0, `rgba(20, 184, 166, ${(0.55 * fxStrength).toFixed(3)})`);
        toGrad.addColorStop(1, `rgba(249, 115, 22, ${(0.55 * fxStrength).toFixed(3)})`);
        drawCtx.fillStyle = toGrad;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'night-vision' || fx === 'matrix-code') {
        drawCtx.globalCompositeOperation = 'multiply';
        drawCtx.fillStyle =
          fx === 'night-vision'
            ? `rgba(74, 222, 128, ${(0.75 + 0.25 * fxStrength).toFixed(3)})`
            : `rgba(16, 185, 129, ${(0.72 + 0.28 * fxStrength).toFixed(3)})`;
        drawCtx.fillRect(0, 0, width, height);
        drawCtx.globalCompositeOperation = 'source-over';
        const step = Math.max(4, Math.round(height / 85));
        drawCtx.fillStyle = `rgba(0, 20, 8, ${(0.22 * fxStrength).toFixed(3)})`;
        for (let y = 0; y < height; y += step * 2) {
          drawCtx.fillRect(0, y, width, step * 0.7);
        }
      } else if (fx === 'flash-strobe') {
        const beat = Math.max(0, Math.sin(sampleTime * 14));
        const flashAlpha = Math.pow(beat, 3) * 0.55 * fxStrength;
        if (flashAlpha > 0.01) {
          drawCtx.fillStyle = `rgba(255, 255, 255, ${flashAlpha.toFixed(3)})`;
          drawCtx.fillRect(0, 0, width, height);
        }
      } else if (fx === 'fisheye-vignette') {
        drawCtx.globalCompositeOperation = 'source-over';
        const vig = drawCtx.createRadialGradient(
          width / 2,
          height / 2,
          Math.min(width, height) * 0.28,
          width / 2,
          height / 2,
          Math.min(width, height) * 0.54
        );
        vig.addColorStop(0, 'rgba(0,0,0,0)');
        vig.addColorStop(0.75, `rgba(0,0,0,${(0.45 * fxStrength).toFixed(3)})`);
        vig.addColorStop(1, `rgba(0,0,0,${(0.95 * fxStrength).toFixed(3)})`);
        drawCtx.fillStyle = vig;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'prism-rgb') {
        const fringeW = Math.max(6, Math.round(width * 0.04 * fxStrength));
        const leftGrad = drawCtx.createLinearGradient(0, 0, fringeW * 3, 0);
        leftGrad.addColorStop(0, `rgba(34, 211, 238, ${(fxStrength * 0.42).toFixed(3)})`);
        leftGrad.addColorStop(1, 'rgba(34, 211, 238, 0)');
        drawCtx.fillStyle = leftGrad;
        drawCtx.fillRect(0, 0, fringeW * 3, height);

        const rightGrad = drawCtx.createLinearGradient(width - fringeW * 3, 0, width, 0);
        rightGrad.addColorStop(0, 'rgba(244, 63, 94, 0)');
        rightGrad.addColorStop(1, `rgba(244, 63, 94, ${(fxStrength * 0.42).toFixed(3)})`);
        drawCtx.fillStyle = rightGrad;
        drawCtx.fillRect(width - fringeW * 3, 0, fringeW * 3, height);
      } else if (fx === 'duo-neon') {
        const duo = drawCtx.createLinearGradient(0, 0, width, height);
        duo.addColorStop(0, `rgba(79, 70, 229, ${(fxStrength * 0.44).toFixed(3)})`);
        duo.addColorStop(1, `rgba(6, 182, 212, ${(fxStrength * 0.36).toFixed(3)})`);
        drawCtx.fillStyle = duo;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'frosted-glass') {
        drawCtx.fillStyle = `rgba(241, 245, 249, ${(fxStrength * 0.09).toFixed(3)})`;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'retro-scan') {
        const step = Math.max(4, Math.round(height / 90));
        drawCtx.globalCompositeOperation = 'source-over';
        drawCtx.fillStyle = `rgba(5, 8, 18, ${(fxStrength * 0.26).toFixed(3)})`;
        for (let y = 0; y < height; y += step * 2) {
          drawCtx.fillRect(0, y, width, step);
        }
        drawCtx.globalCompositeOperation = 'screen';
        const sweepY = ((sampleTime * 0.32) % 1) * height;
        const sweep = drawCtx.createLinearGradient(0, sweepY - 60, 0, sweepY + 60);
        sweep.addColorStop(0, 'rgba(129, 140, 248, 0)');
        sweep.addColorStop(0.5, `rgba(129, 140, 248, ${(fxStrength * 0.25).toFixed(3)})`);
        sweep.addColorStop(1, 'rgba(129, 140, 248, 0)');
        drawCtx.fillStyle = sweep;
        drawCtx.fillRect(0, Math.max(0, sweepY - 60), width, 120);
      } else if (fx === 'halftone-dots') {
        drawCtx.globalCompositeOperation = 'source-over';
        const spacing = Math.max(10, Math.round(width / 64));
        const dotR = Math.max(1.5, spacing * 0.22 * fxStrength);
        drawCtx.fillStyle = `rgba(9, 11, 18, ${(0.28 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let y = spacing / 2; y < height; y += spacing) {
          const xOff = Math.round(y / spacing) % 2 === 0 ? 0 : spacing / 2;
          for (let x = xOff; x < width; x += spacing) {
            drawCtx.moveTo(x + dotR, y);
            drawCtx.arc(x, y, dotR, 0, Math.PI * 2);
          }
        }
        drawCtx.fill();
      } else if (fx === 'cinema-grain') {
        drawCtx.globalCompositeOperation = 'overlay';
        const cell = Math.max(3, Math.round(width / 260));
        const seedBase = Math.floor(sampleTime * 24) * 17 + 31;
        drawCtx.fillStyle = `rgba(255, 255, 255, ${(0.12 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let i = 0; i < 240; i += 2) {
          const h1 = Math.sin(seedBase + i * 12.9898) * 43758.5453;
          const h2 = Math.sin(seedBase + i * 78.233) * 24634.6345;
          drawCtx.rect((h1 - Math.floor(h1)) * width, (h2 - Math.floor(h2)) * height, cell, cell);
        }
        drawCtx.fill();
        drawCtx.fillStyle = `rgba(0, 0, 0, ${(0.14 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let i = 1; i < 240; i += 2) {
          const h1 = Math.sin(seedBase + i * 12.9898) * 43758.5453;
          const h2 = Math.sin(seedBase + i * 78.233) * 24634.6345;
          drawCtx.rect((h1 - Math.floor(h1)) * width, (h2 - Math.floor(h2)) * height, cell, cell);
        }
        drawCtx.fill();
      } else if (fx === 'black-noise') {
        drawCtx.globalCompositeOperation = 'source-over';
        const cell = Math.max(2, Math.round(width / 220));
        const seedBase = Math.floor(sampleTime * 24) * 41 + 17;
        drawCtx.fillStyle = `rgba(0, 0, 0, ${(0.62 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let i = 0; i < 360; i += 3) {
          const h1 = Math.sin(seedBase + i * 17.31) * 43758.5453;
          const h2 = Math.sin(seedBase + i * 63.97) * 24634.6345;
          drawCtx.rect(
            (h1 - Math.floor(h1)) * width,
            (h2 - Math.floor(h2)) * height,
            cell * (i % 7 === 0 ? 3 : 1),
            cell
          );
        }
        drawCtx.fill();
        drawCtx.fillStyle = `rgba(15, 23, 42, ${(0.45 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let i = 1; i < 360; i++) {
          if (i % 3 === 0) continue;
          const h1 = Math.sin(seedBase + i * 17.31) * 43758.5453;
          const h2 = Math.sin(seedBase + i * 63.97) * 24634.6345;
          drawCtx.rect(
            (h1 - Math.floor(h1)) * width,
            (h2 - Math.floor(h2)) * height,
            cell * (i % 7 === 0 ? 3 : 1),
            cell
          );
        }
        drawCtx.fill();
        // Dark horizontal interference streaks
        drawCtx.fillStyle = `rgba(0, 0, 0, ${(0.28 * fxStrength).toFixed(3)})`;
        const streakH = Math.max(2, height * 0.008);
        for (let b = 0; b < 4; b++) {
          const hb = Math.sin(seedBase * 1.9 + b * 29.1) * 9841.3;
          drawCtx.fillRect(0, (hb - Math.floor(hb)) * height, width, streakH);
        }
      } else if (fx === 'white-noise') {
        drawCtx.globalCompositeOperation = 'screen';
        const cell = Math.max(2, Math.round(width / 210));
        const seedBase = Math.floor(sampleTime * 24) * 53 + 29;
        drawCtx.fillStyle = `rgba(255, 255, 255, ${(0.68 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let i = 0; i < 360; i += 3) {
          const h1 = Math.sin(seedBase + i * 21.73) * 43758.5453;
          const h2 = Math.sin(seedBase + i * 81.19) * 24634.6345;
          drawCtx.rect(
            (h1 - Math.floor(h1)) * width,
            (h2 - Math.floor(h2)) * height,
            cell * (i % 6 === 0 ? 3 : 1),
            cell
          );
        }
        drawCtx.fill();
        drawCtx.fillStyle = `rgba(226, 232, 240, ${(0.42 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let i = 1; i < 360; i++) {
          if (i % 3 === 0) continue;
          const h1 = Math.sin(seedBase + i * 21.73) * 43758.5453;
          const h2 = Math.sin(seedBase + i * 81.19) * 24634.6345;
          drawCtx.rect(
            (h1 - Math.floor(h1)) * width,
            (h2 - Math.floor(h2)) * height,
            cell * (i % 6 === 0 ? 3 : 1),
            cell
          );
        }
        drawCtx.fill();
        drawCtx.fillStyle = `rgba(255, 255, 255, ${(0.24 * fxStrength).toFixed(3)})`;
        const streakH = Math.max(2, height * 0.007);
        for (let b = 0; b < 4; b++) {
          const hb = Math.sin(seedBase * 2.3 + b * 37.7) * 7621.9;
          drawCtx.fillRect(0, (hb - Math.floor(hb)) * height, width, streakH);
        }
      } else if (fx === 'bw-dust-noise') {
        drawCtx.globalCompositeOperation = 'source-over';
        const seedBase = Math.floor(sampleTime * 24) * 67 + 19;
        const unit = Math.max(1.5, width / 420);

        // 1. Monochrome fine black & white analog noise speckles
        drawCtx.fillStyle = `rgba(255, 255, 255, ${(0.42 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let i = 0; i < 240; i++) {
          const h1 = Math.sin(seedBase + i * 19.73) * 43758.5453;
          const h2 = Math.sin(seedBase + i * 73.19) * 24634.6345;
          const sz = unit * (i % 9 === 0 ? 1.9 : 1);
          drawCtx.rect((h1 - Math.floor(h1)) * width, (h2 - Math.floor(h2)) * height, sz, sz);
        }
        drawCtx.fill();

        drawCtx.fillStyle = `rgba(0, 0, 0, ${(0.48 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let i = 0; i < 240; i++) {
          const h1 = Math.sin(seedBase * 1.3 + i * 29.11) * 31951.231;
          const h2 = Math.sin(seedBase * 1.7 + i * 53.47) * 19283.713;
          const sz = unit * (i % 11 === 0 ? 2.1 : 1);
          drawCtx.rect((h1 - Math.floor(h1)) * width, (h2 - Math.floor(h2)) * height, sz, sz);
        }
        drawCtx.fill();

        // 2. Organic circular film dust flecks (bright & dark motes)
        for (let d = 0; d < 36; d++) {
          const hd1 = Math.sin(seedBase * 0.85 + d * 41.3) * 18427.1;
          const hd2 = Math.sin(seedBase * 1.15 + d * 87.9) * 29173.4;
          const hd3 = Math.sin(seedBase + d * 13.7) * 4712.9;
          const dx = (hd1 - Math.floor(hd1)) * width;
          const dy = (hd2 - Math.floor(hd2)) * height;
          const dr = Math.max(1.2, unit * (0.9 + (hd3 - Math.floor(hd3)) * 2.4));
          const isLight = d % 2 === 0;
          drawCtx.fillStyle = isLight
            ? `rgba(248, 250, 252, ${(0.55 * fxStrength).toFixed(3)})`
            : `rgba(8, 10, 14, ${(0.62 * fxStrength).toFixed(3)})`;
          drawCtx.beginPath();
          drawCtx.arc(dx, dy, dr, 0, Math.PI * 2);
          drawCtx.fill();
        }

        // 3. Hair-fiber dust & film micro-scratches
        drawCtx.lineCap = 'round';
        for (let s = 0; s < 10; s++) {
          const hs1 = Math.sin(seedBase * 1.4 + s * 61.7) * 15923.6;
          const hs2 = Math.sin(seedBase * 0.9 + s * 97.3) * 23819.2;
          const hs3 = Math.sin(seedBase + s * 31.1) * 9182.5;
          const sx = (hs1 - Math.floor(hs1)) * width;
          const sy = (hs2 - Math.floor(hs2)) * height;
          const ang = (hs3 - Math.floor(hs3)) * Math.PI * 2;
          const len = Math.max(8, (width / 64) * (0.6 + (hs3 - Math.floor(hs3)) * 1.4));
          drawCtx.strokeStyle =
            s % 2 === 0
              ? `rgba(255, 255, 255, ${(0.45 * fxStrength).toFixed(3)})`
              : `rgba(0, 0, 0, ${(0.52 * fxStrength).toFixed(3)})`;
          drawCtx.lineWidth = Math.max(1, unit * 0.75);
          drawCtx.beginPath();
          drawCtx.moveTo(sx, sy);
          drawCtx.quadraticCurveTo(
            sx + Math.cos(ang + 0.5) * len * 0.55,
            sy + Math.sin(ang + 0.5) * len * 0.55,
            sx + Math.cos(ang) * len,
            sy + Math.sin(ang) * len
          );
          drawCtx.stroke();
        }
      } else if (fx === 'black-noise-dust') {
        drawCtx.globalCompositeOperation = 'source-over';
        const seedBase = Math.floor(sampleTime * 18) * 53 + 29;
        const unit = Math.max(1.2, width / 560);

        // 1. Subtle dark black grain (kept clean and light)
        drawCtx.fillStyle = `rgba(0, 0, 0, ${(0.34 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let i = 0; i < 68; i++) {
          const h1 = Math.sin(seedBase + i * 19.73) * 43758.5453;
          const h2 = Math.sin(seedBase + i * 73.19) * 24634.6345;
          const sz = unit * (i % 8 === 0 ? 1.4 : 0.85);
          drawCtx.rect((h1 - Math.floor(h1)) * width, (h2 - Math.floor(h2)) * height, sz, sz);
        }
        drawCtx.fill();

        // 2. Very soft dim light pinpoints for natural analog depth
        drawCtx.fillStyle = `rgba(226, 232, 240, ${(0.16 * fxStrength).toFixed(3)})`;
        drawCtx.beginPath();
        for (let i = 0; i < 24; i++) {
          const h1 = Math.sin(seedBase * 1.2 + i * 31.41) * 31951.231;
          const h2 = Math.sin(seedBase * 1.5 + i * 59.17) * 19283.713;
          const sz = unit * 0.8;
          drawCtx.rect((h1 - Math.floor(h1)) * width, (h2 - Math.floor(h2)) * height, sz, sz);
        }
        drawCtx.fill();

        // 3. Light minimal dust flecks (only 7 small motes)
        for (let d = 0; d < 7; d++) {
          const hd1 = Math.sin(seedBase * 0.9 + d * 43.7) * 18427.1;
          const hd2 = Math.sin(seedBase * 1.1 + d * 89.3) * 29173.4;
          const hd3 = Math.sin(seedBase + d * 17.9) * 4712.9;
          const dx = (hd1 - Math.floor(hd1)) * width;
          const dy = (hd2 - Math.floor(hd2)) * height;
          const dr = Math.max(0.8, unit * (0.55 + (hd3 - Math.floor(hd3)) * 1.15));
          drawCtx.fillStyle =
            d % 3 === 0
              ? `rgba(241, 245, 249, ${(0.24 * fxStrength).toFixed(3)})`
              : `rgba(8, 10, 14, ${(0.38 * fxStrength).toFixed(3)})`;
          drawCtx.beginPath();
          drawCtx.arc(dx, dy, dr, 0, Math.PI * 2);
          drawCtx.fill();
        }

        // 4. Only 2 delicate hairline micro-scratches
        drawCtx.lineCap = 'round';
        for (let s = 0; s < 2; s++) {
          const hs1 = Math.sin(seedBase * 1.3 + s * 67.3) * 15923.6;
          const hs2 = Math.sin(seedBase * 0.8 + s * 91.7) * 23819.2;
          const hs3 = Math.sin(seedBase + s * 37.9) * 9182.5;
          const sx = (hs1 - Math.floor(hs1)) * width;
          const sy = (hs2 - Math.floor(hs2)) * height;
          const ang = (hs3 - Math.floor(hs3)) * Math.PI * 2;
          const len = Math.max(6, (width / 82) * (0.55 + (hs3 - Math.floor(hs3)) * 0.8));
          drawCtx.strokeStyle =
            s === 0
              ? `rgba(0, 0, 0, ${(0.28 * fxStrength).toFixed(3)})`
              : `rgba(255, 255, 255, ${(0.18 * fxStrength).toFixed(3)})`;
          drawCtx.lineWidth = Math.max(0.75, unit * 0.55);
          drawCtx.beginPath();
          drawCtx.moveTo(sx, sy);
          drawCtx.quadraticCurveTo(
            sx + Math.cos(ang + 0.4) * len * 0.55,
            sy + Math.sin(ang + 0.4) * len * 0.55,
            sx + Math.cos(ang) * len,
            sy + Math.sin(ang) * len
          );
          drawCtx.stroke();
        }
      } else if (fx === 'black-fade') {
        drawCtx.globalCompositeOperation = 'source-over';
        const fadeEdge = Math.min(0.85, Math.max(0.25, clipDuration * 0.25));
        const inFade = localTime < fadeEdge ? 1 - localTime / fadeEdge : 0;
        const outFade =
          clipDuration - localTime < fadeEdge
            ? 1 - (clipDuration - localTime) / fadeEdge
            : 0;
        const edgeBlack = Math.max(inFade, outFade) * 0.88 * fxStrength;
        const vig = drawCtx.createRadialGradient(
          width / 2,
          height / 2,
          Math.min(width, height) * 0.16,
          width / 2,
          height / 2,
          Math.max(width, height) * 0.72
        );
        vig.addColorStop(0, `rgba(0, 0, 0, ${clamp(0.14 * fxStrength + edgeBlack, 0, 0.98).toFixed(3)})`);
        vig.addColorStop(0.62, `rgba(0, 0, 0, ${clamp(0.42 * fxStrength + edgeBlack, 0, 0.98).toFixed(3)})`);
        vig.addColorStop(1, `rgba(0, 0, 0, ${clamp(0.88 * fxStrength + edgeBlack, 0, 1).toFixed(3)})`);
        drawCtx.fillStyle = vig;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'golden-hour') {
        drawCtx.globalCompositeOperation = 'screen';
        const g = drawCtx.createLinearGradient(0, 0, width, height);
        g.addColorStop(0, `rgba(251, 191, 36, ${(0.34 * fxStrength).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(249, 115, 22, ${(0.22 * fxStrength).toFixed(3)})`);
        g.addColorStop(1, `rgba(180, 83, 9, ${(0.12 * fxStrength).toFixed(3)})`);
        drawCtx.fillStyle = g;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'ice-frost') {
        drawCtx.globalCompositeOperation = 'screen';
        const g = drawCtx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.2, width / 2, height / 2, Math.max(width, height) * 0.72);
        g.addColorStop(0, `rgba(56, 189, 248, ${(0.14 * fxStrength).toFixed(3)})`);
        g.addColorStop(1, `rgba(186, 230, 253, ${(0.42 * fxStrength).toFixed(3)})`);
        drawCtx.fillStyle = g;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'sunset-glow') {
        drawCtx.globalCompositeOperation = 'screen';
        const g = drawCtx.createLinearGradient(0, 0, 0, height);
        g.addColorStop(0, `rgba(244, 63, 94, ${(0.32 * fxStrength).toFixed(3)})`);
        g.addColorStop(0.5, `rgba(251, 146, 60, ${(0.22 * fxStrength).toFixed(3)})`);
        g.addColorStop(1, `rgba(139, 92, 246, ${(0.28 * fxStrength).toFixed(3)})`);
        drawCtx.fillStyle = g;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'cyberpunk-duo') {
        drawCtx.globalCompositeOperation = 'screen';
        const g = drawCtx.createLinearGradient(0, 0, width, height);
        g.addColorStop(0, `rgba(34, 211, 238, ${(0.38 * fxStrength).toFixed(3)})`);
        g.addColorStop(1, `rgba(232, 121, 249, ${(0.42 * fxStrength).toFixed(3)})`);
        drawCtx.fillStyle = g;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'rain-drops') {
        drawCtx.globalCompositeOperation = 'screen';
        drawCtx.strokeStyle = `rgba(186, 230, 253, ${(0.52 * fxStrength).toFixed(3)})`;
        drawCtx.lineWidth = Math.max(1, width / 900);
        for (let i = 0; i < 65; i++) {
          const sx = ((Math.sin(i * 19.3) * 43758.5) % 1 + 1) % 1;
          const speed = 0.65 + (i % 5) * 0.14;
          const py = ((sampleTime * speed + i * 0.17) % 1.15 - 0.1) * height;
          const px = sx * width - py * 0.14;
          drawCtx.beginPath();
          drawCtx.moveTo(px, py);
          drawCtx.lineTo(px - 8, py + 28 + (i % 3) * 14);
          drawCtx.stroke();
        }
      } else if (fx === 'snowfall-glow') {
        drawCtx.globalCompositeOperation = 'screen';
        for (let i = 0; i < 55; i++) {
          const base = ((Math.sin(i * 37.7) * 91827.3) % 1 + 1) % 1;
          const px = (base + Math.sin(sampleTime * 0.9 + i) * 0.03) * width;
          const py = ((sampleTime * (0.08 + (i % 6) * 0.025) + i * 0.13) % 1.05) * height;
          const rr = Math.max(1.8, (width / 420) * (1 + (i % 4) * 0.65));
          drawCtx.fillStyle = `rgba(255, 255, 255, ${((0.45 + (i % 3) * 0.18) * fxStrength).toFixed(3)})`;
          drawCtx.beginPath();
          drawCtx.arc(px, py, rr, 0, Math.PI * 2);
          drawCtx.fill();
        }
      } else if (fx === 'diamond-sparkle') {
        drawCtx.globalCompositeOperation = 'screen';
        for (let i = 0; i < 20; i++) {
          const sx = (((Math.sin(i * 53.1) * 12457.1) % 1) + 1) % 1;
          const sy = (((Math.sin(i * 91.7) * 32917.3) % 1) + 1) % 1;
          const tw = Math.pow(Math.max(0, Math.sin(sampleTime * 3.2 + i * 1.9)), 4);
          if (tw < 0.08) continue;
          const cx = sx * width;
          const cy = sy * height;
          const len = Math.max(8, (width / 44) * tw * (0.7 + fxStrength * 0.5));
          drawCtx.strokeStyle = `rgba(254, 249, 195, ${(0.9 * tw * fxStrength).toFixed(3)})`;
          drawCtx.lineWidth = Math.max(1.5, len * 0.09);
          drawCtx.beginPath();
          drawCtx.moveTo(cx - len, cy);
          drawCtx.lineTo(cx + len, cy);
          drawCtx.moveTo(cx, cy - len);
          drawCtx.lineTo(cx, cy + len);
          drawCtx.stroke();
        }
      } else if (fx === 'confetti-party') {
        drawCtx.globalCompositeOperation = 'source-over';
        const palette = ['#F43F5E', '#FACC15', '#38BDF8', '#10B981', '#A855F7', '#FB923C'];
        for (let i = 0; i < 48; i++) {
          const px = ((((Math.sin(i * 23.1) * 81921.3) % 1) + 1) % 1) * width;
          const py = ((sampleTime * (0.22 + (i % 5) * 0.05) + i * 0.19) % 1.08) * height;
          drawCtx.save();
          drawCtx.translate(px, py);
          drawCtx.rotate(sampleTime * 4 + i);
          drawCtx.fillStyle = palette[i % palette.length];
          drawCtx.globalAlpha = 0.85 * fxStrength;
          drawCtx.fillRect(-5, -3, 10, 6);
          drawCtx.restore();
        }
      } else if (fx === 'light-rays') {
        drawCtx.globalCompositeOperation = 'screen';
        for (let i = 0; i < 5; i++) {
          const rx = width * (0.12 + i * 0.19) + Math.sin(sampleTime * 0.6 + i) * 35;
          const g = drawCtx.createLinearGradient(rx, 0, rx + width * 0.25, height);
          g.addColorStop(0, `rgba(253, 230, 138, ${(0.28 * fxStrength).toFixed(3)})`);
          g.addColorStop(1, 'rgba(253, 230, 138, 0)');
          drawCtx.fillStyle = g;
          drawCtx.beginPath();
          drawCtx.moveTo(rx - 28, 0);
          drawCtx.lineTo(rx + 60, 0);
          drawCtx.lineTo(rx + width * 0.34, height);
          drawCtx.lineTo(rx + width * 0.12, height);
          drawCtx.closePath();
          drawCtx.fill();
        }
      } else if (fx === 'rainbow-prism') {
        drawCtx.globalCompositeOperation = 'screen';
        const hue = (sampleTime * 42) % 360;
        const g = drawCtx.createLinearGradient(0, 0, width, height);
        g.addColorStop(0, `hsla(${hue}, 95%, 60%, ${(0.26 * fxStrength).toFixed(3)})`);
        g.addColorStop(0.5, `hsla(${(hue + 110) % 360}, 95%, 60%, ${(0.2 * fxStrength).toFixed(3)})`);
        g.addColorStop(1, `hsla(${(hue + 220) % 360}, 95%, 60%, ${(0.26 * fxStrength).toFixed(3)})`);
        drawCtx.fillStyle = g;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'viral-vlog-pop') {
        drawCtx.globalCompositeOperation = 'screen';
        const g = drawCtx.createRadialGradient(
          width * 0.5,
          height * 0.38,
          Math.min(width, height) * 0.08,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.72
        );
        g.addColorStop(0, `rgba(255, 248, 235, ${(0.18 * fxStrength).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(56, 189, 248, ${(0.1 * fxStrength).toFixed(3)})`);
        g.addColorStop(1, 'rgba(15, 23, 42, 0)');
        drawCtx.fillStyle = g;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'y2k-dream-bloom') {
        drawCtx.globalCompositeOperation = 'screen';
        const bloom = drawCtx.createLinearGradient(0, 0, width, height);
        bloom.addColorStop(0, `rgba(244, 114, 182, ${(0.26 * fxStrength).toFixed(3)})`);
        bloom.addColorStop(0.5, `rgba(216, 180, 254, ${(0.22 * fxStrength).toFixed(3)})`);
        bloom.addColorStop(1, `rgba(125, 211, 252, ${(0.24 * fxStrength).toFixed(3)})`);
        drawCtx.fillStyle = bloom;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'velocity-flash') {
        drawCtx.globalCompositeOperation = 'screen';
        const phase = (sampleTime * 2.4) % 1;
        const flash = Math.exp(-phase * 7.5) * 0.72 * fxStrength;
        if (flash > 0.01) {
          drawCtx.fillStyle = `rgba(255, 255, 255, ${flash.toFixed(3)})`;
          drawCtx.fillRect(0, 0, width, height);
        }
      } else if (fx === 'dark-luxury-lut') {
        drawCtx.globalCompositeOperation = 'source-over';
        const vig = drawCtx.createRadialGradient(
          width * 0.5,
          height * 0.45,
          Math.min(width, height) * 0.22,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.7
        );
        vig.addColorStop(0, `rgba(245, 158, 11, ${(0.08 * fxStrength).toFixed(3)})`);
        vig.addColorStop(1, `rgba(4, 5, 9, ${(0.56 * fxStrength).toFixed(3)})`);
        drawCtx.fillStyle = vig;
        drawCtx.fillRect(0, 0, width, height);
      } else if (fx === 'warm-retro-90s') {
        drawCtx.globalCompositeOperation = 'screen';
        const warm = drawCtx.createRadialGradient(0, height * 0.2, 0, width * 0.3, height * 0.3, Math.max(width, height) * 0.75);
        warm.addColorStop(0, `rgba(251, 146, 60, ${(0.3 * fxStrength).toFixed(3)})`);
        warm.addColorStop(1, 'rgba(251, 146, 60, 0)');
        drawCtx.fillStyle = warm;
        drawCtx.fillRect(0, 0, width, height);
        drawCtx.globalCompositeOperation = 'source-over';
        const step = Math.max(4, Math.round(height / 110));
        drawCtx.fillStyle = `rgba(12, 8, 4, ${(0.16 * fxStrength).toFixed(3)})`;
        for (let y = 0; y < height; y += step * 2) {
          drawCtx.fillRect(0, y, width, Math.max(1, step * 0.5));
        }
      }

      drawCtx.restore();
}

export function renderFrameToContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  clips: TimelineClip[],
  assets: MediaAsset[],
  mediaMap: LoadedMediaMap,
  options?: {
    selectedTextClipId?: string | null;
    selectedVisualClipId?: string | null;
    canvasEditMode?: 'transform' | 'crop' | 'freehand';
    hideSelectionOutline?: boolean;
    skipVideoSnapshotCache?: boolean;
    fastExport?: boolean;
    livePlayback?: boolean;
    transparentOverlaysOnly?: boolean;
    skipBackgroundFill?: boolean;
    hiddenTracks?: Record<string, boolean>;
    trackOrder?: TrackId[];
  }
) {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  if (options?.transparentOverlaysOnly || options?.skipBackgroundFill) {
    ctx.clearRect(0, 0, width, height);
  } else {
    ctx.fillStyle = '#050608';
    ctx.fillRect(0, 0, width, height);
  }

  const resolvedClips = expandCompoundClips(clips, { hiddenTracks: options?.hiddenTracks });
  const isLivePlayback = Boolean(options?.livePlayback);
  const assetById = getAssetByIdMap(assets);
  const smoothQuality: ImageSmoothingQuality =
    options?.fastExport || isLivePlayback ? 'medium' : 'high';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = smoothQuality;

  const processVisualClipEffects = (
    source: CanvasImageSource,
    rawEl: CanvasImageSource,
    srcW: number,
    srcH: number,
    clip: TimelineClip,
    asset: MediaAsset,
    mediaTime: number
  ): CanvasImageSource => {
    const needsChroma = Boolean(clip.chromaKeyEnabled);
    const needsCutout = Boolean(clip.bgRemovalCutout);
    const hasBorderFxFallback =
      (clip.fxPreset === 'border' || clip.fxPreset === 'outline') &&
      clip.borderEnabled !== false &&
      (clip.fxIntensity ?? 75) > 0;
    const needsBorder = Boolean(
      (clip.borderEnabled && (clip.borderWidth ?? 0) > 0) || hasBorderFxFallback
    );

    if (!needsChroma && !needsCutout && !needsBorder) {
      return source;
    }

    const chromaColor = clip.chromaKeyColor ?? '#00b140';
    const chromaTol = clip.chromaKeyTolerance ?? 35;
    const chromaSpill = clip.chromaKeySpill ?? 20;

    if (needsChroma && asset.type === 'image') {
      const chromaKey = `${asset.id}|${srcW}x${srcH}|${chromaColor}|${chromaTol}|${chromaSpill}`;
      const cachedChroma = getOrComputeStaticChromaKeyCanvas(
        chromaKey,
        source,
        srcW,
        srcH,
        chromaColor,
        chromaTol,
        chromaSpill
      );
      if (!needsCutout && !needsBorder) {
        return cachedChroma;
      }
      source = cachedChroma;
    }

    let initialDrawSource: CanvasImageSource = source;
    let rawCutoutMask: HTMLCanvasElement | null = null;
    if (needsCutout) {
      rawCutoutMask = resolveCutoutMaskCanvas({
        clipKey: `${clip.id}:${asset.id}`,
        assetId: asset.id,
        assetType: asset.type === 'compound' ? 'video' : asset.type,
        source: rawEl,
        srcW,
        srcH,
        mediaTime,
        cutoutModel: clip.cutoutModel ?? 'auto',
        isLivePlayback: !options?.hideSelectionOutline,
      });
      if (asset.type === 'image' && !needsChroma && rawCutoutMask) {
        const decontamSource = resolveCutoutDecontaminatedSource(
          asset.id,
          clip.cutoutModel ?? 'auto'
        );
        if (decontamSource) {
          initialDrawSource = decontamSource;
        }
      }
    }

    const fallbackBorderW = Math.max(2, Math.round(((clip.fxIntensity ?? 75) / 100) * 10));
    const effectiveBorderEffect: OutlineEffectPreset = clip.borderEffect ?? 'solid';
    const isAnimatedBorder = needsBorder && effectiveBorderEffect === 'electro';
    const defaultFeather = asset.type === 'image' ? 0.45 : 1.1;
    const edgeFeather = clip.cutoutEdgeFeather ?? defaultFeather;
    const edgeShrink = clip.cutoutEdgeShrink ?? 0;

    // Fast path for static cutout/bordered image layers (eliminates 60fps re-blur + 38-tap silhouette stamps)
    if (asset.type === 'image' && !isAnimatedBorder && typeof document !== 'undefined') {
      const staticSig = [
        clip.id,
        asset.id,
        srcW,
        srcH,
        needsChroma ? `${chromaColor}|${chromaTol}|${chromaSpill}` : 'nc',
        needsCutout ? `${clip.cutoutModel ?? 'auto'}|${edgeFeather}|${edgeShrink}` : 'nct',
        needsBorder
          ? `${clip.borderWidth ?? fallbackBorderW}|${clip.borderColor ?? ''}|${clip.borderSecondaryColor ?? ''}|${effectiveBorderEffect}|${clip.borderRounded ?? 12}|${clip.borderOpacity ?? 100}|${clip.borderStyle ?? 'auto'}|${clip.fxPreset ?? ''}|${clip.fxIntensity ?? 75}`
          : 'nb',
      ].join(':');
      const decontamCanvasRef =
        typeof HTMLCanvasElement !== 'undefined' && initialDrawSource instanceof HTMLCanvasElement
          ? initialDrawSource
          : null;
      const existingStatic = staticCutoutEffectCache.get(clip.id);
      if (
        existingStatic &&
        existingStatic.signature === staticSig &&
        existingStatic.maskRef === rawCutoutMask &&
        existingStatic.decontamRef === decontamCanvasRef
      ) {
        existingStatic.lastUsedSeq = ++staticCutoutSeq;
        return existingStatic.canvas;
      }
    }

    const needLiveChromaReadback = needsChroma && asset.type !== 'image';
    const useStaticPersistentCanvas =
      asset.type === 'image' && !isAnimatedBorder && typeof document !== 'undefined';
    const c = useStaticPersistentCanvas
      ? (() => {
          const existing = staticCutoutEffectCache.get(clip.id)?.canvas;
          if (existing && existing.width === srcW && existing.height === srcH) return existing;
          const next = document.createElement('canvas');
          next.width = srcW;
          next.height = srcH;
          return next;
        })()
      : getScratchCanvas('visualEffectProc', srcW, srcH);
    const cCtx = c.getContext('2d', { willReadFrequently: needLiveChromaReadback });
    if (!cCtx) return source;

    cCtx.imageSmoothingEnabled = true;
    cCtx.imageSmoothingQuality = smoothQuality;
    cCtx.clearRect(0, 0, srcW, srcH);
    cCtx.drawImage(initialDrawSource, 0, 0, srcW, srcH);

    if (needLiveChromaReadback) {
      applyChromaKeyToContext(cCtx, srcW, srcH, chromaColor, chromaTol, chromaSpill);
    }

    let appliedCutoutMask = false;
    if (needsCutout && rawCutoutMask && hasVisibleMaskAlpha(rawCutoutMask)) {
      const maskClipKey = `${clip.id}:${asset.id}`;
      const refinedMaskSig = `${srcW}x${srcH}|${edgeFeather}|${edgeShrink}`;
      let refinedMask: HTMLCanvasElement;
      const cachedRefined = refinedVideoMaskCache.get(maskClipKey);
      if (
        asset.type === 'video' &&
        cachedRefined &&
        cachedRefined.rawMaskRef === rawCutoutMask &&
        cachedRefined.signature === refinedMaskSig
      ) {
        refinedMask = cachedRefined.canvas;
      } else {
        const maskTargetCanvas =
          asset.type === 'video' && typeof document !== 'undefined'
            ? (() => {
                const next = cachedRefined?.canvas ?? document.createElement('canvas');
                next.width = srcW;
                next.height = srcH;
                return next;
              })()
            : getScratchCanvas('cutoutRefinedMask', srcW, srcH);
        refinedMask = buildRefinedCutoutMask(
          rawCutoutMask,
          srcW,
          srcH,
          edgeFeather,
          edgeShrink,
          maskTargetCanvas
        );
        if (asset.type === 'video') {
          if (!cachedRefined && refinedVideoMaskCache.size >= MAX_REFINED_VIDEO_MASK_ENTRIES) {
            const firstKey = refinedVideoMaskCache.keys().next().value;
            if (firstKey) refinedVideoMaskCache.delete(firstKey);
          }
          refinedVideoMaskCache.set(maskClipKey, {
            canvas: refinedMask,
            rawMaskRef: rawCutoutMask,
            signature: refinedMaskSig,
          });
        }
      }
      cCtx.save();
      cCtx.imageSmoothingEnabled = true;
      cCtx.imageSmoothingQuality = smoothQuality;
      cCtx.globalCompositeOperation = 'destination-in';
      cCtx.drawImage(refinedMask, 0, 0, srcW, srcH);
      cCtx.restore();
      appliedCutoutMask = true;
    }

    if (needsBorder) {
      const rawBw = Math.max(1, clip.borderWidth ?? (hasBorderFxFallback ? fallbackBorderW : 4));
      const dimScale = clamp(Math.min(srcW, srcH) / 720, 0.55, 2.5);
      const bw = Math.max(1, rawBw * dimScale);
      const bc = clip.borderColor ?? (clip.fxPreset === 'border' ? '#FFFFFF' : '#38BDF8');
      const secondaryColor = clip.borderSecondaryColor ?? '#EC4899';
      const effect: OutlineEffectPreset = effectiveBorderEffect;
      const br = (clip.borderRounded ?? 12) * dimScale;
      const fxAlphaFactor =
        clip.fxPreset === 'border' || clip.fxPreset === 'outline'
          ? clamp((clip.fxIntensity ?? 75) / 75, 0.15, 1)
          : 1;
      const bo = clamp(((clip.borderOpacity ?? 100) / 100) * fxAlphaFactor, 0, 1);

      const hasTransparentPng =
        asset.type === 'image' && hasSourceAlphaTransparency(asset.id, source, srcW, srcH);
      const hasSilhouetteAlpha = appliedCutoutMask || needsChroma || hasTransparentPng;
      const styleMode =
        clip.borderStyle ?? (clip.fxPreset === 'border' ? 'frame' : 'auto');
      const useSilhouette =
        styleMode === 'frame'
          ? false
          : styleMode === 'silhouette'
          ? hasSilhouetteAlpha
          : hasSilhouetteAlpha;

      if (useSilhouette) {
        applySilhouetteBorderToCanvas(
          cCtx,
          c,
          srcW,
          srcH,
          bc,
          bw,
          bo * 100,
          getScratchCanvas('silhouetteBorderStamp', srcW, srcH),
          {
            effect,
            secondaryColor,
            timeSec: time,
            auxCanvas: getScratchCanvas('silhouetteBorderAux', srcW, srcH),
          }
        );
      } else {
        drawUnifiedFrameBorder(cCtx, srcW, srcH, {
          effect,
          color: bc,
          secondaryColor,
          widthPx: bw,
          roundedPx: br,
          opacity: bo,
          timeSec: time,
        });
      }
    }

    if (useStaticPersistentCanvas) {
      const staticSig = [
        clip.id,
        asset.id,
        srcW,
        srcH,
        needsChroma ? `${chromaColor}|${chromaTol}|${chromaSpill}` : 'nc',
        needsCutout ? `${clip.cutoutModel ?? 'auto'}|${edgeFeather}|${edgeShrink}` : 'nct',
        needsBorder
          ? `${clip.borderWidth ?? fallbackBorderW}|${clip.borderColor ?? ''}|${clip.borderSecondaryColor ?? ''}|${effectiveBorderEffect}|${clip.borderRounded ?? 12}|${clip.borderOpacity ?? 100}|${clip.borderStyle ?? 'auto'}|${clip.fxPreset ?? ''}|${clip.fxIntensity ?? 75}`
          : 'nb',
      ].join(':');
      if (
        !staticCutoutEffectCache.has(clip.id) &&
        staticCutoutEffectCache.size >= MAX_STATIC_CUTOUT_CACHE_ENTRIES
      ) {
        let oldestK: string | null = null;
        let oldestS = Infinity;
        for (const [k, entry] of staticCutoutEffectCache.entries()) {
          if (entry.lastUsedSeq < oldestS) {
            oldestS = entry.lastUsedSeq;
            oldestK = k;
          }
        }
        if (oldestK) staticCutoutEffectCache.delete(oldestK);
      }
      staticCutoutEffectCache.set(clip.id, {
        canvas: c,
        maskRef: rawCutoutMask,
        decontamRef:
          typeof HTMLCanvasElement !== 'undefined' && initialDrawSource instanceof HTMLCanvasElement
            ? initialDrawSource
            : null,
        signature: staticSig,
        lastUsedSeq: ++staticCutoutSeq,
      });
    }

    return c;
  };

  const drawRawVisualMedia = (
    targetCtx: CanvasRenderingContext2D,
    clip: TimelineClip,
    asset: MediaAsset,
    progress: number,
    sampleTime: number,
    evalT: EvaluatedClipTransform
  ) => {
    const cL = clamp(clip.cropLeft ?? 0, 0, 94) / 100;
    const cR = clamp(clip.cropRight ?? 0, 0, Math.max(0, 0.95 - cL) * 100) / 100;
    const cT = clamp(clip.cropTop ?? 0, 0, 94) / 100;
    const cB = clamp(clip.cropBottom ?? 0, 0, Math.max(0, 0.95 - cT) * 100) / 100;
    const hasDirectionalCrop = cL > 0.001 || cR > 0.001 || cT > 0.001 || cB > 0.001;

    if (asset.type === 'motion') {
      const sxMult = clamp((clip.scaleX ?? 100) / 100, 0.05, 5);
      const syMult = clamp((clip.scaleY ?? 100) / 100, 0.05, 5);
      const userScale = evalT.scale / 100;
      const mW = width * userScale * sxMult;
      const mH = height * userScale * syMult;
      const mCx = width / 2 + (evalT.x / 100) * width;
      const mCy = height / 2 + (evalT.y / 100) * height;
      if (hasDirectionalCrop || Math.abs(sxMult - 1) > 0.005 || Math.abs(syMult - 1) > 0.005 || Math.abs(userScale - 1) > 0.005 || Math.abs(evalT.x) > 0.05 || Math.abs(evalT.y) > 0.05) {
        targetCtx.save();
        targetCtx.translate(mCx, mCy);
        if (Math.abs(evalT.rotation) > 0.05) targetCtx.rotate((evalT.rotation * Math.PI) / 180);
        if (clip.flipH || clip.flipV) targetCtx.scale(clip.flipH ? -1 : 1, clip.flipV ? -1 : 1);
        if (hasDirectionalCrop) {
          targetCtx.beginPath();
          targetCtx.rect(-mW / 2 + mW * cL, -mH / 2 + mH * cT, Math.max(2, mW * (1 - cL - cR)), Math.max(2, mH * (1 - cT - cB)));
          targetCtx.clip();
        }
        targetCtx.translate(-width / 2, -height / 2);
        targetCtx.scale(userScale * sxMult, userScale * syMult);
        drawProceduralMotion(targetCtx, asset.motionVariant, width, height, progress, sampleTime);
        targetCtx.restore();
      } else {
        drawProceduralMotion(targetCtx, asset.motionVariant, width, height, progress, sampleTime);
      }
      return;
    }

    const el = mediaMap.get(asset.id);
    if (!el) return;

    let drawSource: CanvasImageSource | null = null;
    let srcW = 0;
    let srcH = 0;

    if (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement) {
      const resolved = resolveVideoVisualSource(
        `${clip.id}:${asset.id}`,
        asset.id,
        el,
        !options?.hideSelectionOutline,
        undefined,
        Boolean(options?.hideSelectionOutline),
        Boolean(options?.skipVideoSnapshotCache)
      );
      if (!resolved) return;
      drawSource = resolved.source;
      srcW = resolved.srcW;
      srcH = resolved.srcH;
    } else if (typeof HTMLImageElement !== 'undefined' && el instanceof HTMLImageElement) {
      if (!el.complete || el.naturalWidth <= 0 || el.naturalHeight <= 0) return;
      drawSource = el;
      srcW = el.naturalWidth;
      srcH = el.naturalHeight;
    } else if (typeof ImageBitmap !== 'undefined' && el instanceof ImageBitmap) {
      if (el.width <= 0 || el.height <= 0) return;
      drawSource = el;
      srcW = el.width;
      srcH = el.height;
    } else {
      return;
    }

    if (!drawSource || srcW <= 0 || srcH <= 0) return;

    if (clip.bgFillMode === 'color') {
      targetCtx.save();
      targetCtx.filter = 'none';
      targetCtx.fillStyle = clip.bgColor ?? '#0B1120';
      targetCtx.fillRect(0, 0, width, height);
      targetCtx.restore();
    } else if (clip.bgFillMode === 'blur') {
      const coverScale = Math.max(width / srcW, height / srcH) * 1.08;
      const bgW = srcW * coverScale;
      const bgH = srcH * coverScale;
      const strength = clamp(clip.bgBlurStrength ?? 45, 0, 100) / 100;
      const blurPx = Math.max(4, Math.round((width / 1280) * (10 + strength * 42)));
      const usedFastBlur = drawFastBlurredImage(
        targetCtx,
        drawSource,
        (width - bgW) / 2,
        (height - bgH) / 2,
        bgW,
        bgH,
        blurPx,
        'brightness(0.72) saturate(1.12)',
        6
      );
      if (!usedFastBlur) {
        targetCtx.save();
        targetCtx.filter = `blur(${blurPx}px) brightness(0.72) saturate(1.12)`;
        targetCtx.drawImage(drawSource, (width - bgW) / 2, (height - bgH) / 2, bgW, bgH);
        targetCtx.filter = 'none';
        targetCtx.restore();
      }
      targetCtx.save();
      targetCtx.fillStyle = 'rgba(4, 6, 12, 0.14)';
      targetCtx.fillRect(0, 0, width, height);
      targetCtx.restore();
    }

    const baseScale =
      clip.mediaFitMode === 'contain'
        ? Math.min(width / srcW, height / srcH)
        : Math.max(width / srcW, height / srcH);
    const userScale = evalT.scale / 100;

    let kbScale = 1;
    let kbPanX = 0;
    let kbPanY = 0;
    const eased = applyKeyframeEasing(clip.panZoomEasing, progress);

    if (clip.kenBurns === 'zoom-in') {
      kbScale = 1 + 0.12 * eased;
    } else if (clip.kenBurns === 'zoom-out') {
      kbScale = 1.12 - 0.12 * eased;
    } else if (clip.kenBurns === 'pan-left') {
      kbScale = 1.1;
      kbPanX = (0.04 - 0.08 * eased) * width;
    } else if (clip.kenBurns === 'pan-right') {
      kbScale = 1.1;
      kbPanX = (-0.04 + 0.08 * eased) * width;
    } else if (clip.kenBurns === 'pan-zoom' && (!clip.keyframes || clip.keyframes.length < 2)) {
      const startS = clamp(clip.panZoomStartScale ?? 100, 10, 600);
      const endS = clamp(clip.panZoomEndScale ?? 122, 10, 600);
      const startX = clip.panZoomStartX ?? 0;
      const startY = clip.panZoomStartY ?? 0;
      const endX = clip.panZoomEndX ?? 0;
      const endY = clip.panZoomEndY ?? 0;
      const baseSafeScale = Math.max(10, evalT.scale || 100);
      const interpS = startS + (endS - startS) * eased;
      kbScale = interpS / baseSafeScale;
      kbPanX = (((startX + (endX - startX) * eased) - evalT.x) / 100) * width;
      kbPanY = (((startY + (endY - startY) * eased) - evalT.y) / 100) * height;
    }

    let stabShiftX = 0;
    let stabShiftY = 0;
    let stabCropScale = 1;
    const stabStrength = clamp((clip.stabilization ?? 0) / 100, 0, 1);
    if (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement && stabStrength > 0.01) {
      const stab = estimateVideoFrameShift(
        `${clip.id}:${asset.id}`,
        el,
        sampleTime,
        stabStrength,
        width,
        height
      );
      stabShiftX = stab.offsetX;
      stabShiftY = stab.offsetY;
      stabCropScale = stab.cropScale;
    }

    const sxMult = clamp((clip.scaleX ?? 100) / 100, 0.05, 5);
    const syMult = clamp((clip.scaleY ?? 100) / 100, 0.05, 5);
    const drawW = srcW * baseScale * userScale * sxMult * kbScale * stabCropScale;
    const drawH = srcH * baseScale * userScale * syMult * kbScale * stabCropScale;

    const centerX = width / 2 + (evalT.x / 100) * width + kbPanX + stabShiftX;
    const centerY = height / 2 + (evalT.y / 100) * height + kbPanY + stabShiftY;

    const localClipTime = clamp(sampleTime - clip.startTime, 0, clip.duration);
    const clipMediaTime =
      typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement && Number.isFinite(el.currentTime)
        ? el.currentTime
        : clip.sourceOffset + localClipTime * clip.speed;
    const rawCutoutEl: CanvasImageSource =
      typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLImageElement === false && el instanceof HTMLVideoElement
        ? !el.seeking && el.readyState >= 2
          ? el
          : drawSource
        : drawSource;
    const finalSource = processVisualClipEffects(
      drawSource,
      rawCutoutEl,
      srcW,
      srcH,
      clip,
      asset,
      clipMediaTime
    );

    const needsTransformWrap =
      Math.abs(evalT.rotation) > 0.05 || clip.flipH || clip.flipV || hasDirectionalCrop;
    if (needsTransformWrap) {
      targetCtx.save();
      targetCtx.translate(centerX, centerY);
      if (Math.abs(evalT.rotation) > 0.05) {
        targetCtx.rotate((evalT.rotation * Math.PI) / 180);
      }
      if (clip.flipH || clip.flipV) {
        targetCtx.scale(clip.flipH ? -1 : 1, clip.flipV ? -1 : 1);
      }
      if (hasDirectionalCrop) {
        const cropLocalX = -drawW / 2 + drawW * cL;
        const cropLocalY = -drawH / 2 + drawH * cT;
        const cropLocalW = Math.max(2, drawW * (1 - cL - cR));
        const cropLocalH = Math.max(2, drawH * (1 - cT - cB));
        targetCtx.beginPath();
        targetCtx.rect(cropLocalX, cropLocalY, cropLocalW, cropLocalH);
        targetCtx.clip();
      }
      targetCtx.drawImage(finalSource, -drawW / 2, -drawH / 2, drawW, drawH);
      targetCtx.restore();
    } else {
      targetCtx.drawImage(finalSource, centerX - drawW / 2, centerY - drawH / 2, drawW, drawH);
    }
  };

  const drawSingleVisual = (
    clip: TimelineClip,
    sampleTime: number,
    withTransitions: boolean
  ) => {
    const asset = assetById.get(clip.assetId);
    if (!asset) return;

    const localTime = clamp(sampleTime - clip.startTime, 0, clip.duration);
    const progress = clip.duration > 0 ? clamp(localTime / clip.duration, 0, 1) : 0;
    const evalT = evaluateClipTransform(clip, localTime);
    let alpha = computeFadeAlpha(clip, localTime, evalT.opacity);

    const trans = withTransitions
      ? computeClipTransitionEffect(clip, localTime, width, height).effect
      : null;
    const animFx = computeClipAnimationEffect(clip, localTime, width, height);

    if (trans) {
      alpha *= trans.alphaMult;
    }
    alpha *= animFx.alphaMult;
    if (alpha <= 0.001) return;

    const fx = clip.fxPreset ?? 'none';
    const fxStrength = clamp((clip.fxIntensity ?? 75) / 100, 0, 1);

    const hasActiveMask = Boolean(clip.maskShape && clip.maskShape !== 'none');
    const needsBlendScratch = needsBlendScratchCanvas(clip.blendMode, clip.blendIntensity);
    const outerCtx = ctx;
    let renderTargetCtx = ctx;
    let maskHostCanvas: HTMLCanvasElement | null = null;
    let blendScratchCanvas: HTMLCanvasElement | null = null;

    if (hasActiveMask) {
      maskHostCanvas = getScratchCanvas('maskTarget', width, height);
      const mCtx = maskHostCanvas.getContext('2d');
      if (mCtx) {
        mCtx.clearRect(0, 0, width, height);
        renderTargetCtx = mCtx;
      }
    } else if (needsBlendScratch) {
      blendScratchCanvas = getScratchCanvas('visualBlendTarget', width, height);
      const vCtx = blendScratchCanvas.getContext('2d');
      if (vCtx) {
        vCtx.clearRect(0, 0, width, height);
        renderTargetCtx = vCtx;
      }
    }

    const drawCtx = renderTargetCtx;
    drawCtx.save();
    drawCtx.globalAlpha = alpha;

    if (trans?.clipMode) {
      drawCtx.beginPath();
      if (trans.clipMode.kind === 'rect') {
        drawCtx.rect(trans.clipMode.x, trans.clipMode.y, trans.clipMode.w, trans.clipMode.h);
      } else {
        drawCtx.arc(
          trans.clipMode.cx,
          trans.clipMode.cy,
          Math.max(0, trans.clipMode.r),
          0,
          Math.PI * 2
        );
      }
      drawCtx.clip();
    }

    if (animFx.clipCenterFracX !== undefined) {
      const revealW = width * clamp(animFx.clipCenterFracX, 0.01, 1);
      drawCtx.beginPath();
      drawCtx.rect((width - revealW) / 2, 0, revealW, height);
      drawCtx.clip();
    }

    const totalOffX = (trans?.offsetX ?? 0) + animFx.offsetX;
    const totalOffY = (trans?.offsetY ?? 0) + animFx.offsetY;
    const totalScaleX = (trans?.scaleMult ?? 1) * animFx.scaleX;
    const totalScaleY = (trans?.scaleMult ?? 1) * animFx.scaleY;
    const totalRotate = (trans?.rotateRad ?? 0) + animFx.rotateRad;
    const totalSkewX = animFx.skewXRad;

    if (
      totalOffX !== 0 ||
      totalOffY !== 0 ||
      totalScaleX !== 1 ||
      totalScaleY !== 1 ||
      totalRotate !== 0 ||
      totalSkewX !== 0
    ) {
      drawCtx.translate(width / 2 + totalOffX, height / 2 + totalOffY);
      if (totalRotate !== 0) drawCtx.rotate(totalRotate);
      if (totalSkewX !== 0) drawCtx.transform(1, 0, Math.tan(totalSkewX), 1, 0, 0);
      if (totalScaleX !== 1 || totalScaleY !== 1) drawCtx.scale(totalScaleX, totalScaleY);
      drawCtx.translate(-width / 2, -height / 2);
    }

    const filterStr = buildFilterString(
      clip,
      width,
      (trans?.extraBlurPx ?? 0) + animFx.extraBlurPx
    );

    const standaloneMotionBlur = clamp((clip.motionBlur ?? 0) / 100, 0, 1);
    const motionBlurStrength =
      fx === 'motion-blur' ? Math.max(fxStrength, standaloneMotionBlur) : standaloneMotionBlur;

    const hasOtherBufferFx =
      fxStrength > 0.01 &&
      (fx === 'mosaic' ||
        fx === 'mosaic-glass' ||
        fx === 'crystal-facets' ||
        fx === 'pixel-8bit' ||
        fx === 'led-matrix' ||
        fx === 'radial-blur' ||
        fx === 'spin-blur' ||
        fx === 'edge-blur' ||
        fx === 'tilt-shift' ||
        fx === 'mirror-kaleido' ||
        fx === 'kaleidoscope' ||
        fx === 'quad-split' ||
        fx === 'chromatic-shake' ||
        fx === 'rgb-beat-split' ||
        fx === 'vhs-glitch' ||
        fx === 'tv-static');

    const needsBufferPass = hasOtherBufferFx || motionBlurStrength > 0.01;

    if (needsBufferPass) {
      const buf = getScratchCanvas('primary', width, height);
      const bCtx = buf.getContext('2d');
      if (bCtx) {
        bCtx.save();
        bCtx.clearRect(0, 0, width, height);
        bCtx.filter = filterStr;
        drawRawVisualMedia(bCtx, clip, asset, progress, sampleTime, evalT);
        bCtx.restore();

        if (
          fx === 'mosaic' ||
          fx === 'mosaic-glass' ||
          fx === 'crystal-facets' ||
          fx === 'pixel-8bit' ||
          fx === 'led-matrix'
        ) {
          const factor = fx === 'pixel-8bit' ? 54 : fx === 'led-matrix' ? 32 : 42;
          const blockPx = Math.max(6, Math.round((width / 1280) * (10 + factor * fxStrength)));
          const smallW = Math.max(8, Math.round(width / blockPx));
          const smallH = Math.max(6, Math.round(height / blockPx));
          const tiny = getScratchCanvas('tiny', smallW, smallH);
          const tCtx = tiny.getContext('2d');
          if (tCtx) {
            tCtx.clearRect(0, 0, smallW, smallH);
            tCtx.imageSmoothingEnabled = true;
            tCtx.drawImage(buf, 0, 0, smallW, smallH);

            drawCtx.save();
            drawCtx.imageSmoothingEnabled = false;
            drawCtx.drawImage(tiny, 0, 0, width, height);
            drawCtx.imageSmoothingEnabled = true;

            if (fx === 'mosaic-glass' || fx === 'crystal-facets' || fx === 'led-matrix') {
              const step = width / smallW;
              drawCtx.strokeStyle =
                fx === 'led-matrix'
                  ? `rgba(4, 6, 12, ${(0.55 * fxStrength).toFixed(3)})`
                  : fx === 'crystal-facets'
                  ? `rgba(255, 255, 255, ${(0.22 * fxStrength).toFixed(3)})`
                  : `rgba(255, 255, 255, ${(0.12 * fxStrength).toFixed(3)})`;
              drawCtx.lineWidth = Math.max(1, (width / 1280) * (fx === 'led-matrix' ? 2 : 1));
              drawCtx.beginPath();
              for (let x = 0; x <= width; x += step) {
                drawCtx.moveTo(x, 0);
                drawCtx.lineTo(x, height);
              }
              for (let y = 0; y <= height; y += step) {
                drawCtx.moveTo(0, y);
                drawCtx.lineTo(width, y);
              }
              drawCtx.stroke();

              if (fx === 'mosaic-glass') {
                drawCtx.fillStyle = `rgba(226, 232, 240, ${(0.07 * fxStrength).toFixed(3)})`;
                drawCtx.fillRect(0, 0, width, height);
              }
            }
            drawCtx.restore();
          } else {
            drawCtx.drawImage(buf, 0, 0, width, height);
          }
        } else if (fx === 'radial-blur') {
          drawCtx.drawImage(buf, 0, 0, width, height);
          drawCtx.save();
          const steps = [1.025, 1.055, 1.09, 1.13];
          for (let i = 0; i < steps.length; i++) {
            const s = 1 + (steps[i] - 1) * fxStrength;
            drawCtx.globalAlpha = alpha * (0.24 - i * 0.04) * fxStrength;
            const dw = width * s;
            const dh = height * s;
            drawCtx.drawImage(buf, (width - dw) / 2, (height - dh) / 2, dw, dh);
          }
          drawCtx.restore();
        } else if (fx === 'spin-blur') {
          drawCtx.drawImage(buf, 0, 0, width, height);
          drawCtx.save();
          const angles = [-0.07, -0.035, 0.035, 0.07];
          drawCtx.globalAlpha = alpha * 0.22 * fxStrength;
          for (const ang of angles) {
            drawCtx.save();
            drawCtx.translate(width / 2, height / 2);
            drawCtx.rotate(ang * fxStrength);
            drawCtx.drawImage(buf, -width / 2, -height / 2, width, height);
            drawCtx.restore();
          }
          drawCtx.restore();
        } else if (!hasOtherBufferFx && motionBlurStrength > 0.01) {
          drawDirectionalMotionBlur(drawCtx, buf, width, height, motionBlurStrength, alpha);
        } else if (fx === 'tilt-shift' || fx === 'edge-blur') {
          drawCtx.drawImage(buf, 0, 0, width, height);
          const blurBuf = getScratchCanvas('secondary', width, height);
          const blCtx = blurBuf.getContext('2d');
          if (blCtx) {
            blCtx.save();
            blCtx.clearRect(0, 0, width, height);
            blCtx.filter = `blur(${Math.max(4, Math.round((width / 1280) * 20 * fxStrength))}px)`;
            blCtx.drawImage(buf, 0, 0, width, height);
            blCtx.restore();

            if (fx === 'tilt-shift') {
              const bands = [
                { y: 0, h: height * 0.24, a: 0.96 },
                { y: height * 0.2, h: height * 0.14, a: 0.55 },
                { y: height * 0.66, h: height * 0.14, a: 0.55 },
                { y: height * 0.76, h: height * 0.24, a: 0.96 },
              ];
              for (const b of bands) {
                drawCtx.save();
                drawCtx.globalAlpha = alpha * b.a;
                drawCtx.drawImage(blurBuf, 0, b.y, width, b.h, 0, b.y, width, b.h);
                drawCtx.restore();
              }
            } else {
              // Radial edge blur keeping center crisp
              const radMask = getScratchCanvas('edgeBlurMask', width, height);
              const rmCtx = radMask.getContext('2d');
              if (rmCtx) {
                rmCtx.clearRect(0, 0, width, height);
                rmCtx.drawImage(blurBuf, 0, 0, width, height);
                rmCtx.globalCompositeOperation = 'destination-out';
                const rg = rmCtx.createRadialGradient(
                  width / 2,
                  height / 2,
                  Math.min(width, height) * 0.18,
                  width / 2,
                  height / 2,
                  Math.max(width, height) * 0.56
                );
                rg.addColorStop(0, 'rgba(0,0,0,1)');
                rg.addColorStop(1, 'rgba(0,0,0,0)');
                rmCtx.fillStyle = rg;
                rmCtx.fillRect(0, 0, width, height);
                rmCtx.globalCompositeOperation = 'source-over';
                drawCtx.drawImage(radMask, 0, 0, width, height);
              }
            }
          }
        } else if (fx === 'mirror-kaleido') {
          const halfW = width / 2;
          drawCtx.drawImage(buf, 0, 0, halfW, height, 0, 0, halfW, height);
          drawCtx.save();
          drawCtx.translate(width, 0);
          drawCtx.scale(-1, 1);
          drawCtx.drawImage(buf, 0, 0, halfW, height, 0, 0, halfW, height);
          drawCtx.restore();
        } else if (fx === 'kaleidoscope') {
          const hw = width / 2;
          const hh = height / 2;
          drawCtx.drawImage(buf, 0, 0, hw, hh, 0, 0, hw, hh);
          drawCtx.save();
          drawCtx.translate(width, 0);
          drawCtx.scale(-1, 1);
          drawCtx.drawImage(buf, 0, 0, hw, hh, 0, 0, hw, hh);
          drawCtx.restore();
          drawCtx.save();
          drawCtx.translate(0, height);
          drawCtx.scale(1, -1);
          drawCtx.drawImage(buf, 0, 0, hw, hh, 0, 0, hw, hh);
          drawCtx.restore();
          drawCtx.save();
          drawCtx.translate(width, height);
          drawCtx.scale(-1, -1);
          drawCtx.drawImage(buf, 0, 0, hw, hh, 0, 0, hw, hh);
          drawCtx.restore();
        } else if (fx === 'quad-split') {
          const hw = width / 2;
          const hh = height / 2;
          drawCtx.drawImage(buf, 0, 0, hw, hh);
          drawCtx.drawImage(buf, hw, 0, hw, hh);
          drawCtx.drawImage(buf, 0, hh, hw, hh);
          drawCtx.drawImage(buf, hw, hh, hw, hh);
          drawCtx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
          drawCtx.lineWidth = Math.max(1.5, width / 640);
          drawCtx.beginPath();
          drawCtx.moveTo(hw, 0);
          drawCtx.lineTo(hw, height);
          drawCtx.moveTo(0, hh);
          drawCtx.lineTo(width, hh);
          drawCtx.stroke();
        } else if (fx === 'chromatic-shake' || fx === 'rgb-beat-split') {
          const isBeat = fx === 'rgb-beat-split';
          const beatEnv = isBeat ? 0.35 + 0.65 * Math.exp(-((sampleTime * 2.2) % 1) * 5.0) : 1;
          const jitterX = Math.sin(sampleTime * 42) * width * (isBeat ? 0.005 : 0.012) * fxStrength * beatEnv;
          const jitterY = Math.cos(sampleTime * 35) * height * (isBeat ? 0.004 : 0.008) * fxStrength * beatEnv;
          const rgbSplit = width * (isBeat ? 0.022 : 0.018) * fxStrength * beatEnv;
          drawCtx.drawImage(buf, jitterX, jitterY, width, height);
          drawCtx.save();
          drawCtx.globalCompositeOperation = 'screen';
          drawCtx.globalAlpha = alpha * (isBeat ? 0.48 : 0.42) * fxStrength * beatEnv;
          drawCtx.drawImage(buf, jitterX - rgbSplit, jitterY, width, height);
          drawCtx.drawImage(buf, jitterX + rgbSplit, jitterY, width, height);
          drawCtx.restore();
        } else if (fx === 'vhs-glitch' || fx === 'tv-static') {
          drawCtx.drawImage(buf, 0, 0, width, height);
          drawCtx.save();
          const drift = Math.sin(sampleTime * 19) * width * 0.018 * fxStrength;
          const sliceY = ((Math.sin(sampleTime * 7.3) * 0.5 + 0.5) * 0.75 + 0.08) * height;
          const sliceH = Math.max(8, height * 0.09);
          drawCtx.drawImage(buf, 0, sliceY, width, sliceH, drift, sliceY, width, sliceH);
          drawCtx.globalCompositeOperation = 'screen';
          drawCtx.globalAlpha = alpha * 0.25 * fxStrength;
          drawCtx.fillStyle = 'rgba(34, 211, 238, 0.35)';
          drawCtx.fillRect(0, sliceY, width, sliceH * 0.45);
          drawCtx.fillStyle = 'rgba(244, 63, 94, 0.35)';
          drawCtx.fillRect(0, sliceY + sliceH * 0.45, width, sliceH * 0.55);

          if (fx === 'tv-static') {
            const seedBase = Math.floor(sampleTime * 24) * 37 + 13;
            const cell = Math.max(4, Math.round(width / 180));
            drawCtx.fillStyle = '#FFFFFF';
            drawCtx.globalAlpha = clamp(0.35 * fxStrength, 0, 1);
            drawCtx.beginPath();
            for (let i = 0; i < 180; i += 2) {
              const h1 = Math.sin(seedBase + i * 19.31) * 43758.5453;
              const h2 = Math.sin(seedBase + i * 73.17) * 24634.6345;
              const sx = (h1 - Math.floor(h1)) * width;
              const sy = (h2 - Math.floor(h2)) * height;
              drawCtx.rect(sx, sy, cell * 2, cell);
            }
            drawCtx.fill();

            drawCtx.fillStyle = '#94A3B8';
            drawCtx.globalAlpha = clamp(0.25 * fxStrength, 0, 1);
            drawCtx.beginPath();
            for (let i = 1; i < 180; i += 2) {
              const h1 = Math.sin(seedBase + i * 19.31) * 43758.5453;
              const h2 = Math.sin(seedBase + i * 73.17) * 24634.6345;
              const sx = (h1 - Math.floor(h1)) * width;
              const sy = (h2 - Math.floor(h2)) * height;
              drawCtx.rect(sx, sy, cell * 2, cell);
            }
            drawCtx.fill();
          }
          drawCtx.restore();
        }
        if (hasOtherBufferFx && standaloneMotionBlur > 0.01) {
          // Overlay directional streaks when standalone Motion Blur is stacked with another buffer FX
          drawDirectionalMotionBlur(drawCtx, buf, width, height, standaloneMotionBlur, alpha * 0.45);
        }
      }
    } else {
      const animExtraBlur = (trans?.extraBlurPx ?? 0) + animFx.extraBlurPx;
      const scaledExtraBlur = (animExtraBlur * width) / 1280;
      if (isLivePlayback && animExtraBlur > 1.2 && (clip.blur ?? 0) <= 0.1 && typeof document !== 'undefined') {
        const animSrcBuf = getScratchCanvas('animBlurSrc', width, height);
        const asCtx = animSrcBuf.getContext('2d');
        if (asCtx) {
          const baseFilterNoBlur = buildFilterString(clip, width, 0);
          asCtx.save();
          asCtx.clearRect(0, 0, width, height);
          asCtx.filter = baseFilterNoBlur;
          drawRawVisualMedia(asCtx, clip, asset, progress, sampleTime, evalT);
          asCtx.filter = 'none';
          asCtx.restore();
          const usedFast = drawFastBlurredImage(
            drawCtx,
            animSrcBuf,
            0,
            0,
            width,
            height,
            scaledExtraBlur,
            '',
            4
          );
          if (!usedFast) {
            drawCtx.filter = filterStr;
            drawRawVisualMedia(drawCtx, clip, asset, progress, sampleTime, evalT);
            drawCtx.filter = 'none';
          }
        } else {
          drawCtx.filter = filterStr;
          drawRawVisualMedia(drawCtx, clip, asset, progress, sampleTime, evalT);
          drawCtx.filter = 'none';
        }
      } else {
        drawCtx.filter = filterStr;
        drawRawVisualMedia(drawCtx, clip, asset, progress, sampleTime, evalT);
        drawCtx.filter = 'none';
      }
    }

    const filterCfg = FILTER_PRESET_VALUES[clip.filterPreset];
    if (filterCfg?.tintColor && filterCfg.tintAlpha && filterCfg.tintAlpha > 0) {
      drawCtx.save();
      drawCtx.globalCompositeOperation = filterCfg.tintBlend ?? 'overlay';
      drawCtx.globalAlpha = clamp(alpha * filterCfg.tintAlpha, 0, 1);
      drawCtx.fillStyle = filterCfg.tintColor;
      drawCtx.fillRect(0, 0, width, height);
      drawCtx.restore();
    }

    if (clip.vignette > 0) {
      const strength = clamp(clip.vignette / 100, 0, 1) * 0.78;
      const rad = drawCtx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.25,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.72
      );
      rad.addColorStop(0, 'rgba(0,0,0,0)');
      rad.addColorStop(1, `rgba(0,0,0,${strength.toFixed(3)})`);
      drawCtx.fillStyle = rad;
      drawCtx.fillRect(0, 0, width, height);
    }

    // Glowing Color Aura
    const glowStrength = clamp((clip.glowIntensity ?? 0) / 100, 0, 1);
    const glowRgb = hexToRgb(clip.glowColor || '#38BDF8');

    if (glowStrength > 0.01) {
      drawCtx.save();
      drawCtx.globalCompositeOperation = 'screen';
      const aura = drawCtx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.15,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.78
      );
      aura.addColorStop(0, `rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, ${(glowStrength * 0.14).toFixed(3)})`);
      aura.addColorStop(0.65, `rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, ${(glowStrength * 0.28).toFixed(3)})`);
      aura.addColorStop(1, `rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, ${(glowStrength * 0.48).toFixed(3)})`);
      drawCtx.fillStyle = aura;
      drawCtx.fillRect(0, 0, width, height);

      const edgePx = Math.max(2, Math.round(Math.min(width, height) * 0.008));
      drawCtx.strokeStyle = `rgba(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b}, ${(glowStrength * 0.65).toFixed(3)})`;
      drawCtx.lineWidth = edgePx * 2;
      drawCtx.shadowColor = `rgb(${glowRgb.r}, ${glowRgb.g}, ${glowRgb.b})`;
      const rawShadowBlur = Math.max(12, Math.round(Math.min(width, height) * 0.04 * glowStrength));
      drawCtx.shadowBlur = options?.fastExport ? Math.min(12, rawShadowBlur) : rawShadowBlur;
      drawCtx.strokeRect(0, 0, width, height);
      drawCtx.restore();
    }

    // Stylize, Cinema & Light Visual FX overlay passes
    if (fx !== 'none' && fxStrength > 0.01) {
      drawVisualFxOverlayPass(
        drawCtx,
        width,
        height,
        fx,
        fxStrength,
        sampleTime,
        localTime,
        clip.duration
      );
    }

    if (fx === 'frame-electro' && fxStrength > 0.01 && (!clip.framePreset || clip.framePreset === 'none')) {
      drawFrameOverlay(
        drawCtx,
        width,
        height,
        'electro-frame',
        clip.glowColor || '#22D3EE',
        Math.max(25, Math.round(fxStrength * 85)),
        sampleTime
      );
    }

    // Famous Frame overlay
    if (clip.framePreset && clip.framePreset !== 'none') {
      drawFrameOverlay(
        drawCtx,
        width,
        height,
        clip.framePreset,
        clip.frameColor || clip.glowColor || '#38BDF8',
        clip.frameThickness ?? 50,
        sampleTime
      );
    }

    // Optional transition overlay passes
    if (trans?.overlayKind && trans.overlayStrength > 0.01) {
      const s = clamp(trans.overlayStrength, 0, 1);
      if (trans.overlayKind === 'flash-white') {
        drawCtx.fillStyle = `rgba(255, 255, 255, ${(s * 0.92).toFixed(3)})`;
        drawCtx.fillRect(0, 0, width, height);
      } else if (trans.overlayKind === 'dip-black') {
        drawCtx.fillStyle = `rgba(5, 6, 8, ${(s * 0.65).toFixed(3)})`;
        drawCtx.fillRect(0, 0, width, height);
      } else if (trans.overlayKind === 'film-burn') {
        const grad = drawCtx.createRadialGradient(
          width * (0.25 + (1 - s) * 0.5),
          height * 0.45,
          0,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.85
        );
        grad.addColorStop(0, `rgba(254, 243, 199, ${(s * 0.85).toFixed(3)})`);
        grad.addColorStop(0.4, `rgba(245, 158, 11, ${(s * 0.55).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(180, 83, 9, 0)');
        drawCtx.fillStyle = grad;
        drawCtx.fillRect(0, 0, width, height);
      } else if (trans.overlayKind === 'glitch-rgb') {
        const bandH = Math.max(8, Math.round(height * 0.08));
        drawCtx.fillStyle = `rgba(34, 211, 238, ${(s * 0.25).toFixed(3)})`;
        drawCtx.fillRect(0, height * 0.22, width, bandH);
        drawCtx.fillStyle = `rgba(244, 63, 94, ${(s * 0.25).toFixed(3)})`;
        drawCtx.fillRect(0, height * 0.62, width, bandH * 1.4);
      }
    }

    drawCtx.restore();

    // Composite clip mask (shape, linear gradient, or custom PNG design) onto outerCtx
    if (hasActiveMask && maskHostCanvas) {
      const mCtx = maskHostCanvas.getContext('2d');
      const alphaMaskCanvas = getScratchCanvas('maskAlpha', width, height);
      const aCtx = alphaMaskCanvas.getContext('2d');
      if (mCtx && aCtx) {
        const cx = width / 2 + ((clip.maskCenterX ?? 0) / 100) * width;
        const cy = height / 2 + ((clip.maskCenterY ?? 0) / 100) * height;
        const mw = Math.max(24, ((clip.maskWidth ?? 68) / 100) * width);
        const mh = Math.max(24, ((clip.maskHeight ?? 68) / 100) * height);
        const featherPx = Math.round(((clip.maskFeather ?? 0) * width) / 1280);

        aCtx.save();
        aCtx.clearRect(0, 0, width, height);
        aCtx.filter = featherPx > 0 ? `blur(${featherPx}px)` : 'none';

        if (clip.maskShape === 'linear-gradient') {
          const lg = aCtx.createLinearGradient(0, cy - mh / 2, 0, cy + mh / 2);
          lg.addColorStop(0, 'rgba(255,255,255,1)');
          lg.addColorStop(1, 'rgba(255,255,255,0)');
          aCtx.fillStyle = lg;
          aCtx.fillRect(0, 0, width, height);
        } else if (clip.maskShape === 'radial-gradient') {
          const radR = Math.max(24, Math.min(mw, mh) / 2);
          const rg = aCtx.createRadialGradient(cx, cy, radR * 0.28, cx, cy, radR);
          rg.addColorStop(0, 'rgba(255,255,255,1)');
          rg.addColorStop(0.65, 'rgba(255,255,255,0.65)');
          rg.addColorStop(1, 'rgba(255,255,255,0)');
          aCtx.fillStyle = rg;
          aCtx.fillRect(0, 0, width, height);
        } else if (clip.maskShape === 'freehand') {
          const pts = clip.freehandPoints;
          if (pts && pts.length >= 3) {
            const offsetX = ((clip.maskCenterX ?? 0) / 100) * width;
            const offsetY = ((clip.maskCenterY ?? 0) / 100) * height;
            aCtx.fillStyle = '#FFFFFF';
            aCtx.beginPath();
            const mapPt = (p: { x: number; y: number }) => ({
              x: p.x * width + offsetX,
              y: p.y * height + offsetY,
            });
            const p0 = mapPt(pts[0]);
            aCtx.moveTo(p0.x, p0.y);
            for (let i = 1; i < pts.length - 1; i++) {
              const curr = mapPt(pts[i]);
              const next = mapPt(pts[i + 1]);
              aCtx.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) / 2, (curr.y + next.y) / 2);
            }
            const last = mapPt(pts[pts.length - 1]);
            aCtx.lineTo(last.x, last.y);
            aCtx.closePath();
            aCtx.fill();
          } else {
            aCtx.fillStyle = '#FFFFFF';
            aCtx.fillRect(0, 0, width, height);
          }
        } else if (clip.maskShape === 'custom' && clip.customMaskId) {
          const customEl = mediaMap.get(`mask:${clip.customMaskId}`);
          const isReadyCustom =
            (customEl instanceof HTMLImageElement && customEl.complete && customEl.naturalWidth > 0) ||
            (typeof ImageBitmap !== 'undefined' && customEl instanceof ImageBitmap && customEl.width > 0);
          if (isReadyCustom) {
            aCtx.drawImage(customEl, cx - mw / 2, cy - mh / 2, mw, mh);
          } else {
            aCtx.fillStyle = '#FFFFFF';
            aCtx.fillRect(0, 0, width, height);
          }
        } else {
          aCtx.fillStyle = '#FFFFFF';
          drawMaskShapePath(aCtx, clip.maskShape!, cx, cy, mw, mh);
          aCtx.fill();
        }
        aCtx.restore();

        mCtx.save();
        mCtx.globalCompositeOperation = clip.maskInvert ? 'destination-out' : 'destination-in';
        mCtx.drawImage(alphaMaskCanvas, 0, 0, width, height);
        mCtx.restore();

        compositeLayerWithBlend(outerCtx, maskHostCanvas, width, height, clip.blendMode, clip.blendIntensity);
      }
    } else if (blendScratchCanvas && needsBlendScratch) {
      compositeLayerWithBlend(outerCtx, blendScratchCanvas, width, height, clip.blendMode, clip.blendIntensity);
    }
  };

  const drawSingleTitleClip = (clip: TimelineClip) => {
    const cfg = clip.textConfig;
    const hasSocialLt = Boolean(
      cfg?.lowerThirdVariant && (cfg.socialPlatform || cfg.lowerThirdBadgeIcon)
    );
    if (!cfg || (!hasSocialLt && !cfg.text.trim())) return;

    const needsTitleBlend = needsBlendScratchCanvas(clip.blendMode, clip.blendIntensity);
    let tCtx = ctx;
    let titleScratch: HTMLCanvasElement | null = null;
    if (needsTitleBlend) {
      titleScratch = getScratchCanvas('titleBlendTarget', width, height);
      const sCtx = titleScratch.getContext('2d');
      if (sCtx) {
        sCtx.clearRect(0, 0, width, height);
        tCtx = sCtx;
      }
    }

    tCtx.save();
    const layout = computeTextLayout(tCtx, width, height, time, clip);
    if (!layout) {
      tCtx.restore();
      return;
    }

    const {
      alpha,
      fontSizePx,
      lineHeight,
      lines,
      totalHeight,
      maxLineW,
      posX,
      posY,
      boxX,
      boxY,
      boxW,
      boxH,
      socialLowerThird,
    } = layout;
    tCtx.globalAlpha = alpha;

    const localTime = clamp(time - clip.startTime, 0, clip.duration);
    const titleEval = evaluateClipTransform(clip, localTime);
    const titleAnim = computeClipAnimationEffect(clip, localTime, width, height);
    if (titleAnim.clipCenterFracX !== undefined) {
      const revealW = boxW * clamp(titleAnim.clipCenterFracX, 0.02, 1);
      tCtx.beginPath();
      tCtx.rect(posX - revealW / 2, boxY - 24, revealW, boxH + 48);
      tCtx.clip();
    }
    const totalTitleRotRad = (titleEval.rotation * Math.PI) / 180 + titleAnim.rotateRad;
    const hasTitleTransform =
      Math.abs(totalTitleRotRad) > 0.002 ||
      Math.abs(titleAnim.skewXRad) > 0.002 ||
      Math.abs(titleAnim.scaleX - titleAnim.scaleY) > 0.002;
    if (hasTitleTransform) {
      tCtx.save();
      tCtx.translate(posX, posY);
      if (Math.abs(totalTitleRotRad) > 0.002) tCtx.rotate(totalTitleRotRad);
      if (Math.abs(titleAnim.skewXRad) > 0.002) {
        tCtx.transform(1, 0, Math.tan(titleAnim.skewXRad), 1, 0, 0);
      }
      if (Math.abs(titleAnim.scaleX - titleAnim.scaleY) > 0.002) {
        const avgS = Math.max(0.05, (titleAnim.scaleX + titleAnim.scaleY) / 2);
        tCtx.scale(titleAnim.scaleX / avgS, titleAnim.scaleY / avgS);
      }
      tCtx.translate(-posX, -posY);
    }

    if (socialLowerThird) {
      if (socialLowerThird.iconScale > 0.01) {
        tCtx.save();
        tCtx.translate(posX, posY);
        drawSocialLowerThirdBannerLayer(tCtx, localTime, {
          variant: socialLowerThird.variant,
          primaryColor: socialLowerThird.primaryColor,
          accentColor: socialLowerThird.accentColor,
          badgeR: socialLowerThird.badgeR,
          badgeX: socialLowerThird.badgeX,
          barLeft: socialLowerThird.barLeft,
          curBarRight: socialLowerThird.curBarRight,
          curBarW: socialLowerThird.curBarW,
          barH: socialLowerThird.barH,
          barRadius: socialLowerThird.barRadius,
          barReveal: socialLowerThird.barReveal,
          floatBobY: socialLowerThird.floatBobY,
          sizePx: socialLowerThird.sizePx,
        });
        tCtx.restore();
      }
    } else if (cfg.hasScrim) {
      const padX = fontSizePx * 0.65;
      const padY = fontSizePx * 0.4;
      const scrimW = maxLineW + padX * 2;
      const scrimH = totalHeight + padY * 2;

      let scrimX = posX - scrimW / 2;
      if (cfg.align === 'left') scrimX = posX - padX;
      if (cfg.align === 'right') scrimX = posX - maxLineW - padX;
      const scrimY = posY - scrimH / 2;

      const radius = Math.max(6, fontSizePx * 0.2);
      const bgRgb = hexToRgb(cfg.captionBgColor || '#090B10');
      tCtx.fillStyle = `rgba(${bgRgb.r}, ${bgRgb.g}, ${bgRgb.b}, ${clamp(cfg.scrimOpacity / 100, 0.1, 0.95)})`;
      tCtx.beginPath();
      tCtx.roundRect(scrimX, scrimY, scrimW, scrimH, radius);
      tCtx.fill();
    }

    const slTextShiftX = socialLowerThird
      ? -(1 - socialLowerThird.barReveal) * socialLowerThird.sizePx * 0.16
      : 0;
    const textPosX = (socialLowerThird ? socialLowerThird.textAnchorX : posX) + slTextShiftX;
    const textOffsetY = socialLowerThird
      ? socialLowerThird.floatBobY + socialLowerThird.textYOffset
      : 0;
    const startY = posY + textOffsetY - ((lines.length - 1) * lineHeight) / 2;
    const canDrawLowerThirdText =
      !socialLowerThird ||
      (socialLowerThird.iconScale > 0.01 && socialLowerThird.barReveal > 0.18 && lines.length > 0);
    const slTextAlpha = socialLowerThird
      ? clamp((socialLowerThird.barReveal - 0.18) / 0.44, 0, 1)
      : 1;

    if (canDrawLowerThirdText && lines.length > 0) {
      tCtx.save();
      if (socialLowerThird) {
        tCtx.globalAlpha = alpha * slTextAlpha;
        const v = socialLowerThird.variant;
        const isFreeVertical =
          v === 'minimal-line' ||
          v === 'underline-brush' ||
          v === 'editorial-brackets' ||
          v === 'typewriter-tag';
        if (!isFreeVertical) {
          const clipLeft =
            posX +
            (socialLowerThird.platform || (socialLowerThird.badgeIcon && socialLowerThird.badgeIcon !== 'none')
              ? socialLowerThird.badgeX + socialLowerThird.badgeR * 0.72
              : socialLowerThird.barLeft);
          const extraRight =
            v === 'kinetic-ribbon' || v === 'double-slash' ? socialLowerThird.sizePx * 0.16 : 0;
          const clipRight = posX + socialLowerThird.curBarRight + extraRight;
          if (clipRight > clipLeft) {
            tCtx.beginPath();
            tCtx.rect(
              clipLeft,
              posY + socialLowerThird.floatBobY - socialLowerThird.barH / 2 - 6,
              clipRight - clipLeft,
              socialLowerThird.barH + 12
            );
            tCtx.clip();
          }
        } else {
          const clipLeft = posX + socialLowerThird.barLeft - 8;
          const clipRight = posX + socialLowerThird.curBarRight + 4;
          if (clipRight > clipLeft) {
            tCtx.beginPath();
            tCtx.rect(clipLeft, boxY - 12, clipRight - clipLeft, boxH + 24);
            tCtx.clip();
          }
        }
      }

      const titleGlowStrength = clamp((clip.glowIntensity ?? 0) / 100, 0, 1);
      const titleGlowColor = clip.glowColor || '#38BDF8';
      const titleFx = clip.fxPreset ?? 'none';
      const titleFxStrength = clamp((clip.fxIntensity ?? 75) / 100, 0, 1);

      const rawAnimBlurPx = titleAnim.extraBlurPx > 0.3 ? (titleAnim.extraBlurPx * width) / 1280 : 0;
      const animBlurPx = isLivePlayback ? Math.min(rawAnimBlurPx, 4.5) : rawAnimBlurPx;
      if (titleFx === 'gaussian-blur' || titleFx === 'frosted-glass' || animBlurPx > 0.3) {
        const fxBlur =
          titleFx === 'gaussian-blur' || titleFx === 'frosted-glass'
            ? Math.max(1, Math.round(fontSizePx * 0.12 * titleFxStrength))
            : 0;
        tCtx.filter = `blur(${(fxBlur + animBlurPx).toFixed(1)}px)`;
      }

      if (titleFx === 'prism-rgb' || titleFx === 'chromatic-shake' || titleFx === 'rgb-beat-split') {
        const offset = Math.max(2, fontSizePx * 0.05);
        tCtx.save();
        tCtx.shadowColor = 'transparent';
        tCtx.shadowBlur = 0;
        tCtx.globalAlpha = alpha * slTextAlpha * 0.65;
        tCtx.fillStyle = '#22D3EE';
        lines.forEach((line, idx) => {
          tCtx.fillText(line, textPosX - offset, startY + idx * lineHeight);
        });
        tCtx.fillStyle = '#F43F5E';
        lines.forEach((line, idx) => {
          tCtx.fillText(line, textPosX + offset, startY + idx * lineHeight);
        });
        tCtx.restore();
      }

      if (
        titleGlowStrength > 0.01 ||
        titleFx === 'neon-bloom' ||
        titleFx === 'cyber-glow' ||
        titleFx === 'golden-aura' ||
        titleFx === 'aurora-prism' ||
        titleFx === 'viral-vlog-pop' ||
        titleFx === 'y2k-dream-bloom' ||
        titleFx === 'frame-electro'
      ) {
        const effectiveGlow = Math.max(
          titleGlowStrength,
          titleFx === 'neon-bloom' ||
            titleFx === 'cyber-glow' ||
            titleFx === 'golden-aura' ||
            titleFx === 'aurora-prism' ||
            titleFx === 'frame-electro'
            ? 0.65
            : 0
        );
        const activeColor =
          titleFx === 'cyber-glow' && !clip.glowColor
            ? '#EC4899'
            : titleFx === 'golden-aura' && !clip.glowColor
            ? '#F59E0B'
            : titleFx === 'aurora-prism' && !clip.glowColor
            ? '#A855F7'
            : titleGlowColor;

        tCtx.save();
        tCtx.fillStyle = cfg.color;
        tCtx.shadowColor = activeColor;
        tCtx.shadowOffsetX = 0;
        tCtx.shadowOffsetY = 0;
        const glowBlur = Math.max(8, fontSizePx * 0.65 * effectiveGlow);
        tCtx.shadowBlur = options?.fastExport || isLivePlayback ? Math.min(10, glowBlur) : glowBlur;
        lines.forEach((line, idx) => {
          tCtx.fillText(line, textPosX, startY + idx * lineHeight);
        });
        if (!options?.fastExport && !isLivePlayback) {
          tCtx.shadowBlur = Math.max(4, fontSizePx * 0.25 * effectiveGlow);
          lines.forEach((line, idx) => {
            tCtx.fillText(line, textPosX, startY + idx * lineHeight);
          });
        }
        tCtx.restore();
      }

      const baseOutlinePx = Math.max(0, ((cfg.captionOutlineWidth ?? 0) * fontSizePx) / 42);
      const fxOutlineBoostPx =
        titleFx === 'outline' && titleFxStrength > 0.01
          ? (Math.max(2, (clip.borderWidth ?? 4) * titleFxStrength) * fontSizePx) / 42
          : 0;
      const outlinePx = Math.max(baseOutlinePx, fxOutlineBoostPx);
      const outlineColor =
        cfg.captionOutlineWidth && cfg.captionOutlineWidth > 0
          ? cfg.captionOutlineColor || '#050608'
          : titleFx === 'outline'
          ? clip.borderColor || clip.glowColor || '#38BDF8'
          : cfg.captionOutlineColor || '#050608';
      const highlightColor = cfg.captionHighlightColor || '#FACC15';

      if (titleFx === 'border' && titleFxStrength > 0.01) {
        const borderColor = clip.borderColor || clip.glowColor || '#FFFFFF';
        const borderLw = Math.max(2, ((clip.borderWidth ?? 5) * titleFxStrength * fontSizePx) / 48);
        const borderPadX = fontSizePx * 0.65;
        const borderPadY = fontSizePx * 0.4;
        const rectW = maxLineW + borderPadX * 2;
        const rectH = totalHeight + borderPadY * 2;
        let rectX = textPosX - rectW / 2;
        if (cfg.align === 'left') rectX = textPosX - borderPadX;
        if (cfg.align === 'right') rectX = textPosX - maxLineW - borderPadX;
        const rectY = posY + textOffsetY - rectH / 2;
        const borderRadius = Math.max(6, ((clip.borderRounded ?? 12) * fontSizePx) / 48);
        tCtx.save();
        tCtx.strokeStyle = borderColor;
        tCtx.lineWidth = borderLw;
        tCtx.globalAlpha = clamp(alpha * slTextAlpha * ((clip.borderOpacity ?? 100) / 100), 0, 1);
        tCtx.beginPath();
        tCtx.roundRect(rectX, rectY, rectW, rectH, borderRadius);
        tCtx.stroke();
        tCtx.restore();
      }

      const usesLightCapsule =
        Boolean(socialLowerThird) &&
        socialLowerThird!.variant !== 'neon-glow-bar' &&
        socialLowerThird!.variant !== 'glass-frosted' &&
        socialLowerThird!.variant !== 'minimal-line' &&
        socialLowerThird!.variant !== 'glitch-rgb' &&
        socialLowerThird!.variant !== 'gradient-wave' &&
        socialLowerThird!.variant !== 'editorial-brackets' &&
        socialLowerThird!.variant !== 'cyber-hud' &&
        socialLowerThird!.variant !== 'underline-brush' &&
        socialLowerThird!.variant !== 'podcast-wave' &&
        socialLowerThird!.variant !== 'outline-stroke' &&
        socialLowerThird!.variant !== 'typewriter-tag';
      tCtx.shadowColor = usesLightCapsule ? 'transparent' : 'rgba(0, 0, 0, 0.55)';
      tCtx.shadowBlur = usesLightCapsule ? 0 : Math.max(4, fontSizePx * 0.18);
      tCtx.shadowOffsetY = usesLightCapsule ? 0 : Math.max(1, fontSizePx * 0.04);
      tCtx.lineJoin = 'round';
      tCtx.miterLimit = 2;

      const isRtlClip =
        cfg.textDirection === 'rtl'
          ? true
          : cfg.textDirection === 'ltr'
          ? false
          : isRtlText(cfg.text);
      tCtx.direction = isRtlClip ? 'rtl' : 'ltr';

      const activeMode: CaptionActiveMode =
        cfg.captionActiveMode ??
        (cfg.captionWordHighlight
          ? cfg.captionStyle === 'neon-karaoke'
            ? 'active-box'
            : 'word-color'
          : 'none');
      const activeBoxColor = cfg.captionActiveBoxColor || highlightColor;
      const activeBoxRadius = clamp(
        ((cfg.captionActiveBoxRadius ?? 10) * fontSizePx) / 42,
        0,
        fontSizePx * 0.75
      );
      const isNeonBox = cfg.captionStyle === 'neon-karaoke';

      if (activeMode !== 'none') {
        const lineWords = lines.map((l) => l.split(/\s+/).filter(Boolean));
        const flatWords = lineWords.flat();
        const activeWordIdx = getWeightedActiveWordIndex(flatWords, localTime, clip.duration);
        const spaceW = tCtx.measureText(' ').width;
        const prevAlign = tCtx.textAlign;
        tCtx.textAlign = 'left';

        const drawWordWithActiveStyle = (
          word: string,
          drawX: number,
          y: number,
          wWidth: number,
          isActive: boolean,
          isSpoken: boolean
        ) => {
          const isPopScaled = isActive && activeMode === 'active-box-scale';
          const wordCenterX = drawX + wWidth / 2;

          tCtx.save();
          if (isPopScaled) {
            tCtx.translate(wordCenterX, y);
            tCtx.scale(1.12, 1.12);
            tCtx.translate(-wordCenterX, -y);
          }

          if (isActive && (activeMode === 'active-box' || activeMode === 'active-box-scale')) {
            const boxRgb = hexToRgb(activeBoxColor);
            const padX = Math.max(5, fontSizePx * 0.17);
            const padY = Math.max(3, fontSizePx * 0.13);
            tCtx.save();
            tCtx.shadowColor = activeBoxColor;
            tCtx.shadowBlur = isNeonBox ? Math.max(8, fontSizePx * 0.34) : Math.max(4, fontSizePx * 0.16);
            tCtx.fillStyle = isNeonBox
              ? `rgba(${boxRgb.r}, ${boxRgb.g}, ${boxRgb.b}, 0.36)`
              : `rgba(${boxRgb.r}, ${boxRgb.g}, ${boxRgb.b}, 0.94)`;
            tCtx.beginPath();
            tCtx.roundRect(
              drawX - padX,
              y - fontSizePx * 0.56 - padY * 0.35,
              wWidth + padX * 2,
              fontSizePx * 1.12 + padY * 0.7,
              activeBoxRadius
            );
            tCtx.fill();
            if (isNeonBox) {
              tCtx.strokeStyle = highlightColor;
              tCtx.lineWidth = Math.max(1.2, fontSizePx * 0.045);
              tCtx.stroke();
            }
            tCtx.restore();
          } else if (isActive && activeMode === 'underline-bar') {
            tCtx.save();
            tCtx.shadowColor = highlightColor;
            tCtx.shadowBlur = Math.max(3, fontSizePx * 0.12);
            tCtx.fillStyle = highlightColor;
            const barH = Math.max(2.5, fontSizePx * 0.1);
            tCtx.beginPath();
            tCtx.roundRect(drawX, y + fontSizePx * 0.46, wWidth, barH, barH / 2);
            tCtx.fill();
            tCtx.restore();
          }

          if (outlinePx > 0.2) {
            tCtx.strokeStyle = outlineColor;
            tCtx.lineWidth = outlinePx;
            tCtx.strokeText(word, drawX, y);
          }

          let fillColor = cfg.color;
          if (activeMode === 'progressive-fill') {
            fillColor = isSpoken ? highlightColor : cfg.color;
          } else if (activeMode === 'active-box' || activeMode === 'active-box-scale') {
            fillColor = isActive
              ? isNeonBox
                ? cfg.captionHighlightColor || '#FFFFFF'
                : resolveActiveBoxTextColor(activeBoxColor, cfg.captionHighlightColor || '#FFFFFF')
              : cfg.color;
          } else if (isActive) {
            fillColor = highlightColor;
          }

          tCtx.fillStyle = fillColor;
          tCtx.fillText(word, drawX, y);
          tCtx.restore();
        };

        let wordCursor = 0;
        lines.forEach((_, idx) => {
          const y = startY + idx * lineHeight;
          const words = lineWords[idx] ?? [];
          if (words.length === 0) return;
          const wordWidths = words.map((w) => tCtx.measureText(w).width);
          const totalWordsW =
            wordWidths.reduce((sum, w) => sum + w, 0) + Math.max(0, words.length - 1) * spaceW;

          if (isRtlClip) {
            let rightEdge = textPosX + totalWordsW / 2;
            if (prevAlign === 'left') rightEdge = textPosX + totalWordsW;
            if (prevAlign === 'right') rightEdge = textPosX;

            for (let wi = 0; wi < words.length; wi++) {
              const word = words[wi];
              const wWidth = wordWidths[wi];
              const drawX = rightEdge - wWidth;
              const isActive = wordCursor === activeWordIdx;
              const isSpoken = wordCursor <= activeWordIdx;
              drawWordWithActiveStyle(word, drawX, y, wWidth, isActive, isSpoken);
              rightEdge = drawX - spaceW;
              wordCursor++;
            }
          } else {
            let xCursor = textPosX - totalWordsW / 2;
            if (prevAlign === 'left') xCursor = textPosX;
            if (prevAlign === 'right') xCursor = textPosX - totalWordsW;

            for (let wi = 0; wi < words.length; wi++) {
              const word = words[wi];
              const wWidth = wordWidths[wi];
              const isActive = wordCursor === activeWordIdx;
              const isSpoken = wordCursor <= activeWordIdx;
              drawWordWithActiveStyle(word, xCursor, y, wWidth, isActive, isSpoken);
              xCursor += wWidth + spaceW;
              wordCursor++;
            }
          }
        });

        tCtx.textAlign = prevAlign;
      } else {
        lines.forEach((line, idx) => {
          const y = startY + idx * lineHeight;
          if (outlinePx > 0.2) {
            tCtx.strokeStyle = outlineColor;
            tCtx.lineWidth = outlinePx;
            tCtx.strokeText(line, textPosX, y);
          }
          tCtx.fillStyle = cfg.color;
          tCtx.fillText(line, textPosX, y);
        });
      }

      tCtx.filter = 'none';
      tCtx.restore();
    }

    if (socialLowerThird && socialLowerThird.iconScale > 0.01) {
      tCtx.save();
      tCtx.translate(posX, posY);
      drawSocialLowerThirdBadgeLayer(tCtx, localTime, {
        platform: socialLowerThird.platform,
        badgeIcon: socialLowerThird.badgeIcon,
        variant: socialLowerThird.variant,
        primaryColor: socialLowerThird.primaryColor,
        accentColor: socialLowerThird.accentColor,
        badgeR: socialLowerThird.badgeR,
        badgeX: socialLowerThird.badgeX,
        iconScale: socialLowerThird.iconScale,
        floatBobY: socialLowerThird.floatBobY,
        sizePx: socialLowerThird.sizePx,
      });
      tCtx.restore();
    }

    if (hasTitleTransform) {
      tCtx.restore();
    }

    tCtx.restore();

    if (titleScratch && tCtx !== ctx) {
      compositeLayerWithBlend(ctx, titleScratch, width, height, clip.blendMode, clip.blendIntensity);
    }

    if (options?.selectedTextClipId === clip.id && !options?.hideSelectionOutline) {
      drawSelectionBoxOutline(
        ctx,
        width,
        height,
        boxX,
        boxY,
        boxW,
        boxH,
        'rgba(59, 130, 246, 0.95)',
        '#3B82F6',
        0.016
      );
    }
  };

  // Render all active visual, title, and sticker clips strictly bottom-up according to trackOrder
  const allVisualPayloadClips = resolvedClips.filter(
    (c) => isVisualPayloadClip(c) && !options?.hiddenTracks?.[c.track]
  );

  const getPayloadOrder = (c: TimelineClip): number => {
    if (c.stickerConfig) return 2;
    if (c.textConfig) return 1;
    return 0;
  };

  const activeRenderables = resolvedClips
    .filter(
      (c) =>
        isRenderablePayloadClip(c) &&
        (!options?.transparentOverlaysOnly || Boolean(c.textConfig || c.stickerConfig)) &&
        !options?.hiddenTracks?.[c.track] &&
        time >= c.startTime &&
        time < c.startTime + c.duration
    )
    .sort((a, b) => {
      const rankDiff =
        getTrackLayerRank(a.track, options?.trackOrder) -
        getTrackLayerRank(b.track, options?.trackOrder);
      if (rankDiff !== 0) return rankDiff;
      const kindDiff = getPayloadOrder(a) - getPayloadOrder(b);
      if (kindDiff !== 0) return kindDiff;
      return a.startTime - b.startTime;
    });

  for (const clip of activeRenderables) {
    if (clip.textConfig) {
      drawSingleTitleClip(clip);
    } else if (clip.stickerConfig) {
      drawStickerClip(ctx, width, height, time, clip, options);
    } else if (clip.overlayLayerConfig) {
      // Adjustment / FX / Animation overlay layer applied to everything rendered below this track
      const localTime = clamp(time - clip.startTime, 0, clip.duration);
      const fx = clip.fxPreset ?? 'none';
      const fxStrength = clamp((clip.fxIntensity ?? 75) / 100, 0, 1);
      const animFx = computeClipAnimationEffect(clip, localTime, width, height);
      const hasAnimTransform =
        animFx.offsetX !== 0 ||
        animFx.offsetY !== 0 ||
        animFx.scaleX !== 1 ||
        animFx.scaleY !== 1 ||
        animFx.rotateRad !== 0 ||
        animFx.skewXRad !== 0 ||
        animFx.alphaMult !== 1 ||
        animFx.clipCenterFracX !== undefined ||
        animFx.extraBlurPx > 0.3;

      const filterStr = buildFilterString(clip, width, animFx.extraBlurPx);
      const needsCopy = hasAnimTransform || filterStr !== 'none';

      if (needsCopy) {
        const srcCanvas = getScratchCanvas('overlayLayerSrc', width, height);
        const srcCtx = srcCanvas.getContext('2d');
        if (srcCtx) {
          srcCtx.clearRect(0, 0, width, height);
          srcCtx.drawImage(ctx.canvas, 0, 0, width, height);

          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, width, height);
          if (hasAnimTransform) {
            ctx.globalAlpha = clamp(animFx.alphaMult, 0, 1);
            if (animFx.clipCenterFracX !== undefined) {
              const revealW = width * clamp(animFx.clipCenterFracX, 0.01, 1);
              ctx.beginPath();
              ctx.rect((width - revealW) / 2, 0, revealW, height);
              ctx.clip();
            }
            ctx.translate(width / 2 + animFx.offsetX, height / 2 + animFx.offsetY);
            if (animFx.rotateRad) {
              ctx.rotate(animFx.rotateRad);
            }
            if (animFx.skewXRad) {
              ctx.transform(1, 0, Math.tan(animFx.skewXRad), 1, 0, 0);
            }
            if (animFx.scaleX !== 1 || animFx.scaleY !== 1) {
              ctx.scale(animFx.scaleX, animFx.scaleY);
            }
            const usedFastOverlayBlur =
              isLivePlayback && animFx.extraBlurPx > 1.2 && (clip.blur ?? 0) <= 0.1
                ? drawFastBlurredImage(
                    ctx,
                    srcCanvas,
                    -width / 2,
                    -height / 2,
                    width,
                    height,
                    (animFx.extraBlurPx * width) / 1280,
                    buildFilterString(clip, width, 0) !== 'none'
                      ? buildFilterString(clip, width, 0)
                      : '',
                    4
                  )
                : false;
            if (!usedFastOverlayBlur) {
              ctx.filter = filterStr;
              ctx.drawImage(srcCanvas, -width / 2, -height / 2, width, height);
              ctx.filter = 'none';
            }
          } else {
            ctx.filter = filterStr;
            ctx.drawImage(srcCanvas, 0, 0, width, height);
            ctx.filter = 'none';
          }
          ctx.restore();
        }
      }

      if (fx !== 'none' && fxStrength > 0.01) {
        drawVisualFxOverlayPass(ctx, width, height, fx, fxStrength, time, localTime, clip.duration);
      }
      if (fx === 'frame-electro' && fxStrength > 0.01 && (!clip.framePreset || clip.framePreset === 'none')) {
        drawFrameOverlay(ctx, width, height, 'electro-frame', '#22D3EE', 52, time);
      }
    } else {
      const localTime = clamp(time - clip.startTime, 0, clip.duration);
      const { isEntering } = computeClipTransitionEffect(clip, localTime, width, height);

      if (isEntering) {
        const prevClip = allVisualPayloadClips.find(
          (p) =>
            p.id !== clip.id &&
            p.track === clip.track &&
            Math.abs(p.startTime + p.duration - clip.startTime) <= 0.12
        );
        if (prevClip) {
          drawSingleVisual(
            prevClip,
            Math.max(prevClip.startTime, prevClip.startTime + prevClip.duration - 0.02),
            false
          );
        }
      } else if (clip.transitionOut && clip.transitionOut !== 'none') {
        const durOut = clamp(
          clip.transitionOutDuration ?? 0.5,
          0.05,
          Math.max(0.05, clip.duration * 0.85)
        );
        if (clip.duration - localTime < durOut) {
          const nextClip = allVisualPayloadClips.find(
            (n) =>
              n.id !== clip.id &&
              n.track === clip.track &&
              Math.abs(clip.startTime + clip.duration - n.startTime) <= 0.12
          );
          if (nextClip) {
            drawSingleVisual(nextClip, nextClip.startTime + 0.02, false);
          }
        }
      }

      drawSingleVisual(clip, time, true);
    }
  }

  // Draw selection outline + 8 resize/crop handles for selected visual clip on top when paused
  if (options?.selectedVisualClipId && !options?.hideSelectionOutline) {
    const selectedVisual = activeRenderables.find(
      (c) => c.id === options.selectedVisualClipId && isVisualPayloadClip(c)
    );
    if (selectedVisual) {
      const vBox = measureVisualSelectionBox(width, height, time, selectedVisual, assets, mediaMap);
      if (vBox) {
        const editMode = options?.canvasEditMode ?? 'transform';
        if (
          editMode === 'crop' &&
          vBox.fullBoxX !== undefined &&
          vBox.fullBoxY !== undefined &&
          vBox.fullBoxW !== undefined &&
          vBox.fullBoxH !== undefined
        ) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
          ctx.lineWidth = Math.max(1, width / 800);
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(
            clamp(vBox.fullBoxX, 1, width - 2),
            clamp(vBox.fullBoxY, 1, height - 2),
            Math.max(4, Math.min(width - 2, vBox.fullBoxW)),
            Math.max(4, Math.min(height - 2, vBox.fullBoxH))
          );
          ctx.restore();
        }
        const outlineStroke =
          editMode === 'crop'
            ? 'rgba(245, 158, 11, 0.96)'
            : editMode === 'freehand'
            ? 'rgba(52, 211, 153, 0.96)'
            : 'rgba(16, 185, 129, 0.95)';
        const handleHex =
          editMode === 'crop' ? '#F59E0B' : editMode === 'freehand' ? '#34D399' : '#10B981';
        drawSelectionBoxOutline(
          ctx,
          width,
          height,
          vBox.boxX,
          vBox.boxY,
          vBox.boxW,
          vBox.boxH,
          outlineStroke,
          handleHex,
          0.014
        );
      }
    }
  }

  ctx.restore();
}

const STICKER_PREVIEW_CACHE_MAX = 250;
const stickerPreviewCache = new Map<string, string>();

function buildStickerPreviewCacheKey(clip: TimelineClip, fontRevision = 0): string {
  const sc = clip.stickerConfig;
  if (!sc) return '';
  return [
    sc.stickerId,
    sc.kind,
    sc.label,
    sc.emoji ?? '',
    sc.category,
    sc.waveStyle ?? '',
    sc.subscribeVariant ?? '',
    sc.socialPlatform ?? '',
    sc.lowerThirdVariant ?? '',
    sc.primaryColor,
    sc.accentColor,
    sc.textColor,
    sc.showBadgeBg ? '1' : '0',
    Math.round(sc.size),
    clip.glowColor ?? '',
    Math.round(clip.glowIntensity ?? 0),
    clip.flipH ? '1' : '0',
    clip.flipV ? '1' : '0',
    fontRevision,
  ].join('|');
}

/**
 * Renders a crisp, tightly cropped, transparent PNG data URL of a sticker clip
 * using the exact compositor `drawStickerClip` pipeline (cached by sticker visual properties).
 * Returns `null` when unavailable (non-sticker clip or headless environment).
 */
export function renderStickerThumbnailDataUrl(
  clip: TimelineClip,
  fontRevision = 0
): string | null {
  const sc = clip.stickerConfig;
  if (!sc) return null;
  if (typeof document === 'undefined') return null;

  const cacheKey = buildStickerPreviewCacheKey(clip, fontRevision);
  const cached = stickerPreviewCache.get(cacheKey);
  if (cached) return cached;

  try {
    const virtualW = 960;
    const virtualH = 540;
    const previewDur = 6;
    const sampleTime = 2.6;

    // Build a neutral preview clone so the sticker renders centered, unrotated,
    // full opacity, and fully revealed regardless of track position or keyframes.
    const previewClip: TimelineClip = {
      ...clip,
      startTime: 0,
      duration: previewDur,
      x: 0,
      y: 0,
      rotation: 0,
      scale: 100,
      opacity: 100,
      fadeIn: 0,
      fadeOut: 0,
      blendMode: 'normal',
      blendIntensity: 100,
      animationIn: 'none',
      animationOut: 'none',
      animationCombo: 'none',
      transitionIn: 'none',
      transitionOut: 'none',
      keyframes: [],
      stickerConfig: {
        ...sc,
        // Normalize preview size so tiny or oversized stickers both render crisply before tight-cropping
        size: clamp(sc.size || 120, 95, 185),
      },
    };

    const stage = document.createElement('canvas');
    stage.width = virtualW;
    stage.height = virtualH;
    const sCtx = stage.getContext('2d');
    if (!sCtx) return null;

    sCtx.clearRect(0, 0, virtualW, virtualH);
    const layout = computeStickerLayout(sCtx, virtualW, virtualH, sampleTime, previewClip);
    if (!layout) return null;

    drawStickerClip(sCtx, virtualW, virtualH, sampleTime, previewClip, {
      hideSelectionOutline: true,
      livePlayback: false,
    });

    // Scan tightly around the computed layout box (generous padding captures cursors, arrows, and glow)
    const padX = Math.max(48, layout.boxW * 0.45);
    const padY = Math.max(44, layout.boxH * 0.55);
    const scanX0 = clamp(Math.floor(layout.boxX - padX), 0, virtualW - 1);
    const scanY0 = clamp(Math.floor(layout.boxY - padY), 0, virtualH - 1);
    const scanX1 = clamp(Math.ceil(layout.boxX + layout.boxW + padX), scanX0 + 1, virtualW);
    const scanY1 = clamp(Math.ceil(layout.boxY + layout.boxH + padY), scanY0 + 1, virtualH);
    const scanW = scanX1 - scanX0;
    const scanH = scanY1 - scanY0;

    let cropX = clamp(Math.floor(layout.boxX - 10), 0, virtualW - 1);
    let cropY = clamp(Math.floor(layout.boxY - 10), 0, virtualH - 1);
    let cropW = clamp(Math.ceil(layout.boxW + 20), 1, virtualW - cropX);
    let cropH = clamp(Math.ceil(layout.boxH + 20), 1, virtualH - cropY);

    try {
      const img = sCtx.getImageData(scanX0, scanY0, scanW, scanH).data;
      let minX = scanW;
      let minY = scanH;
      let maxX = -1;
      let maxY = -1;
      const step = 2;
      for (let y = 0; y < scanH; y += step) {
        const rowOffset = y * scanW * 4;
        for (let x = 0; x < scanW; x += step) {
          if (img[rowOffset + x * 4 + 3] > 10) {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX >= minX && maxY >= minY) {
        const margin = 8;
        cropX = clamp(scanX0 + minX - margin, 0, virtualW - 1);
        cropY = clamp(scanY0 + minY - margin, 0, virtualH - 1);
        const rx = clamp(scanX0 + maxX + margin + step, cropX + 1, virtualW);
        const ry = clamp(scanY0 + maxY + margin + step, cropY + 1, virtualH);
        cropW = rx - cropX;
        cropH = ry - cropY;
      }
    } catch {
      // Fallback cleanly to layout box crop
    }

    const targetMaxH = 96;
    const targetMaxW = 420;
    const fitScale = Math.min(targetMaxH / Math.max(1, cropH), targetMaxW / Math.max(1, cropW));
    const outW = Math.max(24, Math.round(cropW * fitScale));
    const outH = Math.max(24, Math.round(cropH * fitScale));

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const oCtx = out.getContext('2d');
    if (!oCtx) return null;

    oCtx.imageSmoothingEnabled = true;
    oCtx.imageSmoothingQuality = 'high';
    oCtx.drawImage(stage, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

    const dataUrl = out.toDataURL('image/png');
    if (stickerPreviewCache.size >= STICKER_PREVIEW_CACHE_MAX) {
      const oldestKey = stickerPreviewCache.keys().next().value;
      if (oldestKey !== undefined) {
        stickerPreviewCache.delete(oldestKey);
      }
    }
    stickerPreviewCache.set(cacheKey, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

const TITLE_PREVIEW_CACHE_MAX = 200;
const titlePreviewCache = new Map<string, string>();
const motionPreviewCache = new Map<string, string>();
const EMPTY_MEDIA_MAP: LoadedMediaMap = new Map();

function buildTitlePreviewCacheKey(clip: TimelineClip, fontRevision = 0): string {
  const tc = clip.textConfig;
  if (!tc) return '';
  return [
    tc.text,
    tc.fontFamily,
    tc.fontWeight,
    tc.color,
    tc.hasScrim ? '1' : '0',
    Math.round(tc.scrimOpacity ?? 0),
    tc.animation,
    tc.lowerThirdVariant ?? '',
    tc.socialPlatform ?? '',
    tc.lowerThirdBadgeIcon ?? '',
    tc.lowerThirdPrimaryColor ?? '',
    tc.lowerThirdAccentColor ?? '',
    clip.glowColor ?? '',
    Math.round(clip.glowIntensity ?? 0),
    fontRevision,
  ].join('|');
}

/**
 * Renders a crisp, tightly cropped, transparent PNG data URL of a title / lower-third clip
 * using the exact compositor `renderFrameToContext` pipeline for timeline track previews.
 */
export function renderTitleThumbnailDataUrl(
  clip: TimelineClip,
  fontRevision = 0
): string | null {
  const tc = clip.textConfig;
  if (!tc || tc.isCaption) return null;
  if (typeof document === 'undefined') return null;

  const cacheKey = buildTitlePreviewCacheKey(clip, fontRevision);
  const cached = titlePreviewCache.get(cacheKey);
  if (cached) return cached;

  try {
    const virtualW = 960;
    const virtualH = 540;
    const previewDur = 6;
    const sampleTime = 2.6;

    const previewClip: TimelineClip = {
      ...clip,
      startTime: 0,
      duration: previewDur,
      x: 0,
      y: 0,
      rotation: 0,
      scale: 100,
      opacity: 100,
      fadeIn: 0,
      fadeOut: 0,
      blendMode: 'normal',
      blendIntensity: 100,
      animationIn: 'none',
      animationOut: 'none',
      animationCombo: 'none',
      transitionIn: 'none',
      transitionOut: 'none',
      keyframes: [],
      textConfig: {
        ...tc,
        fontSize: clamp(tc.fontSize || 48, 34, 72),
      },
    };

    const stage = document.createElement('canvas');
    stage.width = virtualW;
    stage.height = virtualH;
    const sCtx = stage.getContext('2d');
    if (!sCtx) return null;

    renderFrameToContext(sCtx, virtualW, virtualH, sampleTime, [previewClip], [], EMPTY_MEDIA_MAP, {
      hideSelectionOutline: true,
      transparentOverlaysOnly: true,
      skipBackgroundFill: true,
      livePlayback: false,
    });

    const img = sCtx.getImageData(0, 0, virtualW, virtualH).data;
    let minX = virtualW;
    let minY = virtualH;
    let maxX = -1;
    let maxY = -1;
    const step = 3;
    for (let y = 0; y < virtualH; y += step) {
      const rowOffset = y * virtualW * 4;
      for (let x = 0; x < virtualW; x += step) {
        if (img[rowOffset + x * 4 + 3] > 12) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;

    const margin = 10;
    const cropX = clamp(minX - margin, 0, virtualW - 1);
    const cropY = clamp(minY - margin, 0, virtualH - 1);
    const cropW = clamp(maxX + margin + step, cropX + 1, virtualW) - cropX;
    const cropH = clamp(maxY + margin + step, cropY + 1, virtualH) - cropY;

    const targetMaxH = 84;
    const targetMaxW = 420;
    const fitScale = Math.min(targetMaxH / Math.max(1, cropH), targetMaxW / Math.max(1, cropW));
    const outW = Math.max(24, Math.round(cropW * fitScale));
    const outH = Math.max(20, Math.round(cropH * fitScale));

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const oCtx = out.getContext('2d');
    if (!oCtx) return null;

    oCtx.imageSmoothingEnabled = true;
    oCtx.imageSmoothingQuality = 'high';
    oCtx.drawImage(stage, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

    const dataUrl = out.toDataURL('image/png');
    if (titlePreviewCache.size >= TITLE_PREVIEW_CACHE_MAX) {
      const oldestKey = titlePreviewCache.keys().next().value;
      if (oldestKey !== undefined) titlePreviewCache.delete(oldestKey);
    }
    titlePreviewCache.set(cacheKey, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

/**
 * Renders a cached thumbnail of a motion backdrop asset using `renderFrameToContext`.
 */
export function renderMotionThumbnailDataUrl(
  asset: MediaAsset,
  clip: TimelineClip
): string | null {
  if (asset.type !== 'motion') return null;
  if (typeof document === 'undefined') return null;

  const cacheKey = `${asset.id}|${asset.motionVariant ?? ''}|${clip.filterPreset ?? 'none'}|${Math.round(clip.brightness ?? 0)}|${Math.round(clip.contrast ?? 0)}`;
  const cached = motionPreviewCache.get(cacheKey);
  if (cached) return cached;

  try {
    const outW = 160;
    const outH = 90;
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const previewClip: TimelineClip = {
      ...clip,
      startTime: 0,
      duration: 6,
      x: 0,
      y: 0,
      rotation: 0,
      scale: 100,
      opacity: 100,
      fadeIn: 0,
      fadeOut: 0,
      animationIn: 'none',
      animationOut: 'none',
      animationCombo: 'none',
      transitionIn: 'none',
      transitionOut: 'none',
      keyframes: [],
    };

    renderFrameToContext(ctx, outW, outH, 1.8, [previewClip], [asset], EMPTY_MEDIA_MAP, {
      hideSelectionOutline: true,
      livePlayback: false,
    });

    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    if (motionPreviewCache.size >= 60) {
      const oldestKey = motionPreviewCache.keys().next().value;
      if (oldestKey !== undefined) motionPreviewCache.delete(oldestKey);
    }
    motionPreviewCache.set(cacheKey, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}


