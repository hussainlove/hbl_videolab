import {
  MediaAsset,
  TimelineClip,
  TimelineMarker,
  TrackSettingsMap,
} from '../types/editor';
import { connectAudioEqChain } from './audioEq';
import { clamp } from './time';

/** Formats seconds into YouTube chapter timestamp (`0:00`, `12:34`, `1:05:22`). */
export function formatChapterTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${ss}`;
  }
  return `${mins}:${ss}`;
}

/**
 * Generates clean YouTube-compliant chapter lines from timeline markers.
 * Ensures a `0:00` opening chapter, sorts chronologically, and skips duplicate seconds.
 */
export function formatYouTubeChapters(
  markers: ReadonlyArray<TimelineMarker>,
  totalDuration = 0
): string {
  const sorted = markers
    .filter((m) => Number.isFinite(m.time) && m.time >= 0 && (totalDuration <= 0 || m.time < totalDuration))
    .slice()
    .sort((a, b) => a.time - b.time);

  const lines: string[] = [];
  const seenSeconds = new Set<number>();

  if (sorted.length === 0 || Math.floor(sorted[0].time) > 0) {
    lines.push('0:00 Intro');
    seenSeconds.add(0);
  }

  for (const m of sorted) {
    const sec = Math.floor(m.time);
    if (seenSeconds.has(sec)) continue;
    seenSeconds.add(sec);
    const label = (m.label || 'Chapter').replace(/[\r\n]+/g, ' ').trim() || 'Chapter';
    lines.push(`${formatChapterTimestamp(sec)} ${label}`);
  }

  return lines.join('\n');
}

function formatSrtTime(seconds: number): string {
  const safeMs = Math.max(0, Math.round(seconds * 1000));
  const hrs = Math.floor(safeMs / 3600000);
  const mins = Math.floor((safeMs % 3600000) / 60000);
  const secs = Math.floor((safeMs % 60000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Builds a spec-compliant `.SRT` subtitle string from all caption clips on the timeline.
 */
export function buildSrtFromTimelineClips(
  clips: ReadonlyArray<TimelineClip>
): { srt: string; cueCount: number } {
  const cues = clips
    .filter((c) => c.textConfig?.isCaption && (c.textConfig.text || '').trim().length > 0)
    .slice()
    .sort((a, b) => a.startTime - b.startTime);

  if (cues.length === 0) return { srt: '', cueCount: 0 };

  const blocks = cues.map((c, idx) => {
    const start = formatSrtTime(c.startTime);
    const end = formatSrtTime(c.startTime + Math.max(0.1, c.duration));
    const text = (c.textConfig?.text || '').trim();
    return `${idx + 1}\n${start} --> ${end}\n${text}`;
  });

  return { srt: blocks.join('\n\n') + '\n', cueCount: cues.length };
}

/**
 * Encodes an interleaved 16-bit PCM stereo/mono WAV `ArrayBuffer` from channel Float32 arrays.
 */
export function encodePcmChannelsToWavBuffer(
  channels: ReadonlyArray<Float32Array>,
  sampleRate: number
): ArrayBuffer {
  const numChannels = Math.max(1, Math.min(2, channels.length));
  const numFrames = channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = clamp(channels[ch][i] ?? 0, -1, 1);
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return buffer;
}

/**
 * Renders the full timeline audio mix (honoring volume, mute, fades, EQ presets,
 * track visibility/mute, speed, and reverse) into a 48kHz stereo 16-bit `.WAV` Blob.
 */
export async function renderTimelineAudioWavBlob(
  clips: ReadonlyArray<TimelineClip>,
  assets: ReadonlyArray<MediaAsset>,
  totalDuration: number,
  trackSettings?: TrackSettingsMap,
  sampleRate = 48000
): Promise<Blob> {
  const safeDur = Math.max(0.5, totalDuration);
  const frameCount = Math.ceil(safeDur * sampleRate);
  const offlineCtx = new OfflineAudioContext(2, frameCount, sampleRate);
  const assetById = new Map(assets.map((a) => [a.id, a]));

  const isTrackAudible = (trackId: string): boolean => {
    const ctrl = trackSettings?.[trackId];
    return !ctrl?.hidden && !ctrl?.muted;
  };

  const audibleClips = clips.filter((c) => {
    if (c.muted || c.volume <= 0 || !isTrackAudible(c.track)) return false;
    const asset = assetById.get(c.assetId);
    if (!asset?.url) return false;
    return c.track.startsWith('audio') || asset.type === 'video';
  });

  const decodedCache = new Map<string, AudioBuffer>();
  for (const clip of audibleClips) {
    if (decodedCache.has(clip.assetId)) continue;
    const asset = assetById.get(clip.assetId);
    if (!asset?.url) continue;
    try {
      const resp = await fetch(asset.url);
      if (!resp.ok) continue;
      const arr = await resp.arrayBuffer();
      const buf = await offlineCtx.decodeAudioData(arr);
      decodedCache.set(clip.assetId, buf);
    } catch {
      // Skip undecodable or silent video assets cleanly
    }
  }

  for (const clip of audibleClips) {
    const buf = decodedCache.get(clip.assetId);
    if (!buf) continue;
    let sourceBuf = buf;
    if (clip.reversed) {
      const rev = offlineCtx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const src = buf.getChannelData(ch);
        const dst = rev.getChannelData(ch);
        for (let i = 0, len = src.length; i < len; i++) {
          dst[i] = src[len - 1 - i];
        }
      }
      sourceBuf = rev;
    }

    const source = offlineCtx.createBufferSource();
    source.buffer = sourceBuf;
    const safeSpeed = clamp(clip.speed, 0.25, 4);
    source.playbackRate.value = safeSpeed;

    const gain = offlineCtx.createGain();
    const baseVol = clamp(clip.volume / 100, 0, 2);
    const startTime = Math.max(0, clip.startTime);
    const endTime = Math.min(safeDur, clip.startTime + clip.duration);
    if (endTime <= startTime) continue;

    const fadeIn = Math.min(Math.max(0, clip.fadeIn), clip.duration * 0.45);
    const fadeOut = Math.min(Math.max(0, clip.fadeOut), clip.duration * 0.45);

    if (fadeIn > 0) {
      gain.gain.setValueAtTime(0, startTime);
      gain.gain.linearRampToValueAtTime(baseVol, startTime + fadeIn);
    } else {
      gain.gain.setValueAtTime(baseVol, startTime);
    }
    if (fadeOut > 0) {
      const fadeOutStart = Math.max(startTime + fadeIn, endTime - fadeOut);
      gain.gain.setValueAtTime(baseVol, fadeOutStart);
      gain.gain.linearRampToValueAtTime(0, endTime);
    }

    source.connect(gain);
    connectAudioEqChain(offlineCtx, gain, offlineCtx.destination, clip.audioEqPreset);

    const srcOffset = clamp(clip.sourceOffset, 0, Math.max(0, sourceBuf.duration - 0.02));
    const maxPlayable = Math.max(0.02, (sourceBuf.duration - srcOffset) / safeSpeed);
    const playDur = Math.min(endTime - startTime, maxPlayable);
    try {
      source.start(startTime, srcOffset, playDur * safeSpeed);
    } catch {
      // ignore out-of-range starts
    }
  }

  const rendered = await offlineCtx.startRendering();
  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
  const wavBuffer = encodePcmChannelsToWavBuffer([left, right], rendered.sampleRate);
  return new Blob([wavBuffer], { type: 'audio/wav' });
}

/** Triggers a clean browser file download for text or Blob outputs. */
export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Trims and time-shifts timeline clips to `[rangeStart, rangeEnd]` starting at `0s`
 * so both video export and audio/subtitle export can render just the marked In/Out work area.
 */
export function sliceClipsToWorkArea(
  clips: ReadonlyArray<TimelineClip>,
  rangeStart: number,
  rangeEnd: number
): { clips: TimelineClip[]; duration: number } {
  const start = Math.max(0, rangeStart);
  const end = Math.max(start, rangeEnd);
  if (end - start < 0.05) {
    return { clips: [], duration: 0 };
  }

  const sliced: TimelineClip[] = [];
  for (const c of clips) {
    const cStart = c.startTime;
    const cEnd = c.startTime + c.duration;
    if (cEnd <= start + 0.005 || cStart >= end - 0.005) continue;

    const visStart = Math.max(cStart, start);
    const visEnd = Math.min(cEnd, end);
    const newStart = Number((visStart - start).toFixed(3));
    const newDur = Number((visEnd - visStart).toFixed(3));
    if (newDur < 0.04) continue;

    const trimHead = Math.max(0, visStart - cStart);
    const trimTail = Math.max(0, cEnd - visEnd);
    const speed = c.speed || 1;
    sliced.push({
      ...c,
      startTime: newStart,
      duration: newDur,
      sourceOffset: Number((c.sourceOffset + trimHead * speed).toFixed(3)),
      fadeIn: trimHead > 0.02 ? 0 : Math.min(c.fadeIn, newDur * 0.45),
      fadeOut: trimTail > 0.02 ? 0 : Math.min(c.fadeOut, newDur * 0.45),
    });
  }

  return {
    clips: sliced,
    duration: Number((end - start).toFixed(3)),
  };
}

