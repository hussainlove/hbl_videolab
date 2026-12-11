import {
  AspectRatio,
  ExportSettings,
  isAudioTrack,
  MediaAsset,
  TimelineClip,
  TrackId,
} from '../types/editor';

export const PRERENDER_SEGMENT_SEC = 2;

export interface CachedVideoChunk {
  data: Uint8Array;
  type: 'key' | 'delta';
  timestamp: number;
  duration: number;
  decoderConfig?: VideoDecoderConfig;
}

export interface CachedVideoSegment {
  segIndex: number;
  signature: string;
  codecKey: string;
  chunks: CachedVideoChunk[];
  byteSize: number;
  lastUsedAt: number;
}

export interface CachedAudioPacket {
  data: Uint8Array;
  type: 'key' | 'delta';
  timestamp: number;
  duration: number;
  decoderConfig?: AudioDecoderConfig;
}

export interface CachedAudioMix {
  signature: string;
  muxerCodec: 'aac' | 'opus';
  sampleRate: number;
  packets: CachedAudioPacket[];
  byteSize: number;
  lastUsedAt: number;
}

export interface PrerenderProfile {
  format: ExportSettings['format'];
  resolution: ExportSettings['resolution'];
  quality: ExportSettings['quality'];
  encoderModel: NonNullable<ExportSettings['encoderModel']>;
}

export interface ActiveExportJob {
  projectId?: string;
  serverJobId?: string;
  serverStarted?: boolean;
  settings: ExportSettings;
  startedAt: number;
  updatedAt: number;
}

const DEFAULT_PROFILE: PrerenderProfile = {
  format: 'mp4',
  resolution: '1080p',
  quality: 'fast',
  encoderModel: 'auto',
};

const MAX_VIDEO_CACHE_BYTES = 120 * 1024 * 1024; // 120 MB cap for smooth GPU/RAM headroom
const MAX_AUDIO_MIX_ENTRIES = 4;
const PRERENDER_IDB_NAME = 'hbl-prerender-cache-v1';
const PRERENDER_IDB_VERSION = 1;
const STORE_VIDEO_SEGMENTS = 'videoSegments';
const STORE_AUDIO_MIXES = 'audioMixes';
const ACTIVE_EXPORT_JOB_KEY = 'hbl_active_export_job_v1';

interface PersistedVideoRecord extends CachedVideoSegment {
  key: string;
}

function openPrerenderDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PRERENDER_IDB_NAME, PRERENDER_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_VIDEO_SEGMENTS)) {
          db.createObjectStore(STORE_VIDEO_SEGMENTS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_AUDIO_MIXES)) {
          db.createObjectStore(STORE_AUDIO_MIXES, { keyPath: 'signature' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

// FNV-1a 32-bit hash for fast deterministic signatures
function fnv1aHash(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function hasByteBuffer(val: unknown): boolean {
  if (!val) return false;
  if (val instanceof ArrayBuffer) return val.byteLength > 0;
  if (ArrayBuffer.isView(val)) return val.byteLength > 0;
  return false;
}

function isValidCachedVideoChunks(chunks: CachedVideoChunk[] | undefined, codecKey: string): boolean {
  if (!Array.isArray(chunks) || chunks.length === 0) return false;
  const first = chunks[0];
  if (!first || first.type !== 'key') return false;
  if (codecKey.startsWith('mp4|')) {
    if (!first.decoderConfig) return false;
    const codecPart = codecKey.split('|')[1] ?? '';
    if (
      (codecPart.startsWith('avc') || codecPart.startsWith('hvc') || codecPart.startsWith('hev')) &&
      !hasByteBuffer(first.decoderConfig.description)
    ) {
      return false;
    }
  }
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    if (!c || !(c.data instanceof Uint8Array) || c.data.byteLength <= 0) return false;
  }
  return true;
}

function isValidCachedAudioMix(entry: CachedAudioMix | undefined): boolean {
  if (!entry || !entry.signature || !Array.isArray(entry.packets) || entry.packets.length === 0) {
    return false;
  }
  if (entry.muxerCodec === 'aac' && !entry.packets[0]?.decoderConfig) {
    return false;
  }
  for (let i = 0; i < entry.packets.length; i++) {
    const p = entry.packets[i];
    if (!p || !(p.data instanceof Uint8Array) || p.data.byteLength <= 0) return false;
  }
  return true;
}

class TimelinePrerenderStore {
  private videoSegments = new Map<string, CachedVideoSegment>();
  private totalVideoBytes = 0;
  private audioMixes = new Map<string, CachedAudioMix>();
  private profile: PrerenderProfile = { ...DEFAULT_PROFILE };
  private listeners = new Set<() => void>();
  private version = 0;
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private hydrationPromise: Promise<void> | null = null;
  private isHydrated = false;

  private getDb(): Promise<IDBDatabase | null> {
    if (!this.dbPromise) {
      this.dbPromise = openPrerenderDb();
    }
    return this.dbPromise;
  }

  hydrateFromDisk(): Promise<void> {
    if (this.isHydrated) return Promise.resolve();
    if (this.hydrationPromise) return this.hydrationPromise;

    this.hydrationPromise = (async () => {
      try {
        const db = await this.getDb();
        if (!db) return;

        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction([STORE_VIDEO_SEGMENTS, STORE_AUDIO_MIXES], 'readonly');
            const vReq = tx.objectStore(STORE_VIDEO_SEGMENTS).getAll();
            const aReq = tx.objectStore(STORE_AUDIO_MIXES).getAll();

            tx.oncomplete = () => {
              const videoRows = (vReq.result as PersistedVideoRecord[] | undefined) ?? [];
              videoRows.sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0));
              for (const row of videoRows) {
                if (!row || !row.key || !isValidCachedVideoChunks(row.chunks, row.codecKey)) continue;
                if (this.videoSegments.has(row.key)) continue;
                if (this.totalVideoBytes + row.byteSize > MAX_VIDEO_CACHE_BYTES) continue;
                const { key, ...rest } = row;
                this.videoSegments.set(key, rest);
                this.totalVideoBytes += row.byteSize;
              }

              const audioRows = (aReq.result as CachedAudioMix[] | undefined) ?? [];
              audioRows.sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0));
              for (const row of audioRows.slice(0, MAX_AUDIO_MIX_ENTRIES)) {
                if (!isValidCachedAudioMix(row)) continue;
                if (!this.audioMixes.has(row.signature)) {
                  this.audioMixes.set(row.signature, row);
                }
              }
              this.notify();
              resolve();
            };
            tx.onerror = () => resolve();
            tx.onabort = () => resolve();
          } catch {
            resolve();
          }
        });
      } finally {
        this.isHydrated = true;
      }
    })();

    return this.hydrationPromise;
  }

  private persistVideoSegmentToDb(key: string, entry: CachedVideoSegment) {
    void this.getDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE_VIDEO_SEGMENTS, 'readwrite');
        tx.objectStore(STORE_VIDEO_SEGMENTS).put({ key, ...entry } satisfies PersistedVideoRecord);
      } catch {
        // Ignore IndexedDB quota/transient errors
      }
    });
  }

  private deleteVideoSegmentFromDb(key: string) {
    void this.getDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE_VIDEO_SEGMENTS, 'readwrite');
        tx.objectStore(STORE_VIDEO_SEGMENTS).delete(key);
      } catch {
        // ignore
      }
    });
  }

  private persistAudioMixToDb(entry: CachedAudioMix) {
    void this.getDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE_AUDIO_MIXES, 'readwrite');
        tx.objectStore(STORE_AUDIO_MIXES).put(entry);
      } catch {
        // ignore
      }
    });
  }

  private deleteAudioMixFromDb(signature: string) {
    void this.getDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE_AUDIO_MIXES, 'readwrite');
        tx.objectStore(STORE_AUDIO_MIXES).delete(signature);
      } catch {
        // ignore
      }
    });
  }

  private notify() {
    this.version++;
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // ignore listener failure
      }
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  getVersion(): number {
    return this.version;
  }

  getProfile(): PrerenderProfile {
    return this.profile;
  }

  setProfile(next: Partial<PrerenderProfile>) {
    const updated: PrerenderProfile = {
      format: next.format ?? this.profile.format,
      resolution: next.resolution ?? this.profile.resolution,
      quality: next.quality ?? this.profile.quality,
      encoderModel: next.encoderModel ?? this.profile.encoderModel,
    };
    if (
      updated.format === this.profile.format &&
      updated.resolution === this.profile.resolution &&
      updated.quality === this.profile.quality &&
      updated.encoderModel === this.profile.encoderModel
    ) {
      return;
    }
    this.profile = updated;
    this.notify();
  }

  private makeVideoKey(segIndex: number, codecKey: string): string {
    return `${segIndex}|${codecKey}`;
  }

  getVideoSegment(
    segIndex: number,
    signature: string,
    codecKey: string
  ): CachedVideoSegment | null {
    const key = this.makeVideoKey(segIndex, codecKey);
    const entry = this.videoSegments.get(key);
    if (!entry || entry.signature !== signature) return null;
    entry.lastUsedAt = Date.now();
    return entry;
  }

  hasMatchingVideoSegment(
    segIndex: number,
    signature: string,
    codecKey: string
  ): boolean {
    const key = this.makeVideoKey(segIndex, codecKey);
    const entry = this.videoSegments.get(key);
    return Boolean(entry && entry.signature === signature);
  }

  setVideoSegment(segment: Omit<CachedVideoSegment, 'lastUsedAt' | 'byteSize'>) {
    // Every cached GOP MUST start with a valid keyframe + decoderConfig so it can be muxed independently
    if (!isValidCachedVideoChunks(segment.chunks, segment.codecKey)) return;

    const byteSize = segment.chunks.reduce((sum, c) => sum + c.data.byteLength, 0);
    if (byteSize > MAX_VIDEO_CACHE_BYTES * 0.45) return;

    const key = this.makeVideoKey(segment.segIndex, segment.codecKey);
    const prev = this.videoSegments.get(key);
    if (prev) {
      this.totalVideoBytes -= prev.byteSize;
      this.videoSegments.delete(key);
    }

    while (
      this.totalVideoBytes + byteSize > MAX_VIDEO_CACHE_BYTES &&
      this.videoSegments.size > 0
    ) {
      let oldestKey: string | null = null;
      let oldestTs = Infinity;
      for (const [k, v] of this.videoSegments.entries()) {
        if (v.lastUsedAt < oldestTs) {
          oldestTs = v.lastUsedAt;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const evicted = this.videoSegments.get(oldestKey);
      if (evicted) this.totalVideoBytes -= evicted.byteSize;
      this.videoSegments.delete(oldestKey);
      this.deleteVideoSegmentFromDb(oldestKey);
    }

    const stored: CachedVideoSegment = {
      ...segment,
      byteSize,
      lastUsedAt: Date.now(),
    };
    this.videoSegments.set(key, stored);
    this.totalVideoBytes += byteSize;
    this.persistVideoSegmentToDb(key, stored);
    this.notify();
  }

  getAudioMix(signature: string): CachedAudioMix | null {
    const entry = this.audioMixes.get(signature);
    if (!entry) return null;
    entry.lastUsedAt = Date.now();
    return entry;
  }

  setAudioMix(entry: Omit<CachedAudioMix, 'lastUsedAt' | 'byteSize'>) {
    if (entry.packets.length === 0) return;
    const byteSize = entry.packets.reduce((sum, p) => sum + p.data.byteLength, 0);
    if (this.audioMixes.has(entry.signature)) {
      this.audioMixes.delete(entry.signature);
    }
    while (this.audioMixes.size >= MAX_AUDIO_MIX_ENTRIES) {
      let oldestKey: string | null = null;
      let oldestTs = Infinity;
      for (const [k, v] of this.audioMixes.entries()) {
        if (v.lastUsedAt < oldestTs) {
          oldestTs = v.lastUsedAt;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      this.audioMixes.delete(oldestKey);
      this.deleteAudioMixFromDb(oldestKey);
    }
    const stored: CachedAudioMix = {
      ...entry,
      byteSize,
      lastUsedAt: Date.now(),
    };
    this.audioMixes.set(entry.signature, stored);
    this.persistAudioMixToDb(stored);
    this.notify();
  }

  clearAll() {
    this.videoSegments.clear();
    this.totalVideoBytes = 0;
    this.audioMixes.clear();
    void this.getDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction([STORE_VIDEO_SEGMENTS, STORE_AUDIO_MIXES], 'readwrite');
        tx.objectStore(STORE_VIDEO_SEGMENTS).clear();
        tx.objectStore(STORE_AUDIO_MIXES).clear();
      } catch {
        // ignore
      }
    });
    this.notify();
  }
}

export const prerenderCache = new TimelinePrerenderStore();

export function saveActiveExportJob(
  settings: ExportSettings,
  projectId?: string,
  extra?: { serverJobId?: string; serverStarted?: boolean }
) {
  try {
    const now = Date.now();
    const existing = getActiveExportJob();
    const payload: ActiveExportJob = {
      projectId: projectId ?? existing?.projectId,
      serverJobId: extra?.serverJobId ?? existing?.serverJobId,
      serverStarted:
        extra?.serverStarted !== undefined ? extra.serverStarted : existing?.serverStarted,
      settings,
      startedAt: existing?.startedAt ?? now,
      updatedAt: now,
    };
    localStorage.setItem(ACTIVE_EXPORT_JOB_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

export function getActiveExportJob(): ActiveExportJob | null {
  try {
    const raw = localStorage.getItem(ACTIVE_EXPORT_JOB_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveExportJob;
    if (!parsed?.settings || typeof parsed.startedAt !== 'number') return null;
    // Expire stale jobs older than 4 hours
    if (Date.now() - parsed.updatedAt > 4 * 60 * 60 * 1000) {
      localStorage.removeItem(ACTIVE_EXPORT_JOB_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearActiveExportJob() {
  try {
    localStorage.removeItem(ACTIVE_EXPORT_JOB_KEY);
  } catch {
    // ignore
  }
}

export function computeCodecKey(params: {
  container: 'mp4' | 'webm';
  videoCodec: string;
  width: number;
  height: number;
  fps: number;
  quality: ExportSettings['quality'];
  bitrate: number;
}): string {
  return `${params.container}|${params.videoCodec}|${params.width}x${params.height}@${params.fps}|${params.quality}|${params.bitrate}`;
}

export function computeSegmentSignature(params: {
  segStart: number;
  segEnd: number;
  totalDuration: number;
  aspectRatio: AspectRatio;
  width: number;
  height: number;
  fps: number;
  clips: TimelineClip[];
  assetById: Map<string, MediaAsset>;
  hiddenTracks?: Record<string, boolean>;
  trackOrder?: TrackId[];
}): string {
  const {
    segStart,
    segEnd,
    totalDuration,
    aspectRatio,
    width,
    height,
    fps,
    clips,
    assetById,
    hiddenTracks,
    trackOrder,
  } = params;

  const parts: string[] = [
    aspectRatio,
    `${width}x${height}@${fps}`,
    `${segStart.toFixed(3)}-${segEnd.toFixed(3)}`,
    totalDuration.toFixed(3),
    (trackOrder ?? []).join(','),
  ];

  // Include margin around segment bounds so transitions/fades crossing boundaries invalidate cleanly
  const winStart = segStart - 1.5;
  const winEnd = segEnd + 1.5;

  for (const c of clips) {
    if (isAudioTrack(c.track) || hiddenTracks?.[c.track]) continue;
    const cEnd = c.startTime + c.duration;
    if (cEnd < winStart || c.startTime > winEnd) continue;
    const asset = assetById.get(c.assetId);
    const assetKey = asset
      ? `${asset.id}:${asset.type}:${asset.url.slice(0, 96)}:${asset.duration}`
      : c.assetId;
    parts.push(`${c.id}=${assetKey}:${JSON.stringify(c)}`);
  }

  return fnv1aHash(parts.join('\n'));
}

export function computeAudioMixSignature(params: {
  clips: TimelineClip[];
  assetById: Map<string, MediaAsset>;
  totalDuration: number;
  hiddenTracks?: Record<string, boolean>;
  mutedTracks?: Record<string, boolean>;
  sampleRate: number;
  audioCodec: string;
}): string {
  const parts: string[] = [
    params.totalDuration.toFixed(3),
    String(params.sampleRate),
    params.audioCodec,
  ];

  for (const c of params.clips) {
    if (params.hiddenTracks?.[c.track] || params.mutedTracks?.[c.track]) continue;
    if (c.muted || c.volume <= 0 || c.duration <= 0) continue;
    const asset = params.assetById.get(c.assetId);
    const isAudible =
      (asset && (asset.type === 'audio' || asset.type === 'video')) ||
      Boolean(c.textConfig?.isCaption);
    if (!isAudible) continue;
    parts.push(
      [
        c.id,
        c.track,
        c.assetId,
        asset?.url.slice(0, 64) ?? '',
        c.startTime.toFixed(3),
        c.duration.toFixed(3),
        c.sourceOffset.toFixed(3),
        c.speed.toFixed(3),
        c.volume,
        c.fadeIn,
        c.fadeOut,
        c.isBgm ? 1 : 0,
        c.duckingEnabled === false ? 0 : 1,
        c.duckingAmount ?? 75,
        c.textConfig?.isCaption ? 1 : 0,
      ].join('|')
    );
  }

  return fnv1aHash(parts.join('\n'));
}

export function getSegmentMask(params: {
  clips: TimelineClip[];
  assets: MediaAsset[];
  totalDuration: number;
  aspectRatio: AspectRatio;
  width: number;
  height: number;
  fps: number;
  codecKey: string;
  hiddenTracks?: Record<string, boolean>;
  trackOrder?: TrackId[];
}): { cachedSegments: boolean[]; cachedCount: number; totalSegments: number } {
  const totalSegments = Math.max(1, Math.ceil(params.totalDuration / PRERENDER_SEGMENT_SEC));
  if (!params.codecKey || params.totalDuration <= 0) {
    return { cachedSegments: [], cachedCount: 0, totalSegments: 0 };
  }

  const assetById = new Map(params.assets.map((a) => [a.id, a]));
  const cachedSegments: boolean[] = new Array(totalSegments).fill(false);
  let cachedCount = 0;

  for (let segIdx = 0; segIdx < totalSegments; segIdx++) {
    const segStart = segIdx * PRERENDER_SEGMENT_SEC;
    const segEnd = Math.min(params.totalDuration, (segIdx + 1) * PRERENDER_SEGMENT_SEC);
    const sig = computeSegmentSignature({
      segStart,
      segEnd,
      totalDuration: params.totalDuration,
      aspectRatio: params.aspectRatio,
      width: params.width,
      height: params.height,
      fps: params.fps,
      clips: params.clips,
      assetById,
      hiddenTracks: params.hiddenTracks,
      trackOrder: params.trackOrder,
    });
    if (prerenderCache.hasMatchingVideoSegment(segIdx, sig, params.codecKey)) {
      cachedSegments[segIdx] = true;
      cachedCount++;
    }
  }

  return { cachedSegments, cachedCount, totalSegments };
}
