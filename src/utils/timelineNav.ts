import { TimelineClip } from '../types/editor';

/**
 * Finds the nearest clip start or end edit point strictly before ('prev') or after ('next')
 * `currentTime` across all provided clips.
 */
export function findAdjacentEditPoint(
  clips: ReadonlyArray<Pick<TimelineClip, 'startTime' | 'duration'>>,
  currentTime: number,
  direction: 'prev' | 'next',
  totalDuration = 0
): number | null {
  const eps = 0.02;
  const points = new Set<number>([0]);
  if (totalDuration > 0) points.add(Number(totalDuration.toFixed(3)));
  for (const c of clips) {
    points.add(Number(Math.max(0, c.startTime).toFixed(3)));
    points.add(Number(Math.max(0, c.startTime + c.duration).toFixed(3)));
  }

  const sorted = Array.from(points).sort((a, b) => a - b);
  if (direction === 'next') {
    for (const p of sorted) {
      if (p > currentTime + eps) return p;
    }
    return null;
  } else {
    for (let i = sorted.length - 1; i >= 0; i--) {
      if (sorted[i] < currentTime - eps) return sorted[i];
    }
    return null;
  }
}

/**
 * Returns IDs of clips starting at or after the playhead ('forward') — or ending at or before
 * the playhead ('backward') — skipping locked tracks if `isLocked` is provided.
 */
export function getClipIdsRelativeToPlayhead(
  clips: ReadonlyArray<Pick<TimelineClip, 'id' | 'track' | 'startTime' | 'duration'>>,
  playhead: number,
  direction: 'forward' | 'backward',
  isLocked?: (track: string) => boolean
): string[] {
  const eps = 0.02;
  const out: string[] = [];
  for (const c of clips) {
    if (isLocked?.(c.track)) continue;
    if (direction === 'forward') {
      if (c.startTime >= playhead - eps) out.push(c.id);
    } else {
      if (c.startTime + c.duration <= playhead + eps) out.push(c.id);
    }
  }
  return out;
}

/**
 * Splits unlocked clips at every cut time in `cutTimes` that lands strictly inside a clip
 * (leaving at least `minSegDur` seconds on each side).
 */
export function splitClipsAtCutTimes<
  T extends Pick<
    TimelineClip,
    'id' | 'track' | 'startTime' | 'duration' | 'sourceOffset' | 'speed' | 'fadeIn' | 'fadeOut'
  >
>(
  clips: ReadonlyArray<T>,
  cutTimes: ReadonlyArray<number>,
  makeId: () => string,
  isLocked?: (track: string) => boolean,
  minSegDur = 0.15
): { clips: T[]; splitCount: number } {
  const uniqueCuts = Array.from(
    new Set(
      cutTimes
        .filter((t) => Number.isFinite(t) && t > 0)
        .map((t) => Number(t.toFixed(3)))
    )
  ).sort((a, b) => a - b);

  if (uniqueCuts.length === 0) {
    return { clips: clips.slice(), splitCount: 0 };
  }

  let current: T[] = clips.slice();
  let splitCount = 0;

  for (const cutTime of uniqueCuts) {
    const next: T[] = [];
    for (const c of current) {
      if (
        !isLocked?.(c.track) &&
        cutTime > c.startTime + minSegDur &&
        cutTime < c.startTime + c.duration - minSegDur
      ) {
        const leftDur = Number((cutTime - c.startTime).toFixed(3));
        const rightDur = Number((c.duration - leftDur).toFixed(3));
        const speed = c.speed || 1;
        const leftClip: T = {
          ...c,
          duration: leftDur,
          fadeOut: 0,
        };
        const rightClip: T = {
          ...c,
          id: makeId(),
          startTime: cutTime,
          duration: rightDur,
          sourceOffset: Number((c.sourceOffset + leftDur * speed).toFixed(3)),
          fadeIn: 0,
        };
        next.push(leftClip, rightClip);
        splitCount++;
      } else {
        next.push(c);
      }
    }
    current = next;
  }

  return { clips: current, splitCount };
}

/**
 * Returns IDs of all unlocked clips belonging to `targetTrackId`.
 */
export function getClipIdsOnTrack(
  clips: ReadonlyArray<Pick<TimelineClip, 'id' | 'track'>>,
  targetTrackId: string,
  isLocked?: (track: string) => boolean
): string[] {
  if (!targetTrackId || isLocked?.(targetTrackId)) return [];
  return clips.filter((c) => c.track === targetTrackId).map((c) => c.id);
}

/**
 * Extends a clip's right edge cleanly to `playheadTime` (clamped by any next clip start
 * on the same track and bounded source media duration if provided). Returns `null` if
 * no extension is possible.
 */
export function computeExtendClipToPlayheadDuration(
  clip: Pick<TimelineClip, 'id' | 'track' | 'startTime' | 'duration' | 'sourceOffset' | 'speed'>,
  sameTrackClips: ReadonlyArray<Pick<TimelineClip, 'id' | 'startTime'>>,
  playheadTime: number,
  maxBoundedSourceSec?: number | null
): number | null {
  const clipEnd = clip.startTime + clip.duration;
  if (playheadTime <= clipEnd + 0.02) return null;

  let maxEnd = playheadTime;
  for (const other of sameTrackClips) {
    if (other.id === clip.id) continue;
    if (other.startTime >= clipEnd - 0.005 && other.startTime < maxEnd) {
      maxEnd = other.startTime;
    }
  }

  let nextDur = maxEnd - clip.startTime;
  if (maxBoundedSourceSec && maxBoundedSourceSec > 0) {
    const availTimelineSec =
      (maxBoundedSourceSec - Math.max(0, clip.sourceOffset)) / Math.max(0.1, clip.speed || 1);
    nextDur = Math.min(nextDur, availTimelineSec);
  }

  nextDur = Number(nextDur.toFixed(3));
  if (nextDur <= clip.duration + 0.02) return null;
  return nextDur;
}

