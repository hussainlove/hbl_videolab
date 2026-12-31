import {
  getTrackControl,
  getTrackKind,
  TrackSettingsMap,
} from '../types/editor';

export interface EffectiveTrackMasks {
  hiddenTracks: Record<string, boolean>;
  mutedTracks: Record<string, boolean>;
  effectiveTrackSettings: TrackSettingsMap;
  hasAnySolo: boolean;
  hasAudioSolo: boolean;
  hasVisualSolo: boolean;
  soloTrackIds: string[];
}

/**
 * Resolves effective per-track visibility & audio muting taking Track Solo (`solo?: boolean`)
 * into account alongside explicit `hidden` and `muted` toggles:
 * - Soloing one or more `A*` tracks isolates audio to those soloed `A*` tracks (all non-solo `A*`
 *   and non-solo `V*` audio is muted) while keeping visuals visible so you can still watch the edit.
 * - Soloing one or more `V*` or `T*` tracks isolates visuals to those soloed tracks (non-solo
 *   `V*`/`T*` tracks become effectively hidden), and unless an `A*` track is explicitly soloed,
 *   also isolates audio to soloed `V*` tracks.
 */
export function resolveEffectiveTrackMasks(
  trackSettings: TrackSettingsMap,
  knownTrackIds: ReadonlyArray<string>
): EffectiveTrackMasks {
  const trackIdSet = new Set<string>([
    ...Object.keys(trackSettings),
    ...knownTrackIds,
  ]);

  const soloTrackIds: string[] = [];
  let hasAudioSolo = false;
  let hasVisualSolo = false;

  for (const id of trackIdSet) {
    const ctrl = getTrackControl(trackSettings, id);
    if (!ctrl.solo) continue;
    soloTrackIds.push(id);
    const kind = getTrackKind(id);
    if (kind === 'A') hasAudioSolo = true;
    else hasVisualSolo = true;
  }

  const hasAnySolo = soloTrackIds.length > 0;
  const hiddenTracks: Record<string, boolean> = {};
  const mutedTracks: Record<string, boolean> = {};
  const effectiveTrackSettings: TrackSettingsMap = {};

  for (const id of trackIdSet) {
    const ctrl = getTrackControl(trackSettings, id);
    const kind = getTrackKind(id);
    const isSolo = Boolean(ctrl.solo);

    const hiddenBySolo = hasVisualSolo && kind !== 'A' && !isSolo;
    const mutedByAudioSolo = hasAudioSolo && !isSolo;
    const mutedByVisualSolo = !hasAudioSolo && hasVisualSolo && !isSolo;

    const effHidden = Boolean(ctrl.hidden || hiddenBySolo);
    const effMuted = Boolean(ctrl.muted || mutedByAudioSolo || mutedByVisualSolo);

    if (effHidden) hiddenTracks[id] = true;
    if (effMuted) mutedTracks[id] = true;

    effectiveTrackSettings[id] = {
      ...ctrl,
      hidden: effHidden,
      muted: effMuted,
    };
  }

  return {
    hiddenTracks,
    mutedTracks,
    effectiveTrackSettings,
    hasAnySolo,
    hasAudioSolo,
    hasVisualSolo,
    soloTrackIds,
  };
}
