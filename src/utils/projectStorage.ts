import { buildSampleProject } from '../data/sampleProject';
import {
  AspectRatio,
  DEFAULT_TRACK_SETTINGS,
  MediaAsset,
  TimelineClip,
  TimelineMarker,
  TrackSettingsMap,
} from '../types/editor';
import { createSampleAmbientTrack } from './audioSynth';
import { safeParseJsonText, safeReadResponseJson } from './safeJson';
import { uid } from './time';

export interface PersistedProjectState {
  projectName: string;
  aspectRatio: AspectRatio;
  fps: 24 | 30 | 60;
  currentTime: number;
  assets: MediaAsset[];
  clips: TimelineClip[];
  timelineZoom?: number;
  snapEnabled?: boolean;
  selectedClipIds?: string[];
  previewScale?: 'auto' | 'half';
  trackSettings?: TrackSettingsMap;
  extraTrackIds?: string[];
  trackOrder?: string[];
  markers?: TimelineMarker[];
}

export interface StoredProjectRecord extends PersistedProjectState {
  id: string;
  thumbnailDataUrl?: string;
  createdAt: number;
  updatedAt: number;
  hasSavedOnce?: boolean;
  savedFileName?: string | null;
  savedFolderPath?: string | null;
  lastAutoSavedAt?: number | null;
}

interface LegacyProjectStateRow extends PersistedProjectState {
  id: 'active_project';
  updatedAt: number;
}

interface WorkspaceMetaRow {
  id: 'workspace_meta';
  currentProjectId: string | null;
  sampleSeeded: boolean;
  legacyMigrated: boolean;
}

interface MediaBlobRow {
  id: string;
  blob: Blob;
  name: string;
  type: string;
}

const DB_NAME = 'framecut_project_db';
const DB_VERSION = 3;
const STATE_STORE = 'project_state';
const PROJECTS_STORE = 'projects';
const APP_META_STORE = 'app_meta';
const MEDIA_STORE = 'media_blobs';
const FILE_HANDLE_STORE = 'file_handles';

export interface SaveFileHandleLike {
  name: string;
  createWritable: () => Promise<{
    write: (data: string | Blob) => Promise<void>;
    close: () => Promise<void>;
  }>;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

export interface SaveDirectoryHandleLike {
  name: string;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<SaveFileHandleLike>;
  getDirectoryHandle?: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<SaveDirectoryHandleLike>;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

export interface StoredSaveTarget {
  id: string;
  handle: SaveFileHandleLike | null;
  dirHandle?: SaveDirectoryHandleLike | null;
  fileName: string | null;
  folderPath?: string | null;
  hasSavedOnce: boolean;
  updatedAt: number;
}

export interface ProjectFolderLinkEntry {
  projectId: string;
  projectName: string;
  folderPath: string;
  fileName: string;
  storageKey: string;
  hasSystemFolderHandle: boolean;
  linkedAt: number;
  lastSyncedAt: number;
}

interface LinkedFolderLocalSnapshot {
  app: 'Framecut';
  projectId: string;
  projectName: string;
  folderPath: string;
  fileName: string;
  aspectRatio: AspectRatio;
  fps: 24 | 30 | 60;
  currentTime: number;
  clips: TimelineClip[];
  assets: Array<Pick<MediaAsset, 'id' | 'name' | 'type' | 'duration' | 'width' | 'height'>>;
  trackSettings?: TrackSettingsMap;
  extraTrackIds?: string[];
  trackOrder?: string[];
  markers?: TimelineMarker[];
  updatedAt: number;
  lastAutoSavedAt?: number | null;
}

const PROJECT_FOLDER_LINKS_LS_KEY = 'hbl.projectFolderLinks.v1';
const FOLDER_PATH_INDEX_LS_KEY = 'hbl.folderPathIndex.v1';
const LAST_LINKED_FOLDER_LS_KEY = 'hbl.lastLinkedFolderPath.v1';
const LINKED_FOLDER_PROJECT_PREFIX = 'hbl.linkedFolderProject.v1::';
const PROJECT_MIRROR_INDEX_LS_KEY = 'hbl.projectMirrorIndex.v1';
const PROJECT_MIRROR_PREFIX = 'hbl.projectMirror.v1::';
const EXPLICITLY_DELETED_IDS_LS_KEY = 'hbl.explicitlyDeletedProjectIds.v1';
const OPFS_BACKUP_DIR_NAME = 'HBL-Projects-Backup';
const OPFS_MEDIA_DIR_NAME = '_media';
const OPFS_SNAPSHOTS_DIR_NAME = '_snapshots';

export function normalizeFolderPath(
  rawPath: string | null | undefined,
  fallback = 'HBL-Projects'
): string {
  const cleaned = (rawPath ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '');
  return cleaned || fallback;
}

function readLocalStorageJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocalStorageJson(key: string, value: unknown): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function getExplicitlyDeletedProjectIds(): Set<string> {
  const raw = readLocalStorageJson<string[]>(EXPLICITLY_DELETED_IDS_LS_KEY, []);
  return new Set(Array.isArray(raw) ? raw.filter((id) => typeof id === 'string' && id.trim()) : []);
}

function markProjectExplicitlyDeleted(projectId: string): void {
  if (!projectId) return;
  const set = getExplicitlyDeletedProjectIds();
  set.add(projectId);
  writeLocalStorageJson(EXPLICITLY_DELETED_IDS_LS_KEY, Array.from(set));
}

function unmarkProjectExplicitlyDeleted(projectId: string): void {
  if (!projectId) return;
  const set = getExplicitlyDeletedProjectIds();
  if (set.delete(projectId)) {
    writeLocalStorageJson(EXPLICITLY_DELETED_IDS_LS_KEY, Array.from(set));
  }
}

function sanitizeMirrorProject(record: StoredProjectRecord, includeThumb = true): StoredProjectRecord {
  return {
    ...record,
    thumbnailDataUrl: includeThumb ? record.thumbnailDataUrl : undefined,
    assets: (record.assets ?? []).map((a) => ({
      ...a,
      // Keep non-blob static/data URLs; strip ephemeral blob: URLs to save space (blobs live in IndexedDB/OPFS/Server)
      url: typeof a.url === 'string' && a.url.startsWith('blob:') ? `blob:stored-${a.id}` : a.url,
      thumbnailUrl:
        typeof a.thumbnailUrl === 'string' && a.thumbnailUrl.startsWith('blob:')
          ? undefined
          : includeThumb
          ? a.thumbnailUrl
          : undefined,
    })),
  };
}

export function mirrorProjectRecordToLocalStorage(record: StoredProjectRecord): void {
  if (typeof localStorage === 'undefined' || !record?.id) return;
  const index = readLocalStorageJson<string[]>(PROJECT_MIRROR_INDEX_LS_KEY, []);
  const nextIndex = Array.isArray(index) ? [...index] : [];
  if (!nextIndex.includes(record.id)) {
    nextIndex.push(record.id);
    writeLocalStorageJson(PROJECT_MIRROR_INDEX_LS_KEY, nextIndex);
  }

  const key = `${PROJECT_MIRROR_PREFIX}${record.id}`;
  const fullMirror = sanitizeMirrorProject(record, true);
  if (writeLocalStorageJson(key, fullMirror)) return;

  // Compact mirror without embedded thumbnail dataUrl if approaching 5MB localStorage limit
  const noThumbMirror = sanitizeMirrorProject(record, false);
  writeLocalStorageJson(key, noThumbMirror);
}

function normalizeCandidateProjectRecord(raw: unknown): StoredProjectRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<StoredProjectRecord> & { id?: unknown; projectId?: unknown };
  const resolvedId =
    typeof r.id === 'string' && r.id.trim()
      ? r.id.trim()
      : typeof r.projectId === 'string' && r.projectId.trim()
      ? r.projectId.trim()
      : '';
  if (!resolvedId) return null;
  const now = Date.now();
  return {
    id: resolvedId,
    projectName:
      typeof r.projectName === 'string' && r.projectName.trim()
        ? r.projectName.trim()
        : 'Untitled Sequence',
    aspectRatio:
      r.aspectRatio === '9:16' || r.aspectRatio === '1:1' || r.aspectRatio === '4:5'
        ? r.aspectRatio
        : '16:9',
    fps: r.fps === 24 || r.fps === 60 ? r.fps : 30,
    currentTime: Number.isFinite(r.currentTime) ? Number(r.currentTime) : 0,
    assets: Array.isArray(r.assets) ? (r.assets as MediaAsset[]) : [],
    clips: Array.isArray(r.clips) ? (r.clips as TimelineClip[]) : [],
    timelineZoom: typeof r.timelineZoom === 'number' ? r.timelineZoom : 68,
    snapEnabled: typeof r.snapEnabled === 'boolean' ? r.snapEnabled : true,
    selectedClipIds: Array.isArray(r.selectedClipIds) ? r.selectedClipIds : [],
    previewScale: r.previewScale === 'half' ? 'half' : 'auto',
    trackSettings: r.trackSettings,
    extraTrackIds: Array.isArray(r.extraTrackIds) ? r.extraTrackIds : undefined,
    trackOrder: Array.isArray(r.trackOrder) ? r.trackOrder : undefined,
    markers: Array.isArray(r.markers) ? (r.markers as TimelineMarker[]) : undefined,
    thumbnailDataUrl: typeof r.thumbnailDataUrl === 'string' ? r.thumbnailDataUrl : undefined,
    createdAt: Number.isFinite(r.createdAt) ? Number(r.createdAt) : now,
    updatedAt: Number.isFinite(r.updatedAt) ? Number(r.updatedAt) : now,
    hasSavedOnce: typeof r.hasSavedOnce === 'boolean' ? r.hasSavedOnce : undefined,
    savedFileName: typeof r.savedFileName === 'string' ? r.savedFileName : r.savedFileName === null ? null : undefined,
    savedFolderPath:
      typeof r.savedFolderPath === 'string'
        ? r.savedFolderPath
        : r.savedFolderPath === null
        ? null
        : undefined,
    lastAutoSavedAt: typeof r.lastAutoSavedAt === 'number' ? r.lastAutoSavedAt : null,
  };
}

function readAllLocalStorageBackupProjects(): StoredProjectRecord[] {
  if (typeof localStorage === 'undefined') return [];
  const byId = new Map<string, StoredProjectRecord>();
  const consider = (raw: unknown) => {
    const normalized = normalizeCandidateProjectRecord(raw);
    if (!normalized) return;
    const prev = byId.get(normalized.id);
    if (!prev || normalized.updatedAt > prev.updatedAt || normalized.clips.length > prev.clips.length) {
      byId.set(normalized.id, normalized);
    }
  };

  try {
    const mirrorIndex = readLocalStorageJson<string[]>(PROJECT_MIRROR_INDEX_LS_KEY, []);
    for (const id of mirrorIndex) {
      if (typeof id !== 'string') continue;
      consider(readLocalStorageJson<unknown>(`${PROJECT_MIRROR_PREFIX}${id}`, null));
    }

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.startsWith(PROJECT_MIRROR_PREFIX) || key.startsWith(LINKED_FOLDER_PROJECT_PREFIX)) {
        consider(readLocalStorageJson<unknown>(key, null));
      }
    }
  } catch {
    // ignore localStorage enumeration errors
  }

  return Array.from(byId.values());
}

export function getAllProjectFolderLinksFromLocalStorage(): Record<string, ProjectFolderLinkEntry> {
  const parsed = readLocalStorageJson<Record<string, ProjectFolderLinkEntry>>(
    PROJECT_FOLDER_LINKS_LS_KEY,
    {}
  );
  return parsed && typeof parsed === 'object' ? parsed : {};
}

export function getProjectFolderLinkFromLocalStorage(
  projectId: string
): ProjectFolderLinkEntry | null {
  if (!projectId) return null;
  const all = getAllProjectFolderLinksFromLocalStorage();
  return all[projectId] ?? null;
}

export function getLastLinkedFolderPathFromLocalStorage(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const val = localStorage.getItem(LAST_LINKED_FOLDER_LS_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function writeLinkedFolderSnapshotToLocalStorage(
  record: StoredProjectRecord,
  folderPath: string,
  fileName: string,
  storageKey: string
): void {
  const snapshot: LinkedFolderLocalSnapshot = {
    app: 'Framecut',
    projectId: record.id,
    projectName: record.projectName,
    folderPath,
    fileName,
    aspectRatio: record.aspectRatio,
    fps: record.fps,
    currentTime: record.currentTime,
    clips: record.clips,
    assets: (record.assets ?? []).map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      duration: a.duration,
      width: a.width,
      height: a.height,
    })),
    trackSettings: record.trackSettings,
    extraTrackIds: record.extraTrackIds,
    trackOrder: record.trackOrder,
    markers: record.markers,
    updatedAt: record.updatedAt,
    lastAutoSavedAt: record.lastAutoSavedAt ?? null,
  };

  if (writeLocalStorageJson(storageKey, snapshot)) {
    return;
  }

  // Fallback compact summary if timeline exceeds localStorage ~5MB quota
  const compactSnapshot = {
    app: 'Framecut',
    projectId: record.id,
    projectName: record.projectName,
    folderPath,
    fileName,
    aspectRatio: record.aspectRatio,
    fps: record.fps,
    currentTime: record.currentTime,
    clipCount: record.clips.length,
    assetCount: record.assets.length,
    updatedAt: record.updatedAt,
    lastAutoSavedAt: record.lastAutoSavedAt ?? null,
  };
  writeLocalStorageJson(storageKey, compactSnapshot);
}

export function linkProjectFolderInLocalStorage(
  record: StoredProjectRecord,
  opts: {
    folderPath: string;
    fileName: string;
    hasSystemFolderHandle?: boolean;
  }
): ProjectFolderLinkEntry | null {
  if (typeof localStorage === 'undefined' || !record?.id) return null;

  const cleanFolder = normalizeFolderPath(opts.folderPath, 'HBL-Projects');
  const cleanFile = (opts.fileName || `${record.projectName || 'framecut-project'}.framecut.json`).trim();
  const storageKey = `${LINKED_FOLDER_PROJECT_PREFIX}${record.id}`;
  const now = Date.now();

  const links = { ...getAllProjectFolderLinksFromLocalStorage() };
  const existing = links[record.id];
  const entry: ProjectFolderLinkEntry = {
    projectId: record.id,
    projectName: record.projectName || 'Untitled Sequence',
    folderPath: cleanFolder,
    fileName: cleanFile,
    storageKey,
    hasSystemFolderHandle: opts.hasSystemFolderHandle ?? existing?.hasSystemFolderHandle ?? false,
    linkedAt: existing?.linkedAt ?? now,
    lastSyncedAt: now,
  };
  links[record.id] = entry;
  writeLocalStorageJson(PROJECT_FOLDER_LINKS_LS_KEY, links);

  const folderIndex = {
    ...readLocalStorageJson<Record<string, string[]>>(FOLDER_PATH_INDEX_LS_KEY, {}),
  };
  for (const [dir, ids] of Object.entries(folderIndex)) {
    if (dir !== cleanFolder && Array.isArray(ids) && ids.includes(record.id)) {
      const filtered = ids.filter((id) => id !== record.id);
      if (filtered.length > 0) {
        folderIndex[dir] = filtered;
      } else {
        delete folderIndex[dir];
      }
    }
  }
  const currentIds = Array.isArray(folderIndex[cleanFolder]) ? folderIndex[cleanFolder] : [];
  if (!currentIds.includes(record.id)) {
    folderIndex[cleanFolder] = [...currentIds, record.id];
  }
  writeLocalStorageJson(FOLDER_PATH_INDEX_LS_KEY, folderIndex);

  try {
    localStorage.setItem(LAST_LINKED_FOLDER_LS_KEY, cleanFolder);
  } catch {
    // ignore quota error
  }

  writeLinkedFolderSnapshotToLocalStorage(record, cleanFolder, cleanFile, storageKey);
  mirrorProjectRecordToLocalStorage(record);
  return entry;
}

export function syncLinkedFolderLocalStorage(
  record: StoredProjectRecord,
  hasSystemFolderHandle?: boolean
): void {
  if (!record?.id) return;
  const existing = getProjectFolderLinkFromLocalStorage(record.id);
  const folderPath = record.savedFolderPath || existing?.folderPath;
  if (!folderPath) {
    mirrorProjectRecordToLocalStorage(record);
    return;
  }

  const fileName =
    record.savedFileName ||
    existing?.fileName ||
    `${(record.projectName || 'framecut-project').trim().replace(/[^a-zA-Z0-9._-]+/g, '-') || 'framecut-project'}.framecut.json`;

  linkProjectFolderInLocalStorage(record, {
    folderPath,
    fileName,
    hasSystemFolderHandle: hasSystemFolderHandle ?? existing?.hasSystemFolderHandle,
  });
}

export function unlinkProjectFolderFromLocalStorage(projectId: string): void {
  if (typeof localStorage === 'undefined' || !projectId) return;
  const links = { ...getAllProjectFolderLinksFromLocalStorage() };
  const removed = links[projectId];
  if (removed) {
    delete links[projectId];
    writeLocalStorageJson(PROJECT_FOLDER_LINKS_LS_KEY, links);
  }

  const folderIndex = {
    ...readLocalStorageJson<Record<string, string[]>>(FOLDER_PATH_INDEX_LS_KEY, {}),
  };
  let indexChanged = false;
  for (const [dir, ids] of Object.entries(folderIndex)) {
    if (Array.isArray(ids) && ids.includes(projectId)) {
      const next = ids.filter((id) => id !== projectId);
      if (next.length > 0) {
        folderIndex[dir] = next;
      } else {
        delete folderIndex[dir];
      }
      indexChanged = true;
    }
  }
  if (indexChanged) {
    writeLocalStorageJson(FOLDER_PATH_INDEX_LS_KEY, folderIndex);
  }
  // Intentionally keep hbl.linkedFolderProject.v1::* and hbl.projectMirror.v1::* snapshots intact
  // so projects never vanish permanently from backup storage.
}

export function exportProjectJsonDownload(jsonContent: string, fileName: string): void {
  const blob = new Blob([jsonContent], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function openProjectDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STATE_STORE)) {
        db.createObjectStore(STATE_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        db.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(APP_META_STORE)) {
        db.createObjectStore(APP_META_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(MEDIA_STORE)) {
        db.createObjectStore(MEDIA_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(FILE_HANDLE_STORE)) {
        db.createObjectStore(FILE_HANDLE_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open project database'));
  });
}

export async function requestPersistentBrowserStorage(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Optional best-effort persistence hint
  }
}

export async function saveFileTargetToDb(
  target: {
    handle: SaveFileHandleLike | null;
    dirHandle?: SaveDirectoryHandleLike | null;
    fileName: string | null;
    folderPath?: string | null;
    hasSavedOnce: boolean;
  },
  projectId = 'active_target'
): Promise<void> {
  try {
    const db = await openProjectDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FILE_HANDLE_STORE, 'readwrite');
      const store = tx.objectStore(FILE_HANDLE_STORE);
      const row: StoredSaveTarget = {
        id: projectId,
        handle: target.handle,
        dirHandle: target.dirHandle ?? null,
        fileName: target.fileName,
        folderPath: target.folderPath ?? null,
        hasSavedOnce: target.hasSavedOnce,
        updatedAt: Date.now(),
      };
      store.put(row);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Ignore if handle cannot be structured-cloned in current browser
  }
}

export async function loadFileTargetFromDb(
  projectId = 'active_target'
): Promise<StoredSaveTarget | null> {
  try {
    const db = await openProjectDb();
    const row = await new Promise<StoredSaveTarget | undefined>((resolve, reject) => {
      const tx = db.transaction(FILE_HANDLE_STORE, 'readonly');
      const req = tx.objectStore(FILE_HANDLE_STORE).get(projectId);
      let res: StoredSaveTarget | undefined;
      req.onsuccess = () => {
        res = req.result as StoredSaveTarget | undefined;
      };
      tx.oncomplete = () => {
        db.close();
        resolve(res);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
    return row ?? null;
  } catch {
    return null;
  }
}

export async function getMediaBlobsByIds(assetIds: string[]): Promise<Map<string, Blob>> {
  const result = new Map<string, Blob>();
  if (assetIds.length === 0) return result;
  try {
    const db = await openProjectDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, 'readonly');
      const store = tx.objectStore(MEDIA_STORE);
      for (const id of assetIds) {
        const req = store.get(id);
        req.onsuccess = () => {
          const row = req.result as MediaBlobRow | undefined;
          if (row?.blob) {
            result.set(id, row.blob);
          }
        };
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // ignore read errors
  }
  return result;
}

export async function recoverAssetBlobFromStorage(assetId: string): Promise<Blob | null> {
  if (!assetId) return null;
  const fromDb = (await getMediaBlobsByIds([assetId])).get(assetId);
  if (fromDb && fromDb.size > 0) return fromDb;
  const fromOpfs = await readMediaBlobFromOpfsBackup(assetId);
  if (fromOpfs && fromOpfs.size > 0) return fromOpfs;
  const fromServer = await fetchMediaBlobFromServerBackup(assetId);
  if (fromServer && fromServer.size > 0) return fromServer;
  return null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Failed reading blob'));
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob | null> {
  try {
    const res = await fetch(dataUrl);
    return await res.blob();
  } catch {
    return null;
  }
}

const MAX_EMBED_BLOB_BYTES = 120 * 1024 * 1024;

export async function serializeProjectFileJson(
  state: PersistedProjectState,
  embeddedMediaCache: Map<string, string>
): Promise<string> {
  const missingBlobAssetIds = state.assets
    .filter((a) => a.url.startsWith('blob:') && !embeddedMediaCache.has(a.id))
    .map((a) => a.id);

  if (missingBlobAssetIds.length > 0) {
    const blobs = await getMediaBlobsByIds(missingBlobAssetIds);
    // Also check OPFS & Server backup for any missing blobs so exported JSON stays portable
    for (const id of missingBlobAssetIds) {
      if (!blobs.has(id)) {
        const recovered =
          (await readMediaBlobFromOpfsBackup(id)) ??
          (await fetchMediaBlobFromServerBackup(id));
        if (recovered) {
          blobs.set(id, recovered);
        }
      }
    }
    for (const [id, blob] of blobs.entries()) {
      if (blob.size <= MAX_EMBED_BLOB_BYTES) {
        try {
          const dataUrl = await blobToDataUrl(blob);
          if (dataUrl) {
            embeddedMediaCache.set(id, dataUrl);
          }
        } catch {
          // Skip oversize/unreadable blob
        }
      }
    }
  }

  const serializableAssets = state.assets.map((asset) => {
    const cachedDataUrl = embeddedMediaCache.get(asset.id);
    if (cachedDataUrl) {
      return {
        ...asset,
        url: cachedDataUrl,
        thumbnailUrl: asset.type === 'image' ? cachedDataUrl : asset.thumbnailUrl,
      };
    }
    return asset;
  });

  return JSON.stringify(
    {
      app: 'Framecut',
      version: 1,
      savedAt: new Date().toISOString(),
      projectName: state.projectName,
      aspectRatio: state.aspectRatio,
      fps: state.fps,
      currentTime: state.currentTime,
      timelineZoom: state.timelineZoom ?? 68,
      snapEnabled: state.snapEnabled ?? true,
      assets: serializableAssets,
      clips: state.clips,
      trackSettings: state.trackSettings ?? DEFAULT_TRACK_SETTINGS,
      extraTrackIds: state.extraTrackIds,
      trackOrder: state.trackOrder,
      markers: state.markers,
    },
    null,
    2
  );
}

export async function downloadProjectRecordAsJson(
  record: StoredProjectRecord
): Promise<string> {
  const cache = new Map<string, string>();
  const json = await serializeProjectFileJson(record, cache);
  const rawName =
    record.savedFileName?.trim() ||
    `${(record.projectName || 'framecut-project')
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'framecut-project'}.framecut.json`;
  const finalName = rawName.toLowerCase().endsWith('.json')
    ? rawName
    : `${rawName}.framecut.json`;
  exportProjectJsonDownload(json, finalName);
  return finalName;
}

let activeFileWriteQueue: Promise<boolean> = Promise.resolve(true);

function isValidSerializedProjectJson(jsonContent: string): boolean {
  if (!jsonContent || typeof jsonContent !== 'string' || jsonContent.trim().length < 2) {
    return false;
  }
  const parsed = safeParseJsonText<{ app?: string; clips?: unknown; project?: { clips?: unknown } }>(
    jsonContent
  );
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
    return false;
  }
  return Array.isArray(parsed.data.clips) || Array.isArray(parsed.data.project?.clips);
}

export function writeProjectToHandle(
  handle: SaveFileHandleLike,
  jsonContent: string
): Promise<boolean> {
  if (!isValidSerializedProjectJson(jsonContent)) {
    return Promise.resolve(false);
  }
  activeFileWriteQueue = activeFileWriteQueue
    .catch(() => false)
    .then(async () => {
      try {
        const writable = await handle.createWritable();
        await writable.write(jsonContent);
        await writable.close();
        return true;
      } catch {
        return false;
      }
    });
  return activeFileWriteQueue;
}

export async function writeProjectBackupToDirectory(
  dirHandle: SaveDirectoryHandleLike,
  fileName: string,
  jsonContent: string
): Promise<void> {
  if (!dirHandle || !isValidSerializedProjectJson(jsonContent) || !dirHandle.getDirectoryHandle) {
    return;
  }
  try {
    const backupsDir = await dirHandle.getDirectoryHandle('backups', { create: true });
    const backupFileName = fileName.toLowerCase().endsWith('.json')
      ? fileName
      : `${fileName}.framecut.json`;
    const backupHandle = await backupsDir.getFileHandle(backupFileName, { create: true });
    await writeProjectToHandle(backupHandle, jsonContent);
  } catch {
    // Best-effort secondary backup inside linked folder
  }
}

// ---- Browser OPFS (Origin Private File System) Non-Destructive Backup Folder ----
async function getOpfsBackupDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_BACKUP_DIR_NAME, { create: true });
  } catch {
    return null;
  }
}

async function writeProjectToOpfsBackup(record: StoredProjectRecord): Promise<void> {
  try {
    const backupDir = await getOpfsBackupDir();
    if (!backupDir) return;

    const clean = sanitizeMirrorProject(record, true);
    const json = JSON.stringify(
      {
        app: 'Framecut',
        version: 1,
        backedUpAt: Date.now(),
        savedAt: new Date().toISOString(),
        id: clean.id,
        projectName: clean.projectName,
        aspectRatio: clean.aspectRatio,
        fps: clean.fps,
        currentTime: clean.currentTime,
        timelineZoom: clean.timelineZoom,
        snapEnabled: clean.snapEnabled,
        assets: clean.assets,
        clips: clean.clips,
        trackSettings: clean.trackSettings,
        extraTrackIds: clean.extraTrackIds,
        trackOrder: clean.trackOrder,
        markers: clean.markers,
        project: clean,
      },
      null,
      2
    );
    const safeId = clean.id.replace(/[^a-zA-Z0-9._-]+/g, '-');
    const fileHandle = await backupDir.getFileHandle(`${safeId}.framecut.json`, { create: true });

    // Preserve a non-empty snapshot in OPFS _snapshots if incoming timeline became empty
    if (clean.clips.length === 0 && clean.assets.length === 0) {
      try {
        const existingFile = await fileHandle.getFile();
        if (existingFile.size > 0) {
          const prevText = await existingFile.text();
          const prevParsed = safeParseJsonText<{ project?: StoredProjectRecord }>(prevText);
          const prevProj = prevParsed.ok ? prevParsed.data?.project : null;
          if (prevProj && (prevProj.clips?.length > 0 || prevProj.assets?.length > 0)) {
            const snapDir = await backupDir.getDirectoryHandle(OPFS_SNAPSHOTS_DIR_NAME, { create: true });
            const snapHandle = await snapDir.getFileHandle(
              `${safeId}__pre-clear-${Date.now()}.framecut.json`,
              { create: true }
            );
            const snapWritable = await snapHandle.createWritable();
            await snapWritable.write(prevText);
            await snapWritable.close();
          }
        }
      } catch {
        // ignore snapshot check failure
      }
    }

    const writable = await fileHandle.createWritable();
    await writable.write(json);
    await writable.close();

    // Also save under the clean human-readable filename inside OPFS Backup Folder
    const rawNamed =
      clean.savedFileName?.trim() ||
      `${(clean.projectName || 'framecut-project').replace(/[^a-zA-Z0-9._-]+/g, '-') || 'framecut-project'}.framecut.json`;
    const cleanFileName = rawNamed.toLowerCase().endsWith('.json') ? rawNamed : `${rawNamed}.framecut.json`;
    if (cleanFileName !== `${safeId}.framecut.json`) {
      try {
        const namedHandle = await backupDir.getFileHandle(cleanFileName, { create: true });
        const namedWritable = await namedHandle.createWritable();
        await namedWritable.write(json);
        await namedWritable.close();
      } catch {
        // optional clean-named mirror
      }
    }
  } catch {
    // OPFS unavailable in current context
  }
}

async function readAllOpfsBackupProjects(): Promise<StoredProjectRecord[]> {
  try {
    const backupDir = await getOpfsBackupDir();
    if (!backupDir) return [];
    const iterable = backupDir as FileSystemDirectoryHandle & {
      entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
    };
    if (typeof iterable.entries !== 'function') return [];
    const results: StoredProjectRecord[] = [];
    for await (const [name, handle] of iterable.entries()) {
      const lower = name.toLowerCase();
      if (handle.kind !== 'file' || (!lower.endsWith('.framecut.json') && (!lower.endsWith('.json') || lower.endsWith('.meta.json')))) continue;
      try {
        const file = await (handle as FileSystemFileHandle).getFile();
        const text = await file.text();
        const parsed = safeParseJsonText<{ project?: unknown } | Record<string, unknown>>(text);
        if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') continue;
        const candidate =
          'project' in parsed.data && parsed.data.project ? parsed.data.project : parsed.data;
        const normalized = normalizeCandidateProjectRecord(candidate);
        if (normalized) results.push(normalized);
      } catch {
        // skip unreadable OPFS file
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function writeMediaBlobToOpfsBackup(assetId: string, blob: Blob, name: string): Promise<void> {
  try {
    const backupDir = await getOpfsBackupDir();
    if (!backupDir) return;
    const mediaDir = await backupDir.getDirectoryHandle(OPFS_MEDIA_DIR_NAME, { create: true });
    const safeId = assetId.replace(/[^a-zA-Z0-9._-]+/g, '-');
    // Skip re-writing if already stored
    try {
      const existing = await mediaDir.getFileHandle(`${safeId}.bin`);
      const existingFile = await existing.getFile();
      if (existingFile.size === blob.size) return;
    } catch {
      // does not exist yet
    }
    const fh = await mediaDir.getFileHandle(`${safeId}.bin`, { create: true });
    const writable = await fh.createWritable();
    await writable.write(blob);
    await writable.close();

    const metaFh = await mediaDir.getFileHandle(`${safeId}.meta.json`, { create: true });
    const metaWritable = await metaFh.createWritable();
    await metaWritable.write(JSON.stringify({ id: assetId, name, type: blob.type || 'application/octet-stream' }));
    await metaWritable.close();
  } catch {
    // ignore OPFS media backup failure
  }
}

async function readMediaBlobFromOpfsBackup(assetId: string): Promise<Blob | null> {
  try {
    const backupDir = await getOpfsBackupDir();
    if (!backupDir) return null;
    const mediaDir = await backupDir.getDirectoryHandle(OPFS_MEDIA_DIR_NAME, { create: false });
    const safeId = assetId.replace(/[^a-zA-Z0-9._-]+/g, '-');
    const fh = await mediaDir.getFileHandle(`${safeId}.bin`, { create: false });
    const file = await fh.getFile();
    let mimeType = file.type;
    try {
      const metaFh = await mediaDir.getFileHandle(`${safeId}.meta.json`, { create: false });
      const metaFile = await metaFh.getFile();
      const meta = JSON.parse(await metaFile.text()) as { type?: string };
      if (meta.type) mimeType = meta.type;
    } catch {
      // ignore missing meta
    }
    return mimeType ? new Blob([file], { type: mimeType }) : file;
  } catch {
    return null;
  }
}

const uploadedMediaBackupIds = new Set<string>();

async function uploadMediaBlobToServerBackup(assetId: string, blob: Blob, name: string): Promise<void> {
  if (typeof fetch !== 'function' || !assetId || blob.size <= 0) return;
  if (uploadedMediaBackupIds.has(assetId)) return;
  if (blob.size > 240 * 1024 * 1024) return;
  uploadedMediaBackupIds.add(assetId);
  const mimeType = blob.type || 'application/octet-stream';
  const encodedName = encodeURIComponent(name || assetId);
  const CHUNK_THRESHOLD = 8 * 1024 * 1024;
  const CHUNK_SIZE = 4 * 1024 * 1024;

  try {
    if (blob.size <= CHUNK_THRESHOLD) {
      const res = await fetch(`/api/projects/media/${encodeURIComponent(assetId)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-asset-type': mimeType,
          'x-asset-name': encodedName,
        },
        body: blob,
      });
      if (!res.ok || (res.headers.get('content-type') || '').toLowerCase().includes('text/html')) {
        uploadedMediaBackupIds.delete(assetId);
      }
      return;
    }

    const totalChunks = Math.ceil(blob.size / CHUNK_SIZE);
    for (let idx = 0; idx < totalChunks; idx++) {
      const slice = blob.slice(idx * CHUNK_SIZE, Math.min(blob.size, (idx + 1) * CHUNK_SIZE));
      const chunkRes = await fetch(
        `/api/projects/media/${encodeURIComponent(assetId)}/chunk`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-chunk-index': String(idx),
            'x-total-chunks': String(totalChunks),
          },
          body: slice,
        }
      );
      if (
        !chunkRes.ok ||
        (chunkRes.headers.get('content-type') || '').toLowerCase().includes('text/html')
      ) {
        uploadedMediaBackupIds.delete(assetId);
        return;
      }
    }

    const finRes = await fetch(
      `/api/projects/media/${encodeURIComponent(assetId)}/finalize`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name || assetId,
          type: mimeType,
          totalSize: blob.size,
        }),
      }
    );
    if (!finRes.ok || (finRes.headers.get('content-type') || '').toLowerCase().includes('text/html')) {
      uploadedMediaBackupIds.delete(assetId);
    }
  } catch {
    uploadedMediaBackupIds.delete(assetId);
  }
}

async function fetchMediaBlobFromServerBackup(assetId: string): Promise<Blob | null> {
  if (typeof fetch !== 'function' || !assetId) return null;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(`/api/projects/media/${encodeURIComponent(assetId)}`, {
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return await res.blob();
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

const serverBackupTimerByProject = new Map<string, number>();

async function postProjectToServerBackup(
  record: StoredProjectRecord,
  opts?: { allowEmptyOverwrite?: boolean; keepalive?: boolean }
): Promise<void> {
  if (typeof fetch !== 'function' || !record?.id) return;
  const payload = JSON.stringify({
    project: sanitizeMirrorProject(record, true),
    folderPath: record.savedFolderPath || getLastLinkedFolderPathFromLocalStorage() || 'HBL-Projects',
    fileName: record.savedFileName ?? undefined,
    allowEmptyOverwrite: Boolean(opts?.allowEmptyOverwrite),
  });
  try {
    await fetch('/api/projects/backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: Boolean(opts?.keepalive),
    });
  } catch {
    // Offline or server unavailable; localStorage + OPFS still keep backup safe
  }
}

async function fetchServerBackupProjects(): Promise<StoredProjectRecord[]> {
  if (typeof fetch !== 'function') return [];
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2200);
    try {
      const res = await fetch('/api/projects/backups', { signal: controller.signal });
      const parsed = await safeReadResponseJson<{ projects?: unknown[] }>(res, 'Server backup list');
      if (!parsed.ok || !Array.isArray(parsed.data?.projects)) return [];
      return parsed.data.projects
        .map((item) => normalizeCandidateProjectRecord(item))
        .filter((p): p is StoredProjectRecord => Boolean(p));
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    return [];
  }
}

export async function syncProjectBackupSafely(
  record: StoredProjectRecord,
  opts?: { immediateServerSync?: boolean; allowEmptyOverwrite?: boolean }
): Promise<void> {
  if (!record?.id) return;
  mirrorProjectRecordToLocalStorage(record);
  void writeProjectToOpfsBackup(record);

  if (opts?.immediateServerSync) {
    const prevTimer = serverBackupTimerByProject.get(record.id);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      serverBackupTimerByProject.delete(record.id);
    }
    await postProjectToServerBackup(record, { allowEmptyOverwrite: opts.allowEmptyOverwrite });
    return;
  }

  const prevTimer = serverBackupTimerByProject.get(record.id);
  if (prevTimer !== undefined) {
    window.clearTimeout(prevTimer);
  }
  const timer = window.setTimeout(() => {
    serverBackupTimerByProject.delete(record.id);
    void postProjectToServerBackup(record, { allowEmptyOverwrite: opts?.allowEmptyOverwrite });
  }, 450);
  serverBackupTimerByProject.set(record.id, timer);
}

export function flushProjectBackupOnUnload(record: StoredProjectRecord): void {
  if (!record?.id) return;
  mirrorProjectRecordToLocalStorage(record);
  if (record.savedFolderPath) {
    syncLinkedFolderLocalStorage(record);
  }
  try {
    const payload = JSON.stringify({
      project: sanitizeMirrorProject(record, false),
      folderPath: record.savedFolderPath || getLastLinkedFolderPathFromLocalStorage() || 'HBL-Projects',
      fileName: record.savedFileName ?? undefined,
    });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' && payload.length < 60_000) {
      const sent = navigator.sendBeacon(
        '/api/projects/backup',
        new Blob([payload], { type: 'application/json' })
      );
      if (sent) return;
    }
    if (typeof fetch === 'function') {
      void fetch('/api/projects/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    // ignore unload errors
  }
}

export async function ensureHandleWritePermission(
  handle: SaveFileHandleLike | SaveDirectoryHandleLike,
  promptUserIfNeeded: boolean
): Promise<boolean> {
  try {
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return true;
      if (promptUserIfNeeded && typeof handle.requestPermission === 'function') {
        const requested = await handle.requestPermission({ mode: 'readwrite' });
        return requested === 'granted';
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function saveMediaBlobToDb(
  assetId: string,
  blob: Blob,
  name: string
): Promise<void> {
  void writeMediaBlobToOpfsBackup(assetId, blob, name);
  void uploadMediaBlobToServerBackup(assetId, blob, name);
  try {
    const db = await openProjectDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, 'readwrite');
      const store = tx.objectStore(MEDIA_STORE);
      const row: MediaBlobRow = {
        id: assetId,
        blob,
        name,
        type: blob.type,
      };
      store.put(row);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Graceful fallback: OPFS and Server backup still retain the blob
  }
}

export async function saveMediaBlobsToDb(
  entries: Array<{ assetId: string; blob: Blob; name: string }>
): Promise<void> {
  if (entries.length === 0) return;
  for (const item of entries) {
    void writeMediaBlobToOpfsBackup(item.assetId, item.blob, item.name);
    void uploadMediaBlobToServerBackup(item.assetId, item.blob, item.name);
  }
  const CHUNK_SIZE = 100;
  try {
    const db = await openProjectDb();
    for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
      const chunk = entries.slice(i, i + CHUNK_SIZE);
      await new Promise<void>((resolve) => {
        const tx = db.transaction(MEDIA_STORE, 'readwrite');
        const store = tx.objectStore(MEDIA_STORE);
        for (const item of chunk) {
          const row: MediaBlobRow = {
            id: item.assetId,
            blob: item.blob,
            name: item.name,
            type: item.blob.type,
          };
          store.put(row);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
    db.close();
  } catch {
    // Graceful fallback if storage quota is exceeded
  }
}

/**
 * Only deletes media blobs that are NOT referenced by ANY saved project in IndexedDB
 * OR any backup snapshot in localStorage/OPFS.
 */
export async function pruneUnreferencedMediaBlobs(
  extraKeepAssetIds: Set<string> = new Set()
): Promise<void> {
  try {
    const localMirrors = readAllLocalStorageBackupProjects();
    const opfsMirrors = await readAllOpfsBackupProjects();
    const db = await openProjectDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([PROJECTS_STORE, MEDIA_STORE], 'readwrite');
      const projectsStore = tx.objectStore(PROJECTS_STORE);
      const mediaStore = tx.objectStore(MEDIA_STORE);

      const allProjectsReq = projectsStore.getAll();
      const mediaKeysReq = mediaStore.getAllKeys();
      let projectsRes: StoredProjectRecord[] = [];
      let mediaKeys: string[] = [];

      allProjectsReq.onsuccess = () => {
        projectsRes = (allProjectsReq.result as StoredProjectRecord[]) ?? [];
      };
      mediaKeysReq.onsuccess = () => {
        mediaKeys = (mediaKeysReq.result as string[]) ?? [];
      };

      tx.oncomplete = () => {
        const keepIds = new Set<string>(extraKeepAssetIds);
        for (const p of [...projectsRes, ...localMirrors, ...opfsMirrors]) {
          for (const a of p.assets ?? []) {
            keepIds.add(a.id);
          }
        }
        const toDelete = mediaKeys.filter((k) => !keepIds.has(k));
        if (toDelete.length === 0) {
          db.close();
          resolve();
          return;
        }
        const delTx = db.transaction(MEDIA_STORE, 'readwrite');
        const delStore = delTx.objectStore(MEDIA_STORE);
        for (const k of toDelete) {
          delStore.delete(k);
        }
        delTx.oncomplete = () => {
          db.close();
          resolve();
        };
        delTx.onerror = () => {
          db.close();
          resolve();
        };
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // ignore cleanup errors
  }
}

export function hydrateProjectAssetsFromBlobs(
  assets: MediaAsset[],
  blobMap: Map<string, Blob>
): MediaAsset[] {
  const restoredAssets: MediaAsset[] = [];

  for (const asset of assets) {
    if (asset.id === 'sample_ambient_audio') {
      const ambient = createSampleAmbientTrack(12);
      restoredAssets.push({
        ...asset,
        url: ambient.url,
        waveform: asset.waveform ?? ambient.waveform,
      });
      continue;
    }

    const storedBlob = blobMap.get(asset.id);
    if (storedBlob) {
      const freshUrl = URL.createObjectURL(storedBlob);
      restoredAssets.push({
        ...asset,
        url: freshUrl,
        thumbnailUrl: asset.type === 'image' ? freshUrl : asset.thumbnailUrl,
      });
      continue;
    }

    if (!asset.url.startsWith('blob:')) {
      restoredAssets.push(asset);
    }
  }

  return restoredAssets;
}

/**
 * Saves or updates a project record in the multi-project IndexedDB store AND backup layers.
 */
export async function saveProjectRecordToDb(
  record: StoredProjectRecord,
  opts?: { immediateServerBackup?: boolean; allowEmptyOverwrite?: boolean }
): Promise<void> {
  unmarkProjectExplicitlyDeleted(record.id);
  void syncProjectBackupSafely(record, {
    immediateServerSync: opts?.immediateServerBackup,
    allowEmptyOverwrite: opts?.allowEmptyOverwrite,
  });
  try {
    const db = await openProjectDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PROJECTS_STORE, 'readwrite');
      const store = tx.objectStore(PROJECTS_STORE);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Fallback mirrors in localStorage, OPFS, and server backup folder still preserve the project
  }
}

export async function setCurrentProjectIdInDb(projectId: string | null): Promise<void> {
  try {
    const db = await openProjectDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(APP_META_STORE, 'readwrite');
      const store = tx.objectStore(APP_META_STORE);
      const getReq = store.get('workspace_meta');
      getReq.onsuccess = () => {
        const existing = (getReq.result as WorkspaceMetaRow | undefined) ?? {
          id: 'workspace_meta',
          currentProjectId: null,
          sampleSeeded: true,
          legacyMigrated: true,
        };
        store.put({
          ...existing,
          id: 'workspace_meta',
          currentProjectId: projectId,
        });
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // ignore
  }
}

function mergeRecoveredProjects(
  idbProjects: StoredProjectRecord[],
  backupSources: StoredProjectRecord[][],
  explicitlyDeleted: Set<string>
): { merged: StoredProjectRecord[]; recoveredFromBackup: StoredProjectRecord[] } {
  const folderLinks = getAllProjectFolderLinksFromLocalStorage();
  const applyFolderLink = (p: StoredProjectRecord): StoredProjectRecord => {
    const link = folderLinks[p.id];
    if (!link) return p;
    return {
      ...p,
      hasSavedOnce: p.hasSavedOnce ?? true,
      savedFileName: p.savedFileName ?? link.fileName,
      savedFolderPath: p.savedFolderPath ?? link.folderPath,
    };
  };

  const idbIds = new Set(idbProjects.map((p) => p.id));
  const byId = new Map<string, StoredProjectRecord>();
  for (const p of idbProjects) {
    byId.set(p.id, applyFolderLink(p));
  }

  const recovered: StoredProjectRecord[] = [];
  for (const sourceList of backupSources) {
    for (const raw of sourceList) {
      if (!raw || !raw.id) continue;
      // Never resurrect a project the user explicitly confirmed deleting (unless it's still in IDB)
      if (explicitlyDeleted.has(raw.id) && !idbIds.has(raw.id)) {
        continue;
      }
      const candidate = applyFolderLink(raw);
      const existing = byId.get(candidate.id);
      if (!existing) {
        byId.set(candidate.id, candidate);
        recovered.push(candidate);
      } else {
        const existingEmpty = existing.clips.length === 0 && existing.assets.length === 0;
        const candidateRich = candidate.clips.length > 0 || candidate.assets.length > 0;
        // Heal an IndexedDB record if backup has newer data OR if IDB lost content while backup still has it
        if (candidate.updatedAt > existing.updatedAt || (existingEmpty && candidateRich)) {
          byId.set(candidate.id, candidate);
          recovered.push(candidate);
        }
      }
    }
  }

  const merged = Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  return { merged, recoveredFromBackup: recovered };
}

export async function bootstrapProjectsFromDb(): Promise<{
  projects: StoredProjectRecord[];
  currentProjectId: string | null;
}> {
  await requestPersistentBrowserStorage();

  const localMirrors = readAllLocalStorageBackupProjects();
  const [opfsMirrors, serverMirrors] = await Promise.all([
    readAllOpfsBackupProjects(),
    fetchServerBackupProjects(),
  ]);
  const explicitlyDeleted = getExplicitlyDeletedProjectIds();

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const db = await openProjectDb();
      const result = await new Promise<{
        projects: StoredProjectRecord[];
        currentProjectId: string | null;
      }>((resolve, reject) => {
        const tx = db.transaction(
          [PROJECTS_STORE, APP_META_STORE, STATE_STORE, FILE_HANDLE_STORE],
          'readwrite'
        );
        const projectsStore = tx.objectStore(PROJECTS_STORE);
        const metaStore = tx.objectStore(APP_META_STORE);
        const legacyStateStore = tx.objectStore(STATE_STORE);
        const handleStore = tx.objectStore(FILE_HANDLE_STORE);

        const projectsReq = projectsStore.getAll();
        const metaReq = metaStore.get('workspace_meta');
        const legacyReq = legacyStateStore.get('active_project');
        const legacyHandleReq = handleStore.get('active_target');

        let allProjects: StoredProjectRecord[] = [];
        let meta: WorkspaceMetaRow | undefined;
        let legacyState: LegacyProjectStateRow | undefined;
        let legacyTarget: StoredSaveTarget | undefined;

        projectsReq.onsuccess = () => {
          allProjects = (projectsReq.result as StoredProjectRecord[]) ?? [];
        };
        metaReq.onsuccess = () => {
          meta = metaReq.result as WorkspaceMetaRow | undefined;
        };
        legacyReq.onsuccess = () => {
          legacyState = legacyReq.result as LegacyProjectStateRow | undefined;
        };
        legacyHandleReq.onsuccess = () => {
          legacyTarget = legacyHandleReq.result as StoredSaveTarget | undefined;
        };

        tx.oncomplete = () => {
          const needsLegacyMigration = Boolean(legacyState && !meta?.legacyMigrated);
          const idbValidProjects = (allProjects ?? []).filter(
            (p): p is StoredProjectRecord => Boolean(p && typeof p === 'object' && typeof p.id === 'string')
          );

          const { merged: mergedProjects, recoveredFromBackup } = mergeRecoveredProjects(
            idbValidProjects,
            [localMirrors, opfsMirrors, serverMirrors],
            explicitlyDeleted
          );

          let finalProjects = mergedProjects;
          let currentId = meta?.currentProjectId ?? null;
          let sampleSeeded = meta?.sampleSeeded ?? false;
          let legacyMigrated = meta?.legacyMigrated ?? false;

          if (needsLegacyMigration && legacyState) {
            const migratedId = uid('proj');
            const migratedRecord: StoredProjectRecord = {
              id: migratedId,
              projectName: legacyState.projectName || 'Untitled Sequence',
              aspectRatio: legacyState.aspectRatio || '16:9',
              fps: legacyState.fps === 24 || legacyState.fps === 60 ? legacyState.fps : 30,
              currentTime: Number.isFinite(legacyState.currentTime) ? legacyState.currentTime : 0,
              assets: Array.isArray(legacyState.assets) ? legacyState.assets : [],
              clips: Array.isArray(legacyState.clips) ? legacyState.clips : [],
              createdAt: legacyState.updatedAt || Date.now(),
              updatedAt: legacyState.updatedAt || Date.now(),
              hasSavedOnce: legacyTarget?.hasSavedOnce ?? false,
              savedFileName: legacyTarget?.fileName ?? null,
              savedFolderPath: legacyTarget?.folderPath ?? null,
            };

            const writeTx = db.transaction(
              [PROJECTS_STORE, APP_META_STORE, FILE_HANDLE_STORE],
              'readwrite'
            );
            writeTx.objectStore(PROJECTS_STORE).put(migratedRecord);
            if (legacyTarget) {
              writeTx.objectStore(FILE_HANDLE_STORE).put({
                ...legacyTarget,
                id: migratedId,
              });
            }
            for (const rec of recoveredFromBackup) {
              writeTx.objectStore(PROJECTS_STORE).put(rec);
            }
            finalProjects.push(migratedRecord);
            currentId = migratedId;
            legacyMigrated = true;
            sampleSeeded = true;
            writeTx.objectStore(APP_META_STORE).put({
              id: 'workspace_meta',
              currentProjectId: currentId,
              sampleSeeded,
              legacyMigrated,
            });
            writeTx.oncomplete = () => {
              db.close();
              finalProjects.sort((a, b) => b.updatedAt - a.updatedAt);
              resolve({ projects: finalProjects, currentProjectId: currentId });
            };
            writeTx.onerror = () => {
              db.close();
              finalProjects.sort((a, b) => b.updatedAt - a.updatedAt);
              resolve({ projects: finalProjects, currentProjectId: currentId });
            };
            return;
          }

          // Re-persist any recovered backup projects back into IndexedDB
          if (recoveredFromBackup.length > 0) {
            const healTx = db.transaction([PROJECTS_STORE, APP_META_STORE], 'readwrite');
            const healProjectsStore = healTx.objectStore(PROJECTS_STORE);
            for (const rec of recoveredFromBackup) {
              healProjectsStore.put(rec);
            }
            healTx.objectStore(APP_META_STORE).put({
              id: 'workspace_meta',
              currentProjectId: currentId && finalProjects.some((p) => p.id === currentId) ? currentId : finalProjects[0]?.id ?? null,
              sampleSeeded: true,
              legacyMigrated: true,
            });
            healTx.oncomplete = () => {
              db.close();
              resolve({
                projects: finalProjects,
                currentProjectId:
                  currentId && finalProjects.some((p) => p.id === currentId)
                    ? currentId
                    : finalProjects[0]?.id ?? null,
              });
            };
            healTx.onerror = () => {
              db.close();
              resolve({ projects: finalProjects, currentProjectId: finalProjects[0]?.id ?? null });
            };
            return;
          }

          // First-ever visit with zero projects anywhere: seed 1 sample project once
          const hasAnyBackupAnywhere =
            localMirrors.length > 0 || opfsMirrors.length > 0 || serverMirrors.length > 0;
          if (finalProjects.length === 0 && !sampleSeeded && !hasAnyBackupAnywhere) {
            const sample = buildSampleProject();
            const sampleId = 'proj_sample_horizon';
            const now = Date.now();
            const sampleRecord: StoredProjectRecord = {
              id: sampleId,
              projectName: 'Pacific Horizon Edit',
              aspectRatio: '16:9',
              fps: 30,
              currentTime: 0,
              assets: sample.assets.filter((a) => a.type !== 'motion'),
              clips: sample.clips,
              thumbnailDataUrl: sample.assets.find((a) => a.type === 'image')?.thumbnailUrl,
              createdAt: now,
              updatedAt: now,
              hasSavedOnce: false,
              savedFileName: null,
            };
            const seedTx = db.transaction([PROJECTS_STORE, APP_META_STORE], 'readwrite');
            seedTx.objectStore(PROJECTS_STORE).put(sampleRecord);
            seedTx.objectStore(APP_META_STORE).put({
              id: 'workspace_meta',
              currentProjectId: sampleId,
              sampleSeeded: true,
              legacyMigrated: true,
            });
            mirrorProjectRecordToLocalStorage(sampleRecord);
            finalProjects = [sampleRecord];
            currentId = sampleId;
            seedTx.oncomplete = () => {
              db.close();
              resolve({ projects: finalProjects, currentProjectId: currentId });
            };
            seedTx.onerror = () => {
              db.close();
              resolve({ projects: finalProjects, currentProjectId: currentId });
            };
            return;
          }

          // Mirror existing IDB projects outward so backup layers always stay synchronized
          for (const p of finalProjects) {
            mirrorProjectRecordToLocalStorage(p);
          }

          if (currentId && !finalProjects.some((p) => p.id === currentId)) {
            currentId = finalProjects[0]?.id ?? null;
          }

          db.close();
          finalProjects.sort((a, b) => b.updatedAt - a.updatedAt);
          resolve({ projects: finalProjects, currentProjectId: currentId });
        };

        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      });

      return result;
    } catch {
      if (attempt === 0) {
        await new Promise((r) => window.setTimeout(r, 120));
        continue;
      }
    }
  }

  // Even if IndexedDB completely fails, recover all projects from localStorage + OPFS + Server backup folder!
  const { merged } = mergeRecoveredProjects(
    [],
    [localMirrors, opfsMirrors, serverMirrors],
    explicitlyDeleted
  );
  return {
    projects: merged,
    currentProjectId: merged[0]?.id ?? null,
  };
}

export async function listProjectsFromDb(): Promise<StoredProjectRecord[]> {
  const localMirrors = readAllLocalStorageBackupProjects();
  const [opfsMirrors, serverMirrors] = await Promise.all([
    readAllOpfsBackupProjects(),
    fetchServerBackupProjects(),
  ]);
  const explicitlyDeleted = getExplicitlyDeletedProjectIds();

  try {
    const db = await openProjectDb();
    const list = await new Promise<StoredProjectRecord[]>((resolve, reject) => {
      const tx = db.transaction(PROJECTS_STORE, 'readonly');
      const req = tx.objectStore(PROJECTS_STORE).getAll();
      let res: StoredProjectRecord[] = [];
      req.onsuccess = () => {
        res = (req.result as StoredProjectRecord[]) ?? [];
      };
      tx.oncomplete = () => {
        db.close();
        resolve(res);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
    const valid = (list ?? []).filter(
      (p): p is StoredProjectRecord => Boolean(p && typeof p === 'object' && typeof p.id === 'string')
    );
    const { merged, recoveredFromBackup } = mergeRecoveredProjects(
      valid,
      [localMirrors, opfsMirrors, serverMirrors],
      explicitlyDeleted
    );
    for (const rec of recoveredFromBackup) {
      void saveProjectRecordToDb(rec);
    }
    return merged;
  } catch {
    const { merged } = mergeRecoveredProjects(
      [],
      [localMirrors, opfsMirrors, serverMirrors],
      explicitlyDeleted
    );
    return merged;
  }
}

export async function listBackupFolderProjects(): Promise<
  Array<StoredProjectRecord & { isArchivedFromHome: boolean }>
> {
  const localMirrors = readAllLocalStorageBackupProjects();
  const [opfsMirrors, serverMirrors] = await Promise.all([
    readAllOpfsBackupProjects(),
    fetchServerBackupProjects(),
  ]);
  let idbList: StoredProjectRecord[] = [];
  try {
    const db = await openProjectDb();
    idbList = await new Promise<StoredProjectRecord[]>((resolve) => {
      const tx = db.transaction(PROJECTS_STORE, 'readonly');
      const req = tx.objectStore(PROJECTS_STORE).getAll();
      let res: StoredProjectRecord[] = [];
      req.onsuccess = () => {
        res = (req.result as StoredProjectRecord[]) ?? [];
      };
      tx.oncomplete = () => {
        db.close();
        resolve(res);
      };
      tx.onerror = () => {
        db.close();
        resolve([]);
      };
    });
  } catch {
    // ignore
  }

  const activeIds = new Set(idbList.map((p) => p.id));
  const { merged } = mergeRecoveredProjects(
    idbList,
    [localMirrors, opfsMirrors, serverMirrors],
    new Set() // Include everything sitting in backup folders!
  );
  return merged.map((p) => ({
    ...p,
    isArchivedFromHome: !activeIds.has(p.id),
  }));
}

export async function restoreProjectFromBackup(
  projectId: string
): Promise<StoredProjectRecord | null> {
  if (!projectId) return null;
  unmarkProjectExplicitlyDeleted(projectId);
  const all = await listBackupFolderProjects();
  const target = all.find((p) => p.id === projectId);
  if (!target) return null;
  const cleanRecord: StoredProjectRecord = {
    ...target,
    updatedAt: Date.now(),
  };
  await saveProjectRecordToDb(cleanRecord, { immediateServerBackup: true });
  return cleanRecord;
}

export async function openProjectRecordFromDb(
  projectId: string
): Promise<StoredProjectRecord | null> {
  try {
    const db = await openProjectDb();
    const { project, mediaRows } = await new Promise<{
      project: StoredProjectRecord | undefined;
      mediaRows: MediaBlobRow[];
    }>((resolve, reject) => {
      const tx = db.transaction([PROJECTS_STORE, MEDIA_STORE], 'readonly');
      const projReq = tx.objectStore(PROJECTS_STORE).get(projectId);
      const mediaReq = tx.objectStore(MEDIA_STORE).getAll();
      let projRes: StoredProjectRecord | undefined;
      let mediaRes: MediaBlobRow[] = [];

      projReq.onsuccess = () => {
        projRes = projReq.result as StoredProjectRecord | undefined;
      };
      mediaReq.onsuccess = () => {
        mediaRes = (mediaReq.result as MediaBlobRow[]) ?? [];
      };
      tx.oncomplete = () => {
        db.close();
        resolve({ project: projRes, mediaRows: mediaRes });
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });

    let resolvedProject = project;
    if (!resolvedProject) {
      const backups = await listBackupFolderProjects();
      resolvedProject = backups.find((p) => p.id === projectId);
      if (resolvedProject) {
        await saveProjectRecordToDb(resolvedProject);
      }
    }
    if (!resolvedProject) return null;

    const blobMap = new Map(mediaRows.map((m) => [m.id, m.blob]));

    // Heal any missing media blobs from OPFS or Server backup folder
    const missingMediaAssets = (resolvedProject.assets ?? []).filter(
      (a) =>
        a.id !== 'sample_ambient_audio' &&
        a.type !== 'motion' &&
        typeof a.url === 'string' &&
        a.url.startsWith('blob:') &&
        !blobMap.has(a.id)
    );
    if (missingMediaAssets.length > 0) {
      await Promise.all(
        missingMediaAssets.map(async (asset) => {
          const restoredBlob =
            (await readMediaBlobFromOpfsBackup(asset.id)) ??
            (await fetchMediaBlobFromServerBackup(asset.id));
          if (restoredBlob) {
            blobMap.set(asset.id, restoredBlob);
            await saveMediaBlobToDb(asset.id, restoredBlob, asset.name);
          }
        })
      );
    }

    const folderLink = getProjectFolderLinkFromLocalStorage(resolvedProject.id);
    const restoredAssets = hydrateProjectAssetsFromBlobs(resolvedProject.assets ?? [], blobMap);

    return {
      ...resolvedProject,
      projectName: resolvedProject.projectName || 'Untitled Sequence',
      aspectRatio: resolvedProject.aspectRatio || '16:9',
      fps: resolvedProject.fps === 24 || resolvedProject.fps === 60 ? resolvedProject.fps : 30,
      currentTime: Number.isFinite(resolvedProject.currentTime) ? resolvedProject.currentTime : 0,
      assets: restoredAssets,
      clips: Array.isArray(resolvedProject.clips) ? resolvedProject.clips : [],
      hasSavedOnce: resolvedProject.hasSavedOnce ?? Boolean(folderLink),
      savedFileName: resolvedProject.savedFileName ?? folderLink?.fileName ?? null,
      savedFolderPath: resolvedProject.savedFolderPath ?? folderLink?.folderPath ?? null,
    };
  } catch {
    // Last-resort fallback from backup mirrors if IndexedDB threw
    const backups = await listBackupFolderProjects();
    const target = backups.find((p) => p.id === projectId);
    if (!target) return null;
    const blobMap = new Map<string, Blob>();
    for (const asset of target.assets ?? []) {
      if (asset.id === 'sample_ambient_audio' || asset.type === 'motion') continue;
      if (typeof asset.url === 'string' && asset.url.startsWith('blob:')) {
        const blob =
          (await readMediaBlobFromOpfsBackup(asset.id)) ??
          (await fetchMediaBlobFromServerBackup(asset.id));
        if (blob) blobMap.set(asset.id, blob);
      }
    }
    return {
      ...target,
      assets: hydrateProjectAssetsFromBlobs(target.assets ?? [], blobMap),
    };
  }
}

export async function deleteProjectFromDb(projectId: string): Promise<void> {
  // Record explicit user delete so auto-recovery won't unexpectedly bring it back to Home,
  // while NEVER deleting files from the Backup Folder (OPFS, Server disk, or OS linked folder)
  markProjectExplicitlyDeleted(projectId);
  unlinkProjectFolderFromLocalStorage(projectId);
  try {
    const db = await openProjectDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [PROJECTS_STORE, FILE_HANDLE_STORE, APP_META_STORE],
        'readwrite'
      );
      tx.objectStore(PROJECTS_STORE).delete(projectId);
      tx.objectStore(FILE_HANDLE_STORE).delete(projectId);
      const metaStore = tx.objectStore(APP_META_STORE);
      const metaReq = metaStore.get('workspace_meta');
      metaReq.onsuccess = () => {
        const meta = metaReq.result as WorkspaceMetaRow | undefined;
        if (meta && meta.currentProjectId === projectId) {
          metaStore.put({ ...meta, currentProjectId: null });
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // ignore
  }
}

export async function duplicateProjectInDb(
  sourceProjectId: string
): Promise<StoredProjectRecord | null> {
  const list = await listProjectsFromDb();
  const source = list.find((p) => p.id === sourceProjectId);
  if (!source) return null;

  const now = Date.now();
  const clone: StoredProjectRecord = {
    ...source,
    id: uid('proj'),
    projectName: `${source.projectName} Copy`,
    assets: source.assets.map((a) => ({ ...a })),
    clips: source.clips.map((c) => ({
      ...c,
      id: uid('clip'),
      textConfig: c.textConfig ? { ...c.textConfig } : undefined,
      keyframes: c.keyframes ? c.keyframes.map((k) => ({ ...k })) : undefined,
    })),
    createdAt: now,
    updatedAt: now,
    hasSavedOnce: false,
    savedFileName: null,
    savedFolderPath: null,
  };

  await saveProjectRecordToDb(clone, { immediateServerBackup: true });
  return clone;
}

export async function renameProjectInDb(
  projectId: string,
  newName: string
): Promise<StoredProjectRecord | null> {
  const cleanName = newName.trim() || 'Untitled Sequence';
  const list = await listProjectsFromDb();
  const target = list.find((p) => p.id === projectId);
  if (!target) return null;

  const updated: StoredProjectRecord = {
    ...target,
    projectName: cleanName,
    updatedAt: Date.now(),
  };
  await saveProjectRecordToDb(updated, { immediateServerBackup: true });
  syncLinkedFolderLocalStorage(updated);
  return updated;
}

export async function importProjectFileJsonToDb(
  jsonText: string
): Promise<StoredProjectRecord> {
  type RawProjectJsonShape = Partial<PersistedProjectState> & {
    assets?: MediaAsset[];
    clips?: TimelineClip[];
    project?: Partial<PersistedProjectState> & {
      assets?: MediaAsset[];
      clips?: TimelineClip[];
    };
  };
  const safeParsed = safeParseJsonText<RawProjectJsonShape>(jsonText, {
    fallbackMessage: 'Invalid HBL VidEdit project JSON file.',
  });
  if (!safeParsed.ok) {
    throw new Error(safeParsed.error);
  }
  const rawRoot = safeParsed.data;
  const parsed =
    rawRoot &&
    typeof rawRoot === 'object' &&
    !Array.isArray(rawRoot.clips) &&
    rawRoot.project &&
    typeof rawRoot.project === 'object'
      ? rawRoot.project
      : rawRoot;

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.clips)) {
    throw new Error('Invalid HBL VidEdit project file.');
  }

  const rawAssets = Array.isArray(parsed.assets) ? parsed.assets : [];
  const referencedIds = rawAssets.map((a) => a.id).filter(Boolean);
  const existingBlobMap = await getMediaBlobsByIds(referencedIds);
  const assetIdMap = new Map<string, string>();
  const importedAssets: MediaAsset[] = [];

  for (const asset of rawAssets) {
    if (asset.type === 'motion' || asset.id === 'sample_ambient_audio') {
      assetIdMap.set(asset.id, asset.id);
      importedAssets.push({ ...asset });
      continue;
    }

    const newAssetId = uid(asset.type === 'audio' ? 'aud' : asset.type === 'video' ? 'vid' : 'img');
    assetIdMap.set(asset.id, newAssetId);

    if (typeof asset.url === 'string' && asset.url.startsWith('data:')) {
      const blob = await dataUrlToBlob(asset.url);
      if (blob) {
        await saveMediaBlobToDb(newAssetId, blob, asset.name);
        importedAssets.push({
          ...asset,
          id: newAssetId,
          url: `blob:stored-${newAssetId}`,
          thumbnailUrl:
            asset.type === 'image' ? undefined : asset.thumbnailUrl,
        });
        continue;
      }
    }

    // If asset came from a backup JSON (`blob:stored-<id>`), heal its media binary from IDB/OPFS/Server backup
    const recoveredBlob =
      existingBlobMap.get(asset.id) ??
      (await readMediaBlobFromOpfsBackup(asset.id)) ??
      (await fetchMediaBlobFromServerBackup(asset.id));
    if (recoveredBlob) {
      await saveMediaBlobToDb(newAssetId, recoveredBlob, asset.name);
      importedAssets.push({
        ...asset,
        id: newAssetId,
        url: `blob:stored-${newAssetId}`,
        thumbnailUrl: asset.type === 'image' ? undefined : asset.thumbnailUrl,
      });
      continue;
    }

    importedAssets.push({
      ...asset,
      id: newAssetId,
    });
  }

  const importedClips: TimelineClip[] = (parsed.clips ?? []).map((clip) => ({
    ...clip,
    id: uid('clip'),
    assetId: assetIdMap.get(clip.assetId) ?? clip.assetId,
    textConfig: clip.textConfig ? { ...clip.textConfig } : undefined,
    keyframes: clip.keyframes ? clip.keyframes.map((k) => ({ ...k })) : undefined,
  }));

  const firstImgThumb =
    rawAssets.find((a) => a.type === 'image' && typeof a.url === 'string' && !a.url.startsWith('blob:'))
      ?.url ||
    rawAssets.find((a) => typeof a.thumbnailUrl === 'string' && !a.thumbnailUrl.startsWith('blob:'))
      ?.thumbnailUrl;

  const restoredTrackSettings: TrackSettingsMap = { ...DEFAULT_TRACK_SETTINGS };
  if (parsed.trackSettings && typeof parsed.trackSettings === 'object') {
    for (const [trackId, cfg] of Object.entries(parsed.trackSettings)) {
      if (cfg && typeof cfg === 'object') {
        restoredTrackSettings[trackId] = {
          locked: Boolean(cfg.locked),
          hidden: Boolean(cfg.hidden),
        };
      }
    }
  }

  const now = Date.now();
  const record: StoredProjectRecord = {
    id: uid('proj'),
    projectName: (parsed.projectName || 'Imported Sequence').trim(),
    aspectRatio:
      parsed.aspectRatio === '9:16' ||
      parsed.aspectRatio === '1:1' ||
      parsed.aspectRatio === '4:5'
        ? parsed.aspectRatio
        : '16:9',
    fps: parsed.fps === 24 || parsed.fps === 60 ? parsed.fps : 30,
    currentTime: Number.isFinite(parsed.currentTime) ? Number(parsed.currentTime) : 0,
    timelineZoom: typeof parsed.timelineZoom === 'number' ? parsed.timelineZoom : 68,
    snapEnabled: typeof parsed.snapEnabled === 'boolean' ? parsed.snapEnabled : true,
    assets: importedAssets,
    clips: importedClips,
    trackSettings: restoredTrackSettings,
    extraTrackIds: Array.isArray(parsed.extraTrackIds) ? parsed.extraTrackIds : undefined,
    trackOrder: Array.isArray(parsed.trackOrder) ? parsed.trackOrder : undefined,
    markers: Array.isArray(parsed.markers) ? (parsed.markers as TimelineMarker[]) : undefined,
    thumbnailDataUrl: firstImgThumb,
    createdAt: now,
    updatedAt: now,
    hasSavedOnce: false,
    savedFileName: null,
  };

  await saveProjectRecordToDb(record, { immediateServerBackup: true });
  await setCurrentProjectIdInDb(record.id);
  return record;
}

export function captureActivePreviewThumbnail(): string | undefined {
  try {
    const canvas = document.querySelector(
      'canvas[data-framecut-preview="true"]'
    ) as HTMLCanvasElement | null;
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) return undefined;

    const maxW = 360;
    const scale = Math.min(1, maxW / canvas.width);
    const outW = Math.max(96, Math.round(canvas.width * scale));
    const outH = Math.max(54, Math.round(canvas.height * scale));
    const off = document.createElement('canvas');
    off.width = outW;
    off.height = outH;
    const ctx = off.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(canvas, 0, 0, outW, outH);
    return off.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  }
}

export function getSafeFolderSlug(name: string, fallback = 'HBL-Project'): string {
  const cleaned = (name || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 72);
  return cleaned || fallback;
}

export interface ProjectFolderSaveProgress {
  current: number;
  total: number;
  label: string;
}

export interface ProjectFolderSaveResult {
  projectDirHandle: SaveDirectoryHandleLike;
  projectFileHandle: SaveFileHandleLike;
  folderName: string;
  fileName: string;
  mediaCount: number;
  totalBytes: number;
}

const PROJECT_FOLDER_MANIFEST_FILE = 'project.hblproj.json';

function inferExtensionForAsset(asset: MediaAsset, blob: Blob): string {
  const nameMatch = (asset.name || '').match(/\.([a-z0-9]{1,8})$/i);
  if (nameMatch) {
    return `.${nameMatch[1].toLowerCase()}`;
  }
  const mime = (blob.type || '').toLowerCase();
  if (mime.includes('mp4')) return '.mp4';
  if (mime.includes('webm')) return '.webm';
  if (mime.includes('quicktime') || mime.includes('mov')) return '.mov';
  if (mime.includes('png')) return '.png';
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('gif')) return '.gif';
  if (mime.includes('svg')) return '.svg';
  if (mime.includes('wav')) return '.wav';
  if (mime.includes('mpeg') || mime.includes('mp3')) return '.mp3';
  if (mime.includes('ogg')) return '.ogg';
  if (mime.includes('aac') || mime.includes('m4a')) return '.m4a';
  if (mime.includes('flac')) return '.flac';
  if (asset.type === 'video') return '.mp4';
  if (asset.type === 'audio') return '.wav';
  return '.png';
}

function sanitizeMediaFileName(rawName: string, ext: string, used: Set<string>): string {
  const stripped = (rawName || 'media')
    .trim()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9._ -]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'media';
  let candidate = `${stripped}${ext}`;
  let idx = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${stripped}_${idx}${ext}`;
    idx += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

async function writeTextToDirectoryFile(
  dirHandle: SaveDirectoryHandleLike,
  fileName: string,
  content: string
): Promise<SaveFileHandleLike> {
  const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();
  return fileHandle;
}

export async function saveProjectFolderBundle(
  record: StoredProjectRecord,
  parentDirHandle: SaveDirectoryHandleLike,
  requestedFolderName: string,
  includeMedia = true,
  onProgress?: (progress: ProjectFolderSaveProgress) => void
): Promise<ProjectFolderSaveResult> {
  const allowed = await ensureHandleWritePermission(parentDirHandle, true);
  if (!allowed) {
    throw new Error('Write permission was denied for the selected folder.');
  }

  const folderName = getSafeFolderSlug(requestedFolderName || record.projectName);
  const projectDirHandle =
    typeof parentDirHandle.getDirectoryHandle === 'function'
      ? await parentDirHandle.getDirectoryHandle(folderName, { create: true })
      : parentDirHandle;

  const mediaAssets = includeMedia
    ? record.assets.filter((a) => a.type !== 'motion' && a.id !== 'sample_ambient_audio')
    : [];
  const totalSteps = mediaAssets.length + 1;
  let mediaCount = 0;
  let totalBytes = 0;

  const manifestAssets: Array<MediaAsset & { folderMediaPath?: string }> = [];
  const mediaFileMap = new Map<string, string>();

  if (includeMedia && mediaAssets.length > 0 && typeof projectDirHandle.getDirectoryHandle === 'function') {
    const mediaDirHandle = await projectDirHandle.getDirectoryHandle('media', { create: true });
    const usedNames = new Set<string>();
    const blobMap = await getMediaBlobsByIds(mediaAssets.map((a) => a.id));

    for (let i = 0; i < mediaAssets.length; i++) {
      const asset = mediaAssets[i];
      onProgress?.({
        current: i + 1,
        total: totalSteps,
        label: `Copying ${asset.name || 'media file'} (${i + 1}/${mediaAssets.length})`,
      });

      let blob: Blob | null = blobMap.get(asset.id) ?? null;
      if (!blob) {
        blob =
          (await readMediaBlobFromOpfsBackup(asset.id)) ??
          (await fetchMediaBlobFromServerBackup(asset.id));
      }
      if (!blob && typeof asset.url === 'string' && asset.url.startsWith('data:')) {
        blob = await dataUrlToBlob(asset.url);
      }
      if (blob && blob.size > 0) {
        const ext = inferExtensionForAsset(asset, blob);
        const safeName = sanitizeMediaFileName(asset.name, ext, usedNames);
        const targetHandle = await mediaDirHandle.getFileHandle(safeName, { create: true });
        const writable = await targetHandle.createWritable();
        await writable.write(blob);
        await writable.close();
        const relPath = `media/${safeName}`;
        mediaFileMap.set(asset.id, relPath);
        mediaCount += 1;
        totalBytes += blob.size;
      }
    }
  }

  for (const asset of record.assets) {
    const relPath = mediaFileMap.get(asset.id);
    if (relPath) {
      manifestAssets.push({
        ...asset,
        url: relPath,
        thumbnailUrl: asset.type === 'image' ? undefined : asset.thumbnailUrl,
        folderMediaPath: relPath,
      });
    } else if (asset.type === 'motion' || asset.id === 'sample_ambient_audio') {
      manifestAssets.push({ ...asset });
    } else {
      manifestAssets.push({ ...asset });
    }
  }

  onProgress?.({
    current: totalSteps,
    total: totalSteps,
    label: `Saving ${PROJECT_FOLDER_MANIFEST_FILE}...`,
  });

  const manifestPayload = {
    app: 'HBL VidEdit',
    format: 'hbl-videdit-project-folder',
    version: 2,
    savedAt: new Date().toISOString(),
    folderName,
    projectName: record.projectName,
    aspectRatio: record.aspectRatio,
    fps: record.fps,
    currentTime: record.currentTime,
    timelineZoom: record.timelineZoom ?? 68,
    snapEnabled: record.snapEnabled ?? true,
    assets: manifestAssets,
    clips: record.clips,
    trackSettings: record.trackSettings ?? DEFAULT_TRACK_SETTINGS,
    extraTrackIds: record.extraTrackIds,
    trackOrder: record.trackOrder,
    markers: record.markers,
    thumbnailDataUrl: record.thumbnailDataUrl,
  };

  const json = JSON.stringify(manifestPayload, null, 2);
  const projectFileHandle = await writeTextToDirectoryFile(
    projectDirHandle,
    PROJECT_FOLDER_MANIFEST_FILE,
    json
  );
  totalBytes += json.length;

  const readme = [
    `HBL VidEdit — Portable Project Folder`,
    `=====================================`,
    `Project: ${record.projectName}`,
    `Saved: ${new Date().toLocaleString()}`,
    `Media Files: ${mediaCount}`,
    ``,
    `How to open this project again anytime:`,
    `1. Open HBL VidEdit.`,
    `2. Click "Open Project Folder" on the Projects Home screen.`,
    `3. Select this folder ("${folderName}").`,
    ``,
    `Keep "project.hblproj.json" and the "media/" folder together inside this folder.`,
  ].join('\r\n');
  await writeTextToDirectoryFile(projectDirHandle, 'README.txt', readme);

  return {
    projectDirHandle,
    projectFileHandle,
    folderName,
    fileName: PROJECT_FOLDER_MANIFEST_FILE,
    mediaCount,
    totalBytes,
  };
}

export async function importProjectFolderFilesToDb(
  fileList: FileList | File[]
): Promise<StoredProjectRecord> {
  const files = Array.from(fileList);
  if (files.length === 0) {
    throw new Error('Selected folder is empty.');
  }

  const getRelPath = (f: File): string => {
    const ext = f as File & { webkitRelativePath?: string };
    return (ext.webkitRelativePath || f.name || '').replace(/\\/g, '/');
  };

  // Pick the project manifest file
  const manifestCandidates = files.filter((f) => {
    const lower = f.name.toLowerCase();
    return (
      lower === PROJECT_FOLDER_MANIFEST_FILE ||
      lower.endsWith('.hblproj.json') ||
      lower.endsWith('.framecut.json') ||
      lower === 'project.json' ||
      lower.endsWith('.json')
    );
  });
  manifestCandidates.sort((a, b) => {
    const score = (name: string) => {
      const l = name.toLowerCase();
      if (l === PROJECT_FOLDER_MANIFEST_FILE) return 0;
      if (l.endsWith('.hblproj.json')) return 1;
      if (l.endsWith('.framecut.json')) return 2;
      if (l === 'project.json') return 3;
      return 4;
    };
    return score(a.name) - score(b.name);
  });

  const manifestFile = manifestCandidates[0];
  if (!manifestFile) {
    throw new Error(
      'No HBL VidEdit project file (project.hblproj.json) was found inside this folder.'
    );
  }

  const text = await manifestFile.text();
  type FolderManifestShape = Partial<PersistedProjectState> & {
    folderName?: string;
    thumbnailDataUrl?: string;
    assets?: Array<MediaAsset & { folderMediaPath?: string }>;
    clips?: TimelineClip[];
    project?: Partial<PersistedProjectState> & {
      assets?: Array<MediaAsset & { folderMediaPath?: string }>;
      clips?: TimelineClip[];
    };
  };
  const safeParsed = safeParseJsonText<FolderManifestShape>(text, {
    fallbackMessage: 'Invalid project.hblproj.json file inside folder.',
  });
  if (!safeParsed.ok) {
    throw new Error(safeParsed.error);
  }
  const root = safeParsed.data;
  const parsed =
    root &&
    typeof root === 'object' &&
    !Array.isArray(root.clips) &&
    root.project &&
    typeof root.project === 'object'
      ? root.project
      : root;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.clips)) {
    throw new Error('Selected project folder does not contain a valid timeline.');
  }

  // Build quick lookup map of all media files inside the folder
  const bySubPath = new Map<string, File>();
  const byBaseName = new Map<string, File>();
  let detectedRootFolder = '';
  for (const f of files) {
    const rel = getRelPath(f);
    const parts = rel.split('/').filter(Boolean);
    if (!detectedRootFolder && parts.length > 1) {
      detectedRootFolder = parts[0];
    }
    const withoutRoot = parts.length > 1 ? parts.slice(1).join('/') : rel;
    bySubPath.set(withoutRoot.toLowerCase(), f);
    byBaseName.set(f.name.toLowerCase(), f);
  }

  const rawAssets = Array.isArray(parsed.assets) ? parsed.assets : [];
  const assetIdMap = new Map<string, string>();
  const importedAssets: MediaAsset[] = [];

  for (const asset of rawAssets) {
    if (asset.type === 'motion' || asset.id === 'sample_ambient_audio') {
      assetIdMap.set(asset.id, asset.id);
      importedAssets.push({ ...asset });
      continue;
    }

    const newAssetId = uid(asset.type === 'audio' ? 'aud' : asset.type === 'video' ? 'vid' : 'img');
    assetIdMap.set(asset.id, newAssetId);

    const refPath = (asset.folderMediaPath || (typeof asset.url === 'string' && asset.url.startsWith('media/') ? asset.url : '')).replace(/\\/g, '/').toLowerCase();
    const matchedFile =
      (refPath ? bySubPath.get(refPath) : undefined) ||
      (refPath ? byBaseName.get(refPath.split('/').pop() || '') : undefined) ||
      byBaseName.get((asset.name || '').toLowerCase());

    if (matchedFile) {
      await saveMediaBlobToDb(newAssetId, matchedFile, asset.name || matchedFile.name);
      importedAssets.push({
        ...asset,
        id: newAssetId,
        url: `blob:stored-${newAssetId}`,
        thumbnailUrl: asset.type === 'image' ? undefined : asset.thumbnailUrl,
      });
      continue;
    }

    if (typeof asset.url === 'string' && asset.url.startsWith('data:')) {
      const blob = await dataUrlToBlob(asset.url);
      if (blob) {
        await saveMediaBlobToDb(newAssetId, blob, asset.name);
        importedAssets.push({
          ...asset,
          id: newAssetId,
          url: `blob:stored-${newAssetId}`,
          thumbnailUrl: asset.type === 'image' ? undefined : asset.thumbnailUrl,
        });
        continue;
      }
    }

    importedAssets.push({
      ...asset,
      id: newAssetId,
    });
  }

  const importedClips: TimelineClip[] = (parsed.clips ?? []).map((clip) => ({
    ...clip,
    id: uid('clip'),
    assetId: assetIdMap.get(clip.assetId) ?? clip.assetId,
    textConfig: clip.textConfig ? { ...clip.textConfig } : undefined,
    keyframes: clip.keyframes ? clip.keyframes.map((k) => ({ ...k })) : undefined,
  }));

  const restoredTrackSettings: TrackSettingsMap = { ...DEFAULT_TRACK_SETTINGS };
  if (parsed.trackSettings && typeof parsed.trackSettings === 'object') {
    for (const [trackId, cfg] of Object.entries(parsed.trackSettings)) {
      if (cfg && typeof cfg === 'object') {
        restoredTrackSettings[trackId] = {
          locked: Boolean(cfg.locked),
          hidden: Boolean(cfg.hidden),
        };
      }
    }
  }

  const now = Date.now();
  const folderLabel = detectedRootFolder || root.folderName || getSafeFolderSlug(parsed.projectName || 'Project');
  const record: StoredProjectRecord = {
    id: uid('proj'),
    projectName: (parsed.projectName || folderLabel || 'Imported Project').trim(),
    aspectRatio:
      parsed.aspectRatio === '9:16' ||
      parsed.aspectRatio === '1:1' ||
      parsed.aspectRatio === '4:5'
        ? parsed.aspectRatio
        : '16:9',
    fps: parsed.fps === 24 || parsed.fps === 60 ? parsed.fps : 30,
    currentTime: Number.isFinite(parsed.currentTime) ? Number(parsed.currentTime) : 0,
    timelineZoom: typeof parsed.timelineZoom === 'number' ? parsed.timelineZoom : 68,
    snapEnabled: typeof parsed.snapEnabled === 'boolean' ? parsed.snapEnabled : true,
    assets: importedAssets,
    clips: importedClips,
    trackSettings: restoredTrackSettings,
    extraTrackIds: Array.isArray(parsed.extraTrackIds) ? parsed.extraTrackIds : undefined,
    trackOrder: Array.isArray(parsed.trackOrder) ? parsed.trackOrder : undefined,
    markers: Array.isArray(parsed.markers) ? (parsed.markers as TimelineMarker[]) : undefined,
    thumbnailDataUrl: root.thumbnailDataUrl,
    createdAt: now,
    updatedAt: now,
    hasSavedOnce: true,
    savedFileName: manifestFile.name,
    savedFolderPath: folderLabel,
  };

  await saveProjectRecordToDb(record, { immediateServerBackup: true });
  await setCurrentProjectIdInDb(record.id);
  return record;
}
