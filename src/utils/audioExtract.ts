import { isAudioTrack, MediaAsset, TimelineClip } from '../types/editor';
import { audioBufferToWavBlob, computeWaveformPeaks } from './audioSynth';
import { expandCompoundClips } from './compoundClips';
import { recoverAssetBlobFromStorage } from './projectStorage';
import { safeReadResponseJson } from './safeJson';
import { clamp } from './time';

function encodeWavMono16(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = clamp(samples[i], -1, 1);
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

const MAX_BROWSER_DECODE_BLOB_BYTES = 60 * 1024 * 1024;
const SILENT_PEAK_THRESHOLD = 0.004;
const SILENT_RMS_THRESHOLD = 0.0008;

export interface AudioExtractionProgress {
  message: string;
  progressPercent: number;
}

export function measureAudioEnergy(
  samples: Float32Array,
  scale = 1
): { peak: number; rms: number } {
  if (samples.length === 0 || scale <= 0) return { peak: 0, rms: 0 };
  const stride = samples.length > 16000 ? 4 : 1;
  let peak = 0;
  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < samples.length; i += stride) {
    const v = samples[i] * scale;
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
    sumSq += v * v;
    count++;
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  return { peak, rms };
}

export function hasAudibleAudio(samples: Float32Array, scale = 1): boolean {
  const { peak, rms } = measureAudioEnergy(samples, scale);
  return peak >= SILENT_PEAK_THRESHOLD || rms >= SILENT_RMS_THRESHOLD;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
    promise.then(
      (val) => {
        globalThis.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        globalThis.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number,
  label: string
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, {
      ...(init ?? {}),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`${label} timed out. Please retry.`);
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function fetchAssetBlobWithRecovery(
  asset: MediaAsset,
  timeoutMs: number
): Promise<Blob | null> {
  if (asset.url && !asset.url.startsWith('blob:stored-')) {
    try {
      const res = await fetchWithTimeout(asset.url, undefined, timeoutMs, 'Reading media asset');
      if (res.ok) {
        const b = await res.blob();
        if (b.size > 0) return b;
      }
    } catch {
      // Fall through to persistent media recovery
    }
  }
  const recovered = await recoverAssetBlobFromStorage(asset.id).catch(() => null);
  return recovered && recovered.size > 0 ? recovered : null;
}

async function decodeAssetAudio(
  asset: MediaAsset,
  cache: Map<string, AudioBuffer>
): Promise<AudioBuffer | null> {
  const cached = cache.get(asset.id);
  if (cached) return cached;

  try {
    const blob = await fetchAssetBlobWithRecovery(asset, 15000);
    if (!blob) return null;
    if (blob.size > MAX_BROWSER_DECODE_BLOB_BYTES) {
      // Skip reading large media files into browser RAM; stream via server FFmpeg cleanly
      return null;
    }
    const arrayBuf = await blob.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const decoded = await withTimeout(
        ctx.decodeAudioData(arrayBuf),
        10000,
        'Browser audio decode'
      );
      cache.set(asset.id, decoded);
      return decoded;
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

export const CHUNKED_UPLOAD_THRESHOLD_BYTES = 12 * 1024 * 1024;
export const UPLOAD_CHUNK_BYTES = 12 * 1024 * 1024;
const MAX_CLOUD_AUDIO_BASE64_CHARS = 20_000_000;

export interface UploadChunkPlan {
  index: number;
  start: number;
  end: number;
}

export function planMediaUploadChunks(
  totalBytes: number,
  chunkBytes = UPLOAD_CHUNK_BYTES
): UploadChunkPlan[] {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return [];
  const safeChunkSize = Math.max(1024 * 1024, Math.floor(chunkBytes));
  const chunks: UploadChunkPlan[] = [];
  let index = 0;
  for (let start = 0; start < totalBytes; start += safeChunkSize) {
    chunks.push({
      index,
      start,
      end: Math.min(totalBytes, start + safeChunkSize),
    });
    index++;
  }
  return chunks;
}

function generateUploadSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const part = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  return `${part()}-${part().slice(0, 4)}-4${part().slice(0, 3)}-a${part().slice(0, 3)}-${part()}${part().slice(0, 4)}`;
}

export async function extractMediaAudioViaFfmpeg(
  asset: MediaAsset,
  sourceOffset = 0,
  duration = 86400,
  onProgress?: (update: AudioExtractionProgress) => void
): Promise<{ audioBase64: string; mimeType: string; duration: number; silent?: boolean }> {
  onProgress?.({
    message: `Preparing audio from ${asset.name || 'media clip'}...`,
    progressPercent: 7,
  });
  const blob = await fetchAssetBlobWithRecovery(asset, 20000);
  if (!blob) {
    throw new Error('Could not read source media file for FFmpeg audio extraction.');
  }
  const safeOffset = Math.max(0, sourceOffset);
  const safeDuration = clamp(duration, 0.5, 86400);

  if (blob.size <= CHUNKED_UPLOAD_THRESHOLD_BYTES) {
    onProgress?.({
      message: `Extracting voice track from ${asset.name || 'media'}...`,
      progressPercent: 11,
    });
    const form = new FormData();
    form.append('media', blob, asset.name || 'media.bin');
    form.append('startOffset', String(safeOffset));
    form.append('duration', String(safeDuration));

    const apiRes = await fetchWithTimeout(
      '/api/captions/extract-audio',
      { method: 'POST', body: form },
      60000,
      'FFmpeg audio extraction'
    );
    const parsed = await safeReadResponseJson<{
      error?: string;
      audioBase64?: string;
      mimeType?: string;
      duration?: number;
      silent?: boolean;
    }>(apiRes, 'FFmpeg audio extraction');
    if (parsed.ok && parsed.data?.silent) {
      return {
        audioBase64: '',
        mimeType: parsed.data.mimeType || 'audio/mpeg',
        duration: Number(parsed.data.duration) || safeDuration,
        silent: true,
      };
    }
    if (!parsed.ok || !parsed.data?.audioBase64) {
      throw new Error(parsed.error || 'FFmpeg could not extract audio from this media.');
    }

    onProgress?.({
      message: 'Voice track extracted cleanly...',
      progressPercent: 16,
    });
    return {
      audioBase64: parsed.data.audioBase64,
      mimeType: parsed.data.mimeType || 'audio/mpeg',
      duration: Number(parsed.data.duration) || safeDuration,
      silent: false,
    };
  }

  // Limitless chunked binary streaming upload (avoids per-request payload limits for files of any size)
  const uploadId = generateUploadSessionId();
  const chunks = planMediaUploadChunks(blob.size, UPLOAD_CHUNK_BYTES);

  try {
    for (const chunk of chunks) {
      const uploadPct = 7 + Math.round(((chunk.index + 0.5) / Math.max(1, chunks.length)) * 7);
      onProgress?.({
        message: `Streaming media for voice extraction (${chunk.index + 1}/${chunks.length})...`,
        progressPercent: uploadPct,
      });
      const slice = blob.slice(chunk.start, chunk.end, 'application/octet-stream');
      const chunkRes = await fetchWithTimeout(
        '/api/captions/extract-audio/chunk',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-upload-id': uploadId,
            'x-chunk-index': String(chunk.index),
          },
          body: slice,
        },
        45000,
        `Media chunk ${chunk.index + 1}/${chunks.length} upload`
      );
      const chunkParsed = await safeReadResponseJson<{ ok?: boolean; error?: string }>(
        chunkRes,
        `Media chunk ${chunk.index + 1}/${chunks.length} upload`
      );
      if (!chunkParsed.ok) {
        throw new Error(
          chunkParsed.error || `Chunk ${chunk.index + 1}/${chunks.length} failed during upload.`
        );
      }
    }

    onProgress?.({
      message: 'Running FFmpeg voice extraction...',
      progressPercent: 15,
    });
    const finalizeRes = await fetchWithTimeout(
      '/api/captions/extract-audio/finalize',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uploadId,
          startOffset: safeOffset,
          duration: safeDuration,
        }),
      },
      90000,
      'FFmpeg audio extraction'
    );
    const finalized = await safeReadResponseJson<{
      error?: string;
      audioBase64?: string;
      mimeType?: string;
      duration?: number;
      silent?: boolean;
    }>(finalizeRes, 'FFmpeg chunked audio extraction');
    if (finalized.ok && finalized.data?.silent) {
      return {
        audioBase64: '',
        mimeType: finalized.data.mimeType || 'audio/mpeg',
        duration: Number(finalized.data.duration) || safeDuration,
        silent: true,
      };
    }
    if (!finalized.ok || !finalized.data?.audioBase64) {
      throw new Error(finalized.error || 'FFmpeg could not extract audio from this media.');
    }

    onProgress?.({
      message: 'Voice track extracted cleanly...',
      progressPercent: 17,
    });
    return {
      audioBase64: finalized.data.audioBase64,
      mimeType: finalized.data.mimeType || 'audio/mpeg',
      duration: Number(finalized.data.duration) || safeDuration,
      silent: false,
    };
  } catch (err) {
    // Best-effort cleanup of abandoned partial upload
    fetch(`/api/captions/extract-audio/chunk/${encodeURIComponent(uploadId)}`, {
      method: 'DELETE',
    }).catch(() => {});
    throw err;
  }
}

const CLOUD_SEGMENT_DURATION_SEC = 25;
const WHISPER_SAMPLE_RATE = 16000;

export interface CloudAudioSegment {
  offsetSec: number;
  duration: number;
  audioBase64: string;
  mimeType: string;
  pcmSlice?: Float32Array;
}

export function slicePcm16kIntoWavSegments(
  pcm16k: Float32Array,
  maxSegmentSec = CLOUD_SEGMENT_DURATION_SEC
): CloudAudioSegment[] {
  if (pcm16k.length === 0) return [];
  const safeSegSec = clamp(maxSegmentSec, 15, 120);
  const maxSegSamples = Math.max(WHISPER_SAMPLE_RATE * 15, Math.floor(safeSegSec * WHISPER_SAMPLE_RATE));
  const segments: CloudAudioSegment[] = [];

  for (let start = 0; start < pcm16k.length; start += maxSegSamples) {
    const end = Math.min(pcm16k.length, start + maxSegSamples);
    const slice = pcm16k.subarray(start, end);
    if (slice.length < WHISPER_SAMPLE_RATE * 0.25 && segments.length > 0) {
      break;
    }

    // Skip silent / zero-voice chunks completely regardless of total audio length
    if (!hasAudibleAudio(slice)) {
      continue;
    }

    const wavBuf = encodeWavMono16(slice, WHISPER_SAMPLE_RATE);
    segments.push({
      offsetSec: Number((start / WHISPER_SAMPLE_RATE).toFixed(2)),
      duration: Number((slice.length / WHISPER_SAMPLE_RATE).toFixed(2)),
      audioBase64: arrayBufferToBase64(wavBuf),
      mimeType: 'audio/wav',
      pcmSlice: slice,
    });
  }

  return segments;
}

export async function prepareCloudCaptionAudioSegments(
  extracted: ExtractedTimelineAudio,
  maxSegmentSec = CLOUD_SEGMENT_DURATION_SEC,
  onProgress?: (update: AudioExtractionProgress) => void
): Promise<CloudAudioSegment[]> {
  if (extracted.silent) {
    return [];
  }
  if (extracted.preSlicedSegments && extracted.preSlicedSegments.length > 0) {
    return extracted.preSlicedSegments;
  }

  // Fast single-shot path for short <= 28s audio well under payload & timeout limits
  if (
    extracted.duration <= 28 &&
    extracted.audioBase64 &&
    extracted.audioBase64.length > 0 &&
    extracted.audioBase64.length <= 4_500_000
  ) {
    if (extracted.pcm16k && !hasAudibleAudio(extracted.pcm16k)) {
      return [];
    }
    onProgress?.({
      message: 'Audio ready for fast transcription...',
      progressPercent: 25,
    });
    return [
      {
        offsetSec: 0,
        duration: extracted.duration,
        audioBase64: extracted.audioBase64,
        mimeType: extracted.mimeType,
        pcmSlice: extracted.pcm16k,
      },
    ];
  }

  onProgress?.({
    message: 'Preparing 25s voice chunks for synced transcription...',
    progressPercent: 22,
  });

  const pcm16k =
    extracted.pcm16k && extracted.pcm16k.length > 0
      ? extracted.pcm16k
      : extracted.audioBase64
      ? await decodeBase64AudioToPcm16k(extracted.audioBase64)
      : null;

  if (pcm16k && pcm16k.length > 0) {
    const sliced = slicePcm16kIntoWavSegments(pcm16k, maxSegmentSec);
    if (sliced.length === 0) {
      return [];
    }
    onProgress?.({
      message: `Prepared ${sliced.length} voice chunks cleanly...`,
      progressPercent: 26,
    });
    return sliced;
  }

  // Fallback for edge formats that browser could not re-decode locally
  if (extracted.audioBase64 && extracted.audioBase64.length <= MAX_CLOUD_AUDIO_BASE64_CHARS) {
    onProgress?.({
      message: 'Audio stream ready for transcription...',
      progressPercent: 25,
    });
    return [
      {
        offsetSec: 0,
        duration: extracted.duration,
        audioBase64: extracted.audioBase64,
        mimeType: extracted.mimeType,
      },
    ];
  }

  throw new Error(
    'Extracted audio could not be segmented for cloud transcription. Check format or use Offline Whisper Base.'
  );
}

export async function prepareCloudCaptionAudioPayload(
  extracted: ExtractedTimelineAudio
): Promise<{ audioBase64: string; mimeType: string; duration: number }> {
  const segments = await prepareCloudCaptionAudioSegments(extracted);
  const first = segments[0];
  if (!first) {
    throw new Error('No audible audio segment available for transcription.');
  }
  return {
    audioBase64: first.audioBase64,
    mimeType: first.mimeType,
    duration: first.duration,
  };
}

export interface ExtractedTimelineAudio {
  audioBase64: string;
  mimeType: string;
  duration: number;
  startOffset: number;
  method: 'browser' | 'ffmpeg';
  pcm16k?: Float32Array;
  preSlicedSegments?: CloudAudioSegment[];
  silent?: boolean;
  silentReason?: string;
}

function resampleAudioBufferToMono16k(
  buffer: AudioBuffer,
  srcOffsetSec = 0,
  srcSpanSec?: number,
  playbackRate = 1
): Float32Array {
  const srcRate = buffer.sampleRate;
  const numChannels = Math.max(1, buffer.numberOfChannels);
  const safeOffset = clamp(srcOffsetSec, 0, Math.max(0, buffer.duration - 0.01));
  const safeSpan = clamp(
    srcSpanSec ?? buffer.duration - safeOffset,
    0.05,
    Math.max(0.05, buffer.duration - safeOffset)
  );
  const rate = clamp(playbackRate, 0.25, 4);
  const outDurationSec = safeSpan / rate;
  const outLen = Math.max(1, Math.round(outDurationSec * WHISPER_SAMPLE_RATE));
  const out = new Float32Array(outLen);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  const invCh = 1 / numChannels;
  const maxSrcIdx = buffer.length - 1;
  for (let i = 0; i < outLen; i++) {
    const srcTime = safeOffset + (i / WHISPER_SAMPLE_RATE) * rate;
    const pos = srcTime * srcRate;
    const i0 = Math.min(maxSrcIdx, Math.max(0, Math.floor(pos)));
    const i1 = Math.min(maxSrcIdx, i0 + 1);
    const frac = pos - i0;
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const data = channels[ch];
      sum += data[i0] + (data[i1] - data[i0]) * frac;
    }
    out[i] = sum * invCh;
  }
  return out;
}

async function renderBufferToMono16k(decoded: AudioBuffer, maxDur = 86400): Promise<Float32Array> {
  const dur = clamp(decoded.duration, 0.5, maxDur);
  // Deterministic pure-JS linear resampler (fast and immune to OfflineAudioContext stalls)
  return resampleAudioBufferToMono16k(decoded, 0, dur, 1);
}

export async function decodeBase64AudioToPcm16k(
  audioBase64: string
): Promise<Float32Array | null> {
  try {
    const binary = atob(audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const decoded = await withTimeout(
        ctx.decodeAudioData(bytes.buffer.slice(0)),
        12000,
        'Audio PCM decode'
      );
      return await renderBufferToMono16k(decoded, 86400);
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

export async function extractTimelineAudioForCaptioning(
  clips: TimelineClip[],
  assets: MediaAsset[],
  decodedCache: Map<string, AudioBuffer>,
  maxSeconds = 86400,
  hiddenTracks?: Record<string, boolean>,
  onProgress?: (update: AudioExtractionProgress) => void
): Promise<ExtractedTimelineAudio> {
  const expandedClips = expandCompoundClips(clips, { hiddenTracks });
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const rawAudioCandidates = expandedClips
    .filter(
      (c) =>
        (isAudioTrack(c.track) || (!c.textConfig && !c.stickerConfig)) &&
        !hiddenTracks?.[c.track] &&
        !c.muted &&
        Number.isFinite(c.volume) &&
        c.volume > 0 &&
        (() => {
          const asset = assetMap.get(c.assetId);
          return Boolean(asset && (asset.type === 'audio' || asset.type === 'video'));
        })()
    )
    .sort((a, b) => a.startTime - b.startTime);

  // If the user added real media clips alongside built-in sample music (e.g. Horizon Pad), isolate real user tracks first so sample background pads don't drown out spoken dialogue
  const nonSampleCandidates = rawAudioCandidates.filter(
    (c) => !assetMap.get(c.assetId)?.isSample
  );
  const audioCandidates =
    nonSampleCandidates.length > 0 ? nonSampleCandidates : rawAudioCandidates;

  // If no active audible timeline clips exist
  if (audioCandidates.length === 0) {
    const hasTimelineMediaClip = expandedClips.some(
      (c) =>
        (isAudioTrack(c.track) || (!c.textConfig && !c.stickerConfig)) &&
        (() => {
          const asset = assetMap.get(c.assetId);
          return Boolean(asset && (asset.type === 'audio' || asset.type === 'video'));
        })()
    );
    if (hasTimelineMediaClip) {
      return {
        audioBase64: '',
        mimeType: 'audio/wav',
        duration: 0,
        startOffset: 0,
        method: 'browser',
        silent: true,
        silentReason: 'Active timeline tracks are muted, hidden, or at 0% volume — no captions added.',
      };
    }

    const fallbackAsset =
      assets.find((a) => !a.isSample && (a.type === 'video' || a.type === 'audio')) ??
      assets.find((a) => a.type === 'video' || a.type === 'audio');
    if (!fallbackAsset) {
      throw new Error('Add a video or audio clip first to auto-detect speech.');
    }

    const browserMax = Math.min(86400, maxSeconds);
    onProgress?.({
      message: `Decoding fallback media (${fallbackAsset.name || 'clip'})...`,
      progressPercent: 10,
    });
    const decoded = await decodeAssetAudio(fallbackAsset, decodedCache);

    if (decoded) {
      onProgress?.({
        message: 'Encoding voice audio waveform...',
        progressPercent: 18,
      });
      const mono = await renderBufferToMono16k(decoded, browserMax);
      if (!hasAudibleAudio(mono)) {
        return {
          audioBase64: '',
          mimeType: 'audio/wav',
          duration: 0,
          startOffset: 0,
          method: 'browser',
          silent: true,
          silentReason: 'Selected track is silent (zero voice audio) — no captions added.',
        };
      }
      const dur = Number(clamp(decoded.duration, 0.5, browserMax).toFixed(2));
      const audioBase64 =
        dur <= 28 ? arrayBufferToBase64(encodeWavMono16(mono, WHISPER_SAMPLE_RATE)) : '';
      return {
        audioBase64,
        mimeType: 'audio/wav',
        duration: dur,
        startOffset: 0,
        method: 'browser',
        pcm16k: mono,
      };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error(
        'Offline mode: Could not decode this media format locally in browser. Convert or use MP3/WAV/M4A/WebM for offline speech detection.'
      );
    }

    const ffmpegOut = await extractMediaAudioViaFfmpeg(
      fallbackAsset,
      0,
      Math.min(fallbackAsset.duration || maxSeconds, maxSeconds),
      onProgress
    );
    if (ffmpegOut.silent || !ffmpegOut.audioBase64) {
      return {
        audioBase64: '',
        mimeType: ffmpegOut.mimeType,
        duration: 0,
        startOffset: 0,
        method: 'ffmpeg',
        silent: true,
        silentReason: 'Selected track is silent (zero voice audio) — no captions added.',
      };
    }
    return {
      ...ffmpegOut,
      startOffset: 0,
      method: 'ffmpeg',
    };
  }

  const assetClipCounts = new Map<string, number>();
  for (const c of audioCandidates) {
    assetClipCounts.set(c.assetId, (assetClipCounts.get(c.assetId) ?? 0) + 1);
  }

  // Decode each candidate clip cleanly and verify its trimmed audio actually has voice/sound (skipping silent/zero-voice tracks!)
  const audibleClips: Array<{ clip: TimelineClip; part: Float32Array; vol: number }> = [];
  let rawFfFallback: ExtractedTimelineAudio | null = null;
  let lastFfErr: unknown = null;

  for (let cIdx = 0; cIdx < audioCandidates.length; cIdx++) {
    const clip = audioCandidates[cIdx];
    const asset = assetMap.get(clip.assetId);
    if (!asset) continue;
    const decodePct = 6 + Math.round(((cIdx + 0.5) / audioCandidates.length) * 10);
    onProgress?.({
      message:
        audioCandidates.length > 1
          ? `Checking voice track ${cIdx + 1}/${audioCandidates.length}...`
          : `Decoding voice audio from ${asset.name || 'timeline clip'}...`,
      progressPercent: decodePct,
    });
    let buf = await decodeAssetAudio(asset, decodedCache);
    let alreadySliced = false;

    if (!buf && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      try {
        const isSingleClipForAsset = (assetClipCounts.get(clip.assetId) ?? 1) === 1;
        const speedMult = clamp(clip.speed, 0.25, 4);
        const extractOffset = isSingleClipForAsset ? Math.max(0, clip.sourceOffset) : 0;
        const extractSpan = isSingleClipForAsset
          ? Math.min(clip.duration * speedMult, maxSeconds)
          : Math.min(asset.duration || maxSeconds, maxSeconds);

        const ff = await extractMediaAudioViaFfmpeg(asset, extractOffset, extractSpan, onProgress);
        if (ff.silent || !ff.audioBase64) {
          // Track/clip has zero voice energy on server FFmpeg — skip cleanly!
          continue;
        }

        onProgress?.({
          message: 'Verifying voice waveform energy...',
          progressPercent: 18,
        });
        const decodedPcm = await decodeBase64AudioToPcm16k(ff.audioBase64);
        if (decodedPcm && decodedPcm.length > 0) {
          const vol = clamp(clip.volume / 100, 0, 2);
          if (!hasAudibleAudio(decodedPcm, vol)) {
            continue;
          }
          // If clip wasn't pre-sliced at exact sourceOffset, wrap in a virtual slice check or decode to AudioBuffer
          if (isSingleClipForAsset) {
            const targetLen = Math.min(
              decodedPcm.length,
              Math.max(1, Math.round(clip.duration * WHISPER_SAMPLE_RATE))
            );
            const slice = decodedPcm.subarray(0, targetLen);
            if (!hasAudibleAudio(slice, vol)) {
              continue;
            }
            audibleClips.push({ clip, part: slice, vol });
            continue;
          }
        }

        // Fallback if container decoded on server but browser WebAudio couldn't decode MP3
        const binary = atob(ff.audioBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const Ctx =
          typeof window !== 'undefined'
            ? window.AudioContext ||
              (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
            : undefined;
        if (!Ctx) {
          if (!rawFfFallback) {
            rawFfFallback = {
              audioBase64: ff.audioBase64,
              mimeType: ff.mimeType,
              duration: Number((ff.duration / speedMult).toFixed(2)),
              startOffset: Number(clip.startTime.toFixed(2)),
              method: 'ffmpeg',
            };
          }
          continue;
        }
        const tempCtx = new Ctx();
        try {
          buf = await withTimeout(
            tempCtx.decodeAudioData(bytes.buffer.slice(0)),
            12000,
            'Extracted audio decode'
          );
          alreadySliced = isSingleClipForAsset && extractOffset > 0;
          if (!alreadySliced) {
            decodedCache.set(asset.id, buf);
          }
        } catch {
          if (!rawFfFallback) {
            rawFfFallback = {
              audioBase64: ff.audioBase64,
              mimeType: ff.mimeType,
              duration: Number((ff.duration / speedMult).toFixed(2)),
              startOffset: Number(clip.startTime.toFixed(2)),
              method: 'ffmpeg',
            };
          }
        } finally {
          await tempCtx.close().catch(() => {});
        }
      } catch (err) {
        lastFfErr = err;
        // Non-fatal per clip: silent or video-only track without audio stream is skipped
      }
    }

    if (buf) {
      const usableDur = clamp(clip.duration, 0.05, maxSeconds);
      const rawOffset = alreadySliced ? 0 : clip.sourceOffset;
      const srcOffset = clamp(rawOffset, 0, Math.max(0, buf.duration - 0.05));
      const srcSpan = Math.min(
        usableDur * clamp(clip.speed, 0.25, 4),
        Math.max(0.05, buf.duration - srcOffset)
      );
      const part = resampleAudioBufferToMono16k(buf, srcOffset, srcSpan, clip.speed);
      const vol = clamp(clip.volume / 100, 0, 2);
      if (!hasAudibleAudio(part, vol)) {
        // Skip dead-silent or zero-volume clip/track completely
        continue;
      }
      audibleClips.push({ clip, part, vol });
    }
  }

  if (audibleClips.length > 0) {
    onProgress?.({
      message: 'Mixing & resampling active voice tracks...',
      progressPercent: 20,
    });
    const minStart = Math.min(...audibleClips.map((a) => a.clip.startTime));
    const rawEnd = Math.max(...audibleClips.map((a) => a.clip.startTime + a.clip.duration));
    const totalSpan = clamp(rawEnd - minStart, 0.5, maxSeconds);
    const frameCount = Math.max(1, Math.ceil(totalSpan * WHISPER_SAMPLE_RATE));
    const mono = new Float32Array(frameCount);

    for (const { clip, part, vol } of audibleClips) {
      const relStart = clip.startTime - minStart;
      if (relStart >= totalSpan) continue;
      const dstStart = Math.max(0, Math.round(relStart * WHISPER_SAMPLE_RATE));
      const copyLen = Math.min(part.length, mono.length - dstStart);
      for (let i = 0; i < copyLen; i++) {
        mono[dstStart + i] = clamp(mono[dstStart + i] + part[i] * vol, -1, 1);
      }
    }

    if (!hasAudibleAudio(mono)) {
      return {
        audioBase64: '',
        mimeType: 'audio/wav',
        duration: 0,
        startOffset: 0,
        method: 'browser',
        silent: true,
        silentReason: 'Active tracks are silent (zero voice audio) — no captions added.',
      };
    }

    const audioBase64 =
      totalSpan <= 28 ? arrayBufferToBase64(encodeWavMono16(mono, WHISPER_SAMPLE_RATE)) : '';
    return {
      audioBase64,
      mimeType: 'audio/wav',
      duration: Number(totalSpan.toFixed(2)),
      startOffset: Number(minStart.toFixed(2)),
      method: 'browser',
      pcm16k: mono,
    };
  }

  if (rawFfFallback) {
    return rawFfFallback;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'Offline mode: Browser could not decode this audio container locally. Use MP3/WAV/M4A or Script Captions offline.'
    );
  }

  if (lastFfErr && audioCandidates.length === 1) {
    const msg = lastFfErr instanceof Error ? lastFfErr.message.toLowerCase() : '';
    if (!msg.includes('no audio') && !msg.includes('does not contain any stream') && !msg.includes('matches no streams')) {
      throw lastFfErr instanceof Error ? lastFfErr : new Error('Audio extraction failed.');
    }
  }

  return {
    audioBase64: '',
    mimeType: 'audio/wav',
    duration: 0,
    startOffset: 0,
    method: 'browser',
    silent: true,
    silentReason: 'Active tracks are silent (zero voice audio) — no captions added.',
  };
}

export interface OfflineSyncedSegment {
  startTime: number;
  endTime: number;
}

export interface OfflineAudioEnergyCurve {
  startOffset: number;
  dt: number;
  rms: number[];
  threshold: number;
}

/**
 * 100% browser-offline Voice Activity / RMS energy segment & envelope detector.
 * Finds actual spoken phrase start/end timestamps + 20ms vocal energy curve
 * from audio clips or MediaBin audio/video (with server FFmpeg fallback when needed).
 */
export async function detectOfflineSpeechSegments(
  clips: TimelineClip[],
  assets: MediaAsset[],
  decodedCache: Map<string, AudioBuffer>,
  hiddenTracks?: Record<string, boolean>,
  preExtracted?: { pcm16k?: Float32Array; startOffset?: number; duration?: number }
): Promise<{
  segments: OfflineSyncedSegment[];
  startOffset: number;
  duration: number;
  energyCurve?: OfflineAudioEnergyCurve;
}> {
  const expandedClips = expandCompoundClips(clips, { hiddenTracks });
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const rawAudioCandidates = expandedClips
    .filter(
      (c) =>
        (isAudioTrack(c.track) || (!c.textConfig && !c.stickerConfig)) &&
        !hiddenTracks?.[c.track] &&
        !c.muted &&
        Number.isFinite(c.volume) &&
        c.volume > 0 &&
        (() => {
          const asset = assetMap.get(c.assetId);
          return Boolean(asset && (asset.type === 'audio' || asset.type === 'video'));
        })()
    )
    .sort((a, b) => a.startTime - b.startTime);

  const nonBgmNonSample = rawAudioCandidates.filter(
    (c) => !c.isBgm && !assetMap.get(c.assetId)?.isSample
  );
  const nonBgmCandidates = rawAudioCandidates.filter((c) => !c.isBgm);
  const nonSampleCandidates = rawAudioCandidates.filter(
    (c) => !assetMap.get(c.assetId)?.isSample
  );
  const audioCandidates =
    nonBgmNonSample.length > 0
      ? nonBgmNonSample
      : nonBgmCandidates.length > 0
      ? nonBgmCandidates
      : nonSampleCandidates.length > 0
      ? nonSampleCandidates
      : rawAudioCandidates;

  const extractViaFfmpegFallback = async (
    asset: MediaAsset,
    offsetSec: number,
    durSec: number
  ): Promise<Float32Array | null> => {
    try {
      const ff = await extractMediaAudioViaFfmpeg(asset, offsetSec, durSec);
      if (ff.audioBase64) {
        const pcm = await decodeBase64AudioToPcm16k(ff.audioBase64);
        if (pcm && pcm.length > 0) return pcm;
      }
    } catch {
      // ignore unavailable server fallback
    }
    return null;
  };

  let mono: Float32Array;
  const sampleRate = WHISPER_SAMPLE_RATE;
  let startOffset = 0;
  let totalSpan = 0;

  if (preExtracted?.pcm16k && preExtracted.pcm16k.length > 0) {
    if (!hasAudibleAudio(preExtracted.pcm16k)) {
      return { segments: [], startOffset: 0, duration: 0 };
    }
    mono = preExtracted.pcm16k;
    startOffset = preExtracted.startOffset ?? 0;
    totalSpan = clamp(
      preExtracted.duration ?? preExtracted.pcm16k.length / sampleRate,
      0.5,
      86400
    );
  } else if (audioCandidates.length === 0) {
    const hasTimelineMediaClip = expandedClips.some(
      (c) =>
        (isAudioTrack(c.track) || (!c.textConfig && !c.stickerConfig)) &&
        (() => {
          const asset = assetMap.get(c.assetId);
          return Boolean(asset && (asset.type === 'audio' || asset.type === 'video'));
        })()
    );
    if (hasTimelineMediaClip) {
      return { segments: [], startOffset: 0, duration: 0 };
    }
    const fallbackAsset =
      assets.find((a) => !a.isSample && (a.type === 'video' || a.type === 'audio')) ??
      assets.find((a) => a.type === 'audio' || a.type === 'video');
    if (!fallbackAsset) {
      throw new Error('Add an audio or video clip first to sync caption timing.');
    }
    const decoded = await decodeAssetAudio(fallbackAsset, decodedCache);
    if (decoded) {
      totalSpan = clamp(decoded.duration, 0.5, 86400);
      mono = await renderBufferToMono16k(decoded, 86400);
    } else {
      const ffPcm = await extractViaFfmpegFallback(
        fallbackAsset,
        0,
        Math.max(1, fallbackAsset.duration || 3600)
      );
      if (!ffPcm || ffPcm.length === 0) {
        throw new Error('Could not decode this media audio for caption sync.');
      }
      mono = ffPcm;
      totalSpan = clamp(mono.length / sampleRate, 0.5, 86400);
    }
    if (!hasAudibleAudio(mono)) {
      return { segments: [], startOffset: 0, duration: 0 };
    }
  } else {
    const audibleClips: Array<{ clip: TimelineClip; part: Float32Array; vol: number }> = [];
    for (const clip of audioCandidates) {
      const asset = assetMap.get(clip.assetId);
      if (!asset) continue;
      let part: Float32Array | null = null;
      const buf = await decodeAssetAudio(asset, decodedCache);
      if (buf) {
        const srcOffset = clamp(clip.sourceOffset, 0, Math.max(0, buf.duration - 0.05));
        const srcSpan = Math.min(
          clip.duration * clamp(clip.speed, 0.25, 4),
          Math.max(0.05, buf.duration - srcOffset)
        );
        part = resampleAudioBufferToMono16k(buf, srcOffset, srcSpan, clip.speed);
      } else {
        const ffPcm = await extractViaFfmpegFallback(
          asset,
          Math.max(0, clip.sourceOffset),
          Math.max(0.25, clip.duration * clamp(clip.speed, 0.25, 4))
        );
        if (ffPcm && ffPcm.length > 0) {
          part = ffPcm;
        }
      }
      if (!part) continue;
      if (clip.reversed) {
        part = Float32Array.from(part).reverse();
      }
      const vol = clamp(clip.volume / 100, 0, 2);
      if (!hasAudibleAudio(part, vol)) continue;
      audibleClips.push({ clip, part, vol });
    }
    if (audibleClips.length === 0) {
      return { segments: [], startOffset: 0, duration: 0 };
    }

    const minStart = Math.min(...audibleClips.map((a) => a.clip.startTime));
    const rawEnd = Math.max(...audibleClips.map((a) => a.clip.startTime + a.clip.duration));
    totalSpan = clamp(rawEnd - minStart, 0.5, 86400);
    startOffset = minStart;

    const frameCount = Math.max(1, Math.ceil(totalSpan * sampleRate));
    mono = new Float32Array(frameCount);
    for (const { clip, part, vol } of audibleClips) {
      const relStart = clip.startTime - minStart;
      if (relStart >= totalSpan) continue;
      const dstStart = Math.max(0, Math.round(relStart * sampleRate));
      const copyLen = Math.min(part.length, mono.length - dstStart);
      for (let i = 0; i < copyLen; i++) {
        mono[dstStart + i] = clamp(mono[dstStart + i] + part[i] * vol, -1, 1);
      }
    }
    if (!hasAudibleAudio(mono)) {
      return { segments: [], startOffset: 0, duration: 0 };
    }
  }

  // Compute high-resolution 20ms RMS windows for precision onset/valley speech detection
  const winSec = 0.02;
  const winSamples = Math.max(1, Math.floor(sampleRate * winSec));
  const rawEnergies: number[] = [];
  for (let i = 0; i < mono.length; i += winSamples) {
    let sumSq = 0;
    const end = Math.min(mono.length, i + winSamples);
    for (let j = i; j < end; j++) {
      sumSq += mono[j] * mono[j];
    }
    rawEnergies.push(Math.sqrt(sumSq / Math.max(1, end - i)));
  }

  // Light 3-tap smoothing on envelope so transient consonant spikes align cleanly with vowel energy
  const energies = rawEnergies.map((val, idx) => {
    const prev = rawEnergies[Math.max(0, idx - 1)] ?? val;
    const next = rawEnergies[Math.min(rawEnergies.length - 1, idx + 1)] ?? val;
    return prev * 0.25 + val * 0.5 + next * 0.25;
  });

  const sorted = [...energies].sort((a, b) => a - b);
  const peak = sorted[sorted.length - 1] ?? 0;
  if (peak < SILENT_PEAK_THRESHOLD) {
    return { segments: [], startOffset: 0, duration: 0 };
  }

  const noiseFloor = sorted[Math.floor(sorted.length * 0.16)] ?? 0;
  const medianEnergy = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
  const threshold = Math.max(noiseFloor * 1.9, medianEnergy * 0.36, peak * 0.055, 0.004);

  // Detect active spoken regions (allow brief natural micro-pauses <= 0.34s inside a phrase)
  const rawSegments: OfflineSyncedSegment[] = [];
  let activeStart: number | null = null;
  let silenceRun = 0;
  const maxPauseSec = 0.34;

  for (let i = 0; i < energies.length; i++) {
    const t = i * winSec;
    if (energies[i] >= threshold) {
      if (activeStart === null) {
        // Pull onset slightly back (up to 40ms) to capture crisp plosives/consonant attacks
        activeStart = Math.max(0, t - winSec * 2);
      }
      silenceRun = 0;
    } else if (activeStart !== null) {
      silenceRun += winSec;
      if (silenceRun >= maxPauseSec) {
        const end = Math.max(activeStart + 0.32, t - silenceRun + 0.08);
        rawSegments.push({ startTime: activeStart, endTime: Math.min(totalSpan, end) });
        activeStart = null;
        silenceRun = 0;
      }
    }
  }
  if (activeStart !== null) {
    // Trim trailing dead silence off the very end of the track
    let lastActiveIdx = energies.length - 1;
    while (lastActiveIdx > 0 && energies[lastActiveIdx] < threshold) {
      lastActiveIdx--;
    }
    const lastActiveEnd = Math.min(totalSpan, (lastActiveIdx + 3) * winSec);
    rawSegments.push({
      startTime: activeStart,
      endTime: Math.min(totalSpan, Math.max(activeStart + 0.32, lastActiveEnd)),
    });
  }

  const findLocalValleyTime = (targetRelTime: number, minRelTime: number, maxRelTime: number): number => {
    const centerIdx = clamp(Math.round(targetRelTime / winSec), 0, energies.length - 1);
    const minIdx = clamp(Math.round(minRelTime / winSec), 0, energies.length - 1);
    const maxIdx = clamp(Math.round(maxRelTime / winSec), minIdx, energies.length - 1);
    let bestIdx = centerIdx;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let idx = minIdx; idx <= maxIdx; idx++) {
      const distBias = Math.abs(idx - centerIdx) * 0.002 * peak;
      const score = energies[idx] + distBias;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
    return bestIdx * winSec;
  };

  // Split long segments (> 4.2s) near local RMS energy valleys rather than blind fixed cuts
  const finalSegments: OfflineSyncedSegment[] = [];
  for (const seg of rawSegments) {
    const segDur = seg.endTime - seg.startTime;
    if (segDur < 0.25) continue;
    if (segDur <= 4.2) {
      finalSegments.push({
        startTime: Number((startOffset + seg.startTime).toFixed(2)),
        endTime: Number((startOffset + seg.endTime).toFixed(2)),
      });
    } else {
      const parts = Math.max(2, Math.ceil(segDur / 3.0));
      const step = segDur / parts;
      let prevRel = seg.startTime;
      for (let p = 1; p <= parts; p++) {
        const nextRel =
          p === parts
            ? seg.endTime
            : findLocalValleyTime(
                seg.startTime + p * step,
                prevRel + Math.max(0.45, step * 0.55),
                Math.min(seg.endTime - 0.35, seg.startTime + p * step + step * 0.35)
              );
        finalSegments.push({
          startTime: Number((startOffset + prevRel).toFixed(2)),
          endTime: Number((startOffset + nextRel).toFixed(2)),
        });
        prevRel = nextRel;
      }
    }
  }

  // Fallback to even 2.4s chunks only if continuous audio stayed uniformly above threshold
  if (finalSegments.length === 0) {
    const step = 2.4;
    for (let t = 0; t < totalSpan; t += step) {
      const end = Math.min(totalSpan, t + step);
      if (end - t >= 0.35) {
        finalSegments.push({
          startTime: Number((startOffset + t).toFixed(2)),
          endTime: Number((startOffset + end).toFixed(2)),
        });
      }
    }
  }

  // Close tiny breathing gaps (<= 0.45s) cleanly, while keeping real pauses (> 0.45s) genuinely silent!
  for (let i = 0; i < finalSegments.length - 1; i++) {
    const gap = finalSegments[i + 1].startTime - finalSegments[i].endTime;
    if (gap > 0 && gap <= 0.45) {
      finalSegments[i].endTime = finalSegments[i + 1].startTime;
    } else if (gap > 0.45) {
      finalSegments[i].endTime = Number(
        Math.min(finalSegments[i + 1].startTime - 0.05, finalSegments[i].endTime + 0.1).toFixed(2)
      );
    }
  }

  return {
    segments: finalSegments,
    startOffset: Number(startOffset.toFixed(2)),
    duration: Number(totalSpan.toFixed(2)),
    energyCurve: {
      startOffset: Number(startOffset.toFixed(2)),
      dt: winSec,
      rms: energies,
      threshold,
    },
  };
}

export interface ExtractedStandaloneAudio {
  blob: Blob;
  url: string;
  duration: number;
  waveform: number[];
  mimeType: string;
  fileName: string;
  method: 'browser' | 'ffmpeg';
}

function buildExtractedAudioFileName(baseName: string, ext: string): string {
  const clean = (baseName || 'Video').trim().replace(/\.[^.]+$/, '');
  const withTag = /\(audio\)$/i.test(clean) ? clean : `${clean} (Audio)`;
  return `${withTag}.${ext}`;
}

function sliceAudioBufferRange(
  source: AudioBuffer,
  startOffsetSec: number,
  durationSec?: number
): AudioBuffer | null {
  const sampleRate = source.sampleRate;
  const startSample = clamp(Math.floor(Math.max(0, startOffsetSec) * sampleRate), 0, source.length);
  const targetLen =
    durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0
      ? Math.min(source.length - startSample, Math.max(1, Math.round(durationSec * sampleRate)))
      : source.length - startSample;

  if (targetLen <= 0) return null;

  if (startSample === 0 && targetLen === source.length) {
    return source;
  }

  const numChannels = Math.max(1, source.numberOfChannels);
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const sliced = ctx.createBuffer(numChannels, targetLen, sampleRate);
    for (let ch = 0; ch < numChannels; ch++) {
      const srcData = source.getChannelData(ch);
      const dstData = sliced.getChannelData(ch);
      dstData.set(srcData.subarray(startSample, startSample + targetLen));
    }
    return sliced;
  } finally {
    void ctx.close().catch(() => {});
  }
}

export async function extractStandaloneAudioFromVideoAsset(
  asset: MediaAsset,
  options?: {
    startOffset?: number;
    duration?: number;
    outputName?: string;
    cache?: Map<string, AudioBuffer>;
  }
): Promise<ExtractedStandaloneAudio> {
  const cache = options?.cache ?? new Map<string, AudioBuffer>();
  const startOffset = Math.max(0, options?.startOffset ?? 0);
  const requestedDuration = options?.duration;
  const baseLabel = options?.outputName || asset.name || 'Video';

  const decoded = await decodeAssetAudio(asset, cache);
  if (decoded) {
    const sliced = sliceAudioBufferRange(decoded, startOffset, requestedDuration);
    if (!sliced) {
      throw new Error('Selected video clip range has no audio samples to extract.');
    }
    const wavBlob = audioBufferToWavBlob(sliced);
    const waveform = computeWaveformPeaks(sliced, 96);
    const url = URL.createObjectURL(wavBlob);
    return {
      blob: wavBlob,
      url,
      duration: Number(sliced.duration.toFixed(2)),
      waveform,
      mimeType: 'audio/wav',
      fileName: buildExtractedAudioFileName(baseLabel, 'wav'),
      method: 'browser',
    };
  }

  // Fallback to server / desktop FFmpeg extraction (supports >60MB or AC3/MKV/HEVC files)
  if (typeof navigator !== 'undefined' && navigator.onLine === false && window.location.hostname !== '127.0.0.1' && window.location.hostname !== 'localhost') {
    throw new Error('Could not decode video audio locally in offline mode.');
  }

  const ff = await extractMediaAudioViaFfmpeg(
    asset,
    startOffset,
    requestedDuration ?? (asset.duration > 0 ? asset.duration : 86400)
  );
  if (ff.silent || !ff.audioBase64) {
    throw new Error(`"${asset.name}" does not have an audible audio track to extract.`);
  }

  const binary = atob(ff.audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const mimeType = ff.mimeType || 'audio/mpeg';
  const ext = mimeType.includes('wav') ? 'wav' : mimeType.includes('aac') || mimeType.includes('mp4') ? 'm4a' : 'mp3';
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);

  let waveform: number[] = Array.from(
    { length: 96 },
    (_, i) => 0.24 + 0.36 * Math.abs(Math.sin(i * 0.42))
  );
  let resolvedDur = Number((ff.duration || requestedDuration || asset.duration || 5).toFixed(2));
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const ffBuf = await withTimeout(
        ctx.decodeAudioData(bytes.buffer.slice(0)),
        10000,
        'Waveform decode'
      );
      waveform = computeWaveformPeaks(ffBuf, 96);
      resolvedDur = Number(ffBuf.duration.toFixed(2));
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch {
    // Keep estimated duration + smooth fallback waveform
  }

  return {
    blob,
    url,
    duration: resolvedDur,
    waveform,
    mimeType,
    fileName: buildExtractedAudioFileName(baseLabel, ext),
    method: 'ffmpeg',
  };
}

/**
 * Detects rhythmic beat peaks across timeline audio/music clips using short-time
 * onset energy flux so editors can drop snap-to-beat markers onto the ruler.
 */
export async function detectAudioBeatsFromTimeline(
  clips: TimelineClip[],
  assets: MediaAsset[],
  decodedBuffers?: Map<string, AudioBuffer>,
  options?: { minBeatSpacingSec?: number; maxBeats?: number }
): Promise<{ beats: number[]; bpmEstimate: number | null }> {
  const minSpacing = Math.max(0.22, options?.minBeatSpacingSec ?? 0.34);
  const maxBeats = Math.max(8, options?.maxBeats ?? 240);

  const expandedClips = expandCompoundClips(clips);
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const audioCandidates = expandedClips.filter((c) => {
    if (c.muted || c.volume <= 0 || c.duration < 0.4) return false;
    const a = assetById.get(c.assetId);
    return Boolean(a && (a.type === 'audio' || a.type === 'video'));
  });
  if (audioCandidates.length === 0) return { beats: [], bpmEstimate: null };

  // Prefer BGM / music track when available for cleaner beat tracking
  const bgmClips = audioCandidates.filter((c) => c.isBgm || c.audioRole === 'bgm');
  const activeClips = bgmClips.length > 0 ? bgmClips : audioCandidates;

  const mixRate = 4000;
  const startOffset = Math.min(...activeClips.map((c) => c.startTime));
  const endTime = Math.min(startOffset + 600, Math.max(...activeClips.map((c) => c.startTime + c.duration)));
  const totalSpan = Math.max(0.5, endTime - startOffset);
  const totalSamples = Math.max(1, Math.ceil(totalSpan * mixRate));
  const mix = new Float32Array(totalSamples);

  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      : undefined;
  let decodeCtx: AudioContext | null = null;
  let decodedAny = false;

  try {
    for (const clip of activeClips) {
      const asset = assetById.get(clip.assetId);
      if (!asset) continue;
      let buf = decodedBuffers?.get(asset.id);
      if (!buf && AudioCtx && asset.url) {
        const blob = await fetchAssetBlobWithRecovery(asset, 15000);
        if (blob) {
          if (!decodeCtx) decodeCtx = new AudioCtx();
          const arr = await blob.arrayBuffer();
          buf = await withTimeout(decodeCtx.decodeAudioData(arr), 12000, 'Beat decode').catch(() => undefined);
        }
      }
      if (!buf) continue;
      decodedAny = true;

      const ch0 = buf.getChannelData(0);
      const srcRate = buf.sampleRate;
      const speed = Math.max(0.25, clip.speed || 1);
      const gain = clamp((clip.volume ?? 100) / 100, 0, 2);
      const dstStart = Math.max(0, Math.floor((clip.startTime - startOffset) * mixRate));
      const dstLen = Math.min(totalSamples - dstStart, Math.ceil(clip.duration * mixRate));
      for (let i = 0; i < dstLen; i++) {
        const tLocal = i / mixRate;
        const srcSec = (clip.sourceOffset ?? 0) + tLocal * speed;
        const sIdx = Math.floor(srcSec * srcRate);
        if (sIdx >= 0 && sIdx < ch0.length) {
          mix[dstStart + i] += ch0[sIdx] * gain;
        }
      }
    }
  } finally {
    if (decodeCtx) {
      await decodeCtx.close().catch(() => {});
    }
  }

  if (!decodedAny) return { beats: [], bpmEstimate: null };

  // Compute 20ms frame RMS energy + positive onset flux
  const hop = Math.max(40, Math.floor(mixRate * 0.02));
  const numFrames = Math.floor(mix.length / hop);
  if (numFrames < 8) return { beats: [], bpmEstimate: null };

  const energy = new Float32Array(numFrames);
  const flux = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    let sumSq = 0;
    const base = f * hop;
    for (let j = 0; j < hop; j++) {
      const s = mix[base + j];
      sumSq += s * s;
    }
    energy[f] = Math.sqrt(sumSq / hop);
    if (f > 0) {
      flux[f] = Math.max(0, energy[f] - energy[f - 1]);
    }
  }

  // Adaptive threshold using local neighborhood mean + std deviation
  const halfWin = 18; // ~0.36s each side
  const candidates: Array<{ time: number; strength: number }> = [];
  let maxFlux = 0;
  for (let f = 1; f < numFrames - 1; f++) {
    if (flux[f] > maxFlux) maxFlux = flux[f];
  }
  if (maxFlux < 0.008) return { beats: [], bpmEstimate: null };

  for (let f = 2; f < numFrames - 2; f++) {
    const val = flux[f];
    if (val < flux[f - 1] || val < flux[f + 1]) continue;
    const w0 = Math.max(0, f - halfWin);
    const w1 = Math.min(numFrames - 1, f + halfWin);
    let mean = 0;
    for (let k = w0; k <= w1; k++) mean += flux[k];
    mean /= w1 - w0 + 1;
    let variance = 0;
    for (let k = w0; k <= w1; k++) {
      const d = flux[k] - mean;
      variance += d * d;
    }
    const std = Math.sqrt(variance / (w1 - w0 + 1));
    const thresh = Math.max(mean + std * 1.45, maxFlux * 0.22);
    if (val >= thresh) {
      candidates.push({
        time: Number((startOffset + (f * hop) / mixRate).toFixed(2)),
        strength: val,
      });
    }
  }

  // Greedy non-maximum suppression by minSpacing keeping strongest beats
  const sortedByStrength = [...candidates].sort((a, b) => b.strength - a.strength);
  const picked: number[] = [];
  for (const cand of sortedByStrength) {
    if (picked.length >= maxBeats) break;
    if (picked.every((t) => Math.abs(t - cand.time) >= minSpacing)) {
      picked.push(cand.time);
    }
  }
  picked.sort((a, b) => a - b);

  // Estimate median BPM from consecutive intervals
  let bpmEstimate: number | null = null;
  if (picked.length >= 4) {
    const intervals: number[] = [];
    for (let i = 1; i < picked.length; i++) {
      const dt = picked[i] - picked[i - 1];
      if (dt >= 0.28 && dt <= 1.25) intervals.push(dt);
    }
    if (intervals.length >= 3) {
      intervals.sort((a, b) => a - b);
      const medDt = intervals[Math.floor(intervals.length / 2)];
      bpmEstimate = Math.round(clamp(60 / medDt, 55, 200));
    }
  }

  return { beats: picked, bpmEstimate };
}


