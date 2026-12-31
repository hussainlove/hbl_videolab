/**
 * Cached, gently queued video filmstrip frame extractor for Timeline track previews.
 * Decodes real frames sequentially on a single hidden <video> element so UI & playback stay smooth.
 */

const FRAME_CACHE_MAX = 360;
const frameCache = new Map<string, string>();
const failedAssetIds = new Set<string>();

interface FrameJob {
  assetId: string;
  url: string;
  times: number[];
  onFrame: (bucketTimes: string[]) => void;
}

const pendingQueue: FrameJob[] = [];
let activeRunning = false;

export function roundVideoBucket(timeSec: number): string {
  const safe = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
  // 0.25s buckets let overlapping/trimmed clips share cached frames efficiently
  return (Math.round(safe * 4) / 4).toFixed(2);
}

export function getCachedVideoFrame(assetId: string, timeSec: number): string | null {
  const key = `${assetId}|${roundVideoBucket(timeSec)}`;
  return frameCache.get(key) ?? null;
}

function setCachedFrame(key: string, dataUrl: string) {
  if (frameCache.size >= FRAME_CACHE_MAX) {
    const oldest = frameCache.keys().next().value;
    if (oldest !== undefined) frameCache.delete(oldest);
  }
  frameCache.set(key, dataUrl);
}

async function processNextJob() {
  if (activeRunning) return;
  const job = pendingQueue.shift();
  if (!job) return;
  if (typeof document === 'undefined' || failedAssetIds.has(job.assetId)) {
    window.setTimeout(processNextJob, 0);
    return;
  }

  activeRunning = true;
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  if (/^https?:\/\//i.test(job.url)) {
    try {
      const target = new URL(job.url, window.location.href);
      if (target.origin !== window.location.origin) {
        video.crossOrigin = 'anonymous';
      }
    } catch {
      // ignore invalid URL parse
    }
  }

  const canvas = document.createElement('canvas');
  const updatedKeys: string[] = [];

  try {
    const loaded = await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(ok);
      };
      const timer = window.setTimeout(() => done(false), 6000);
      video.onloadedmetadata = () => done(true);
      video.onerror = () => done(false);
      video.src = job.url;
    });

    if (!loaded || !video.videoWidth || !video.videoHeight) {
      failedAssetIds.add(job.assetId);
      return;
    }

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const outH = 72;
    const aspect = Math.min(2.6, Math.max(0.45, video.videoWidth / Math.max(1, video.videoHeight)));
    const outW = Math.max(36, Math.min(180, Math.round(outH * aspect)));
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const seenBuckets = new Set<string>();
    for (const rawTime of job.times) {
      const clampedT =
        duration > 0 ? Math.min(Math.max(0, rawTime), Math.max(0, duration - 0.05)) : Math.max(0, rawTime);
      const bucket = roundVideoBucket(clampedT);
      if (seenBuckets.has(bucket)) continue;
      seenBuckets.add(bucket);
      const cacheKey = `${job.assetId}|${bucket}`;
      if (frameCache.has(cacheKey)) continue;

      const seeked = await new Promise<boolean>((resolve) => {
        let settled = false;
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          video.onseeked = null;
          video.onerror = null;
          resolve(ok);
        };
        const timer = window.setTimeout(() => done(false), 2500);
        video.onseeked = () => done(true);
        video.onerror = () => done(false);
        try {
          video.currentTime = clampedT;
        } catch {
          done(false);
        }
      });

      if (!seeked) continue;

      try {
        ctx.drawImage(video, 0, 0, outW, outH);
        const url = canvas.toDataURL('image/jpeg', 0.68);
        setCachedFrame(cacheKey, url);
        updatedKeys.push(bucket);
      } catch {
        // Canvas tainted by CORS or decode failure; stop trying this asset
        failedAssetIds.add(job.assetId);
        break;
      }
    }

    if (updatedKeys.length > 0) {
      job.onFrame(updatedKeys);
    }
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // ignore cleanup error
    }
    activeRunning = false;
    if (pendingQueue.length > 0) {
      window.setTimeout(processNextJob, 16);
    }
  }
}

export function requestVideoFilmstripFrames(
  assetId: string,
  url: string,
  times: number[],
  onFrame: (bucketTimes: string[]) => void
): () => void {
  if (!assetId || !url || times.length === 0 || failedAssetIds.has(assetId)) {
    return () => {};
  }
  const missing = times.filter((t) => !frameCache.has(`${assetId}|${roundVideoBucket(t)}`));
  if (missing.length === 0) return () => {};

  const job: FrameJob = { assetId, url, times: missing, onFrame };
  pendingQueue.push(job);
  processNextJob();

  return () => {
    const idx = pendingQueue.indexOf(job);
    if (idx !== -1) pendingQueue.splice(idx, 1);
  };
}
