import {
  buildVisualEffectClipPatch,
  ClipAnimationPreset,
  FilterPreset,
  getTrackControl,
  isVisualPayloadClip,
  KenBurnsPreset,
  MediaAsset,
  TimelineClip,
  TrackSettingsMap,
  TransitionType,
  VisualEffectPreset,
} from '../types/editor';
import { clamp } from './time';

export type AutoProMediaTarget = 'image' | 'video';

interface ProFxRecipe {
  fx: VisualEffectPreset;
  intensity: number;
  glow: number;
  filter: FilterPreset;
}

const IMAGE_PRO_FX_RECIPES: ProFxRecipe[] = [
  { fx: 'golden-hour', intensity: 42, glow: 22, filter: 'golden-hour' },
  { fx: 'teal-orange', intensity: 46, glow: 14, filter: 'teal-orange-lut' },
  { fx: 'dream-halation', intensity: 38, glow: 24, filter: 'kodak-portra' },
  { fx: 'soft-glow-pro', intensity: 36, glow: 20, filter: 'juno' },
  { fx: 'lens-flare', intensity: 34, glow: 18, filter: '4k-cinema' },
  { fx: 'light-leak', intensity: 38, glow: 20, filter: 'warm-film' },
  { fx: 'cinema-grain', intensity: 34, glow: 10, filter: 'imax-grade' },
  { fx: 'sunset-glow', intensity: 36, glow: 20, filter: 'sunset-hdr' },
  { fx: 'ice-frost', intensity: 32, glow: 16, filter: 'cool-slate' },
  { fx: 'viral-vlog-pop', intensity: 40, glow: 18, filter: 'crystal-clear' },
  { fx: 'dark-luxury-lut', intensity: 42, glow: 16, filter: 'dark-luxury' },
  { fx: 'golden-aura', intensity: 36, glow: 20, filter: 'valencia' },
  { fx: 'bokeh-blur', intensity: 28, glow: 18, filter: 'hdr-pro' },
  { fx: 'neon-bloom', intensity: 34, glow: 22, filter: 'dolby-cine' },
];

const VIDEO_PRO_FX_RECIPES: ProFxRecipe[] = [
  { fx: 'teal-orange', intensity: 46, glow: 14, filter: '4k-cinema' },
  { fx: 'golden-hour', intensity: 40, glow: 18, filter: 'golden-hour' },
  { fx: 'viral-vlog-pop', intensity: 44, glow: 18, filter: '4k-ultra' },
  { fx: 'cinema-grain', intensity: 36, glow: 10, filter: 'imax-grade' },
  { fx: 'dark-luxury-lut', intensity: 44, glow: 16, filter: 'dark-luxury' },
  { fx: 'lens-flare', intensity: 36, glow: 18, filter: 'dolby-cine' },
  { fx: 'dream-halation', intensity: 34, glow: 20, filter: 'kodak-portra' },
  { fx: 'light-leak', intensity: 38, glow: 18, filter: 'warm-film' },
  { fx: 'vintage-sepia', intensity: 36, glow: 10, filter: 'fuji-velvia' },
  { fx: 'neon-bloom', intensity: 36, glow: 22, filter: 'hdr-pro' },
  { fx: 'ice-frost', intensity: 34, glow: 16, filter: 'documentary-hd' },
  { fx: 'soft-glow-pro', intensity: 32, glow: 18, filter: 'studio-pro' },
  { fx: 'sunset-glow', intensity: 36, glow: 20, filter: 'sunset-hdr' },
  { fx: 'prism-rgb', intensity: 26, glow: 14, filter: 'vivid' },
];

const IMAGE_IN_ANIMATIONS: ClipAnimationPreset[] = [
  'cinematic-reveal',
  'fade-in',
  'slide-up-in',
  'zoom-bounce-in',
  'slide-left-in',
  'slide-right-in',
  'curtain-wipe-in',
  'pop-bounce',
  'blur-slide-up-in',
  'flip-in',
  'drop-bounce',
];

const VIDEO_IN_ANIMATIONS: ClipAnimationPreset[] = [
  'whip-zoom-in',
  'blur-slide-up-in',
  'cinematic-reveal',
  'fade-in',
  'slide-left-in',
  'slide-right-in',
  'zoom-punch-in',
  'curtain-wipe-in',
  'slide-up-in',
  'pop-bounce',
  'flash-pop-in',
];

const IMAGE_COMBO_MOTIONS: ClipAnimationPreset[] = [
  'cinematic-breathe',
  'none',
  'float-hover',
  'wave-drift-loop',
  'none',
  'handheld-cam',
  'cinematic-breathe',
];

const VIDEO_COMBO_MOTIONS: ClipAnimationPreset[] = [
  'none',
  'cinematic-breathe',
  'none',
  'none',
  'handheld-cam',
  'none',
  'cinematic-breathe',
];

const IMAGE_OUT_ANIMATIONS: ClipAnimationPreset[] = [
  'fade-out',
  'blur-fade-out',
  'zoom-out-exit',
];

const VIDEO_OUT_ANIMATIONS: ClipAnimationPreset[] = [
  'fade-out',
  'blur-fade-out',
  'whip-zoom-out',
];

const IMAGE_KEN_BURNS_POOL: KenBurnsPreset[] = [
  'zoom-in',
  'pan-left',
  'zoom-out',
  'pan-right',
];

const PRO_TRANSITION_POOL: TransitionType[] = [
  'dissolve',
  'blur-dissolve',
  'zoom-in',
  'slide-left',
  'wipe-right',
  'film-burn',
  'zoom-out',
  'slide-right',
  'wipe-left',
  'iris-circle',
];

function pickNonRepeating<T>(
  pool: readonly T[],
  index: number,
  seed: number,
  stride: number,
  previous?: T
): T {
  const len = pool.length;
  let cursor = ((index * stride + seed) % len + len) % len;
  let candidate = pool[cursor];
  if (len > 1 && previous !== undefined && candidate === previous) {
    cursor = (cursor + 1) % len;
    candidate = pool[cursor];
  }
  return candidate;
}

export interface ProStyleBatchResult {
  clips: TimelineClip[];
  updatedCount: number;
  summary: {
    animations: number;
    effects: number;
    transitions: number;
  };
}

/**
 * Applies varied, editor-grade animations, Ken Burns / living motion,
 * tasteful color+FX recipes, and smooth seam transitions across all
 * unlocked clips matching `targetType` ('image' | 'video'), ensuring
 * neighboring clips never receive repetitive presets.
 */
export function buildProStyleClipsPatch(
  clips: TimelineClip[],
  assetMap: Map<string, MediaAsset>,
  targetType: AutoProMediaTarget,
  trackSettings: TrackSettingsMap,
  variationRound = 0
): ProStyleBatchResult {
  const eligible = clips.filter((c) => {
    if (!isVisualPayloadClip(c)) return false;
    if (getTrackControl(trackSettings, c.track).locked) return false;
    const asset = assetMap.get(c.assetId);
    return asset?.type === targetType;
  });

  if (eligible.length === 0) {
    return {
      clips,
      updatedCount: 0,
      summary: { animations: 0, effects: 0, transitions: 0 },
    };
  }

  const sortedTarget = [...eligible].sort(
    (a, b) => a.startTime - b.startTime || a.track.localeCompare(b.track)
  );

  // Track-level chronological map of all renderable clips so we can cleanly
  // add transitions on seams and avoid overlapping transitionOut on cuts.
  const clipsByTrack = new Map<string, TimelineClip[]>();
  for (const clip of clips) {
    if (!isVisualPayloadClip(clip)) continue;
    const list = clipsByTrack.get(clip.track) ?? [];
    list.push(clip);
    clipsByTrack.set(clip.track, list);
  }
  for (const list of clipsByTrack.values()) {
    list.sort((a, b) => a.startTime - b.startTime);
  }

  const fxPool = targetType === 'image' ? IMAGE_PRO_FX_RECIPES : VIDEO_PRO_FX_RECIPES;
  const inAnimPool = targetType === 'image' ? IMAGE_IN_ANIMATIONS : VIDEO_IN_ANIMATIONS;
  const comboPool = targetType === 'image' ? IMAGE_COMBO_MOTIONS : VIDEO_COMBO_MOTIONS;
  const outAnimPool = targetType === 'image' ? IMAGE_OUT_ANIMATIONS : VIDEO_OUT_ANIMATIONS;

  const fxSeed = variationRound * 3 + (targetType === 'image' ? 0 : 2);
  const animSeed = variationRound * 5 + (targetType === 'image' ? 1 : 4);
  const transSeed = variationRound * 7 + (targetType === 'image' ? 2 : 5);
  const kbSeed = variationRound + (targetType === 'image' ? 0 : 1);

  const patchById = new Map<string, Partial<TimelineClip>>();
  const clearOutNeighborIds = new Set<string>();

  let prevFx: VisualEffectPreset | undefined;
  let prevInAnim: ClipAnimationPreset | undefined;
  let prevTransition: TransitionType | undefined;
  let prevKb: KenBurnsPreset | undefined;

  let animationsCount = 0;
  let effectsCount = 0;
  let transitionsCount = 0;

  for (let i = 0; i < sortedTarget.length; i++) {
    const clip = sortedTarget[i];
    const trackList = clipsByTrack.get(clip.track) ?? [];
    const posInTrack = trackList.findIndex((item) => item.id === clip.id);
    const prevNeighbor = posInTrack > 0 ? trackList[posInTrack - 1] : undefined;
    const nextNeighbor =
      posInTrack >= 0 && posInTrack < trackList.length - 1 ? trackList[posInTrack + 1] : undefined;

    const gapAfter = nextNeighbor
      ? nextNeighbor.startTime - (clip.startTime + clip.duration)
      : Number.POSITIVE_INFINITY;
    const hasTightSeamBefore =
      Boolean(prevNeighbor) &&
      Math.abs(clip.startTime - (prevNeighbor!.startTime + prevNeighbor!.duration)) <= 0.35;
    const isEndOfSequenceOrBeforeGap = !nextNeighbor || gapAfter > 0.25;

    // 1. Visual Effect + subtle editorial Filter LUT
    const fxIndex = (i * 2 + fxSeed) % fxPool.length;
    let recipe = fxPool[fxIndex];
    if (fxPool.length > 1 && prevFx && recipe.fx === prevFx) {
      recipe = fxPool[(fxIndex + 1) % fxPool.length];
    }
    prevFx = recipe.fx;

    const fxPatch = buildVisualEffectClipPatch(recipe.fx, undefined, {
      fxIntensity: recipe.intensity,
      glowIntensity: recipe.glow,
    });
    effectsCount += 1;

    // 2. In / Combo / Out Animation
    const inAnim = pickNonRepeating(inAnimPool, i, animSeed, 3, prevInAnim);
    prevInAnim = inAnim;
    const inDuration = clamp(
      Number(Math.min(targetType === 'image' ? 0.58 : 0.44, clip.duration * 0.28).toFixed(2)),
      0.16,
      0.72
    );

    const comboAnim = comboPool[(i + variationRound) % comboPool.length];
    const outAnim: ClipAnimationPreset = isEndOfSequenceOrBeforeGap
      ? outAnimPool[(i + variationRound) % outAnimPool.length]
      : 'none';
    const outDuration =
      outAnim === 'none'
        ? 0.4
        : clamp(Number(Math.min(0.5, clip.duration * 0.25).toFixed(2)), 0.16, 0.65);

    animationsCount += 1;

    // 3. Ken Burns camera framing
    let kenBurns: KenBurnsPreset = clip.kenBurns;
    if (targetType === 'image') {
      kenBurns = pickNonRepeating(IMAGE_KEN_BURNS_POOL, i, kbSeed, 1, prevKb);
      prevKb = kenBurns;
    } else {
      // Videos stay naturally framed on most cuts, with subtle push-in on longer hero shots
      if (clip.duration >= 3.8 && (i + variationRound) % 3 === 0) {
        kenBurns = (i + variationRound) % 2 === 0 ? 'zoom-in' : 'zoom-out';
      } else {
        kenBurns = 'none';
      }
    }

    // 4. Seam Transition
    let transitionIn: TransitionType = clip.transitionIn ?? 'none';
    let transitionInDuration = clip.transitionInDuration ?? 0.45;
    if (posInTrack > 0 && prevNeighbor) {
      transitionIn = pickNonRepeating(PRO_TRANSITION_POOL, i, transSeed, 3, prevTransition);
      prevTransition = transitionIn;
      const maxSpan = hasTightSeamBefore
        ? Math.min(clip.duration, prevNeighbor.duration) * 0.34
        : clip.duration * 0.34;
      transitionInDuration = clamp(
        Number(Math.min(0.55, Math.max(0.24, maxSpan)).toFixed(2)),
        0.18,
        0.65
      );
      if (!getTrackControl(trackSettings, prevNeighbor.track).locked) {
        clearOutNeighborIds.add(prevNeighbor.id);
      }
      transitionsCount += 1;
    } else if (i === 0 && targetType === 'image' && clip.duration >= 1.2) {
      transitionIn = 'dissolve';
      transitionInDuration = clamp(Number((clip.duration * 0.22).toFixed(2)), 0.2, 0.45);
      transitionsCount += 1;
    }

    patchById.set(clip.id, {
      ...fxPatch,
      filterPreset: recipe.filter,
      animationIn: inAnim,
      animationInDuration: inDuration,
      animationCombo: comboAnim,
      animationOut: outAnim,
      animationOutDuration: outDuration,
      kenBurns,
      transitionIn,
      transitionInDuration,
      transitionOut: 'none',
    });
  }

  const nextClips = clips.map((c) => {
    const patch = patchById.get(c.id);
    const shouldClearOut = clearOutNeighborIds.has(c.id);
    if (!patch && !shouldClearOut) return c;
    return {
      ...c,
      ...(shouldClearOut ? { transitionOut: 'none' as const } : {}),
      ...(patch ?? {}),
    };
  });

  return {
    clips: nextClips,
    updatedCount: sortedTarget.length,
    summary: {
      animations: animationsCount,
      effects: effectsCount,
      transitions: transitionsCount,
    },
  };
}
