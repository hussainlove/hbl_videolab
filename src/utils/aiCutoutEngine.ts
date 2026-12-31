import type { ImageSegmenter, ImageSegmenterResult } from '@mediapipe/tasks-vision';
import type { OutlineEffectPreset } from '../types/editor';
import type {
  BgCutoutWorkerRequest,
  BgCutoutWorkerResponse,
  CutoutWorkerEnginePref,
} from '../workers/bgCutoutWorker';
import { clamp } from './time';

export type CutoutModelMode = 'auto' | 'birefnet' | 'rmbg' | 'portrait';

export interface CutoutStatusInfo {
  state: 'idle' | 'loading' | 'processing' | 'ready' | 'error';
  engineLabel: string;
  progress?: number;
  errorMessage?: string;
}

const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const MEDIAPIPE_MULTICLASS_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite';
const MEDIAPIPE_SELFIE_LEGACY_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

const MAX_WORKER_INPUT_DIM = 1024;
const MAX_HD_REFINED_DIM = 2560;
const MAX_VIDEO_FRAME_CACHE_ENTRIES = 64;

interface CachedImageMatte {
  status: 'pending' | 'ready' | 'error';
  maskCanvas: HTMLCanvasElement | null;
  decontaminatedCanvas?: HTMLCanvasElement | null;
  width: number;
  height: number;
  modelId?: string;
  error?: string;
}

interface CachedVideoFrameMatte {
  maskCanvas: HTMLCanvasElement;
  mediaTime: number;
  modelUsed: 'portrait' | 'rmbg';
  lastUsedSeq: number;
}

const imageRmbgCache = new Map<string, CachedImageMatte>();
const imagePortraitCache = new Map<string, CachedImageMatte>();
const videoFrameMatteCache = new Map<string, CachedVideoFrameMatte>();
const latestRmbgVideoMaskByClip = new Map<string, { maskCanvas: HTMLCanvasElement; mediaTime: number }>();
const temporalVideoAlphaCache = new Map<
  string,
  { alpha: Uint8ClampedArray; width: number; height: number; mediaTime: number }
>();
const pendingVideoRmbgKeys = new Set<string>();
const pendingVideoRmbgClipKeys = new Set<string>();
const pendingVideoRmbgPromises = new Map<string, Promise<HTMLCanvasElement | null>>();
const maskVisibleAlphaCache = new WeakMap<HTMLCanvasElement, boolean>();
const nonHumanDetectedKeys = new Set<string>();
const nonHumanVideoMissCount = new Map<string, number>();
const sourceTransparencyCache = new Map<string, boolean>();
const instantHeuristicMaskCache = new Map<string, HTMLCanvasElement>();
let videoMatteSeq = 0;

/**
 * Verifies a cutout mask canvas actually contains visible foreground alpha (> 12)
 * using a fast 10x10 sample grid, cached once per mask canvas instance so
 * failed/empty segmentations never erase stock video clips to black.
 */
export function hasVisibleMaskAlpha(maskCanvas: HTMLCanvasElement | null | undefined): boolean {
  if (!maskCanvas || maskCanvas.width <= 0 || maskCanvas.height <= 0) return false;
  const cached = maskVisibleAlphaCache.get(maskCanvas);
  if (cached !== undefined) return cached;
  try {
    const ctx = maskCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return true;
    const w = maskCanvas.width;
    const h = maskCanvas.height;
    const img = ctx.getImageData(0, 0, w, h);
    const data = img.data;
    const stepX = Math.max(1, Math.floor(w / 12));
    const stepY = Math.max(1, Math.floor(h / 12));
    let hitCount = 0;
    for (let y = Math.floor(stepY / 2); y < h; y += stepY) {
      for (let x = Math.floor(stepX / 2); x < w; x += stepX) {
        if (data[(y * w + x) * 4 + 3] > 14) {
          hitCount++;
          if (hitCount >= 2) {
            maskVisibleAlphaCache.set(maskCanvas, true);
            return true;
          }
        }
      }
    }
    maskVisibleAlphaCache.set(maskCanvas, false);
    return false;
  } catch {
    return true;
  }
}

function buildInstantHeuristicCutoutMask(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  cacheKey: string
): HTMLCanvasElement | null {
  const cached = instantHeuristicMaskCache.get(cacheKey);
  if (cached) return cached;
  if (typeof document === 'undefined' || srcW <= 0 || srcH <= 0) return null;

  const w = Math.max(2, Math.min(256, Math.round(srcW)));
  const h = Math.max(2, Math.min(256, Math.round(srcH)));
  const canvas = createOffscreen2dCanvas(w, h);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  try {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    let bgR = 0, bgG = 0, bgB = 0, count = 0;
    const samplePoints = [
      [2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3],
      [Math.floor(w / 2), 2], [Math.floor(w / 2), h - 3]
    ];
    for (const [sx, sy] of samplePoints) {
      const idx = (sy * w + sx) * 4;
      bgR += data[idx];
      bgG += data[idx + 1];
      bgB += data[idx + 2];
      count++;
    }
    bgR = Math.round(bgR / count);
    bgG = Math.round(bgG / count);
    bgB = Math.round(bgB / count);

    const maskCanvas = createOffscreen2dCanvas(w, h);
    if (!maskCanvas) return null;
    const mCtx = maskCanvas.getContext('2d');
    if (!mCtx) return null;
    const maskImgData = mCtx.createImageData(w, h);
    const mDst = maskImgData.data;

    const cx = w / 2;
    const cy = h / 2;
    const maxDist = Math.sqrt(cx * cx + cy * cy);

    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const i = (rowOff + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];

        const dr = r - bgR;
        const dg = g - bgG;
        const db = b - bgB;
        const colorDiff = Math.sqrt(dr * dr + dg * dg + db * db);

        const dx = x - cx;
        const dy = y - cy;
        const centerDist = Math.sqrt(dx * dx + dy * dy);
        const centerWeight = clamp(1 - (centerDist / (maxDist * 0.85)), 0, 1);

        const isFg = colorDiff > 28 || centerWeight > 0.4;
        const alpha = isFg ? Math.round(clamp((colorDiff / 56) * 0.5 + centerWeight * 0.5, 0.25, 1) * 255) : 0;

        const p = (rowOff + x) * 4;
        mDst[p] = 255;
        mDst[p + 1] = 255;
        mDst[p + 2] = 255;
        mDst[p + 3] = alpha;
      }
    }

    mCtx.putImageData(maskImgData, 0, 0);
    const finalCanvas = createOffscreen2dCanvas(srcW, srcH);
    if (!finalCanvas) return maskCanvas;
    const fCtx = finalCanvas.getContext('2d');
    if (!fCtx) return maskCanvas;
    fCtx.imageSmoothingEnabled = true;
    fCtx.imageSmoothingQuality = 'high';
    fCtx.drawImage(maskCanvas, 0, 0, srcW, srcH);

    instantHeuristicMaskCache.set(cacheKey, finalCanvas);
    return finalCanvas;
  } catch {
    return null;
  }
}

let mpVideoSegmenter: ImageSegmenter | null = null;
let mpVideoLabels: string[] = [];
let mpVideoLoadPromise: Promise<ImageSegmenter | null> | null = null;
let mpVideoLoadFailed = false;
let lastMpVideoTsMs = 0;

let mpImageSegmenter: ImageSegmenter | null = null;
let mpImageLabels: string[] = [];
let mpImageLoadPromise: Promise<ImageSegmenter | null> | null = null;
let mpImageLoadFailed = false;

let cutoutWorker: Worker | null = null;
let workerJobSeq = 0;
const workerPendingJobs = new Map<
  string,
  {
    resolve: (res: { alpha: Uint8Array; width: number; height: number; modelId: string }) => void;
    reject: (err: Error) => void;
  }
>();

let currentStatus: CutoutStatusInfo = {
  state: 'idle',
  engineLabel: 'AI Cutout Ready',
};

const statusListeners = new Set<() => void>();

function emitCutoutUpdate(next?: Partial<CutoutStatusInfo>): void {
  if (next) {
    currentStatus = { ...currentStatus, ...next };
  }
  for (const listener of statusListeners) {
    try {
      listener();
    } catch {
      // ignore subscriber errors
    }
  }
}

export function subscribeCutoutUpdates(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function getCutoutStatus(): CutoutStatusInfo {
  return currentStatus;
}

export function clearCutoutEngineCaches(): void {
  imageRmbgCache.clear();
  imagePortraitCache.clear();
  videoFrameMatteCache.clear();
  latestRmbgVideoMaskByClip.clear();
  temporalVideoAlphaCache.clear();
  pendingVideoRmbgKeys.clear();
  pendingVideoRmbgClipKeys.clear();
  nonHumanDetectedKeys.clear();
  nonHumanVideoMissCount.clear();
  sourceTransparencyCache.clear();
  videoMatteSeq = 0;
}

/**
 * Checks once per assetId whether a static visual asset already carries meaningful
 * transparent alpha (e.g. pre-cutout PNG stickers/characters), with zero per-frame readback cost.
 */
export function hasSourceAlphaTransparency(
  assetId: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number
): boolean {
  const cached = sourceTransparencyCache.get(assetId);
  if (cached !== undefined) return cached;
  if (typeof document === 'undefined' || srcW <= 0 || srcH <= 0) {
    sourceTransparencyCache.set(assetId, false);
    return false;
  }

  const probeW = Math.max(8, Math.min(64, Math.round(srcW)));
  const probeH = Math.max(8, Math.min(64, Math.round(srcH)));
  const probeCanvas = createOffscreen2dCanvas(probeW, probeH);
  if (!probeCanvas) {
    sourceTransparencyCache.set(assetId, false);
    return false;
  }
  const pCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
  if (!pCtx) {
    sourceTransparencyCache.set(assetId, false);
    return false;
  }

  try {
    pCtx.clearRect(0, 0, probeW, probeH);
    pCtx.drawImage(source, 0, 0, probeW, probeH);
    const data = pCtx.getImageData(0, 0, probeW, probeH).data;
    let transparentCount = 0;
    const totalPixels = probeW * probeH;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 240) transparentCount++;
    }
    const isTransparent = totalPixels > 0 && transparentCount / totalPixels >= 0.015;
    sourceTransparencyCache.set(assetId, isTransparent);
    return isTransparent;
  } catch {
    sourceTransparencyCache.set(assetId, false);
    return false;
  }
}

function createOffscreen2dCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

function formatCutoutModelName(modelId?: string, hdSuffix = false): string {
  const id = (modelId || '').toLowerCase();
  const suffix = hdSuffix ? ' HD' : '';
  if (id.includes('birefnet')) return `BiRefNet Pro${suffix}`;
  if (id.includes('ormbg')) return `ORMBG Studio${suffix}`;
  if (id.includes('ben2')) return `BEN2 Studio${suffix}`;
  if (id.includes('modnet')) return `MODNet${suffix}`;
  return `Studio AI${suffix}`;
}

function resolveWorkerEnginePref(cutoutModel: CutoutModelMode): CutoutWorkerEnginePref {
  if (cutoutModel === 'birefnet') return 'birefnet';
  if (cutoutModel === 'rmbg') return 'ormbg';
  return 'auto';
}

function getCutoutWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!cutoutWorker) {
    cutoutWorker = new Worker(new URL('../workers/bgCutoutWorker.ts', import.meta.url), {
      type: 'module',
    });
    cutoutWorker.onmessage = (event: MessageEvent<BgCutoutWorkerResponse>) => {
      const msg = event.data;
      if (msg.type === 'progress') {
        const shortName = formatCutoutModelName(msg.modelId);
        emitCutoutUpdate({
          state: 'loading',
          engineLabel: `Loading ${shortName}`,
          progress: msg.progress,
        });
        return;
      }
      const pending = workerPendingJobs.get(msg.id);
      if (!pending) return;

      if (msg.type === 'ready') {
        workerPendingJobs.delete(msg.id);
        pending.resolve({
          alpha: new Uint8Array(0),
          width: 0,
          height: 0,
          modelId: msg.modelId,
        });
      } else if (msg.type === 'result') {
        workerPendingJobs.delete(msg.id);
        pending.resolve({
          alpha: msg.alpha,
          width: msg.width,
          height: msg.height,
          modelId: msg.modelId,
        });
      } else if (msg.type === 'error') {
        workerPendingJobs.delete(msg.id);
        pending.reject(new Error(msg.message || 'AI cutout worker error'));
      }
    };
    cutoutWorker.onerror = (err) => {
      const msg = err.message || 'Cutout AI worker crashed';
      for (const [, job] of workerPendingJobs.entries()) {
        job.reject(new Error(msg));
      }
      workerPendingJobs.clear();
      emitCutoutUpdate({
        state: 'error',
        engineLabel: 'AI Cutout Error',
        errorMessage: msg,
      });
    };
  }
  return cutoutWorker;
}

function runWorkerSegment(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  preferredEngine: CutoutWorkerEnginePref = 'auto'
): Promise<{ alpha: Uint8Array; width: number; height: number; modelId: string }> {
  const worker = getCutoutWorker();
  if (!worker) {
    return Promise.reject(new Error('Web Workers unavailable'));
  }
  const id = `cutout_${++workerJobSeq}`;
  return new Promise((resolve, reject) => {
    workerPendingJobs.set(id, { resolve, reject });
    const req: BgCutoutWorkerRequest = {
      id,
      type: 'segment',
      preferredEngine,
      rgba,
      width,
      height,
    };
    worker.postMessage(req, [rgba.buffer]);
  });
}

function extractSourcePixelsForWorker(
  source: CanvasImageSource,
  srcW: number,
  srcH: number
): { rgba: Uint8ClampedArray; width: number; height: number } | null {
  const scale = Math.min(1, MAX_WORKER_INPUT_DIM / Math.max(srcW, srcH, 1));
  const w = Math.max(2, Math.round(srcW * scale));
  const h = Math.max(2, Math.round(srcH * scale));
  const tmp = createOffscreen2dCanvas(w, h);
  if (!tmp) return null;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    return { rgba: imgData.data, width: w, height: h };
  } catch {
    return null;
  }
}

function buildMaskCanvasFromAlphaBytes(
  alpha: Uint8Array,
  width: number,
  height: number
): HTMLCanvasElement | null {
  const maskCanvas = createOffscreen2dCanvas(width, height);
  if (!maskCanvas) return null;
  const ctx = maskCanvas.getContext('2d');
  if (!ctx) return null;
  const imgData = ctx.createImageData(width, height);
  const dst = imgData.data;
  const len = Math.min(alpha.length, width * height);
  for (let i = 0; i < len; i++) {
    const p = i * 4;
    dst[p] = 255;
    dst[p + 1] = 255;
    dst[p + 2] = 255;
    dst[p + 3] = alpha[i];
  }
  ctx.putImageData(imgData, 0, 0);
  return maskCanvas;
}

/**
 * Fast separable O(N) mean box filter for Guided Image Filtering.
 */
function boxFilterSeparable(
  src: Float32Array,
  dst: Float32Array,
  tmp: Float32Array,
  w: number,
  h: number,
  r: number
): void {
  // Horizontal pass using running sum
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = src[row] * (r + 1);
    for (let dx = 1; dx <= r; dx++) {
      acc += src[row + (dx < w ? dx : w - 1)];
    }
    const winW = 2 * r + 1;
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / winW;
      const addX = x + r + 1;
      const subX = x - r;
      acc +=
        src[row + (addX < w ? addX : w - 1)] -
        src[row + (subX >= 0 ? subX : 0)];
    }
  }
  // Vertical pass using running sum
  const winH = 2 * r + 1;
  for (let x = 0; x < w; x++) {
    let acc = tmp[x] * (r + 1);
    for (let dy = 1; dy <= r; dy++) {
      acc += tmp[(dy < h ? dy : h - 1) * w + x];
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = acc / winH;
      const addY = y + r + 1;
      const subY = y - r;
      acc +=
        tmp[(addY < h ? addY : h - 1) * w + x] -
        tmp[(subY >= 0 ? subY : 0) * w + x];
    }
  }
}

/**
 * Full-HD Guided Image Filter Matte Refinement + Foreground Color Decontamination.
 * Runs ONCE per image and caches both:
 * 1) A razor-smooth HD alpha mask locked to real hair/garment contours (up to 2560px)
 * 2) An edge-decontaminated HD RGB image (only semi-transparent fringe pixels are cleaned;
 *    solid interior pixels remain 100% untouched original HD quality).
 */
function buildHdRefinedImageCutout(
  rawAlphaOrMask: Uint8Array | HTMLCanvasElement,
  rawW: number,
  rawH: number,
  source: CanvasImageSource,
  srcW: number,
  srcH: number
): { maskCanvas: HTMLCanvasElement | null; decontaminatedCanvas: HTMLCanvasElement | null } {
  const hdScale = Math.min(1, MAX_HD_REFINED_DIM / Math.max(srcW, srcH, 1));
  const hdW = Math.max(2, Math.round(srcW * hdScale));
  const hdH = Math.max(2, Math.round(srcH * hdScale));

  const fallbackMask =
    rawAlphaOrMask instanceof Uint8Array
      ? buildMaskCanvasFromAlphaBytes(rawAlphaOrMask, rawW, rawH)
      : rawAlphaOrMask;

  const rgbCanvas = createOffscreen2dCanvas(hdW, hdH);
  const maskCanvas = createOffscreen2dCanvas(hdW, hdH);
  if (!rgbCanvas || !maskCanvas) {
    return { maskCanvas: fallbackMask, decontaminatedCanvas: null };
  }

  const rgbCtx = rgbCanvas.getContext('2d', { willReadFrequently: true });
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!rgbCtx || !maskCtx) {
    return { maskCanvas: fallbackMask, decontaminatedCanvas: null };
  }

  try {
    rgbCtx.imageSmoothingEnabled = true;
    rgbCtx.imageSmoothingQuality = 'high';
    rgbCtx.clearRect(0, 0, hdW, hdH);
    rgbCtx.drawImage(source, 0, 0, hdW, hdH);
    const rgbImg = rgbCtx.getImageData(0, 0, hdW, hdH);
    const rgb = rgbImg.data;

    let srcMaskBytes: Uint8ClampedArray;
    if (rawAlphaOrMask instanceof Uint8Array) {
      const tmpRaw = buildMaskCanvasFromAlphaBytes(rawAlphaOrMask, rawW, rawH);
      if (!tmpRaw) return { maskCanvas: fallbackMask, decontaminatedCanvas: null };
      maskCtx.imageSmoothingEnabled = true;
      maskCtx.imageSmoothingQuality = 'high';
      maskCtx.clearRect(0, 0, hdW, hdH);
      maskCtx.drawImage(tmpRaw, 0, 0, hdW, hdH);
      srcMaskBytes = maskCtx.getImageData(0, 0, hdW, hdH).data;
    } else {
      maskCtx.imageSmoothingEnabled = true;
      maskCtx.imageSmoothingQuality = 'high';
      maskCtx.clearRect(0, 0, hdW, hdH);
      maskCtx.drawImage(rawAlphaOrMask, 0, 0, hdW, hdH);
      srcMaskBytes = maskCtx.getImageData(0, 0, hdW, hdH).data;
    }

    const total = hdW * hdH;
    const baseAlpha = new Float32Array(total);
    const luma = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      baseAlpha[i] = srcMaskBytes[p + 3] / 255;
      luma[i] = (0.299 * rgb[p] + 0.587 * rgb[p + 1] + 0.114 * rgb[p + 2]) / 255;
    }

    // He et al. Fast Guided Image Filter (radius 4, eps = 0.006) aligns matte edges onto HD hair/contours
    const guideR = hdW >= 720 || hdH >= 720 ? 4 : 3;
    const eps = 0.006;
    const tmp = new Float32Array(total);
    const meanI = new Float32Array(total);
    const meanP = new Float32Array(total);
    const workA = new Float32Array(total);
    const workB = new Float32Array(total);

    boxFilterSeparable(luma, meanI, tmp, hdW, hdH, guideR);
    boxFilterSeparable(baseAlpha, meanP, tmp, hdW, hdH, guideR);

    for (let i = 0; i < total; i++) {
      workA[i] = luma[i] * luma[i];
      workB[i] = luma[i] * baseAlpha[i];
    }
    const corrII = new Float32Array(total);
    const corrIP = new Float32Array(total);
    boxFilterSeparable(workA, corrII, tmp, hdW, hdH, guideR);
    boxFilterSeparable(workB, corrIP, tmp, hdW, hdH, guideR);

    // Reuse corrII as aMap, corrIP as bMap
    for (let i = 0; i < total; i++) {
      const mI = meanI[i];
      const mP = meanP[i];
      const varI = Math.max(0, corrII[i] - mI * mI);
      const covIP = corrIP[i] - mI * mP;
      const a = covIP / (varI + eps);
      const b = mP - a * mI;
      corrII[i] = a;
      corrIP[i] = b;
    }

    boxFilterSeparable(corrII, workA, tmp, hdW, hdH, guideR); // meanA
    boxFilterSeparable(corrIP, workB, tmp, hdW, hdH, guideR); // meanB

    const refinedAlpha = new Uint8ClampedArray(total);
    for (let i = 0; i < total; i++) {
      const rawA = baseAlpha[i];
      if (rawA <= 0.01) {
        refinedAlpha[i] = 0;
        continue;
      }
      if (rawA >= 0.99) {
        refinedAlpha[i] = 255;
        continue;
      }
      const q = clamp(workA[i] * luma[i] + workB[i], 0, 1);
      // Protect confident foreground core while letting Guided Filter crisp hair/soft boundaries
      const locked = rawA >= 0.92 ? Math.max(rawA, q) : rawA <= 0.06 ? Math.min(rawA, q) : q * 0.72 + rawA * 0.28;
      // Gentle filmic S-curve trims low-alpha atmospheric haze without clipping fine hair strands
      const t = clamp((locked - 0.03) / 0.94, 0, 1);
      const smooth = t * t * (3 - 2 * t);
      refinedAlpha[i] = Math.round(clamp(locked * 0.42 + smooth * 0.58, 0, 1) * 255);
    }

    // Write refined HD alpha into maskCanvas
    const outMaskImg = maskCtx.createImageData(hdW, hdH);
    const mDst = outMaskImg.data;
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      mDst[p] = 255;
      mDst[p + 1] = 255;
      mDst[p + 2] = 255;
      mDst[p + 3] = refinedAlpha[i];
    }
    maskCtx.putImageData(outMaskImg, 0, 0);

    // Foreground Color Decontamination (De-fringing) ONLY on semi-transparent boundary pixels
    const decontamData = new Uint8ClampedArray(rgb);
    for (let y = 0; y < hdH; y++) {
      const rowOff = y * hdW;
      for (let x = 0; x < hdW; x++) {
        const idx = rowOff + x;
        const a = refinedAlpha[idx];
        if (a < 4 || a > 244) continue;

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;
        for (let r = 1; r <= 4 && count === 0; r++) {
          for (let dy = -r; dy <= r; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= hdH) continue;
            for (let dx = -r; dx <= r; dx++) {
              if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
              const nx = x + dx;
              if (nx < 0 || nx >= hdW) continue;
              const nIdx = ny * hdW + nx;
              if (refinedAlpha[nIdx] >= 240) {
                const np = nIdx * 4;
                sumR += rgb[np];
                sumG += rgb[np + 1];
                sumB += rgb[np + 2];
                count++;
              }
            }
          }
        }

        if (count > 0) {
          const fgR = sumR / count;
          const fgG = sumG / count;
          const fgB = sumB / count;
          const mix = clamp((246 - a) / 195, 0, 0.94);
          const p = idx * 4;
          decontamData[p] = Math.round(rgb[p] * (1 - mix) + fgR * mix);
          decontamData[p + 1] = Math.round(rgb[p + 1] * (1 - mix) + fgG * mix);
          decontamData[p + 2] = Math.round(rgb[p + 2] * (1 - mix) + fgB * mix);
        }
      }
    }

    rgbImg.data.set(decontamData);
    rgbCtx.putImageData(rgbImg, 0, 0);

    return {
      maskCanvas,
      decontaminatedCanvas: rgbCanvas,
    };
  } catch {
    return { maskCanvas: fallbackMask, decontaminatedCanvas: null };
  }
}

async function createMediaPipeSegmenter(runningMode: 'IMAGE' | 'VIDEO'): Promise<{
  segmenter: ImageSegmenter;
  labels: string[];
} | null> {
  if (typeof window === 'undefined') return null;
  const visionPkg = await import('@mediapipe/tasks-vision');
  const { FilesetResolver, ImageSegmenter } = visionPkg;
  const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);

  for (const modelAssetPath of [MEDIAPIPE_MULTICLASS_MODEL_URL, MEDIAPIPE_SELFIE_LEGACY_URL]) {
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        const seg = await ImageSegmenter.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath,
            delegate,
          },
          runningMode,
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
        const labels = typeof seg.getLabels === 'function' ? seg.getLabels() : [];
        return { segmenter: seg, labels };
      } catch {
        // retry next delegate or fallback model
      }
    }
  }
  return null;
}

export async function ensureMediaPipeVideoSegmenter(): Promise<ImageSegmenter | null> {
  if (mpVideoSegmenter) return mpVideoSegmenter;
  if (mpVideoLoadFailed) return null;
  if (!mpVideoLoadPromise) {
    emitCutoutUpdate({
      state: 'loading',
      engineLabel: 'Loading Portrait Video AI',
      progress: 30,
    });
    mpVideoLoadPromise = createMediaPipeSegmenter('VIDEO')
      .then((res) => {
        if (!res) {
          mpVideoLoadFailed = true;
          return null;
        }
        mpVideoSegmenter = res.segmenter;
        mpVideoLabels = res.labels;
        emitCutoutUpdate({
          state: 'ready',
          engineLabel: 'Portrait Video AI Ready',
          progress: 100,
        });
        return res.segmenter;
      })
      .catch((err) => {
        mpVideoLoadFailed = true;
        mpVideoLoadPromise = null;
        emitCutoutUpdate({
          state: 'error',
          engineLabel: 'Video AI Fallback',
          errorMessage: err instanceof Error ? err.message : String(err),
        });
        return null;
      });
  }
  return mpVideoLoadPromise;
}

export async function ensureMediaPipeImageSegmenter(): Promise<ImageSegmenter | null> {
  if (mpImageSegmenter) return mpImageSegmenter;
  if (mpImageLoadFailed) return null;
  if (!mpImageLoadPromise) {
    mpImageLoadPromise = createMediaPipeSegmenter('IMAGE')
      .then((res) => {
        if (!res) {
          mpImageLoadFailed = true;
          return null;
        }
        mpImageSegmenter = res.segmenter;
        mpImageLabels = res.labels;
        emitCutoutUpdate({
          state: 'ready',
          engineLabel: 'Portrait AI Ready',
          progress: 100,
        });
        return res.segmenter;
      })
      .catch(() => {
        mpImageLoadFailed = true;
        mpImageLoadPromise = null;
        return null;
      });
  }
  return mpImageLoadPromise;
}

/**
 * Smoothstep matte contrast curve eliminates semi-transparent portrait haze
 * while preserving soft anti-aliased silhouette edges.
 */
export function refinePortraitConfidenceAlpha(
  fgProb: number,
  prevAlphaByte?: number,
  temporalBlend = 0
): number {
  const safeProb = clamp(fgProb, 0, 1);
  const t = clamp((safeProb - 0.16) / (0.72 - 0.16), 0, 1);
  const smooth = t * t * (3 - 2 * t);
  let nextByte = Math.round(smooth * 255);
  if (typeof prevAlphaByte === 'number' && temporalBlend > 0) {
    nextByte = Math.round(prevAlphaByte * temporalBlend + nextByte * (1 - temporalBlend));
  }
  return clamp(nextByte, 0, 255);
}

function extractMaskCanvasFromMediaPipeResult(
  result: ImageSegmenterResult,
  labels: string[],
  existingCanvas?: HTMLCanvasElement | null,
  temporalKey?: string,
  mediaTime?: number
): { maskCanvas: HTMLCanvasElement; fgFraction: number } | null {
  const masks = result.confidenceMasks;
  if (!masks || masks.length === 0) return null;

  try {
    let targetIdx = 0;
    let invert = false;

    if (masks.length >= 3) {
      // Multiclass segmenter (background, hair, body-skin, face-skin, clothes, others):
      // foreground probability = 1 - background confidence, uniting all human parts cleanly.
      const bgIdx = labels.findIndex((l) => l && l.toLowerCase() === 'background');
      targetIdx = bgIdx >= 0 ? bgIdx : 0;
      invert = true;
    } else if (masks.length === 2) {
      const personIdx = labels.findIndex(
        (l) => l && l.toLowerCase() !== 'background'
      );
      targetIdx = personIdx >= 0 ? personIdx : 1;
      invert = false;
    } else {
      targetIdx = 0;
      const singleLabel = (labels[0] || '').toLowerCase();
      invert = singleLabel === 'background';
    }

    const chosenMask = masks[targetIdx] ?? masks[0];
    const mw = chosenMask.width;
    const mh = chosenMask.height;
    const floats = chosenMask.getAsFloat32Array();
    if (!floats || mw <= 0 || mh <= 0) return null;

    const canvas =
      existingCanvas && existingCanvas.width === mw && existingCanvas.height === mh
        ? existingCanvas
        : createOffscreen2dCanvas(mw, mh);
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const prevTemporal =
      temporalKey && typeof mediaTime === 'number'
        ? temporalVideoAlphaCache.get(temporalKey)
        : undefined;
    const canBlendTemporal = Boolean(
      prevTemporal &&
        prevTemporal.width === mw &&
        prevTemporal.height === mh &&
        typeof mediaTime === 'number' &&
        Math.abs(mediaTime - prevTemporal.mediaTime) <= 0.14
    );

    const imgData = ctx.createImageData(mw, mh);
    const dst = imgData.data;
    const total = Math.min(floats.length, mw * mh);
    const nextAlphaCache = temporalKey && typeof mediaTime === 'number'
      ? new Uint8ClampedArray(total)
      : null;
    let fgCount = 0;

    for (let i = 0; i < total; i++) {
      const rawProb = floats[i];
      const fgProb = clamp(invert ? 1 - rawProb : rawProb, 0, 1);
      if (fgProb >= 0.45) fgCount++;
      const prevA = canBlendTemporal ? prevTemporal!.alpha[i] : undefined;
      const alphaByte = refinePortraitConfidenceAlpha(
        fgProb,
        prevA,
        canBlendTemporal ? 0.26 : 0
      );
      if (nextAlphaCache) {
        nextAlphaCache[i] = alphaByte;
      }
      const p = i * 4;
      dst[p] = 255;
      dst[p + 1] = 255;
      dst[p + 2] = 255;
      dst[p + 3] = alphaByte;
    }

    // Light 5-tap edge smoothing eliminates 256x256 stair-step aliasing on video edges
    if (mw >= 8 && mh >= 8) {
      const rawAlphaCopy = new Uint8ClampedArray(total);
      for (let i = 0; i < total; i++) rawAlphaCopy[i] = dst[i * 4 + 3];
      for (let y = 1; y < mh - 1; y++) {
        const row = y * mw;
        for (let x = 1; x < mw - 1; x++) {
          const i = row + x;
          const c = rawAlphaCopy[i];
          if (c <= 2 || c >= 252) continue;
          const avg =
            (c * 2 +
              rawAlphaCopy[i - 1] +
              rawAlphaCopy[i + 1] +
              rawAlphaCopy[i - mw] +
              rawAlphaCopy[i + mw]) /
            6;
          dst[i * 4 + 3] = Math.round(avg);
        }
      }
    }

    if (temporalKey && typeof mediaTime === 'number' && nextAlphaCache) {
      temporalVideoAlphaCache.set(temporalKey, {
        alpha: nextAlphaCache,
        width: mw,
        height: mh,
        mediaTime,
      });
    }

    ctx.putImageData(imgData, 0, 0);
    return {
      maskCanvas: canvas,
      fgFraction: total > 0 ? fgCount / total : 0,
    };
  } finally {
    for (const m of masks) {
      try {
        m.close();
      } catch {
        // ignore close failures
      }
    }
  }
}

function cacheVideoMatte(
  key: string,
  maskCanvas: HTMLCanvasElement,
  mediaTime: number,
  modelUsed: 'portrait' | 'rmbg'
): void {
  if (!videoFrameMatteCache.has(key) && videoFrameMatteCache.size >= MAX_VIDEO_FRAME_CACHE_ENTRIES) {
    let oldestKey: string | null = null;
    let oldestSeq = Infinity;
    for (const [k, v] of videoFrameMatteCache.entries()) {
      if (v.lastUsedSeq < oldestSeq) {
        oldestSeq = v.lastUsedSeq;
        oldestKey = k;
      }
    }
    if (oldestKey) videoFrameMatteCache.delete(oldestKey);
  }
  videoFrameMatteCache.set(key, {
    maskCanvas,
    mediaTime,
    modelUsed,
    lastUsedSeq: ++videoMatteSeq,
  });
}

function triggerWorkerImageCutout(
  assetId: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  cutoutModel: CutoutModelMode = 'auto'
): Promise<HTMLCanvasElement | null> {
  const enginePref = resolveWorkerEnginePref(cutoutModel);
  const cacheKey = `${assetId}:${enginePref}`;
  const existing = imageRmbgCache.get(cacheKey);
  if (existing?.status === 'ready' && existing.maskCanvas) {
    return Promise.resolve(existing.maskCanvas);
  }
  if (existing?.status === 'pending') {
    return Promise.resolve(null);
  }

  const pixels = extractSourcePixelsForWorker(source, srcW, srcH);
  if (!pixels) {
    return Promise.resolve(null);
  }

  imageRmbgCache.set(cacheKey, {
    status: 'pending',
    maskCanvas: null,
    width: pixels.width,
    height: pixels.height,
  });
  emitCutoutUpdate({
    state: 'processing',
    engineLabel:
      enginePref === 'birefnet'
        ? 'Running BiRefNet Pro Matte'
        : 'Running ORMBG Studio Matte',
  });

  return runWorkerSegment(pixels.rgba, pixels.width, pixels.height, enginePref)
    .then((res) => {
      const refined = buildHdRefinedImageCutout(
        res.alpha,
        res.width,
        res.height,
        source,
        srcW,
        srcH
      );
      const shortName = formatCutoutModelName(res.modelId, true);
      imageRmbgCache.set(cacheKey, {
        status: refined.maskCanvas ? 'ready' : 'error',
        maskCanvas: refined.maskCanvas,
        decontaminatedCanvas: refined.decontaminatedCanvas,
        width: refined.maskCanvas?.width ?? res.width,
        height: refined.maskCanvas?.height ?? res.height,
        modelId: res.modelId,
      });
      emitCutoutUpdate({
        state: 'ready',
        engineLabel: `Studio AI (${shortName})`,
        progress: 100,
      });
      return refined.maskCanvas;
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      imageRmbgCache.set(cacheKey, {
        status: 'error',
        maskCanvas: null,
        width: srcW,
        height: srcH,
        error: message,
      });
      emitCutoutUpdate({
        state: 'error',
        engineLabel: 'AI Cutout Error',
        errorMessage: message,
      });
      return null;
    });
}

function triggerWorkerVideoFrameCutout(
  clipKey: string,
  frameKey: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  mediaTime: number,
  cutoutModel: CutoutModelMode = 'auto',
  waitForClipInflight = false
): Promise<HTMLCanvasElement | null> {
  const cached = videoFrameMatteCache.get(frameKey);
  if (cached && cached.modelUsed === 'rmbg') {
    cached.lastUsedSeq = ++videoMatteSeq;
    latestRmbgVideoMaskByClip.set(clipKey, {
      maskCanvas: cached.maskCanvas,
      mediaTime,
    });
    return Promise.resolve(cached.maskCanvas);
  }
  const existingFramePromise = pendingVideoRmbgPromises.get(frameKey);
  if (existingFramePromise) {
    return existingFramePromise;
  }
  if (!waitForClipInflight && pendingVideoRmbgClipKeys.has(clipKey)) {
    return Promise.resolve(null);
  }

  const pixels = extractSourcePixelsForWorker(source, srcW, srcH);
  if (!pixels) return Promise.resolve(null);

  const enginePref = resolveWorkerEnginePref(cutoutModel);
  pendingVideoRmbgKeys.add(frameKey);
  pendingVideoRmbgClipKeys.add(clipKey);
  emitCutoutUpdate({
    state: 'processing',
    engineLabel:
      enginePref === 'birefnet'
        ? 'BiRefNet Video Matte'
        : 'ORMBG Studio Video Cutout',
  });

  const jobPromise = runWorkerSegment(pixels.rgba, pixels.width, pixels.height, enginePref)
    .then((res) => {
      pendingVideoRmbgKeys.delete(frameKey);
      pendingVideoRmbgClipKeys.delete(clipKey);
      pendingVideoRmbgPromises.delete(frameKey);
      const maskCanvas = buildMaskCanvasFromAlphaBytes(res.alpha, res.width, res.height);
      if (maskCanvas) {
        cacheVideoMatte(frameKey, maskCanvas, mediaTime, 'rmbg');
        latestRmbgVideoMaskByClip.set(clipKey, {
          maskCanvas,
          mediaTime,
        });
        const shortName = formatCutoutModelName(res.modelId, false);
        emitCutoutUpdate({
          state: 'ready',
          engineLabel: `Studio AI (${shortName})`,
          progress: 100,
        });
      }
      return maskCanvas;
    })
    .catch((err) => {
      pendingVideoRmbgKeys.delete(frameKey);
      pendingVideoRmbgClipKeys.delete(clipKey);
      pendingVideoRmbgPromises.delete(frameKey);
      emitCutoutUpdate({
        state: 'error',
        engineLabel: 'AI Cutout Error',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return null;
    });

  pendingVideoRmbgPromises.set(frameKey, jobPromise);
  return jobPromise;
}

/**
 * Synchronous mask resolver called by the 60fps canvas compositor.
 * Returns a smooth alpha-matte canvas when the AI model has completed for this frame/image,
 * or triggers async model loading / inference without blocking playback or damaging characters.
 */
export function resolveCutoutMaskCanvas(params: {
  clipKey: string;
  assetId: string;
  assetType: 'video' | 'image' | 'audio' | 'motion';
  source: CanvasImageSource;
  srcW: number;
  srcH: number;
  mediaTime: number;
  cutoutModel?: CutoutModelMode;
  isLivePlayback: boolean;
}): HTMLCanvasElement | null {
  const {
    clipKey,
    assetId,
    assetType,
    source,
    srcW,
    srcH,
    mediaTime,
    cutoutModel = 'auto',
    isLivePlayback,
  } = params;

  if (typeof document === 'undefined' || srcW <= 0 || srcH <= 0) {
    return null;
  }

  const enginePref = resolveWorkerEnginePref(cutoutModel);
  const imgCacheKey = `${assetId}:${enginePref}`;

  if (assetType === 'image') {
    if (cutoutModel === 'portrait') {
      const cached = imagePortraitCache.get(assetId);
      if (cached?.status === 'ready' && cached.maskCanvas) {
        return cached.maskCanvas;
      }
      if (mpImageSegmenter) {
        try {
          const result = mpImageSegmenter.segment(source as TexImageSource);
          const extracted = extractMaskCanvasFromMediaPipeResult(result, mpImageLabels);
          if (extracted && extracted.fgFraction >= 0.015) {
            const refined = buildHdRefinedImageCutout(
              extracted.maskCanvas,
              extracted.maskCanvas.width,
              extracted.maskCanvas.height,
              source,
              srcW,
              srcH
            );
            const finalMask = refined.maskCanvas ?? extracted.maskCanvas;
            imagePortraitCache.set(assetId, {
              status: 'ready',
              maskCanvas: finalMask,
              decontaminatedCanvas: refined.decontaminatedCanvas,
              width: finalMask.width,
              height: finalMask.height,
              modelId: 'mediapipe-multiclass-portrait',
            });
            return finalMask;
          }
          // Non-human subject in portrait mode -> fall back cleanly to universal Studio AI
          nonHumanDetectedKeys.add(assetId);
        } catch {
          // fallback to universal worker model
        }
      } else if (!mpImageLoadFailed) {
        void ensureMediaPipeImageSegmenter();
      }
      void triggerWorkerImageCutout(assetId, source, srcW, srcH, cutoutModel);
      return imageRmbgCache.get(imgCacheKey)?.maskCanvas ?? null;
    }

    // Default ('auto', 'birefnet', or 'rmbg'): Studio AI (ORMBG / BiRefNet + Guided Filter HD)
    const rmbgEntry = imageRmbgCache.get(imgCacheKey);
    if (rmbgEntry?.status === 'ready' && rmbgEntry.maskCanvas) {
      return rmbgEntry.maskCanvas;
    }

    if (!rmbgEntry) {
      void triggerWorkerImageCutout(assetId, source, srcW, srcH, cutoutModel);
    }

    // While neural matte downloads on first use, offer instant portrait preview if human & not flagged non-human
    if (cutoutModel === 'auto' && !nonHumanDetectedKeys.has(assetId)) {
      const pEntry = imagePortraitCache.get(assetId);
      if (pEntry?.status === 'ready' && pEntry.maskCanvas) {
        return pEntry.maskCanvas;
      }
      if (mpImageSegmenter && !pEntry) {
        try {
          const result = mpImageSegmenter.segment(source as TexImageSource);
          const extracted = extractMaskCanvasFromMediaPipeResult(result, mpImageLabels);
          if (extracted && extracted.fgFraction >= 0.025) {
            const refined = buildHdRefinedImageCutout(
              extracted.maskCanvas,
              extracted.maskCanvas.width,
              extracted.maskCanvas.height,
              source,
              srcW,
              srcH
            );
            const finalMask = refined.maskCanvas ?? extracted.maskCanvas;
            imagePortraitCache.set(assetId, {
              status: 'ready',
              maskCanvas: finalMask,
              decontaminatedCanvas: refined.decontaminatedCanvas,
              width: finalMask.width,
              height: finalMask.height,
              modelId: 'mediapipe-selfie',
            });
            return finalMask;
          }
          nonHumanDetectedKeys.add(assetId);
        } catch {
          // ignore
        }
      } else if (!mpImageSegmenter && !mpImageLoadFailed) {
        void ensureMediaPipeImageSegmenter();
      }
    }

    return buildInstantHeuristicCutoutMask(source, srcW, srcH, `img:${assetId}`);
  }

  // Video frames
  if (assetType === 'video') {
    const bucket = Math.round(mediaTime * 20);
    const rmbgFrameKey = `${clipKey}:${enginePref}:${bucket}`;
    const videoKey = `${clipKey}:portrait`;
    const cachedVideo = videoFrameMatteCache.get(videoKey);

    const resolveRmbgFallbackForVideo = (): HTMLCanvasElement | null => {
      const cachedRmbg = videoFrameMatteCache.get(rmbgFrameKey);
      if (cachedRmbg) {
        cachedRmbg.lastUsedSeq = ++videoMatteSeq;
        latestRmbgVideoMaskByClip.set(clipKey, {
          maskCanvas: cachedRmbg.maskCanvas,
          mediaTime,
        });
        return cachedRmbg.maskCanvas;
      }

      const isSourceReady =
        typeof HTMLVideoElement === 'undefined' ||
        !(source instanceof HTMLVideoElement) ||
        (source.readyState >= 2 && !source.seeking && source.videoWidth > 0);
      if (isSourceReady) {
        void triggerWorkerVideoFrameCutout(
          clipKey,
          rmbgFrameKey,
          source,
          srcW,
          srcH,
          mediaTime,
          cutoutModel
        );
      }

      const latestRmbg = latestRmbgVideoMaskByClip.get(clipKey);
      if (latestRmbg && Math.abs(latestRmbg.mediaTime - mediaTime) <= (isLivePlayback ? 1.25 : 0.6)) {
        return latestRmbg.maskCanvas;
      }
      return null;
    };

    if (
      cutoutModel === 'rmbg' ||
      cutoutModel === 'birefnet' ||
      (cutoutModel === 'auto' && nonHumanDetectedKeys.has(clipKey))
    ) {
      const rmbgMask = resolveRmbgFallbackForVideo();
      if (rmbgMask) return rmbgMask;
    }

    // Real-time GPU MediaPipe Multiclass Hair+Portrait AI for video playback & scrubbing
    const minCacheInterval = isLivePlayback ? 0.042 : 0.022;
    if (cachedVideo && Math.abs(cachedVideo.mediaTime - mediaTime) < minCacheInterval) {
      cachedVideo.lastUsedSeq = ++videoMatteSeq;
      return cachedVideo.maskCanvas;
    }

    const canSegmentVideoSource =
      typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement
        ? source.readyState >= 2 && source.videoWidth > 0
        : true;

    if (mpVideoSegmenter && canSegmentVideoSource) {
      try {
        const nowMs = Math.round(performance.now());
        const monotonicTs = Math.max(lastMpVideoTsMs + 1, nowMs);
        lastMpVideoTsMs = monotonicTs;
        const result = mpVideoSegmenter.segmentForVideo(
          source as TexImageSource,
          monotonicTs
        );
        const extracted = extractMaskCanvasFromMediaPipeResult(
          result,
          mpVideoLabels,
          cachedVideo?.maskCanvas,
          clipKey,
          mediaTime
        );
        if (extracted && extracted.fgFraction >= 0.015) {
          nonHumanVideoMissCount.set(clipKey, 0);
          cacheVideoMatte(videoKey, extracted.maskCanvas, mediaTime, 'portrait');
          return extracted.maskCanvas;
        }
        // Non-human video subject detected (object/animal/anime/logo) -> switch auto mode to ORMBG Studio HD
        const misses = (nonHumanVideoMissCount.get(clipKey) ?? 0) + 1;
        nonHumanVideoMissCount.set(clipKey, misses);
        if (cutoutModel === 'auto' && misses >= 2) {
          nonHumanDetectedKeys.add(clipKey);
          return resolveRmbgFallbackForVideo();
        }
      } catch {
        // keep cached mask if transient video decode frame fails
      }
    } else if (!mpVideoSegmenter && !mpVideoLoadFailed) {
      void ensureMediaPipeVideoSegmenter();
    } else if (mpVideoLoadFailed && cutoutModel === 'auto') {
      return resolveRmbgFallbackForVideo();
    }

    if (cachedVideo && Math.abs(cachedVideo.mediaTime - mediaTime) <= 0.75) {
      return cachedVideo.maskCanvas;
    }
    return latestRmbgVideoMaskByClip.get(clipKey)?.maskCanvas ?? buildInstantHeuristicCutoutMask(source, srcW, srcH, `vid:${clipKey}:${Math.round(mediaTime * 10)}`);
  }

  return null;
}

/**
 * Asynchronous pre-render helper for exporter.ts so exported frames wait for
 * AI neural segmentation to finish before compositing each frame.
 */
export async function prepareCutoutMatteForExport(params: {
  clipKey: string;
  assetId: string;
  assetType: 'video' | 'image' | 'audio' | 'motion';
  source: CanvasImageSource;
  srcW: number;
  srcH: number;
  mediaTime: number;
  cutoutModel?: CutoutModelMode;
}): Promise<void> {
  const {
    clipKey,
    assetId,
    assetType,
    source,
    srcW,
    srcH,
    mediaTime,
    cutoutModel = 'auto',
  } = params;

  if (srcW <= 0 || srcH <= 0) return;

  const enginePref = resolveWorkerEnginePref(cutoutModel);
  const imgCacheKey = `${assetId}:${enginePref}`;

  if (assetType === 'image') {
    if (cutoutModel === 'portrait') {
      await ensureMediaPipeImageSegmenter();
      const mask = resolveCutoutMaskCanvas({ ...params, isLivePlayback: false });
      if (mask) return;
    }
    const existing = imageRmbgCache.get(imgCacheKey);
    if (existing?.status === 'ready' && existing.maskCanvas) return;
    if (existing?.status === 'pending') {
      await new Promise<void>((resolve) => {
        const unsub = subscribeCutoutUpdates(() => {
          const st = imageRmbgCache.get(imgCacheKey);
          if (!st || st.status !== 'pending') {
            unsub();
            resolve();
          }
        });
      });
      return;
    }
    await triggerWorkerImageCutout(assetId, source, srcW, srcH, cutoutModel);
    return;
  }

  if (assetType === 'video') {
    const bucket = Math.round(mediaTime * 20);
    const rmbgFrameKey = `${clipKey}:${enginePref}:${bucket}`;
    if (cutoutModel === 'rmbg' || cutoutModel === 'birefnet' || nonHumanDetectedKeys.has(clipKey)) {
      await triggerWorkerVideoFrameCutout(
        clipKey,
        rmbgFrameKey,
        source,
        srcW,
        srcH,
        mediaTime,
        cutoutModel,
        true
      );
      return;
    }

    await ensureMediaPipeVideoSegmenter();
    const mask = resolveCutoutMaskCanvas({ ...params, isLivePlayback: false });
    if ((!mask || !hasVisibleMaskAlpha(mask)) && cutoutModel !== 'portrait') {
      await triggerWorkerVideoFrameCutout(
        clipKey,
        rmbgFrameKey,
        source,
        srcW,
        srcH,
        mediaTime,
        cutoutModel,
        true
      );
    }
  }
}

/**
 * Returns the cached edge-decontaminated HD RGB canvas for a cutout image (only boundary
 * halo pixels are cleaned; interior pixels remain untouched original HD resolution).
 */
export function resolveCutoutDecontaminatedSource(
  assetId: string,
  cutoutModel: CutoutModelMode = 'auto'
): HTMLCanvasElement | null {
  if (cutoutModel === 'portrait') {
    const p = imagePortraitCache.get(assetId);
    if (p?.status === 'ready' && p.decontaminatedCanvas) return p.decontaminatedCanvas;
  }
  const enginePref = resolveWorkerEnginePref(cutoutModel);
  const rmbg = imageRmbgCache.get(`${assetId}:${enginePref}`);
  if (rmbg?.status === 'ready' && rmbg.decontaminatedCanvas) return rmbg.decontaminatedCanvas;
  if (cutoutModel === 'auto') {
    const p = imagePortraitCache.get(assetId);
    if (p?.status === 'ready' && p.decontaminatedCanvas) return p.decontaminatedCanvas;
  }
  return null;
}

/**
 * Polishes an alpha mask canvas (soft edge feather + gentle edge shrink/expand)
 * WITHOUT touching or degrading the character's interior RGB pixels!
 */
export function buildRefinedCutoutMask(
  rawMask: HTMLCanvasElement,
  targetWidth: number,
  targetHeight: number,
  edgeFeatherPx: number,
  edgeShrinkPct: number,
  scratchCanvas: HTMLCanvasElement
): HTMLCanvasElement {
  const feather = clamp(edgeFeatherPx, 0, 10);
  const shrink = clamp(edgeShrinkPct, -20, 30);

  if (scratchCanvas.width !== targetWidth || scratchCanvas.height !== targetHeight) {
    scratchCanvas.width = targetWidth;
    scratchCanvas.height = targetHeight;
  }

  const sCtx = scratchCanvas.getContext('2d', { willReadFrequently: shrink !== 0 });
  if (!sCtx) return rawMask;

  sCtx.save();
  sCtx.imageSmoothingEnabled = true;
  sCtx.imageSmoothingQuality = 'high';
  sCtx.clearRect(0, 0, targetWidth, targetHeight);
  sCtx.filter = feather > 0.05 ? `blur(${feather.toFixed(2)}px)` : 'none';
  sCtx.drawImage(rawMask, 0, 0, targetWidth, targetHeight);
  sCtx.restore();

  if (Math.abs(shrink) >= 1) {
    try {
      const imgData = sCtx.getImageData(0, 0, targetWidth, targetHeight);
      const d = imgData.data;
      // Positive shrink trims semi-transparent background fringe cleanly without biting solid character pixels (alpha >= 245 untouched)
      const shift = (shrink / 100) * 255;
      for (let i = 3; i < d.length; i += 4) {
        const a = d[i];
        if (a <= 0 || a >= 250) continue;
        const adjusted = clamp((a - shift) * (shrink > 0 ? 1.15 : 1.0), 0, 255);
        d[i] = Math.round(adjusted);
      }
      sCtx.putImageData(imgData, 0, 0);
    } catch {
      // ignore if canvas readback fails
    }
  }

  return scratchCanvas;
}

function stampExpandedMask(
  targetCtx: CanvasRenderingContext2D,
  cutoutSource: HTMLCanvasElement,
  width: number,
  height: number,
  radius: number
): void {
  const steps = radius > 12 ? 24 : 16;
  if (radius > 10) {
    const innerR = radius * 0.55;
    for (let s = 0; s < 14; s++) {
      const angle = (s / 14) * Math.PI * 2;
      targetCtx.drawImage(
        cutoutSource,
        Math.cos(angle) * innerR,
        Math.sin(angle) * innerR,
        width,
        height
      );
    }
  }
  for (let s = 0; s < steps; s++) {
    const angle = (s / steps) * Math.PI * 2;
    targetCtx.drawImage(
      cutoutSource,
      Math.cos(angle) * radius,
      Math.sin(angle) * radius,
      width,
      height
    );
  }
}

export interface SilhouetteOutlineOptions {
  effect?: OutlineEffectPreset;
  secondaryColor?: string;
  timeSec?: number;
  auxCanvas?: HTMLCanvasElement;
}

/**
 * Draws a crisp, artifact-free silhouette outline (with full OutlineEffectPreset support)
 * behind any transparent / cutout character canvas.
 */
export function applySilhouetteBorderToCanvas(
  targetCtx: CanvasRenderingContext2D,
  cutoutSource: HTMLCanvasElement,
  width: number,
  height: number,
  borderColor: string,
  borderWidth: number,
  borderOpacity: number,
  tempCanvas: HTMLCanvasElement,
  options?: SilhouetteOutlineOptions
): void {
  const bw = clamp(borderWidth, 1, 64);
  const bo = clamp(borderOpacity / 100, 0, 1);
  if (bo <= 0.01) return;

  const effect: OutlineEffectPreset = options?.effect ?? 'solid';
  const secondaryColor = options?.secondaryColor ?? '#EC4899';
  const timeSec = options?.timeSec ?? 0;

  if (tempCanvas.width !== width || tempCanvas.height !== height) {
    tempCanvas.width = width;
    tempCanvas.height = height;
  }
  const tCtx = tempCanvas.getContext('2d');
  if (!tCtx) return;

  const auxCanvas = options?.auxCanvas ?? createOffscreen2dCanvas(width, height);
  if (auxCanvas && (auxCanvas.width !== width || auxCanvas.height !== height)) {
    auxCanvas.width = width;
    auxCanvas.height = height;
  }
  const aCtx = auxCanvas?.getContext('2d') ?? null;

  const applyEffectFill = (fillCtx: CanvasRenderingContext2D) => {
    fillCtx.globalCompositeOperation = 'source-in';
    if (effect === 'gradient' || effect === 'electro') {
      const grad = fillCtx.createLinearGradient(0, 0, width, height);
      if (effect === 'electro') {
        const shift = 0.5 + 0.4 * Math.sin(timeSec * 5.2);
        grad.addColorStop(0, borderColor);
        grad.addColorStop(clamp(shift, 0.15, 0.85), secondaryColor);
        grad.addColorStop(1, '#FFFFFF');
      } else {
        grad.addColorStop(0, borderColor);
        grad.addColorStop(0.55, secondaryColor);
        grad.addColorStop(1, borderColor);
      }
      fillCtx.fillStyle = grad;
      fillCtx.fillRect(0, 0, width, height);
      return;
    }

    if (effect === 'dashed') {
      // Build crisp diagonal stripe dash pattern so arbitrary character curves get a sticker cutline effect
      const step = Math.max(8, Math.round(bw * 1.6));
      const patCanvas = createOffscreen2dCanvas(step * 2, step * 2);
      const pCtx = patCanvas?.getContext('2d');
      if (patCanvas && pCtx) {
        pCtx.clearRect(0, 0, patCanvas.width, patCanvas.height);
        pCtx.strokeStyle = borderColor;
        pCtx.lineWidth = Math.max(3, step * 0.56);
        pCtx.beginPath();
        for (let k = -patCanvas.width; k <= patCanvas.width * 2; k += step) {
          pCtx.moveTo(k, 0);
          pCtx.lineTo(k + patCanvas.height, patCanvas.height);
        }
        pCtx.stroke();
        const pattern = fillCtx.createPattern(patCanvas, 'repeat');
        if (pattern) {
          fillCtx.fillStyle = pattern;
          fillCtx.fillRect(0, 0, width, height);
          return;
        }
      }
    }

    fillCtx.fillStyle = borderColor;
    fillCtx.fillRect(0, 0, width, height);
  };

  if (effect === 'double' && aCtx && auxCanvas) {
    // Outer ring at full bw in primary color
    tCtx.save();
    tCtx.clearRect(0, 0, width, height);
    stampExpandedMask(tCtx, cutoutSource, width, height, bw);
    // Punch hollow separation ring cleanly inside outer ring
    tCtx.globalCompositeOperation = 'destination-out';
    stampExpandedMask(tCtx, cutoutSource, width, height, bw * 0.58);
    tCtx.globalCompositeOperation = 'source-in';
    tCtx.fillStyle = borderColor;
    tCtx.fillRect(0, 0, width, height);
    tCtx.restore();

    // Inner tight accent rim
    aCtx.save();
    aCtx.clearRect(0, 0, width, height);
    stampExpandedMask(aCtx, cutoutSource, width, height, Math.max(1, bw * 0.34));
    aCtx.globalCompositeOperation = 'source-in';
    aCtx.fillStyle = secondaryColor;
    aCtx.fillRect(0, 0, width, height);
    aCtx.restore();

    targetCtx.save();
    targetCtx.globalCompositeOperation = 'destination-over';
    targetCtx.globalAlpha = bo;
    targetCtx.drawImage(auxCanvas, 0, 0, width, height);
    targetCtx.drawImage(tempCanvas, 0, 0, width, height);
    targetCtx.restore();
    return;
  }

  // Unified solid-union silhouette stamp (prevents semi-transparent overlap banding)
  tCtx.save();
  tCtx.clearRect(0, 0, width, height);
  stampExpandedMask(tCtx, cutoutSource, width, height, bw);
  applyEffectFill(tCtx);
  tCtx.restore();

  if (effect === 'shadow' && aCtx && auxCanvas) {
    aCtx.save();
    aCtx.clearRect(0, 0, width, height);
    aCtx.drawImage(cutoutSource, 0, 0, width, height);
    aCtx.globalCompositeOperation = 'source-in';
    aCtx.fillStyle = secondaryColor;
    aCtx.fillRect(0, 0, width, height);
    aCtx.restore();
  }

  targetCtx.save();
  targetCtx.globalCompositeOperation = 'destination-over';
  targetCtx.globalAlpha = bo;

  if (effect === 'neon' || effect === 'electro') {
    const pulse = effect === 'electro' ? 0.8 + 0.35 * Math.sin(timeSec * 8) : 1;
    targetCtx.shadowColor = effect === 'electro' ? secondaryColor : borderColor;
    targetCtx.shadowBlur = Math.max(8, bw * 2.2 * pulse);
    targetCtx.drawImage(tempCanvas, 0, 0, width, height);
    targetCtx.shadowBlur = Math.max(4, bw * 0.9);
  } else if (effect === 'shadow' && auxCanvas) {
    const dropOffset = Math.max(4, bw * 1.1);
    targetCtx.save();
    targetCtx.globalAlpha = bo * 0.72;
    targetCtx.shadowColor = secondaryColor;
    targetCtx.shadowBlur = Math.max(8, bw * 1.4);
    targetCtx.drawImage(auxCanvas, dropOffset, dropOffset, width, height);
    targetCtx.restore();
  }

  targetCtx.drawImage(tempCanvas, 0, 0, width, height);
  targetCtx.restore();
}
