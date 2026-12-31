import { ArrayBufferTarget as Mp4Target, Muxer as Mp4Muxer } from 'mp4-muxer';
import { ArrayBufferTarget as WebmTarget, Muxer as WebmMuxer } from 'webm-muxer';
import {
  ASPECT_RATIO_DIMENSIONS,
  AspectRatio,
  ExportEncoderModel,
  ExportResult,
  ExportSettings,
  isAudioTrack,
  isVisualPayloadClip,
  MediaAsset,
  RenderProgress,
  TimelineClip,
  TrackId,
} from '../types/editor';
import { connectAudioEqChain } from './audioEq';
import { decodeBase64AudioToPcm16k, extractMediaAudioViaFfmpeg } from './audioExtract';
import { prepareCutoutMatteForExport } from './aiCutoutEngine';
import { clearLastVideoFrameCache, LoadedMediaMap, renderFrameToContext } from './compositor';
import { expandCompoundClips } from './compoundClips';
import {
  CachedAudioPacket,
  CachedVideoChunk,
  computeAudioMixSignature,
  computeCodecKey,
  computeSegmentSignature,
  PRERENDER_SEGMENT_SEC,
  prerenderCache,
} from './prerenderCache';
import { recoverAssetBlobFromStorage } from './projectStorage';
import { clamp } from './time';

export interface EncoderCapabilities {
  webCodecsSupported: boolean;
  mp4VideoCodec: string | null;
  mp4MuxerCodec: 'avc' | 'hevc' | 'av1' | 'vp9';
  mp4HardwareAccel: 'prefer-hardware' | 'no-preference';
  mp4CodecLabel: string;
  mp4AudioCodec: string | null;
  mp4AudioMuxerCodec: 'aac' | 'opus' | null;
  mp4AudioSampleRate: number;
  webmVideoCodec: string | null;
  webmMuxerCodec: 'V_VP8' | 'V_VP9' | 'V_AV1';
  webmHardwareAccel: 'prefer-hardware' | 'no-preference';
  webmCodecLabel: string;
  webmAudioCodec: string | null;
  webmAudioSampleRate: number;
  supportedModels: ExportEncoderModel[];
}

interface CandidateCodecSpec {
  codec: string;
  mp4MuxerCodec?: 'avc' | 'hevc' | 'av1' | 'vp9';
  webmMuxerCodec?: 'V_VP8' | 'V_VP9' | 'V_AV1';
  label: string;
  model: ExportEncoderModel;
}

function buildAvcFastCandidates(width: number, height: number, fps: number): CandidateCodecSpec[] {
  const is4k = width >= 3000 || height >= 2000;
  const isHighFps1080 = !is4k && (width >= 1800 || height >= 1800) && fps >= 50;
  const is720 = width <= 1300 && height <= 1300 && fps <= 30;
  const codecs = is4k
    ? ['avc1.420033', 'avc1.4d0033', 'avc1.640033', 'avc1.4d0034', 'avc1.640034']
    : isHighFps1080
    ? ['avc1.42002a', 'avc1.4d002a', 'avc1.64002a', 'avc1.640033']
    : is720
    ? ['avc1.42001f', 'avc1.4d001f', 'avc1.420028', 'avc1.64001f']
    : ['avc1.420028', 'avc1.4d0028', 'avc1.4d002a', 'avc1.640028', 'avc1.42001f'];
  return codecs.map((codec) => ({
    codec,
    mp4MuxerCodec: 'avc',
    label: 'H.264 Turbo',
    model: 'h264-fast',
  }));
}

function buildAvcHqCandidates(width: number, height: number, fps: number): CandidateCodecSpec[] {
  const is4k = width >= 3000 || height >= 2000;
  const isHighFps1080 = !is4k && (width >= 1800 || height >= 1800) && fps >= 50;
  const codecs = is4k
    ? ['avc1.640033', 'avc1.640034', 'avc1.4d0033']
    : isHighFps1080
    ? ['avc1.64002a', 'avc1.4d002a', 'avc1.640033', 'avc1.640028']
    : ['avc1.640028', 'avc1.4d002a', 'avc1.4d0028', 'avc1.640033'];
  return codecs.map((codec) => ({
    codec,
    mp4MuxerCodec: 'avc',
    label: 'H.264 High',
    model: 'h264-hq',
  }));
}

const HEVC_CANDIDATES: CandidateCodecSpec[] = [
  { codec: 'hvc1.1.6.L120.B0', mp4MuxerCodec: 'hevc', label: 'HEVC (H.265)', model: 'hevc' },
  { codec: 'hev1.1.6.L120.B0', mp4MuxerCodec: 'hevc', label: 'HEVC (H.265)', model: 'hevc' },
  { codec: 'hvc1.1.6.L150.B0', mp4MuxerCodec: 'hevc', label: 'HEVC (H.265)', model: 'hevc' },
  { codec: 'hev1.1.6.L150.B0', mp4MuxerCodec: 'hevc', label: 'HEVC (H.265)', model: 'hevc' },
];

const AV1_MP4_CANDIDATES: CandidateCodecSpec[] = [
  { codec: 'av01.0.08M.08', mp4MuxerCodec: 'av1', label: 'AV1', model: 'av1' },
  { codec: 'av01.0.05M.08', mp4MuxerCodec: 'av1', label: 'AV1', model: 'av1' },
  { codec: 'av01.0.04M.08', mp4MuxerCodec: 'av1', label: 'AV1', model: 'av1' },
];

const VP8_CANDIDATES: CandidateCodecSpec[] = [
  { codec: 'vp8', webmMuxerCodec: 'V_VP8', label: 'VP8 Turbo', model: 'vp8' },
];

const VP9_WEBM_CANDIDATES: CandidateCodecSpec[] = [
  { codec: 'vp09.00.10.08', webmMuxerCodec: 'V_VP9', label: 'VP9', model: 'vp9' },
  { codec: 'vp09.00.31.08', webmMuxerCodec: 'V_VP9', label: 'VP9', model: 'vp9' },
  { codec: 'vp09.00.41.08', webmMuxerCodec: 'V_VP9', label: 'VP9', model: 'vp9' },
];

const AV1_WEBM_CANDIDATES: CandidateCodecSpec[] = [
  { codec: 'av01.0.08M.08', webmMuxerCodec: 'V_AV1', label: 'AV1', model: 'av1' },
  { codec: 'av01.0.05M.08', webmMuxerCodec: 'V_AV1', label: 'AV1', model: 'av1' },
  { codec: 'av01.0.04M.08', webmMuxerCodec: 'V_AV1', label: 'AV1', model: 'av1' },
];

async function findSupportedVideoConfig(
  candidates: CandidateCodecSpec[],
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  latencyMode: 'realtime' | 'quality'
): Promise<{
  spec: CandidateCodecSpec;
  hwAccel: 'prefer-hardware' | 'no-preference';
} | null> {
  // Always try GPU hardware acceleration first across all candidates before falling back to no-preference WebCodecs
  for (const hwAccel of ['prefer-hardware', 'no-preference'] as const) {
    for (const spec of candidates) {
      try {
        const res = await VideoEncoder.isConfigSupported({
          codec: spec.codec,
          width,
          height,
          bitrate,
          framerate: fps,
          hardwareAcceleration: hwAccel,
          latencyMode,
        });
        if (res.supported) {
          return { spec, hwAccel };
        }
      } catch {
        // continue probing
      }
    }
  }
  return null;
}

export function computeExportDimensions(
  aspectRatio: AspectRatio,
  resolution: ExportSettings['resolution']
): { width: number; height: number } {
  const base = ASPECT_RATIO_DIMENSIONS[aspectRatio];
  const scale =
    resolution === '720p' ? 720 / 1080 : resolution === '4k' ? 2 : 1;

  // Ensure even dimensions for hardware video encoders
  const width = Math.max(2, Math.round((base.width * scale) / 2) * 2);
  const height = Math.max(2, Math.round((base.height * scale) / 2) * 2);
  return { width, height };
}

export function getDefaultBitrateMbps(resolution: ExportSettings['resolution']): number {
  return resolution === '720p' ? 4 : resolution === '4k' ? 20 : 8;
}

export function getExportBitrate(
  resolution: ExportSettings['resolution'],
  quality: ExportSettings['quality']
): number {
  const baseMbps = resolution === '720p' ? 5.5 : resolution === '4k' ? 24 : 10;
  const mult = quality === 'fast' ? 0.72 : quality === 'master' ? 1.75 : 1.0;
  return Math.round(baseMbps * mult * 1_000_000);
}

const encoderCapsCache = new Map<string, Promise<EncoderCapabilities>>();

export function probeEncoderCapabilities(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  quality: ExportSettings['quality'] = 'fast',
  encoderModel: ExportEncoderModel = 'auto'
): Promise<EncoderCapabilities> {
  const cacheKey = `${width}x${height}@${fps}|${bitrate}|${quality}|${encoderModel}`;
  const cached = encoderCapsCache.get(cacheKey);
  if (cached) return cached;
  const probePromise = probeEncoderCapabilitiesImpl(width, height, fps, bitrate, quality, encoderModel);
  encoderCapsCache.set(cacheKey, probePromise);
  return probePromise;
}

async function probeEncoderCapabilitiesImpl(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  quality: ExportSettings['quality'] = 'fast',
  encoderModel: ExportEncoderModel = 'auto'
): Promise<EncoderCapabilities> {
  const webCodecsSupported = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  if (!webCodecsSupported) {
    return {
      webCodecsSupported: false,
      mp4VideoCodec: null,
      mp4MuxerCodec: 'avc',
      mp4HardwareAccel: 'prefer-hardware',
      mp4CodecLabel: 'MediaRecorder',
      mp4AudioCodec: null,
      mp4AudioMuxerCodec: null,
      mp4AudioSampleRate: 48000,
      webmVideoCodec: null,
      webmMuxerCodec: 'V_VP8',
      webmHardwareAccel: 'prefer-hardware',
      webmCodecLabel: 'MediaRecorder',
      webmAudioCodec: null,
      webmAudioSampleRate: 48000,
      supportedModels: [],
    };
  }

  const latencyMode: 'realtime' | 'quality' = quality === 'master' ? 'quality' : 'realtime';
  const avcFast = buildAvcFastCandidates(width, height, fps);
  const avcHq = buildAvcHqCandidates(width, height, fps);

  let mp4Candidates: CandidateCodecSpec[];
  if (encoderModel === 'h264-fast') {
    mp4Candidates = [...avcFast, ...avcHq];
  } else if (encoderModel === 'h264-hq') {
    mp4Candidates = [...avcHq, ...avcFast];
  } else if (encoderModel === 'hevc') {
    mp4Candidates = [...HEVC_CANDIDATES, ...avcFast, ...avcHq];
  } else if (encoderModel === 'av1') {
    mp4Candidates = [...AV1_MP4_CANDIDATES, ...avcFast, ...avcHq];
  } else if (quality === 'fast') {
    mp4Candidates = [...avcFast, ...avcHq, ...HEVC_CANDIDATES];
  } else if (quality === 'master') {
    mp4Candidates = [...avcHq, ...HEVC_CANDIDATES, ...avcFast];
  } else {
    mp4Candidates = [...avcFast, ...avcHq, ...HEVC_CANDIDATES];
  }

  let webmCandidates: CandidateCodecSpec[];
  if (encoderModel === 'vp9') {
    webmCandidates = [...VP9_WEBM_CANDIDATES, ...VP8_CANDIDATES];
  } else if (encoderModel === 'av1') {
    webmCandidates = [...AV1_WEBM_CANDIDATES, ...VP9_WEBM_CANDIDATES, ...VP8_CANDIDATES];
  } else if (encoderModel === 'vp8' || quality === 'fast') {
    webmCandidates = [...VP8_CANDIDATES, ...VP9_WEBM_CANDIDATES];
  } else {
    webmCandidates = [...VP9_WEBM_CANDIDATES, ...VP8_CANDIDATES];
  }

  const [mp4Match, webmMatch, avcFastOk, avcHqOk, hevcOk, av1Ok, vp8Ok, vp9Ok] =
    await Promise.all([
      findSupportedVideoConfig(mp4Candidates, width, height, fps, bitrate, latencyMode),
      findSupportedVideoConfig(webmCandidates, width, height, fps, bitrate, latencyMode),
      findSupportedVideoConfig(avcFast, width, height, fps, bitrate, 'realtime'),
      findSupportedVideoConfig(avcHq, width, height, fps, bitrate, 'quality'),
      findSupportedVideoConfig(HEVC_CANDIDATES, width, height, fps, bitrate, latencyMode),
      findSupportedVideoConfig(AV1_MP4_CANDIDATES, width, height, fps, bitrate, latencyMode),
      findSupportedVideoConfig(VP8_CANDIDATES, width, height, fps, bitrate, 'realtime'),
      findSupportedVideoConfig(VP9_WEBM_CANDIDATES, width, height, fps, bitrate, latencyMode),
    ]);

  const supportedModels: ExportEncoderModel[] = ['auto'];
  if (avcFastOk) supportedModels.push('h264-fast');
  if (avcHqOk) supportedModels.push('h264-hq');
  if (hevcOk) supportedModels.push('hevc');
  if (av1Ok) supportedModels.push('av1');
  if (vp8Ok) supportedModels.push('vp8');
  if (vp9Ok) supportedModels.push('vp9');

  let mp4AudioCodec: string | null = null;
  let mp4AudioMuxerCodec: 'aac' | 'opus' | null = null;
  let mp4AudioSampleRate = 48000;
  let webmAudioCodec: string | null = null;
  const webmAudioSampleRate = 48000;

  if (typeof AudioEncoder !== 'undefined') {
    const mp4AudioCandidates: Array<{
      codec: string;
      muxerCodec: 'aac' | 'opus';
      sampleRate: number;
    }> = [
      { codec: 'mp4a.40.2', muxerCodec: 'aac', sampleRate: 48000 },
      { codec: 'mp4a.40.2', muxerCodec: 'aac', sampleRate: 44100 },
      { codec: 'mp4a.40.5', muxerCodec: 'aac', sampleRate: 48000 },
      { codec: 'opus', muxerCodec: 'opus', sampleRate: 48000 },
    ];

    for (const cand of mp4AudioCandidates) {
      try {
        const res = await AudioEncoder.isConfigSupported({
          codec: cand.codec,
          numberOfChannels: 2,
          sampleRate: cand.sampleRate,
          bitrate: 128_000,
        });
        if (res.supported) {
          mp4AudioCodec = cand.codec;
          mp4AudioMuxerCodec = cand.muxerCodec;
          mp4AudioSampleRate = cand.sampleRate;
          break;
        }
      } catch {
        // continue probing
      }
    }

    try {
      const opusRes = await AudioEncoder.isConfigSupported({
        codec: 'opus',
        numberOfChannels: 2,
        sampleRate: webmAudioSampleRate,
        bitrate: 128_000,
      });
      if (opusRes.supported) webmAudioCodec = 'opus';
    } catch {
      // Opus unsupported
    }
  }

  return {
    webCodecsSupported,
    mp4VideoCodec: mp4Match?.spec.codec ?? null,
    mp4MuxerCodec: mp4Match?.spec.mp4MuxerCodec ?? 'avc',
    mp4HardwareAccel: mp4Match?.hwAccel ?? 'prefer-hardware',
    mp4CodecLabel: mp4Match
      ? `${mp4Match.spec.label}${mp4Match.hwAccel === 'prefer-hardware' ? ' GPU' : ''}`
      : 'H.264',
    mp4AudioCodec,
    mp4AudioMuxerCodec,
    mp4AudioSampleRate,
    webmVideoCodec: webmMatch?.spec.codec ?? null,
    webmMuxerCodec: webmMatch?.spec.webmMuxerCodec ?? 'V_VP8',
    webmHardwareAccel: webmMatch?.hwAccel ?? 'prefer-hardware',
    webmCodecLabel: webmMatch
      ? `${webmMatch.spec.label}${webmMatch.hwAccel === 'prefer-hardware' ? ' GPU' : ''}`
      : 'VP8',
    webmAudioCodec,
    webmAudioSampleRate,
    supportedModels,
  };
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function withExportTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
  label = 'Operation'
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`${label} timed out`));
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export async function decodeAndMixTimelineAudio(
  clips: TimelineClip[],
  assets: MediaAsset[],
  totalDuration: number,
  hiddenTracks?: Record<string, boolean>,
  mutedTracks?: Record<string, boolean>,
  sampleRate = 48000,
  signal?: AbortSignal,
  onProgressFraction?: (fraction: number) => void
): Promise<AudioBuffer | null> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const expandedClips = expandCompoundClips(clips, { hiddenTracks, mutedTracks });
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const audibleClips = expandedClips.filter((c) => {
    if (hiddenTracks?.[c.track] || mutedTracks?.[c.track]) return false;
    if (c.muted || c.volume <= 0 || c.duration <= 0) return false;
    const asset = assetById.get(c.assetId);
    if (!asset) return false;
    return asset.type === 'audio' || asset.type === 'video';
  });

  if (audibleClips.length === 0 || totalDuration <= 0) return null;

  const totalSamples = Math.max(1, Math.ceil(totalDuration * sampleRate));
  const offlineCtx = new OfflineAudioContext(2, totalSamples, sampleRate);

  const uniqueAudibleAssetIds = Array.from(new Set(audibleClips.map((c) => c.assetId)));
  const decodedCache = new Map<string, AudioBuffer | null>();
  let decodedCount = 0;

  await Promise.all(
    uniqueAudibleAssetIds.map(async (assetId) => {
      if (signal?.aborted) return;
      const asset = assetById.get(assetId);
      if (!asset || !asset.url) {
        decodedCount++;
        onProgressFraction?.(0.5 * (decodedCount / Math.max(1, uniqueAudibleAssetIds.length)));
        return;
      }
      try {
        const fetchAc = new AbortController();
        const abortLink = () => fetchAc.abort();
        signal?.addEventListener('abort', abortLink, { once: true });
        const fetchTimer = window.setTimeout(() => fetchAc.abort(), 45000);
        let buf: ArrayBuffer;
        try {
          const res = await fetch(asset.url, { signal: fetchAc.signal });
          if (!res.ok) throw new Error('Asset fetch failed');
          buf = await withExportTimeout(res.arrayBuffer(), 45000, signal, 'Reading audio buffer');
        } finally {
          window.clearTimeout(fetchTimer);
          signal?.removeEventListener('abort', abortLink);
        }
        const decoded = await withExportTimeout(
          offlineCtx.decodeAudioData(buf),
          30000,
          signal,
          'Decoding audio'
        );
        decodedCache.set(assetId, decoded);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
          throw err;
        }
        // Fallback once to server-side FFmpeg audio extraction when browser cannot decode container audio directly
        try {
          const maxDur = Math.max(1, asset.duration || totalDuration || 180);
          const extracted = await withExportTimeout(
            extractMediaAudioViaFfmpeg(asset, 0, maxDur),
            60000,
            signal,
            'Extracting audio'
          );
          if (extracted.audioBase64) {
            try {
              const mp3Buf = base64ToArrayBuffer(extracted.audioBase64);
              const decoded = await withExportTimeout(
                offlineCtx.decodeAudioData(mp3Buf),
                20000,
                signal,
                'Decoding extracted audio'
              );
              decodedCache.set(assetId, decoded);
              return;
            } catch {
              const pcm = await decodeBase64AudioToPcm16k(extracted.audioBase64);
              if (pcm && pcm.length > 0) {
                const buf = offlineCtx.createBuffer(1, pcm.length, 16000);
                buf.getChannelData(0).set(pcm);
                decodedCache.set(assetId, buf);
                return;
              }
            }
          }
        } catch {
          // ignore unreadable or silent audio stream
        }
        decodedCache.set(assetId, null);
      } finally {
        decodedCount++;
        onProgressFraction?.(0.55 * (decodedCount / Math.max(1, uniqueAudibleAssetIds.length)));
      }
    })
  );

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  // Compute speech intervals for audio ducking
  const speechIntervals: Array<{ start: number; end: number }> = [];
  for (const c of clips) {
    if (c.muted || c.volume <= 0 || c.isBgm) continue;
    const isVoice = isAudioTrack(c.track) || assetById.get(c.assetId)?.type === 'video' || Boolean(c.textConfig?.isCaption);
    if (isVoice) {
      speechIntervals.push({
        start: Math.max(0, c.startTime),
        end: Math.max(0, c.startTime + c.duration),
      });
    }
  }

  // Merge overlapping speech intervals
  speechIntervals.sort((a, b) => a.start - b.start);
  const mergedSpeech: Array<{ start: number; end: number }> = [];
  for (const iv of speechIntervals) {
    const last = mergedSpeech[mergedSpeech.length - 1];
    if (last && iv.start <= last.end + 0.3) {
      last.end = Math.max(last.end, iv.end);
    } else {
      mergedSpeech.push({ start: iv.start, end: iv.end });
    }
  }

  let scheduledCount = 0;
  for (const clip of audibleClips) {
    const decoded = decodedCache.get(clip.assetId);
    if (!decoded || decoded.duration <= 0) continue;

    scheduledCount++;
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    const speed = clamp(clip.speed, 0.25, 4);
    source.playbackRate.value = speed;

    const gain = offlineCtx.createGain();
    const baseVol = clamp(clip.volume / 100, 0, 2);

    const startTime = Math.max(0, clip.startTime);
    const clipEnd = Math.max(startTime + 0.05, startTime + clip.duration);
    const fadeIn = Math.min(Math.max(0, clip.fadeIn), clip.duration * 0.45);
    const fadeOut = Math.min(Math.max(0, clip.fadeOut), clip.duration * 0.45);

    if (fadeIn > 0) {
      gain.gain.setValueAtTime(0, startTime);
      gain.gain.linearRampToValueAtTime(baseVol, startTime + fadeIn);
    } else {
      gain.gain.setValueAtTime(baseVol, startTime);
    }

    // Apply audio ducking for background music clips during speech intervals
    const isBgmClip = Boolean(clip.isBgm || clip.duckingEnabled);
    if (isBgmClip && clip.duckingEnabled !== false && mergedSpeech.length > 0) {
      const duckRatio = clamp((100 - (clip.duckingAmount ?? 75)) / 100, 0.05, 1);
      const duckVol = baseVol * duckRatio;
      for (const sp of mergedSpeech) {
        if (sp.end > startTime && sp.start < clipEnd) {
          const duckStart = Math.max(startTime, sp.start);
          const duckEnd = Math.min(clipEnd, sp.end);
          const rampIn = Math.min(0.2, (duckEnd - duckStart) * 0.3);
          const rampOut = Math.min(0.35, (clipEnd - duckEnd));

          try {
            gain.gain.setValueAtTime(baseVol, duckStart);
            gain.gain.linearRampToValueAtTime(duckVol, duckStart + rampIn);
            gain.gain.setValueAtTime(duckVol, duckEnd);
            if (rampOut > 0.05) {
              gain.gain.linearRampToValueAtTime(baseVol, duckEnd + rampOut);
            }
          } catch {
            // ignore automation collisions
          }
        }
      }
    }

    if (fadeOut > 0) {
      try {
        gain.gain.setValueAtTime(baseVol, Math.max(startTime + fadeIn, clipEnd - fadeOut));
        gain.gain.linearRampToValueAtTime(0, clipEnd);
      } catch {
        // ignore
      }
    }

    source.connect(gain);
    connectAudioEqChain(offlineCtx, gain, offlineCtx.destination, clip.audioEqPreset);

    const safeOffset = clamp(clip.sourceOffset, 0, Math.max(0, decoded.duration - 0.05));
    const sourceDuration = Math.min(
      clip.duration * speed,
      Math.max(0.05, decoded.duration - safeOffset)
    );
    if (clip.reversed) {
      const startSample = Math.floor(safeOffset * decoded.sampleRate);
      const frameLen = Math.max(1, Math.min(decoded.length - startSample, Math.floor(sourceDuration * decoded.sampleRate)));
      const revBuf = offlineCtx.createBuffer(decoded.numberOfChannels, frameLen, decoded.sampleRate);
      for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
        const src = decoded.getChannelData(ch);
        const dst = revBuf.getChannelData(ch);
        for (let i = 0; i < frameLen; i++) {
          dst[i] = src[startSample + frameLen - 1 - i] ?? 0;
        }
      }
      source.buffer = revBuf;
      source.start(startTime, 0, frameLen / decoded.sampleRate);
    } else {
      source.start(startTime, safeOffset, sourceDuration);
    }
  }

  if (scheduledCount === 0) return null;
  onProgressFraction?.(0.7);
  const rendered = await withExportTimeout(
    offlineCtx.startRendering(),
    Math.max(120000, Math.round(totalDuration * 1500)),
    signal,
    'Mixing stereo audio'
  );
  onProgressFraction?.(1);
  return rendered;
}

interface EncodedAudioPacket {
  chunk: EncodedAudioChunk;
  meta?: EncodedAudioChunkMetadata;
}

async function encodeMixedAudioPackets(
  mixedAudio: AudioBuffer,
  codec: string,
  sampleRate: number,
  signal: AbortSignal,
  onProgressFraction?: (fraction: number) => void
): Promise<EncodedAudioPacket[]> {
  const packets: EncodedAudioPacket[] = [];
  let encodeErr: Error | null = null;

  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      packets.push({ chunk, meta });
    },
    error: (err) => {
      encodeErr = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    encoder.configure({
      codec,
      numberOfChannels: 2,
      sampleRate,
      bitrate: 128_000,
    });

    const left = mixedAudio.getChannelData(0);
    const right = mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : left;
    const chunkSize = codec === 'opus' ? 960 : 1024;
    const totalSamples = mixedAudio.length;
    let lastAudioYieldMs = performance.now();

    for (let offset = 0; offset < totalSamples; offset += chunkSize) {
      if (signal.aborted || encodeErr) break;
      const frames = Math.min(chunkSize, totalSamples - offset);
      const planar = new Float32Array(frames * 2);
      planar.set(left.subarray(offset, offset + frames), 0);
      planar.set(right.subarray(offset, offset + frames), frames);

      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: frames,
        numberOfChannels: 2,
        timestamp: Math.round((offset / sampleRate) * 1_000_000),
        data: planar,
      });

      encoder.encode(audioData);
      audioData.close();

      if (encoder.encodeQueueSize > 28) {
        await waitForEncoderDrain(encoder, 16, signal, () => Boolean(encodeErr));
      }

      const nowMs = performance.now();
      if (nowMs - lastAudioYieldMs >= 90) {
        lastAudioYieldMs = nowMs;
        onProgressFraction?.(Math.min(0.95, offset / Math.max(1, totalSamples)));
        await yieldToMain();
      }
    }

    if (!signal.aborted && !encodeErr) {
      await withExportTimeout(encoder.flush(), 30000, signal, 'Flushing audio encoder');
    }
    if (encodeErr) throw encodeErr;
    onProgressFraction?.(1);
    return packets;
  } finally {
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // ignore
    }
  }
}

export function loadExportImage(url: string, timeoutMs = 12000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const finishOk = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(img);
    };
    const finishErr = (msg: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(new Error(msg));
    };
    const timer = window.setTimeout(() => finishErr(`Image load timed out: ${url}`), timeoutMs);
    img.onload = finishOk;
    img.onerror = () => finishErr(`Failed to load image: ${url}`);
    img.src = url;
  });
}

async function preScaleBitmapForExport(
  img: HTMLImageElement,
  targetW: number,
  targetH: number,
  maxScaleMult: number,
  resizeQuality: ResizeQuality = 'medium'
): Promise<HTMLImageElement | ImageBitmap> {
  if (typeof createImageBitmap !== 'function') return img;
  const maxAllowedW = Math.round(targetW * Math.max(1.15, maxScaleMult));
  const maxAllowedH = Math.round(targetH * Math.max(1.15, maxScaleMult));
  if (img.naturalWidth <= maxAllowedW * 1.2 && img.naturalHeight <= maxAllowedH * 1.2) {
    try {
      return await createImageBitmap(img);
    } catch {
      return img;
    }
  }
  try {
    const ratio = Math.min(maxAllowedW / img.naturalWidth, maxAllowedH / img.naturalHeight);
    const resizeWidth = Math.max(2, Math.round(img.naturalWidth * ratio));
    const resizeHeight = Math.max(2, Math.round(img.naturalHeight * ratio));
    return await createImageBitmap(img, {
      resizeWidth,
      resizeHeight,
      resizeQuality,
    });
  } catch {
    return img;
  }
}

function createExportMediaHost(): HTMLDivElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText =
    'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.001;pointer-events:none;overflow:hidden;z-index:-50;';
  document.body.appendChild(host);
  return host;
}

async function resolveExportVideoPlayableUrl(
  asset: MediaAsset,
  signal: AbortSignal,
  createdObjectUrls: string[]
): Promise<string> {
  if (!asset.url || asset.url.startsWith('blob:stored-')) {
    const recovered = await recoverAssetBlobFromStorage(asset.id);
    if (recovered && recovered.size > 0) {
      const objUrl = URL.createObjectURL(recovered);
      createdObjectUrls.push(objUrl);
      return objUrl;
    }
  }
  if (
    asset.url.startsWith('/api/stock/proxy') ||
    asset.url.startsWith('/api/projects/media/') ||
    /^https?:\/\//i.test(asset.url)
  ) {
    try {
      const res = await fetch(asset.url, { signal });
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 256) {
          const objUrl = URL.createObjectURL(blob);
          createdObjectUrls.push(objUrl);
          return objUrl;
        }
      }
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw err;
      }
      // Fall back to direct URL if remote fetch fails transiently
    }
  }
  return asset.url;
}

function loadExportVideo(
  url: string,
  host?: HTMLElement | null,
  signal?: AbortSignal
): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    if (host && !video.isConnected) {
      host.appendChild(video);
    }

    let settled = false;
    let fallbackTimer = 0;

    const cleanup = () => {
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
      window.clearTimeout(loadTimeout);
      signal?.removeEventListener('abort', onAbort);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('error', onErr);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      video.src = '';
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const finalize = () => {
      if (settled) return;
      settled = true;
      cleanup();
      // Prime offscreen decoder gently (capped at 250ms so video.play() can never hang export)
      try {
        if (video.currentTime === 0 && (video.duration || 0) > 0.05) {
          video.currentTime = 0.01;
        }
        const playPromise = video.play();
        if (playPromise && typeof playPromise.then === 'function') {
          let primed = false;
          const finishPrime = () => {
            if (primed) return;
            primed = true;
            try {
              video.pause();
            } catch {
              // ignore
            }
            resolve(video);
          };
          const primeTimer = window.setTimeout(finishPrime, 250);
          playPromise
            .then(() => {
              window.clearTimeout(primeTimer);
              finishPrime();
            })
            .catch(() => {
              window.clearTimeout(primeTimer);
              finishPrime();
            });
          return;
        }
      } catch {
        // ignore autoplay/prime failure
      }
      resolve(video);
    };

    const onCanPlay = () => {
      if (video.videoWidth > 0 && video.readyState >= 2) {
        finalize();
      }
    };
    const onLoadedData = () => {
      if (video.readyState >= 2 && video.videoWidth > 0) {
        if (fallbackTimer) window.clearTimeout(fallbackTimer);
        fallbackTimer = window.setTimeout(finalize, 60);
      }
    };
    const onErr = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Failed to load video: ${url}`));
    };

    const loadTimeout = window.setTimeout(() => {
      if (settled) return;
      if (video.readyState >= 2 && video.videoWidth > 0) {
        finalize();
      } else {
        onErr();
      }
    }, 25000);

    signal?.addEventListener('abort', onAbort, { once: true });
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('error', onErr);
    video.src = url;
    video.load();
  });
}

const lastVideoSeekTarget = new WeakMap<HTMLVideoElement, number>();

function seekVideoDeterministic(
  video: HTMLVideoElement,
  targetTime: number,
  toleranceSec: number
): Promise<void> {
  const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : targetTime + 0.1;
  const safeTarget = clamp(targetTime, 0, Math.max(0, maxDur - 0.04));
  const prevTarget = lastVideoSeekTarget.get(video);
  if (
    video.readyState >= 2 &&
    !video.seeking &&
    (Math.abs(video.currentTime - safeTarget) < toleranceSec ||
      (prevTarget !== undefined && Math.abs(prevTarget - safeTarget) < 0.005))
  ) {
    return Promise.resolve();
  }
  lastVideoSeekTarget.set(video, safeTarget);
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', finish);
      clearTimeout(timer);
      resolve();
    };
    const onCanPlay = () => {
      if (!video.seeking && video.readyState >= 2) {
        finish();
      }
    };
    const onSeeked = () => {
      if (video.readyState >= 2) {
        finish();
      } else {
        video.addEventListener('canplay', onCanPlay);
      }
    };
    const timer = window.setTimeout(finish, 1500);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', finish, { once: true });
    video.currentTime = safeTarget;
  });
}

// Zero-delay task yield without Chrome's 4ms nested setTimeout clamping
const yieldChannel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null;
const yieldWaiters: Array<() => void> = [];
if (yieldChannel) {
  yieldChannel.port1.onmessage = () => {
    const cb = yieldWaiters.shift();
    if (cb) cb();
  };
}

function yieldToMain(): Promise<void> {
  if (!yieldChannel) {
    return new Promise((r) => setTimeout(r, 0));
  }
  return new Promise((resolve) => {
    yieldWaiters.push(resolve);
    yieldChannel.port2.postMessage(null);
  });
}

let activeForegroundExports = 0;

async function waitForEncoderDrain(
  encoder: VideoEncoder | AudioEncoder,
  maxQueue: number,
  signal?: AbortSignal,
  hasError?: () => boolean
): Promise<void> {
  if (
    encoder.encodeQueueSize <= maxQueue ||
    encoder.state !== 'configured' ||
    signal?.aborted ||
    hasError?.()
  ) {
    return;
  }
  await new Promise<void>((resolve) => {
    let finished = false;
    let pollTimer = 0;
    let stallTimer = 0;
    const finish = () => {
      if (finished) return;
      finished = true;
      encoder.removeEventListener('dequeue', check);
      signal?.removeEventListener('abort', finish);
      if (pollTimer) window.clearInterval(pollTimer);
      if (stallTimer) window.clearTimeout(stallTimer);
      resolve();
    };
    const check = () => {
      if (
        encoder.encodeQueueSize <= maxQueue ||
        encoder.state !== 'configured' ||
        signal?.aborted ||
        hasError?.()
      ) {
        finish();
      }
    };
    encoder.addEventListener('dequeue', check);
    signal?.addEventListener('abort', finish, { once: true });
    pollTimer = window.setInterval(check, 40);
    stallTimer = window.setTimeout(finish, 15000);
  });
}

const ANIMATED_FX_SET = new Set([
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
  'black-fade',
]);

const ANIMATED_FRAME_SET = new Set([
  'electro-frame',
  'electro-pulse',
  'rec-viewfinder',
  'film-strip',
]);

function isStaticFrameAtTime(
  t: number,
  prevT: number,
  clips: TimelineClip[],
  assetById: Map<string, MediaAsset>,
  prevSignature: string,
  hiddenTracks?: Record<string, boolean>
): { isStatic: boolean; signature: string } {
  const active = clips.filter(
    (c) =>
      !isAudioTrack(c.track) &&
      !hiddenTracks?.[c.track] &&
      t >= c.startTime &&
      t < c.startTime + c.duration
  );
  const signature = active.map((c) => c.id).join('|');
  if (signature !== prevSignature || active.length === 0) {
    return { isStatic: false, signature };
  }

  for (const c of active) {
    const asset = assetById.get(c.assetId);
    if (asset && (asset.type === 'video' || asset.type === 'motion')) {
      return { isStatic: false, signature };
    }
    if (c.kenBurns !== 'none') return { isStatic: false, signature };
    if (c.keyframes && c.keyframes.length > 1) return { isStatic: false, signature };
    if (c.animationCombo && c.animationCombo !== 'none') return { isStatic: false, signature };
    if (c.fxPreset && ANIMATED_FX_SET.has(c.fxPreset) && (c.fxIntensity ?? 0) > 0) {
      return { isStatic: false, signature };
    }
    if (c.framePreset && ANIMATED_FRAME_SET.has(c.framePreset)) {
      return { isStatic: false, signature };
    }
    if (c.borderEnabled && c.borderEffect === 'electro') {
      return { isStatic: false, signature };
    }

    const localT = t - c.startTime;
    const prevLocalT = prevT - c.startTime;

    if (c.fadeIn > 0 && (localT < c.fadeIn || prevLocalT < c.fadeIn)) {
      return { isStatic: false, signature };
    }
    if (c.fadeOut > 0 && (c.duration - localT < c.fadeOut || c.duration - prevLocalT < c.fadeOut)) {
      return { isStatic: false, signature };
    }
    if (
      c.transitionIn &&
      c.transitionIn !== 'none' &&
      (localT < (c.transitionInDuration ?? 0.5) || prevLocalT < (c.transitionInDuration ?? 0.5))
    ) {
      return { isStatic: false, signature };
    }
    if (
      c.transitionOut &&
      c.transitionOut !== 'none' &&
      (c.duration - localT < (c.transitionOutDuration ?? 0.5) ||
        c.duration - prevLocalT < (c.transitionOutDuration ?? 0.5))
    ) {
      return { isStatic: false, signature };
    }
    if (
      c.animationIn &&
      c.animationIn !== 'none' &&
      (localT < (c.animationInDuration ?? 0.5) || prevLocalT < (c.animationInDuration ?? 0.5))
    ) {
      return { isStatic: false, signature };
    }
    if (
      c.animationOut &&
      c.animationOut !== 'none' &&
      (c.duration - localT < (c.animationOutDuration ?? 0.5) ||
        c.duration - prevLocalT < (c.animationOutDuration ?? 0.5))
    ) {
      return { isStatic: false, signature };
    }
    if (c.textConfig) {
      if (
        (c.textConfig.lowerThirdVariant &&
          (c.textConfig.socialPlatform || c.textConfig.lowerThirdBadgeIcon)) ||
        c.textConfig.captionWordHighlight ||
        (c.textConfig.captionActiveMode && c.textConfig.captionActiveMode !== 'none') ||
        c.textConfig.captionLineMode === 'word-by-word'
      ) {
        return { isStatic: false, signature };
      }
      const enterDur = Math.min(0.45, c.duration * 0.3);
      if (c.textConfig.animation !== 'none' && (localT < enterDur || prevLocalT < enterDur)) {
        return { isStatic: false, signature };
      }
    }
    if (c.keyframes && c.keyframes.length >= 2) {
      return { isStatic: false, signature };
    }
    if (
      c.stickerConfig?.kind === 'audio-wave' ||
      c.stickerConfig?.kind === 'social-lower-third' ||
      c.stickerConfig?.kind === 'subscribe-btn'
    ) {
      return { isStatic: false, signature };
    }
  }

  return { isStatic: true, signature };
}

export async function renderProjectVideo(params: {
  projectName: string;
  aspectRatio: AspectRatio;
  clips: TimelineClip[];
  assets: MediaAsset[];
  settings: ExportSettings;
  hiddenTracks?: Record<string, boolean>;
  mutedTracks?: Record<string, boolean>;
  trackOrder?: TrackId[];
  signal: AbortSignal;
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
    onProgress,
  } = params;

  const totalDuration = rawClips.reduce((max, c) => Math.max(max, c.startTime + c.duration), 0);
  if (totalDuration <= 0) {
    throw new Error('Timeline is empty. Add at least one clip before exporting.');
  }
  const clips = expandCompoundClips(rawClips, { hiddenTracks, mutedTracks });

  const { width, height } = computeExportDimensions(aspectRatio, settings.resolution);
  const fps = settings.fps;
  const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));
  const bitrate =
    settings.bitrateMbps && settings.bitrateMbps > 0
      ? Math.round(clamp(settings.bitrateMbps, 0.5, 100) * 1_000_000)
      : getExportBitrate(settings.resolution, settings.quality);
  const startTimeMs = performance.now();

  onProgress({
    phase: 'preparing',
    currentFrame: 0,
    totalFrames,
    percent: 2,
    elapsedMs: 0,
    fpsSpeed: 0,
    realtimeFactor: 0,
  });

  const [caps] = await Promise.all([
    probeEncoderCapabilities(
      width,
      height,
      fps,
      bitrate,
      settings.quality,
      settings.encoderModel ?? 'auto'
    ),
    prerenderCache.hydrateFromDisk(),
  ]);

  // Determine container & codecs (prefer user choice, gracefully fallback if needed)
  let container: 'mp4' | 'webm' = settings.format;
  if (container === 'mp4' && !caps.mp4VideoCodec) {
    if (caps.webmVideoCodec) {
      container = 'webm';
    }
  } else if (container === 'webm' && !caps.webmVideoCodec) {
    if (caps.mp4VideoCodec) {
      container = 'mp4';
    }
  }

  // Fallback to MediaRecorder if WebCodecs VideoEncoder isn't supported at all
  if (!caps.webCodecsSupported || (!caps.mp4VideoCodec && !caps.webmVideoCodec)) {
    return renderWithMediaRecorderFallback({
      projectName,
      width,
      height,
      fps,
      bitrate,
      totalDuration,
      totalFrames,
      clips,
      assets,
      hiddenTracks,
      mutedTracks,
      trackOrder,
      signal,
      onProgress,
      startTimeMs,
    });
  }

  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  // 1. Pre-sort timeline clips and compute asset bounds for fast O(1) frame slicing + 1000+ image streaming
  const sortedRenderClips = [...clips]
    .filter((c) => !isAudioTrack(c.track) && !hiddenTracks?.[c.track])
    .sort((a, b) => a.startTime - b.startTime);

  const visibleV1Clips = sortedRenderClips.filter((c) => isVisualPayloadClip(c));
  const assetById = new Map(assets.map((a) => [a.id, a]));

  const hasAudibleClips = clips.some((c) => {
    if (hiddenTracks?.[c.track] || mutedTracks?.[c.track]) return false;
    if (c.muted || c.volume <= 0 || c.duration <= 0) return false;
    const asset = assetById.get(c.assetId);
    return Boolean(asset && (asset.type === 'audio' || asset.type === 'video'));
  });

  if (
    hasAudibleClips &&
    container === 'mp4' &&
    !caps.mp4AudioCodec &&
    caps.webmVideoCodec &&
    caps.webmAudioCodec
  ) {
    container = 'webm';
  }

  const videoCodec = container === 'mp4' ? caps.mp4VideoCodec! : caps.webmVideoCodec!;
  const videoHardwareAccel =
    container === 'mp4' ? caps.mp4HardwareAccel : caps.webmHardwareAccel;
  const activeVideoCodecLabel =
    container === 'mp4' ? caps.mp4CodecLabel : caps.webmCodecLabel;

  const codecKey = computeCodecKey({
    container,
    videoCodec,
    width,
    height,
    fps,
    quality: settings.quality,
    bitrate,
  });
  const canUsePrerenderCache = settings.quality !== 'master';
  const segFrameCount = PRERENDER_SEGMENT_SEC * fps;
  const totalSegments = Math.max(1, Math.ceil(totalFrames / segFrameCount));

  const segSignatures: string[] = new Array(totalSegments);
  const segCacheHits: Array<ReturnType<typeof prerenderCache.getVideoSegment>> = new Array(totalSegments).fill(null);
  let cachedFrameCount = 0;

  for (let segIdx = 0; segIdx < totalSegments; segIdx++) {
    const segFrameStart = segIdx * segFrameCount;
    const segFrameEnd = Math.min(totalFrames, (segIdx + 1) * segFrameCount);
    const segStart = segFrameStart / fps;
    const segEnd = segFrameEnd / fps;
    const sig = computeSegmentSignature({
      segStart,
      segEnd,
      totalDuration,
      aspectRatio,
      width,
      height,
      fps,
      clips: sortedRenderClips,
      assetById,
      hiddenTracks,
      trackOrder,
    });
    segSignatures[segIdx] = sig;
    if (canUsePrerenderCache) {
      const hit = prerenderCache.getVideoSegment(segIdx, sig, codecKey);
      const firstChunk = hit?.chunks[0];
      const hasMp4Desc =
        container !== 'mp4' ||
        (caps.mp4MuxerCodec !== 'avc' && caps.mp4MuxerCodec !== 'hevc') ||
        Boolean(firstChunk?.decoderConfig?.description);
      if (hit && hit.chunks.length > 0 && firstChunk?.type === 'key' && hasMp4Desc) {
        segCacheHits[segIdx] = hit;
        cachedFrameCount += segFrameEnd - segFrameStart;
      }
    }
  }

  // Only preload images/videos/masks required by uncached segments!
  const uncachedIntervals: Array<{ start: number; end: number }> = [];
  for (let segIdx = 0; segIdx < totalSegments; segIdx++) {
    if (segCacheHits[segIdx]) continue;
    const segStart = (segIdx * segFrameCount) / fps;
    const segEnd = Math.min(totalFrames, (segIdx + 1) * segFrameCount) / fps;
    uncachedIntervals.push({ start: segStart - 1.5, end: segEnd + 1.5 });
  }

  const clipNeededForUncached = (c: TimelineClip) => {
    const cEnd = c.startTime + c.duration;
    return uncachedIntervals.some((iv) => cEnd >= iv.start && c.startTime <= iv.end);
  };

  const neededV1Clips =
    uncachedIntervals.length === totalSegments
      ? visibleV1Clips
      : visibleV1Clips.filter(clipNeededForUncached);
  const usedAssetIds = new Set(neededV1Clips.map((c) => c.assetId));

  const maxAssetScale = new Map<string, number>();
  const lastEndTimeByAssetId = new Map<string, number>();
  for (const c of neededV1Clips) {
    const prev = maxAssetScale.get(c.assetId) ?? 1;
    const kb = c.kenBurns !== 'none' ? 1.15 : 1;
    const kfMaxScale = (c.keyframes ?? []).reduce((m, kf) => Math.max(m, kf.scale), c.scale);
    const pzMaxScale =
      c.kenBurns === 'pan-zoom'
        ? Math.max(c.panZoomStartScale ?? 100, c.panZoomEndScale ?? 122)
        : 100;
    const effectiveScale = Math.max((kfMaxScale / 100) * kb, pzMaxScale / 100);
    maxAssetScale.set(c.assetId, Math.max(prev, effectiveScale));
    lastEndTimeByAssetId.set(
      c.assetId,
      Math.max(lastEndTimeByAssetId.get(c.assetId) ?? 0, c.startTime + c.duration)
    );
  }

  const orderedImageAssetIds: string[] = [];
  const seenImageIds = new Set<string>();
  const videoAssetsToLoad: MediaAsset[] = [];
  for (const c of neededV1Clips) {
    const asset = assetById.get(c.assetId);
    if (!asset) continue;
    if (asset.type === 'image' && !seenImageIds.has(asset.id)) {
      seenImageIds.add(asset.id);
      orderedImageAssetIds.push(asset.id);
    } else if (asset.type === 'video' && !videoAssetsToLoad.some((v) => v.id === asset.id)) {
      videoAssetsToLoad.push(asset);
    }
  }
  // Include any remaining used image assets not yet ordered
  for (const asset of assets) {
    if (usedAssetIds.has(asset.id) && asset.type === 'image' && !seenImageIds.has(asset.id)) {
      seenImageIds.add(asset.id);
      orderedImageAssetIds.push(asset.id);
    }
  }

  const mediaMap: LoadedMediaMap = new Map();
  const exportBlobUrlsToRevoke: string[] = [];
  const isLargeImageProject = orderedImageAssetIds.length > 160;
  const initialImageBatch = isLargeImageProject
    ? orderedImageAssetIds.slice(0, 64)
    : orderedImageAssetIds;
  let nextPrefetchImageIdx = initialImageBatch.length;
  const inflightImageLoads = new Map<string, Promise<void>>();

  const loadSingleImageAsset = (assetId: string): Promise<void> => {
    if (mediaMap.has(assetId)) return Promise.resolve();
    const existing = inflightImageLoads.get(assetId);
    if (existing) return existing;
    const asset = assetById.get(assetId);
    if (!asset || asset.type !== 'image') return Promise.resolve();
    const p = (async () => {
      try {
        let img: HTMLImageElement;
        if (!asset.url || asset.url.startsWith('blob:stored-')) {
          const recovered = await recoverAssetBlobFromStorage(asset.id);
          if (!recovered) return;
          const objUrl = URL.createObjectURL(recovered);
          exportBlobUrlsToRevoke.push(objUrl);
          img = await loadExportImage(objUrl);
        } else {
          try {
            img = await loadExportImage(asset.url);
          } catch {
            const recovered = await recoverAssetBlobFromStorage(asset.id);
            if (!recovered) return;
            const objUrl = URL.createObjectURL(recovered);
            exportBlobUrlsToRevoke.push(objUrl);
            img = await loadExportImage(objUrl);
          }
        }
        const scaled = await preScaleBitmapForExport(
          img,
          width,
          height,
          maxAssetScale.get(asset.id) ?? 1,
          settings.quality === 'fast' ? 'low' : 'medium'
        );
        mediaMap.set(asset.id, scaled);
      } catch {
        // ignore single unreadable image so export proceeds cleanly
      } finally {
        inflightImageLoads.delete(assetId);
      }
    })();
    inflightImageLoads.set(assetId, p);
    return p;
  };

  const loadImagesInChunks = async (
    ids: string[],
    concurrency = 16,
    onDoneCount?: (done: number, total: number) => void
  ) => {
    let done = 0;
    for (let i = 0; i < ids.length; i += concurrency) {
      if (signal.aborted) return;
      const slice = ids.slice(i, i + concurrency);
      await Promise.all(slice.map((id) => loadSingleImageAsset(id)));
      done += slice.length;
      onDoneCount?.(done, ids.length);
    }
  };

  const maskTasks: Array<Promise<void>> = [];
  for (const clip of neededV1Clips) {
    if (clip.maskShape === 'custom' && clip.customMaskId && clip.customMaskDataUrl) {
      const maskKey = `mask:${clip.customMaskId}`;
      if (!mediaMap.has(maskKey)) {
        maskTasks.push(
          loadExportImage(clip.customMaskDataUrl)
            .then((img) => {
              mediaMap.set(maskKey, img);
            })
            .catch(() => {
              // ignore unreadable custom mask
            })
        );
      }
    }
  }

  // Run media preloading AND offline audio mixing concurrently (skip audio if cached!)
  let targetAudioSampleRate =
    container === 'mp4' ? caps.mp4AudioSampleRate : caps.webmAudioSampleRate;
  const primaryAudioCodec =
    container === 'mp4'
      ? caps.mp4AudioCodec ?? (caps.webmAudioCodec ? 'opus' : null)
      : caps.webmAudioCodec;
  const audioSig = computeAudioMixSignature({
    clips,
    assetById,
    totalDuration,
    hiddenTracks,
    mutedTracks,
    sampleRate: targetAudioSampleRate,
    audioCodec: primaryAudioCodec ?? 'none',
  });
  const cachedAudioMix =
    hasAudibleClips && primaryAudioCodec ? prerenderCache.getAudioMix(audioSig) : null;

  let prepProgressPct = cachedAudioMix ? 8 : 5;
  const emitPrepProgress = (nextPct?: number) => {
    if (nextPct !== undefined && nextPct > prepProgressPct) {
      prepProgressPct = nextPct;
    }
    onProgress({
      phase: 'audio',
      currentFrame: cachedFrameCount,
      totalFrames,
      percent: Math.min(9, Math.round(prepProgressPct)),
      elapsedMs: performance.now() - startTimeMs,
      fpsSpeed: 0,
      realtimeFactor: 0,
    });
  };
  emitPrepProgress(prepProgressPct);

  const prepHeartbeat = window.setInterval(() => {
    if (signal.aborted) return;
    emitPrepProgress();
  }, 250);

  const exportMediaHost = videoAssetsToLoad.length > 0 ? createExportMediaHost() : null;
  activeForegroundExports++;
  try {
  let audioFrac = cachedAudioMix || !hasAudibleClips ? 1 : 0;
  let mediaFrac = initialImageBatch.length === 0 && videoAssetsToLoad.length === 0 ? 1 : 0;
  const syncPrepPct = () => {
    const combined = (audioFrac * 0.6 + mediaFrac * 0.4) * 3.5; // maps 5 -> 8.5
    emitPrepProgress(5 + combined);
  };

  let videosDone = 0;
  const [mixedAudioResult] = await Promise.all([
    cachedAudioMix || !hasAudibleClips
      ? Promise.resolve(null)
      : decodeAndMixTimelineAudio(
          clips,
          assets,
          totalDuration,
          hiddenTracks,
          mutedTracks,
          targetAudioSampleRate,
          signal,
          (f) => {
            audioFrac = f;
            syncPrepPct();
          }
        ).catch((err) => {
          if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
            throw err;
          }
          return null;
        }),
    initialImageBatch.length > 0
      ? loadImagesInChunks(initialImageBatch, 16, (done, total) => {
          const imgFrac = done / Math.max(1, total);
          mediaFrac =
            videoAssetsToLoad.length > 0
              ? imgFrac * 0.5 + (videosDone / videoAssetsToLoad.length) * 0.5
              : imgFrac;
          syncPrepPct();
        })
      : Promise.resolve(),
    videoAssetsToLoad.length > 0
      ? Promise.all(
          videoAssetsToLoad.map(async (asset) => {
            try {
              const playableUrl = await resolveExportVideoPlayableUrl(
                asset,
                signal,
                exportBlobUrlsToRevoke
              );
              let vid: HTMLVideoElement;
              try {
                vid = await loadExportVideo(playableUrl, exportMediaHost, signal);
              } catch (firstErr) {
                if (signal.aborted) throw firstErr;
                const recovered = await recoverAssetBlobFromStorage(asset.id);
                if (!recovered) throw firstErr;
                const objUrl = URL.createObjectURL(recovered);
                exportBlobUrlsToRevoke.push(objUrl);
                vid = await loadExportVideo(objUrl, exportMediaHost, signal);
              }
              try {
                vid.pause();
              } catch {
                // ignore
              }
              mediaMap.set(asset.id, vid);
            } catch (err) {
              if (err instanceof DOMException && err.name === 'AbortError' && signal.aborted) {
                throw err;
              }
            } finally {
              videosDone++;
              const vidFrac = videosDone / Math.max(1, videoAssetsToLoad.length);
              mediaFrac = initialImageBatch.length > 0 ? Math.max(mediaFrac, vidFrac) : vidFrac;
              syncPrepPct();
            }
          })
        )
      : Promise.resolve(),
    maskTasks.length > 0 ? Promise.all(maskTasks) : Promise.resolve(),
  ]);

  let mixedAudio = mixedAudioResult;

  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  // Pre-encode audio first (with cache hit or AAC -> Opus fallback inside MP4)
  let audioPackets: EncodedAudioPacket[] = [];
  let cachedAudioPacketsToMux: CachedAudioPacket[] | null = cachedAudioMix?.packets ?? null;
  let activeAudioMuxerCodec: 'aac' | 'opus' | null = cachedAudioMix?.muxerCodec ?? null;
  let activeAudioSampleRate = cachedAudioMix?.sampleRate ?? targetAudioSampleRate;

  if (!cachedAudioPacketsToMux && mixedAudio) {
    emitPrepProgress(8);
    if (container === 'mp4' && caps.mp4AudioCodec && caps.mp4AudioMuxerCodec) {
      try {
        audioPackets = await encodeMixedAudioPackets(
          mixedAudio,
          caps.mp4AudioCodec,
          caps.mp4AudioSampleRate,
          signal,
          (f) => emitPrepProgress(8 + f * 1.5)
        );
        if (audioPackets.length > 0) {
          activeAudioMuxerCodec = caps.mp4AudioMuxerCodec;
          activeAudioSampleRate = caps.mp4AudioSampleRate;
        }
      } catch {
        audioPackets = [];
      }

      if (audioPackets.length === 0 && caps.mp4AudioMuxerCodec !== 'opus' && caps.webmAudioCodec) {
        try {
          const opusAudio =
            mixedAudio.sampleRate === 48000
              ? mixedAudio
              : await decodeAndMixTimelineAudio(
                  clips,
                  assets,
                  totalDuration,
                  hiddenTracks,
                  mutedTracks,
                  48000,
                  signal
                );
          if (opusAudio) {
            audioPackets = await encodeMixedAudioPackets(
              opusAudio,
              'opus',
              48000,
              signal,
              (f) => emitPrepProgress(8 + f * 1.5)
            );
            if (audioPackets.length > 0) {
              activeAudioMuxerCodec = 'opus';
              activeAudioSampleRate = 48000;
            }
          }
        } catch {
          audioPackets = [];
        }
      }
    } else if (container === 'webm' && caps.webmAudioCodec) {
      try {
        audioPackets = await encodeMixedAudioPackets(
          mixedAudio,
          caps.webmAudioCodec,
          caps.webmAudioSampleRate,
          signal,
          (f) => emitPrepProgress(8 + f * 1.5)
        );
        if (audioPackets.length > 0) {
          activeAudioMuxerCodec = 'opus';
          activeAudioSampleRate = caps.webmAudioSampleRate;
        }
      } catch {
        audioPackets = [];
      }
    }
    if (audioPackets.length > 0 && activeAudioMuxerCodec) {
      const serializedAudio: CachedAudioPacket[] = audioPackets.map((pkt) => {
        const data = new Uint8Array(pkt.chunk.byteLength);
        pkt.chunk.copyTo(data);
        return {
          data,
          type: pkt.chunk.type,
          timestamp: pkt.chunk.timestamp,
          duration: pkt.chunk.duration ?? 0,
          decoderConfig: pkt.meta?.decoderConfig,
        };
      });
      prerenderCache.setAudioMix({
        signature: audioSig,
        muxerCodec: activeAudioMuxerCodec,
        sampleRate: activeAudioSampleRate,
        packets: serializedAudio,
      });
    }
  }
  window.clearInterval(prepHeartbeat);
  emitPrepProgress(9);

  const hasEncodedAudio =
    ((cachedAudioPacketsToMux && cachedAudioPacketsToMux.length > 0) ||
      audioPackets.length > 0) &&
    activeAudioMuxerCodec !== null;

  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  // 3. Build progressive WebCodecs encode attempts so GPU/hardware driver errors stay on fast WebCodecs
  interface WebCodecsAttempt {
    attemptContainer: 'mp4' | 'webm';
    attemptVideoCodec: string;
    attemptMp4MuxerCodec: 'avc' | 'hevc' | 'av1' | 'vp9';
    attemptWebmMuxerCodec: 'V_VP8' | 'V_VP9' | 'V_AV1';
    attemptHwAccel: 'prefer-hardware' | 'no-preference';
    attemptLabel: string;
    allowSegmentCache: boolean;
  }

  const attempts: WebCodecsAttempt[] = [
    {
      attemptContainer: container,
      attemptVideoCodec: videoCodec,
      attemptMp4MuxerCodec: caps.mp4MuxerCodec,
      attemptWebmMuxerCodec: caps.webmMuxerCodec,
      attemptHwAccel: videoHardwareAccel,
      attemptLabel: activeVideoCodecLabel,
      allowSegmentCache: canUsePrerenderCache,
    },
  ];

  // Attempt 2: same container & codec without 'prefer-hardware' and with fresh single-stream muxing
  if (videoHardwareAccel === 'prefer-hardware' || cachedFrameCount > 0) {
    attempts.push({
      attemptContainer: container,
      attemptVideoCodec: videoCodec,
      attemptMp4MuxerCodec: caps.mp4MuxerCodec,
      attemptWebmMuxerCodec: caps.webmMuxerCodec,
      attemptHwAccel: 'no-preference',
      attemptLabel: `${activeVideoCodecLabel} (Software Safe)`,
      allowSegmentCache: false,
    });
  }

  // Attempt 3: universal WebM VP8 WebCodecs fallback (fast software/HW encode, avoids slow MediaRecorder)
  if (container === 'mp4' || videoCodec !== 'vp8') {
    attempts.push({
      attemptContainer: 'webm',
      attemptVideoCodec: 'vp8',
      attemptMp4MuxerCodec: caps.mp4MuxerCodec,
      attemptWebmMuxerCodec: 'V_VP8',
      attemptHwAccel: 'no-preference',
      attemptLabel: 'VP8 (WebCodecs Safe)',
      allowSegmentCache: false,
    });
  }

  const frameDurationUs = Math.round((1 / fps) * 1_000_000);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx =
    canvas.getContext('2d', { alpha: false, desynchronized: true }) ??
    canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not initialize 2D rendering context');

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 240;
  thumbCanvas.height = Math.max(96, Math.round((240 * height) / width));
  const thumbCtx = settings.quality === 'fast' ? null : thumbCanvas.getContext('2d');

  const keyFrameInterval = settings.quality === 'fast' ? fps * 4 : fps * 2;
  const videoClips = neededV1Clips.filter((c) => assetById.get(c.assetId)?.type === 'video');
  const seekTolerance =
    settings.quality === 'fast' ? Math.min(0.022, 0.58 / fps) : Math.min(0.016, 0.48 / fps);
  const is4k = width >= 3000 || height >= 2000;
  const highQueueLimit = is4k ? 8 : settings.quality === 'fast' ? 18 : 14;
  const lowQueueTarget = is4k ? 3 : 8;
  const yieldIntervalMs = settings.quality === 'fast' ? 95 : 55;

  const maxClipSpan = sortedRenderClips.reduce(
    (mx, c) =>
      Math.max(mx, c.duration + Math.max(c.transitionInDuration ?? 0.5, c.transitionOutDuration ?? 0.5)),
    2
  );

  let opusFallbackPackets: EncodedAudioPacket[] | null = null;
  let lastWebCodecsErr: unknown = null;

  for (let attemptIdx = 0; attemptIdx < attempts.length; attemptIdx++) {
    if (signal.aborted) throw new DOMException('Render cancelled', 'AbortError');
    const attempt = attempts[attemptIdx];

    try {
      // Ensure container-compatible audio packets when switching from MP4 AAC to WebM Opus fallback
      let attemptHasAudio = hasEncodedAudio;
      let attemptAudioMuxerCodec = activeAudioMuxerCodec;
      let attemptAudioSampleRate = activeAudioSampleRate;
      let attemptCachedAudio = cachedAudioPacketsToMux;
      let attemptLiveAudio = audioPackets;

      if (attempt.attemptContainer === 'webm' && attemptHasAudio && attemptAudioMuxerCodec !== 'opus') {
        if (!opusFallbackPackets && mixedAudio && caps.webmAudioCodec) {
          const opusInput =
            mixedAudio.sampleRate === 48000
              ? mixedAudio
              : await decodeAndMixTimelineAudio(
                  clips,
                  assets,
                  totalDuration,
                  hiddenTracks,
                  mutedTracks,
                  48000,
                  signal
                ).catch(() => null);
          if (opusInput) {
            opusFallbackPackets = await encodeMixedAudioPackets(
              opusInput,
              'opus',
              48000,
              signal
            ).catch(() => null);
          }
        }
        if (opusFallbackPackets && opusFallbackPackets.length > 0) {
          attemptAudioMuxerCodec = 'opus';
          attemptAudioSampleRate = 48000;
          attemptCachedAudio = null;
          attemptLiveAudio = opusFallbackPackets;
        } else {
          attemptHasAudio = false;
        }
      }

      const mp4Target = attempt.attemptContainer === 'mp4' ? new Mp4Target() : null;
      const webmTarget = attempt.attemptContainer === 'webm' ? new WebmTarget() : null;

      const mp4Muxer =
        attempt.attemptContainer === 'mp4' && mp4Target
          ? new Mp4Muxer({
              target: mp4Target,
              video: {
                codec: attempt.attemptMp4MuxerCodec,
                width,
                height,
                frameRate: fps,
              },
              audio:
                attemptHasAudio && attemptAudioMuxerCodec
                  ? {
                      codec: attemptAudioMuxerCodec,
                      numberOfChannels: 2,
                      sampleRate: attemptAudioSampleRate,
                    }
                  : undefined,
              fastStart: 'in-memory',
              firstTimestampBehavior: 'offset',
            })
          : null;

      const webmMuxer =
        attempt.attemptContainer === 'webm' && webmTarget
          ? new WebmMuxer({
              target: webmTarget,
              video: {
                codec: attempt.attemptWebmMuxerCodec,
                width,
                height,
                frameRate: fps,
              },
              audio: attemptHasAudio
                ? {
                    codec: 'A_OPUS',
                    numberOfChannels: 2,
                    sampleRate: attemptAudioSampleRate,
                  }
                : undefined,
              firstTimestampBehavior: 'offset',
            })
          : null;

      if (attemptHasAudio) {
        if (attemptCachedAudio) {
          for (const pkt of attemptCachedAudio) {
            const meta = pkt.decoderConfig ? { decoderConfig: pkt.decoderConfig } : undefined;
            if (mp4Muxer) mp4Muxer.addAudioChunkRaw(pkt.data, pkt.type, pkt.timestamp, pkt.duration, meta);
            if (webmMuxer) webmMuxer.addAudioChunkRaw(pkt.data, pkt.type, pkt.timestamp, meta);
          }
        } else {
          for (const pkt of attemptLiveAudio) {
            if (mp4Muxer) mp4Muxer.addAudioChunk(pkt.chunk, pkt.meta);
            if (webmMuxer) webmMuxer.addAudioChunk(pkt.chunk, pkt.meta);
          }
        }
      }

      let encoderError: Error | null = null;
      let sentVideoDecoderConfig = false;
      let lastLiveDecoderConfig: VideoDecoderConfig | undefined;
      const liveSegmentBuckets = new Map<number, CachedVideoChunk[]>();
      const savedLiveSegments = new Set<number>();

      const videoEncoder = new VideoEncoder({
        output: (chunk, meta) => {
          if (meta?.decoderConfig) {
            lastLiveDecoderConfig = meta.decoderConfig;
          }
          const chunkMeta =
            !sentVideoDecoderConfig && meta?.decoderConfig
              ? { decoderConfig: meta.decoderConfig }
              : undefined;
          if (meta?.decoderConfig) {
            sentVideoDecoderConfig = true;
          }
          if (mp4Muxer) mp4Muxer.addVideoChunk(chunk, chunkMeta);
          if (webmMuxer) webmMuxer.addVideoChunk(chunk, chunkMeta);

          if (attempt.allowSegmentCache) {
            const segIdx = Math.max(
              0,
              Math.floor((chunk.timestamp / 1_000_000 + 1e-5) / PRERENDER_SEGMENT_SEC)
            );
            if (!segCacheHits[segIdx] && !savedLiveSegments.has(segIdx)) {
              let bucket = liveSegmentBuckets.get(segIdx);
              if (!bucket) {
                bucket = [];
                liveSegmentBuckets.set(segIdx, bucket);
              }
              const copy = new Uint8Array(chunk.byteLength);
              chunk.copyTo(copy);
              bucket.push({
                data: copy,
                type: chunk.type,
                timestamp: chunk.timestamp,
                duration: chunk.duration ?? frameDurationUs,
                decoderConfig: meta?.decoderConfig,
              });
              const expectedFrames =
                Math.min(totalFrames, (segIdx + 1) * segFrameCount) - segIdx * segFrameCount;
              if (bucket.length === expectedFrames && bucket[0]?.type === 'key') {
                if (!bucket[0].decoderConfig && lastLiveDecoderConfig) {
                  bucket[0].decoderConfig = lastLiveDecoderConfig;
                }
                savedLiveSegments.add(segIdx);
                liveSegmentBuckets.delete(segIdx);
                prerenderCache.setVideoSegment({
                  segIndex: segIdx,
                  signature: segSignatures[segIdx],
                  codecKey,
                  chunks: bucket,
                });
              }
            }
          }
        },
        error: (err) => {
          encoderError = err instanceof Error ? err : new Error(String(err));
        },
      });

      let cachedStaticFrame: VideoFrame | null = null;
      let windowScanStart = 0;
      let prevStaticSignature = '';
      let prevRenderedTime = -1;
      let lastUiUpdateMs = 0;
      let lastThumbUpdateMs = 0;
      let lastYieldMs = performance.now();
      let liveEncoderHasPending = false;
      const attemptStartMs = performance.now();

      try {
        videoEncoder.configure({
          codec: attempt.attemptVideoCodec,
          width,
          height,
          bitrate,
          bitrateMode: 'variable',
          framerate: fps,
          hardwareAcceleration: attempt.attemptHwAccel,
          latencyMode: settings.quality === 'master' ? 'quality' : 'realtime',
        });

        for (let segIdx = 0; segIdx < totalSegments; segIdx++) {
          if (signal.aborted) {
            throw new DOMException('Render cancelled', 'AbortError');
          }
          if (encoderError) {
            throw encoderError;
          }

          const segFrameStart = segIdx * segFrameCount;
          const segFrameEnd = Math.min(totalFrames, (segIdx + 1) * segFrameCount);
          const cachedSeg = attempt.allowSegmentCache ? segCacheHits[segIdx] : null;

          if (
            cachedSeg &&
            (sentVideoDecoderConfig || Boolean(cachedSeg.chunks[0]?.decoderConfig))
          ) {
            if (liveEncoderHasPending) {
              await videoEncoder.flush();
              liveEncoderHasPending = false;
            }
            for (let ci = 0; ci < cachedSeg.chunks.length; ci++) {
              const c = cachedSeg.chunks[ci];
              const meta =
                !sentVideoDecoderConfig && c.decoderConfig
                  ? { decoderConfig: c.decoderConfig }
                  : undefined;
              if (meta?.decoderConfig) {
                sentVideoDecoderConfig = true;
              }
              if (mp4Muxer) {
                mp4Muxer.addVideoChunkRaw(c.data, c.type, c.timestamp, c.duration, meta);
              }
              if (webmMuxer) {
                webmMuxer.addVideoChunkRaw(c.data, c.type, c.timestamp, meta);
              }
            }

            prevStaticSignature = '';
            prevRenderedTime = -1;
            if (cachedStaticFrame) {
              try {
                cachedStaticFrame.close();
              } catch {
                // ignore
              }
              cachedStaticFrame = null;
            }

            const nowMs = performance.now();
            const isLastSeg = segIdx === totalSegments - 1;
            if (isLastSeg || nowMs - lastUiUpdateMs >= 120) {
              lastUiUpdateMs = nowMs;
              const elapsedMs = nowMs - startTimeMs;
              const attemptElapsedMs = Math.max(1, nowMs - attemptStartMs);
              const fpsSpeed = (segFrameEnd / attemptElapsedMs) * 1000;
              onProgress({
                phase: 'encoding',
                currentFrame: segFrameEnd,
                totalFrames,
                percent: Math.min(95, 10 + Math.round((segFrameEnd / totalFrames) * 85)),
                elapsedMs,
                fpsSpeed,
                realtimeFactor: fpsSpeed / fps,
              });
            }
            if (nowMs - lastYieldMs >= yieldIntervalMs) {
              lastYieldMs = nowMs;
              await yieldToMain();
            }
            continue;
          }

          for (let frameIdx = segFrameStart; frameIdx < segFrameEnd; frameIdx++) {
            if (signal.aborted) {
              throw new DOMException('Render cancelled', 'AbortError');
            }
            if (encoderError) {
              throw encoderError;
            }

            const t = frameIdx / fps;

            const minWindowStart = t - maxClipSpan - 1.0;
            while (
              windowScanStart < sortedRenderClips.length &&
              sortedRenderClips[windowScanStart].startTime + sortedRenderClips[windowScanStart].duration <
                minWindowStart
            ) {
              windowScanStart++;
            }

            const windowRightBound = t + 1.5;
            const frameWindowClips: TimelineClip[] = [];
            for (let i = windowScanStart; i < sortedRenderClips.length; i++) {
              const c = sortedRenderClips[i];
              if (c.startTime > windowRightBound) break;
              if (c.startTime + c.duration >= t - 1.2) {
                frameWindowClips.push(c);
              }
            }

            if (isLargeImageProject) {
              const missingLoads: Array<Promise<void>> = [];
              for (const c of frameWindowClips) {
                if (t >= c.startTime - 0.5 && t <= c.startTime + c.duration + 0.5) {
                  const asset = assetById.get(c.assetId);
                  if (asset?.type === 'image' && !mediaMap.has(asset.id)) {
                    missingLoads.push(loadSingleImageAsset(asset.id));
                  }
                }
              }
              if (missingLoads.length > 0) {
                await Promise.all(missingLoads);
              }
              let prefetched = 0;
              while (nextPrefetchImageIdx < orderedImageAssetIds.length && prefetched < 4) {
                const nextId = orderedImageAssetIds[nextPrefetchImageIdx++];
                if (!mediaMap.has(nextId)) {
                  void loadSingleImageAsset(nextId);
                  prefetched++;
                }
              }
              if (frameIdx % 30 === 0) {
                for (const [assetId, entry] of mediaMap.entries()) {
                  if (assetId.startsWith('mask:')) continue;
                  const lastEnd = lastEndTimeByAssetId.get(assetId);
                  if (
                    lastEnd !== undefined &&
                    lastEnd < t - 2.0 &&
                    typeof ImageBitmap !== 'undefined' &&
                    entry instanceof ImageBitmap
                  ) {
                    entry.close();
                    mediaMap.delete(assetId);
                  }
                }
              }
            }

            let hasActiveVideoClip = false;
            if (videoClips.length > 0) {
              const seekPromises: Array<Promise<void>> = [];
              const activeSeekAssetIds = new Set<string>();
              for (const clip of videoClips) {
                if (t >= clip.startTime && t < clip.startTime + clip.duration) {
                  hasActiveVideoClip = true;
                  activeSeekAssetIds.add(clip.assetId);
                  const videoEl = mediaMap.get(clip.assetId);
                  if (videoEl instanceof HTMLVideoElement) {
                    const clampedLocal = clamp(t - clip.startTime, 0, clip.duration);
                    const effectiveLocal = clip.reversed ? Math.max(0, clip.duration - clampedLocal) : clampedLocal;
                    const mediaTime = clip.sourceOffset + effectiveLocal * clip.speed;
                    seekPromises.push(seekVideoDeterministic(videoEl, mediaTime, seekTolerance));
                  }
                }
              }
              for (const clip of videoClips) {
                if (activeSeekAssetIds.has(clip.assetId)) continue;
                if (t >= clip.startTime - 0.12 && t < clip.startTime) {
                  activeSeekAssetIds.add(clip.assetId);
                  const videoEl = mediaMap.get(clip.assetId);
                  if (videoEl instanceof HTMLVideoElement) {
                    seekPromises.push(seekVideoDeterministic(videoEl, clip.sourceOffset, seekTolerance));
                  }
                }
              }
              if (seekPromises.length > 0) {
                await Promise.all(seekPromises);
              }
            }

            const staticCheck =
              frameIdx > segFrameStart && !hasActiveVideoClip
                ? isStaticFrameAtTime(t, prevRenderedTime, frameWindowClips, assetById, prevStaticSignature, hiddenTracks)
                : { isStatic: false, signature: '' };

            const timestampUs = Math.round(t * 1_000_000);
            let videoFrame: VideoFrame | null = null;

            if (!hasActiveVideoClip && staticCheck.isStatic && cachedStaticFrame) {
              try {
                videoFrame = new VideoFrame(cachedStaticFrame, {
                  timestamp: timestampUs,
                  duration: frameDurationUs,
                });
              } catch {
                videoFrame = null;
              }
            }

            if (!videoFrame) {
              if (hasActiveVideoClip || !staticCheck.isStatic) {
                const cutoutPrepPromises: Array<Promise<void>> = [];
                for (const clip of frameWindowClips) {
                  if (!clip.bgRemovalCutout) continue;
                  const asset = assetById.get(clip.assetId);
                  const el = mediaMap.get(clip.assetId);
                  if (!asset || !el) continue;
                  if (t >= clip.startTime - 0.05 && t <= clip.startTime + clip.duration + 0.05) {
                    const clampedLocal = clamp(t - clip.startTime, 0, clip.duration);
                    const mediaTime =
                      el instanceof HTMLVideoElement && Number.isFinite(el.currentTime)
                        ? el.currentTime
                        : clip.sourceOffset + (clip.reversed ? Math.max(0, clip.duration - clampedLocal) : clampedLocal) * clip.speed;
                    const srcW =
                      el instanceof HTMLVideoElement
                        ? el.videoWidth
                        : el instanceof HTMLImageElement
                        ? el.naturalWidth
                        : el.width;
                    const srcH =
                      el instanceof HTMLVideoElement
                        ? el.videoHeight
                        : el instanceof HTMLImageElement
                        ? el.naturalHeight
                        : el.height;
                    if (srcW > 0 && srcH > 0) {
                      cutoutPrepPromises.push(
                        prepareCutoutMatteForExport({
                          clipKey: `${clip.id}:${asset.id}`,
                          assetId: asset.id,
                          assetType: asset.type === 'compound' ? 'video' : asset.type,
                          source: el,
                          srcW,
                          srcH,
                          mediaTime,
                          cutoutModel: clip.cutoutModel ?? 'auto',
                        })
                      );
                    }
                  }
                }
                if (cutoutPrepPromises.length > 0) {
                  await Promise.all(cutoutPrepPromises);
                }

                renderFrameToContext(ctx, width, height, t, frameWindowClips, assets, mediaMap, {
                  hideSelectionOutline: true,
                  skipVideoSnapshotCache: false,
                  fastExport: settings.quality === 'fast',
                  hiddenTracks,
                  trackOrder,
                });
              }
              videoFrame = new VideoFrame(canvas, {
                timestamp: timestampUs,
                duration: frameDurationUs,
              });
              if (cachedStaticFrame) {
                try {
                  cachedStaticFrame.close();
                } catch {
                  // ignore
                }
                cachedStaticFrame = null;
              }
              if (!hasActiveVideoClip) {
                try {
                  cachedStaticFrame = videoFrame.clone();
                } catch {
                  cachedStaticFrame = null;
                }
              }
            }

            prevStaticSignature = staticCheck.signature;
            prevRenderedTime = t;

            if (encoderError) {
              videoFrame.close();
              throw encoderError;
            }
            if (videoEncoder.state !== 'configured') {
              videoFrame.close();
              throw new Error(`VideoEncoder entered unexpected state: ${videoEncoder.state}`);
            }

            videoEncoder.encode(videoFrame, {
              keyFrame: frameIdx === segFrameStart || frameIdx % keyFrameInterval === 0,
            });
            liveEncoderHasPending = true;
            videoFrame.close();

            if (videoEncoder.encodeQueueSize > highQueueLimit) {
              await waitForEncoderDrain(videoEncoder, lowQueueTarget, signal, () => Boolean(encoderError));
              if (encoderError) throw encoderError;
            }

            const nowMs = performance.now();
            const isLastFrame = frameIdx === totalFrames - 1;
            if (isLastFrame || nowMs - lastUiUpdateMs >= 180) {
              lastUiUpdateMs = nowMs;
              const elapsedMs = nowMs - startTimeMs;
              const attemptElapsedMs = Math.max(1, nowMs - attemptStartMs);
              const fpsSpeed = ((frameIdx + 1) / attemptElapsedMs) * 1000;
              const realtimeFactor = fpsSpeed / fps;

              let previewDataUrl: string | undefined;
              if (
                thumbCtx &&
                settings.quality !== 'fast' &&
                (isLastFrame || nowMs - lastThumbUpdateMs >= 1200)
              ) {
                lastThumbUpdateMs = nowMs;
                thumbCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
                previewDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.5);
              }

              onProgress({
                phase: 'encoding',
                currentFrame: frameIdx + 1,
                totalFrames,
                percent: Math.min(95, 10 + Math.round(((frameIdx + 1) / totalFrames) * 85)),
                elapsedMs,
                fpsSpeed,
                realtimeFactor,
                previewDataUrl,
              });
            }

            if (nowMs - lastYieldMs >= yieldIntervalMs) {
              lastYieldMs = nowMs;
              await yieldToMain();
            }
          }
        }

        if (cachedStaticFrame) {
          try {
            cachedStaticFrame.close();
          } catch {
            // ignore
          }
          cachedStaticFrame = null;
        }

        onProgress({
          phase: 'muxing',
          currentFrame: totalFrames,
          totalFrames,
          percent: 97,
          elapsedMs: performance.now() - startTimeMs,
          fpsSpeed: 0,
          realtimeFactor: 0,
        });

        if (liveEncoderHasPending && videoEncoder.state === 'configured') {
          await videoEncoder.flush();
          liveEncoderHasPending = false;
        }
        if (encoderError) throw encoderError;

        if (attempt.allowSegmentCache) {
          for (const [segIdx, chunks] of liveSegmentBuckets.entries()) {
            if (segCacheHits[segIdx]) continue;
            const expectedFrames = Math.min(totalFrames, (segIdx + 1) * segFrameCount) - segIdx * segFrameCount;
            if (chunks.length === expectedFrames && chunks[0]?.type === 'key') {
              if (!chunks[0].decoderConfig && lastLiveDecoderConfig) {
                chunks[0].decoderConfig = lastLiveDecoderConfig;
              }
              prerenderCache.setVideoSegment({
                segIndex: segIdx,
                signature: segSignatures[segIdx],
                codecKey,
                chunks,
              });
            }
          }
        }
        liveSegmentBuckets.clear();

        if (mp4Muxer) mp4Muxer.finalize();
        if (webmMuxer) webmMuxer.finalize();

        const buffer = attempt.attemptContainer === 'mp4' ? mp4Target!.buffer : webmTarget!.buffer;
        const mimeType = attempt.attemptContainer === 'mp4' ? 'video/mp4' : 'video/webm';
        const blob = new Blob([buffer], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const renderTimeMs = performance.now() - startTimeMs;
        const averageFps = (totalFrames / Math.max(1, renderTimeMs)) * 1000;
        const cleanName = (projectName || 'hbl-videdit-export')
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, '-')
          .replace(/^-|-$/g, '');

        onProgress({
          phase: 'done',
          currentFrame: totalFrames,
          totalFrames,
          percent: 100,
          elapsedMs: renderTimeMs,
          fpsSpeed: averageFps,
          realtimeFactor: averageFps / fps,
        });

        const audioDesc = !attemptHasAudio
          ? 'Silent'
          : attemptAudioMuxerCodec === 'opus'
          ? 'Opus'
          : 'AAC';

        return {
          blob,
          url,
          fileName: `${cleanName || 'hbl-videdit-export'}.${attempt.attemptContainer}`,
          mimeType,
          fileSizeBytes: blob.size,
          renderTimeMs,
          frameCount: totalFrames,
          averageFps,
          realtimeFactor: averageFps / fps,
          codecLabel: `${attempt.attemptLabel} / ${audioDesc} (WebCodecs)`,
        };
      } finally {
        if (cachedStaticFrame) {
          try {
            cachedStaticFrame.close();
          } catch {
            // ignore
          }
          cachedStaticFrame = null;
        }
        try {
          if (videoEncoder.state !== 'closed') videoEncoder.close();
        } catch {
          // ignore
        }
      }
    } catch (attemptErr) {
      if (signal.aborted || (attemptErr instanceof DOMException && attemptErr.name === 'AbortError')) {
        throw attemptErr;
      }
      lastWebCodecsErr = attemptErr;
      // Continue to next resilient WebCodecs profile before ever dropping to MediaRecorder
    }
  }

  throw lastWebCodecsErr instanceof Error ? lastWebCodecsErr : new Error('WebCodecs encoding failed');
  } catch (err) {
    if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    // Final fallback to MediaRecorder if every WebCodecs profile fails
    return renderWithMediaRecorderFallback({
      projectName,
      width,
      height,
      fps,
      bitrate,
      totalDuration,
      totalFrames,
      clips,
      assets,
      hiddenTracks,
      mutedTracks,
      trackOrder,
      signal,
      onProgress,
      startTimeMs,
    });
  } finally {
    activeForegroundExports = Math.max(0, activeForegroundExports - 1);
    window.clearInterval(prepHeartbeat);
    for (const el of mediaMap.values()) {
      if (el instanceof HTMLVideoElement) {
        el.src = '';
        el.load();
      } else if (typeof ImageBitmap !== 'undefined' && el instanceof ImageBitmap) {
        el.close();
      }
    }
    for (const objUrl of exportBlobUrlsToRevoke) {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // ignore
      }
    }
    clearLastVideoFrameCache();
    exportMediaHost?.remove();
  }
}

async function renderWithMediaRecorderFallback(params: {
  projectName: string;
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  totalDuration: number;
  totalFrames: number;
  clips: TimelineClip[];
  assets: MediaAsset[];
  hiddenTracks?: Record<string, boolean>;
  mutedTracks?: Record<string, boolean>;
  trackOrder?: TrackId[];
  signal: AbortSignal;
  onProgress: (progress: RenderProgress) => void;
  startTimeMs: number;
}): Promise<ExportResult> {
  const {
    projectName,
    width,
    height,
    fps,
    bitrate,
    totalDuration,
    totalFrames,
    clips: rawClips,
    assets,
    hiddenTracks,
    mutedTracks,
    trackOrder,
    signal,
    onProgress,
    startTimeMs,
  } = params;
  const clips = expandCompoundClips(rawClips, { hiddenTracks, mutedTracks });

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D unsupported');

  const mediaMap: LoadedMediaMap = new Map();
  const fallbackMediaHost = createExportMediaHost();
  await Promise.all(
    assets.map(async (asset) => {
      if (signal.aborted) return;
      try {
        if (asset.type === 'image') {
          mediaMap.set(asset.id, await loadExportImage(asset.url));
        } else if (asset.type === 'video') {
          mediaMap.set(asset.id, await loadExportVideo(asset.url, fallbackMediaHost, signal));
        }
      } catch (err) {
        if (signal.aborted && err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
      }
    })
  );

  for (const clip of clips) {
    if (isVisualPayloadClip(clip) && clip.maskShape === 'custom' && clip.customMaskId && clip.customMaskDataUrl) {
      const maskKey = `mask:${clip.customMaskId}`;
      if (!mediaMap.has(maskKey)) {
        try {
          mediaMap.set(maskKey, await loadExportImage(clip.customMaskDataUrl));
        } catch {
          // ignore
        }
      }
    }
  }

  const mixedAudio = await decodeAndMixTimelineAudio(
    clips,
    assets,
    totalDuration,
    hiddenTracks,
    mutedTracks,
    48000,
    signal
  ).catch((err) => {
    if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    return null;
  });

  const stream = canvas.captureStream(fps);
  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;

  if (mixedAudio) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtx({ sampleRate: 48000 });
      const dest = audioCtx.createMediaStreamDestination();
      audioSource = audioCtx.createBufferSource();
      audioSource.buffer = mixedAudio;
      audioSource.connect(dest);
      for (const track of dest.stream.getAudioTracks()) {
        stream.addTrack(track);
      }
    } catch {
      if (audioCtx) {
        await audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      audioSource = null;
    }
  }

  const preferredMime =
    [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ].find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ?? '';

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      ...(preferredMime ? { mimeType: preferredMime } : {}),
      videoBitsPerSecond: bitrate,
    });
  } catch {
    recorder = new MediaRecorder(stream);
  }

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  let recorderErr: Error | null = null;
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => {
      const err = new Error('MediaRecorder failed during fallback export');
      recorderErr = err;
      reject(err);
    };
  });

  try {
    if (audioCtx && audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }
    recorder.start(250);
    if (audioSource) {
      audioSource.start(0);
    }

    const assetByIdFallback = new Map(assets.map((a) => [a.id, a]));
    const videoClipsFallback = clips.filter(
      (c) =>
        isVisualPayloadClip(c) &&
        !hiddenTracks?.[c.track] &&
        assetByIdFallback.get(c.assetId)?.type === 'video'
    );

    const startClock = performance.now();
    let frame = 0;

    while (true) {
      if (signal.aborted) {
        if (recorder.state !== 'inactive') recorder.stop();
        throw new DOMException('Render cancelled', 'AbortError');
      }
      if (recorderErr) throw recorderErr;
      const elapsedSec = (performance.now() - startClock) / 1000;
      if (elapsedSec >= totalDuration) break;

      if (videoClipsFallback.length > 0) {
        const seeks: Array<Promise<void>> = [];
        for (const clip of videoClipsFallback) {
          if (elapsedSec >= clip.startTime && elapsedSec < clip.startTime + clip.duration) {
            const videoEl = mediaMap.get(clip.assetId);
            if (videoEl instanceof HTMLVideoElement) {
              const clampedLocal = clamp(elapsedSec - clip.startTime, 0, clip.duration);
              const effectiveLocal = clip.reversed ? Math.max(0, clip.duration - clampedLocal) : clampedLocal;
              const mediaTime = clip.sourceOffset + effectiveLocal * clip.speed;
              seeks.push(seekVideoDeterministic(videoEl, mediaTime, 0.025));
            }
          }
        }
        if (seeks.length > 0) {
          await Promise.all(seeks);
        }
      }

      const realtimeCutoutPromises: Array<Promise<void>> = [];
      for (const clip of clips) {
        if (!clip.bgRemovalCutout) continue;
        if (elapsedSec < clip.startTime || elapsedSec >= clip.startTime + clip.duration) continue;
        const asset = assets.find((a) => a.id === clip.assetId);
        const el = mediaMap.get(clip.assetId);
        if (!asset || !el) continue;
        const mediaTime =
          el instanceof HTMLVideoElement && Number.isFinite(el.currentTime)
            ? el.currentTime
            : clip.sourceOffset + (clip.reversed ? Math.max(0, clip.duration - clamp(elapsedSec - clip.startTime, 0, clip.duration)) : (elapsedSec - clip.startTime)) * clip.speed;
        const srcW =
          el instanceof HTMLVideoElement
            ? el.videoWidth
            : el instanceof HTMLImageElement
            ? el.naturalWidth
            : el.width;
        const srcH =
          el instanceof HTMLVideoElement
            ? el.videoHeight
            : el instanceof HTMLImageElement
            ? el.naturalHeight
            : el.height;
        if (srcW > 0 && srcH > 0) {
          realtimeCutoutPromises.push(
            prepareCutoutMatteForExport({
              clipKey: `${clip.id}:${asset.id}`,
              assetId: asset.id,
              assetType: asset.type === 'compound' ? 'video' : asset.type,
              source: el,
              srcW,
              srcH,
              mediaTime,
              cutoutModel: clip.cutoutModel ?? 'auto',
            })
          );
        }
      }
      if (realtimeCutoutPromises.length > 0) {
        await Promise.all(realtimeCutoutPromises);
      }

      renderFrameToContext(ctx, width, height, elapsedSec, clips, assets, mediaMap, {
        hideSelectionOutline: true,
        fastExport: true,
        hiddenTracks,
        trackOrder,
      });
      frame++;
      const actualFps = elapsedSec > 0.2 ? frame / elapsedSec : fps;
      onProgress({
        phase: 'encoding',
        currentFrame: Math.min(totalFrames, frame),
        totalFrames,
        percent: Math.min(96, Math.round((elapsedSec / totalDuration) * 96)),
        elapsedMs: performance.now() - startTimeMs,
        fpsSpeed: actualFps,
        realtimeFactor: actualFps / fps,
      });

      await new Promise((r) => setTimeout(r, Math.max(8, Math.round(1000 / fps))));
    }

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    await stopped;

    const blob = new Blob(chunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const renderTimeMs = performance.now() - startTimeMs;
    const avgFps = (frame / Math.max(1, renderTimeMs)) * 1000;
    const cleanName = (projectName || 'hbl-videdit-export')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-|-$/g, '');

    return {
      blob,
      url,
      fileName: `${cleanName || 'hbl-videdit-export'}.webm`,
      mimeType: 'video/webm',
      fileSizeBytes: blob.size,
      renderTimeMs,
      frameCount: frame,
      averageFps: avgFps,
      realtimeFactor: avgFps / fps,
      codecLabel: mixedAudio
        ? 'WebM + Opus Audio (MediaRecorder Fallback)'
        : 'WebM (MediaRecorder Fallback)',
    };
  } finally {
    for (const el of mediaMap.values()) {
      if (el instanceof HTMLVideoElement) {
        el.src = '';
        el.load();
      }
    }
    fallbackMediaHost?.remove();
    try {
      audioSource?.stop();
    } catch {
      // ignore
    }
    if (audioCtx) {
      await audioCtx.close().catch(() => {});
    }
  }
}

export async function prerenderProjectInBackground(params: {
  aspectRatio: AspectRatio;
  fps: number;
  clips: TimelineClip[];
  assets: MediaAsset[];
  hiddenTracks?: Record<string, boolean>;
  mutedTracks?: Record<string, boolean>;
  trackOrder?: TrackId[];
  signal: AbortSignal;
}): Promise<void> {
  const {
    aspectRatio,
    fps,
    clips: rawClips,
    assets,
    hiddenTracks,
    mutedTracks,
    trackOrder,
    signal,
  } = params;

  const totalDuration = rawClips.reduce((max, c) => Math.max(max, c.startTime + c.duration), 0);
  if (totalDuration <= 0 || signal.aborted || activeForegroundExports > 0) return;
  const clips = expandCompoundClips(rawClips, { hiddenTracks, mutedTracks });

  const profile = prerenderCache.getProfile();
  if (profile.quality === 'master') return;

  const { width, height } = computeExportDimensions(aspectRatio, profile.resolution);
  const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));
  const bitrate = getExportBitrate(profile.resolution, profile.quality);

  const [caps] = await Promise.all([
    probeEncoderCapabilities(
      width,
      height,
      fps,
      bitrate,
      profile.quality,
      profile.encoderModel
    ),
    prerenderCache.hydrateFromDisk(),
  ]);
  if (signal.aborted || !caps.webCodecsSupported || activeForegroundExports > 0) return;

  const assetById = new Map(assets.map((a) => [a.id, a]));
  const hasAudibleClips = clips.some((c) => {
    if (hiddenTracks?.[c.track] || mutedTracks?.[c.track]) return false;
    if (c.muted || c.volume <= 0 || c.duration <= 0) return false;
    const asset = assetById.get(c.assetId);
    return Boolean(asset && (asset.type === 'audio' || asset.type === 'video'));
  });

  let container: 'mp4' | 'webm' = profile.format;
  if (container === 'mp4' && !caps.mp4VideoCodec && caps.webmVideoCodec) {
    container = 'webm';
  } else if (container === 'webm' && !caps.webmVideoCodec && caps.mp4VideoCodec) {
    container = 'mp4';
  }
  if (
    hasAudibleClips &&
    container === 'mp4' &&
    !caps.mp4AudioCodec &&
    caps.webmVideoCodec &&
    caps.webmAudioCodec
  ) {
    container = 'webm';
  }

  const videoCodec = container === 'mp4' ? caps.mp4VideoCodec : caps.webmVideoCodec;
  if (!videoCodec) return;
  const videoHardwareAccel =
    container === 'mp4' ? caps.mp4HardwareAccel : caps.webmHardwareAccel;

  const codecKey = computeCodecKey({
    container,
    videoCodec,
    width,
    height,
    fps,
    quality: profile.quality,
    bitrate,
  });

  // 1. Pre-mix & pre-encode timeline audio in background if not already cached
  const targetAudioSampleRate =
    container === 'mp4' ? caps.mp4AudioSampleRate : caps.webmAudioSampleRate;
  const primaryAudioCodec =
    container === 'mp4'
      ? caps.mp4AudioCodec ?? (caps.webmAudioCodec ? 'opus' : null)
      : caps.webmAudioCodec;

  if (hasAudibleClips && primaryAudioCodec && !signal.aborted) {
    const audioSig = computeAudioMixSignature({
      clips,
      assetById,
      totalDuration,
      hiddenTracks,
      mutedTracks,
      sampleRate: targetAudioSampleRate,
      audioCodec: primaryAudioCodec,
    });
    if (!prerenderCache.getAudioMix(audioSig)) {
      try {
        const mixed = await decodeAndMixTimelineAudio(
          clips,
          assets,
          totalDuration,
          hiddenTracks,
          mutedTracks,
          targetAudioSampleRate,
          signal
        );
        if (signal.aborted) return;
        if (mixed) {
          let packets: EncodedAudioPacket[] = [];
          let muxerCodec: 'aac' | 'opus' | null = null;
          let finalRate = targetAudioSampleRate;

          if (container === 'mp4' && caps.mp4AudioCodec && caps.mp4AudioMuxerCodec) {
            try {
              packets = await encodeMixedAudioPackets(
                mixed,
                caps.mp4AudioCodec,
                caps.mp4AudioSampleRate,
                signal
              );
              if (packets.length > 0) {
                muxerCodec = caps.mp4AudioMuxerCodec;
                finalRate = caps.mp4AudioSampleRate;
              }
            } catch {
              packets = [];
            }
            if (packets.length === 0 && caps.mp4AudioMuxerCodec !== 'opus' && caps.webmAudioCodec) {
              const opusAudio =
                mixed.sampleRate === 48000
                  ? mixed
                  : await decodeAndMixTimelineAudio(clips, assets, totalDuration, hiddenTracks, mutedTracks, 48000, signal);
              if (opusAudio && !signal.aborted) {
                packets = await encodeMixedAudioPackets(opusAudio, 'opus', 48000, signal);
                if (packets.length > 0) {
                  muxerCodec = 'opus';
                  finalRate = 48000;
                }
              }
            }
          } else if (container === 'webm' && caps.webmAudioCodec) {
            packets = await encodeMixedAudioPackets(
              mixed,
              caps.webmAudioCodec,
              caps.webmAudioSampleRate,
              signal
            );
            if (packets.length > 0) {
              muxerCodec = 'opus';
              finalRate = caps.webmAudioSampleRate;
            }
          }

          if (!signal.aborted && packets.length > 0 && muxerCodec) {
            const serialized: CachedAudioPacket[] = packets.map((pkt) => {
              const data = new Uint8Array(pkt.chunk.byteLength);
              pkt.chunk.copyTo(data);
              return {
                data,
                type: pkt.chunk.type,
                timestamp: pkt.chunk.timestamp,
                duration: pkt.chunk.duration ?? 0,
                decoderConfig: pkt.meta?.decoderConfig,
              };
            });
            prerenderCache.setAudioMix({
              signature: audioSig,
              muxerCodec,
              sampleRate: finalRate,
              packets: serialized,
            });
          }
        }
      } catch {
        // ignore background audio error
      }
    }
  }

  if (signal.aborted) return;

  // 2. Identify uncached 2-second GOP segments
  const sortedRenderClips = [...clips]
    .filter((c) => !isAudioTrack(c.track) && !hiddenTracks?.[c.track])
    .sort((a, b) => a.startTime - b.startTime);
  const visibleV1Clips = sortedRenderClips.filter((c) => isVisualPayloadClip(c));

  const segFrameCount = PRERENDER_SEGMENT_SEC * fps;
  const totalSegments = Math.max(1, Math.ceil(totalFrames / segFrameCount));
  const pendingSegs: Array<{ segIdx: number; frameStart: number; frameEnd: number; sig: string }> = [];

  for (let segIdx = 0; segIdx < totalSegments; segIdx++) {
    const frameStart = segIdx * segFrameCount;
    const frameEnd = Math.min(totalFrames, (segIdx + 1) * segFrameCount);
    const sig = computeSegmentSignature({
      segStart: frameStart / fps,
      segEnd: frameEnd / fps,
      totalDuration,
      aspectRatio,
      width,
      height,
      fps,
      clips: sortedRenderClips,
      assetById,
      hiddenTracks,
      trackOrder,
    });
    if (!prerenderCache.hasMatchingVideoSegment(segIdx, sig, codecKey)) {
      pendingSegs.push({ segIdx, frameStart, frameEnd, sig });
    }
  }

  if (pendingSegs.length === 0 || signal.aborted) return;

  // Determine assets needed for uncached segments only
  const neededClips = visibleV1Clips.filter((c) => {
    const cEnd = c.startTime + c.duration;
    return pendingSegs.some(
      (s) => cEnd >= s.frameStart / fps - 1.5 && c.startTime <= s.frameEnd / fps + 1.5
    );
  });

  const maxAssetScale = new Map<string, number>();
  for (const c of neededClips) {
    const prev = maxAssetScale.get(c.assetId) ?? 1;
    const kb = c.kenBurns !== 'none' ? 1.15 : 1;
    const kfMaxScale = (c.keyframes ?? []).reduce((m, kf) => Math.max(m, kf.scale), c.scale);
    const pzMaxScale =
      c.kenBurns === 'pan-zoom'
        ? Math.max(c.panZoomStartScale ?? 100, c.panZoomEndScale ?? 122)
        : 100;
    const effectiveScale = Math.max((kfMaxScale / 100) * kb, pzMaxScale / 100);
    maxAssetScale.set(c.assetId, Math.max(prev, effectiveScale));
  }

  const mediaMap: LoadedMediaMap = new Map();
  const seenIds = new Set<string>();
  const videoAssetsToLoad: MediaAsset[] = [];
  const imageIdsToLoad: string[] = [];
  for (const c of neededClips) {
    const asset = assetById.get(c.assetId);
    if (!asset || seenIds.has(asset.id)) continue;
    seenIds.add(asset.id);
    if (asset.type === 'image') imageIdsToLoad.push(asset.id);
    else if (asset.type === 'video') videoAssetsToLoad.push(asset);
  }

  const bgMediaHost = videoAssetsToLoad.length > 0 ? createExportMediaHost() : null;
  const frameDurationUs = Math.round((1 / fps) * 1_000_000);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx =
    canvas.getContext('2d', { alpha: false, desynchronized: true }) ??
    canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    bgMediaHost?.remove();
    return;
  }

  let activeChunks: CachedVideoChunk[] = [];
  let lastSessionDecoderConfig: VideoDecoderConfig | undefined;
  let bgError: Error | null = null;

  const bgEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig) {
        lastSessionDecoderConfig = meta.decoderConfig;
      }
      const copy = new Uint8Array(chunk.byteLength);
      chunk.copyTo(copy);
      activeChunks.push({
        data: copy,
        type: chunk.type,
        timestamp: chunk.timestamp,
        duration: chunk.duration ?? frameDurationUs,
        decoderConfig:
          activeChunks.length === 0
            ? meta?.decoderConfig ?? lastSessionDecoderConfig
            : meta?.decoderConfig,
      });
    },
    error: (err) => {
      bgError = err;
    },
  });

  let cachedStaticFrame: VideoFrame | null = null;

  try {
    bgEncoder.configure({
      codec: videoCodec,
      width,
      height,
      bitrate,
      bitrateMode: 'variable',
      framerate: fps,
      hardwareAcceleration: videoHardwareAccel,
      latencyMode: 'realtime',
    });

    // Preload masks
    for (const clip of neededClips) {
      if (signal.aborted) return;
      if (clip.maskShape === 'custom' && clip.customMaskId && clip.customMaskDataUrl) {
        const maskKey = `mask:${clip.customMaskId}`;
        if (!mediaMap.has(maskKey)) {
          try {
            mediaMap.set(maskKey, await loadExportImage(clip.customMaskDataUrl));
          } catch {
            // ignore
          }
        }
      }
    }

    // Preload videos gently
    for (const vAsset of videoAssetsToLoad) {
      if (signal.aborted) return;
      try {
        const vid = await loadExportVideo(vAsset.url, bgMediaHost, signal);
        vid.pause();
        mediaMap.set(vAsset.id, vid);
      } catch {
        // ignore
      }
    }

    // Preload images in fast non-blocking batches (10 at a time)
    for (let i = 0; i < imageIdsToLoad.length; i += 10) {
      if (signal.aborted) return;
      await Promise.all(
        imageIdsToLoad.slice(i, i + 10).map(async (id) => {
          const asset = assetById.get(id);
          if (!asset) return;
          try {
            const img = await loadExportImage(asset.url);
            const scaled = await preScaleBitmapForExport(
              img,
              width,
              height,
              maxAssetScale.get(id) ?? 1,
              profile.quality === 'fast' ? 'low' : 'medium'
            );
            mediaMap.set(id, scaled);
          } catch {
            // ignore
          }
        })
      );
      await yieldToMain();
    }

    const seekTolerance = Math.min(0.016, 0.48 / fps);

    for (const seg of pendingSegs) {
      if (signal.aborted || bgError || activeForegroundExports > 0) break;

      activeChunks = [];
      let prevStaticSignature = '';
      let prevRenderedTime = -1;
      if (cachedStaticFrame) {
        try {
          cachedStaticFrame.close();
        } catch {
          // ignore
        }
        cachedStaticFrame = null;
      }

      for (let frameIdx = seg.frameStart; frameIdx < seg.frameEnd; frameIdx++) {
        if (signal.aborted || bgError || activeForegroundExports > 0) break;
        const t = frameIdx / fps;
        const frameWindowClips = sortedRenderClips.filter(
          (c) => c.startTime <= t + 1.5 && c.startTime + c.duration >= t - 1.2
        );

        let hasActiveVideoClip = false;
        const seekPromises: Array<Promise<void>> = [];
        const seekSeen = new Set<string>();
        for (const clip of frameWindowClips) {
          const asset = assetById.get(clip.assetId);
          if (asset?.type !== 'video') continue;
          if (t >= clip.startTime && t < clip.startTime + clip.duration) {
            hasActiveVideoClip = true;
            if (!seekSeen.has(clip.assetId)) {
              seekSeen.add(clip.assetId);
              const videoEl = mediaMap.get(clip.assetId);
              if (videoEl instanceof HTMLVideoElement) {
                const clampedLocal = clamp(t - clip.startTime, 0, clip.duration);
                const effectiveLocal = clip.reversed ? Math.max(0, clip.duration - clampedLocal) : clampedLocal;
                const mediaTime = clip.sourceOffset + effectiveLocal * clip.speed;
                seekPromises.push(seekVideoDeterministic(videoEl, mediaTime, seekTolerance));
              }
            }
          }
        }
        if (seekPromises.length > 0) {
          await Promise.all(seekPromises);
        }
        if (signal.aborted || activeForegroundExports > 0) break;

        const staticCheck =
          frameIdx > seg.frameStart && !hasActiveVideoClip
            ? isStaticFrameAtTime(t, prevRenderedTime, frameWindowClips, assetById, prevStaticSignature, hiddenTracks)
            : { isStatic: false, signature: '' };

        const timestampUs = Math.round(t * 1_000_000);
        let videoFrame: VideoFrame | null = null;

        if (!hasActiveVideoClip && staticCheck.isStatic && cachedStaticFrame) {
          try {
            videoFrame = new VideoFrame(cachedStaticFrame, {
              timestamp: timestampUs,
              duration: frameDurationUs,
            });
          } catch {
            videoFrame = null;
          }
        }

        if (!videoFrame) {
          if (hasActiveVideoClip || !staticCheck.isStatic) {
            for (const clip of frameWindowClips) {
              if (!clip.bgRemovalCutout) continue;
              const asset = assetById.get(clip.assetId);
              const el = mediaMap.get(clip.assetId);
              if (!asset || !el) continue;
              if (t >= clip.startTime - 0.05 && t <= clip.startTime + clip.duration + 0.05) {
                const clampedLocal = clamp(t - clip.startTime, 0, clip.duration);
                const mediaTime =
                  el instanceof HTMLVideoElement && Number.isFinite(el.currentTime)
                    ? el.currentTime
                    : clip.sourceOffset + (clip.reversed ? Math.max(0, clip.duration - clampedLocal) : clampedLocal) * clip.speed;
                const srcW =
                  el instanceof HTMLVideoElement
                    ? el.videoWidth
                    : el instanceof HTMLImageElement
                    ? el.naturalWidth
                    : el.width;
                const srcH =
                  el instanceof HTMLVideoElement
                    ? el.videoHeight
                    : el instanceof HTMLImageElement
                    ? el.naturalHeight
                    : el.height;
                if (srcW > 0 && srcH > 0) {
                  await prepareCutoutMatteForExport({
                    clipKey: `${clip.id}:${asset.id}`,
                    assetId: asset.id,
                    assetType: asset.type === 'compound' ? 'video' : asset.type,
                    source: el,
                    srcW,
                    srcH,
                    mediaTime,
                    cutoutModel: clip.cutoutModel ?? 'auto',
                  });
                }
              }
            }
            if (signal.aborted || activeForegroundExports > 0) break;
            renderFrameToContext(ctx, width, height, t, frameWindowClips, assets, mediaMap, {
              hideSelectionOutline: true,
              skipVideoSnapshotCache: true,
              fastExport: profile.quality === 'fast',
              hiddenTracks,
              trackOrder,
            });
          }
          videoFrame = new VideoFrame(canvas, {
            timestamp: timestampUs,
            duration: frameDurationUs,
          });
          if (cachedStaticFrame) {
            try {
              cachedStaticFrame.close();
            } catch {
              // ignore
            }
            cachedStaticFrame = null;
          }
          if (!hasActiveVideoClip) {
            try {
              cachedStaticFrame = videoFrame.clone();
            } catch {
              cachedStaticFrame = null;
            }
          }
        }

        prevStaticSignature = staticCheck.signature;
        prevRenderedTime = t;

        bgEncoder.encode(videoFrame, {
          keyFrame: frameIdx === seg.frameStart,
        });
        videoFrame.close();

        if (bgEncoder.encodeQueueSize > 12) {
          await waitForEncoderDrain(
            bgEncoder,
            4,
            signal,
            () => Boolean(bgError) || activeForegroundExports > 0
          );
        }
        if (frameIdx % 20 === 0) {
          await yieldToMain();
        }
      }

      if (signal.aborted || bgError || activeForegroundExports > 0) break;

      await bgEncoder.flush();
      const expectedFrames = seg.frameEnd - seg.frameStart;
      if (
        !signal.aborted &&
        !bgError &&
        activeChunks.length === expectedFrames &&
        activeChunks[0]?.type === 'key'
      ) {
        if (!activeChunks[0].decoderConfig && lastSessionDecoderConfig) {
          activeChunks[0].decoderConfig = lastSessionDecoderConfig;
        }
        prerenderCache.setVideoSegment({
          segIndex: seg.segIdx,
          signature: seg.sig,
          codecKey,
          chunks: activeChunks,
        });
      }

      // Yield cleanly between background GOPs so UI stays responsive while caching rapidly
      await yieldToMain();
    }
  } catch {
    // ignore background pre-render errors
  } finally {
    if (cachedStaticFrame) {
      try {
        cachedStaticFrame.close();
      } catch {
        // ignore
      }
    }
    try {
      if (bgEncoder.state !== 'closed') bgEncoder.close();
    } catch {
      // ignore
    }
    for (const el of mediaMap.values()) {
      if (el instanceof HTMLVideoElement) {
        el.src = '';
        el.load();
      } else if (typeof ImageBitmap !== 'undefined' && el instanceof ImageBitmap) {
        el.close();
      }
    }
    bgMediaHost?.remove();
  }
}

