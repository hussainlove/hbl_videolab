import { CaptionCue, closeShortCaptionGaps, splitScriptIntoCaptionCues } from './captions';
import {
  detectTextLanguage,
  SUPPORTED_CAPTION_LANGUAGES,
} from './languageSupport';
import { clamp } from './time';
import type {
  WhisperChunk,
  WhisperWorkerRequest,
  WhisperWorkerResponse,
} from '../workers/whisperWorker';

let sharedWorker: Worker | null = null;
let requestCounter = 0;

function getWhisperWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(
      new URL('../workers/whisperWorker.ts', import.meta.url),
      { type: 'module' }
    );
  }
  return sharedWorker;
}

const WHISPER_LANGUAGE_MAP: Record<string, string> = {
  english: 'english',
  urdu: 'urdu',
  hindi: 'hindi',
  hinglish: 'hindi',
  'roman urdu': 'urdu',
  arabic: 'arabic',
  persian: 'persian',
  farsi: 'persian',
  pashto: 'pashto',
  sindhi: 'sindhi',
  punjabi: 'punjabi',
  bengali: 'bengali',
  tamil: 'tamil',
  telugu: 'telugu',
  gujarati: 'gujarati',
  kannada: 'kannada',
  malayalam: 'malayalam',
  marathi: 'marathi',
  nepali: 'nepali',
  spanish: 'spanish',
  french: 'french',
  german: 'german',
  portuguese: 'portuguese',
  italian: 'italian',
  dutch: 'dutch',
  turkish: 'turkish',
  russian: 'russian',
  ukrainian: 'ukrainian',
  polish: 'polish',
  greek: 'greek',
  hebrew: 'hebrew',
  chinese: 'chinese',
  japanese: 'japanese',
  korean: 'korean',
  thai: 'thai',
  vietnamese: 'vietnamese',
  indonesian: 'indonesian',
  malay: 'malay',
  swahili: 'swahili',
};

function resolveWhisperLanguageOption(targetLanguage: string): {
  language?: string;
  task: 'transcribe' | 'translate';
} {
  const lower = targetLanguage.trim().toLowerCase();
  if (!lower || lower === 'auto') {
    return { task: 'transcribe' };
  }
  if (lower === 'english') {
    return { task: 'translate' };
  }
  for (const [key, whisperLang] of Object.entries(WHISPER_LANGUAGE_MAP)) {
    if (lower.includes(key)) {
      return { language: whisperLang, task: 'transcribe' };
    }
  }
  return { task: 'transcribe' };
}

function normalizeWhisperChunksToCues(
  chunks: WhisperChunk[],
  fullText: string,
  audioDuration: number,
  maxWordsPerCue: number
): CaptionCue[] {
  const safeMaxWords = clamp(Math.round(maxWordsPerCue || 7), 2, 16);
  const safeDur = Math.max(0.5, audioDuration);
  const isNonSpeechToken = (t: string): boolean =>
    !t ||
    /^(?:\[[^\]]+\]|\([^)]+\))$/.test(t) ||
    /^[\s[\]()*"'`.,!?]*(?:blank[_\s-]?audio|no[_\s-]?speech|music|silence|applause|laughter|noise)[\s[\]()*"'`.,!?]*$/i.test(
      t
    );

  const cleanedChunks = chunks
    .map((c) => ({
      text: c.text.replace(/\s+/g, ' ').trim(),
      start: Math.max(0, Number(c.timestamp[0]) || 0),
      end: c.timestamp[1] !== null && Number.isFinite(c.timestamp[1])
        ? Math.max(0, Number(c.timestamp[1]))
        : null,
    }))
    .filter((c) => !isNonSpeechToken(c.text) && c.start < safeDur - 0.1)
    .sort((a, b) => a.start - b.start);

  if (cleanedChunks.length === 0) {
    const trimmedFull = fullText.replace(/\s+/g, ' ').trim();
    if (isNonSpeechToken(trimmedFull)) {
      return [];
    }
    const estCueDur = clamp(safeDur / Math.max(1, Math.ceil(trimmedFull.split(/\s+/).length / safeMaxWords)), 0.8, 3.5);
    return splitScriptIntoCaptionCues(trimmedFull, 0, estCueDur, safeMaxWords).map((c) => ({
      ...c,
      endTime: Number(Math.min(safeDur, c.endTime).toFixed(2)),
    }));
  }

  const expanded: CaptionCue[] = [];
  for (let i = 0; i < cleanedChunks.length; i++) {
    const cur = cleanedChunks[i];
    const nextStart = cleanedChunks[i + 1]?.start;
    const boundedEnd =
      cur.end !== null && cur.end > cur.start && cur.end - cur.start <= 20
        ? cur.end
        : nextStart && nextStart > cur.start
        ? Math.min(nextStart, cur.start + 12)
        : Math.min(safeDur, cur.start + 3.2);
    const segStart = clamp(cur.start, 0, Math.max(0, safeDur - 0.3));
    const segEnd = clamp(Math.max(segStart + 0.35, boundedEnd), segStart + 0.35, safeDur);

    const words = cur.text.split(/\s+/).filter(Boolean);
    if (words.length <= safeMaxWords) {
      expanded.push({
        startTime: Number(segStart.toFixed(2)),
        endTime: Number(segEnd.toFixed(2)),
        text: cur.text,
      });
    } else {
      const partCount = Math.ceil(words.length / safeMaxWords);
      const step = (segEnd - segStart) / partCount;
      for (let p = 0; p < partCount; p++) {
        const piece = words.slice(p * safeMaxWords, (p + 1) * safeMaxWords).join(' ');
        if (!piece) continue;
        expanded.push({
          startTime: Number((segStart + p * step).toFixed(2)),
          endTime: Number(Math.min(safeDur, segStart + (p + 1) * step).toFixed(2)),
          text: piece,
        });
      }
    }
  }

  // Enforce non-overlapping monotonic cue timeline
  const nonOverlapping: CaptionCue[] = [];
  let cursor = 0;
  for (const cue of expanded) {
    const start = Math.max(cue.startTime, cursor);
    if (start >= safeDur - 0.15) break;
    const minDur = Math.min(0.35, safeDur - start);
    const end = clamp(Math.max(start + minDur, cue.endTime), start + minDur, safeDur);
    if (end <= start) continue;
    nonOverlapping.push({
      startTime: Number(start.toFixed(2)),
      endTime: Number(end.toFixed(2)),
      text: cue.text,
    });
    cursor = end;
  }

  return closeShortCaptionGaps(nonOverlapping, 0.45, 0.3);
}

export interface OfflineTranscriptionResult {
  cues: CaptionCue[];
  text: string;
  detectedLanguage: string;
  script: string;
  direction: 'ltr' | 'rtl';
}

export async function isOfflineWhisperCached(): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open('transformers-cache');
    const keys = await cache.keys();
    return keys.some((req) => req.url.includes('whisper-base') && req.url.includes('.onnx'));
  } catch {
    return false;
  }
}

function formatClockSeconds(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function runWorkerWhisperWindow(
  pcmSlice: Float32Array,
  language: string | undefined,
  task: 'transcribe' | 'translate',
  onProgress?: (label: string) => void
): Promise<{ text: string; chunks: WhisperChunk[]; detectedLanguageCode?: string }> {
  return new Promise((resolve, reject) => {
    const worker = getWhisperWorker();
    const id = `whisper-${++requestCounter}`;

    const handleMessage = (event: MessageEvent<WhisperWorkerResponse>) => {
      const data = event.data;
      if (!data || data.id !== id) return;

      if (data.type === 'progress') {
        if (data.status === 'detecting-language') {
          onProgress?.('Auto-detecting spoken language from audio...');
        } else if (typeof data.progress === 'number' && data.status !== 'transcribing') {
          const pct = Math.max(1, Math.min(99, Math.round(data.progress)));
          onProgress?.(`Loading offline Whisper speech model (${pct}%)...`);
        }
        return;
      }

      if (data.type === 'error') {
        cleanup();
        reject(new Error(data.message));
        return;
      }

      if (data.type === 'result') {
        cleanup();
        resolve({
          text: data.text,
          chunks: data.chunks,
          detectedLanguageCode: data.detectedLanguageCode,
        });
      }
    };

    const handleError = (err: ErrorEvent) => {
      cleanup();
      reject(new Error(err.message || 'Offline Whisper worker encountered an error.'));
    };

    const cleanup = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    const copy = new Float32Array(pcmSlice);
    const req: WhisperWorkerRequest = {
      id,
      type: 'transcribe',
      audio: copy,
      language,
      task,
    };
    worker.postMessage(req, [copy.buffer]);
  });
}

function detectLanguageViaWorker(
  pcmSlice: Float32Array,
  onProgress?: (label: string) => void
): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const worker = getWhisperWorker();
    const id = `whisper-lang-${++requestCounter}`;

    const handleMessage = (event: MessageEvent<WhisperWorkerResponse>) => {
      const data = event.data;
      if (!data || data.id !== id) return;

      if (data.type === 'progress') {
        if (data.status === 'detecting-language') {
          onProgress?.('Auto-detecting spoken language from audio...');
        } else if (typeof data.progress === 'number') {
          const pct = Math.max(1, Math.min(99, Math.round(data.progress)));
          onProgress?.(`Loading offline Whisper speech model (${pct}%)...`);
        }
        return;
      }

      if (data.type === 'error') {
        cleanup();
        reject(new Error(data.message));
        return;
      }

      if (data.type === 'language') {
        cleanup();
        resolve(data.detectedLanguageCode);
      }
    };

    const handleError = (err: ErrorEvent) => {
      cleanup();
      reject(new Error(err.message || 'Offline Whisper worker encountered an error.'));
    };

    const cleanup = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    const copy = new Float32Array(pcmSlice);
    const req: WhisperWorkerRequest = {
      id,
      type: 'detect-language',
      audio: copy,
    };
    worker.postMessage(req, [copy.buffer]);
  });
}

function pickRepresentativeSpeechSample(pcm16k: Float32Array, sampleRate = 16000): Float32Array {
  const winLen = sampleRate * 30;
  if (pcm16k.length <= winLen) return pcm16k;
  let bestStart = 0;
  let bestEnergy = -1;
  const hop = Math.max(sampleRate * 4, Math.floor((pcm16k.length - winLen) / 24));
  for (let start = 0; start + winLen <= pcm16k.length; start += hop) {
    let energy = 0;
    for (let i = start; i < start + winLen; i += 64) {
      const s = pcm16k[i];
      energy += s * s;
    }
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestStart = start;
    }
  }
  return pcm16k.subarray(bestStart, bestStart + winLen);
}

const OFFLINE_WHISPER_WINDOW_SEC = 25;

export interface OfflineWhisperProgressUpdate {
  message: string;
  progressPercent?: number;
  completedChunks?: number;
  totalChunks?: number;
}

export async function transcribeAudioOfflineWhisper(
  pcm16k: Float32Array,
  audioDuration: number,
  targetLanguage = 'auto',
  maxWordsPerCue = 7,
  onProgress?: (update: OfflineWhisperProgressUpdate) => void
): Promise<OfflineTranscriptionResult> {
  const sampleRate = 16000;
  const { language, task } = resolveWhisperLanguageOption(targetLanguage);
  const safeTotalDur = Math.max(0.5, audioDuration || pcm16k.length / sampleRate);

  const windowSamples = OFFLINE_WHISPER_WINDOW_SEC * sampleRate;
  const windows: Array<{ offsetSec: number; durationSec: number; slice: Float32Array }> = [];

  for (let start = 0; start < pcm16k.length; start += windowSamples) {
    const end = Math.min(pcm16k.length, start + windowSamples);
    const slice = pcm16k.subarray(start, end);
    if (slice.length < sampleRate * 0.25 && windows.length > 0) break;
    const stride = slice.length > 16000 ? 4 : 1;
    let peak = 0;
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < slice.length; i += stride) {
      const v = slice[i];
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      sumSq += v * v;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    if (peak < 0.004 && rms < 0.0008) {
      continue;
    }
    windows.push({
      offsetSec: start / sampleRate,
      durationSec: Math.max(0.5, slice.length / sampleRate),
      slice,
    });
  }

  if (windows.length === 0) {
    return {
      cues: [],
      text: '',
      detectedLanguage: 'No Speech Detected',
      script: 'None',
      direction: 'ltr',
    };
  }

  const emitLabelProgress = (label: string) => {
    const m = label.match(/\((\d+)%\)/);
    onProgress?.({
      message: label,
      progressPercent: m ? clamp(Number(m[1]), 1, 99) : undefined,
    });
  };

  let detectedCode = language;
  if (!detectedCode) {
    const probeSlice =
      windows.length === 1
        ? windows[0].slice
        : pickRepresentativeSpeechSample(pcm16k, sampleRate);
    detectedCode = await detectLanguageViaWorker(probeSlice, emitLabelProgress);
  }

  const stitchedCues: CaptionCue[] = [];
  const rawTexts: string[] = [];
  let lastWorkerErr: unknown = null;

  for (let wIdx = 0; wIdx < windows.length; wIdx++) {
    const win = windows[wIdx];
    const pct = Math.round(((wIdx + 1) / windows.length) * 100);
    onProgress?.({
      message:
        windows.length > 1
          ? `Offline Whisper Base: Chunk ${wIdx + 1}/${windows.length} (${pct}% · ${formatClockSeconds(win.offsetSec)} / ${formatClockSeconds(safeTotalDur)})...`
          : `Offline Whisper Base: Transcribing audio (${pct}%)...`,
      progressPercent: Math.max(5, Math.round((wIdx / windows.length) * 100)),
      completedChunks: wIdx,
      totalChunks: windows.length,
    });

    try {
      const res = await runWorkerWhisperWindow(
        win.slice,
        detectedCode,
        task,
        windows.length === 1 ? emitLabelProgress : undefined
      );
      onProgress?.({
        message:
          windows.length > 1
            ? `Offline Whisper Base: Completed ${wIdx + 1}/${windows.length} chunks (${pct}%)`
            : `Offline Whisper Base: Completed (${pct}%)`,
        progressPercent: pct,
        completedChunks: wIdx + 1,
        totalChunks: windows.length,
      });
      if (!detectedCode && res.detectedLanguageCode) {
        detectedCode = res.detectedLanguageCode;
      }
      if (res.text.trim()) {
        rawTexts.push(res.text.trim());
      }
      const winCues = normalizeWhisperChunksToCues(
        res.chunks,
        res.text,
        win.durationSec,
        maxWordsPerCue
      );
      for (const cue of winCues) {
        const startTime = Number((win.offsetSec + cue.startTime).toFixed(2));
        const endTime = Number(
          Math.min(
            safeTotalDur,
            Math.max(startTime + 0.35, win.offsetSec + cue.endTime)
          ).toFixed(2)
        );
        if (endTime > startTime) {
          stitchedCues.push({ startTime, endTime, text: cue.text });
        }
      }
    } catch (winErr) {
      lastWorkerErr = winErr;
      // If the very first window fails fatally (e.g., CDN/model load failure), throw immediately
      if (windows.length === 1 || (wIdx === 0 && stitchedCues.length === 0)) {
        const msg = winErr instanceof Error ? winErr.message.toLowerCase() : '';
        if (
          msg.includes('unable to load') ||
          msg.includes('tokenizer.json') ||
          msg.includes('offline speech model') ||
          msg.includes('failed to fetch')
        ) {
          throw winErr;
        }
      }
      // Otherwise continue transcribing remaining windows across the full duration
    }
  }

  if (stitchedCues.length === 0 && lastWorkerErr && rawTexts.length === 0) {
    throw lastWorkerErr;
  }

  const gaplessCues = closeShortCaptionGaps(stitchedCues, 0.45, 0.3);
  const joined = gaplessCues.map((c) => c.text).join(' ') || rawTexts.join(' ').trim();
  const langInfo = detectTextLanguage(joined);
  const codeMatch = detectedCode
    ? SUPPORTED_CAPTION_LANGUAGES.find(
        (l) => l.code.toLowerCase() === detectedCode?.toLowerCase()
      )
    : undefined;
  const resolvedDirection =
    langInfo.direction === 'rtl'
      ? 'rtl'
      : codeMatch?.direction === 'rtl'
      ? 'rtl'
      : langInfo.direction;

  return {
    cues: gaplessCues,
    text: joined,
    detectedLanguage:
      gaplessCues.length === 0
        ? 'No Speech Detected'
        : task === 'translate'
        ? 'English (Whisper)'
        : codeMatch?.name ?? langInfo.languageName,
    script: gaplessCues.length === 0 ? 'None' : langInfo.script,
    direction: resolvedDirection,
  };
}

export function preloadOfflineWhisper(
  onProgress?: (label: string) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = getWhisperWorker();
    const id = `whisper-preload-${++requestCounter}`;

    const handleMessage = (event: MessageEvent<WhisperWorkerResponse>) => {
      const data = event.data;
      if (!data || data.id !== id) return;

      if (data.type === 'progress') {
        if (typeof data.progress === 'number') {
          const pct = Math.max(1, Math.min(99, Math.round(data.progress)));
          onProgress?.(`Downloading offline Whisper speech model (${pct}%)...`);
        } else {
          onProgress?.('Preparing offline Whisper speech model...');
        }
        return;
      }

      if (data.type === 'error') {
        cleanup();
        reject(new Error(data.message));
        return;
      }

      if (data.type === 'ready') {
        cleanup();
        resolve();
      }
    };

    const handleError = (err: ErrorEvent) => {
      cleanup();
      reject(new Error(err.message || 'Failed to preload offline speech model.'));
    };

    const cleanup = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    worker.postMessage({ id, type: 'preload' } satisfies WhisperWorkerRequest);
  });
}
