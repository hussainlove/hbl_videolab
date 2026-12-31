import {
  AspectRatio,
  ExportResult,
  ExportSettings,
  getTrackLayerRank,
  isAudioTrack,
  isVisualPayloadClip,
  MediaAsset,
  RenderProgress,
  TimelineClip,
  TrackId,
} from '../types/editor';
import {
  LoadedMediaMap,
  renderFrameToContext,
} from './compositor';
import { expandCompoundClips } from './compoundClips';
import { prepareCutoutMatteForExport } from './aiCutoutEngine';
import {
  collectOptimizedOverlayIntervals,
  computeBakedImagePrerenderKey,
  computeDirectOverlayDimensions,
  computeMediaPrerenderKey,
  computeOverlayFramePrerenderKey,
  doesImageClipNeedPrebake,
  getFastOverlayEncodeFormat,
  guessDirectAssetExt,
  uploadOverlayPackToEndpoint,
} from './directPrerender';
import {
  computeExportDimensions,
  getDefaultBitrateMbps,
  loadExportImage,
  renderProjectVideo,
} from './exporter';
import { ensureScriptFontLoaded } from './languageSupport';
import { recoverAssetBlobFromStorage } from './projectStorage';
import { safeParseJsonText, safeReadResponseJson } from './safeJson';
import { clamp } from './time';

const ANIMATED_VIDEO_SHADER_FX = new Set([
  'chromatic-shake',
  'vhs-glitch',
  'tv-static',
  'flash-strobe',
  'cinema-grain',
  'retro-scan',
  'lens-flare',
  'light-leak',
  'aurora-prism',
  'bokeh-blur',
  'neon-bloom',
  'golden-aura',
  'black-noise',
  'white-noise',
  'bw-dust-noise',
  'black-noise-dust',
  'frame-electro',
  'mosaic',
  'mosaic-glass',
  'crystal-facets',
  'pixel-8bit',
  'led-matrix',
  'radial-blur',
  'spin-blur',
  'edge-blur',
  'tilt-shift',
  'mirror-kaleido',
  'kaleidoscope',
  'quad-split',
]);

function generateJobId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const p = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  return `${p()}-${p().slice(0, 4)}-4${p().slice(0, 3)}-a${p().slice(0, 3)}-${p()}${p().slice(0, 4)}`;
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

function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

const RATE_LIMIT_BACKOFF_MS = [6000, 12000, 20000, 30000, 45000, 60000];

function getRateLimitBackoffMs(res: Response | null, hitIndex: number): number {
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
  const base = RATE_LIMIT_BACKOFF_MS[Math.min(Math.max(0, hitIndex), RATE_LIMIT_BACKOFF_MS.length - 1)];
  return base + Math.round(Math.random() * 1200);
}

function isHtmlResponseHeader(res: Response): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return ct.includes('text/html') || ct.includes('application/xhtml+xml');
}

async function isHtmlBlobSnippet(blob: Blob): Promise<boolean> {
  if (blob.size === 0 || blob.size > 128 * 1024) return false;
  try {
    const snippet = (await blob.slice(0, 64).text()).trimStart().toLowerCase();
    return (
      snippet.startsWith('<!doctype') ||
      snippet.startsWith('<html') ||
      snippet.startsWith('<head') ||
      snippet.startsWith('<body')
    );
  } catch {
    return false;
  }
}

async function fetchWithSignalTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  signal: AbortSignal,
  timeoutMs: number,
  label: string
): Promise<Response> {
  const localAc = new AbortController();
  const onOuterAbort = () => localAc.abort();
  signal.addEventListener('abort', onOuterAbort, { once: true });
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    localAc.abort();
  }, timeoutMs);

  try {
    return await fetch(input, { ...(init ?? {}), signal: localAc.signal });
  } catch (err) {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (timedOut) {
      throw new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', onOuterAbort);
  }
}

async function fetchBlobWithTimeout(
  url: string,
  signal: AbortSignal,
  timeoutMs: number,
  label: string
): Promise<Blob> {
  const localAc = new AbortController();
  const onOuterAbort = () => localAc.abort();
  signal.addEventListener('abort', onOuterAbort, { once: true });
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    localAc.abort();
  }, timeoutMs);

  try {
    const resp = await fetch(url, { cache: 'no-store', signal: localAc.signal });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} while ${label.toLowerCase()}`);
    }
    return await resp.blob();
  } catch (err) {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (timedOut) {
      throw new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', onOuterAbort);
  }
}

async function tryAttachServerAsset(
  jobId: string,
  assetKey: string,
  asset: MediaAsset,
  kind: 'image' | 'video' | 'audio',
  signal: AbortSignal
): Promise<boolean> {
  if (!asset.id && !asset.url) return false;
  if (asset.url?.startsWith('data:')) return false;
  try {
    const res = await fetchWithSignalTimeout(
      '/api/export/attach-server-asset',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId,
          assetKey,
          assetId: asset.id,
          sourceUrl: asset.url,
          kind,
        }),
      },
      signal,
      90000,
      `Attaching ${asset.name || kind}`
    );
    if (!res.ok || isHtmlResponseHeader(res)) return false;
    const parsed = await safeReadResponseJson<{ attached?: boolean }>(
      res,
      `Attaching ${asset.name || kind}`
    );
    return Boolean(parsed.ok && parsed.data?.attached);
  } catch (err) {
    if (signal.aborted || (err as { name?: string })?.name === 'AbortError') {
      throw err;
    }
    return false;
  }
}

async function acquireAssetBlobForExport(
  asset: MediaAsset,
  kind: 'image' | 'video' | 'audio',
  signal: AbortSignal
): Promise<Blob> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  const label = `Reading ${asset.name || kind}`;

  if (asset.url && asset.url.startsWith('data:')) {
    const r = await fetch(asset.url);
    return await r.blob();
  }

  if (asset.url && !asset.url.startsWith('blob:stored-')) {
    const isBlobUrl = asset.url.startsWith('blob:');
    const timeoutMs = isBlobUrl ? 60000 : 120000;
    try {
      const blob = await fetchBlobWithTimeout(asset.url, signal, timeoutMs, label);
      if (blob.size > 0) return blob;
    } catch (err) {
      if (signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const recovered = await recoverAssetBlobFromStorage(asset.id);
      if (recovered && recovered.size > 0) {
        return recovered;
      }
      throw err;
    }
  }

  const stored = await recoverAssetBlobFromStorage(asset.id);
  if (stored && stored.size > 0) {
    return stored;
  }
  throw new Error(`Could not load media asset: ${asset.name || asset.id}`);
}

const DIRECT_EXPORT_CHUNK_BYTES = 4 * 1024 * 1024;
const DIRECT_EXPORT_DOWNLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const UPLOAD_BACKOFF_MS = [500, 1200, 2500, 4500, 7500];

async function uploadBlobToExportJob(
  jobId: string,
  assetKey: string,
  blob: Blob,
  signal: AbortSignal,
  onFraction?: (fraction: number) => void,
  cacheMeta?: { key: string; kind: 'media' | 'overlay' }
): Promise<void> {
  if (blob.size <= DIRECT_EXPORT_CHUNK_BYTES) {
    let lastErr: unknown;
    let nextDelayMs = 0;
    let rateLimitHits = 0;
    for (let attempt = 0; attempt < 7; attempt++) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (attempt > 0) {
        const waitMs =
          nextDelayMs > 0
            ? nextDelayMs
            : UPLOAD_BACKOFF_MS[Math.min(attempt - 1, UPLOAD_BACKOFF_MS.length - 1)];
        nextDelayMs = 0;
        await sleepWithAbort(waitMs, signal);
      }
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/octet-stream',
          'x-export-job-id': jobId,
          'x-export-asset-key': assetKey,
        };
        if (cacheMeta?.key) {
          headers['x-prerender-key'] = cacheMeta.key;
          headers['x-prerender-kind'] = cacheMeta.kind;
        }
        const res = await fetchWithSignalTimeout(
          '/api/export/asset',
          {
            method: 'POST',
            headers,
            body: blob,
          },
          signal,
          120000,
          `Uploading ${assetKey}`
        );
        if (!res.ok || isHtmlResponseHeader(res)) {
          const txt = await res.text().catch(() => '');
          const parsedErr = safeParseJsonText<{ error?: string }>(txt, {
            status: res.status,
            fallbackMessage:
              res.status === 429
                ? `Rate limit reached uploading ${assetKey} (HTTP 429)`
                : `Upload failed (${res.status}) for ${assetKey}`,
          });
          const errMsg =
            (parsedErr.ok ? parsedErr.data?.error : parsedErr.error) ||
            `Upload failed (${res.status}) for ${assetKey}`;
          const err = new Error(errMsg);
          const retryable =
            isRetryableHttpStatus(res.status) ||
            (parsedErr.ok === false && parsedErr.isHtml && res.status !== 413) ||
            isHtmlResponseHeader(res);
          if (!retryable) throw err;
          if (res.status === 429) {
            nextDelayMs = getRateLimitBackoffMs(res, rateLimitHits);
            rateLimitHits++;
          }
          lastErr = err;
          continue;
        }
        onFraction?.(1);
        return;
      } catch (err) {
        if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
        lastErr = err;
      }
    }
    throw lastErr;
  }

  const totalChunks = Math.ceil(blob.size / DIRECT_EXPORT_CHUNK_BYTES);
  let completedChunks = 0;

  const uploadSingleChunk = async (i: number) => {
    const start = i * DIRECT_EXPORT_CHUNK_BYTES;
    const end = Math.min(blob.size, start + DIRECT_EXPORT_CHUNK_BYTES);
    const slice = blob.slice(start, end);
    let lastErr: unknown;
    let nextDelayMs = 0;
    let rateLimitHits = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (attempt > 0) {
        const waitMs =
          nextDelayMs > 0
            ? nextDelayMs
            : UPLOAD_BACKOFF_MS[Math.min(attempt - 1, UPLOAD_BACKOFF_MS.length - 1)];
        nextDelayMs = 0;
        await sleepWithAbort(waitMs, signal);
      }
      try {
        const res = await fetchWithSignalTimeout(
          '/api/export/asset/chunk',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'x-export-job-id': jobId,
              'x-export-asset-key': assetKey,
              'x-chunk-index': String(i),
              'x-chunk-offset': String(start),
            },
            body: slice,
          },
          signal,
          120000,
          `Uploading ${assetKey} part ${i + 1}/${totalChunks}`
        );
        if (!res.ok || isHtmlResponseHeader(res)) {
          const txt = await res.text().catch(() => '');
          const parsedErr = safeParseJsonText<{ error?: string }>(txt, {
            status: res.status,
            fallbackMessage:
              res.status === 429
                ? `Rate limit reached uploading ${assetKey} (HTTP 429)`
                : `Chunk upload failed (${res.status}) for ${assetKey}`,
          });
          const errMsg =
            (parsedErr.ok ? parsedErr.data?.error : parsedErr.error) ||
            `Chunk upload failed (${res.status}) for ${assetKey}`;
          const err = new Error(errMsg);
          const retryable =
            isRetryableHttpStatus(res.status) ||
            (parsedErr.ok === false && parsedErr.isHtml && res.status !== 413) ||
            isHtmlResponseHeader(res);
          if (!retryable) throw err;
          if (res.status === 429) {
            nextDelayMs = getRateLimitBackoffMs(res, rateLimitHits);
            rateLimitHits++;
          }
          lastErr = err;
          continue;
        }
        completedChunks++;
        onFraction?.(completedChunks / totalChunks);
        return;
      } catch (err) {
        if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
        lastErr = err;
      }
    }
    throw lastErr;
  };

  // Initialize target file cleanly with chunk 0, then upload remaining chunks with bounded concurrency
  await uploadSingleChunk(0);
  if (totalChunks > 1) {
    const remaining = Array.from({ length: totalChunks - 1 }, (_, k) => k + 1);
    await runPool(remaining, 2, async (chunkIdx) => {
      await uploadSingleChunk(chunkIdx);
    });
  }

  if (cacheMeta?.key) {
    await fetchWithSignalTimeout(
      '/api/export/asset/finalize',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId,
          assetKey,
          expectedSize: blob.size,
          cacheKey: cacheMeta.key,
          cacheKind: cacheMeta.kind,
        }),
      },
      signal,
      45000,
      `Caching ${assetKey}`
    ).catch(() => {});
  }
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const current = nextIdx++;
      await worker(items[current], current);
    }
  });
  await Promise.all(workers);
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

async function canvasToOverlayBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const fmt = getFastOverlayEncodeFormat();
  const blob = await canvasToBlob(canvas, fmt.mime, fmt.quality);
  return new Uint8Array(await blob.arrayBuffer());
}

const OVERLAY_PACK_MAX_ITEMS = 28;
const OVERLAY_PACK_MAX_BYTES = 10 * 1024 * 1024;

async function uploadOverlayPack(
  jobId: string,
  entries: Array<{ key: string; bytes: Uint8Array }>,
  signal: AbortSignal,
  cacheKeysByAssetKey?: Record<string, string>
): Promise<void> {
  const extraHeaders: Record<string, string> = { 'x-export-job-id': jobId };
  if (cacheKeysByAssetKey && Object.keys(cacheKeysByAssetKey).length > 0) {
    const serialized = JSON.stringify(cacheKeysByAssetKey);
    if (serialized.length <= 16000) {
      extraHeaders['x-prerender-cache-keys'] = serialized;
    }
  }
  await uploadOverlayPackToEndpoint('/api/export/overlay-pack', extraHeaders, entries, signal);
}

function hasUnsupportedVideoShader(
  clips: TimelineClip[],
  assetById: Map<string, MediaAsset>,
  hiddenTracks?: Record<string, boolean>
): boolean {
  for (const c of clips) {
    if (isAudioTrack(c.track) || hiddenTracks?.[c.track]) continue;
    const asset = assetById.get(c.assetId);
    if (asset?.type === 'motion') return true;
    if (isVisualPayloadClip(c) && asset?.type === 'video') {
      if (c.bgRemovalCutout) return true;
      if (c.maskShape && c.maskShape !== 'none') return true;
      if (c.keyframes && c.keyframes.length >= 2) return true;
      if (c.animationCombo && c.animationCombo !== 'none') return true;
      if (c.fxPreset && ANIMATED_VIDEO_SHADER_FX.has(c.fxPreset) && (c.fxIntensity ?? 0) > 0) {
        return true;
      }
      if (c.framePreset && c.framePreset !== 'none') return true;
    }
  }
  return false;
}

async function checkServerFfmpegReady(signal: AbortSignal): Promise<boolean> {
  const retryDelays = [0, 500, 1100, 1800, 2500, 3500];
  for (let attempt = 0; attempt < retryDelays.length; attempt++) {
    if (signal.aborted) return false;
    if (attempt > 0) {
      await sleepWithAbort(retryDelays[attempt], signal).catch(() => {});
    }
    try {
      const res = await fetchWithSignalTimeout('/api/health', undefined, signal, 20000, 'Server check');
      const parsed = await safeReadResponseJson<{ ok?: boolean; ffmpegReady?: boolean }>(
        res,
        'Server check'
      );
      if (parsed.ok && parsed.data?.ok && parsed.data.ffmpegReady) return true;
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw err;
      }
    }
  }
  return false;
}

async function attachPrerenderedAssetsToJob(
  jobId: string,
  mappings: Array<{ cacheKind: 'media' | 'overlay'; cacheKey: string; assetKey: string }>,
  signal: AbortSignal
): Promise<Set<string>> {
  const attached = new Set<string>();
  if (mappings.length === 0) return attached;
  try {
    const CHUNK = 2000;
    for (let i = 0; i < mappings.length; i += CHUNK) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const slice = mappings.slice(i, i + CHUNK);
      const res = await fetchWithSignalTimeout(
        '/api/prerender/attach-to-job',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobId, mappings: slice }),
        },
        signal,
        90000,
        'Attaching pre-rendered timeline cache'
      );
      const parsed = await safeReadResponseJson<{ attachedAssetKeys?: string[] }>(
        res,
        'Attaching pre-rendered timeline cache'
      );
      if (parsed.ok && Array.isArray(parsed.data?.attachedAssetKeys)) {
        parsed.data.attachedAssetKeys.forEach((k) => attached.add(k));
      }
    }
  } catch (err) {
    if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
  }
  return attached;
}

export class ExportJobNotFoundError extends Error {
  readonly code = 'EXPORT_JOB_NOT_FOUND';
  constructor(message = 'Export session was not found on server.') {
    super(message);
    this.name = 'ExportJobNotFoundError';
  }
}

export async function cancelServerDirectExport(
  jobId: string,
  options?: { discard?: boolean }
): Promise<void> {
  if (!jobId) return;
  try {
    const suffix = options?.discard ? '?discard=1' : '';
    await fetch(`/api/export/cancel/${encodeURIComponent(jobId)}${suffix}`, {
      method: 'POST',
      keepalive: true,
    });
  } catch {
    // ignore cancel transport errors
  }
}

export async function exportProjectDirect(params: {
  projectName: string;
  aspectRatio: AspectRatio;
  clips: TimelineClip[];
  assets: MediaAsset[];
  settings: ExportSettings;
  hiddenTracks?: Record<string, boolean>;
  mutedTracks?: Record<string, boolean>;
  trackOrder?: TrackId[];
  signal: AbortSignal;
  onJobCreated?: (jobId: string) => void;
  onServerStarted?: (jobId: string) => void;
  onProgress: (progress: RenderProgress) => void;
}): Promise<ExportResult> {
  const {
    projectName,
    aspectRatio,
    clips: rawClips,
    assets,
    settings,
    hiddenTracks,
    mutedTracks,
    trackOrder,
    signal,
    onJobCreated,
    onServerStarted,
    onProgress,
  } = params;

  const totalDuration = rawClips.reduce((max, c) => Math.max(max, c.startTime + c.duration), 0);
  if (totalDuration <= 0) {
    throw new Error('Timeline is empty. Add at least one clip before exporting.');
  }
  const clips = expandCompoundClips(rawClips, { hiddenTracks, mutedTracks });

  const { width, height } = computeExportDimensions(aspectRatio, settings.resolution);
  const fps = settings.fps;
  const bitrateMbps = clamp(
    settings.bitrateMbps && settings.bitrateMbps > 0
      ? settings.bitrateMbps
      : getDefaultBitrateMbps(settings.resolution),
    1,
    100
  );
  const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));
  const startTimeMs = performance.now();

  const emitProgress = (
    phase: RenderProgress['phase'],
    percent: number,
    extra?: Partial<RenderProgress>
  ) => {
    onProgress({
      phase,
      currentFrame: extra?.currentFrame ?? 0,
      totalFrames,
      percent: clamp(Math.round(percent), 1, 100),
      elapsedMs: extra?.elapsedMs ?? performance.now() - startTimeMs,
      fpsSpeed: extra?.fpsSpeed ?? 0,
      realtimeFactor: extra?.realtimeFactor ?? 0,
      stageLabel: extra?.stageLabel,
      outputBytes: extra?.outputBytes,
      bitrateKbps: extra?.bitrateKbps,
      etaSeconds: extra?.etaSeconds,
      uploadMbps: extra?.uploadMbps,
    });
  };

  emitProgress('preparing', 2, { stageLabel: 'Connecting to export engine...' });

  const assetById = new Map(assets.map((a) => [a.id, a]));
  const serverReady = await checkServerFfmpegReady(signal);

  const canUseDirectFfmpeg =
    serverReady && !hasUnsupportedVideoShader(clips, assetById, hiddenTracks);

  if (!canUseDirectFfmpeg) {
    return renderProjectVideo({
      ...params,
      settings: {
        ...settings,
        format: 'mp4',
        quality: 'fast',
        bitrateMbps,
        encoderModel: 'auto',
      },
    });
  }

  const jobId = generateJobId();
  onJobCreated?.(jobId);

  {
    // 1. Collect all visible visual clips & audible clips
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

    // 2. Determine unique raw media assets to upload once (audio + video + unbaked images)
    const rawUploadAssets = new Map<string, { asset: MediaAsset; kind: 'image' | 'video' | 'audio' }>();
    const bakeRequiredClipIndices = new Set<number>();

    visualClips.forEach((clip, idx) => {
      const asset = assetById.get(clip.assetId);
      if (!asset) return;
      if (asset.type === 'image') {
        if (doesImageClipNeedPrebake(clip)) {
          bakeRequiredClipIndices.add(idx);
        } else if (!rawUploadAssets.has(asset.id)) {
          rawUploadAssets.set(asset.id, { asset, kind: 'image' });
        }
      } else if (asset.type === 'video') {
        if (!rawUploadAssets.has(asset.id)) {
          rawUploadAssets.set(asset.id, { asset, kind: 'video' });
        }
      }
    });

    for (const ac of audibleClips) {
      const asset = assetById.get(ac.assetId);
      if (!asset || rawUploadAssets.has(asset.id)) continue;
      if (asset.type === 'audio' || asset.type === 'video') {
        rawUploadAssets.set(asset.id, { asset, kind: asset.type });
      }
    }

    const overlayClips = clips.filter(
      (c) => (Boolean(c.textConfig) || Boolean(c.stickerConfig)) && !hiddenTracks?.[c.track]
    );
    const longLoopingWaveClips = overlayClips.filter(
      (c) =>
        c.stickerConfig?.kind === 'audio-wave' &&
        c.duration > 3.5 &&
        (!c.keyframes || c.keyframes.length < 2)
    );
    const longWaveSet = new Set(longLoopingWaveClips);
    const sparseOverlayClips = overlayClips.filter((c) => !longWaveSet.has(c));
    const intervals = collectOptimizedOverlayIntervals(sparseOverlayClips, totalDuration);
    const { ovWidth, ovHeight } = computeDirectOverlayDimensions(
      width,
      height,
      totalDuration,
      intervals.length
    );

    // Pre-build deterministic attach mappings for any assets/bakes/overlays already pre-rendered on server
    const uploadEntries = Array.from(rawUploadAssets.values());
    const prerenderAttachMappings: Array<{
      cacheKind: 'media' | 'overlay';
      cacheKey: string;
      assetKey: string;
    }> = [];

    uploadEntries.forEach(({ asset, kind }, idx) => {
      const prefix = kind === 'video' ? 'vid' : kind === 'audio' ? 'aud' : 'img';
      const initialExt = guessDirectAssetExt(asset.type, kind, asset.name);
      const initialKey = `${prefix}_${idx}.${initialExt}`;
      prerenderAttachMappings.push({
        cacheKind: 'media',
        cacheKey: computeMediaPrerenderKey(asset, kind, initialExt),
        assetKey: initialKey,
      });
    });

    const fastOverlayFmt = getFastOverlayEncodeFormat();
    const bakeKeyByClipIdx = new Map<number, { bakeKey: string; cacheKey: string; hasAlphaBaked: boolean }>();
    visualClips.forEach((clip, i) => {
      if (!bakeRequiredClipIndices.has(i)) return;
      const asset = assetById.get(clip.assetId);
      if (!asset) return;
      const hasAlphaBaked =
        Boolean(clip.chromaKeyEnabled || clip.bgRemovalCutout) ||
        Boolean(clip.maskShape && clip.maskShape !== 'none') ||
        Math.abs(clip.rotation ?? 0) > 0.05 ||
        (clip.scale ?? 100) < 99.9 ||
        Math.abs(clip.x ?? 0) > 0.1 ||
        Math.abs(clip.y ?? 0) > 0.1;
      const ext = hasAlphaBaked ? 'png' : 'jpg';
      const bakeKey = `bake_${i}.${ext}`;
      const cacheKey = computeBakedImagePrerenderKey(clip, asset, width, height, ext);
      bakeKeyByClipIdx.set(i, { bakeKey, cacheKey, hasAlphaBaked });
      prerenderAttachMappings.push({
        cacheKind: 'overlay',
        cacheKey,
        assetKey: bakeKey,
      });
    });

    interface ResolvedIntervalPlan {
      startTime: number;
      duration: number;
      midTime: number;
      activeClips: TimelineClip[];
      assetKey: string;
      cacheKey: string;
      isPrimaryUnique: boolean;
    }

    const overlayPlan: ResolvedIntervalPlan[] = [];
    const assetKeyByOverlayHash = new Map<string, string>();
    for (let oi = 0; oi < intervals.length; oi++) {
      const iv = intervals[oi];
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
      const existingAssetKey = assetKeyByOverlayHash.get(cacheKey);
      const isPrimaryUnique = !existingAssetKey;
      const assetKey = existingAssetKey ?? `ov_${oi}.${fastOverlayFmt.ext}`;
      if (isPrimaryUnique) {
        assetKeyByOverlayHash.set(cacheKey, assetKey);
        prerenderAttachMappings.push({
          cacheKind: 'overlay',
          cacheKey,
          assetKey,
        });
      }
      overlayPlan.push({
        startTime: iv.startTime,
        duration: Math.max(0.03, iv.endTime - iv.startTime),
        midTime,
        activeClips,
        assetKey,
        cacheKey,
        isPrimaryUnique,
      });
    }

    emitProgress('preparing', 4, {
      stageLabel: 'Attaching pre-rendered timeline cache...',
    });

    const preAttachedSet = await attachPrerenderedAssetsToJob(
      jobId,
      prerenderAttachMappings,
      signal
    );

    const uploadedAssetKeys = new Map<string, string>();
    const uploadFracs = new Array<number>(uploadEntries.length).fill(0);
    const uploadBytesByIdx = new Array<number>(uploadEntries.length).fill(0);
    const uploadStartedAt = performance.now();
    let lastEmitPct = 4;

    const syncUploadPercent = () => {
      if (uploadEntries.length === 0) return;
      const sum = uploadFracs.reduce((a, b) => a + b, 0);
      const avgFrac = sum / uploadEntries.length;
      const pct = Math.min(24, Math.max(5, Math.round(5 + avgFrac * 19)));
      const totalUploadedBytes = uploadBytesByIdx.reduce((a, b) => a + b, 0);
      const uploadSec = Math.max(0.25, (performance.now() - uploadStartedAt) / 1000);
      const uploadMbps = totalUploadedBytes > 0 ? totalUploadedBytes / (1024 * 1024) / uploadSec : undefined;
      if (pct !== lastEmitPct) {
        lastEmitPct = pct;
        emitProgress('preparing', pct, {
          stageLabel: `Uploading media (${Math.round(avgFrac * 100)}%)...`,
          outputBytes: totalUploadedBytes > 0 ? totalUploadedBytes : undefined,
          uploadMbps,
        });
      }
    };

    emitProgress('preparing', 5, {
      stageLabel: uploadEntries.length > 0 ? 'Preparing media files...' : 'Preparing timeline...',
    });

    await runPool(uploadEntries, 2, async ({ asset, kind }, idx) => {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const prefix = kind === 'video' ? 'vid' : kind === 'audio' ? 'aud' : 'img';
      const initialExt = guessDirectAssetExt(asset.type, kind, asset.name);
      const initialKey = `${prefix}_${idx}.${initialExt}`;

      if (preAttachedSet.has(initialKey)) {
        uploadFracs[idx] = 1;
        syncUploadPercent();
        uploadedAssetKeys.set(asset.id, initialKey);
        return;
      }

      const attachedOnServer = await tryAttachServerAsset(jobId, initialKey, asset, kind, signal);
      if (attachedOnServer) {
        uploadFracs[idx] = 1;
        syncUploadPercent();
        uploadedAssetKeys.set(asset.id, initialKey);
        return;
      }

      let blob = await acquireAssetBlobForExport(asset, kind, signal);
      let ext = guessDirectAssetExt(blob.type || asset.type, kind, asset.name);

      if (kind === 'image' && blob.type !== 'image/jpeg' && blob.type !== 'image/jpg' && blob.type !== 'image/png') {
        const tempObjUrl = URL.createObjectURL(blob);
        try {
          const img = await loadExportImage(tempObjUrl);
          const tmp = document.createElement('canvas');
          tmp.width = img.naturalWidth || width;
          tmp.height = img.naturalHeight || height;
          const tCtx = tmp.getContext('2d');
          if (tCtx) {
            tCtx.drawImage(img, 0, 0, tmp.width, tmp.height);
            blob = await canvasToBlob(tmp, 'image/jpeg', 0.94);
            ext = 'jpg';
          }
        } finally {
          URL.revokeObjectURL(tempObjUrl);
        }
      }

      const assetKey = `${prefix}_${idx}.${ext}`;
      const mediaCacheKey = computeMediaPrerenderKey(asset, kind, ext);
      await uploadBlobToExportJob(
        jobId,
        assetKey,
        blob,
        signal,
        (f) => {
          uploadFracs[idx] = f;
          uploadBytesByIdx[idx] = Math.round(blob.size * f);
          syncUploadPercent();
        },
        { key: mediaCacheKey, kind: 'media' }
      );
      uploadedAssetKeys.set(asset.id, assetKey);
    });

    // 3. Build visual clip payloads & pre-bake styled images where needed (24% -> 32%)
    const visualPayloads: Array<Record<string, unknown>> = [];
    const bakeCanvas = document.createElement('canvas');
    bakeCanvas.width = width;
    bakeCanvas.height = height;
    const bakeCtx = bakeCanvas.getContext('2d', { alpha: true });

    let bakedDone = 0;
    const totalBakeCount = bakeRequiredClipIndices.size;

    for (let i = 0; i < visualClips.length; i++) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const clip = visualClips[i];
      const asset = assetById.get(clip.assetId);
      if (!asset) continue;

      const effectiveFadeIn = Math.max(
        clip.fadeIn ?? 0,
        clip.transitionIn === 'dissolve' || clip.transitionIn === 'blur-dissolve'
          ? clip.transitionInDuration ?? 0.5
          : 0
      );
      const effectiveFadeOut = Math.max(
        clip.fadeOut ?? 0,
        clip.transitionOut === 'dissolve' || clip.transitionOut === 'blur-dissolve'
          ? clip.transitionOutDuration ?? 0.5
          : 0
      );

      if (asset.type === 'image' && bakeRequiredClipIndices.has(i) && bakeCtx) {
        const bakeMeta = bakeKeyByClipIdx.get(i)!;
        const bakeKey = bakeMeta.bakeKey;
        const hasAlphaBaked = bakeMeta.hasAlphaBaked;

        if (!preAttachedSet.has(bakeKey)) {
          let img: HTMLImageElement;
          try {
            img = await loadExportImage(asset.url);
          } catch {
            const recovered = await recoverAssetBlobFromStorage(asset.id);
            if (!recovered) throw new Error(`Could not load image asset: ${asset.name || asset.id}`);
            const tempUrl = URL.createObjectURL(recovered);
            try {
              img = await loadExportImage(tempUrl);
            } finally {
              URL.revokeObjectURL(tempUrl);
            }
          }
          const tempMap: LoadedMediaMap = new Map([[asset.id, img]]);
          if (clip.maskShape === 'custom' && clip.customMaskId && clip.customMaskDataUrl) {
            try {
              const maskImg = await loadExportImage(clip.customMaskDataUrl);
              tempMap.set(`mask:${clip.customMaskId}`, maskImg);
            } catch {
              // ignore missing custom mask
            }
          }
          const neutralClip: TimelineClip = {
            ...clip,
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

          if (clip.bgRemovalCutout && img.naturalWidth > 0 && img.naturalHeight > 0) {
            await prepareCutoutMatteForExport({
              clipKey: `${clip.id}:${asset.id}`,
              assetId: asset.id,
              assetType: 'image',
              source: img,
              srcW: img.naturalWidth,
              srcH: img.naturalHeight,
              mediaTime: 0.5,
              cutoutModel: clip.cutoutModel ?? 'auto',
            });
          }

          bakeCtx.clearRect(0, 0, width, height);
          renderFrameToContext(bakeCtx, width, height, 0.5, [neutralClip], [asset], tempMap, {
            hideSelectionOutline: true,
            fastExport: true,
            transparentOverlaysOnly: false,
            skipBackgroundFill: hasAlphaBaked,
          });

          const bakeMime = hasAlphaBaked ? 'image/png' : 'image/jpeg';
          const bakeBlob = await canvasToBlob(
            bakeCanvas,
            bakeMime,
            hasAlphaBaked ? 1 : 0.92
          );
          await uploadBlobToExportJob(jobId, bakeKey, bakeBlob, signal, undefined, {
            key: bakeMeta.cacheKey,
            kind: 'overlay',
          });
        }

        visualPayloads.push({
          assetKey: bakeKey,
          assetType: 'image',
          startTime: clip.startTime,
          duration: clip.duration,
          kenBurns: clip.kenBurns ?? 'none',
          ...(clip.kenBurns === 'pan-zoom'
            ? {
                panZoomStartScale: clip.panZoomStartScale,
                panZoomEndScale: clip.panZoomEndScale,
                panZoomStartX: clip.panZoomStartX,
                panZoomStartY: clip.panZoomStartY,
                panZoomEndX: clip.panZoomEndX,
                panZoomEndY: clip.panZoomEndY,
              }
            : {}),
          fadeIn: effectiveFadeIn,
          fadeOut: effectiveFadeOut,
          opacity: clip.opacity ?? 100,
          scale: 100,
          x: 0,
          y: 0,
          rotation: 0,
          flipH: false,
          flipV: false,
          brightness: 100,
          contrast: 100,
          saturation: 100,
          vignette: 0,
          prebakedImage: true,
        });

        bakedDone++;
        emitProgress('preparing', 24 + (bakedDone / Math.max(1, totalBakeCount)) * 8);
      } else if (asset.type === 'image') {
        const assetKey = uploadedAssetKeys.get(asset.id);
        if (!assetKey) continue;
        visualPayloads.push({
          assetKey,
          assetType: 'image',
          startTime: clip.startTime,
          duration: clip.duration,
          kenBurns: clip.kenBurns ?? 'none',
          ...(clip.kenBurns === 'pan-zoom'
            ? {
                panZoomStartScale: clip.panZoomStartScale,
                panZoomEndScale: clip.panZoomEndScale,
                panZoomStartX: clip.panZoomStartX,
                panZoomStartY: clip.panZoomStartY,
                panZoomEndX: clip.panZoomEndX,
                panZoomEndY: clip.panZoomEndY,
              }
            : {}),
          fadeIn: effectiveFadeIn,
          fadeOut: effectiveFadeOut,
          opacity: clip.opacity ?? 100,
          scale: clip.scale ?? 100,
          x: clip.x ?? 0,
          y: clip.y ?? 0,
          rotation: clip.rotation ?? 0,
          flipH: Boolean(clip.flipH),
          flipV: Boolean(clip.flipV),
          brightness: clip.brightness ?? 100,
          contrast: clip.contrast ?? 100,
          saturation: clip.saturation ?? 100,
          vignette: clip.vignette ?? 0,
        });
      } else if (asset.type === 'video') {
        const assetKey = uploadedAssetKeys.get(asset.id);
        if (!assetKey) continue;
        visualPayloads.push({
          assetKey,
          assetType: 'video',
          startTime: clip.startTime,
          duration: clip.duration,
          sourceOffset: clip.sourceOffset ?? 0,
          speed: clip.speed ?? 1,
          kenBurns: 'none',
          fadeIn: effectiveFadeIn,
          fadeOut: effectiveFadeOut,
          opacity: clip.opacity ?? 100,
          scale: clip.scale ?? 100,
          x: clip.x ?? 0,
          y: clip.y ?? 0,
          rotation: clip.rotation ?? 0,
          flipH: Boolean(clip.flipH),
          flipV: Boolean(clip.flipV),
          brightness: clip.brightness ?? 100,
          contrast: clip.contrast ?? 100,
          saturation: clip.saturation ?? 100,
          vignette: clip.vignette ?? 0,
          chromaKeyEnabled: Boolean(clip.chromaKeyEnabled),
          chromaKeyColor: clip.chromaKeyColor,
          chromaKeyTolerance: clip.chromaKeyTolerance,
        });
      }
    }

    emitProgress('preparing', 32);

    // 4. Generate compact looping wave sprites + streaming batched sparse PNG overlays (32% -> 42%)
    const overlayPayloads: Array<{ assetKey: string; startTime: number; duration: number }> = [];
    const loopingOverlayPayloads: Array<{
      frameKeys: string[];
      frameDuration: number;
      startTime: number;
      duration: number;
      x: number;
      y: number;
    }> = [];

    if (overlayClips.length > 0 && bakeCtx) {
      for (const c of overlayClips) {
        if (c.textConfig) {
          ensureScriptFontLoaded(c.textConfig.fontFamily);
          ensureScriptFontLoaded(c.textConfig.text);
        }
      }
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await Promise.race([
          document.fonts.ready.catch(() => {}),
          new Promise<void>((r) => window.setTimeout(r, 1500)),
        ]);
      }

      const emptyMedia: LoadedMediaMap = new Map();

      if (longLoopingWaveClips.length > 0) {
        bakeCanvas.width = width;
        bakeCanvas.height = height;
        const LOOP_FRAME_COUNT = 18;
        const LOOP_SPAN_SEC = 3.0;
        const LOOP_FRAME_DUR = LOOP_SPAN_SEC / LOOP_FRAME_COUNT;

        for (let wi = 0; wi < longLoopingWaveClips.length; wi++) {
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const waveClip = longLoopingWaveClips[wi];
          const neutralWave: TimelineClip = {
            ...waveClip,
            startTime: 0,
            duration: 12,
            fadeIn: 0,
            fadeOut: 0,
            transitionIn: 'none',
            transitionOut: 'none',
            animationIn: 'none',
            animationOut: 'none',
            animationCombo: 'none',
          };

          let minX = width;
          let minY = height;
          let maxX = -1;
          let maxY = -1;
          for (const sampleT of [0.15, 0.9, 1.7, 2.5]) {
            bakeCtx.clearRect(0, 0, width, height);
            renderFrameToContext(bakeCtx, width, height, sampleT, [neutralWave], assets, emptyMedia, {
              hideSelectionOutline: true,
              fastExport: true,
              transparentOverlaysOnly: true,
            });
            const imgData = bakeCtx.getImageData(0, 0, width, height).data;
            for (let py = 0; py < height; py++) {
              const rowOff = py * width * 4;
              for (let px = 0; px < width; px++) {
                if (imgData[rowOff + px * 4 + 3] > 2) {
                  if (px < minX) minX = px;
                  if (px > maxX) maxX = px;
                  if (py < minY) minY = py;
                  if (py > maxY) maxY = py;
                }
              }
            }
          }

          if (maxX >= minX && maxY >= minY) {
            const pad = 10;
            const sx = Math.max(0, minX - pad);
            const sy = Math.max(0, minY - pad);
            const ex = Math.min(width, maxX + pad + 1);
            const ey = Math.min(height, maxY + pad + 1);
            const cropW = Math.max(4, Math.round((ex - sx) / 2) * 2);
            const cropH = Math.max(4, Math.round((ey - sy) / 2) * 2);
            const safeSx = Math.min(sx, Math.max(0, width - cropW));
            const safeSy = Math.min(sy, Math.max(0, height - cropH));

            const cropCanvas = document.createElement('canvas');
            cropCanvas.width = cropW;
            cropCanvas.height = cropH;
            const cropCtx = cropCanvas.getContext('2d', { alpha: true });
            if (cropCtx) {
              const packEntries: Array<{ key: string; bytes: Uint8Array }> = [];
              const frameKeys: string[] = [];
              for (let fi = 0; fi < LOOP_FRAME_COUNT; fi++) {
                if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                const t = fi * LOOP_FRAME_DUR;
                bakeCtx.clearRect(0, 0, width, height);
                renderFrameToContext(bakeCtx, width, height, t, [neutralWave], assets, emptyMedia, {
                  hideSelectionOutline: true,
                  fastExport: true,
                  transparentOverlaysOnly: true,
                });
                cropCtx.clearRect(0, 0, cropW, cropH);
                cropCtx.drawImage(bakeCanvas, safeSx, safeSy, cropW, cropH, 0, 0, cropW, cropH);
                const bytes = await canvasToOverlayBytes(cropCanvas);
                const key = `wave_${wi}_${fi}.${fastOverlayFmt.ext}`;
                packEntries.push({ key, bytes });
                frameKeys.push(key);
              }
              await uploadOverlayPack(jobId, packEntries, signal);
              loopingOverlayPayloads.push({
                frameKeys,
                frameDuration: LOOP_FRAME_DUR,
                startTime: waveClip.startTime,
                duration: waveClip.duration,
                x: safeSx,
                y: safeSy,
              });
            }
          }
        }
      }

      emitProgress('preparing', 33);

      if (overlayPlan.length > 0) {
        bakeCanvas.width = ovWidth;
        bakeCanvas.height = ovHeight;

        const missingUniquePlan = overlayPlan.filter(
          (item) => item.isPrimaryUnique && !preAttachedSet.has(item.assetKey)
        );
        for (const item of overlayPlan) {
          overlayPayloads.push({
            assetKey: item.assetKey,
            startTime: item.startTime,
            duration: item.duration,
          });
        }

        if (missingUniquePlan.length > 0) {
          let batch: Array<{ key: string; bytes: Uint8Array }> = [];
          let batchCacheMap: Record<string, string> = {};
          let batchBytes = 0;
          let pendingUpload: Promise<void> | null = null;
          let pendingUploadError: unknown = null;

          const flushUploadQueue = async () => {
            if (pendingUpload) {
              await pendingUpload;
              pendingUpload = null;
            }
            if (pendingUploadError) {
              const err = pendingUploadError;
              pendingUploadError = null;
              throw err;
            }
          };

          const queueBatchUpload = async (
            entries: Array<{ key: string; bytes: Uint8Array }>,
            cacheMap: Record<string, string>
          ) => {
            if (entries.length === 0) return;
            await flushUploadQueue();
            pendingUpload = uploadOverlayPack(jobId, entries, signal, cacheMap).catch((err) => {
              if (!pendingUploadError) pendingUploadError = err;
            });
          };

          for (let mi = 0; mi < missingUniquePlan.length; mi++) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const item = missingUniquePlan[mi];

            bakeCtx.clearRect(0, 0, ovWidth, ovHeight);
            renderFrameToContext(
              bakeCtx,
              ovWidth,
              ovHeight,
              item.midTime,
              item.activeClips,
              assets,
              emptyMedia,
              {
                hideSelectionOutline: true,
                fastExport: true,
                transparentOverlaysOnly: true,
                hiddenTracks,
                trackOrder,
              }
            );
            const ovBytes = await canvasToOverlayBytes(bakeCanvas);
            batch.push({ key: item.assetKey, bytes: ovBytes });
            batchCacheMap[item.assetKey] = item.cacheKey;
            batchBytes += ovBytes.byteLength;

            if (batch.length >= OVERLAY_PACK_MAX_ITEMS || batchBytes >= OVERLAY_PACK_MAX_BYTES) {
              const sendBatch = batch;
              const sendMap = batchCacheMap;
              batch = [];
              batchCacheMap = {};
              batchBytes = 0;
              await queueBatchUpload(sendBatch, sendMap);
              emitProgress('preparing', 33 + ((mi + 1) / missingUniquePlan.length) * 9, {
                stageLabel: `Baking captions & overlays (${mi + 1}/${missingUniquePlan.length})...`,
              });
            } else if (mi % 8 === 0) {
              emitProgress('preparing', 33 + ((mi + 1) / missingUniquePlan.length) * 9, {
                stageLabel: `Baking captions & overlays (${mi + 1}/${missingUniquePlan.length})...`,
              });
              await sleepWithAbort(2, signal);
            }
          }

          if (batch.length > 0) {
            await queueBatchUpload(batch, batchCacheMap);
            batch = [];
            batchCacheMap = {};
          }
          await flushUploadQueue();
        } else {
          emitProgress('preparing', 42, {
            stageLabel: 'Attached pre-rendered overlays!',
          });
        }

        overlayPayloads.sort((a, b) => a.startTime - b.startTime);
      }
    }

    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

    // 5. Build native FFmpeg audio mix manifest (0s browser blocking!)
    const speechIntervals: Array<{ start: number; end: number }> = [];
    for (const c of clips) {
      if (c.muted || c.volume <= 0 || c.isBgm) continue;
      const isVoice =
        isAudioTrack(c.track) ||
        assetById.get(c.assetId)?.type === 'video' ||
        Boolean(c.textConfig?.isCaption);
      if (isVoice) {
        speechIntervals.push({
          start: Math.max(0, c.startTime),
          end: Math.max(0, c.startTime + c.duration),
        });
      }
    }
    speechIntervals.sort((a, b) => a.start - b.start);
    const duckIntervals: Array<{ start: number; end: number }> = [];
    for (const iv of speechIntervals) {
      const last = duckIntervals[duckIntervals.length - 1];
      if (last && iv.start <= last.end + 0.3) {
        last.end = Math.max(last.end, iv.end);
      } else {
        duckIntervals.push({ start: iv.start, end: iv.end });
      }
    }

    const audioPayloads = audibleClips
      .map((c) => {
        const assetKey = uploadedAssetKeys.get(c.assetId);
        if (!assetKey) return null;
        return {
          assetKey,
          startTime: c.startTime,
          duration: c.duration,
          sourceOffset: c.sourceOffset ?? 0,
          speed: c.speed ?? 1,
          volume: c.volume ?? 100,
          fadeIn: c.fadeIn ?? 0,
          fadeOut: c.fadeOut ?? 0,
          isBgm: Boolean((c.isBgm || c.duckingEnabled) && c.duckingEnabled !== false),
          duckingAmount: c.duckingAmount ?? 75,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    emitProgress('encoding', 42, {
      stageLabel: 'Starting FFmpeg export...',
    });

    // 6. Launch native FFmpeg direct export on server (idempotent retry on transient network glitches)
    const startPayload = JSON.stringify({
      jobId,
      width,
      height,
      overlayWidth: ovWidth,
      overlayHeight: ovHeight,
      overlayScaleTarget: ovWidth !== width || ovHeight !== height,
      fps,
      bitrateMbps,
      totalDuration,
      audioClips: audioPayloads,
      duckIntervals,
      visualClips: visualPayloads,
      overlays: overlayPayloads,
      loopingOverlays: loopingOverlayPayloads,
    });

    let startOk = false;
    let startErr: unknown = null;
    const startRetryDelays = [0, 800, 1800, 3200, 5000, 7500, 10000];
    let nextStartDelayMs = 0;
    let startRateLimitHits = 0;
    for (let attempt = 0; attempt < startRetryDelays.length; attempt++) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (attempt > 0) {
        const waitMs = nextStartDelayMs > 0 ? nextStartDelayMs : startRetryDelays[attempt];
        nextStartDelayMs = 0;
        await sleepWithAbort(waitMs, signal);
      }
      try {
        const startRes = await fetchWithSignalTimeout(
          '/api/export/start',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: startPayload,
          },
          signal,
          120000,
          'Starting FFmpeg export'
        );
        const parsedStart = await safeReadResponseJson<{
          ok?: boolean;
          jobId?: string;
          totalFrames?: number;
          error?: string;
        }>(startRes, 'Starting FFmpeg export');

        if (!startRes.ok || !parsedStart.ok) {
          const msg =
            parsedStart.error || `Direct export start failed (HTTP ${startRes.status})`;
          const retryable =
            isRetryableHttpStatus(startRes.status) ||
            parsedStart.isHtml ||
            isHtmlResponseHeader(startRes);
          if (!retryable) {
            throw new Error(msg);
          }
          if (startRes.status === 429) {
            nextStartDelayMs = getRateLimitBackoffMs(startRes, startRateLimitHits);
            startRateLimitHits++;
          }
          startErr = new Error(msg);
          continue;
        }
        startOk = true;
        break;
      } catch (err) {
        if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
        startErr = err;
      }
    }
    if (!startOk) {
      throw startErr instanceof Error ? startErr : new Error('Direct export start failed.');
    }
    onServerStarted?.(jobId);

    return await pollAndDownloadDirectExport({
      jobId,
      projectName,
      fps,
      bitrateMbps,
      totalFrames,
      startTimeMs,
      signal,
      emitProgress,
    });
  }
}

interface PollAndDownloadParams {
  jobId: string;
  projectName: string;
  fps: number;
  bitrateMbps: number;
  totalFrames: number;
  startTimeMs: number;
  signal: AbortSignal;
  notFoundRetries?: number;
  initialMappedPercent?: number;
  initialFrame?: number;
  emitProgress: (
    phase: RenderProgress['phase'],
    percent: number,
    extra?: Partial<RenderProgress>
  ) => void;
}

function mapServerExportPercent(serverPercent: number): number {
  return clamp(Math.round(42 + (serverPercent / 100) * 56), 42, 98);
}

async function pollAndDownloadDirectExport(params: PollAndDownloadParams): Promise<ExportResult> {
  const {
    jobId,
    projectName,
    fps: initialFps,
    bitrateMbps: initialBitrateMbps,
    totalFrames: initialTotalFrames,
    startTimeMs,
    signal,
    notFoundRetries = 12,
    initialMappedPercent = 42,
    initialFrame = 0,
    emitProgress,
  } = params;

  let fps = initialFps;
  let bitrateMbps = initialBitrateMbps;
  let totalFrames = initialTotalFrames;

  // Poll real FFmpeg encoding progress with resilient transient failure tolerance
  let encodePollStartedAt = performance.now();
  let seenEncodingFrame = initialFrame > 0;
  let lastFpsSpeed = 0;
  let lastRealtimeFactor = 0;
  let lastMappedPercent = clamp(Math.round(initialMappedPercent), 42, 98);
  let lastFrameCount = Math.max(0, Math.round(initialFrame));
  let lastOutputBytes = 0;
  let lastBitrateKbps = 0;
  let lastElapsedMs = 0;
  let consecutivePollFailures = 0;
  let consecutiveRateLimits = 0;
  let consecutiveNotFound = 0;
  let pollCount = 0;
  let lastPhase: RenderProgress['phase'] = 'encoding';

  const getNextPollIntervalMs = (): number => {
    if (pollCount === 0) return 300;
    if (lastPhase === 'muxing') return 1000;
    const elapsedMs = performance.now() - startTimeMs;
    if (pollCount < 6 && elapsedMs < 10000) return 900;
    if (elapsedMs < 120000) return 1800;
    return 3200;
  };

  while (true) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    await sleepWithAbort(getNextPollIntervalMs(), signal);
    pollCount++;
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

    let statusRes: Response;
    try {
      statusRes = await fetchWithSignalTimeout(
        `/api/export/status/${jobId}`,
        undefined,
        signal,
        45000,
        'Checking export progress'
      );
    } catch (pollErr) {
      if (signal.aborted || (pollErr instanceof DOMException && pollErr.name === 'AbortError')) {
        throw pollErr;
      }
      consecutivePollFailures++;
      if (consecutivePollFailures > 180) {
        throw pollErr instanceof Error
          ? pollErr
          : new Error('Lost connection while checking export progress.');
      }
      emitProgress('encoding', lastMappedPercent, {
        currentFrame: lastFrameCount,
        fpsSpeed: lastFpsSpeed,
        realtimeFactor: lastRealtimeFactor,
        outputBytes: lastOutputBytes > 0 ? lastOutputBytes : undefined,
        bitrateKbps: lastBitrateKbps > 0 ? lastBitrateKbps : undefined,
        stageLabel: 'Reconnecting to export progress...',
      });
      await sleepWithAbort(Math.min(10000, 750 * Math.pow(1.35, consecutivePollFailures - 1)), signal);
      continue;
    }

    if (!statusRes.ok) {
      if (statusRes.status === 404) {
        consecutiveNotFound++;
        if (consecutiveNotFound <= notFoundRetries) {
          await sleepWithAbort(1000, signal);
          continue;
        }
        throw new ExportJobNotFoundError('Export session was not found on server.');
      }
      if (statusRes.status === 429) {
        consecutiveRateLimits++;
        if (consecutiveRateLimits <= 180) {
          emitProgress(lastPhase, lastMappedPercent, {
            currentFrame: lastFrameCount,
            fpsSpeed: lastFpsSpeed,
            realtimeFactor: lastRealtimeFactor,
            outputBytes: lastOutputBytes > 0 ? lastOutputBytes : undefined,
            bitrateKbps: lastBitrateKbps > 0 ? lastBitrateKbps : undefined,
            stageLabel: 'Server busy — waiting briefly to sync progress (export still running)...',
          });
          await sleepWithAbort(getRateLimitBackoffMs(statusRes, consecutiveRateLimits - 1), signal);
          continue;
        }
      }
      const parsedErr = await safeReadResponseJson<{ error?: string }>(
        statusRes,
        'Export status check'
      );
      const msg = parsedErr.error || `Export status check failed (${statusRes.status})`;
      const retryable =
        isRetryableHttpStatus(statusRes.status) ||
        parsedErr.isHtml ||
        isHtmlResponseHeader(statusRes);
      if (retryable && consecutivePollFailures < 180) {
        consecutivePollFailures++;
        emitProgress(lastPhase, lastMappedPercent, {
          currentFrame: lastFrameCount,
          fpsSpeed: lastFpsSpeed,
          realtimeFactor: lastRealtimeFactor,
          outputBytes: lastOutputBytes > 0 ? lastOutputBytes : undefined,
          bitrateKbps: lastBitrateKbps > 0 ? lastBitrateKbps : undefined,
          stageLabel: 'Reconnecting to export progress...',
        });
        await sleepWithAbort(Math.min(10000, 750 * Math.pow(1.35, consecutivePollFailures - 1)), signal);
        continue;
      }
      throw new Error(msg);
    }

    const parsedStatus = await safeReadResponseJson<{
      status: 'running' | 'done' | 'error' | 'cancelled';
      stage?: 'audio' | 'encoding' | 'muxing';
      stageLabel?: string;
      percent: number;
      frame: number;
      totalFrames: number;
      fpsSpeed: number;
      realtimeFactor: number;
      outputBytes?: number;
      bitrateKbps?: number;
      fps?: number;
      bitrateMbps?: number;
      elapsedMs: number;
      error?: string;
    }>(statusRes, 'Checking export progress');

    if (!parsedStatus.ok || !parsedStatus.data) {
      consecutivePollFailures++;
      if (consecutivePollFailures <= 180) {
        emitProgress(lastPhase, lastMappedPercent, {
          currentFrame: lastFrameCount,
          fpsSpeed: lastFpsSpeed,
          realtimeFactor: lastRealtimeFactor,
          outputBytes: lastOutputBytes > 0 ? lastOutputBytes : undefined,
          bitrateKbps: lastBitrateKbps > 0 ? lastBitrateKbps : undefined,
          stageLabel: 'Reconnecting to export progress...',
        });
        await sleepWithAbort(Math.min(10000, 750 * Math.pow(1.35, consecutivePollFailures - 1)), signal);
        continue;
      }
      throw new Error(
        parsedStatus.error || 'Export progress check returned an invalid server response.'
      );
    }

    consecutivePollFailures = 0;
    consecutiveRateLimits = 0;
    consecutiveNotFound = 0;

    const st = parsedStatus.data;

    if (st.totalFrames > 0) totalFrames = st.totalFrames;
    if (st.fps && st.fps > 0) fps = st.fps;
    if (st.bitrateMbps && st.bitrateMbps > 0) bitrateMbps = st.bitrateMbps;
    if (st.elapsedMs > 0) lastElapsedMs = st.elapsedMs;

    if (st.status === 'error') {
      throw new Error(st.error || 'FFmpeg direct export failed.');
    }
    if (st.status === 'cancelled') {
      if (signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      throw new Error('Export was cancelled on the server before completion.');
    }

    const activePhase: RenderProgress['phase'] =
      st.status === 'done'
        ? 'muxing'
        : st.stage === 'audio'
        ? 'audio'
        : st.stage === 'muxing'
        ? 'muxing'
        : 'encoding';
    lastPhase = activePhase;

    if (activePhase === 'encoding' && !seenEncodingFrame && (st.frame > 0 || st.fpsSpeed > 0)) {
      seenEncodingFrame = true;
      encodePollStartedAt = performance.now();
    }

    let liveFps = st.fpsSpeed || 0;
    if (liveFps <= 0 && st.frame > 0) {
      const encSec = Math.max(0.25, (performance.now() - encodePollStartedAt) / 1000);
      liveFps = st.frame / encSec;
    }
    if (liveFps > 0) {
      lastFpsSpeed = liveFps;
      lastRealtimeFactor = st.realtimeFactor > 0 ? st.realtimeFactor : liveFps / fps;
    }

    const remainingFrames = Math.max(0, totalFrames - st.frame);
    const etaSeconds =
      activePhase === 'encoding' && lastFpsSpeed > 0.5 && remainingFrames > 0
        ? Math.max(1, Math.ceil(remainingFrames / lastFpsSpeed))
        : undefined;

    const mappedPercent =
      st.status === 'done'
        ? 99
        : Math.max(lastMappedPercent, mapServerExportPercent(st.percent));

    lastMappedPercent = mappedPercent;
    lastFrameCount = Math.max(lastFrameCount, st.frame);
    if (st.outputBytes && st.outputBytes > 0) lastOutputBytes = st.outputBytes;
    if (st.bitrateKbps && st.bitrateKbps > 0) lastBitrateKbps = st.bitrateKbps;

    emitProgress(activePhase, mappedPercent, {
      currentFrame: st.frame,
      fpsSpeed: lastFpsSpeed,
      realtimeFactor: lastRealtimeFactor,
      stageLabel: st.stageLabel,
      outputBytes: st.outputBytes,
      bitrateKbps: st.bitrateKbps,
      etaSeconds,
      elapsedMs: Math.max(lastElapsedMs, performance.now() - startTimeMs),
    });

    if (st.status === 'done') {
      break;
    }
  }

  emitProgress('muxing', 99, {
    currentFrame: totalFrames,
    fpsSpeed: lastFpsSpeed,
    realtimeFactor: lastRealtimeFactor,
    outputBytes: lastOutputBytes > 0 ? lastOutputBytes : undefined,
    elapsedMs: Math.max(lastElapsedMs, performance.now() - startTimeMs),
    stageLabel: 'Downloading exported MP4...',
  });

  // Download finished MP4 with ranged chunking + automatic retries
  const downloadUrl = `/api/export/download/${jobId}`;
  let blob: Blob | null = null;

  if (lastOutputBytes > DIRECT_EXPORT_DOWNLOAD_CHUNK_BYTES) {
    const parts: Blob[] = [];
    let downloadedBytes = 0;
    let rangeSupported = true;
    let totalExpectedBytes = lastOutputBytes;

    while (downloadedBytes < totalExpectedBytes) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const endByte = Math.min(
        totalExpectedBytes - 1,
        downloadedBytes + DIRECT_EXPORT_DOWNLOAD_CHUNK_BYTES - 1
      );
      let chunkBlob: Blob | null = null;
      let chunkErr: unknown = null;
      let nextChunkDelayMs = 0;
      let chunkRateLimits = 0;

      for (let attempt = 0; attempt < 12; attempt++) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (attempt > 0) {
          const waitMs =
            nextChunkDelayMs > 0
              ? nextChunkDelayMs
              : UPLOAD_BACKOFF_MS[Math.min(attempt - 1, UPLOAD_BACKOFF_MS.length - 1)];
          nextChunkDelayMs = 0;
          await sleepWithAbort(waitMs, signal);
        }
        try {
          const chunkRes = await fetchWithSignalTimeout(
            downloadUrl,
            {
              headers: {
                Range: `bytes=${downloadedBytes}-${endByte}`,
              },
            },
            signal,
            180000,
            'Downloading MP4 segment'
          );
          if (!chunkRes.ok && chunkRes.status !== 206) {
            const parsedDlErr = await safeReadResponseJson<{ error?: string }>(
              chunkRes,
              'Downloading MP4 segment'
            ).catch(() => null);
            const err = new Error(
              parsedDlErr?.error || `Failed to fetch exported MP4 (${chunkRes.status}).`
            );
            const retryable =
              isRetryableHttpStatus(chunkRes.status) ||
              Boolean(parsedDlErr?.isHtml) ||
              isHtmlResponseHeader(chunkRes);
            if (!retryable) throw err;
            if (chunkRes.status === 429) {
              nextChunkDelayMs = getRateLimitBackoffMs(chunkRes, chunkRateLimits);
              chunkRateLimits++;
            }
            chunkErr = err;
            continue;
          }
          if (isHtmlResponseHeader(chunkRes)) {
            chunkErr = new Error('Download temporarily returned an HTML page instead of MP4.');
            continue;
          }
          if (chunkRes.status === 200) {
            const full = await chunkRes.blob();
            if (await isHtmlBlobSnippet(full)) {
              chunkErr = new Error('Download temporarily returned an HTML page instead of MP4.');
              continue;
            }
            if (full.size > 0) {
              blob = full;
              rangeSupported = false;
              break;
            }
            throw new Error('Downloaded MP4 was empty.');
          }
          const headerTotal = Number(chunkRes.headers.get('x-export-total-bytes') || 0);
          if (headerTotal > 0) totalExpectedBytes = headerTotal;
          const part = await chunkRes.blob();
          if (await isHtmlBlobSnippet(part)) {
            chunkErr = new Error('Download segment returned an HTML page instead of MP4.');
            continue;
          }
          const expectedPartSize = endByte - downloadedBytes + 1;
          if (part.size !== expectedPartSize) {
            chunkErr = new Error(
              `Incomplete download chunk (${part.size}/${expectedPartSize} bytes).`
            );
            continue;
          }
          chunkBlob = part;
          break;
        } catch (err) {
          if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
            throw err;
          }
          chunkErr = err;
        }
      }

      if (!rangeSupported && blob) {
        break;
      }
      if (!chunkBlob) {
        throw chunkErr instanceof Error ? chunkErr : new Error('Failed to download exported MP4.');
      }

      parts.push(chunkBlob);
      downloadedBytes += chunkBlob.size;
      const dlPct = Math.round((downloadedBytes / Math.max(1, totalExpectedBytes)) * 100);
      emitProgress('muxing', 99, {
        currentFrame: totalFrames,
        fpsSpeed: lastFpsSpeed,
        realtimeFactor: lastRealtimeFactor,
        outputBytes: downloadedBytes,
        elapsedMs: Math.max(lastElapsedMs, performance.now() - startTimeMs),
        stageLabel: `Downloading exported MP4 (${dlPct}%)...`,
      });
    }

    if (rangeSupported && !blob) {
      blob = new Blob(parts, { type: 'video/mp4' });
    }
  }

  if (!blob) {
    let lastDlErr: unknown = null;
    let nextDlDelayMs = 0;
    let dlRateLimits = 0;
    for (let attempt = 0; attempt < 7; attempt++) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (attempt > 0) {
        const waitMs =
          nextDlDelayMs > 0
            ? nextDlDelayMs
            : UPLOAD_BACKOFF_MS[Math.min(attempt - 1, UPLOAD_BACKOFF_MS.length - 1)];
        nextDlDelayMs = 0;
        await sleepWithAbort(waitMs, signal);
      }
      try {
        const dlRes = await fetchWithSignalTimeout(
          downloadUrl,
          undefined,
          signal,
          300000,
          'Downloading exported MP4'
        );
        if (!dlRes.ok) {
          const parsedDlErr = await safeReadResponseJson<{ error?: string }>(
            dlRes,
            'Downloading exported MP4'
          ).catch(() => null);
          const err = new Error(
            parsedDlErr?.error || `Failed to fetch exported MP4 (${dlRes.status}).`
          );
          const retryable =
            isRetryableHttpStatus(dlRes.status) ||
            Boolean(parsedDlErr?.isHtml) ||
            isHtmlResponseHeader(dlRes);
          if (!retryable) throw err;
          if (dlRes.status === 429) {
            nextDlDelayMs = getRateLimitBackoffMs(dlRes, dlRateLimits);
            dlRateLimits++;
          }
          lastDlErr = err;
          continue;
        }
        if (isHtmlResponseHeader(dlRes)) {
          lastDlErr = new Error('Download temporarily returned an HTML page instead of MP4.');
          continue;
        }
        const expectedSize = Number(
          dlRes.headers.get('content-length') || dlRes.headers.get('x-export-total-bytes') || 0
        );
        const candidate = await dlRes.blob();
        if (await isHtmlBlobSnippet(candidate)) {
          lastDlErr = new Error('Download temporarily returned an HTML page instead of MP4.');
          continue;
        }
        if (candidate.size === 0 || (expectedSize > 0 && candidate.size !== expectedSize)) {
          lastDlErr = new Error(
            `Downloaded MP4 size mismatch (${candidate.size}/${expectedSize || '?'} bytes).`
          );
          continue;
        }
        blob = candidate;
        break;
      } catch (err) {
        if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
        lastDlErr = err;
      }
    }
    if (!blob) {
      throw lastDlErr instanceof Error
        ? lastDlErr
        : new Error('Failed to download exported MP4.');
    }
  }

  const url = URL.createObjectURL(blob);
  const renderTimeMs = Math.max(lastElapsedMs, performance.now() - startTimeMs);
  const avgFps = lastFpsSpeed > 0 ? lastFpsSpeed : (totalFrames / Math.max(1, renderTimeMs)) * 1000;
  const cleanName = (projectName || 'hbl-videdit-export')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-|-$/g, '');

  emitProgress('done', 100, {
    currentFrame: totalFrames,
    fpsSpeed: avgFps,
    realtimeFactor: avgFps / fps,
    outputBytes: blob.size,
    elapsedMs: renderTimeMs,
    stageLabel: 'Export complete',
  });

  return {
    blob,
    url,
    fileName: `${cleanName || 'hbl-videdit-export'}.mp4`,
    mimeType: 'video/mp4',
    fileSizeBytes: blob.size,
    renderTimeMs,
    frameCount: totalFrames,
    averageFps: avgFps,
    realtimeFactor: avgFps / fps,
    codecLabel: `Direct MP4 H.264 (${bitrateMbps} Mbps) + AAC Audio`,
  };
}

export async function resumeServerDirectExport(params: {
  jobId: string;
  projectName: string;
  totalDuration: number;
  settings: ExportSettings;
  signal: AbortSignal;
  initialPercent?: number;
  initialFrame?: number;
  onProgress: (progress: RenderProgress) => void;
}): Promise<ExportResult> {
  const {
    jobId,
    projectName,
    totalDuration,
    settings,
    signal,
    initialPercent,
    initialFrame,
    onProgress,
  } = params;
  const fps = settings.fps || 30;
  const bitrateMbps = clamp(
    settings.bitrateMbps && settings.bitrateMbps > 0
      ? settings.bitrateMbps
      : getDefaultBitrateMbps(settings.resolution),
    1,
    100
  );
  const totalFrames = Math.max(1, Math.ceil(Math.max(0.1, totalDuration) * fps));
  const startTimeMs = performance.now();

  let seededPercent =
    typeof initialPercent === 'number' && Number.isFinite(initialPercent) && initialPercent > 0
      ? clamp(Math.round(initialPercent), 1, 98)
      : 42;
  let seededFrame =
    typeof initialFrame === 'number' && Number.isFinite(initialFrame) && initialFrame > 0
      ? Math.round(initialFrame)
      : 0;

  const emitProgress = (
    phase: RenderProgress['phase'],
    percent: number,
    extra?: Partial<RenderProgress>
  ) => {
    onProgress({
      phase,
      currentFrame: extra?.currentFrame ?? 0,
      totalFrames,
      percent: clamp(Math.round(percent), 1, 100),
      elapsedMs: extra?.elapsedMs ?? performance.now() - startTimeMs,
      fpsSpeed: extra?.fpsSpeed ?? 0,
      realtimeFactor: extra?.realtimeFactor ?? 0,
      stageLabel: extra?.stageLabel,
      outputBytes: extra?.outputBytes,
      bitrateKbps: extra?.bitrateKbps,
      etaSeconds: extra?.etaSeconds,
      uploadMbps: extra?.uploadMbps,
    });
  };

  if (seededPercent > 0) {
    emitProgress('encoding', seededPercent, {
      currentFrame: seededFrame,
      stageLabel: 'Resuming export from checkpoint...',
    });
  }

  // Trigger server-side resume for paused/cancelled/interrupted checkpoints before polling status
  try {
    const resumeRes = await fetch(`/api/export/resume/${encodeURIComponent(jobId)}`, {
      method: 'POST',
      signal,
    });
    if (resumeRes.status === 404) {
      throw new ExportJobNotFoundError('Export checkpoint was not found on server.');
    }
    if (resumeRes.ok) {
      const parsed = await safeReadResponseJson<{
        percent?: number;
        frame?: number;
        stageLabel?: string;
      }>(resumeRes, 'Export resume');
      if (parsed.ok && typeof parsed.data?.percent === 'number') {
        const mappedResumePct = mapServerExportPercent(parsed.data.percent);
        seededPercent = Math.max(seededPercent, mappedResumePct);
        seededFrame = Math.max(seededFrame, parsed.data.frame ?? 0);
        emitProgress('encoding', seededPercent, {
          currentFrame: seededFrame,
          stageLabel: parsed.data.stageLabel || 'Resuming export from checkpoint...',
        });
      }
    }
  } catch (err) {
    if (err instanceof ExportJobNotFoundError || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    // Fall through to status polling in case job is already running on the server
  }

  return await pollAndDownloadDirectExport({
    jobId,
    projectName,
    fps,
    bitrateMbps,
    totalFrames,
    startTimeMs,
    signal,
    notFoundRetries: 10,
    initialMappedPercent: seededPercent,
    initialFrame: seededFrame,
    emitProgress,
  });
}
