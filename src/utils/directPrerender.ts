import {
  AspectRatio,
  getTrackLayerRank,
  isAudioTrack,
  isVisualPayloadClip,
  MediaAsset,
  TimelineClip,
  TrackId,
} from '../types/editor';
import {
  getWeightedActiveWordIndex,
  LoadedMediaMap,
  renderFrameToContext,
} from './compositor';
import { expandCompoundClips } from './compoundClips';
import { computeExportDimensions, loadExportImage } from './exporter';
import { ensureScriptFontLoaded } from './languageSupport';
import { recoverAssetBlobFromStorage } from './projectStorage';
import { safeParseJsonText, safeReadResponseJson } from './safeJson';
import { clamp } from './time';

export interface DirectPrerenderStatus {
  state: 'idle' | 'rendering' | 'ready';
  percent: number;
  readyItems: number;
  totalItems: number;
  label: string;
}

export interface OverlayInterval {
  startTime: number;
  endTime: number;
}

const CHUNK_BYTES = 4 * 1024 * 1024;
const BACKOFF_MS = [600, 1500, 3000];

function stableHash64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function isHtmlContentType(res: Response): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return ct.includes('text/html') || ct.includes('application/xhtml+xml');
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  signal: AbortSignal,
  timeoutMs: number
): Promise<Response> {
  const localAc = new AbortController();
  const onOuter = () => localAc.abort();
  signal.addEventListener('abort', onOuter, { once: true });
  const timer = window.setTimeout(() => localAc.abort(), timeoutMs);
  try {
    return await fetch(input, { ...(init ?? {}), signal: localAc.signal });
  } catch (err) {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', onOuter);
  }
}

export function guessDirectAssetExt(
  mimeType: string,
  fallbackType: 'image' | 'video' | 'audio',
  fileName?: string
): string {
  const m = (mimeType || '').toLowerCase();
  const extMatch = /\.([a-z0-9]{2,5})(?:$|\?)/i.exec((fileName || '').trim());
  const nameExt = extMatch ? extMatch[1].toLowerCase() : '';

  if (fallbackType === 'image') {
    if (m.includes('jpeg') || m.includes('jpg') || nameExt === 'jpg' || nameExt === 'jpeg') {
      return 'jpg';
    }
    return 'png';
  }
  if (fallbackType === 'video') {
    if (m.includes('webm') || nameExt === 'webm') return 'webm';
    if (m.includes('quicktime') || nameExt === 'mov') return 'mov';
    if (m.includes('x-matroska') || nameExt === 'mkv') return 'mkv';
    return 'mp4';
  }
  if (m.includes('mpeg') || m.includes('mp3') || nameExt === 'mp3') return 'mp3';
  if (m.includes('wav') || nameExt === 'wav') return 'wav';
  if (m.includes('ogg') || nameExt === 'ogg') return 'ogg';
  if (m.includes('webm') || nameExt === 'webm') return 'webm';
  if (m.includes('flac') || nameExt === 'flac') return 'flac';
  return 'm4a';
}

export function doesImageClipNeedPrebake(clip: TimelineClip): boolean {
  if (clip.filterPreset && clip.filterPreset !== 'neutral') return true;
  if (clip.chromaKeyEnabled || clip.bgRemovalCutout) return true;
  if (clip.maskShape && clip.maskShape !== 'none') return true;
  if (clip.borderEnabled) return true;
  if (clip.fxPreset && clip.fxPreset !== 'none' && (clip.fxIntensity ?? 0) > 0) return true;
  if (clip.framePreset && clip.framePreset !== 'none') return true;
  if (clip.blendMode && clip.blendMode !== 'normal') return true;
  if ((clip.motionBlur ?? 0) > 0 || (clip.glowIntensity ?? 0) > 0) return true;
  if (Math.abs(clip.rotation ?? 0) > 0.05) return true;
  return false;
}

export function computeDirectOverlayDimensions(
  width: number,
  height: number,
  totalDuration: number,
  intervalCount: number
): { ovWidth: number; ovHeight: number } {
  const maxOvW =
    totalDuration > 120 || intervalCount > 140
      ? 854
      : Math.max(width, height) > 1920
      ? 960
      : 1280;
  if (width > maxOvW) {
    const ovWidth = Math.max(128, Math.round(maxOvW / 2) * 2);
    const ovHeight = Math.max(128, Math.round((height * (ovWidth / width)) / 2) * 2);
    return { ovWidth, ovHeight };
  }
  return { ovWidth: width, ovHeight: height };
}

export function collectOptimizedOverlayIntervals(
  overlayClips: TimelineClip[],
  totalDuration: number
): OverlayInterval[] {
  if (overlayClips.length === 0) return [];
  const points = new Set<number>([0, totalDuration]);
  const denseTimeline = overlayClips.length > 55 || totalDuration > 100;
  const ultraDenseTimeline = overlayClips.length > 160 || totalDuration > 240;
  const massiveTimeline = overlayClips.length > 320 || totalDuration > 420;
  const extremeTimeline = overlayClips.length > 460 || totalDuration > 540;
  const minStepGap = extremeTimeline
    ? 0.45
    : massiveTimeline
    ? 0.3
    : ultraDenseTimeline
    ? 0.2
    : denseTimeline
    ? 0.09
    : 0.04;

  for (const clip of overlayClips) {
    const start = clamp(clip.startTime, 0, totalDuration);
    const end = clamp(clip.startTime + clip.duration, 0, totalDuration);
    if (end <= start + 0.01) continue;
    points.add(Number(start.toFixed(4)));
    points.add(Number(end.toFixed(4)));

    if (clip.textConfig) {
      const cfg = clip.textConfig;
      const hasWordActive =
        Boolean(cfg.captionWordHighlight) ||
        (Boolean(cfg.captionActiveMode) && cfg.captionActiveMode !== 'none') ||
        cfg.captionLineMode === 'word-by-word';
      if (hasWordActive && (!extremeTimeline || clip.duration >= 2.2)) {
        const words = cfg.text.trim().split(/\s+/).filter(Boolean);
        if (words.length > 1) {
          let lastIdx = -1;
          let lastPoint = start;
          const maxSteps = extremeTimeline
            ? 2
            : massiveTimeline
            ? Math.min(2, words.length)
            : ultraDenseTimeline
            ? Math.min(3, words.length)
            : denseTimeline
            ? Math.min(6, words.length)
            : Math.max(words.length * 4, Math.ceil(clip.duration * 14));
          for (let s = 0; s <= maxSteps; s++) {
            const localT = (s / maxSteps) * clip.duration;
            const wIdx = getWeightedActiveWordIndex(words, localT, clip.duration);
            const candidate = Number(clamp(clip.startTime + localT, start, end).toFixed(4));
            if (wIdx !== lastIdx && candidate - lastPoint >= minStepGap) {
              lastIdx = wIdx;
              lastPoint = candidate;
              points.add(candidate);
            }
          }
        }
      }
      if (cfg.lowerThirdVariant && (cfg.socialPlatform || cfg.lowerThirdBadgeIcon)) {
        const animRate = massiveTimeline ? 4 : denseTimeline ? 7 : 15;
        const animSteps = Math.max(6, Math.ceil(clip.duration * animRate));
        for (let k = 1; k < animSteps; k++) {
          points.add(Number(clamp(start + (k / animSteps) * clip.duration, start, end).toFixed(4)));
        }
      } else {
        const enterDur = Math.min(0.45, clip.duration * 0.3);
        if (!hasWordActive && !massiveTimeline && cfg.animation && cfg.animation !== 'none' && enterDur > 0.08) {
          const animSteps = ultraDenseTimeline
            ? 2
            : denseTimeline
            ? 3
            : Math.max(4, Math.ceil(enterDur * 10));
          for (let k = 1; k < animSteps; k++) {
            points.add(Number(clamp(start + (k / animSteps) * enterDur, start, end).toFixed(4)));
          }
        }
      }
    } else if (clip.stickerConfig?.kind === 'audio-wave') {
      const waveRate = massiveTimeline ? 4 : denseTimeline ? 6 : 10;
      const waveSteps = Math.max(4, Math.ceil(clip.duration * waveRate));
      for (let k = 1; k < waveSteps; k++) {
        points.add(Number(clamp(start + (k / waveSteps) * clip.duration, start, end).toFixed(4)));
      }
    } else if (
      clip.stickerConfig?.kind === 'social-lower-third' ||
      clip.stickerConfig?.kind === 'subscribe-btn'
    ) {
      const animRate = massiveTimeline ? 4 : denseTimeline ? 7 : 15;
      const animSteps = Math.max(6, Math.ceil(clip.duration * animRate));
      for (let k = 1; k < animSteps; k++) {
        points.add(Number(clamp(start + (k / animSteps) * clip.duration, start, end).toFixed(4)));
      }
    }
  }

  const sorted = Array.from(points).sort((a, b) => a - b);
  const intervals: OverlayInterval[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (b - a < 0.03) continue;
    const mid = (a + b) * 0.5;
    const hasActive = overlayClips.some(
      (c) => mid >= c.startTime && mid < c.startTime + c.duration
    );
    if (hasActive) {
      intervals.push({ startTime: a, endTime: b });
    }
  }
  return intervals;
}

export function computeMediaPrerenderKey(
  asset: MediaAsset,
  kind: 'image' | 'video' | 'audio',
  ext: string
): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  const stableUrlSig = asset.url.startsWith('data:')
    ? `data:${asset.url.length}:${asset.url.slice(0, 64)}`
    : asset.url.startsWith('/api/stock/proxy') || asset.url.startsWith('http')
    ? asset.url.slice(0, 128)
    : 'local';
  const sig = [
    asset.id,
    kind,
    asset.type,
    asset.name || '',
    Number.isFinite(asset.duration) ? asset.duration.toFixed(3) : '0',
    stableUrlSig,
  ].join('|');
  return `m_${stableHash64(sig)}.${safeExt}`;
}

export function computeBakedImagePrerenderKey(
  clip: TimelineClip,
  asset: MediaAsset,
  width: number,
  height: number,
  ext: string
): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
  const neutralPart = {
    assetId: asset.id,
    assetName: asset.name || '',
    assetDuration: Number.isFinite(asset.duration) ? Number(asset.duration.toFixed(3)) : 0,
    width,
    height,
    opacity: clip.opacity,
    filterPreset: clip.filterPreset,
    brightness: clip.brightness,
    contrast: clip.contrast,
    saturation: clip.saturation,
    warmth: clip.warmth,
    blur: clip.blur,
    vignette: clip.vignette,
    chromaKeyEnabled: clip.chromaKeyEnabled,
    chromaKeyColor: clip.chromaKeyColor,
    chromaKeyTolerance: clip.chromaKeyTolerance,
    chromaKeySpill: clip.chromaKeySpill,
    bgRemovalCutout: clip.bgRemovalCutout,
    cutoutModel: clip.cutoutModel,
    cutoutEdgeFeather: clip.cutoutEdgeFeather,
    cutoutEdgeShrink: clip.cutoutEdgeShrink,
    maskShape: clip.maskShape,
    customMaskId: clip.customMaskId,
    maskCenterX: clip.maskCenterX,
    maskCenterY: clip.maskCenterY,
    maskWidth: clip.maskWidth,
    maskHeight: clip.maskHeight,
    maskFeather: clip.maskFeather,
    maskInvert: clip.maskInvert,
    borderEnabled: clip.borderEnabled,
    borderStyle: clip.borderStyle,
    borderEffect: clip.borderEffect,
    borderColor: clip.borderColor,
    borderSecondaryColor: clip.borderSecondaryColor,
    borderWidth: clip.borderWidth,
    borderRounded: clip.borderRounded,
    borderOpacity: clip.borderOpacity,
    fxPreset: clip.fxPreset,
    fxIntensity: clip.fxIntensity,
    framePreset: clip.framePreset,
    frameColor: clip.frameColor,
    frameThickness: clip.frameThickness,
    blendMode: clip.blendMode,
    blendIntensity: clip.blendIntensity,
    motionBlur: clip.motionBlur,
    glowIntensity: clip.glowIntensity,
    rotation: clip.rotation,
    scale: clip.scale,
    x: clip.x,
    y: clip.y,
  };
  return `bk_${stableHash64(JSON.stringify(neutralPart))}.${safeExt}`;
}

let cachedOverlayEncodeFormat: { mime: string; ext: 'webp' | 'png'; quality: number } | null = null;

export function getFastOverlayEncodeFormat(): { mime: string; ext: 'webp' | 'png'; quality: number } {
  if (cachedOverlayEncodeFormat) return cachedOverlayEncodeFormat;
  if (typeof document !== 'undefined') {
    try {
      const testCanvas = document.createElement('canvas');
      testCanvas.width = 2;
      testCanvas.height = 2;
      const dataUrl = testCanvas.toDataURL('image/webp', 0.9);
      if (dataUrl.startsWith('data:image/webp')) {
        cachedOverlayEncodeFormat = { mime: 'image/webp', ext: 'webp', quality: 0.85 };
        return cachedOverlayEncodeFormat;
      }
    } catch {
      // Fallback to PNG below
    }
  }
  cachedOverlayEncodeFormat = { mime: 'image/png', ext: 'png', quality: 0.9 };
  return cachedOverlayEncodeFormat;
}

export function computeOverlayFramePrerenderKey(params: {
  ovWidth: number;
  ovHeight: number;
  midTime: number;
  activeClips: TimelineClip[];
  trackOrder?: TrackId[];
  hiddenTracks?: Record<string, boolean>;
  ext?: 'webp' | 'png';
}): string {
  const {
    ovWidth,
    ovHeight,
    midTime,
    activeClips,
    trackOrder,
    hiddenTracks,
    ext = getFastOverlayEncodeFormat().ext,
  } = params;
  const clipSigs = activeClips.map((c) => {
    const localT = clamp(midTime - c.startTime, 0, c.duration);
    const hasWordActive = Boolean(
      c.textConfig &&
        (c.textConfig.captionWordHighlight ||
          (c.textConfig.captionActiveMode && c.textConfig.captionActiveMode !== 'none') ||
          c.textConfig.captionLineMode === 'word-by-word')
    );
    const words = c.textConfig?.text?.trim().split(/\s+/).filter(Boolean) ?? [];
    const wordIdx = hasWordActive ? getWeightedActiveWordIndex(words, localT, c.duration) : -1;
    const isAnimEnter =
      Boolean(c.textConfig?.animation && c.textConfig.animation !== 'none') &&
      localT < Math.min(0.46, c.duration * 0.32);
    const isFade =
      ((c.fadeIn ?? 0) > 0.01 && localT < (c.fadeIn ?? 0)) ||
      ((c.fadeOut ?? 0) > 0.01 && localT > c.duration - (c.fadeOut ?? 0));
    const isWave = c.stickerConfig?.kind === 'audio-wave';
    const animStep =
      isAnimEnter || isFade || isWave ? Math.round(localT * 20) : -1;

    return {
      id: c.id,
      track: c.track,
      rank: getTrackLayerRank(c.track, trackOrder),
      duration: Number(c.duration.toFixed(3)),
      x: c.x,
      y: c.y,
      scale: c.scale,
      rotation: c.rotation,
      opacity: c.opacity,
      fadeIn: c.fadeIn,
      fadeOut: c.fadeOut,
      blendMode: c.blendMode,
      blendIntensity: c.blendIntensity,
      wordIdx,
      animStep,
      textConfig: c.textConfig,
      stickerConfig: c.stickerConfig,
    };
  });
  const hiddenList = hiddenTracks
    ? Object.keys(hiddenTracks)
        .filter((k) => hiddenTracks[k])
        .sort()
    : [];
  const raw = JSON.stringify({
    ovWidth,
    ovHeight,
    hiddenList,
    clips: clipSigs,
  });
  return `ov_${stableHash64(raw)}.${ext}`;
}

export function packOverlayPngEntries(
  entries: Array<{ key: string; bytes: Uint8Array }>
): ArrayBuffer {
  const encoder = new TextEncoder();
  const encodedKeys = entries.map((e) => encoder.encode(e.key));
  let totalSize = 4;
  for (let i = 0; i < entries.length; i++) {
    totalSize += 2 + encodedKeys[i].byteLength + 4 + entries[i].bytes.byteLength;
  }
  const buf = new ArrayBuffer(totalSize);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);
  let offset = 0;
  view.setUint32(offset, entries.length, true);
  offset += 4;
  for (let i = 0; i < entries.length; i++) {
    const keyBytes = encodedKeys[i];
    const dataBytes = entries[i].bytes;
    view.setUint16(offset, keyBytes.byteLength, true);
    offset += 2;
    out.set(keyBytes, offset);
    offset += keyBytes.byteLength;
    view.setUint32(offset, dataBytes.byteLength, true);
    offset += 4;
    out.set(dataBytes, offset);
    offset += dataBytes.byteLength;
  }
  return buf;
}

const PRERENDER_BACKOFF_MS = [500, 1200, 2500, 4500, 7500, 10000];
const PRERENDER_RATE_LIMIT_MS = [6000, 12000, 20000, 30000, 45000, 60000];

function parsePrerenderRateLimitWaitMs(res: Response | null, attempt: number): number {
  const retryAfter = res?.headers.get('retry-after')?.trim();
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(60000, Math.max(4000, Math.round(secs * 1000)));
    }
    const dateMs = Date.parse(retryAfter);
    if (Number.isFinite(dateMs)) {
      return Math.min(60000, Math.max(4000, dateMs - Date.now()));
    }
  }
  const base = PRERENDER_RATE_LIMIT_MS[Math.min(attempt, PRERENDER_RATE_LIMIT_MS.length - 1)];
  return base + Math.round(Math.random() * 1200);
}

export async function uploadOverlayPackToEndpoint(
  endpointUrl: string,
  extraHeaders: Record<string, string>,
  entries: Array<{ key: string; bytes: Uint8Array }>,
  signal: AbortSignal
): Promise<void> {
  if (entries.length === 0) return;
  const payload = packOverlayPngEntries(entries);
  let lastErr: unknown;
  let nextDelayMs = 0;
  let rateLimitHits = 0;
  for (let attempt = 0; attempt < 8; attempt++) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (attempt > 0) {
      const waitMs =
        nextDelayMs > 0
          ? nextDelayMs
          : PRERENDER_BACKOFF_MS[Math.min(attempt - 1, PRERENDER_BACKOFF_MS.length - 1)];
      nextDelayMs = 0;
      await sleepWithAbort(waitMs, signal);
    }
    try {
      const res = await fetchWithTimeout(
        endpointUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            ...extraHeaders,
          },
          body: payload,
        },
        signal,
        120000
      );
      if (!res.ok || isHtmlContentType(res)) {
        const txt = await res.text().catch(() => '');
        const parsedErr = safeParseJsonText<{ error?: string }>(txt, {
          status: res.status,
          fallbackMessage:
            res.status === 429
              ? 'Rate limit reached during overlay upload (HTTP 429)'
              : `Overlay batch upload failed (${res.status})`,
        });
        const msg =
          (parsedErr.ok ? parsedErr.data?.error : parsedErr.error) ||
          `Overlay batch upload failed (${res.status})`;
        const err = new Error(msg);
        const retryable =
          isRetryableStatus(res.status) ||
          (parsedErr.ok === false && parsedErr.isHtml && res.status !== 413) ||
          isHtmlContentType(res);
        if (!retryable) throw err;
        if (res.status === 429) {
          nextDelayMs = parsePrerenderRateLimitWaitMs(res, rateLimitHits);
          rateLimitHits++;
        }
        lastErr = err;
        continue;
      }
      return;
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime = 'image/png', quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to encode canvas image'));
      },
      mime,
      quality
    );
  });
}

async function acquireBlobForPrerender(
  asset: MediaAsset,
  signal: AbortSignal
): Promise<Blob | null> {
  if (signal.aborted) return null;
  if (asset.url && asset.url.startsWith('/api/projects/media/')) {
    // Already backed up on server; direct export attaches from backup dir directly
    return null;
  }
  if (asset.url && asset.url.startsWith('data:')) {
    const r = await fetch(asset.url);
    return await r.blob();
  }
  if (asset.url && !asset.url.startsWith('blob:stored-')) {
    try {
      const res = await fetchWithTimeout(asset.url, { cache: 'no-store' }, signal, 45000);
      if (res.ok) {
        const b = await res.blob();
        if (b.size > 0) return b;
      }
    } catch {
      if (signal.aborted) return null;
    }
  }
  return await recoverAssetBlobFromStorage(asset.id);
}

async function uploadMediaBlobToPrerenderCache(
  cacheKey: string,
  blob: Blob,
  signal: AbortSignal
): Promise<void> {
  if (blob.size <= CHUNK_BYTES) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal.aborted) return;
      if (attempt > 0) await sleepWithAbort(BACKOFF_MS[attempt - 1], signal);
      try {
        const res = await fetchWithTimeout(
          '/api/prerender/media',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'x-prerender-key': cacheKey,
            },
            body: blob,
          },
          signal,
          90000
        );
        if (res.ok && !isHtmlContentType(res)) return;
        if (!isRetryableStatus(res.status) && !isHtmlContentType(res)) return;
      } catch {
        if (signal.aborted) return;
      }
    }
    return;
  }

  const totalChunks = Math.ceil(blob.size / CHUNK_BYTES);
  for (let i = 0; i < totalChunks; i++) {
    if (signal.aborted) return;
    const start = i * CHUNK_BYTES;
    const end = Math.min(blob.size, start + CHUNK_BYTES);
    const slice = blob.slice(start, end);
    let ok = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal.aborted) return;
      if (attempt > 0) await sleepWithAbort(BACKOFF_MS[attempt - 1], signal);
      try {
        const res = await fetchWithTimeout(
          '/api/prerender/media/chunk',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'x-prerender-key': cacheKey,
              'x-chunk-index': String(i),
              'x-chunk-total': String(totalChunks),
              'x-chunk-offset': String(start),
            },
            body: slice,
          },
          signal,
          90000
        );
        if (res.ok && !isHtmlContentType(res)) {
          ok = true;
          break;
        }
        if (!isRetryableStatus(res.status) && !isHtmlContentType(res)) return;
      } catch {
        if (signal.aborted) return;
      }
    }
    if (!ok) return;
    await sleepWithAbort(10, signal);
  }

  await fetchWithTimeout(
    '/api/prerender/media/finalize',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: cacheKey }),
    },
    signal,
    20000
  ).catch(() => {});
}

export async function runDirectBackgroundPrerender(params: {
  aspectRatio: AspectRatio;
  resolution?: '720p' | '1080p' | '4k';
  clips: TimelineClip[];
  assets: MediaAsset[];
  hiddenTracks?: Record<string, boolean>;
  mutedTracks?: Record<string, boolean>;
  trackOrder?: TrackId[];
  signal: AbortSignal;
  onStatus?: (status: DirectPrerenderStatus) => void;
}): Promise<void> {
  const {
    aspectRatio,
    resolution = '1080p',
    clips: rawClips,
    assets,
    hiddenTracks,
    mutedTracks,
    trackOrder,
    signal,
    onStatus,
  } = params;

  const totalDuration = rawClips.reduce((max, c) => Math.max(max, c.startTime + c.duration), 0);
  if (totalDuration <= 0 || signal.aborted) {
    onStatus?.({ state: 'idle', percent: 0, readyItems: 0, totalItems: 0, label: '' });
    return;
  }
  const clips = expandCompoundClips(rawClips, { hiddenTracks, mutedTracks });

  try {
    const healthRes = await fetchWithTimeout('/api/health', undefined, signal, 8000);
    const parsedHealth = await safeReadResponseJson<{ ok?: boolean; ffmpegReady?: boolean }>(
      healthRes,
      'Health check'
    );
    if (!parsedHealth.ok || !parsedHealth.data?.ok || !parsedHealth.data.ffmpegReady || signal.aborted) {
      return;
    }
  } catch {
    return;
  }

  const assetById = new Map(assets.map((a) => [a.id, a]));
  const { width, height } = computeExportDimensions(aspectRatio, resolution);

  // 1. Collect raw media items + baked images
  const visualClips = [...clips]
    .filter((c) => isVisualPayloadClip(c) && !hiddenTracks?.[c.track])
    .sort((a, b) => {
      const rankDiff =
        getTrackLayerRank(a.track, trackOrder) - getTrackLayerRank(b.track, trackOrder);
      if (rankDiff !== 0) return rankDiff;
      return a.startTime - b.startTime;
    });

  const audibleClips = clips.filter((c) => {
    if (hiddenTracks?.[c.track] || mutedTracks?.[c.track]) return false;
    if (c.muted || c.volume <= 0 || c.duration <= 0) return false;
    const asset = assetById.get(c.assetId);
    return Boolean(asset && (asset.type === 'audio' || asset.type === 'video'));
  });

  const rawMediaMap = new Map<
    string,
    { asset: MediaAsset; kind: 'image' | 'video' | 'audio'; cacheKey: string }
  >();
  const bakedImageItems: Array<{ clip: TimelineClip; asset: MediaAsset; cacheKey: string; ext: string }> = [];
  const seenBakeKeys = new Set<string>();

  const fastOverlayFmt = getFastOverlayEncodeFormat();
  for (const clip of visualClips) {
    const asset = assetById.get(clip.assetId);
    if (!asset) continue;
    if (asset.type === 'image') {
      if (doesImageClipNeedPrebake(clip)) {
        const hasAlpha =
          Boolean(clip.chromaKeyEnabled || clip.bgRemovalCutout) ||
          Boolean(clip.maskShape && clip.maskShape !== 'none') ||
          Math.abs(clip.rotation ?? 0) > 0.05 ||
          (clip.scale ?? 100) < 99.9 ||
          Math.abs(clip.x ?? 0) > 0.1 ||
          Math.abs(clip.y ?? 0) > 0.1;
        const ext = hasAlpha ? fastOverlayFmt.ext : 'jpg';
        const cacheKey = computeBakedImagePrerenderKey(clip, asset, width, height, ext);
        if (!seenBakeKeys.has(cacheKey)) {
          seenBakeKeys.add(cacheKey);
          bakedImageItems.push({ clip, asset, cacheKey, ext });
        }
      } else if (!rawMediaMap.has(asset.id)) {
        const ext = guessDirectAssetExt(asset.type, 'image', asset.name);
        if (!asset.url?.startsWith('/api/projects/media/')) {
          rawMediaMap.set(asset.id, {
            asset,
            kind: 'image',
            cacheKey: computeMediaPrerenderKey(asset, 'image', ext),
          });
        }
      }
    } else if (asset.type === 'video' && !rawMediaMap.has(asset.id)) {
      if (!asset.url?.startsWith('/api/projects/media/')) {
        const ext = guessDirectAssetExt(asset.type, 'video', asset.name);
        rawMediaMap.set(asset.id, {
          asset,
          kind: 'video',
          cacheKey: computeMediaPrerenderKey(asset, 'video', ext),
        });
      }
    }
  }

  for (const ac of audibleClips) {
    const asset = assetById.get(ac.assetId);
    if (!asset || rawMediaMap.has(asset.id)) continue;
    if ((asset.type === 'audio' || asset.type === 'video') && !asset.url?.startsWith('/api/projects/media/')) {
      const ext = guessDirectAssetExt(asset.type, asset.type, asset.name);
      rawMediaMap.set(asset.id, {
        asset,
        kind: asset.type,
        cacheKey: computeMediaPrerenderKey(asset, asset.type, ext),
      });
    }
  }

  // 2. Collect sparse overlay frame intervals & cache keys
  const overlayClips = clips.filter(
    (c) => (Boolean(c.textConfig) || Boolean(c.stickerConfig)) && !hiddenTracks?.[c.track]
  );
  const longWaveSet = new Set(
    overlayClips.filter(
      (c) =>
        c.stickerConfig?.kind === 'audio-wave' &&
        c.duration > 3.5 &&
        (!c.keyframes || c.keyframes.length < 2)
    )
  );
  const sparseOverlayClips = overlayClips.filter((c) => !longWaveSet.has(c));
  const intervals = collectOptimizedOverlayIntervals(sparseOverlayClips, totalDuration);
  const { ovWidth, ovHeight } = computeDirectOverlayDimensions(
    width,
    height,
    totalDuration,
    intervals.length
  );

  const overlayTasks: Array<{
    cacheKey: string;
    midTime: number;
    activeClips: TimelineClip[];
  }> = [];
  const seenOvKeys = new Set<string>();

  for (const iv of intervals) {
    const midTime = (iv.startTime + iv.endTime) * 0.5;
    const activeClips = sparseOverlayClips.filter(
      (c) => midTime >= c.startTime && midTime < c.startTime + c.duration
    );
    if (activeClips.length === 0) continue;
    const cacheKey = computeOverlayFramePrerenderKey({
      ovWidth,
      ovHeight,
      midTime,
      activeClips,
      trackOrder,
      hiddenTracks,
      ext: fastOverlayFmt.ext,
    });
    if (!seenOvKeys.has(cacheKey)) {
      seenOvKeys.add(cacheKey);
      overlayTasks.push({ cacheKey, midTime, activeClips });
    }
  }

  const mediaEntries = Array.from(rawMediaMap.values());
  const totalItems = mediaEntries.length + bakedImageItems.length + overlayTasks.length;
  if (totalItems === 0) {
    onStatus?.({ state: 'ready', percent: 100, readyItems: 0, totalItems: 0, label: 'Ready for instant export' });
    return;
  }

  // 3. Query server for already cached media & overlays
  const mediaKeys = mediaEntries.map((m) => m.cacheKey);
  const overlayAndBakeKeys = [
    ...bakedImageItems.map((b) => b.cacheKey),
    ...overlayTasks.map((o) => o.cacheKey),
  ];

  const cachedMediaSet = new Set<string>();
  const cachedOverlaySet = new Set<string>();

  try {
    for (let i = 0; i < mediaKeys.length; i += 400) {
      if (signal.aborted) return;
      const mRes = await fetchWithTimeout(
        '/api/prerender/media-check',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ keys: mediaKeys.slice(i, i + 400) }),
        },
        signal,
        15000
      );
      const parsedMedia = await safeReadResponseJson<{ cachedKeys?: string[] }>(
        mRes,
        'Media cache check'
      );
      if (parsedMedia.ok && Array.isArray(parsedMedia.data?.cachedKeys)) {
        parsedMedia.data.cachedKeys.forEach((k) => cachedMediaSet.add(k));
      }
    }
    for (let i = 0; i < overlayAndBakeKeys.length; i += 4000) {
      if (signal.aborted) return;
      const oRes = await fetchWithTimeout(
        '/api/prerender/overlay-check',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ keys: overlayAndBakeKeys.slice(i, i + 4000) }),
        },
        signal,
        20000
      );
      const parsedOverlay = await safeReadResponseJson<{ cachedKeys?: string[] }>(
        oRes,
        'Overlay cache check'
      );
      if (parsedOverlay.ok && Array.isArray(parsedOverlay.data?.cachedKeys)) {
        parsedOverlay.data.cachedKeys.forEach((k) => cachedOverlaySet.add(k));
      }
    }
  } catch {
    if (signal.aborted) return;
  }

  let readyItems = cachedMediaSet.size + cachedOverlaySet.size;
  const emit = (label: string) => {
    const pct = totalItems > 0 ? Math.min(100, Math.round((readyItems / totalItems) * 100)) : 100;
    onStatus?.({
      state: readyItems >= totalItems ? 'ready' : 'rendering',
      percent: pct,
      readyItems,
      totalItems,
      label,
    });
  };

  if (readyItems >= totalItems) {
    emit('Pre-rendered & ready');
    return;
  }

  emit(`Auto pre-rendering (${readyItems}/${totalItems})...`);

  // 4. Upload missing raw media gently in background
  for (const entry of mediaEntries) {
    if (signal.aborted) return;
    if (cachedMediaSet.has(entry.cacheKey)) continue;
    try {
      const blob = await acquireBlobForPrerender(entry.asset, signal);
      if (blob && blob.size > 0 && !signal.aborted) {
        await uploadMediaBlobToPrerenderCache(entry.cacheKey, blob, signal);
        readyItems++;
        emit(`Pre-caching media (${readyItems}/${totalItems})...`);
      }
    } catch {
      if (signal.aborted) return;
    }
  }

  // 5. Render & batch-upload missing baked images and sparse overlays
  const missingBakes = bakedImageItems.filter((b) => !cachedOverlaySet.has(b.cacheKey));
  const missingOverlays = overlayTasks.filter((o) => !cachedOverlaySet.has(o.cacheKey));
  if (missingBakes.length === 0 && missingOverlays.length === 0) {
    emit('Pre-rendered & ready');
    return;
  }

  const bakeCanvas = document.createElement('canvas');
  const bakeCtx = bakeCanvas.getContext('2d', { alpha: true });
  if (!bakeCtx) return;

  if (overlayClips.length > 0) {
    for (const c of overlayClips) {
      if (c.textConfig) {
        ensureScriptFontLoaded(c.textConfig.fontFamily);
        ensureScriptFontLoaded(c.textConfig.text);
      }
    }
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      await Promise.race([
        document.fonts.ready.catch(() => {}),
        new Promise<void>((r) => window.setTimeout(r, 1200)),
      ]);
    }
  }

  let batch: Array<{ key: string; bytes: Uint8Array }> = [];
  let batchBytes = 0;
  let pendingFlush: Promise<void> | null = null;

  const flushBatch = async (waitAll = false) => {
    if (batch.length > 0) {
      const toSend = batch;
      batch = [];
      batchBytes = 0;
      const prevFlush = pendingFlush;
      const runSend = async () => {
        if (prevFlush) {
          await prevFlush.catch(() => {});
        }
        await uploadOverlayPackToEndpoint('/api/prerender/overlay-pack', {}, toSend, signal);
        readyItems += toSend.length;
        emit(`Pre-rendering timeline (${readyItems}/${totalItems})...`);
      };
      pendingFlush = runSend();
    }
    if (waitAll && pendingFlush) {
      const toWait = pendingFlush;
      pendingFlush = null;
      await toWait;
    }
  };

  if (missingBakes.length > 0) {
    bakeCanvas.width = width;
    bakeCanvas.height = height;
    for (const b of missingBakes) {
      if (signal.aborted) return;
      try {
        let img: HTMLImageElement;
        try {
          img = await loadExportImage(b.asset.url);
        } catch {
          const recovered = await recoverAssetBlobFromStorage(b.asset.id);
          if (!recovered) continue;
          const tempUrl = URL.createObjectURL(recovered);
          try {
            img = await loadExportImage(tempUrl);
          } finally {
            URL.revokeObjectURL(tempUrl);
          }
        }
        const tempMap: LoadedMediaMap = new Map([[b.asset.id, img]]);
        if (b.clip.maskShape === 'custom' && b.clip.customMaskId && b.clip.customMaskDataUrl) {
          try {
            const maskImg = await loadExportImage(b.clip.customMaskDataUrl);
            tempMap.set(`mask:${b.clip.customMaskId}`, maskImg);
          } catch {
            // ignore
          }
        }
        const neutralClip: TimelineClip = {
          ...b.clip,
          fadeIn: 0,
          fadeOut: 0,
          opacity: 100,
          kenBurns: 'none',
          transitionIn: 'none',
          transitionOut: 'none',
          animationIn: 'none',
          animationOut: 'none',
          animationCombo: 'none',
          startTime: 0,
          duration: 10,
        };
        const hasAlphaBake = b.ext === 'png' || b.ext === 'webp';
        bakeCtx.clearRect(0, 0, width, height);
        renderFrameToContext(bakeCtx, width, height, 0.5, [neutralClip], [b.asset], tempMap, {
          hideSelectionOutline: true,
          fastExport: true,
          transparentOverlaysOnly: false,
          skipBackgroundFill: hasAlphaBake,
        });
        const bakeMime =
          b.ext === 'webp' ? 'image/webp' : b.ext === 'png' ? 'image/png' : 'image/jpeg';
        const outBlob = await canvasToBlob(bakeCanvas, bakeMime, 0.86);
        const bytes = new Uint8Array(await outBlob.arrayBuffer());
        batch.push({ key: b.cacheKey, bytes });
        batchBytes += bytes.byteLength;
        if (batch.length >= 44 || batchBytes >= 14 * 1024 * 1024) {
          await flushBatch(false);
        }
      } catch {
        if (signal.aborted) return;
      }
    }
  }

  if (missingOverlays.length > 0) {
    bakeCanvas.width = ovWidth;
    bakeCanvas.height = ovHeight;
    const emptyMedia: LoadedMediaMap = new Map();
    for (let oi = 0; oi < missingOverlays.length; oi++) {
      const ov = missingOverlays[oi];
      if (signal.aborted) return;
      try {
        bakeCtx.clearRect(0, 0, ovWidth, ovHeight);
        renderFrameToContext(bakeCtx, ovWidth, ovHeight, ov.midTime, ov.activeClips, assets, emptyMedia, {
          hideSelectionOutline: true,
          fastExport: true,
          transparentOverlaysOnly: true,
          hiddenTracks,
          trackOrder,
        });
        const ovBlob = await canvasToBlob(bakeCanvas, fastOverlayFmt.mime, fastOverlayFmt.quality);
        const bytes = new Uint8Array(await ovBlob.arrayBuffer());
        batch.push({ key: ov.cacheKey, bytes });
        batchBytes += bytes.byteLength;
        if (batch.length >= 56 || batchBytes >= 16 * 1024 * 1024) {
          await flushBatch(false);
        }
      } catch {
        if (signal.aborted) return;
      }
      if (oi > 0 && oi % 16 === 0) {
        await sleepWithAbort(0, signal).catch(() => {});
      }
    }
  }

  if (!signal.aborted) {
    await flushBatch(true).catch(() => {});
    if (!signal.aborted) {
      readyItems = Math.max(readyItems, totalItems);
      emit('Pre-rendered & ready');
    }
  }
}
