import {
  MediaAsset,
  TimelineClip,
  TrackSettingsMap,
  getTrackControl,
  getTrackLayerRank,
  isAudioTrack,
} from '../types/editor';

export interface ExpandCompoundOptions {
  trackSettings?: TrackSettingsMap;
  hiddenTracks?: Record<string, boolean>;
  mutedTracks?: Record<string, boolean>;
}

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

let compoundCloneSeq = 0;

function nextChildId(origId: string): string {
  compoundCloneSeq += 1;
  return `${origId}__c${compoundCloneSeq}`;
}

export function cloneCompoundChildren(
  children: TimelineClip[],
  regenerateIds = false
): TimelineClip[] {
  return children.map((child) => ({
    ...child,
    id: regenerateIds ? nextChildId(child.id) : child.id,
    textConfig: child.textConfig ? { ...child.textConfig } : undefined,
    stickerConfig: child.stickerConfig ? { ...child.stickerConfig } : undefined,
    keyframes: child.keyframes ? child.keyframes.map((k) => ({ ...k })) : undefined,
    compoundChildren: child.compoundChildren
      ? cloneCompoundChildren(child.compoundChildren, regenerateIds)
      : undefined,
  }));
}

export function isCompoundAudioOnly(children?: TimelineClip[]): boolean {
  if (!children || children.length === 0) return false;
  return children.every((c) => isAudioTrack(c.track));
}

export function computeCompoundContentDuration(children?: TimelineClip[]): number {
  if (!children || children.length === 0) return 0.5;
  return Number(
    Math.max(0.2, ...children.map((c) => Math.max(0, c.startTime) + Math.max(0.1, c.duration))).toFixed(3)
  );
}

export function collectCompoundThumbnailUrls(
  children: TimelineClip[] | undefined,
  assets: MediaAsset[],
  maxCount = 4
): string[] {
  if (!children || children.length === 0) return [];
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const urls: string[] = [];
  const seen = new Set<string>();

  const walk = (list: TimelineClip[], depth: number) => {
    if (depth > 4 || urls.length >= maxCount) return;
    for (const c of list) {
      if (urls.length >= maxCount) break;
      if (c.isCompound && c.compoundChildren) {
        walk(c.compoundChildren, depth + 1);
        continue;
      }
      if (isAudioTrack(c.track)) continue;
      const asset = assetById.get(c.assetId);
      if (!asset) continue;
      const url = asset.thumbnailUrl || (asset.type === 'image' ? asset.url : undefined);
      if (url && !seen.has(url)) {
        seen.add(url);
        urls.push(url);
      }
    }
  };

  walk(children, 0);
  return urls;
}

function isCompoundClip(clip: TimelineClip): boolean {
  return Boolean(clip.isCompound && clip.compoundChildren && clip.compoundChildren.length > 0);
}

/**
 * Flattens Compound Clips recursively into renderable / playable TimelineClips
 * while mapping parent timeline span, trim (sourceOffset), speed, transforms, opacity,
 * mute/volume, and track solo/hide masking down to every nested child clip.
 */
export function expandCompoundClips(
  clips: TimelineClip[],
  options?: ExpandCompoundOptions,
  depth = 0
): TimelineClip[] {
  if (depth >= 6 || clips.length === 0) return clips;
  const hasAnyCompound = clips.some(isCompoundClip);
  if (!hasAnyCompound) return clips;

  const out: TimelineClip[] = [];

  for (const clip of clips) {
    if (!isCompoundClip(clip)) {
      out.push(clip);
      continue;
    }

    const parentCtrl = options?.trackSettings
      ? getTrackControl(options.trackSettings, clip.track)
      : undefined;
    const parentHidden = Boolean(options?.hiddenTracks?.[clip.track] || parentCtrl?.hidden);
    if (parentHidden) {
      continue;
    }

    const parentTrackMuted = Boolean(options?.mutedTracks?.[clip.track] || parentCtrl?.muted);
    const parentMuted = Boolean(clip.muted || parentTrackMuted);
    const parentSpeed = clampVal(clip.speed || 1, 0.1, 16);
    const parentSourceOffset = Math.max(0, clip.sourceOffset || 0);
    const parentWinEnd = parentSourceOffset + Math.max(0, clip.duration) * parentSpeed;

    const getChildOrderScore = (c: TimelineClip): number => {
      const payloadRank = c.stickerConfig ? 2 : c.textConfig ? 1 : 0;
      const layerRank = isAudioTrack(c.track) ? -10 : getTrackLayerRank(c.track);
      return layerRank * 10 + payloadRank;
    };

    const sortedChildren = [...(clip.compoundChildren ?? [])].sort((a, b) => {
      const scoreDiff = getChildOrderScore(a) - getChildOrderScore(b);
      if (scoreDiff !== 0) return scoreDiff;
      return a.startTime - b.startTime;
    });

    const mappedChildren: TimelineClip[] = [];

    for (let i = 0; i < sortedChildren.length; i++) {
      const child = sortedChildren[i];
      const childStart = Math.max(0, child.startTime || 0);
      const childDuration = Math.max(0, child.duration || 0);
      const childEnd = childStart + childDuration;

      const winLo = Math.max(childStart, parentSourceOffset);
      const winHi = Math.min(childEnd, parentWinEnd);
      if (winHi <= winLo + 0.002) {
        continue;
      }

      const childSpeed = clampVal(child.speed || 1, 0.1, 16);
      const effStart = Number((clip.startTime + (winLo - parentSourceOffset) / parentSpeed).toFixed(4));
      const effDuration = Number(((winHi - winLo) / parentSpeed).toFixed(4));
      const effSourceOffset = Number(
        (Math.max(0, child.sourceOffset || 0) + (winLo - childStart) * childSpeed).toFixed(4)
      );
      const effSpeed = Number(clampVal(childSpeed * parentSpeed, 0.1, 16).toFixed(4));

      const childOpacity = child.opacity ?? 100;
      const parentOpacity = clip.opacity ?? 100;
      const effOpacity = Number(clampVal((childOpacity / 100) * (parentOpacity / 100) * 100, 0, 100).toFixed(2));

      const childScale = child.scale ?? 100;
      const parentScale = clip.scale ?? 100;
      const effScale = Number(clampVal((childScale / 100) * (parentScale / 100) * 100, 1, 2000).toFixed(2));

      const effX = Number(((child.x ?? 0) + (clip.x ?? 0)).toFixed(2));
      const effY = Number(((child.y ?? 0) + (clip.y ?? 0)).toFixed(2));
      const effRotation = Number((((child.rotation ?? 0) + (clip.rotation ?? 0)) % 360).toFixed(2));

      const childVol = child.volume ?? 100;
      const parentVol = clip.volume ?? 100;
      const effVolume = Number(clampVal((childVol / 100) * (parentVol / 100) * 100, 0, 400).toFixed(2));

      const childIsAudio = isAudioTrack(child.track);
      const parentIsAudio = isAudioTrack(clip.track);
      // Route visual children to parent visual track so they obey parent Z-order and never get masked by sibling track state;
      // route audio children onto 'A_compound' (kind 'A') so parent visibility/mute governs them without conflicting with A1 mute.
      const mappedTrack = childIsAudio
        ? parentIsAudio
          ? clip.track
          : 'A_compound'
        : parentIsAudio
        ? 'V_compound'
        : clip.track;

      mappedChildren.push({
        ...child,
        id: `${clip.id}::${child.id}::${i}`,
        track: mappedTrack,
        startTime: effStart,
        duration: effDuration,
        sourceOffset: effSourceOffset,
        speed: effSpeed,
        opacity: effOpacity,
        scale: effScale,
        x: effX,
        y: effY,
        rotation: effRotation,
        volume: effVolume,
        muted: Boolean(child.muted || parentMuted),
      });
    }

    if (mappedChildren.length > 0) {
      out.push(...expandCompoundClips(mappedChildren, options, depth + 1));
    }
  }

  return out;
}
