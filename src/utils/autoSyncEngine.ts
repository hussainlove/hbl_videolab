import { KenBurnsPreset, KeyframeEasing, TransitionType } from '../types/editor';

export type AutoSyncMode = 'smart' | 'even' | 'energy';
export type AutoSyncMotionOrder = 'cycle' | 'shuffle';

export interface ImageMotionPreset {
  id: string;
  label: string;
  shortLabel: string;
  kenBurns: KenBurnsPreset;
  panZoomStartScale: number;
  panZoomEndScale: number;
  panZoomStartX: number;
  panZoomStartY: number;
  panZoomEndX: number;
  panZoomEndY: number;
  panZoomEasing: KeyframeEasing;
}

export interface AutoSyncFolderScan {
  folderName: string;
  audioFiles: File[];
  imageFiles: File[];
  ignoredCount: number;
}

export interface VoiceoverAnalysisResult {
  durationSec: number;
  sampleRate: number;
  pauseMarkers: number[];
  energyEnvelope: number[];
  windowSec: number;
}

export interface AutoSyncSlot {
  index: number;
  file: File;
  startTime: number;
  endTime: number;
  duration: number;
  motion: ImageMotionPreset;
  transitionIn: TransitionType;
  transitionInDuration: number;
  anchorType: 'pause' | 'energy' | 'even';
}

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.flac',
  '.opus',
  '.wma',
  '.mp2',
  '.aiff',
  '.aif',
]);

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
  '.jfif',
  '.tif',
  '.tiff',
]);

export const IMAGE_MOTION_VARIETY_PRESETS: ImageMotionPreset[] = [
  {
    id: 'push-in-center',
    label: 'Slow Push-In Center',
    shortLabel: 'Push-In',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 102,
    panZoomEndScale: 116,
    panZoomStartX: 0,
    panZoomStartY: 0,
    panZoomEndX: 0,
    panZoomEndY: 0,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'drift-lr',
    label: 'Cinematic Pan Left → Right',
    shortLabel: 'Pan L→R',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 114,
    panZoomEndScale: 114,
    panZoomStartX: -4,
    panZoomStartY: 0,
    panZoomEndX: 4,
    panZoomEndY: 0,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'pull-out-reveal',
    label: 'Dramatic Pull-Out Reveal',
    shortLabel: 'Pull-Out',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 118,
    panZoomEndScale: 102,
    panZoomStartX: 0,
    panZoomStartY: 0,
    panZoomEndX: 0,
    panZoomEndY: 0,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'drift-rl',
    label: 'Cinematic Pan Right → Left',
    shortLabel: 'Pan R→L',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 114,
    panZoomEndScale: 114,
    panZoomStartX: 4,
    panZoomStartY: 0,
    panZoomEndX: -4,
    panZoomEndY: 0,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'tilt-up-sweep',
    label: 'Smooth Tilt Up Sweep',
    shortLabel: 'Tilt Up',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 115,
    panZoomEndScale: 115,
    panZoomStartX: 0,
    panZoomStartY: 3.5,
    panZoomEndX: 0,
    panZoomEndY: -3.5,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'diag-nw-rise',
    label: 'Diagonal Push NW',
    shortLabel: 'Diag NW',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 105,
    panZoomEndScale: 118,
    panZoomStartX: 3,
    panZoomStartY: 2.5,
    panZoomEndX: -3,
    panZoomEndY: -2.5,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'tilt-down-sweep',
    label: 'Smooth Tilt Down Sweep',
    shortLabel: 'Tilt Down',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 115,
    panZoomEndScale: 115,
    panZoomStartX: 0,
    panZoomStartY: -3.5,
    panZoomEndX: 0,
    panZoomEndY: 3.5,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'diag-se-pull',
    label: 'Diagonal Pull SE',
    shortLabel: 'Diag SE',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 118,
    panZoomEndScale: 104,
    panZoomStartX: -3,
    panZoomStartY: -2.5,
    panZoomEndX: 3,
    panZoomEndY: 2.5,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'focus-drift-right',
    label: 'Focus Push Right',
    shortLabel: 'Focus R',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 104,
    panZoomEndScale: 118,
    panZoomStartX: -3,
    panZoomStartY: 0.5,
    panZoomEndX: 2.5,
    panZoomEndY: -1.5,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'wide-pull-left',
    label: 'Wide Pull Left',
    shortLabel: 'Pull L',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 118,
    panZoomEndScale: 103,
    panZoomStartX: 2.5,
    panZoomStartY: -1.2,
    panZoomEndX: -3,
    panZoomEndY: 1,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'vertical-push-up',
    label: 'Horizon Push Up',
    shortLabel: 'Push Up',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 105,
    panZoomEndScale: 117,
    panZoomStartX: 0,
    panZoomStartY: 2.8,
    panZoomEndX: 0,
    panZoomEndY: -2,
    panZoomEasing: 'ease-in-out',
  },
  {
    id: 'vertical-pull-down',
    label: 'Aerial Pull Down',
    shortLabel: 'Pull Down',
    kenBurns: 'pan-zoom',
    panZoomStartScale: 118,
    panZoomEndScale: 105,
    panZoomStartX: 0,
    panZoomStartY: -2.4,
    panZoomEndX: 0,
    panZoomEndY: 2.2,
    panZoomEasing: 'ease-in-out',
  },
];

const AUTO_SYNC_TRANSITIONS: TransitionType[] = [
  'dissolve',
  'wipe-left',
  'dip-black',
  'slide-left',
  'blur-dissolve',
  'zoom-in',
];

function getExtLower(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export function isVoiceoverAudioFile(file: File): boolean {
  const ext = getExtLower(file.name);
  if (AUDIO_EXTENSIONS.has(ext)) return true;
  if (file.type && file.type.startsWith('audio/')) return true;
  return false;
}

export function isSyncImageFile(file: File): boolean {
  const ext = getExtLower(file.name);
  if (IMAGE_EXTENSIONS.has(ext)) return true;
  if (file.type && file.type.startsWith('image/') && ext !== '.svg') return true;
  return false;
}

export function scanFolderFiles(rawFiles: FileList | File[], fallbackFolderName = 'Selected Folder'): AutoSyncFolderScan {
  const files = Array.from(rawFiles);
  const audioFiles: File[] = [];
  const imageFiles: File[] = [];
  let ignoredCount = 0;

  let detectedFolder = '';
  for (const file of files) {
    if (!detectedFolder) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const slash = rel.indexOf('/');
      if (slash > 0) {
        detectedFolder = rel.slice(0, slash);
      }
    }
    if (file.name.startsWith('._') || file.name === '.DS_Store' || file.name === 'Thumbs.db') {
      ignoredCount++;
      continue;
    }
    if (isVoiceoverAudioFile(file)) {
      audioFiles.push(file);
    } else if (isSyncImageFile(file)) {
      imageFiles.push(file);
    } else {
      ignoredCount++;
    }
  }

  audioFiles.sort((a, b) => naturalCompare(a.name, b.name));
  imageFiles.sort((a, b) => naturalCompare(a.name, b.name));

  return {
    folderName: detectedFolder || fallbackFolderName,
    audioFiles,
    imageFiles,
    ignoredCount,
  };
}

/**
 * Reads dropped files including nested directories via webkitGetAsEntry when supported.
 */
export async function collectDroppedFolderFiles(
  dataTransfer: DataTransfer
): Promise<{ files: File[]; folderName: string }> {
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((item) => {
      const fn = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null })
        .webkitGetAsEntry;
      return typeof fn === 'function' ? fn.call(item) : null;
    })
    .filter((e): e is FileSystemEntry => Boolean(e));

  if (entries.length === 0) {
    return {
      files: Array.from(dataTransfer.files || []),
      folderName: 'Dropped Files',
    };
  }

  const collected: File[] = [];
  let folderName = 'Dropped Files';
  const dirEntry = entries.find((e) => e.isDirectory);
  if (dirEntry) folderName = dirEntry.name;

  const readEntry = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      await new Promise<void>((resolve) => {
        (entry as FileSystemFileEntry).file(
          (f) => {
            collected.push(f);
            resolve();
          },
          () => resolve()
        );
      });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      const readAll = async (): Promise<FileSystemEntry[]> => {
        const out: FileSystemEntry[] = [];
        while (true) {
          const batch = await new Promise<FileSystemEntry[]>((resolve) => {
            reader.readEntries(
              (entriesBatch) => resolve(entriesBatch),
              () => resolve([])
            );
          });
          if (!batch.length) break;
          out.push(...batch);
        }
        return out;
      };
      const children = await readAll();
      for (const child of children) {
        await readEntry(child);
      }
    }
  };

  for (const entry of entries) {
    await readEntry(entry);
  }

  return { files: collected, folderName };
}

/**
 * Decodes a voiceover file locally in the browser to extract exact duration,
 * smoothed RMS energy envelope, and natural speech pause/breath timestamps.
 */
export async function analyzeVoiceoverForImageSync(file: File): Promise<VoiceoverAnalysisResult> {
  const windowSec = 0.05;
  const fallbackReadDuration = async (): Promise<number> => {
    return new Promise<number>((resolve) => {
      const url = URL.createObjectURL(file);
      const audio = document.createElement('audio');
      audio.preload = 'metadata';
      const cleanup = () => {
        URL.revokeObjectURL(url);
        audio.src = '';
      };
      audio.onloadedmetadata = () => {
        const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
        cleanup();
        resolve(dur);
      };
      audio.onerror = () => {
        cleanup();
        resolve(0);
      };
      audio.src = url;
    });
  };

  let audioCtx: AudioContext | null = null;
  try {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) {
      const dur = await fallbackReadDuration();
      return {
        durationSec: Math.max(1, dur || 10),
        sampleRate: 44100,
        pauseMarkers: [],
        energyEnvelope: [],
        windowSec,
      };
    }

    const arrayBuf = await file.arrayBuffer();
    audioCtx = new AudioCtxCtor();
    const decoded = await audioCtx.decodeAudioData(arrayBuf.slice(0));
    const durationSec = Math.max(0.5, decoded.duration);
    const sampleRate = decoded.sampleRate;
    const windowSamples = Math.max(1, Math.floor(sampleRate * windowSec));
    const totalWindows = Math.max(1, Math.floor(decoded.length / windowSamples));

    const ch0 = decoded.getChannelData(0);
    const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
    const energyEnvelope: number[] = new Array(totalWindows);

    let maxRms = 0;
    for (let w = 0; w < totalWindows; w++) {
      const start = w * windowSamples;
      const end = Math.min(decoded.length, start + windowSamples);
      let sumSq = 0;
      const step = Math.max(1, Math.floor((end - start) / 256));
      let count = 0;
      for (let i = start; i < end; i += step) {
        const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        sumSq += s * s;
        count++;
      }
      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
      energyEnvelope[w] = rms;
      if (rms > maxRms) maxRms = rms;
    }

    // Normalize envelope to [0, 1]
    const normFactor = maxRms > 1e-6 ? 1 / maxRms : 1;
    const sorted: number[] = [];
    for (let i = 0; i < totalWindows; i++) {
      const v = energyEnvelope[i] * normFactor;
      energyEnvelope[i] = v;
      sorted.push(v);
    }
    sorted.sort((a, b) => a - b);
    const p25 = sorted[Math.floor(sorted.length * 0.25)] ?? 0.05;
    const median = sorted[Math.floor(sorted.length * 0.5)] ?? 0.15;
    const silenceThreshold = Math.min(0.24, Math.max(0.035, p25 + (median - p25) * 0.45));

    // Detect clean pause midpoints (at least 180ms low-energy dip)
    const minPauseWindows = Math.max(3, Math.round(0.18 / windowSec));
    const pauseMarkers: number[] = [];
    let runStart = -1;
    for (let i = 0; i < totalWindows; i++) {
      if (energyEnvelope[i] <= silenceThreshold) {
        if (runStart < 0) runStart = i;
      } else if (runStart >= 0) {
        const len = i - runStart;
        if (len >= minPauseWindows) {
          const midSec = ((runStart + i) * 0.5) * windowSec;
          if (midSec >= 0.4 && midSec <= durationSec - 0.4) {
            pauseMarkers.push(Number(midSec.toFixed(2)));
          }
        }
        runStart = -1;
      }
    }

    return {
      durationSec,
      sampleRate,
      pauseMarkers,
      energyEnvelope,
      windowSec,
    };
  } catch {
    const dur = await fallbackReadDuration();
    return {
      durationSec: Math.max(1, dur || 10),
      sampleRate: 44100,
      pauseMarkers: [],
      energyEnvelope: [],
      windowSec,
    };
  } finally {
    if (audioCtx) {
      await audioCtx.close().catch(() => {});
    }
  }
}

function buildMotionSequence(count: number, order: AutoSyncMotionOrder): ImageMotionPreset[] {
  if (count <= 0) return [];
  const pool = [...IMAGE_MOTION_VARIETY_PRESETS];
  if (order === 'shuffle') {
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
  }
  const result: ImageMotionPreset[] = [];
  for (let i = 0; i < count; i++) {
    let pick = pool[i % pool.length];
    if (i > 0 && pick.id === result[i - 1].id) {
      pick = pool[(i + 1) % pool.length];
    }
    result.push(pick);
  }
  return result;
}

export function buildAutoSyncSchedule(options: {
  imageFiles: File[];
  analysis: VoiceoverAnalysisResult;
  mode: AutoSyncMode;
  motionOrder: AutoSyncMotionOrder;
  useTransitions: boolean;
  startAtSec?: number;
}): AutoSyncSlot[] {
  const {
    imageFiles,
    analysis,
    mode,
    motionOrder,
    useTransitions,
    startAtSec = 0,
  } = options;

  const count = imageFiles.length;
  if (count === 0) return [];

  const totalDur = Math.max(0.5 * count, analysis.durationSec);
  const minSlotDur = Math.min(totalDur / count * 0.62, Math.max(0.6, totalDur / count * 0.62));
  const avgDur = totalDur / count;
  const boundaries: number[] = [0];
  const anchorTypes: Array<'pause' | 'energy' | 'even'> = [];

  if (count > 1) {
    if (mode === 'even') {
      for (let i = 1; i < count; i++) {
        boundaries.push(Number((i * avgDur).toFixed(2)));
        anchorTypes.push('even');
      }
    } else if (mode === 'energy' && analysis.energyEnvelope.length > count * 2) {
      // Allocate slightly shorter beats to high-energy bursts and slightly longer to calm sections
      const env = analysis.energyEnvelope;
      const weights: number[] = [];
      for (let i = 0; i < count; i++) {
        const startIdx = Math.floor((i / count) * env.length);
        const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) / count) * env.length));
        let sum = 0;
        for (let k = startIdx; k < endIdx; k++) sum += env[k];
        const avgE = sum / Math.max(1, endIdx - startIdx);
        // Calm sections get slight breathing room; energetic sections cut a touch crisper
        weights.push(Math.max(0.68, Math.min(1.42, 1.24 - avgE * 0.65)));
      }
      const weightSum = weights.reduce((a, b) => a + b, 0);
      let cursor = 0;
      for (let i = 0; i < count - 1; i++) {
        cursor += (weights[i] / weightSum) * totalDur;
        // Snap lightly to nearest natural pause within ±0.8s
        let chosen = cursor;
        let type: 'pause' | 'energy' = 'energy';
        let bestDist = 0.85;
        for (const p of analysis.pauseMarkers) {
          const d = Math.abs(p - cursor);
          if (d < bestDist && p - boundaries[i] >= minSlotDur && totalDur - p >= minSlotDur * (count - 1 - i)) {
            bestDist = d;
            chosen = p;
            type = 'pause';
          }
        }
        boundaries.push(Number(chosen.toFixed(2)));
        anchorTypes.push(type);
      }
    } else {
      // Smart Voice Pacing: snap target cut points to natural speech pauses
      const maxSearchWindow = Math.max(0.9, Math.min(2.6, avgDur * 0.48));
      const usedPauses = new Set<number>();
      for (let i = 1; i < count; i++) {
        const prevBound = boundaries[i - 1];
        const remainingCount = count - i;
        const ideal = i * avgDur;
        const minAllowed = prevBound + minSlotDur;
        const maxAllowed = totalDur - remainingCount * minSlotDur;

        let bestPause: number | null = null;
        let bestDist = maxSearchWindow;
        for (const pauseSec of analysis.pauseMarkers) {
          if (usedPauses.has(pauseSec)) continue;
          if (pauseSec < minAllowed || pauseSec > maxAllowed) continue;
          const dist = Math.abs(pauseSec - ideal);
          if (dist < bestDist) {
            bestDist = dist;
            bestPause = pauseSec;
          }
        }

        if (bestPause !== null) {
          usedPauses.add(bestPause);
          boundaries.push(Number(bestPause.toFixed(2)));
          anchorTypes.push('pause');
        } else {
          const clampedIdeal = Math.max(minAllowed, Math.min(maxAllowed, ideal));
          boundaries.push(Number(clampedIdeal.toFixed(2)));
          anchorTypes.push('even');
        }
      }
    }
  }
  boundaries.push(Number(totalDur.toFixed(2)));

  const motions = buildMotionSequence(count, motionOrder);
  const slots: AutoSyncSlot[] = [];

  for (let i = 0; i < count; i++) {
    const startRel = boundaries[i];
    const endRel = boundaries[i + 1];
    const duration = Math.max(0.4, Number((endRel - startRel).toFixed(2)));
    const trans: TransitionType =
      !useTransitions || i === 0
        ? 'none'
        : AUTO_SYNC_TRANSITIONS[(i - 1) % AUTO_SYNC_TRANSITIONS.length];
    const transDur = trans === 'none' ? 0 : Number(Math.min(0.45, Math.max(0.18, duration * 0.22)).toFixed(2));
    slots.push({
      index: i,
      file: imageFiles[i],
      startTime: Number((startAtSec + startRel).toFixed(2)),
      endTime: Number((startAtSec + endRel).toFixed(2)),
      duration,
      motion: motions[i],
      transitionIn: trans,
      transitionInDuration: transDur,
      anchorType: i === 0 ? 'even' : anchorTypes[i - 1] ?? 'even',
    });
  }

  return slots;
}

export function formatSyncClock(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}
