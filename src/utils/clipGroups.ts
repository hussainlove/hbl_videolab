import { TimelineClip } from '../types/editor';

/**
 * Expands a list of clip IDs to include every sibling clip sharing the same `groupId`.
 * Preserves deterministic order without duplicates.
 */
export function expandSelectionWithGroups(
  ids: ReadonlyArray<string>,
  clips: ReadonlyArray<Pick<TimelineClip, 'id' | 'groupId'>>
): string[] {
  if (ids.length === 0) return [];
  const idSet = new Set(ids);
  const groupIds = new Set<string>();
  for (const c of clips) {
    if (idSet.has(c.id) && c.groupId) {
      groupIds.add(c.groupId);
    }
  }
  if (groupIds.size === 0) return Array.from(idSet);
  const expanded = new Set<string>(idSet);
  for (const c of clips) {
    if (c.groupId && groupIds.has(c.groupId)) {
      expanded.add(c.id);
    }
  }
  return Array.from(expanded);
}

/**
 * Assigns a shared `groupId` to the selected clips (requires 2+ clips).
 */
export function groupClipsByIds<T extends Pick<TimelineClip, 'id' | 'groupId'>>(
  clips: ReadonlyArray<T>,
  targetIds: ReadonlyArray<string>,
  newGroupId: string
): T[] {
  const expanded = new Set(expandSelectionWithGroups(targetIds, clips));
  if (expanded.size < 2) return clips.slice();
  return clips.map((c) => (expanded.has(c.id) ? { ...c, groupId: newGroupId } : c));
}

/**
 * Removes `groupId` from the selected clips and any group that would drop below 2 members.
 */
export function ungroupClipsByIds<T extends Pick<TimelineClip, 'id' | 'groupId'>>(
  clips: ReadonlyArray<T>,
  targetIds: ReadonlyArray<string>
): T[] {
  const idSet = new Set(targetIds);
  const affectedGroups = new Set<string>();
  for (const c of clips) {
    if (idSet.has(c.id) && c.groupId) affectedGroups.add(c.groupId);
  }
  if (affectedGroups.size === 0) return clips.slice();
  return clips.map((c) =>
    c.groupId && affectedGroups.has(c.groupId) ? { ...c, groupId: undefined } : c
  );
}
