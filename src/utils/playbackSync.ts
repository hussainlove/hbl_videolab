import { clamp } from './time';

export interface VideoReadySnapshot {
  readyState: number;
  seeking: boolean;
  ended: boolean;
}

export interface VideoSyncInput {
  targetVideoTime: number;
  currentVideoTime: number;
  baseSpeed: number;
  paused: boolean;
  seeking: boolean;
  nowPerf: number;
  lastCorrectiveSeekPerf: number;
}

export type VideoSyncAction =
  | { kind: 'none' }
  | { kind: 'seek-and-lock'; targetTime: number; rate: number }
  | { kind: 'set-rate'; rate: number };

/**
 * Treat both unbuffered frames (`readyState < 2`) AND active seeks (`seeking === true`)
 * as temporarily not-ready so the playhead doesn't race across black seeking frames.
 */
export function isVideoElementBufferingOrSeeking(state: VideoReadySnapshot): boolean {
  if (state.ended) return false;
  return state.readyState < 2 || state.seeking;
}

/**
 * Should we call `el.load()` on an HTMLVideoElement?
 * Calling `el.load()` repeatedly while `networkState === 2` (NETWORK_LOADING) resets
 * browser buffering and induces perpetual black flashes.
 */
export function shouldTriggerVideoLoad(readyState: number, networkState: number): boolean {
  const NETWORK_LOADING = 2;
  return readyState === 0 && networkState !== NETWORK_LOADING;
}

/**
 * Only run warm-unlock on idle/queued `<video>` elements that are NOT currently active
 * at playback start, preventing `.then(() => el.pause())` races with active playback.
 */
export function shouldUnlockIdleVideo(params: {
  isAlreadyUnlocked: boolean;
  paused: boolean;
  isCurrentlyActive: boolean;
}): boolean {
  if (params.isAlreadyUnlocked || !params.paused) return false;
  return !params.isCurrentlyActive;
}

/**
 * Resolve rate adjustment vs corrective hard seek for an already-playing `<video>`.
 * Avoids backward/choppy corrective seeks that replay/repeat audio during UI or canvas hitches:
 * only triggers a hard seek if drift exceeds 1.25s (with a 2200ms cooldown), preferring gentle
 * playbackRate nudges in between and ignoring minor jitter below 180ms.
 */
export function resolveVideoSyncAction(input: VideoSyncInput): VideoSyncAction {
  const baseRate = clamp(input.baseSpeed, 0.25, 4);
  if (input.paused || input.seeking) {
    return { kind: 'none' };
  }

  const drift = input.targetVideoTime - input.currentVideoTime;
  const absDrift = Math.abs(drift);

  if (absDrift > 1.25 && input.nowPerf - input.lastCorrectiveSeekPerf > 2200) {
    return {
      kind: 'seek-and-lock',
      targetTime: input.targetVideoTime,
      rate: baseRate,
    };
  }

  if (absDrift > 0.18) {
    const nudge = clamp(1 + drift * 0.2, 0.97, 1.03);
    const desiredRate = clamp(baseRate * nudge, 0.25, 4);
    return { kind: 'set-rate', rate: desiredRate };
  }

  return { kind: 'set-rate', rate: baseRate };
}

export interface ClockStepInput {
  playhead: number;
  dt: number;
  nowPerf: number;
  bufferWaitSince: number;
  isAnyActiveVideoStalled: boolean;
  primaryVideoSample?: {
    clipStartTime: number;
    clipDuration: number;
    sourceOffset: number;
    speed: number;
    videoCurrentTime: number;
    readyState: number;
    paused: boolean;
    seeking: boolean;
  } | null;
  primaryAudioSample?: {
    startedAtCtxTime: number;
    startedAtTimelineTime: number;
    currentCtxTime: number;
    clipStartTime: number;
    clipDuration: number;
  } | null;
  maxHoldMs?: number;
}

export interface ClockStepResult {
  nextPlayhead: number;
  nextBufferWaitSince: number;
  heldForBuffer: boolean;
}

/**
 * Computes the next monotonic playhead time:
 * - Briefly holds the playhead while an active video is buffering/seeking (up to maxHoldMs)
 *   instead of rushing past it and forcing backward audio-repeating seeks.
 * - Phase-locks smoothly to active hardware-decoded `<video>` or WebAudio `AudioContext` clock,
 *   including catching up forward if a UI/canvas frame took longer than `dt` clamp.
 */
export function computeClockStep(input: ClockStepInput): ClockStepResult {
  const dt = clamp(input.dt, 0.001, 0.25);
  const pv = input.primaryVideoSample;
  const maxHoldMs = input.maxHoldMs ?? 380;

  if (input.isAnyActiveVideoStalled && !pv) {
    const waitStart = input.bufferWaitSince > 0 ? input.bufferWaitSince : input.nowPerf;
    if (input.nowPerf - waitStart < maxHoldMs) {
      return {
        nextPlayhead: input.playhead,
        nextBufferWaitSince: waitStart,
        heldForBuffer: true,
      };
    }
  }

  let candidate = input.playhead + dt;
  if (pv && pv.readyState >= 2 && !pv.paused && !pv.seeking) {
    const safeSpeed = clamp(pv.speed, 0.25, 4);
    const videoTimelineTime = pv.clipStartTime + (pv.videoCurrentTime - pv.sourceOffset) / safeSpeed;
    const clipEnd = pv.clipStartTime + pv.clipDuration;
    if (
      Number.isFinite(videoTimelineTime) &&
      videoTimelineTime >= pv.clipStartTime &&
      videoTimelineTime < clipEnd
    ) {
      const diff = videoTimelineTime - candidate;
      if (videoTimelineTime >= input.playhead - 0.01) {
        if (diff > 0.35 && diff <= 2.5) {
          // Hardware video clock moved ahead during a heavy render frame — catch playhead up smoothly
          // instead of dragging `<video>` backwards and repeating audio.
          candidate = Math.max(input.playhead, videoTimelineTime);
        } else if (Math.abs(diff) <= 0.6) {
          const factor = diff > 0 ? 0.5 : 0.28;
          const blended = candidate + diff * factor;
          if (blended >= input.playhead) {
            candidate = blended;
          }
        }
      }
    }
  } else if (input.primaryAudioSample) {
    const pa = input.primaryAudioSample;
    const audioElapsed = Math.max(0, pa.currentCtxTime - pa.startedAtCtxTime);
    const audioTimelineTime = pa.startedAtTimelineTime + audioElapsed;
    const clipEnd = pa.clipStartTime + pa.clipDuration;
    if (
      Number.isFinite(audioTimelineTime) &&
      audioTimelineTime >= pa.clipStartTime &&
      audioTimelineTime < clipEnd
    ) {
      const diff = audioTimelineTime - candidate;
      if (audioTimelineTime >= input.playhead - 0.01) {
        if (diff > 0.35 && diff <= 2.5) {
          candidate = Math.max(input.playhead, audioTimelineTime);
        } else if (Math.abs(diff) <= 0.6) {
          const blended = candidate + diff * 0.5;
          if (blended >= input.playhead) {
            candidate = blended;
          }
        }
      }
    }
  }

  return {
    nextPlayhead: Math.max(input.playhead, candidate),
    nextBufferWaitSince: 0,
    heldForBuffer: false,
  };
}
