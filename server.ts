import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFile, execFileSync, spawn, type ChildProcess } from 'child_process';
import { promisify } from 'util';
import zlib from 'zlib';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';

const execFileAsync = promisify(execFile);

const __filename =
  typeof import.meta?.url === 'string' && import.meta.url
    ? fileURLToPath(import.meta.url)
    : process.env.HBL_DIST_DIR
      ? path.join(path.resolve(process.env.HBL_DIST_DIR), '..', 'electron', 'server.cjs')
      : path.resolve(process.cwd(), 'server.cjs');
const __dirname = path.dirname(__filename);

function loadEnvFileIfPresent(filePath: string): void {
  try {
    if (!fs.existsSync(filePath)) return;
    const content = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      if (!key || process.env[key] !== undefined) continue;
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  } catch {
    // ignore unreadable .env files
  }
}

loadEnvFileIfPresent(path.join(process.cwd(), '.env'));
if (process.env.HBL_DATA_DIR?.trim()) {
  loadEnvFileIfPresent(path.join(path.resolve(process.env.HBL_DATA_DIR.trim()), '.env'));
}
loadEnvFileIfPresent(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3000;
const CAPTION_CHUNK_ROOT = path.resolve(os.tmpdir(), 'framecut-cap-chunks');
const EXPORT_JOBS_ROOT = path.resolve(os.tmpdir(), 'framecut-direct-exports');
const PROJECT_BACKUP_ROOT = process.env.HBL_DATA_DIR?.trim()
  ? path.resolve(process.env.HBL_DATA_DIR.trim(), 'HBL-Projects-Backup')
  : path.resolve(__dirname, 'HBL-Projects-Backup');
const PROJECT_BACKUP_MEDIA_ROOT = path.join(PROJECT_BACKUP_ROOT, '_media');
const PROJECT_BACKUP_SNAPSHOTS_ROOT = path.join(PROJECT_BACKUP_ROOT, '_snapshots');
const CHUNK_JOB_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const EXPORT_JOB_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const PRERENDER_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const SHARED_CACHE_ROOT = path.join(EXPORT_JOBS_ROOT, 'shared-cache');
const SHARED_MEDIA_DIR = path.join(SHARED_CACHE_ROOT, 'media');
const SHARED_OVERLAY_DIR = path.join(SHARED_CACHE_ROOT, 'overlays');
const UPLOAD_ID_PATTERN = /^[a-f0-9-]{16,64}$/i;
const EXPORT_ASSET_KEY_PATTERN = /^[a-z0-9._-]{1,64}$/i;
const PRERENDER_KEY_PATTERN = /^[a-z0-9._-]{4,120}$/i;
const STOCK_TOKEN_SECRET =
  process.env.STOCK_TOKEN_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const STOCK_MAX_MEDIA_BYTES = 90 * 1024 * 1024;
const STOCK_FETCH_HEADERS = {
  'User-Agent': 'VideoStudioStockClient/1.0 (+https://commons.wikimedia.org)',
};

function resolveBinary(name: 'ffmpeg' | 'ffprobe'): string | null {
  const isWin = process.platform === 'win32';
  const exeName = isWin ? `${name}.exe` : name;
  const envOverride =
    name === 'ffmpeg' ? process.env.FFMPEG_PATH?.trim() : process.env.FFPROBE_PATH?.trim();

  const candidates: string[] = [];
  if (envOverride) {
    candidates.push(envOverride);
  }
  if (isWin) {
    candidates.push(
      path.join('C:\\ffmpeg\\bin', exeName),
      path.join('C:\\Program Files\\ffmpeg\\bin', exeName),
      path.join('C:\\ProgramData\\chocolatey\\bin', exeName)
    );
    if (process.env.LOCALAPPDATA) {
      candidates.push(
        path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', exeName)
      );
      const wingetPkgDir = path.join(
        process.env.LOCALAPPDATA,
        'Microsoft',
        'WinGet',
        'Packages'
      );
      try {
        if (fs.existsSync(wingetPkgDir)) {
          for (const entry of fs.readdirSync(wingetPkgDir)) {
            if (!/ffmpeg/i.test(entry)) continue;
            const pkgPath = path.join(wingetPkgDir, entry);
            const directBin = path.join(pkgPath, 'bin', exeName);
            if (fs.existsSync(directBin)) candidates.push(directBin);
            for (const sub of fs.readdirSync(pkgPath)) {
              const nestedBin = path.join(pkgPath, sub, 'bin', exeName);
              if (fs.existsSync(nestedBin)) candidates.push(nestedBin);
            }
          }
        }
      } catch {
        // ignore inaccessible directory
      }
    }
  } else {
    candidates.push(`/usr/bin/${name}`, `/usr/local/bin/${name}`, `/bin/${name}`);
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  try {
    const lookupCmd = isWin ? 'where' : 'which';
    const raw = execFileSync(lookupCmd, [isWin ? exeName : name], {
      encoding: 'utf8',
      windowsHide: true,
    });
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed && fs.existsSync(trimmed)) {
        return trimmed;
      }
    }
  } catch {
    // binary not on PATH
  }
  return null;
}

const resolvedFfmpegPath = resolveBinary('ffmpeg');
const resolvedFfprobePath = resolveBinary('ffprobe');

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/aac',
  'audio/ogg',
  'audio/webm',
  'audio/flac',
]);

function sanitizeAudioMimeType(rawMime: unknown): string {
  if (typeof rawMime !== 'string') return 'audio/wav';
  const normalized = rawMime.split(';')[0].trim().toLowerCase();
  if (normalized === 'audio/mpeg' || normalized === 'audio/mp3') return 'audio/mpeg';
  if (normalized === 'audio/wave' || normalized === 'audio/x-wav' || normalized === 'audio/wav') {
    return 'audio/wav';
  }
  if (normalized === 'audio/m4a' || normalized === 'audio/x-m4a' || normalized === 'audio/mp4') {
    return 'audio/mp4';
  }
  return ALLOWED_AUDIO_MIME_TYPES.has(normalized) ? normalized : 'audio/wav';
}

function createGeminiClient(apiVersion?: string): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let cachedAudioAiKey = '';
let cachedAudioAiClient: GoogleGenAI | null = null;
function getAudioGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your API key in Settings > Secrets.'
    );
  }
  // Speech transcription (`gemini-3.5-transcribe`) requires v1beta on @google/genai >= 3.0.0.
  if (!cachedAudioAiClient || cachedAudioAiKey !== apiKey) {
    cachedAudioAiKey = apiKey;
    cachedAudioAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAudioAiClient;
}

function extractUpstreamErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; code?: number; status?: string } };
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
    const jsonStart = raw.indexOf('{');
    if (jsonStart !== -1) {
      try {
        const parsed = JSON.parse(raw.slice(jsonStart)) as { error?: { message?: string } };
        if (parsed?.error?.message) return parsed.error.message;
      } catch {
        // ignore nested JSON parse failure
      }
    }
  }
  return raw;
}

function isRetryableGeminiError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  return (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('500')
  );
}

function isModelUnavailableError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  return (
    lower.includes('404') ||
    lower.includes('not_found') ||
    lower.includes('not found') ||
    lower.includes('is not supported') ||
    lower.includes('does not support')
  );
}

const TEXT_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-helium',
  'gemini-3.5-flash-lite',
] as const;

function getFastThinkingLevel(model: string): 'low' | 'minimal' {
  if (model === 'gemini-4-hydrogen') return 'low';
  return 'minimal';
}

type InteractionCreateParams = NonNullable<
  Parameters<GoogleGenAI['interactions']['create']>[0]
>;

async function createInteractionWithFallback(
  ai: GoogleGenAI,
  models: readonly string[],
  buildParams: (model: string) => InteractionCreateParams,
  timeoutMs = 16000
): Promise<{ output_text?: string }> {
  let lastError: unknown;
  const attemptErrors: string[] = [];
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const baseParams = buildParams(model);
        const callPromise = ai.interactions.create({
          ...baseParams,
          stream: false,
          store: false,
        } as InteractionCreateParams) as Promise<{ output_text?: string }>;
        const timeoutPromise = new Promise<never>((_, reject) => {
          controller.signal.addEventListener(
            'abort',
            () => reject(new Error(`Gemini request timed out after ${Math.round(timeoutMs / 1000)}s.`)),
            { once: true }
          );
        });
        return await Promise.race([callPromise, timeoutPromise]);
      } catch (err) {
        lastError = err;
        const msg = extractUpstreamErrorMessage(err instanceof Error ? err.message : String(err));
        attemptErrors.push(`${model}#${attempt + 1}: ${msg}`);
        if (msg.toLowerCase().includes('timed out') || msg.toLowerCase().includes('abort')) {
          break; // Move directly to fallback model without double-waiting on a hung endpoint
        }
        if (isModelUnavailableError(err)) {
          break; // Immediately try next model
        }
        if (isRetryableGeminiError(err) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
        if (isRetryableGeminiError(err)) {
          break; // Move to fallback model after retry
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }
  }
  if (lastError instanceof Error && attemptErrors.length > 0) {
    (lastError as Error & { attemptErrors?: string[] }).attemptErrors = attemptErrors;
    console.error('[Caption API] All candidate models failed:', attemptErrors.join(' | '));
  }
  throw lastError;
}

function sanitizeServerErrorText(raw: string): string {
  const trimmed = raw.trim();
  if (
    /^<(?:!doctype|html|head|body|title|pre)\b/i.test(trimmed) ||
    /unexpected token\s*['"]?</i.test(trimmed)
  ) {
    return 'Upstream service returned an HTML error page instead of JSON. Please retry shortly.';
  }
  return trimmed;
}

function formatApiError(err: unknown): { status: number; code?: string; message: string; details?: string[] } {
  const raw = err instanceof Error ? err.message : String(err);
  const cleanMsg = sanitizeServerErrorText(extractUpstreamErrorMessage(raw));
  const lower = raw.toLowerCase();
  const details =
    err instanceof Error && Array.isArray((err as Error & { attemptErrors?: string[] }).attemptErrors)
      ? (err as Error & { attemptErrors?: string[] }).attemptErrors
      : undefined;

  if (raw.includes('GEMINI_API_KEY')) {
    return { status: 400, code: 'MISSING_API_KEY', message: cleanMsg, details };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API key permission denied or invalid. Check Settings > Secrets.',
      details,
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message: `Caption AI model unavailable (${cleanMsg}). Please retry or use Offline Sync.`,
      details,
    };
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    return {
      status: 503,
      message:
        'Caption AI servers are temporarily busy (high demand). Please retry in a few seconds, or use Offline Sync / Script Captions.',
      details,
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429')) {
    return {
      status: 429,
      message: 'Rate limit or quota reached on Gemini API. Please retry shortly.',
      details,
    };
  }
  return { status: 500, message: cleanMsg || 'Unexpected server error.', details };
}

function stripJsonCodeFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function safeParseModelJson<T>(rawText: string): T {
  const cleaned = stripJsonCodeFences(rawText);
  if (!cleaned) return {} as T;
  if (/^<(?:!doctype|html|head|body)\b/i.test(cleaned)) {
    throw new Error('Upstream caption service returned HTML instead of JSON.');
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('Caption model returned malformed JSON output.');
  }
}

interface CuePayload {
  startTime: number;
  endTime: number;
  text: string;
}

function clampNum(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function normalizeSequentialCues(
  rawCues: unknown,
  maxDuration: number,
  fallbackStepSec = 2.2
): CuePayload[] {
  if (!Array.isArray(rawCues)) return [];

  const preliminary = rawCues
    .filter((c): c is CuePayload => Boolean(c && typeof (c as CuePayload).text === 'string' && (c as CuePayload).text.trim().length > 0))
    .map((c, idx) => {
      const rawStart = Number.isFinite(Number(c.startTime))
        ? Number(c.startTime)
        : idx * fallbackStepSec;
      const start = clampNum(rawStart, 0, Math.max(0, maxDuration - 0.35));
      const rawEnd = Number.isFinite(Number(c.endTime))
        ? Number(c.endTime)
        : start + fallbackStepSec;
      const end = clampNum(rawEnd, start + 0.35, maxDuration);
      return {
        startTime: Number(start.toFixed(2)),
        endTime: Number(end.toFixed(2)),
        text: c.text.trim(),
      };
    })
    .sort((a, b) => a.startTime - b.startTime);

  const normalized: CuePayload[] = [];
  let prevEnd = 0;

  for (const cue of preliminary) {
    let start = Math.max(cue.startTime, prevEnd);
    if (start >= maxDuration - 0.2) break;
    const minDuration = Math.min(0.35, maxDuration - start);
    const desiredDur = Math.max(cue.endTime - cue.startTime, minDuration);
    const end = clampNum(start + desiredDur, start + minDuration, maxDuration);
    start = Number(start.toFixed(2));
    const roundedEnd = Number(end.toFixed(2));
    if (roundedEnd <= start) continue;
    normalized.push({
      startTime: start,
      endTime: roundedEnd,
      text: cue.text,
    });
    prevEnd = roundedEnd;
  }

  // Bridge any gaps between consecutive cues so subtitles stay continuous without blank gaps
  for (let i = 0; i < normalized.length - 1; i++) {
    if (normalized[i + 1].startTime > normalized[i].endTime) {
      normalized[i].endTime = normalized[i + 1].startTime;
    }
  }

  return normalized;
}

function splitCuesByMaxWords(
  cues: CuePayload[],
  maxWordsPerCue: number,
  maxDuration: number
): CuePayload[] {
  const safeMax = clampNum(Math.round(maxWordsPerCue || 6), 2, 16);
  const out: CuePayload[] = [];
  for (const cue of cues) {
    const words = cue.text.replace(/\s+/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (words.length <= safeMax) {
      out.push(cue);
      continue;
    }
    const partsCount = Math.ceil(words.length / safeMax);
    const totalChars = Math.max(1, words.reduce((sum, w) => sum + w.length, 0));
    const span = Math.max(0.35 * partsCount, cue.endTime - cue.startTime);
    let cursor = cue.startTime;
    for (let i = 0; i < partsCount; i++) {
      const slice = words.slice(i * safeMax, (i + 1) * safeMax);
      if (slice.length === 0) continue;
      const sliceChars = Math.max(1, slice.reduce((sum, w) => sum + w.length, 0));
      const pieceDur =
        i === partsCount - 1
          ? Math.max(0.3, cue.endTime - cursor)
          : Math.max(0.3, (span * sliceChars) / totalChars);
      const pieceEnd = Math.min(maxDuration, cursor + pieceDur);
      if (pieceEnd > cursor + 0.15) {
        out.push({
          startTime: Number(cursor.toFixed(2)),
          endTime: Number(pieceEnd.toFixed(2)),
          text: slice.join(' '),
        });
      }
      cursor = pieceEnd;
    }
  }
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i + 1].startTime > out[i].endTime) {
      out[i].endTime = out[i + 1].startTime;
    }
  }
  return out;
}

const NON_SPEECH_MARKER_RE =
  /^[\s[\]()*"'`.,!?]*(?:no[_\s-]?speech|blank[_\s-]?audio|silence|silent|music|instrumental|applause|laughter|noise|background\s+noise|inaudible|unintelligible|none|n\/a)[\s[\]()*"'`.,!?]*$/i;

function isNoSpeechTranscript(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed) return true;
  if (NON_SPEECH_MARKER_RE.test(trimmed)) return true;
  const lines = trimmed
    .split(/\r?\n+/)
    .map((l) => l.replace(/^\[?\d{1,2}:\d{2}(?:\.\d+)?\]?\s*/, '').trim())
    .filter(Boolean);
  return lines.length > 0 && lines.every((l) => NON_SPEECH_MARKER_RE.test(l));
}

function filterValidSpeechCues(cues: CuePayload[]): CuePayload[] {
  return cues.filter((c) => {
    const t = c.text.trim();
    if (!t) return false;
    if (NON_SPEECH_MARKER_RE.test(t)) return false;
    // Strip pure stage-direction cues wrapped in brackets or parens like "[Music]" or "(upbeat music)"
    if (/^(?:\[[^\]]+\]|\([^)]+\))$/.test(t)) return false;
    return true;
  });
}

function parseTimestampSec(
  hrsRaw: string | undefined,
  minsRaw: string,
  secsRaw: string,
  fracRaw: string | undefined
): number {
  const hrs = hrsRaw ? Number(hrsRaw) : 0;
  const mins = Number(minsRaw);
  const secs = Number(secsRaw);
  const frac = fracRaw ? Number(`0.${fracRaw}`) : 0;
  return hrs * 3600 + mins * 60 + secs + frac;
}

function parseTranscriptToTimedCues(
  rawTranscript: string,
  safeDuration: number,
  safeMaxWords: number
): { cues: CuePayload[]; hadExplicitTimestamps: boolean } {
  const lines = rawTranscript
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const tsRegex =
    /^\[?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\.(\d+))?(?:\s*[-–—>]+\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\.(\d+))?)?\]?\s*[:\-–—]?\s*(.+)$/;

  const rawEntries: Array<{ startTime: number; explicitEnd?: number; text: string }> = [];
  let timestampedCount = 0;

  for (const line of lines) {
    const m = line.match(tsRegex);
    if (m) {
      timestampedCount++;
      const startSec = parseTimestampSec(m[1], m[2], m[3], m[4]);
      const endSec = m[6] && m[7] ? parseTimestampSec(m[5], m[6], m[7], m[8]) : undefined;
      const text = m[9].replace(/^\[?\d{1,2}:\d{2}(?:\.\d+)?\]?\s*/, '').trim();
      if (text && !NON_SPEECH_MARKER_RE.test(text)) {
        rawEntries.push({ startTime: startSec, explicitEnd: endSec, text });
      }
    } else if (!NON_SPEECH_MARKER_RE.test(line)) {
      rawEntries.push({ startTime: NaN, text: line });
    }
  }

  if (rawEntries.length === 0) {
    return { cues: [], hadExplicitTimestamps: false };
  }

  const expanded: CuePayload[] = [];
  const defaultStep = safeDuration / Math.max(1, rawEntries.length);

  for (let i = 0; i < rawEntries.length; i++) {
    const entry = rawEntries[i];
    const startTime = Number.isFinite(entry.startTime) ? entry.startTime : i * defaultStep;
    const nextStart = rawEntries[i + 1]?.startTime;
    const inferredEnd =
      entry.explicitEnd && entry.explicitEnd > startTime
        ? entry.explicitEnd
        : Number.isFinite(nextStart) && (nextStart as number) > startTime
        ? (nextStart as number)
        : Math.min(safeDuration, startTime + Math.max(2.2, defaultStep));

    const words = entry.text.split(/\s+/).filter(Boolean);
    if (words.length <= safeMaxWords) {
      expanded.push({ startTime, endTime: inferredEnd, text: entry.text });
    } else {
      const partCount = Math.ceil(words.length / safeMaxWords);
      const span = Math.max(0.5 * partCount, inferredEnd - startTime);
      const subStep = span / partCount;
      for (let p = 0; p < partCount; p++) {
        const piece = words.slice(p * safeMaxWords, (p + 1) * safeMaxWords).join(' ');
        if (!piece) continue;
        expanded.push({
          startTime: startTime + p * subStep,
          endTime: startTime + (p + 1) * subStep,
          text: piece,
        });
      }
    }
  }

  const cleanCues = filterValidSpeechCues(
    normalizeSequentialCues(expanded, safeDuration, defaultStep)
  );
  return {
    cues: cleanCues,
    hadExplicitTimestamps: timestampedCount >= 2 || (timestampedCount >= 1 && rawEntries.length === 1),
  };
}

const SILENT_PCM_PEAK_THRESHOLD = 0.004;
const SILENT_PCM_RMS_THRESHOLD = 0.0008;

function isWavBufferSilent(wavBuf: Buffer): boolean {
  if (wavBuf.length <= 44) return true;
  let dataOffset = 44;
  let dataSize = wavBuf.length - 44;
  // Locate exact 'data' subchunk if header has extra metadata chunks
  if (wavBuf.toString('ascii', 0, 4) === 'RIFF') {
    let pos = 12;
    while (pos + 8 <= Math.min(wavBuf.length, 1024)) {
      const chunkId = wavBuf.toString('ascii', pos, pos + 4);
      const chunkSize = wavBuf.readUInt32LE(pos + 4);
      if (chunkId === 'data') {
        dataOffset = pos + 8;
        dataSize = Math.min(chunkSize, wavBuf.length - dataOffset);
        break;
      }
      pos += 8 + chunkSize + (chunkSize % 2);
    }
  }
  const sampleCount = Math.floor(dataSize / 2);
  if (sampleCount <= 0) return true;
  const stride = sampleCount > 16000 ? 4 : 1;
  let peak = 0;
  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < sampleCount; i += stride) {
    const sample = wavBuf.readInt16LE(dataOffset + i * 2) / 32768;
    const abs = sample < 0 ? -sample : sample;
    if (abs > peak) peak = abs;
    sumSq += sample * sample;
    count++;
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  return peak < SILENT_PCM_PEAK_THRESHOLD && rms < SILENT_PCM_RMS_THRESHOLD;
}

function parseFfmpegVolumeDetect(stderr: string): { maxDb: number | null; meanDb: number | null } {
  const maxMatch = stderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB/i);
  const meanMatch = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB/i);
  const parseVal = (raw?: string): number | null => {
    if (!raw) return null;
    if (raw.toLowerCase() === '-inf') return -Infinity;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  return {
    maxDb: parseVal(maxMatch?.[1]),
    meanDb: parseVal(meanMatch?.[1]),
  };
}

async function detectMediaSilenceViaFfmpeg(
  inputPath: string,
  startOffset: number,
  duration: number | null
): Promise<boolean> {
  if (!resolvedFfmpegPath) return false;
  const args: string[] = ['-nostdin'];
  if (startOffset > 0) {
    args.push('-ss', String(startOffset));
  }
  args.push('-i', inputPath);
  if (duration !== null && duration > 0) {
    args.push('-t', String(duration));
  }
  args.push('-vn', '-af', 'volumedetect', '-f', 'null', '-');
  try {
    const { stderr } = await execFileAsync(resolvedFfmpegPath, args, {
      maxBuffer: 8 * 1024 * 1024,
    });
    const { maxDb, meanDb } = parseFfmpegVolumeDetect(stderr || '');
    if (maxDb === null) return false;
    if (maxDb <= -48 && (meanDb === null || meanDb <= -60)) return true;
    return false;
  } catch (err) {
    const e = err as Error & { stderr?: string };
    const stderr = e.stderr ?? '';
    const lower = stderr.toLowerCase();
    if (
      lower.includes('does not contain any stream') ||
      lower.includes('matches no streams') ||
      lower.includes('no audio')
    ) {
      throw err;
    }
    const { maxDb, meanDb } = parseFfmpegVolumeDetect(stderr);
    if (maxDb !== null && maxDb <= -48 && (meanDb === null || meanDb <= -60)) {
      return true;
    }
    return false;
  }
}

async function compressWavBase64ToMp3IfAvailable(
  audioBase64: string,
  mimeType: string
): Promise<{ data: string; mimeType: string; silent?: boolean }> {
  const rawBuf = Buffer.from(audioBase64, 'base64');
  if (rawBuf.length === 0) {
    return { data: '', mimeType, silent: true };
  }
  if (mimeType === 'audio/wav' && isWavBufferSilent(rawBuf)) {
    return { data: '', mimeType, silent: true };
  }
  if (!resolvedFfmpegPath) {
    return { data: audioBase64, mimeType };
  }
  const tmpDir = path.join(os.tmpdir(), `framecut-wav-${crypto.randomUUID()}`);
  try {
    await fs.promises.mkdir(tmpDir, { recursive: true });
    const ext =
      mimeType === 'audio/mpeg'
        ? 'mp3'
        : mimeType === 'audio/ogg'
        ? 'ogg'
        : mimeType === 'audio/webm'
        ? 'webm'
        : mimeType === 'audio/mp4'
        ? 'm4a'
        : mimeType === 'audio/flac'
        ? 'flac'
        : 'wav';
    const inPath = path.join(tmpDir, `in.${ext}`);
    await fs.promises.writeFile(inPath, rawBuf);

    if (mimeType !== 'audio/wav') {
      const silent = await detectMediaSilenceViaFfmpeg(inPath, 0, null);
      if (silent) {
        return { data: '', mimeType, silent: true };
      }
      return { data: audioBase64, mimeType };
    }

    const mp3Path = path.join(tmpDir, 'out.mp3');
    await execFileAsync(
      resolvedFfmpegPath,
      [
        '-nostdin',
        '-y',
        '-i',
        inPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-af',
        'highpass=f=80,dynaudnorm=f=150:g=15:t=0.015:m=8',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '32k',
        '-f',
        'mp3',
        mp3Path,
      ],
      { maxBuffer: 8 * 1024 * 1024 }
    );
    const mp3Buf = await fs.promises.readFile(mp3Path);
    if (mp3Buf.length > 0) {
      return { data: mp3Buf.toString('base64'), mimeType: 'audio/mpeg' };
    }
  } catch {
    // Fall back to original audio payload
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
  return { data: audioBase64, mimeType };
}

function resolveSafeChunkJobDir(uploadId: unknown): string {
  if (typeof uploadId !== 'string' || !UPLOAD_ID_PATTERN.test(uploadId)) {
    throw new Error('Invalid upload session ID.');
  }
  fs.mkdirSync(CAPTION_CHUNK_ROOT, { recursive: true });
  const resolved = path.resolve(CAPTION_CHUNK_ROOT, `job-${uploadId}`);
  if (!resolved.startsWith(CAPTION_CHUNK_ROOT + path.sep)) {
    throw new Error('Invalid upload session path.');
  }
  return resolved;
}

async function cleanupStaleChunkJobs(): Promise<void> {
  try {
    if (!fs.existsSync(CAPTION_CHUNK_ROOT)) return;
    const entries = await fs.promises.readdir(CAPTION_CHUNK_ROOT, { withFileTypes: true });
    const now = Date.now();
    await Promise.all(
      entries
        .filter((e) => e.isDirectory() && e.name.startsWith('job-'))
        .map(async (entry) => {
          const dirPath = path.resolve(CAPTION_CHUNK_ROOT, entry.name);
          if (!dirPath.startsWith(CAPTION_CHUNK_ROOT + path.sep)) return;
          try {
            const stat = await fs.promises.stat(dirPath);
            if (now - stat.mtimeMs > CHUNK_JOB_TTL_MS) {
              await fs.promises.rm(dirPath, { recursive: true, force: true });
            }
          } catch {
            // ignore single-dir cleanup errors
          }
        })
    );
  } catch {
    // ignore cleanup errors
  }
}

const uploadStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const jobDir = path.join(os.tmpdir(), `framecut-cap-${crypto.randomUUID()}`);
    fs.mkdirSync(jobDir, { recursive: true });
    (req as Request & { captionJobDir?: string }).captionJobDir = jobDir;
    cb(null, jobDir);
  },
  filename: (_req, _file, cb) => {
    // Never use user-controlled filenames in disk paths
    cb(null, 'input.media');
  },
});

const ALLOWED_MEDIA_EXTENSIONS = new Set([
  '.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi', '.flv', '.ts', '.mts', '.m2ts', '.wmv', '.3gp', '.ogv', '.mpeg', '.mpg',
  '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.flac', '.wma', '.amr', '.aiff', '.aif', '.caf',
]);

const uploadMedia = multer({
  storage: uploadStorage,
  limits: {
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const mime = (file.mimetype || '').toLowerCase();
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isMediaMime =
      mime.startsWith('video/') ||
      mime.startsWith('audio/') ||
      mime === 'application/ogg' ||
      mime === 'application/x-matroska' ||
      mime === 'application/octet-stream' ||
      mime === '';
    if (!isMediaMime && !ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
      cb(new Error('Unsupported file type. Upload a valid audio or video file.'));
      return;
    }
    cb(null, true);
  },
});

function pickAdaptiveSpeechBitrate(durationSec: number | null): string {
  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 600) return '64k';
  if (durationSec <= 2400) return '32k';
  if (durationSec <= 5400) return '24k';
  return '16k';
}

async function runFfmpegAudioExtract(
  inputPath: string,
  outputPath: string,
  startOffset: number,
  duration: number | null,
  bitrate = '64k',
  sampleRate = 16000
): Promise<void> {
  if (!resolvedFfmpegPath) {
    throw new Error('FFmpeg binary is unavailable on the server.');
  }
  const args: string[] = ['-nostdin', '-y'];
  if (startOffset > 0) {
    args.push('-ss', String(startOffset));
  }
  args.push('-i', inputPath);
  if (duration !== null && duration > 0) {
    args.push('-t', String(duration));
  }
  args.push(
    '-vn',
    '-ac',
    '1',
    '-ar',
    String(sampleRate),
    '-c:a',
    'libmp3lame',
    '-b:a',
    bitrate,
    '-af',
    'highpass=f=80,dynaudnorm=f=150:g=15:t=0.015:m=8',
    '-f',
    'mp3',
    outputPath
  );
  try {
    await execFileAsync(resolvedFfmpegPath, args, { maxBuffer: 16 * 1024 * 1024 });
  } catch (err) {
    const e = err as Error & { stderr?: string };
    const detail = e.stderr?.trim() || e.message || 'FFmpeg execution failed.';
    throw new Error(detail);
  }
}

async function getMediaDurationSec(filePath: string): Promise<number | null> {
  if (!resolvedFfprobePath) return null;
  try {
    const { stdout } = await execFileAsync(resolvedFfprobePath, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ]);
    const dur = Number(stdout.trim());
    return Number.isFinite(dur) && dur > 0 ? Number(dur.toFixed(2)) : null;
  } catch {
    return null;
  }
}

async function extractAudioResponseFromMediaFile(
  inputPath: string,
  rawStartOffset: unknown,
  rawDuration: unknown,
  res: Response
): Promise<void> {
  const startOffset = clampNum(Number(rawStartOffset) || 0, 0, 86400);
  const requestedDurNum = Number(rawDuration);
  const probedSourceDur = await getMediaDurationSec(inputPath);
  const requestedDuration =
    Number.isFinite(requestedDurNum) && requestedDurNum > 0
      ? clampNum(requestedDurNum, 0.5, 86400)
      : probedSourceDur;

  const expectedSpan =
    requestedDuration ??
    (probedSourceDur !== null ? Math.max(0.5, probedSourceDur - startOffset) : null);

  const isSilent = await detectMediaSilenceViaFfmpeg(inputPath, startOffset, requestedDuration);
  if (isSilent) {
    res.json({
      audioBase64: '',
      mimeType: 'audio/mpeg',
      duration: Number(clampNum(expectedSpan ?? 0.5, 0.5, 86400).toFixed(2)),
      silent: true,
    });
    return;
  }

  const outputPath = path.join(path.dirname(inputPath), 'normalized.mp3');
  const bitrate = pickAdaptiveSpeechBitrate(expectedSpan);

  await runFfmpegAudioExtract(inputPath, outputPath, startOffset, requestedDuration, bitrate, 16000);

  let audioBuf = await fs.promises.readFile(outputPath);
  if (audioBuf.length === 0) {
    res.json({
      audioBase64: '',
      mimeType: 'audio/mpeg',
      duration: Number(clampNum(expectedSpan ?? 0.5, 0.5, 86400).toFixed(2)),
      silent: true,
    });
    return;
  }

  // If ultra-long media (multi-hour) still exceeds 18 MB MP3, re-encode compact speech pass so JSON fits safely
  if (audioBuf.length > 18 * 1024 * 1024) {
    const compactPath = path.join(path.dirname(inputPath), 'normalized_compact.mp3');
    await runFfmpegAudioExtract(inputPath, compactPath, startOffset, requestedDuration, '12k', 12000);
    const compactBuf = await fs.promises.readFile(compactPath);
    if (compactBuf.length > 0 && compactBuf.length < audioBuf.length) {
      audioBuf = compactBuf;
    }
  }

  const probedOutDuration =
    (await getMediaDurationSec(outputPath)) ?? expectedSpan ?? 10;

  res.json({
    audioBase64: audioBuf.toString('base64'),
    mimeType: 'audio/mpeg',
    duration: Number(clampNum(probedOutDuration, 0.5, 86400).toFixed(2)),
    silent: false,
  });
}

function handleAudioExtractError(err: unknown, res: Response): void {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (
    lower.includes('does not contain any stream') ||
    lower.includes('matches no streams') ||
    lower.includes('no audio')
  ) {
    res.status(422).json({ error: 'Selected media file has no audio stream.' });
    return;
  }
  res.status(500).json({ error: sanitizeServerErrorText(raw) || 'FFmpeg failed to extract audio from media.' });
}

function sanitizeBackupSegment(raw: unknown, fallback: string): string {
  const cleaned = (typeof raw === 'string' ? raw : '')
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^-+|-+$/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }
  return cleaned.slice(0, 96);
}

function sanitizeBackupRelativeFolder(rawFolder: unknown): string {
  const raw = typeof rawFolder === 'string' ? rawFolder : 'HBL-Projects';
  const parts = raw
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => sanitizeBackupSegment(p, ''))
    .filter((p) => p && p !== '_media' && p !== '_snapshots');
  if (parts.length === 0) return 'HBL-Projects';
  return path.join(...parts.slice(0, 4));
}

async function writeFileAtomic(targetPath: string, data: string | Buffer): Promise<void> {
  const dir = path.dirname(targetPath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fs.promises.writeFile(tmpPath, data);
    await fs.promises.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

async function collectBackupProjectFiles(dir: string, acc: string[] = []): Promise<string[]> {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (entry.name === '_media' || entry.name.endsWith('.tmp')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectBackupProjectFiles(full, acc);
    } else if (
      entry.isFile() &&
      (entry.name.toLowerCase().endsWith('.framecut.json') ||
        (entry.name.toLowerCase().endsWith('.json') && !entry.name.toLowerCase().endsWith('.meta.json')))
    ) {
      acc.push(full);
    }
  }
  return acc;
}

function sanitizeBackupFileName(rawFileName: unknown, fallbackBase: string): string {
  const cleaned = sanitizeBackupSegment(rawFileName, '');
  if (!cleaned) {
    return `${fallbackBase}.framecut.json`;
  }
  return cleaned.toLowerCase().endsWith('.json') ? cleaned : `${cleaned}.framecut.json`;
}

async function startServer() {
  void cleanupStaleChunkJobs();
  await fs.promises.mkdir(PROJECT_BACKUP_ROOT, { recursive: true }).catch(() => {});
  await fs.promises.mkdir(PROJECT_BACKUP_MEDIA_ROOT, { recursive: true }).catch(() => {});
  await fs.promises.mkdir(PROJECT_BACKUP_SNAPSHOTS_ROOT, { recursive: true }).catch(() => {});

  const app = express();
  app.disable('x-powered-by');
  const httpServer = http.createServer(app);
  httpServer.keepAliveTimeout = 120000;
  httpServer.headersTimeout = 0;
  httpServer.requestTimeout = 0;
  httpServer.timeout = 0;
  httpServer.setTimeout(0);
  httpServer.on('connection', (socket) => {
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30000);
  });

  // Zero-dependency gzip compression for text/JS/CSS/JSON/SVG/WASM responses (skips media, streams & Range requests)
  const COMPRESSIBLE_CONTENT_TYPE_RE =
    /^(text\/|application\/(javascript|x-javascript|json|manifest\+json|xml|wasm)|image\/svg\+xml)/i;
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'HEAD' || req.headers.range) {
      next();
      return;
    }
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(acceptEncoding)) {
      next();
      return;
    }
    const origSend = res.send.bind(res);
    res.send = ((body?: unknown) => {
      if (
        res.headersSent ||
        res.getHeader('Content-Encoding') ||
        res.statusCode === 204 ||
        res.statusCode === 304 ||
        body === undefined ||
        body === null
      ) {
        return origSend(body as never);
      }
      const contentType = String(res.getHeader('Content-Type') || '');
      const isString = typeof body === 'string';
      const isBuffer = Buffer.isBuffer(body);
      const isJsonObject = !isString && !isBuffer && typeof body === 'object';
      if (!isString && !isBuffer && !isJsonObject) {
        return origSend(body as never);
      }
      const effectiveType = contentType || (isJsonObject ? 'application/json; charset=utf-8' : isString ? 'text/html; charset=utf-8' : '');
      if (!COMPRESSIBLE_CONTENT_TYPE_RE.test(effectiveType)) {
        return origSend(body as never);
      }
      const rawBuf = isBuffer
        ? body
        : Buffer.from(isJsonObject ? JSON.stringify(body) : (body as string), 'utf8');
      if (rawBuf.length < 1024) {
        return origSend(body as never);
      }
      try {
        const compressed = zlib.gzipSync(rawBuf, { level: zlib.constants.Z_BEST_SPEED });
        if (compressed.length < rawBuf.length) {
          if (!contentType) {
            res.setHeader('Content-Type', effectiveType);
          }
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Content-Length', String(compressed.length));
          return origSend(compressed as never);
        }
      } catch {
        // Fall through to uncompressed send on compression failure
      }
      return origSend(body as never);
    }) as typeof res.send;
    next();
  });

  app.use(express.json({ limit: '64mb' }));
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    req.setTimeout(0);
    res.setTimeout(0);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, ffmpegReady: Boolean(resolvedFfmpegPath) });
  });

  // Persistent non-destructive project backup folder endpoints (never delete files from HBL-Projects-Backup)
  app.get('/api/projects/backups', async (_req: Request, res: Response) => {
    try {
      const files = await collectBackupProjectFiles(PROJECT_BACKUP_ROOT);
      const byId = new Map<string, Record<string, unknown>>();
      for (const filePath of files) {
        try {
          const raw = await fs.promises.readFile(filePath, 'utf8');
          if (!raw.trim()) continue;
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          const rec =
            parsed && typeof parsed.project === 'object' && parsed.project !== null
              ? (parsed.project as Record<string, unknown>)
              : parsed;
          if (!rec || typeof rec.id !== 'string' || !rec.id.trim()) continue;
          const existing = byId.get(rec.id);
          const nextUpdated = typeof rec.updatedAt === 'number' ? rec.updatedAt : 0;
          const prevUpdated = existing && typeof existing.updatedAt === 'number' ? existing.updatedAt : -1;
          const nextClipCount = Array.isArray(rec.clips) ? rec.clips.length : 0;
          const prevClipCount = existing && Array.isArray(existing.clips) ? existing.clips.length : 0;
          // Prefer newer timestamp, but never replace a non-empty project backup with an empty snapshot of same/older age
          if (!existing || nextUpdated > prevUpdated || (nextUpdated === prevUpdated && nextClipCount > prevClipCount)) {
            byId.set(rec.id, rec);
          }
        } catch {
          // Skip unreadable/invalid file without modifying or removing it
        }
      }
      const projects = Array.from(byId.values()).sort((a, b) => {
        const ua = typeof a.updatedAt === 'number' ? a.updatedAt : 0;
        const ub = typeof b.updatedAt === 'number' ? b.updatedAt : 0;
        return ub - ua;
      });
      res.json({ ok: true, backupDir: PROJECT_BACKUP_ROOT, projects });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list backup folder projects.',
      });
    }
  });

  app.get('/api/projects/backups/:projectId/download', async (req: Request, res: Response) => {
    try {
      const safeId = sanitizeBackupSegment(req.params.projectId, '');
      if (!safeId) {
        res.status(400).json({ error: 'Invalid projectId.' });
        return;
      }
      const snapshotPath = path.join(PROJECT_BACKUP_SNAPSHOTS_ROOT, `${safeId}.latest.framecut.json`);
      let rawText: string | null = null;
      if (fs.existsSync(snapshotPath)) {
        rawText = await fs.promises.readFile(snapshotPath, 'utf8');
      } else {
        const files = await collectBackupProjectFiles(PROJECT_BACKUP_ROOT);
        for (const f of files) {
          try {
            const candidateRaw = await fs.promises.readFile(f, 'utf8');
            const parsed = JSON.parse(candidateRaw) as Record<string, unknown>;
            const rec =
              parsed && typeof parsed.project === 'object' && parsed.project !== null
                ? (parsed.project as Record<string, unknown>)
                : parsed;
            if (rec && rec.id === req.params.projectId) {
              rawText = candidateRaw;
              break;
            }
          } catch {
            // continue searching
          }
        }
      }
      if (!rawText) {
        res.status(404).json({ error: 'Project backup JSON not found.' });
        return;
      }
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const rec =
        parsed && typeof parsed.project === 'object' && parsed.project !== null
          ? (parsed.project as Record<string, unknown>)
          : parsed;
      const downloadName = sanitizeBackupFileName(
        rec?.savedFileName,
        sanitizeBackupSegment(rec?.projectName, safeId)
      );
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      res.send(rawText);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to download backup project JSON.',
      });
    }
  });

  app.post('/api/projects/backup', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        project?: Record<string, unknown>;
        folderPath?: string;
        fileName?: string;
        allowEmptyOverwrite?: boolean;
      };
      const project =
        body.project && typeof body.project === 'object'
          ? body.project
          : body && typeof (body as Record<string, unknown>).id === 'string'
          ? (body as Record<string, unknown>)
          : null;

      if (!project || typeof project.id !== 'string' || !project.id.trim()) {
        res.status(400).json({ error: 'Valid project payload with id is required.' });
        return;
      }

      const safeId = sanitizeBackupSegment(project.id, 'project');
      const safeName = sanitizeBackupSegment(project.projectName, 'Untitled-Sequence');
      const relFolder = sanitizeBackupRelativeFolder(
        body.folderPath ?? (typeof project.savedFolderPath === 'string' ? project.savedFolderPath : 'HBL-Projects')
      );
      const targetDir = path.resolve(PROJECT_BACKUP_ROOT, relFolder);
      if (!targetDir.startsWith(PROJECT_BACKUP_ROOT)) {
        res.status(400).json({ error: 'Invalid backup folder path.' });
        return;
      }

      const cleanFileName = sanitizeBackupFileName(
        body.fileName ?? project.savedFileName,
        safeName
      );
      const namedBackupPath = path.join(targetDir, cleanFileName);
      const fileBase = `${safeName}__${safeId}`;
      const canonicalBackupPath = path.join(targetDir, `${fileBase}.framecut.json`);
      const latestSnapshotPath = path.join(PROJECT_BACKUP_SNAPSHOTS_ROOT, `${safeId}.latest.framecut.json`);

      const incomingClips = Array.isArray(project.clips) ? project.clips.length : 0;
      const incomingAssets = Array.isArray(project.assets) ? project.assets.length : 0;

      // Preserve a previous non-empty snapshot before any empty-timeline overwrite
      if (incomingClips === 0 && incomingAssets === 0 && !body.allowEmptyOverwrite) {
        const checkPath = fs.existsSync(namedBackupPath)
          ? namedBackupPath
          : fs.existsSync(canonicalBackupPath)
          ? canonicalBackupPath
          : fs.existsSync(latestSnapshotPath)
          ? latestSnapshotPath
          : null;
        if (checkPath) {
          try {
            const prevRaw = await fs.promises.readFile(checkPath, 'utf8');
            const prevParsed = JSON.parse(prevRaw) as { project?: Record<string, unknown> } & Record<string, unknown>;
            const prevProj =
              prevParsed && typeof prevParsed.project === 'object' && prevParsed.project !== null
                ? prevParsed.project
                : prevParsed;
            const prevClips = Array.isArray(prevProj?.clips) ? prevProj.clips.length : 0;
            const prevAssets = Array.isArray(prevProj?.assets) ? prevProj.assets.length : 0;
            if (prevClips > 0 || prevAssets > 0) {
              const safetyPath = path.join(
                PROJECT_BACKUP_SNAPSHOTS_ROOT,
                `${safeId}__pre-clear-${Date.now()}.framecut.json`
              );
              await writeFileAtomic(safetyPath, prevRaw);
            }
          } catch {
            // ignore read error
          }
        }
      }

      // Include BOTH top-level openable Framecut schema fields and full `project` wrapper
      const payloadJson = JSON.stringify(
        {
          app: 'Framecut',
          version: 1,
          backupVersion: 1,
          backedUpAt: Date.now(),
          savedAt: new Date().toISOString(),
          id: project.id,
          projectName: project.projectName,
          aspectRatio: project.aspectRatio,
          fps: project.fps,
          currentTime: project.currentTime,
          assets: project.assets,
          clips: project.clips,
          timelineZoom: project.timelineZoom,
          snapEnabled: project.snapEnabled,
          trackSettings: project.trackSettings,
          extraTrackIds: project.extraTrackIds,
          trackOrder: project.trackOrder,
          project,
        },
        null,
        2
      );

      // Write clean named project JSON file in targetDir (protecting against colliding different project IDs)
      let canWriteNamed = true;
      if (fs.existsSync(namedBackupPath)) {
        try {
          const existingRaw = await fs.promises.readFile(namedBackupPath, 'utf8');
          const existingParsed = JSON.parse(existingRaw) as { id?: string; project?: { id?: string } };
          const ownerId = existingParsed?.project?.id ?? existingParsed?.id;
          if (ownerId && ownerId !== project.id) {
            canWriteNamed = false;
          }
        } catch {
          // overwrite unreadable/empty collision check fallback
        }
      }
      if (canWriteNamed) {
        await writeFileAtomic(namedBackupPath, payloadJson);
      }

      await writeFileAtomic(canonicalBackupPath, payloadJson);
      await writeFileAtomic(latestSnapshotPath, payloadJson);

      res.json({
        ok: true,
        backupPath: canWriteNamed ? namedBackupPath : canonicalBackupPath,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to write project backup.',
      });
    }
  });

  app.post(
    '/api/projects/media/:assetId',
    express.raw({ type: '*/*', limit: '250mb' }),
    async (req: Request, res: Response) => {
      try {
        const assetId = sanitizeBackupSegment(req.params.assetId, '');
        if (!assetId) {
          res.status(400).json({ error: 'Invalid assetId.' });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Empty media payload.' });
          return;
        }

        await fs.promises.mkdir(PROJECT_BACKUP_MEDIA_ROOT, { recursive: true });
        const blobPath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.bin`);
        const metaPath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.meta.json`);

        // Idempotent write: never delete or corrupt an already-backed-up media file
        if (!fs.existsSync(blobPath)) {
          await writeFileAtomic(blobPath, req.body);
        }
        if (!fs.existsSync(metaPath)) {
          const mimeType = typeof req.header('x-asset-type') === 'string' && req.header('x-asset-type')
            ? req.header('x-asset-type')
            : req.header('content-type') || 'application/octet-stream';
          const assetName = typeof req.header('x-asset-name') === 'string'
            ? decodeURIComponent(req.header('x-asset-name') || assetId)
            : assetId;
          await writeFileAtomic(
            metaPath,
            JSON.stringify({ id: assetId, name: assetName, type: mimeType, size: req.body.length })
          );
        }
        res.json({ ok: true, assetId, size: req.body.length });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to back up media asset.',
        });
      }
    }
  );

  app.post(
    '/api/projects/media/:assetId/chunk',
    express.raw({ type: 'application/octet-stream', limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const assetId = sanitizeBackupSegment(req.params.assetId, '');
        if (!assetId) {
          res.status(400).json({ error: 'Invalid assetId.' });
          return;
        }
        const chunkIndex = Number(req.header('x-chunk-index'));
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
          res.status(400).json({ error: 'Invalid chunk index.' });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Empty chunk payload.' });
          return;
        }
        await fs.promises.mkdir(PROJECT_BACKUP_MEDIA_ROOT, { recursive: true });
        const blobPath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.bin`);
        if (fs.existsSync(blobPath)) {
          res.json({ ok: true, skipped: true, chunkIndex });
          return;
        }
        const stagePath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.part.tmp`);
        const stageMetaPath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.part.meta.json`);
        if (chunkIndex === 0) {
          await fs.promises.writeFile(stagePath, req.body);
          await fs.promises.writeFile(
            stageMetaPath,
            JSON.stringify({ nextIndex: 1, size: req.body.length })
          );
          res.json({ ok: true, chunkIndex, size: req.body.length });
          return;
        }
        if (!fs.existsSync(stageMetaPath) || !fs.existsSync(stagePath)) {
          res.status(404).json({ error: 'Media backup upload session not found.' });
          return;
        }
        const stageMeta = JSON.parse(await fs.promises.readFile(stageMetaPath, 'utf8')) as {
          nextIndex?: number;
          size?: number;
        };
        if (chunkIndex !== stageMeta.nextIndex) {
          res.status(409).json({
            error: `Unexpected chunk order (expected ${stageMeta.nextIndex ?? 0}, got ${chunkIndex}).`,
          });
          return;
        }
        await fs.promises.appendFile(stagePath, req.body);
        const totalSize = (stageMeta.size ?? 0) + req.body.length;
        await fs.promises.writeFile(
          stageMetaPath,
          JSON.stringify({ nextIndex: chunkIndex + 1, size: totalSize })
        );
        res.json({ ok: true, chunkIndex, size: totalSize });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Chunked media backup failed.',
        });
      }
    }
  );

  app.post('/api/projects/media/:assetId/finalize', async (req: Request, res: Response) => {
    try {
      const assetId = sanitizeBackupSegment(req.params.assetId, '');
      if (!assetId) {
        res.status(400).json({ error: 'Invalid assetId.' });
        return;
      }
      const body = (req.body ?? {}) as { name?: unknown; type?: unknown; totalSize?: unknown };
      const blobPath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.bin`);
      const metaPath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.meta.json`);
      const stagePath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.part.tmp`);
      const stageMetaPath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.part.meta.json`);

      if (!fs.existsSync(blobPath)) {
        if (!fs.existsSync(stagePath)) {
          res.status(404).json({ error: 'Staged media backup not found.' });
          return;
        }
        await fs.promises.rename(stagePath, blobPath);
      } else {
        await fs.promises.rm(stagePath, { force: true }).catch(() => {});
      }
      await fs.promises.rm(stageMetaPath, { force: true }).catch(() => {});

      const stat = await fs.promises.stat(blobPath);
      if (!fs.existsSync(metaPath)) {
        const mimeType =
          typeof body.type === 'string' && body.type.trim()
            ? body.type.trim()
            : 'application/octet-stream';
        const assetName =
          typeof body.name === 'string' && body.name.trim() ? body.name.trim() : assetId;
        await writeFileAtomic(
          metaPath,
          JSON.stringify({ id: assetId, name: assetName, type: mimeType, size: stat.size })
        );
      }
      res.json({ ok: true, assetId, size: stat.size });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to finalize chunked media backup.',
      });
    }
  });

  app.get('/api/projects/media/:assetId', async (req: Request, res: Response) => {
    try {
      const assetId = sanitizeBackupSegment(req.params.assetId, '');
      if (!assetId) {
        res.status(400).json({ error: 'Invalid assetId.' });
        return;
      }
      const blobPath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.bin`);
      const metaPath = path.join(PROJECT_BACKUP_MEDIA_ROOT, `${assetId}.meta.json`);
      if (!fs.existsSync(blobPath)) {
        res.status(404).json({ error: 'Backed up media not found.' });
        return;
      }
      let mimeType = 'application/octet-stream';
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as { type?: string };
          if (meta.type) mimeType = meta.type;
        } catch {
          // fallback mime
        }
      }
      res.setHeader('Content-Type', mimeType);
      res.sendFile(blobPath);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to read backed up media.',
      });
    }
  });

  // Chunked binary upload endpoint (supports arbitrarily large media files across reverse proxies)
  app.post(
    '/api/captions/extract-audio/chunk',
    express.raw({ type: 'application/octet-stream', limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const uploadId = req.header('x-upload-id') ?? String(req.query.uploadId ?? '');
        const chunkIndexRaw = req.header('x-chunk-index') ?? String(req.query.chunkIndex ?? '');
        const chunkIndex = Number(chunkIndexRaw);
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
          res.status(400).json({ error: 'Invalid chunk index.' });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Empty or invalid binary upload chunk.' });
          return;
        }

        const jobDir = resolveSafeChunkJobDir(uploadId);
        const inputPath = path.join(jobDir, 'input.media');
        const metaPath = path.join(jobDir, 'meta.json');

        if (chunkIndex === 0) {
          void cleanupStaleChunkJobs();
          await fs.promises.rm(jobDir, { recursive: true, force: true });
          await fs.promises.mkdir(jobDir, { recursive: true });
          await fs.promises.writeFile(inputPath, req.body);
          await fs.promises.writeFile(
            metaPath,
            JSON.stringify({ nextIndex: 1, totalBytes: req.body.length })
          );
          res.json({ ok: true, chunkIndex, receivedBytes: req.body.length, totalBytes: req.body.length });
          return;
        }

        if (!fs.existsSync(metaPath)) {
          res.status(404).json({ error: 'Upload session not found or expired. Please retry.' });
          return;
        }
        const metaRaw = await fs.promises.readFile(metaPath, 'utf8');
        const meta = JSON.parse(metaRaw) as { nextIndex?: number; totalBytes?: number };
        if (chunkIndex !== meta.nextIndex) {
          res.status(409).json({
            error: `Unexpected chunk order (expected ${meta.nextIndex ?? 0}, got ${chunkIndex}).`,
          });
          return;
        }

        await fs.promises.appendFile(inputPath, req.body);
        const totalBytes = (meta.totalBytes ?? 0) + req.body.length;
        await fs.promises.writeFile(
          metaPath,
          JSON.stringify({ nextIndex: chunkIndex + 1, totalBytes })
        );
        res.json({ ok: true, chunkIndex, receivedBytes: req.body.length, totalBytes });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Chunk upload failed.';
        res.status(400).json({ error: sanitizeServerErrorText(msg) });
      }
    }
  );

  // Finalize chunked upload -> run FFmpeg extraction -> clean up temp directory
  app.post('/api/captions/extract-audio/finalize', async (req: Request, res: Response) => {
    let jobDir: string | null = null;
    try {
      const { uploadId, startOffset, duration } = (req.body ?? {}) as {
        uploadId?: string;
        startOffset?: number;
        duration?: number;
      };
      jobDir = resolveSafeChunkJobDir(uploadId);
      const inputPath = path.join(jobDir, 'input.media');
      if (!fs.existsSync(inputPath)) {
        res.status(404).json({ error: 'Uploaded media session missing or expired. Please retry.' });
        return;
      }
      if (!resolvedFfmpegPath) {
        res.status(503).json({ error: 'FFmpeg binary is unavailable on the server.' });
        return;
      }

      await extractAudioResponseFromMediaFile(inputPath, startOffset, duration, res);
    } catch (err) {
      handleAudioExtractError(err, res);
    } finally {
      if (jobDir) {
        await fs.promises.rm(jobDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  });

  // Clean up aborted chunked upload sessions
  app.delete('/api/captions/extract-audio/chunk/:uploadId', async (req: Request, res: Response) => {
    try {
      const jobDir = resolveSafeChunkJobDir(req.params.uploadId);
      await fs.promises.rm(jobDir, { recursive: true, force: true });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid upload session.' });
    }
  });

  // Single-request multipart extraction (fast path for smaller files; zero artificial MB limit)
  app.post('/api/captions/extract-audio', (req: Request, res: Response) => {
    uploadMedia.single('media')(req, res, async (uploadErr: unknown) => {
      const reqWithDir = req as Request & { captionJobDir?: string };
      const jobDir = reqWithDir.captionJobDir;

      const cleanupJobDir = async () => {
        if (jobDir) {
          await fs.promises.rm(jobDir, { recursive: true, force: true }).catch(() => {});
        }
      };

      if (uploadErr) {
        await cleanupJobDir();
        const msg =
          uploadErr instanceof Error
            ? uploadErr.message
            : 'Media upload failed.';
        res.status(400).json({ error: msg });
        return;
      }

      if (!req.file) {
        await cleanupJobDir();
        res.status(400).json({ error: 'Missing media file for FFmpeg audio extraction.' });
        return;
      }

      if (!resolvedFfmpegPath) {
        await cleanupJobDir();
        res.status(503).json({ error: 'FFmpeg binary is unavailable on the server.' });
        return;
      }

      try {
        await extractAudioResponseFromMediaFile(
          req.file.path,
          req.body?.startOffset,
          req.body?.duration,
          res
        );
      } catch (err) {
        handleAudioExtractError(err, res);
      } finally {
        await cleanupJobDir();
      }
    });
  });

  // Auto-detect spoken language in audio + transcribe into timed captions in ANY language
  app.post('/api/captions/auto-detect', async (req: Request, res: Response) => {
    try {
      const { audioBase64, mimeType, duration, targetLanguage, maxWordsPerCue } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        duration?: number;
        targetLanguage?: string;
        maxWordsPerCue?: number;
      };

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: 'Missing audio data for caption detection.' });
        return;
      }
      if (audioBase64.length > 28_000_000) {
        res.status(413).json({
          error: 'Audio payload exceeds single-request limit. Switching to on-device caption detection.',
        });
        return;
      }

      const rawSafeMime = sanitizeAudioMimeType(mimeType);
      const preparedAudio = await compressWavBase64ToMp3IfAvailable(audioBase64, rawSafeMime);
      if (preparedAudio.silent || !preparedAudio.data) {
        res.json({
          detectedLanguage: 'No Speech Detected',
          languageCode: 'und',
          script: 'None',
          direction: 'ltr',
          transcript: '',
          cues: [],
        });
        return;
      }
      const safeMime = preparedAudio.mimeType;
      const safeAudioData = preparedAudio.data;
      const safeDuration = clampNum(Number(duration) || 10, 1, 86400);
      const safeMaxWords = clampNum(Math.round(Number(maxWordsPerCue) || 7), 2, 16);
      const targetLang = typeof targetLanguage === 'string' ? targetLanguage.trim() : 'auto';
      const keepOriginal = !targetLang || targetLang.toLowerCase() === 'auto';

      const ai = createGeminiClient();

      const captionResponseSchema = {
        type: 'object',
        properties: {
          detectedLanguage: {
            type: 'string',
            description: 'Human-readable name of the original detected spoken language.',
          },
          languageCode: {
            type: 'string',
            description: 'ISO 639-1 / BCP-47 code of the output caption language (e.g. ur, en, hi, ar, es).',
          },
          script: {
            type: 'string',
            description: 'Primary writing script name of the output captions (e.g. Arabic/Nastaliq, Latin, Devanagari, Han).',
          },
          direction: {
            type: 'string',
            description: 'Text direction of the output captions: either "rtl" or "ltr".',
          },
          cues: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                startTime: { type: 'number' },
                endTime: { type: 'number' },
                text: { type: 'string' },
              },
            },
          },
        },
      };

      const isHinglishTarget =
        targetLang.toLowerCase().includes('hinglish') ||
        targetLang.toLowerCase().includes('roman urdu');
      const languageInstruction = keepOriginal
        ? 'CRITICAL: Keep every caption in the EXACT same language and native writing script spoken in the audio (e.g., Urdu in اردو script, Hindi in हिन्दी Devanagari, Arabic in العربية, Punjabi in شاہ مکھی/گورمکھی or Gurmukhi, Persian in فارسی, English in English, Spanish in Español, etc.). NEVER translate non-English spoken speech into English.'
        : isHinglishTarget
        ? `Translate or transliterate the captions naturally into ${targetLang} using conversational Romanized Hindi/Urdu in Latin alphabet (LTR), e.g. "Aaj hum video edit kar rahe hain".`
        : `Translate the captions accurately into ${targetLang} using its natural native writing script.`;

      const captionSystemInstruction =
        'You are a universal multilingual video captioning engine supporting every world language and writing script (Urdu Nastaliq/Arabic RTL, Hindi Devanagari, Hinglish / Roman Urdu in Latin script, Arabic RTL, Persian RTL, Pashto RTL, Punjabi, Bengali, CJK, Hangul, Cyrillic, Hebrew RTL, Thai, Tamil, Spanish, French, Turkish, English, etc.). ' +
        'Listen directly to the audio or transcript carefully. When target language is Auto, NEVER translate spoken speech into English—always preserve the speaker\'s exact spoken language and native script verbatim. Set direction ("rtl" for Arabic-script Urdu, Arabic, Persian, Pashto, Sindhi, Hebrew; "ltr" for Hinglish, Roman Urdu, English, Hindi Devanagari, and all other LTR scripts), and produce cleanly timed subtitle cues spanning 0 to audio duration without overlapping. ' +
        'CRITICAL ANTI-HALLUCINATION RULE: Transcribe ONLY actual human words genuinely spoken. If the audio is silent, background hum, beeps, pure tones, or instrumental music without spoken words, return cues: [] and detectedLanguage: "No Speech Detected". NEVER invent stock phrases like "Hello, how are you?" or "Thank you for watching".';

      const SINGLE_PASS_AUDIO_TIMEOUT_MS = 28000;

      // Primary single-pass audio-native transcription via Interactions API
      try {
        const audioInput = [
          {
            type: 'audio' as const,
            mime_type: safeMime,
            data: safeAudioData,
          },
          {
            type: 'text' as const,
            text:
              `Listen carefully to this ${safeDuration.toFixed(2)}-second audio clip and transcribe ONLY clearly spoken human speech into tightly voice-synced subtitle cues.\n` +
              `Timing rules: startTime and endTime MUST be in seconds within 0 to ${safeDuration.toFixed(2)}, matching when each spoken phrase begins and staying continuous with zero gaps between consecutive cues (each cue's endTime should meet the next cue's startTime).\n` +
              `Max words per caption cue: ${safeMaxWords} words. Keep phrasing crisp, readable, and punctuated.\n` +
              `${languageInstruction}\n` +
              `If there is only silence, background noise, beeps, or instrumental music without spoken words, return cues: [] and detectedLanguage: "No Speech Detected".`,
          },
        ];

        const structRes = await createInteractionWithFallback(
          ai,
          TEXT_FALLBACK_MODELS,
          (model) => ({
            model,
            input: audioInput,
            system_instruction: captionSystemInstruction,
            generation_config: {
              thinking_level: getFastThinkingLevel(model),
            },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: captionResponseSchema,
            },
            store: false,
          }),
          SINGLE_PASS_AUDIO_TIMEOUT_MS
        );

        const parsed = safeParseModelJson<{
          detectedLanguage?: string;
          languageCode?: string;
          script?: string;
          direction?: string;
          cues?: CuePayload[];
        }>(structRes.output_text ?? '{}');

        const normalizedCues = filterValidSpeechCues(
          normalizeSequentialCues(parsed.cues, safeDuration)
        );
        const cleanCues = splitCuesByMaxWords(normalizedCues, safeMaxWords, safeDuration);
        const joinedText = cleanCues.map((c) => c.text).join(' ');
        const hasRtlChars = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(
          joinedText
        );
        const resolvedDirection: 'ltr' | 'rtl' =
          cleanCues.length === 0
            ? 'ltr'
            : hasRtlChars
            ? 'rtl'
            : parsed.direction === 'rtl'
            ? 'rtl'
            : 'ltr';

        res.json({
          detectedLanguage:
            cleanCues.length === 0
              ? 'No Speech Detected'
              : parsed.detectedLanguage || 'Detected Speech',
          languageCode: cleanCues.length === 0 ? 'und' : parsed.languageCode || 'und',
          script:
            cleanCues.length === 0
              ? 'None'
              : parsed.script || (hasRtlChars ? 'Arabic / RTL' : 'Unicode'),
          direction: resolvedDirection,
          transcript: cleanCues.length === 0 ? '' : joinedText,
          cues: cleanCues,
        });
      } catch (primaryErr) {
        const errMsg = (primaryErr instanceof Error ? primaryErr.message : String(primaryErr)).toLowerCase();
        const isAuthOrKeyError =
          errMsg.includes('gemini_api_key') ||
          errMsg.includes('api_key_invalid') ||
          errMsg.includes('permission_denied') ||
          errMsg.includes('403');
        if (isAuthOrKeyError) {
          throw primaryErr;
        }

        // Dedicated speech transcription backup model (`gemini-3.5-transcribe` via v1beta audioAi Interactions API)
        const ac = new AbortController();
        const tmr = setTimeout(() => ac.abort(), 22000);
        try {
          const audioAi = getAudioGeminiClient();
          const transcriptionRes = (await Promise.race([
            audioAi.interactions.create({
              model: 'gemini-3.5-transcribe',
              input: [
                {
                  type: 'audio',
                  mime_type: safeMime,
                  data: safeAudioData,
                },
                {
                  type: 'text',
                  text:
                    'Transcribe ONLY actual human speech verbatim in the exact language and native writing script spoken (Urdu -> اردو, Hindi -> हिन्दी, Arabic -> العربية, English -> English). Include [MM:SS] timestamps at natural short phrase boundaries. If no speech is present, reply NO_SPEECH.',
                },
              ],
              store: false,
            } as InteractionCreateParams),
            new Promise<never>((_, reject) => {
              ac.signal.addEventListener(
                'abort',
                () => reject(new Error('Backup speech transcription timed out')),
                { once: true }
              );
            }),
          ])) as { output_text?: string };
          const rawTranscript = (transcriptionRes.output_text ?? '').trim();
          if (isNoSpeechTranscript(rawTranscript)) {
            res.json({
              detectedLanguage: 'No Speech Detected',
              languageCode: 'und',
              script: 'None',
              direction: 'ltr',
              transcript: '',
              cues: [],
            });
            return;
          }
          const parsedBackup = parseTranscriptToTimedCues(rawTranscript, safeDuration, safeMaxWords);
          let finalCues = parsedBackup.cues;
          let resolvedLang = finalCues.length === 0 ? 'No Speech Detected' : 'Detected Speech';
          let resolvedCode = 'und';
          let isRtl = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(
            rawTranscript
          );
          let resolvedScript = finalCues.length === 0 ? 'None' : isRtl ? 'Arabic / RTL' : 'Unicode';

          if (!keepOriginal && finalCues.length > 0) {
            try {
              const targetDirective = isHinglishTarget
                ? `${targetLang} (natural conversational Romanized Hindi/Urdu in Latin script, LTR)`
                : targetLang;
              const trRes = await createInteractionWithFallback(
                ai,
                TEXT_FALLBACK_MODELS,
                (model) => ({
                  model,
                  input: `Target language: ${targetDirective}.\nTranslate ALL ${finalCues.length} timed subtitle cues in exact 1-to-1 order:\n${JSON.stringify(finalCues)}`,
                  system_instruction:
                    'You are a multilingual subtitle translation engine. Preserve exact 1-to-1 cue ordering and timestamps; translate only cue text into the target language script.',
                  generation_config: {
                    thinking_level: getFastThinkingLevel(model),
                  },
                  response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: captionResponseSchema,
                  },
                  store: false,
                }),
                16000
              );
              const trParsed = safeParseModelJson<{
                detectedLanguage?: string;
                languageCode?: string;
                script?: string;
                direction?: string;
                cues?: CuePayload[];
              }>(trRes.output_text ?? '{}');
              if (Array.isArray(trParsed.cues) && trParsed.cues.length > 0) {
                finalCues = finalCues.map((orig, idx) => ({
                  startTime: orig.startTime,
                  endTime: orig.endTime,
                  text: (trParsed.cues?.[idx]?.text && trParsed.cues[idx].text.trim()) || orig.text,
                }));
                if (trParsed.detectedLanguage) resolvedLang = trParsed.detectedLanguage;
                if (trParsed.languageCode) resolvedCode = trParsed.languageCode;
                if (trParsed.script) resolvedScript = trParsed.script;
                const joinedTr = finalCues.map((c) => c.text).join(' ');
                isRtl = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(
                  joinedTr
                ) || trParsed.direction === 'rtl';
              }
            } catch {
              // Keep verbatim transcript cues if post-translation fails transiently
            }
          }

          res.json({
            detectedLanguage: resolvedLang,
            languageCode: resolvedCode,
            script: resolvedScript,
            direction: finalCues.length === 0 ? 'ltr' : isRtl ? 'rtl' : 'ltr',
            transcript: finalCues.length === 0 ? '' : finalCues.map((c) => c.text).join(' '),
            cues: finalCues,
          });
        } catch (backupErr) {
          const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          const backupMsg = backupErr instanceof Error ? backupErr.message : String(backupErr);
          console.error('[Caption API] Backup gemini-3.5-transcribe also failed:', backupMsg, '| primary:', primaryMsg);
          throw primaryErr;
        } finally {
          clearTimeout(tmr);
        }
      }
    } catch (err) {
      const info = formatApiError(err);
      res.status(info.status).json({ error: info.message, details: info.details });
    }
  });

  // Auto-detect text/subtitle language and translate captions into any target language
  app.post('/api/captions/translate', async (req: Request, res: Response) => {
    try {
      const { cues, text, targetLanguage, secondsPerCue, maxWordsPerCue } = req.body as {
        cues?: Array<{ startTime?: number; endTime?: number; text: string }>;
        text?: string;
        targetLanguage?: string;
        secondsPerCue?: number;
        maxWordsPerCue?: number;
      };

      const cleanInputCues = Array.isArray(cues)
        ? cues.filter((c) => c && typeof c.text === 'string' && c.text.trim().length > 0)
        : [];
      const cleanText = typeof text === 'string' ? text.trim() : '';

      if (cleanInputCues.length === 0 && !cleanText) {
        res.status(400).json({ error: 'Provide caption text or cues to detect/translate.' });
        return;
      }

      const targetLang = typeof targetLanguage === 'string' ? targetLanguage.trim() : 'auto';
      const safeCueSec = clampNum(Number(secondsPerCue) || 2.2, 0.6, 15);
      const safeMaxWords = clampNum(Math.round(Number(maxWordsPerCue) || 7), 2, 16);

      const ai = createGeminiClient();

      const isHinglishTarget =
        targetLang.toLowerCase().includes('hinglish') ||
        targetLang.toLowerCase().includes('roman urdu');
      const targetDirective =
        targetLang === 'auto'
          ? 'Auto-detect & preserve original language (including Hinglish / Roman Urdu if written in Roman script)'
          : isHinglishTarget
          ? `${targetLang} (natural conversational Romanized Hindi/Urdu in Latin script, LTR)`
          : targetLang;

      const translateSystemInstruction =
        'You are a multilingual subtitle detection and translation engine supporting every language on Earth, including Hinglish (Romanized Hindi/Urdu in Latin script) and Roman Urdu. ' +
        'Detect the source language accurately (recognizing Hinglish / Roman Urdu cleanly), translate or segment captions into natural short subtitle phrases in the target language script, and set direction to "rtl" ONLY for RTL scripts (Arabic-script Urdu, Arabic, Persian, Pashto, Sindhi, Hebrew) or "ltr" for Hinglish, Roman Urdu, and all LTR scripts.';

      const translateResponseSchema = {
        type: 'object',
        properties: {
          detectedLanguage: { type: 'string' },
          outputLanguage: { type: 'string' },
          languageCode: { type: 'string' },
          script: { type: 'string' },
          direction: { type: 'string' },
          cues: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                startTime: { type: 'number' },
                endTime: { type: 'number' },
                text: { type: 'string' },
              },
            },
          },
        },
      };

      const runTranslatePrompt = async (promptContent: string) => {
        const response = await createInteractionWithFallback(
          ai,
          TEXT_FALLBACK_MODELS,
          (model) => ({
            model,
            input: promptContent,
            system_instruction: translateSystemInstruction,
            generation_config: {
              thinking_level: getFastThinkingLevel(model),
            },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: translateResponseSchema,
            },
            store: false,
          }),
          24000
        );
        return safeParseModelJson<{
          detectedLanguage?: string;
          outputLanguage?: string;
          languageCode?: string;
          script?: string;
          direction?: string;
          cues?: CuePayload[];
        }>(response.output_text ?? '{}');
      };

      if (cleanInputCues.length > 0) {
        const CUE_BATCH_SIZE = 45;
        const translatedCues: Array<{ startTime: number; endTime: number; text: string }> = [];
        let firstMeta: {
          detectedLanguage?: string;
          outputLanguage?: string;
          languageCode?: string;
          script?: string;
          direction?: string;
        } = {};

        for (let offset = 0; offset < cleanInputCues.length; offset += CUE_BATCH_SIZE) {
          const batch = cleanInputCues.slice(offset, offset + CUE_BATCH_SIZE);
          const promptContent = `Target language: ${targetDirective}.\nTranslate/preserve ALL ${batch.length} timed subtitle cues in EXACTLY 1-to-1 order (${batch.length} output items) without dropping, merging, or changing their startTime/endTime:\n${JSON.stringify(batch)}`;
          const parsedBatch = await runTranslatePrompt(promptContent);
          if (offset === 0) {
            firstMeta = parsedBatch;
          }
          batch.forEach((orig, idx) => {
            translatedCues.push({
              startTime: Number((orig.startTime ?? 0).toFixed(2)),
              endTime: Number(
                Math.max((orig.startTime ?? 0) + 0.35, orig.endTime ?? (orig.startTime ?? 0) + safeCueSec).toFixed(2)
              ),
              text:
                (parsedBatch.cues?.[idx]?.text && parsedBatch.cues[idx].text.trim()) ||
                orig.text.trim(),
            });
          });
        }

        const joinedAll = translatedCues.map((c) => c.text).join(' ');
        const hasRtl = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(joinedAll);

        res.json({
          detectedLanguage: firstMeta.detectedLanguage || 'Auto-Detected',
          outputLanguage: firstMeta.outputLanguage || firstMeta.detectedLanguage || 'Auto',
          languageCode: firstMeta.languageCode || 'und',
          script: firstMeta.script || 'Unicode',
          direction: hasRtl || firstMeta.direction === 'rtl' ? 'rtl' : 'ltr',
          cues: translatedCues,
        });
        return;
      }

      const scriptPrompt = `Target language: ${targetDirective}.\nSeconds per cue: ${safeCueSec}, max words per cue: ${safeMaxWords}.\nSplit this script into natural timed caption cues starting at 0s and ${targetLang === 'auto' ? 'keep its original language' : `translate into ${targetDirective}`}:\n\n${cleanText}`;
      const parsed = await runTranslatePrompt(scriptPrompt);
      const maxTimelineLimit = 36000;
      const formattedCues = normalizeSequentialCues(parsed.cues, maxTimelineLimit, safeCueSec);

      res.json({
        detectedLanguage: parsed.detectedLanguage || 'Auto-Detected',
        outputLanguage: parsed.outputLanguage || parsed.detectedLanguage || 'Auto',
        languageCode: parsed.languageCode || 'und',
        script: parsed.script || 'Unicode',
        direction: parsed.direction === 'rtl' ? 'rtl' : 'ltr',
        cues: formattedCues,
      });
    } catch (err) {
      const info = formatApiError(err);
      res.status(info.status).json({ error: info.message, code: info.code, details: info.details });
    }
  });

  // -------- Copyright-Free Stock Media Search & Secure Proxy --------
  const isPrivateOrBlockedIp = (ipRaw: string): boolean => {
    const ip = ipRaw.toLowerCase();
    if (net.isIPv4(ip)) {
      const parts = ip.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return true;
      }
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }
    if (net.isIPv6(ip)) {
      if (ip === '::' || ip === '::1') return true;
      if (ip.startsWith('::ffff:')) {
        return isPrivateOrBlockedIp(ip.slice(7));
      }
      if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb') || ip.startsWith('ff')) {
        return true;
      }
      return false;
    }
    return true;
  };

  const assertSafeExternalHttpsUrl = async (rawUrl: string): Promise<URL> => {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error('Invalid external media URL.');
    }
    if (parsed.protocol !== 'https:') {
      throw new Error('Only HTTPS stock media URLs are allowed.');
    }
    if (parsed.username || parsed.password) {
      throw new Error('Embedded credentials in media URLs are rejected.');
    }
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      net.isIP(host) !== 0
    ) {
      throw new Error('Disallowed internal or IP-literal media host.');
    }
    const resolved = await dns.lookup(host, { all: true });
    if (!resolved || resolved.length === 0) {
      throw new Error('Could not resolve external media host.');
    }
    for (const addr of resolved) {
      if (isPrivateOrBlockedIp(addr.address)) {
        throw new Error('Resolved media host IP falls in a restricted range.');
      }
    }
    return parsed;
  };

  const signStockToken = (targetUrl: string, kind: 'thumb' | 'media', ttlMs = 6 * 3600 * 1000): string => {
    const payload = Buffer.from(
      JSON.stringify({ u: targetUrl, k: kind, exp: Date.now() + ttlMs }),
      'utf8'
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', STOCK_TOKEN_SECRET).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  };

  const verifyStockToken = (token: string): { url: string; kind: 'thumb' | 'media' } | null => {
    if (!token || typeof token !== 'string') return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const payload = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    const expectedSig = crypto
      .createHmac('sha256', STOCK_TOKEN_SECRET)
      .update(payload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        u?: string;
        k?: string;
        exp?: number;
      };
      if (!data.u || !data.exp || Date.now() > data.exp) return null;
      return { url: data.u, kind: data.k === 'thumb' ? 'thumb' : 'media' };
    } catch {
      return null;
    }
  };

  const safeFetchExternalMedia = async (
    initialUrl: string,
    extraHeaders: Record<string, string> = {},
    timeoutMs = 18000,
    maxRedirects = 4
  ): Promise<globalThis.Response> => {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      await assertSafeExternalHttpsUrl(currentUrl);
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeoutMs);
      try {
        const resp = await fetch(currentUrl, {
          headers: { ...STOCK_FETCH_HEADERS, ...extraHeaders },
          redirect: 'manual',
          signal: ac.signal,
        });
        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location) {
            throw new Error(`Stock upstream redirect missing Location (HTTP ${resp.status}).`);
          }
          currentUrl = new URL(location, currentUrl).toString();
          continue;
        }
        return resp;
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error('Too many redirects while fetching stock media.');
  };

  const makeSafeStockFilename = (
    rawTitle: string,
    mimeType: string,
    mediaType: 'image' | 'video'
  ): string => {
    const clean = rawTitle
      .replace(/^File:/i, '')
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    const base = clean || (mediaType === 'video' ? 'stock_video' : 'stock_image');
    const mime = mimeType.toLowerCase();
    let ext = mediaType === 'video' ? 'mp4' : 'jpg';
    if (mime.includes('webm')) ext = 'webm';
    else if (mime.includes('png')) ext = 'png';
    else if (mime.includes('webp')) ext = 'webp';
    else if (mime.includes('gif')) ext = 'gif';
    return `${base}.${ext}`;
  };

  interface RawStockEntry {
    id: string;
    type: 'image' | 'video';
    title: string;
    author: string;
    license: string;
    isPublicDomainZero: boolean;
    source: string;
    width: number;
    height: number;
    duration?: number;
    mimeType: string;
    rawThumbUrl: string;
    rawMediaUrl: string;
  }

  const fetchJsonWithTimeout = async <T,>(
    url: string,
    headers: Record<string, string> = {},
    timeoutMs = 7000
  ): Promise<T | null> => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetch(url, { headers: { ...STOCK_FETCH_HEADERS, ...headers }, signal: ac.signal });
      if (!r.ok) return null;
      return (await r.json()) as T;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  app.get('/api/stock/search', async (req: Request, res: Response) => {
    try {
      const rawQ = typeof req.query.q === 'string' ? req.query.q : 'nature';
      const query = rawQ.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 120) || 'nature';
      const typeParam =
        req.query.type === 'image' || req.query.type === 'video' ? req.query.type : 'all';
      const licenseParam = req.query.license === 'cc0' ? 'cc0' : 'all';
      const page = clampNum(Math.round(Number(req.query.page) || 1), 1, 20);

      const pexelsKey = process.env.PEXELS_API_KEY?.trim();
      const pixabayKey = process.env.PIXABAY_API_KEY?.trim();
      const coverrKey = process.env.COVERR_API_KEY?.trim();
      const wantsImages = typeParam === 'all' || typeParam === 'image';
      const wantsVideos = typeParam === 'all' || typeParam === 'video';

      const jobs: Array<Promise<RawStockEntry[]>> = [];

      // 1. Optional Pexels (100% Free Pexels License - Photos & Videos)
      if (pexelsKey && wantsImages) {
        jobs.push(
          (async () => {
            const data = await fetchJsonWithTimeout<{
              photos?: Array<{
                id: number;
                alt?: string;
                photographer?: string;
                width: number;
                height: number;
                src?: { large?: string; original?: string; medium?: string };
              }>;
            }>(
              `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=10&page=${page}`,
              { Authorization: pexelsKey }
            );
            return (data?.photos ?? [])
              .filter((p) => p.src?.large && p.src?.medium)
              .map((p) => ({
                id: `pexels-img-${p.id}`,
                type: 'image' as const,
                title: (p.alt || `Pexels Photo ${p.id}`).trim(),
                author: p.photographer || 'Pexels Contributor',
                license: 'Pexels Free',
                isPublicDomainZero: true,
                source: 'Pexels',
                width: p.width || 1920,
                height: p.height || 1080,
                mimeType: 'image/jpeg',
                rawThumbUrl: p.src!.medium!,
                rawMediaUrl: p.src!.large!,
              }));
          })()
        );
      }

      if (pexelsKey && wantsVideos) {
        jobs.push(
          (async () => {
            const data = await fetchJsonWithTimeout<{
              videos?: Array<{
                id: number;
                url?: string;
                image?: string;
                width: number;
                height: number;
                duration: number;
                user?: { name?: string };
                video_files?: Array<{
                  file_type?: string;
                  quality?: string;
                  width?: number;
                  height?: number;
                  link?: string;
                }>;
              }>;
            }>(
              `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&per_page=8&page=${page}`,
              { Authorization: pexelsKey }
            );
            const results: RawStockEntry[] = [];
            for (const v of data?.videos ?? []) {
              const mp4s = (v.video_files ?? [])
                .filter((f) => f.link && (f.file_type || '').includes('mp4'))
                .sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
              const picked =
                mp4s.find((f) => (f.width ?? 0) >= 1280 && (f.width ?? 0) <= 1920) ??
                mp4s[mp4s.length - 1];
              if (!picked?.link || !v.image) continue;
              results.push({
                id: `pexels-vid-${v.id}`,
                type: 'video',
                title: `${query} Stock Clip ${v.id}`,
                author: v.user?.name || 'Pexels Contributor',
                license: 'Pexels Free',
                isPublicDomainZero: true,
                source: 'Pexels',
                width: picked.width || v.width || 1280,
                height: picked.height || v.height || 720,
                duration: v.duration || 10,
                mimeType: 'video/mp4',
                rawThumbUrl: v.image,
                rawMediaUrl: picked.link,
              });
            }
            return results;
          })()
        );
      }

      // 2. Optional Pixabay (100% Free Pixabay License - Photos & Videos)
      if (pixabayKey && wantsImages) {
        jobs.push(
          (async () => {
            const data = await fetchJsonWithTimeout<{
              hits?: Array<{
                id: number;
                tags?: string;
                user?: string;
                webformatURL?: string;
                largeImageURL?: string;
                imageWidth?: number;
                imageHeight?: number;
              }>;
            }>(
              `https://pixabay.com/api/?key=${encodeURIComponent(pixabayKey)}&q=${encodeURIComponent(query)}&image_type=photo&safesearch=true&per_page=10&page=${page}`
            );
            return (data?.hits ?? [])
              .filter((h) => h.webformatURL && h.largeImageURL)
              .map((h) => ({
                id: `pixabay-img-${h.id}`,
                type: 'image' as const,
                title: h.tags ? h.tags.split(',')[0].trim() : `Pixabay Photo ${h.id}`,
                author: h.user || 'Pixabay Contributor',
                license: 'Pixabay Free',
                isPublicDomainZero: true,
                source: 'Pixabay',
                width: h.imageWidth || 1920,
                height: h.imageHeight || 1280,
                mimeType: 'image/jpeg',
                rawThumbUrl: h.webformatURL!,
                rawMediaUrl: h.largeImageURL!,
              }));
          })()
        );
      }

      if (pixabayKey && wantsVideos) {
        jobs.push(
          (async () => {
            const data = await fetchJsonWithTimeout<{
              hits?: Array<{
                id: number;
                tags?: string;
                user?: string;
                duration?: number;
                videos?: {
                  medium?: { url?: string; width?: number; height?: number; thumbnail?: string };
                  large?: { url?: string; width?: number; height?: number; thumbnail?: string };
                  small?: { url?: string; width?: number; height?: number; thumbnail?: string };
                };
              }>;
            }>(
              `https://pixabay.com/api/videos/?key=${encodeURIComponent(pixabayKey)}&q=${encodeURIComponent(query)}&safesearch=true&per_page=8&page=${page}`
            );
            const results: RawStockEntry[] = [];
            for (const h of data?.hits ?? []) {
              const vid = h.videos?.medium?.url
                ? h.videos.medium
                : h.videos?.large?.url
                ? h.videos.large
                : h.videos?.small;
              const thumb = vid?.thumbnail || h.videos?.small?.thumbnail;
              if (!vid?.url || !thumb) continue;
              results.push({
                id: `pixabay-vid-${h.id}`,
                type: 'video',
                title: h.tags ? h.tags.split(',')[0].trim() : `Pixabay Video ${h.id}`,
                author: h.user || 'Pixabay Contributor',
                license: 'Pixabay Free',
                isPublicDomainZero: true,
                source: 'Pixabay',
                width: vid.width || 1280,
                height: vid.height || 720,
                duration: h.duration || 12,
                mimeType: 'video/mp4',
                rawThumbUrl: thumb,
                rawMediaUrl: vid.url,
              });
            }
            return results;
          })()
        );
      }

      // 2b. Optional Coverr (100% Free, No Attribution Required - HD/4K Stock Videos)
      if (coverrKey && wantsVideos) {
        jobs.push(
          (async () => {
            const coverrPage = Math.max(0, page - 1);
            const data = await fetchJsonWithTimeout<{
              hits?: Array<{
                id?: string;
                title?: string;
                description?: string;
                poster?: string;
                thumbnail?: string;
                duration?: number;
                max_width?: number;
                max_height?: number;
                urls?: {
                  mp4?: string;
                  mp4_preview?: string;
                  mp4_download?: string;
                };
              }>;
            }>(
              `https://api.coverr.co/videos?query=${encodeURIComponent(query)}&page=${coverrPage}&page_size=8&urls=true`,
              { 'x-api-key': coverrKey },
              6500
            );
            const results: RawStockEntry[] = [];
            for (const h of data?.hits ?? []) {
              const mp4Url = h.urls?.mp4_download || h.urls?.mp4 || h.urls?.mp4_preview || '';
              const thumbUrl = h.thumbnail || h.poster || '';
              if (!h.id || !mp4Url.startsWith('https://') || !thumbUrl.startsWith('https://')) {
                continue;
              }
              const duration = Number(h.duration);
              results.push({
                id: `coverr-vid-${String(h.id).slice(0, 64)}`,
                type: 'video',
                title: (h.title || h.description || `${query} Coverr Clip`).trim().slice(0, 120),
                author: 'Coverr',
                license: 'Coverr Free',
                isPublicDomainZero: true,
                source: 'Coverr',
                width: Math.max(320, Number(h.max_width) || 1920),
                height: Math.max(180, Number(h.max_height) || 1080),
                duration: Number.isFinite(duration) && duration > 0 ? Number(duration.toFixed(1)) : 12,
                mimeType: 'video/mp4',
                rawThumbUrl: thumbUrl,
                rawMediaUrl: mp4Url,
              });
            }
            return results;
          })()
        );
      }

      // 3. Built-in Zero-Key Openverse CC0 & Public Domain Stock Photographs
      if (wantsImages) {
        jobs.push(
          (async () => {
            const data = await fetchJsonWithTimeout<{
              results?: Array<{
                id: string;
                title?: string;
                creator?: string;
                url?: string;
                thumbnail?: string;
                license?: string;
                width?: number;
                height?: number;
                filetype?: string;
              }>;
            }>(
              `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license=cc0,pdm&category=photograph&extension=jpg,png,webp&page_size=12&page=${page}`
            );
            const results: RawStockEntry[] = [];
            for (const r of data?.results ?? []) {
              if (!r.url || !r.thumbnail || !r.url.startsWith('https://')) continue;
              const ft = (r.filetype || '').toLowerCase();
              if (ft === 'svg' || ft === 'tif' || ft === 'tiff') continue;
              if ((r.width ?? 800) < 400 || (r.height ?? 600) < 300) continue;
              const mimeType =
                ft === 'png'
                  ? 'image/png'
                  : ft === 'webp'
                  ? 'image/webp'
                  : 'image/jpeg';
              results.push({
                id: `ov-img-${r.id}`,
                type: 'image',
                title: (r.title || `${query} Photo`).trim(),
                author: r.creator || 'CC0 Contributor',
                license: r.license === 'pdm' ? 'Public Domain' : 'CC0 Free',
                isPublicDomainZero: true,
                source: 'Openverse CC0',
                width: r.width || 1280,
                height: r.height || 853,
                mimeType,
                rawThumbUrl: r.thumbnail.startsWith('https://') ? r.thumbnail : r.url,
                rawMediaUrl: r.url,
              });
            }
            return results;
          })()
        );
      }

      // 4. Built-in Zero-Key Wikimedia Commons Copyright-Free Photos & Videos
      const wmOffset = (page - 1) * 10;
      if (wantsImages) {
        jobs.push(
          (async () => {
            const searchExpr = `${query} filetype:bitmap -painting -engraving -drawing -diagram`;
            const data = await fetchJsonWithTimeout<{
              query?: {
                pages?: Record<
                  string,
                  {
                    pageid: number;
                    title?: string;
                    imageinfo?: Array<{
                      url?: string;
                      thumburl?: string;
                      mime?: string;
                      width?: number;
                      height?: number;
                      extmetadata?: {
                        LicenseShortName?: { value?: string };
                        Artist?: { value?: string };
                      };
                    }>;
                  }
                >;
              };
            }>(
              `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
                searchExpr
              )}&gsrnamespace=6&gsrlimit=10&gsroffset=${wmOffset}&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=480&format=json`
            );
            const results: RawStockEntry[] = [];
            for (const p of Object.values(data?.query?.pages ?? {})) {
              const info = p.imageinfo?.[0];
              if (!info?.url || !info.url.startsWith('https://')) continue;
              if (
                info.mime !== 'image/jpeg' &&
                info.mime !== 'image/png' &&
                info.mime !== 'image/webp'
              ) {
                continue;
              }
              if ((info.width ?? 0) < 480 || (info.height ?? 0) < 300) continue;
              const licRaw = (info.extmetadata?.LicenseShortName?.value || '').trim();
              const licLower = licRaw.toLowerCase();
              const isZero = licLower === 'cc0' || licLower.includes('public domain') || licLower.startsWith('pd');
              const isFreeCcBy = !licLower.includes('-nc') && !licLower.includes('-nd') && licLower.startsWith('cc by');
              if (!isZero && (licenseParam === 'cc0' || !isFreeCcBy)) continue;
              const artistRaw = (info.extmetadata?.Artist?.value || 'Wikimedia Commons')
                .replace(/<[^>]+>/g, '')
                .trim();
              results.push({
                id: `wm-img-${p.pageid}`,
                type: 'image',
                title: (p.title || 'Wikimedia Stock Photo').replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, ''),
                author: artistRaw.slice(0, 60) || 'Wikimedia Commons',
                license: isZero ? (licLower === 'cc0' ? 'CC0 Free' : 'Public Domain') : licRaw,
                isPublicDomainZero: isZero,
                source: 'Wikimedia Free',
                width: info.width || 1280,
                height: info.height || 720,
                mimeType: info.mime,
                rawThumbUrl: info.thumburl || info.url,
                rawMediaUrl: info.url,
              });
            }
            return results;
          })()
        );
      }

      if (wantsVideos) {
        jobs.push(
          (async () => {
            const searchExpr = `${query} filetype:video`;
            const data = await fetchJsonWithTimeout<{
              query?: {
                pages?: Record<
                  string,
                  {
                    pageid: number;
                    title?: string;
                    imageinfo?: Array<{
                      url?: string;
                      thumburl?: string;
                      mime?: string;
                      width?: number;
                      height?: number;
                      duration?: number;
                      size?: number;
                      extmetadata?: {
                        LicenseShortName?: { value?: string };
                        Artist?: { value?: string };
                      };
                    }>;
                  }
                >;
              };
            }>(
              `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
                searchExpr
              )}&gsrnamespace=6&gsrlimit=10&gsroffset=${wmOffset}&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=480&format=json`
            );
            const results: RawStockEntry[] = [];
            for (const p of Object.values(data?.query?.pages ?? {})) {
              const info = p.imageinfo?.[0];
              if (!info?.url || !info.url.startsWith('https://')) continue;
              if (info.mime !== 'video/mp4' && info.mime !== 'video/webm') continue;
              if ((info.width ?? 0) < 320 || (info.duration ?? 0) < 0.8 || (info.duration ?? 0) > 600) {
                continue;
              }
              if ((info.size ?? 0) > STOCK_MAX_MEDIA_BYTES) continue;
              const licRaw = (info.extmetadata?.LicenseShortName?.value || '').trim();
              const licLower = licRaw.toLowerCase();
              const isZero = licLower === 'cc0' || licLower.includes('public domain') || licLower.startsWith('pd');
              const isFreeCcBy = !licLower.includes('-nc') && !licLower.includes('-nd') && licLower.startsWith('cc by');
              if (!isZero && (licenseParam === 'cc0' || !isFreeCcBy)) continue;
              const artistRaw = (info.extmetadata?.Artist?.value || 'Wikimedia Commons')
                .replace(/<[^>]+>/g, '')
                .trim();
              results.push({
                id: `wm-vid-${p.pageid}`,
                type: 'video',
                title: (p.title || 'Wikimedia Stock Video').replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, ''),
                author: artistRaw.slice(0, 60) || 'Wikimedia Commons',
                license: isZero ? (licLower === 'cc0' ? 'CC0 Free' : 'Public Domain') : licRaw,
                isPublicDomainZero: isZero,
                source: 'Wikimedia Free',
                width: info.width || 1280,
                height: info.height || 720,
                duration: Number((info.duration ?? 10).toFixed(1)),
                mimeType: info.mime,
                rawThumbUrl: info.thumburl || '',
                rawMediaUrl: info.url,
              });
            }
            return results;
          })()
        );

        // 5. Built-in Zero-Key NASA Public Domain HD Video Library (MP4)
        jobs.push(
          (async () => {
            const nasa = await fetchJsonWithTimeout<{
              collection?: {
                items?: Array<{
                  href?: string;
                  data?: Array<{ nasa_id?: string; title?: string; center?: string }>;
                  links?: Array<{ href?: string; rel?: string; render?: string }>;
                }>;
              };
            }>(
              `https://images-api.nasa.gov/search?q=${encodeURIComponent(
                query
              )}&media_type=video&page_size=6&page=${page}`,
              {},
              6500
            );
            const candidates = (nasa?.collection?.items ?? []).slice(0, 5);
            const resolved = await Promise.all(
              candidates.map(async (it): Promise<RawStockEntry | null> => {
                const meta = it.data?.[0];
                const thumb = it.links?.find((l) => l.rel === 'preview')?.href || it.links?.[0]?.href;
                if (!it.href || !meta?.nasa_id || !thumb || !thumb.startsWith('https://')) {
                  return null;
                }
                const files = await fetchJsonWithTimeout<string[]>(it.href, {}, 4000);
                if (!Array.isArray(files)) return null;
                const mp4 =
                  files.find((u) => u.endsWith('~medium.mp4')) ||
                  files.find((u) => u.endsWith('~small.mp4')) ||
                  files.find((u) => u.endsWith('~orig.mp4')) ||
                  files.find((u) => /\.mp4$/i.test(u));
                if (!mp4) return null;
                const httpsMp4 = mp4.replace(/^http:\/\//i, 'https://');
                return {
                  id: `nasa-vid-${meta.nasa_id}`,
                  type: 'video',
                  title: (meta.title || `NASA Stock ${meta.nasa_id}`).trim(),
                  author: meta.center || 'NASA Public Domain',
                  license: 'Public Domain',
                  isPublicDomainZero: true,
                  source: 'NASA PD',
                  width: 1280,
                  height: 720,
                  mimeType: 'video/mp4',
                  rawThumbUrl: thumb,
                  rawMediaUrl: httpsMp4,
                };
              })
            );
            return resolved.filter((x): x is RawStockEntry => Boolean(x));
          })()
        );
      }

      const settled = await Promise.all(jobs);
      const rawAll = settled.flat();

      // Deduplicate and interleave videos & images for balanced discovery
      const seenKeys = new Set<string>();
      const videos: RawStockEntry[] = [];
      const images: RawStockEntry[] = [];

      for (const entry of rawAll) {
        const key = `${entry.type}:${entry.rawMediaUrl}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        if (entry.type === 'video') videos.push(entry);
        else images.push(entry);
      }

      const ordered: RawStockEntry[] = [];
      if (typeParam === 'all') {
        const maxLen = Math.max(videos.length, images.length);
        for (let i = 0; i < maxLen; i++) {
          if (i < videos.length) ordered.push(videos[i]);
          if (i < images.length) ordered.push(images[i]);
        }
      } else {
        ordered.push(...videos, ...images);
      }

      const items = ordered.map((entry) => {
        const suggestedFilename = makeSafeStockFilename(entry.title, entry.mimeType, entry.type);
        const mediaToken = signStockToken(entry.rawMediaUrl, 'media');
        const thumbToken = signStockToken(entry.rawThumbUrl || entry.rawMediaUrl, 'thumb');
        const encodedName = encodeURIComponent(suggestedFilename);
        return {
          id: entry.id,
          type: entry.type,
          title: entry.title,
          author: entry.author,
          license: entry.license,
          isPublicDomainZero: entry.isPublicDomainZero,
          source: entry.source,
          width: entry.width,
          height: entry.height,
          duration: entry.duration,
          mimeType: entry.mimeType,
          suggestedFilename,
          thumbUrl: entry.rawThumbUrl
            ? `/api/stock/proxy?token=${encodeURIComponent(thumbToken)}`
            : '',
          previewUrl: `/api/stock/proxy?token=${encodeURIComponent(mediaToken)}`,
          downloadUrl: `/api/stock/proxy?token=${encodeURIComponent(
            mediaToken
          )}&download=1&filename=${encodedName}`,
        };
      });

      const activeSources = Array.from(new Set(items.map((i) => i.source)));
      res.json({
        items,
        page,
        hasMore: items.length >= 8,
        sources: activeSources,
        query,
        providersConfigured: {
          pexels: Boolean(pexelsKey),
          pixabay: Boolean(pixabayKey),
          coverr: Boolean(coverrKey),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Stock media search failed.';
      res.status(500).json({ error: sanitizeServerErrorText(msg) });
    }
  });

  app.get('/api/stock/proxy', async (req: Request, res: Response) => {
    try {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const verified = verifyStockToken(token);
      if (!verified) {
        res.status(403).json({ error: 'Invalid or expired stock media token.' });
        return;
      }

      const reqHeaders: Record<string, string> = {};
      if (typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/i.test(req.headers.range)) {
        reqHeaders.Range = req.headers.range;
      }

      const upstream = await safeFetchExternalMedia(verified.url, reqHeaders, 25000);
      if (!upstream.ok && upstream.status !== 206) {
        res.status(502).json({
          error: `Upstream stock media host returned HTTP ${upstream.status}.`,
        });
        return;
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (
        contentType.includes('svg') ||
        (!contentType.startsWith('image/') &&
          !contentType.startsWith('video/') &&
          contentType !== 'application/octet-stream' &&
          contentType !== '')
      ) {
        res.status(415).json({ error: 'Upstream file is not a valid image or video.' });
        return;
      }

      const contentLengthHeader = upstream.headers.get('content-length');
      const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;
      if (contentLength > STOCK_MAX_MEDIA_BYTES) {
        res.status(413).json({ error: 'Stock media file exceeds 90 MB safety limit.' });
        return;
      }

      res.status(upstream.status === 206 ? 206 : 200);
      res.setHeader('Content-Type', contentType || (verified.kind === 'thumb' ? 'image/jpeg' : 'application/octet-stream'));
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      const acceptRanges = upstream.headers.get('accept-ranges');
      const contentRange = upstream.headers.get('content-range');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (contentLengthHeader) res.setHeader('Content-Length', contentLengthHeader);

      if (req.query.download === '1') {
        const rawFilename =
          typeof req.query.filename === 'string' ? req.query.filename : 'stock_media';
        const safeAsciiName =
          rawFilename.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 72) ||
          'stock_media';
        res.setHeader('Content-Disposition', `attachment; filename="${safeAsciiName}"`);
      }

      if (!upstream.body) {
        const arr = Buffer.from(await upstream.arrayBuffer());
        res.send(arr);
        return;
      }

      const reader = upstream.body.getReader();
      let transferred = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          transferred += value.byteLength;
          if (transferred > STOCK_MAX_MEDIA_BYTES) {
            await reader.cancel();
            res.destroy();
            return;
          }
          if (!res.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => res.once('drain', resolve));
          }
        }
        res.end();
      } catch {
        if (!res.headersSent) {
          res.status(502).json({ error: 'Interrupted while streaming stock media.' });
        } else {
          res.end();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Stock proxy request failed.';
      if (!res.headersSent) {
        res.status(400).json({ error: sanitizeServerErrorText(msg) });
      } else {
        res.end();
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Native FFmpeg Direct Export Endpoints (/api/export/*)
  // ---------------------------------------------------------------------------
  interface DirectExportVisualClipPayload {
    assetKey: string;
    assetType: 'image' | 'video';
    startTime: number;
    duration: number;
    sourceOffset?: number;
    speed?: number;
    kenBurns?: 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'pan-zoom';
    panZoomStartScale?: number;
    panZoomEndScale?: number;
    panZoomStartX?: number;
    panZoomStartY?: number;
    panZoomEndX?: number;
    panZoomEndY?: number;
    fadeIn?: number;
    fadeOut?: number;
    opacity?: number;
    scale?: number;
    x?: number;
    y?: number;
    rotation?: number;
    flipH?: boolean;
    flipV?: boolean;
    brightness?: number;
    contrast?: number;
    saturation?: number;
    vignette?: number;
    prebakedImage?: boolean;
    chromaKeyEnabled?: boolean;
    chromaKeyColor?: string;
    chromaKeyTolerance?: number;
  }

  interface DirectExportOverlayPayload {
    assetKey: string;
    startTime: number;
    duration: number;
  }

  interface DirectExportLoopingOverlayPayload {
    frameKeys: string[];
    frameDuration: number;
    startTime: number;
    duration: number;
    x: number;
    y: number;
  }

  interface DirectExportAudioClipPayload {
    assetKey: string;
    startTime: number;
    duration: number;
    sourceOffset?: number;
    speed?: number;
    volume?: number; // 0..200
    fadeIn?: number;
    fadeOut?: number;
    isBgm?: boolean;
    duckingAmount?: number; // 0..95
  }

  interface DirectExportDuckInterval {
    start: number;
    end: number;
  }

  interface DirectExportJobState {
    jobId: string;
    jobDir: string;
    status: 'running' | 'done' | 'error' | 'cancelled';
    stage: 'audio' | 'encoding' | 'muxing';
    stageLabel: string;
    percent: number;
    frame: number;
    totalFrames: number;
    fpsSpeed: number;
    realtimeFactor: number;
    outputBytes: number;
    bitrateKbps: number;
    fps?: number;
    bitrateMbps?: number;
    startedAt: number;
    encodeStartedAt: number;
    elapsedMs: number;
    outputPath: string;
    lastCheckpointAt?: number;
    activeDownloads?: number;
    error?: string;
    child?: ChildProcess | null;
    cancelled: boolean;
  }

  interface DirectExportStartManifest {
    version: 1;
    jobId: string;
    width: number;
    height: number;
    ovWidth: number;
    ovHeight: number;
    fps: number;
    bitrateMbps: number;
    bitrateK: number;
    totalDuration: number;
    overlayScaleTarget: boolean;
    totalFrames: number;
    explicitAudioKey: string | null;
    visualClips: DirectExportVisualClipPayload[];
    overlays: DirectExportOverlayPayload[];
    loopingOverlays: DirectExportLoopingOverlayPayload[];
    audioClips: DirectExportAudioClipPayload[];
    duckIntervals: DirectExportDuckInterval[];
    startedAt: number;
  }

  const directExportJobs = new Map<string, DirectExportJobState>();
  const resumingDirectJobs = new Map<string, Promise<DirectExportJobState | null>>();
  const cancelledDirectJobIds = new Set<string>();

  function serializeDirectJobSnapshot(job: DirectExportJobState) {
    return {
      jobId: job.jobId,
      status: job.status,
      stage: job.stage,
      stageLabel: job.stageLabel,
      percent: job.percent,
      frame: job.frame,
      totalFrames: job.totalFrames,
      fpsSpeed: job.fpsSpeed,
      realtimeFactor: job.realtimeFactor,
      outputBytes: job.outputBytes,
      bitrateKbps: job.bitrateKbps,
      fps: job.fps ?? 30,
      bitrateMbps: job.bitrateMbps ?? 8,
      startedAt: job.startedAt,
      elapsedMs: job.status === 'running' ? Date.now() - job.startedAt : job.elapsedMs,
      outputPath: job.outputPath,
      error: job.error,
      updatedAt: Date.now(),
    };
  }

  function writeDirectJobCheckpoint(job: DirectExportJobState, force = false): void {
    const now = Date.now();
    if (!force && job.lastCheckpointAt && now - job.lastCheckpointAt < 1200) {
      return;
    }
    job.lastCheckpointAt = now;
    const statusPath = path.join(job.jobDir, 'job_status.json');
    const payload = JSON.stringify(serializeDirectJobSnapshot(job));
    void fs.promises
      .mkdir(job.jobDir, { recursive: true })
      .then(() => writeFileAtomic(statusPath, Buffer.from(payload, 'utf8')))
      .catch(() => {});
  }

  async function readDirectJobCheckpoint(jobDir: string) {
    const statusPath = path.join(jobDir, 'job_status.json');
    if (!fs.existsSync(statusPath)) return null;
    try {
      const raw = await fs.promises.readFile(statusPath, 'utf8');
      const parsed = JSON.parse(raw) as ReturnType<typeof serializeDirectJobSnapshot> & {
        updatedAt?: number;
      };
      if (!parsed || typeof parsed.status !== 'string') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async function probeValidMediaDurationSec(filePath: string): Promise<number | null> {
    if (!fs.existsSync(filePath)) return null;
    const st = await fs.promises.stat(filePath).catch(() => null);
    if (!st || st.size <= 1024) return null;
    if (!resolvedFfprobePath) return st.size > 1024 ? 1 : null;
    try {
      const { stdout } = await execFileAsync(
        resolvedFfprobePath,
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          filePath,
        ],
        { timeout: 30000 }
      );
      const dur = Number(stdout.trim());
      return Number.isFinite(dur) && dur > 0 ? dur : null;
    } catch {
      return null;
    }
  }

  function resolveSafeExportJobDir(rawJobId: unknown): string {
    const jobId = typeof rawJobId === 'string' ? rawJobId.trim() : '';
    if (!UPLOAD_ID_PATTERN.test(jobId)) {
      throw new Error('Invalid export job ID.');
    }
    const resolved = path.resolve(EXPORT_JOBS_ROOT, jobId);
    if (!resolved.startsWith(EXPORT_JOBS_ROOT + path.sep)) {
      throw new Error('Invalid export job directory.');
    }
    return resolved;
  }

  function resolveSafeExportAssetPath(jobDir: string, rawKey: unknown): string {
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!EXPORT_ASSET_KEY_PATTERN.test(key) || key === '.' || key === '..') {
      throw new Error('Invalid export asset key.');
    }
    const assetsDir = path.resolve(jobDir, 'assets');
    const resolved = path.resolve(assetsDir, key);
    if (!resolved.startsWith(assetsDir + path.sep)) {
      throw new Error('Invalid export asset path.');
    }
    return resolved;
  }

  function resolveSafePrerenderPath(kind: 'media' | 'overlay', rawKey: unknown): string {
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!PRERENDER_KEY_PATTERN.test(key) || key === '.' || key === '..') {
      throw new Error('Invalid prerender cache key.');
    }
    const baseDir = path.resolve(kind === 'media' ? SHARED_MEDIA_DIR : SHARED_OVERLAY_DIR);
    const resolved = path.resolve(baseDir, key);
    if (!resolved.startsWith(baseDir + path.sep)) {
      throw new Error('Invalid prerender cache path.');
    }
    return resolved;
  }

  function touchJobDirAsync(jobDir: string): void {
    const now = new Date();
    void fs.promises.utimes(jobDir, now, now).catch(() => {});
  }

  async function linkOrCopyFile(srcPath: string, destPath: string): Promise<void> {
    await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
    if (fs.existsSync(destPath)) return;
    try {
      await fs.promises.link(srcPath, destPath);
    } catch {
      await fs.promises.copyFile(srcPath, destPath);
    }
  }

  async function cleanupStaleExportJobs(): Promise<void> {
    try {
      const entries = await fs.promises.readdir(EXPORT_JOBS_ROOT, { withFileTypes: true });
      const now = Date.now();
      await Promise.all(
        entries.map(async (entry) => {
          if (!entry.isDirectory()) return;
          if (entry.name === 'shared-cache') {
            for (const subDir of [SHARED_MEDIA_DIR, SHARED_OVERLAY_DIR]) {
              try {
                const subEntries = await fs.promises.readdir(subDir, { withFileTypes: true });
                for (const se of subEntries) {
                  if (!se.isFile()) continue;
                  const fp = path.join(subDir, se.name);
                  const st = await fs.promises.stat(fp).catch(() => null);
                  if (st && now - Math.max(st.mtimeMs, st.atimeMs || 0) > PRERENDER_CACHE_TTL_MS) {
                    await fs.promises.rm(fp, { force: true }).catch(() => {});
                  }
                }
              } catch {
                // cache dir not created yet
              }
            }
            return;
          }
          const memJob = directExportJobs.get(entry.name);
          if (memJob && (memJob.status === 'running' || (memJob.activeDownloads ?? 0) > 0)) {
            return;
          }
          const full = path.join(EXPORT_JOBS_ROOT, entry.name);
          try {
            const diskSnap = await readDirectJobCheckpoint(full);
            if (diskSnap && typeof diskSnap.updatedAt === 'number') {
              if (now - diskSnap.updatedAt <= EXPORT_JOB_TTL_MS) {
                return;
              }
            }
            const stat = await fs.promises.stat(full);
            let newestMs = stat.mtimeMs;
            const assetsDir = path.join(full, 'assets');
            const assetsStat = await fs.promises.stat(assetsDir).catch(() => null);
            if (assetsStat && assetsStat.mtimeMs > newestMs) {
              newestMs = assetsStat.mtimeMs;
            }
            if (now - newestMs > EXPORT_JOB_TTL_MS) {
              await fs.promises.rm(full, { recursive: true, force: true });
              directExportJobs.delete(entry.name);
            }
          } catch {
            // ignore cleanup errors
          }
        })
      );
    } catch {
      // root directory does not exist yet
    }
  }

  interface FfmpegProgressStats {
    parsedFrame: number;
    speedX: number;
    bitrateKbps: number;
    totalSizeBytes: number;
  }

  function runFfmpegSpawnWithProgress(
    args: string[],
    durationSec: number,
    targetFps: number,
    job: DirectExportJobState,
    onSliceProgress: (fraction: number, fpsVal: number, stats: FfmpegProgressStats) => void
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!resolvedFfmpegPath) {
        reject(new Error('FFmpeg binary is unavailable on the server.'));
        return;
      }
      if (job.cancelled) {
        reject(new Error('Export cancelled.'));
        return;
      }

      const passStartedAt = Date.now();
      const child = spawn(resolvedFfmpegPath, args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      job.child = child;

      let stderrTail = '';
      let stdoutBuf = '';
      let currentOutSec = 0;
      let currentFps = 0;
      let currentFrame = 0;
      let currentSpeedX = 0;
      let currentBitrateKbps = 0;
      let currentTotalSize = 0;

      const computeEffectiveFps = (): number => {
        if (currentFps > 0.1) return currentFps;
        if (currentSpeedX > 0.01) return currentSpeedX * targetFps;
        const passElapsedSec = (Date.now() - passStartedAt) / 1000;
        if (currentFrame > 0 && passElapsedSec > 0.1) {
          return currentFrame / passElapsedSec;
        }
        if (currentOutSec > 0 && passElapsedSec > 0.1) {
          return (currentOutSec * targetFps) / passElapsedSec;
        }
        return 0;
      };

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          const eqIdx = line.indexOf('=');
          if (eqIdx === -1) continue;
          const k = line.slice(0, eqIdx);
          const v = line.slice(eqIdx + 1).trim();
          if (k === 'frame') {
            const f = Number(v);
            if (Number.isFinite(f) && f >= 0) currentFrame = f;
          } else if (k === 'out_time_us' || k === 'out_time_ms') {
            const us = Number(v);
            if (Number.isFinite(us) && us >= 0) {
              currentOutSec = us / 1_000_000;
            }
          } else if (k === 'fps') {
            const parsedFps = Number(v);
            if (Number.isFinite(parsedFps) && parsedFps >= 0) {
              currentFps = parsedFps;
            }
          } else if (k === 'speed') {
            const cleaned = v.endsWith('x') ? v.slice(0, -1).trim() : v;
            const parsedSpeed = Number(cleaned);
            if (Number.isFinite(parsedSpeed) && parsedSpeed > 0) {
              currentSpeedX = parsedSpeed;
            }
          } else if (k === 'bitrate') {
            const cleaned = v.replace(/kbits\/s$/i, '').trim();
            const parsedBr = Number(cleaned);
            if (Number.isFinite(parsedBr) && parsedBr > 0) {
              currentBitrateKbps = parsedBr;
            }
          } else if (k === 'total_size') {
            const parsedSz = Number(v);
            if (Number.isFinite(parsedSz) && parsedSz > 0) {
              currentTotalSize = parsedSz;
            }
          } else if (k === 'progress') {
            const frameFrac =
              durationSec > 0 && targetFps > 0 && currentFrame > 0
                ? currentFrame / Math.max(1, durationSec * targetFps)
                : 0;
            const timeFrac = currentOutSec / Math.max(0.1, durationSec);
            const frac = clampNum(Math.max(timeFrac, frameFrac), 0, 1);
            onSliceProgress(frac, computeEffectiveFps(), {
              parsedFrame: currentFrame,
              speedX: currentSpeedX,
              bitrateKbps: currentBitrateKbps,
              totalSizeBytes: currentTotalSize,
            });
          }
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2500);
      });

      child.on('error', (err) => {
        if (job.child === child) job.child = null;
        reject(err);
      });

      child.on('close', (code) => {
        if (job.child === child) job.child = null;
        if (job.cancelled) {
          reject(new Error('Export cancelled.'));
          return;
        }
        if (code === 0) {
          const finalFps = Math.max(computeEffectiveFps(), targetFps);
          onSliceProgress(1, finalFps, {
            parsedFrame: currentFrame,
            speedX: currentSpeedX || finalFps / Math.max(1, targetFps),
            bitrateKbps: currentBitrateKbps,
            totalSizeBytes: currentTotalSize,
          });
          resolve();
        } else {
          const lines = stderrTail
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const msg = lines.slice(-3).join(' | ') || `FFmpeg exited with code ${code}`;
          reject(new Error(msg));
        }
      });
    });
  }

  function crc32Bytes(buf: Buffer): number {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) {
        c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
      }
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function makePngChunk(type: string, data: Buffer): Buffer {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32Bytes(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  }

  async function ensureEmptyOverlayPng(
    jobDir: string,
    ovWidth: number,
    ovHeight: number
  ): Promise<string> {
    const safeW = Math.max(2, Math.min(4096, Math.round(ovWidth / 2) * 2));
    const safeH = Math.max(2, Math.min(4096, Math.round(ovHeight / 2) * 2));
    const outPath = path.join(jobDir, `empty_ov_${safeW}x${safeH}.png`);
    if (fs.existsSync(outPath)) return outPath;
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(safeW, 0);
    ihdr.writeUInt32BE(safeH, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const rowBytes = 1 + safeW * 4;
    const rawScanlines = Buffer.alloc(safeH * rowBytes, 0);
    const idat = zlib.deflateSync(rawScanlines);
    const png = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      makePngChunk('IHDR', ihdr),
      makePngChunk('IDAT', idat),
      makePngChunk('IEND', Buffer.alloc(0)),
    ]);
    await fs.promises.mkdir(jobDir, { recursive: true });
    await fs.promises.writeFile(outPath, png);
    return outPath;
  }

  async function ensureEmptyOverlayWebp(
    jobDir: string,
    ovWidth: number,
    ovHeight: number
  ): Promise<string> {
    const safeW = Math.max(2, Math.min(4096, Math.round(ovWidth / 2) * 2));
    const safeH = Math.max(2, Math.min(4096, Math.round(ovHeight / 2) * 2));
    const outPath = path.join(jobDir, `empty_ov_${safeW}x${safeH}.webp`);
    if (fs.existsSync(outPath)) return outPath;
    const sharedEmptyPath = path.join(SHARED_OVERLAY_DIR, `_empty_${safeW}x${safeH}.webp`);
    if (!fs.existsSync(sharedEmptyPath) && resolvedFfmpegPath) {
      await fs.promises.mkdir(SHARED_OVERLAY_DIR, { recursive: true });
      const tmpPath = `${sharedEmptyPath}.${process.pid}.${Date.now()}.webp`;
      try {
        await execFileAsync(
          resolvedFfmpegPath,
          [
            '-hide_banner',
            '-y',
            '-f',
            'lavfi',
            '-i',
            `color=c=black@0.0:s=${safeW}x${safeH},format=yuva420p`,
            '-frames:v',
            '1',
            '-c:v',
            'libwebp',
            tmpPath,
          ],
          { timeout: 30000 }
        );
        await fs.promises.rename(tmpPath, sharedEmptyPath).catch(async () => {
          await fs.promises.copyFile(tmpPath, sharedEmptyPath);
          await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
        });
      } catch {
        await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
      }
    }
    if (fs.existsSync(sharedEmptyPath)) {
      await linkOrCopyFile(sharedEmptyPath, outPath);
      return outPath;
    }
    return await ensureEmptyOverlayPng(jobDir, safeW, safeH);
  }

  function buildDirectSliceFfmpegArgs(params: {
    jobDir: string;
    sliceIndex: number;
    sliceStart: number;
    sliceEnd: number;
    totalDuration: number;
    width: number;
    height: number;
    overlayScaleTarget: boolean;
    fps: number;
    bitrateK: number;
    visualClips: DirectExportVisualClipPayload[];
    overlays: DirectExportOverlayPayload[];
    emptyOverlayPngPath: string;
    emptyOverlayWebpPath: string;
    loopingOverlays: DirectExportLoopingOverlayPayload[];
    audioPath: string | null;
    outPath: string;
    videoDimensionsByKey?: Map<string, { width: number; height: number }>;
    inlineAudioClip?: {
      assetPath: string;
      sourceOffset: number;
      reuseFirstVideoInput?: boolean;
    } | null;
  }): string[] {
    const {
      jobDir,
      sliceIndex,
      sliceStart,
      sliceEnd,
      totalDuration,
      width,
      height,
      overlayScaleTarget,
      fps,
      bitrateK,
      visualClips,
      overlays,
      emptyOverlayPngPath,
      emptyOverlayWebpPath,
      loopingOverlays,
      audioPath,
      outPath,
      videoDimensionsByKey,
      inlineAudioClip,
    } = params;

    const sliceDur = Math.max(0.04, sliceEnd - sliceStart);
    const inputArgs: string[] = [];
    const filterSteps: string[] = [];

    const clipNeedsAlpha = (clip: DirectExportVisualClipPayload): boolean => {
      const opacity = clampNum((clip.opacity ?? 100) / 100, 0, 1);
      const scalePct = clampNum((clip.scale ?? 100) / 100, 0.1, 4);
      const fadeIn = Math.max(0, clip.fadeIn ?? 0);
      const fadeOut = Math.max(0, clip.fadeOut ?? 0);
      const chromaEnabled = Boolean(clip.chromaKeyEnabled) && !clip.prebakedImage;
      return (
        Boolean(clip.prebakedImage) ||
        opacity < 0.999 ||
        fadeIn > 0.01 ||
        fadeOut > 0.01 ||
        chromaEnabled ||
        scalePct < 0.999 ||
        Math.abs(clip.x ?? 0) > 0.1 ||
        Math.abs(clip.y ?? 0) > 0.1 ||
        Math.abs(clip.rotation ?? 0) > 0.05
      );
    };

    const firstClip = visualClips[0];
    const firstClipScalePct = firstClip ? clampNum((firstClip.scale ?? 100) / 100, 0.1, 4) : 1;
    const firstClipCoversOpaqueBase = Boolean(
      firstClip &&
        Math.max(firstClip.startTime, sliceStart) <= sliceStart + 0.002 &&
        Math.min(firstClip.startTime + firstClip.duration, sliceEnd) >= sliceEnd - 0.002 &&
        !clipNeedsAlpha(firstClip) &&
        Math.abs(firstClipScalePct - 1) <= 0.002
    );

    if (!firstClipCoversOpaqueBase) {
      filterSteps.push(
        `color=c=#050608:s=${width}x${height}:r=${fps}:d=${sliceDur.toFixed(4)}[base0]`
      );
    }
    let currentLabel = firstClipCoversOpaqueBase ? '' : 'base0';
    let inputIndex = 0;

    visualClips.forEach((clip, idx) => {
      const ovStart = Math.max(clip.startTime, sliceStart);
      const ovEnd = Math.min(clip.startTime + clip.duration, sliceEnd);
      const relStart = Math.max(0, ovStart - sliceStart);
      const relDur = Math.max(0.04, ovEnd - ovStart);
      const elapsedInClip = Math.max(0, ovStart - clip.startTime);
      const assetPath = resolveSafeExportAssetPath(jobDir, clip.assetKey);
      const speed = clampNum(clip.speed ?? 1, 0.25, 4);
      const opacity = clampNum((clip.opacity ?? 100) / 100, 0, 1);
      const scalePct = clampNum((clip.scale ?? 100) / 100, 0.1, 4);
      const fadeIn = Math.max(0, clip.fadeIn ?? 0);
      const fadeOut = Math.max(0, clip.fadeOut ?? 0);
      const chromaEnabled = Boolean(clip.chromaKeyEnabled) && !clip.prebakedImage;

      const needsAlpha =
        Boolean(clip.prebakedImage) ||
        opacity < 0.999 ||
        fadeIn > 0.01 ||
        fadeOut > 0.01 ||
        chromaEnabled ||
        scalePct < 0.999 ||
        Math.abs(clip.x ?? 0) > 0.1 ||
        Math.abs(clip.y ?? 0) > 0.1 ||
        Math.abs(clip.rotation ?? 0) > 0.05;

      const chain: string[] = [];

      if (clip.assetType === 'video') {
        const mediaSeek = Math.max(0, (clip.sourceOffset ?? 0) + elapsedInClip * speed);
        if (mediaSeek > 0.02) {
          inputArgs.push('-ss', mediaSeek.toFixed(3));
        }
        inputArgs.push('-t', (relDur * speed + 0.5).toFixed(3), '-i', assetPath);
        if (Math.abs(speed - 1) > 0.01) {
          chain.push(`setpts=(PTS-STARTPTS)/${speed.toFixed(4)}`);
        } else {
          chain.push('setpts=PTS-STARTPTS');
        }
        chain.push(
          'tpad=stop_mode=clone:stop_duration=2',
          `trim=duration=${relDur.toFixed(4)}`,
          `fps=${fps}`
        );
      } else {
        inputArgs.push('-i', assetPath);
      }

      const rawTargetW = Math.max(2, Math.round((width * scalePct) / 2) * 2);
      const rawTargetH = Math.max(2, Math.round((height * scalePct) / 2) * 2);
      const maxDimCap = 3840;
      const downFactor =
        Math.max(rawTargetW, rawTargetH) > maxDimCap
          ? maxDimCap / Math.max(rawTargetW, rawTargetH)
          : 1;
      const targetW = Math.max(2, Math.round((rawTargetW * downFactor) / 2) * 2);
      const targetH = Math.max(2, Math.round((rawTargetH * downFactor) / 2) * 2);
      const frameCount = Math.max(1, Math.round(relDur * fps));

      if (clip.assetType === 'image') {
        const lowerAssetKey = clip.assetKey.toLowerCase();
        const isTransparentPrebaked =
          Boolean(clip.prebakedImage) &&
          (lowerAssetKey.endsWith('.png') || lowerAssetKey.endsWith('.webp'));
        if ((clip.prebakedImage && clip.kenBurns === 'none') || isTransparentPrebaked) {
          chain.push(
            `scale=${width}:${height}:flags=fast_bilinear`,
            'setsar=1',
            `loop=loop=${Math.max(0, frameCount - 1)}:size=1:start=0`,
            `setpts=N/(${fps}*TB)`
          );
        } else if (clip.kenBurns && clip.kenBurns !== 'none') {
          const kbScale = 1.15;
          const rawKbW = Math.max(2, Math.round((targetW * kbScale) / 2) * 2);
          const rawKbH = Math.max(2, Math.round((targetH * kbScale) / 2) * 2);
          const kbFactor =
            Math.max(rawKbW, rawKbH) > maxDimCap
              ? maxDimCap / Math.max(rawKbW, rawKbH)
              : 1;
          const kbW = Math.max(2, Math.round((rawKbW * kbFactor) / 2) * 2);
          const kbH = Math.max(2, Math.round((rawKbH * kbFactor) / 2) * 2);
          const fullFrames = Math.max(2, Math.round(clip.duration * fps));
          const startFrameOffset = Math.round(elapsedInClip * fps);
          const denom = Math.max(1, fullFrames - 1);
          const pExpr = `min(1,(on+${startFrameOffset})/${denom})`;
          let zExpr = '1';
          let xExpr = 'iw/2-(iw/zoom/2)';
          let yExpr = 'ih/2-(ih/zoom/2)';
          if (clip.kenBurns === 'zoom-in') {
            zExpr = `1+0.13*${pExpr}`;
          } else if (clip.kenBurns === 'zoom-out') {
            zExpr = `1.13-0.13*${pExpr}`;
          } else if (clip.kenBurns === 'pan-left') {
            zExpr = '1.12';
            xExpr = `(iw-iw/zoom)*(1-${pExpr})`;
          } else if (clip.kenBurns === 'pan-right') {
            zExpr = '1.12';
            xExpr = `(iw-iw/zoom)*${pExpr}`;
          } else if (clip.kenBurns === 'pan-zoom') {
            const easeExpr = `(${pExpr}*${pExpr}*(3-2*${pExpr}))`;
            const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
              const n = Number(v);
              return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
            };
            const hasCustomPanZoom =
              clip.panZoomStartScale !== undefined ||
              clip.panZoomEndScale !== undefined ||
              clip.panZoomStartX !== undefined ||
              clip.panZoomEndX !== undefined ||
              clip.panZoomStartY !== undefined ||
              clip.panZoomEndY !== undefined;
            if (hasCustomPanZoom) {
              const s0 = clampNum(clip.panZoomStartScale, 100, 180, 104) / 100;
              const s1 = clampNum(clip.panZoomEndScale, 100, 180, 116) / 100;
              const x0 = clampNum(clip.panZoomStartX, -8, 8, 0);
              const x1 = clampNum(clip.panZoomEndX, -8, 8, 0);
              const y0 = clampNum(clip.panZoomStartY, -8, 8, 0);
              const y1 = clampNum(clip.panZoomEndY, -8, 8, 0);
              const nx0 = (0.5 + x0 / 16).toFixed(4);
              const nx1 = (0.5 + x1 / 16).toFixed(4);
              const ny0 = (0.5 + y0 / 16).toFixed(4);
              const ny1 = (0.5 + y1 / 16).toFixed(4);
              zExpr = `${s0.toFixed(4)}+(${(s1 - s0).toFixed(4)})*${easeExpr}`;
              xExpr = `max(0,min(iw-iw/zoom,(iw-iw/zoom)*(${nx0}+(${(Number(nx1) - Number(nx0)).toFixed(4)})*${easeExpr})))`;
              yExpr = `max(0,min(ih-ih/zoom,(ih-ih/zoom)*(${ny0}+(${(Number(ny1) - Number(ny0)).toFixed(4)})*${easeExpr})))`;
            } else {
              zExpr = `1+0.11*${easeExpr}`;
              xExpr = `(iw-iw/zoom)*(0.25+0.5*${easeExpr})`;
            }
          }
          chain.push(
            `scale=w=${kbW}:h=${kbH}:flags=fast_bilinear:force_original_aspect_ratio=increase`,
            `crop=${kbW}:${kbH}:(iw-${kbW})/2:(ih-${kbH})/2`,
            `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=${frameCount}:s=${targetW}x${targetH}:fps=${fps}`,
            'setsar=1'
          );
        } else {
          chain.push(
            `scale=w=${targetW}:h=${targetH}:flags=fast_bilinear:force_original_aspect_ratio=increase`,
            `crop=${targetW}:${targetH}:(iw-${targetW})/2:(ih-${targetH})/2`,
            'setsar=1',
            `loop=loop=${Math.max(0, frameCount - 1)}:size=1:start=0`,
            `setpts=N/(${fps}*TB)`
          );
        }
      } else {
        const srcDims = videoDimensionsByKey?.get(clip.assetKey);
        if (!srcDims || srcDims.width !== targetW || srcDims.height !== targetH) {
          chain.push(
            `scale=w=${targetW}:h=${targetH}:flags=fast_bilinear:force_original_aspect_ratio=increase`,
            `crop=${targetW}:${targetH}:(iw-${targetW})/2:(ih-${targetH})/2`
          );
        }
        chain.push('setsar=1');
      }

      if (!clip.prebakedImage) {
        if (clip.flipH) chain.push('hflip');
        if (clip.flipV) chain.push('vflip');

        const br = clampNum(clip.brightness ?? 100, 10, 250);
        const ct = clampNum(clip.contrast ?? 100, 10, 250);
        const st = clampNum(clip.saturation ?? 100, 0, 300);
        if (Math.abs(br - 100) > 1 || Math.abs(ct - 100) > 1 || Math.abs(st - 100) > 1) {
          const bVal = clampNum((br - 100) / 200, -0.75, 0.75).toFixed(3);
          const cVal = clampNum(ct / 100, 0.2, 2.5).toFixed(3);
          const sVal = clampNum(st / 100, 0, 3).toFixed(3);
          chain.push(`eq=brightness=${bVal}:contrast=${cVal}:saturation=${sVal}`);
        }

        if ((clip.vignette ?? 0) > 6) {
          const angle = clampNum(((clip.vignette ?? 0) / 100) * (Math.PI / 3.2), 0.1, Math.PI / 2.2);
          chain.push(`vignette=${angle.toFixed(3)}`);
        }

        if (chromaEnabled) {
          const rawHex = (clip.chromaKeyColor ?? '#00b140').replace('#', '').replace(/[^a-f0-9]/gi, '');
          const safeHex = rawHex.length === 6 ? `0x${rawHex}` : '0x00b140';
          const sim = clampNum((clip.chromaKeyTolerance ?? 35) / 100, 0.04, 0.65).toFixed(3);
          chain.push(`chromakey=${safeHex}:${sim}:0.12`);
        }

        if (Math.abs(clip.rotation ?? 0) > 0.05) {
          const rad = (((clip.rotation ?? 0) * Math.PI) / 180).toFixed(5);
          chain.push(`rotate=${rad}:ow=rotw(${rad}):oh=roth(${rad}):c=none`);
        }
      }

      if (needsAlpha) {
        chain.push('format=yuva420p');
        if (opacity < 0.999) {
          chain.push(`colorchannelmixer=aa=${opacity.toFixed(3)}`);
        }
        if (fadeIn > 0.01 && elapsedInClip < fadeIn) {
          const remFadeIn = Math.max(0.04, fadeIn - elapsedInClip);
          chain.push(`fade=t=in:st=0:d=${remFadeIn.toFixed(4)}:alpha=1`);
        }
        const clipFadeOutStart = clip.duration - fadeOut;
        if (fadeOut > 0.01 && ovEnd > clip.startTime + clipFadeOutStart) {
          const foRelStart = Math.max(0, clipFadeOutStart - elapsedInClip);
          const foDur = Math.max(0.04, fadeOut - Math.max(0, elapsedInClip - clipFadeOutStart));
          chain.push(`fade=t=out:st=${foRelStart.toFixed(4)}:d=${foDur.toFixed(4)}:alpha=1`);
        }
      }

      if (relStart > 0.0005) {
        chain.push(`setpts=PTS-STARTPTS+${relStart.toFixed(4)}/TB`);
      } else {
        chain.push('setpts=PTS-STARTPTS');
      }

      const clipOutLabel = `vc_${idx}`;
      filterSteps.push(`[${inputIndex}:v]${chain.join(',')}[${clipOutLabel}]`);

      if (idx === 0 && firstClipCoversOpaqueBase) {
        currentLabel = clipOutLabel;
      } else {
        const offX = Math.round(((clip.x ?? 0) / 100) * width);
        const offY = Math.round(((clip.y ?? 0) / 100) * height);
        const overlayX = `(W-w)/2+(${offX})`;
        const overlayY = `(H-h)/2+(${offY})`;
        const nextBaseLabel = `b_${idx}`;
        const endCheck =
          ovEnd >= sliceEnd - 0.001 ? (relStart + relDur + 0.05).toFixed(4) : (relStart + relDur).toFixed(4);
        const enableClause = `gte(t,${relStart.toFixed(4)})*lt(t,${endCheck})`;
        filterSteps.push(
          `[${currentLabel}][${clipOutLabel}]overlay=x=${overlayX}:y=${overlayY}:eof_action=pass:enable='${enableClause}'[${nextBaseLabel}]`
        );
        currentLabel = nextBaseLabel;
      }
      inputIndex++;
    });

    if (overlays.length > 0) {
      const sortedOv = [...overlays].sort((a, b) => a.startTime - b.startTime);
      const usesWebpOverlay = sortedOv.some((ov) => ov.assetKey.toLowerCase().endsWith('.webp'));
      const sliceEmptyOverlayPath = usesWebpOverlay ? emptyOverlayWebpPath : emptyOverlayPngPath;
      const concatLines: string[] = ['ffconcat version 1.0'];
      const activeWindows: Array<{ start: number; end: number }> = [];
      let cursor = sliceStart;
      let lastPath = sliceEmptyOverlayPath;
      let segCount = 0;

      for (const ov of sortedOv) {
        const s = Math.max(cursor, sliceStart, ov.startTime);
        const e = Math.min(sliceEnd, ov.startTime + ov.duration);
        if (e <= s + 0.005) continue;
        if (s > cursor + 0.005) {
          concatLines.push(`file '${sliceEmptyOverlayPath.replace(/'/g, "'\\''")}'`);
          concatLines.push(`duration ${(s - cursor).toFixed(4)}`);
          lastPath = sliceEmptyOverlayPath;
          segCount++;
        }
        const assetPath = resolveSafeExportAssetPath(jobDir, ov.assetKey);
        concatLines.push(`file '${assetPath.replace(/'/g, "'\\''")}'`);
        concatLines.push(`duration ${(e - s).toFixed(4)}`);
        const relWinStart = Math.max(0, s - sliceStart);
        const relWinEnd = Math.min(sliceDur, e - sliceStart);
        const lastWin = activeWindows[activeWindows.length - 1];
        if (lastWin && relWinStart <= lastWin.end + 0.05) {
          lastWin.end = Math.max(lastWin.end, relWinEnd);
        } else {
          activeWindows.push({ start: relWinStart, end: relWinEnd });
        }
        lastPath = assetPath;
        cursor = e;
        segCount++;
      }

      if (segCount > 0) {
        if (sliceEnd > cursor + 0.005) {
          concatLines.push(`file '${sliceEmptyOverlayPath.replace(/'/g, "'\\''")}'`);
          concatLines.push(`duration ${(sliceEnd - cursor).toFixed(4)}`);
          lastPath = sliceEmptyOverlayPath;
        }
        concatLines.push(`file '${lastPath.replace(/'/g, "'\\''")}'`);

        const ovConcatPath = path.join(jobDir, `slice_ov_${sliceIndex}.ffconcat`);
        fs.writeFileSync(ovConcatPath, concatLines.join('\n'), 'utf8');

        inputArgs.push('-f', 'concat', '-safe', '0', '-i', ovConcatPath);
        const ovInputLabel = overlayScaleTarget ? `ovprep_${sliceIndex}` : `${inputIndex}:v`;
        if (overlayScaleTarget) {
          filterSteps.push(
            `[${inputIndex}:v]scale=${width}:${height}:flags=fast_bilinear[${ovInputLabel}]`
          );
        }
        const nextOvBase = `ovout_${sliceIndex}`;
        const enablePart =
          activeWindows.length > 0 && activeWindows.length <= 24
            ? `:enable='${activeWindows
                .map((w) => `between(t,${w.start.toFixed(3)},${(w.end + 0.02).toFixed(3)})`)
                .join('+')}'`
            : '';
        filterSteps.push(
          `[${currentLabel}][${ovInputLabel}]overlay=0:0:eof_action=pass${enablePart}[${nextOvBase}]`
        );
        currentLabel = nextOvBase;
        inputIndex++;
      }
    }

    loopingOverlays.forEach((lp, lIdx) => {
      const ovStart = Math.max(lp.startTime, sliceStart);
      const ovEnd = Math.min(lp.startTime + lp.duration, sliceEnd);
      const relStart = Math.max(0, ovStart - sliceStart);
      const relEnd = Math.min(sliceDur, ovEnd - sliceStart);
      if (relEnd <= relStart + 0.005 || lp.frameKeys.length === 0) return;

      const loopLines: string[] = ['ffconcat version 1.0'];
      let lastFramePath = '';
      for (const fk of lp.frameKeys) {
        const framePath = resolveSafeExportAssetPath(jobDir, fk);
        loopLines.push(`file '${framePath.replace(/'/g, "'\\''")}'`);
        loopLines.push(`duration ${clampNum(lp.frameDuration, 0.04, 2).toFixed(4)}`);
        lastFramePath = framePath;
      }
      if (lastFramePath) {
        loopLines.push(`file '${lastFramePath.replace(/'/g, "'\\''")}'`);
      }

      const lpConcatPath = path.join(jobDir, `loop_ov_${sliceIndex}_${lIdx}.ffconcat`);
      fs.writeFileSync(lpConcatPath, loopLines.join('\n'), 'utf8');

      inputArgs.push('-stream_loop', '-1', '-f', 'concat', '-safe', '0', '-i', lpConcatPath);
      const lpPrep = `lpprep_${sliceIndex}_${lIdx}`;
      const nextLpBase = `lpout_${sliceIndex}_${lIdx}`;
      const endCheck =
        ovEnd >= sliceEnd - 0.001 ? (relEnd + 0.05).toFixed(4) : relEnd.toFixed(4);
      const enableClause = `gte(t,${relStart.toFixed(4)})*lt(t,${endCheck})`;
      const loopRenderFps = Math.min(
        fps,
        Math.max(6, Math.round(1 / clampNum(lp.frameDuration, 0.04, 2)))
      );
      filterSteps.push(`[${inputIndex}:v]fps=${loopRenderFps}[${lpPrep}]`);
      filterSteps.push(
        `[${currentLabel}][${lpPrep}]overlay=x=${Math.round(lp.x)}:y=${Math.round(lp.y)}:shortest=1:enable='${enableClause}'[${nextLpBase}]`
      );
      currentLabel = nextLpBase;
      inputIndex++;
    });

    let audioMapSpec: string | null = null;
    let audioEncodeArgs: string[] = [];

    if (audioPath) {
      const audioInputIdx = inputIndex;
      inputArgs.push('-i', audioPath);
      inputIndex++;
      const isM4a = audioPath.toLowerCase().endsWith('.m4a');
      audioMapSpec = `${audioInputIdx}:a`;
      audioEncodeArgs = isM4a ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k'];
    } else if (inlineAudioClip) {
      if (inlineAudioClip.reuseFirstVideoInput && visualClips.length > 0) {
        audioMapSpec = '0:a?';
        audioEncodeArgs = ['-c:a', 'aac', '-b:a', '192k'];
      } else {
        const audioInputIdx = inputIndex;
        if (inlineAudioClip.sourceOffset > 0.02) {
          inputArgs.push('-ss', inlineAudioClip.sourceOffset.toFixed(3));
        }
        inputArgs.push('-t', (sliceDur + 0.5).toFixed(3), '-vn', '-sn', '-dn', '-i', inlineAudioClip.assetPath);
        inputIndex++;
        audioMapSpec = `${audioInputIdx}:a?`;
        audioEncodeArgs = ['-c:a', 'aac', '-b:a', '192k'];
      }
    }

    const args: string[] = [
      '-hide_banner',
      '-y',
      ...inputArgs,
      '-filter_complex',
      filterSteps.join(';'),
      '-map',
      `[${currentLabel}]`,
    ];

    if (audioMapSpec) {
      args.push('-map', audioMapSpec, ...audioEncodeArgs, '-t', sliceDur.toFixed(4));
    } else {
      args.push('-an', '-t', sliceDur.toFixed(4));
    }

    const maxrateK = Math.round(bitrateK * 1.35);
    const bufsizeK = Math.round(bitrateK * 2);
    const gopSize = Math.max(24, Math.round(fps * 2));
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-tune',
      'fastdecode',
      '-bf',
      '0',
      '-sc_threshold',
      '0',
      '-g',
      String(gopSize),
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(fps),
      '-b:v',
      `${bitrateK}k`,
      '-maxrate',
      `${maxrateK}k`,
      '-bufsize',
      `${bufsizeK}k`,
      '-threads',
      '0',
      '-movflags',
      '+faststart',
      '-stats_period',
      '0.15',
      '-progress',
      'pipe:1',
      '-nostats',
      outPath
    );

    return args;
  }

  function buildTimeSlicesForExport(
    totalDuration: number,
    visualClips: DirectExportVisualClipPayload[],
    overlays: DirectExportOverlayPayload[],
    fps = 30
  ): Array<{ start: number; end: number; visuals: DirectExportVisualClipPayload[]; overlays: DirectExportOverlayPayload[] }> {
    const MAX_SLICE_VISUALS = 16;
    const safeFps = Math.max(1, Number.isFinite(fps) && fps > 0 ? fps : 30);
    // Keep checkpoints fine-grained so cancelling/resuming never loses minutes of work
    // or restarts a single-clip video from 0%.
    const MAX_SLICE_SEC =
      totalDuration <= 12 ? 12 : totalDuration <= 120 ? 8 : totalDuration <= 600 ? 12 : 18;

    if (visualClips.length <= MAX_SLICE_VISUALS && totalDuration <= MAX_SLICE_SEC) {
      return [{ start: 0, end: totalDuration, visuals: visualClips, overlays }];
    }

    const snapToFrame = (t: number): number => {
      if (t <= 0) return 0;
      if (t >= totalDuration) return totalDuration;
      return clampNum(Math.round(t * safeFps) / safeFps, 0, totalDuration);
    };

    const points = new Set<number>([0, totalDuration]);
    for (const c of visualClips) {
      points.add(clampNum(c.startTime, 0, totalDuration));
      points.add(clampNum(c.startTime + c.duration, 0, totalDuration));
    }
    const sortedPoints = Array.from(points).sort((a, b) => a - b);

    const slices: Array<{ start: number; end: number; visuals: DirectExportVisualClipPayload[]; overlays: DirectExportOverlayPayload[] }> = [];
    let cursor = 0;

    while (cursor < totalDuration - 0.005) {
      let bestEnd = snapToFrame(Math.min(totalDuration, cursor + MAX_SLICE_SEC));
      if (bestEnd <= cursor + 0.5) {
        bestEnd = Math.min(totalDuration, cursor + MAX_SLICE_SEC);
      }
      for (let i = sortedPoints.length - 1; i >= 0; i--) {
        const pt = sortedPoints[i];
        if (pt > cursor + 2 && pt <= cursor + MAX_SLICE_SEC) {
          bestEnd = pt;
          break;
        }
      }
      if (totalDuration - bestEnd < 2) {
        bestEnd = totalDuration;
      }

      let sliceVisuals = visualClips.filter(
        (c) => c.startTime < bestEnd - 0.002 && c.startTime + c.duration > cursor + 0.002
      );

      while (sliceVisuals.length > MAX_SLICE_VISUALS && bestEnd - cursor > 1.0) {
        const mid = snapToFrame(cursor + (bestEnd - cursor) * 0.55);
        let snapped = mid;
        for (const pt of sortedPoints) {
          if (pt > cursor + 0.5 && pt <= mid) {
            snapped = pt;
          }
        }
        bestEnd = Math.max(cursor + 0.5, snapped);
        sliceVisuals = visualClips.filter(
          (c) => c.startTime < bestEnd - 0.002 && c.startTime + c.duration > cursor + 0.002
        );
      }

      const sliceOverlays = overlays.filter(
        (o) => o.startTime < bestEnd - 0.002 && o.startTime + o.duration > cursor + 0.002
      );

      slices.push({
        start: cursor,
        end: bestEnd,
        visuals: sliceVisuals,
        overlays: sliceOverlays,
      });
      cursor = bestEnd;
    }

    return slices;
  }

  app.post(
    '/api/export/asset',
    express.raw({ type: '*/*', limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const jobDir = resolveSafeExportJobDir(req.header('x-export-job-id'));
        const assetPath = resolveSafeExportAssetPath(jobDir, req.header('x-export-asset-key'));
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Empty export asset payload.' });
          return;
        }
        await fs.promises.mkdir(path.dirname(assetPath), { recursive: true });
        await writeFileAtomic(assetPath, req.body);
        const rawCacheKey = req.header('x-prerender-key');
        if (rawCacheKey) {
          const kind = req.header('x-prerender-kind') === 'overlay' ? 'overlay' : 'media';
          try {
            const cachePath = resolveSafePrerenderPath(kind, rawCacheKey);
            await linkOrCopyFile(assetPath, cachePath);
          } catch {
            // ignore invalid optional cache key
          }
        }
        touchJobDirAsync(jobDir);
        res.json({ ok: true, size: req.body.length });
      } catch (err) {
        res.status(400).json({ error: sanitizeServerErrorText(err instanceof Error ? err.message : 'Asset upload failed.') });
      }
    }
  );

  app.post(
    '/api/export/asset/chunk',
    express.raw({ type: '*/*', limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const jobDir = resolveSafeExportJobDir(req.header('x-export-job-id'));
        const assetPath = resolveSafeExportAssetPath(jobDir, req.header('x-export-asset-key'));
        const chunkIndex = Number(req.header('x-chunk-index'));
        const rawOffset = req.header('x-chunk-offset');
        const chunkOffset = rawOffset !== undefined ? Number(rawOffset) : NaN;
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
          res.status(400).json({ error: 'Invalid chunk index.' });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Empty chunk payload.' });
          return;
        }
        await fs.promises.mkdir(path.dirname(assetPath), { recursive: true });
        if (Number.isInteger(chunkOffset) && chunkOffset >= 0) {
          const flags = chunkIndex === 0 ? 'w' : fs.existsSync(assetPath) ? 'r+' : 'w';
          const fh = await fs.promises.open(assetPath, flags);
          try {
            await fh.write(req.body, 0, req.body.length, chunkOffset);
          } finally {
            await fh.close();
          }
        } else if (chunkIndex === 0) {
          await fs.promises.writeFile(assetPath, req.body);
        } else {
          await fs.promises.appendFile(assetPath, req.body);
        }
        touchJobDirAsync(jobDir);
        res.json({ ok: true, chunkIndex, bytes: req.body.length });
      } catch (err) {
        res.status(400).json({ error: sanitizeServerErrorText(err instanceof Error ? err.message : 'Chunk upload failed.') });
      }
    }
  );

  app.post('/api/export/asset/finalize', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        jobId?: string;
        assetKey?: string;
        expectedSize?: number;
        cacheKey?: string;
        cacheKind?: string;
      };
      const jobDir = resolveSafeExportJobDir(body.jobId);
      const assetPath = resolveSafeExportAssetPath(jobDir, body.assetKey);
      if (!fs.existsSync(assetPath)) {
        res.status(404).json({ error: 'Uploaded export asset not found.' });
        return;
      }
      const stat = await fs.promises.stat(assetPath);
      const expectedSize = Number(body.expectedSize);
      if (Number.isFinite(expectedSize) && expectedSize > 0 && stat.size < expectedSize) {
        res.status(409).json({
          error: `Uploaded asset incomplete (${stat.size}/${expectedSize} bytes).`,
        });
        return;
      }
      if (typeof body.cacheKey === 'string' && body.cacheKey.trim()) {
        const kind = body.cacheKind === 'overlay' ? 'overlay' : 'media';
        try {
          const cachePath = resolveSafePrerenderPath(kind, body.cacheKey);
          await linkOrCopyFile(assetPath, cachePath);
        } catch {
          // ignore invalid optional cache key
        }
      }
      touchJobDirAsync(jobDir);
      res.json({ ok: true, size: stat.size });
    } catch (err) {
      res.status(400).json({
        error: sanitizeServerErrorText(err instanceof Error ? err.message : 'Asset finalize failed.'),
      });
    }
  });

  app.post(
    '/api/export/overlay-pack',
    express.raw({ type: 'application/octet-stream', limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const jobDir = resolveSafeExportJobDir(req.header('x-export-job-id'));
        if (!Buffer.isBuffer(req.body) || req.body.length < 4) {
          res.status(400).json({ error: 'Invalid overlay pack payload.' });
          return;
        }
        let cacheMap: Record<string, string> | null = null;
        const rawCacheHeader = req.header('x-prerender-cache-keys');
        if (rawCacheHeader && rawCacheHeader.length <= 16384) {
          try {
            const parsed = JSON.parse(rawCacheHeader);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              cacheMap = parsed as Record<string, string>;
            }
          } catch {
            cacheMap = null;
          }
        }

        const buf = req.body;
        const count = buf.readUInt32LE(0);
        if (count > 300) {
          res.status(400).json({ error: 'Overlay pack entry count exceeds limit.' });
          return;
        }
        let offset = 4;
        const writes: Array<Promise<void>> = [];
        for (let i = 0; i < count; i++) {
          if (offset + 6 > buf.length) {
            res.status(400).json({ error: 'Corrupt overlay pack header.' });
            return;
          }
          const keyLen = buf.readUInt16LE(offset);
          offset += 2;
          if (keyLen === 0 || keyLen > 64 || offset + keyLen + 4 > buf.length) {
            res.status(400).json({ error: 'Corrupt overlay pack key.' });
            return;
          }
          const key = buf.subarray(offset, offset + keyLen).toString('utf8');
          offset += keyLen;
          const dataLen = buf.readUInt32LE(offset);
          offset += 4;
          if (dataLen === 0 || offset + dataLen > buf.length) {
            res.status(400).json({ error: 'Corrupt overlay pack data.' });
            return;
          }
          const assetPath = resolveSafeExportAssetPath(jobDir, key);
          const mappedCacheKey = cacheMap && typeof cacheMap[key] === 'string' ? cacheMap[key] : '';
          const slice = buf.subarray(offset, offset + dataLen);
          offset += dataLen;
          writes.push(
            fs.promises
              .mkdir(path.dirname(assetPath), { recursive: true })
              .then(() => fs.promises.writeFile(assetPath, slice))
              .then(async () => {
                if (!mappedCacheKey) return;
                try {
                  const cachePath = resolveSafePrerenderPath('overlay', mappedCacheKey);
                  await linkOrCopyFile(assetPath, cachePath);
                } catch {
                  // ignore invalid cache key
                }
              })
          );
        }
        await Promise.all(writes);
        touchJobDirAsync(jobDir);
        res.json({ ok: true, count });
      } catch (err) {
        res.status(400).json({
          error: sanitizeServerErrorText(
            err instanceof Error ? err.message : 'Overlay pack upload failed.'
          ),
        });
      }
    }
  );

  app.post('/api/prerender/media-check', async (req: Request, res: Response) => {
    try {
      const keys = Array.isArray((req.body as { keys?: unknown })?.keys)
        ? ((req.body as { keys: unknown[] }).keys)
        : [];
      const cachedKeys: string[] = [];
      const now = new Date();
      for (const rawKey of keys.slice(0, 500)) {
        if (typeof rawKey !== 'string') continue;
        try {
          const fp = resolveSafePrerenderPath('media', rawKey);
          const st = await fs.promises.stat(fp).catch(() => null);
          if (st && st.isFile() && st.size > 0) {
            cachedKeys.push(path.basename(fp));
            void fs.promises.utimes(fp, now, now).catch(() => {});
          }
        } catch {
          // ignore invalid key
        }
      }
      res.json({ ok: true, cachedKeys });
    } catch (err) {
      res.status(400).json({
        error: sanitizeServerErrorText(err instanceof Error ? err.message : 'Media check failed.'),
      });
    }
  });

  app.post(
    '/api/prerender/media',
    express.raw({ type: '*/*', limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const destPath = resolveSafePrerenderPath('media', req.header('x-prerender-key'));
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Empty prerender media payload.' });
          return;
        }
        await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
        await writeFileAtomic(destPath, req.body);
        res.json({ ok: true, size: req.body.length });
      } catch (err) {
        res.status(400).json({
          error: sanitizeServerErrorText(
            err instanceof Error ? err.message : 'Prerender media upload failed.'
          ),
        });
      }
    }
  );

  app.post(
    '/api/prerender/media/chunk',
    express.raw({ type: '*/*', limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const destPath = resolveSafePrerenderPath('media', req.header('x-prerender-key'));
        const tmpPartPath = `${destPath}.part`;
        const chunkIndex = Number(req.header('x-chunk-index'));
        const totalChunks = Number(req.header('x-chunk-total'));
        const chunkOffset = Number(req.header('x-chunk-offset'));
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
          res.status(400).json({ error: 'Invalid chunk index.' });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Empty chunk payload.' });
          return;
        }
        await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
        if (Number.isInteger(chunkOffset) && chunkOffset >= 0) {
          const flags = chunkIndex === 0 ? 'w' : fs.existsSync(tmpPartPath) ? 'r+' : 'w';
          const fh = await fs.promises.open(tmpPartPath, flags);
          try {
            await fh.write(req.body, 0, req.body.length, chunkOffset);
          } finally {
            await fh.close();
          }
        } else if (chunkIndex === 0) {
          await fs.promises.writeFile(tmpPartPath, req.body);
        } else {
          await fs.promises.appendFile(tmpPartPath, req.body);
        }
        if (Number.isInteger(totalChunks) && chunkIndex === totalChunks - 1) {
          await fs.promises.rename(tmpPartPath, destPath);
        }
        res.json({ ok: true, chunkIndex, bytes: req.body.length });
      } catch (err) {
        res.status(400).json({
          error: sanitizeServerErrorText(
            err instanceof Error ? err.message : 'Prerender chunk upload failed.'
          ),
        });
      }
    }
  );

  app.post('/api/prerender/media/finalize', async (req: Request, res: Response) => {
    try {
      const destPath = resolveSafePrerenderPath('media', (req.body as { key?: unknown })?.key);
      const tmpPartPath = `${destPath}.part`;
      if (fs.existsSync(tmpPartPath)) {
        await fs.promises.rename(tmpPartPath, destPath);
      }
      const st = await fs.promises.stat(destPath).catch(() => null);
      if (!st || st.size === 0) {
        res.status(400).json({ error: 'Incomplete prerender media file.' });
        return;
      }
      res.json({ ok: true, size: st.size });
    } catch (err) {
      res.status(400).json({
        error: sanitizeServerErrorText(err instanceof Error ? err.message : 'Finalize failed.'),
      });
    }
  });

  app.post('/api/prerender/overlay-check', async (req: Request, res: Response) => {
    try {
      const keys = Array.isArray((req.body as { keys?: unknown })?.keys)
        ? ((req.body as { keys: unknown[] }).keys)
        : [];
      const cachedKeys: string[] = [];
      const now = new Date();
      for (const rawKey of keys.slice(0, 6000)) {
        if (typeof rawKey !== 'string') continue;
        try {
          const fp = resolveSafePrerenderPath('overlay', rawKey);
          const st = await fs.promises.stat(fp).catch(() => null);
          if (st && st.isFile() && st.size > 0) {
            cachedKeys.push(path.basename(fp));
            void fs.promises.utimes(fp, now, now).catch(() => {});
          }
        } catch {
          // ignore invalid key
        }
      }
      res.json({ ok: true, cachedKeys });
    } catch (err) {
      res.status(400).json({
        error: sanitizeServerErrorText(
          err instanceof Error ? err.message : 'Overlay check failed.'
        ),
      });
    }
  });

  app.post(
    '/api/prerender/overlay-pack',
    express.raw({ type: 'application/octet-stream', limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length < 4) {
          res.status(400).json({ error: 'Invalid overlay pack payload.' });
          return;
        }
        const buf = req.body;
        const count = buf.readUInt32LE(0);
        if (count > 300) {
          res.status(400).json({ error: 'Overlay pack entry count exceeds limit.' });
          return;
        }
        let offset = 4;
        const writes: Array<Promise<void>> = [];
        for (let i = 0; i < count; i++) {
          if (offset + 6 > buf.length) {
            res.status(400).json({ error: 'Corrupt overlay pack header.' });
            return;
          }
          const keyLen = buf.readUInt16LE(offset);
          offset += 2;
          if (keyLen === 0 || keyLen > 120 || offset + keyLen + 4 > buf.length) {
            res.status(400).json({ error: 'Corrupt overlay pack key.' });
            return;
          }
          const key = buf.subarray(offset, offset + keyLen).toString('utf8');
          offset += keyLen;
          const dataLen = buf.readUInt32LE(offset);
          offset += 4;
          if (dataLen === 0 || offset + dataLen > buf.length) {
            res.status(400).json({ error: 'Corrupt overlay pack data.' });
            return;
          }
          const destPath = resolveSafePrerenderPath('overlay', key);
          const slice = buf.subarray(offset, offset + dataLen);
          offset += dataLen;
          writes.push(
            fs.promises
              .mkdir(path.dirname(destPath), { recursive: true })
              .then(() => fs.promises.writeFile(destPath, slice))
          );
        }
        await Promise.all(writes);
        res.json({ ok: true, count });
      } catch (err) {
        res.status(400).json({
          error: sanitizeServerErrorText(
            err instanceof Error ? err.message : 'Prerender overlay upload failed.'
          ),
        });
      }
    }
  );

  app.post('/api/prerender/attach-to-job', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        jobId?: unknown;
        mappings?: Array<{ cacheKind?: unknown; cacheKey?: unknown; assetKey?: unknown }>;
      };
      const jobDir = resolveSafeExportJobDir(body.jobId);
      const mappings = Array.isArray(body.mappings) ? body.mappings.slice(0, 6000) : [];
      const attachedAssetKeys: string[] = [];

      const BATCH = 48;
      for (let i = 0; i < mappings.length; i += BATCH) {
        const chunk = mappings.slice(i, i + BATCH);
        await Promise.all(
          chunk.map(async (item) => {
            if (!item) return;
            const kind = item.cacheKind === 'overlay' ? 'overlay' : 'media';
            try {
              const srcPath = resolveSafePrerenderPath(kind, item.cacheKey);
              const destPath = resolveSafeExportAssetPath(jobDir, item.assetKey);
              const st = await fs.promises.stat(srcPath).catch(() => null);
              if (st && st.isFile() && st.size > 0) {
                await linkOrCopyFile(srcPath, destPath);
                attachedAssetKeys.push(path.basename(destPath));
              }
            } catch {
              // skip missing/invalid cache entries
            }
          })
        );
      }

      if (attachedAssetKeys.length > 0) {
        touchJobDirAsync(jobDir);
      }
      res.json({ ok: true, attachedAssetKeys });
    } catch (err) {
      res.status(400).json({
        error: sanitizeServerErrorText(
          err instanceof Error ? err.message : 'Failed to attach cached assets.'
        ),
      });
    }
  });

  app.post('/api/export/attach-server-asset', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        jobId?: unknown;
        assetKey?: unknown;
        assetId?: unknown;
        sourceUrl?: unknown;
        kind?: unknown;
      };
      const jobDir = resolveSafeExportJobDir(body.jobId);
      const assetPath = resolveSafeExportAssetPath(jobDir, body.assetKey);
      const kind = body.kind === 'video' || body.kind === 'audio' ? body.kind : 'image';
      const sourceUrl = typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : '';

      let candidateMediaId = '';
      if (sourceUrl) {
        try {
          const parsedSource = new URL(sourceUrl, 'http://localhost');
          const m = /^\/api\/projects\/media\/([a-zA-Z0-9._-]{1,96})$/.exec(parsedSource.pathname);
          if (m) {
            candidateMediaId = sanitizeBackupSegment(m[1], '');
          }
        } catch {
          // ignore unparseable sourceUrl
        }
      }
      if (!candidateMediaId && typeof body.assetId === 'string' && body.assetId.trim()) {
        candidateMediaId = sanitizeBackupSegment(body.assetId, '');
      }

      if (candidateMediaId) {
        const mediaBlobPath = path.resolve(PROJECT_BACKUP_MEDIA_ROOT, `${candidateMediaId}.bin`);
        const mediaMetaPath = path.resolve(PROJECT_BACKUP_MEDIA_ROOT, `${candidateMediaId}.meta.json`);
        if (
          mediaBlobPath.startsWith(PROJECT_BACKUP_MEDIA_ROOT + path.sep) &&
          fs.existsSync(mediaBlobPath)
        ) {
          const stat = await fs.promises.stat(mediaBlobPath);
          if (stat.isFile() && stat.size > 0) {
            let canAttachDirectly = kind !== 'image';
            if (kind === 'image' && fs.existsSync(mediaMetaPath)) {
              try {
                const meta = JSON.parse(await fs.promises.readFile(mediaMetaPath, 'utf8')) as {
                  type?: string;
                };
                const mime = (meta.type || '').toLowerCase();
                if (mime === 'image/jpeg' || mime === 'image/jpg' || mime === 'image/png') {
                  canAttachDirectly = true;
                }
              } catch {
                canAttachDirectly = false;
              }
            }
            if (canAttachDirectly) {
              await fs.promises.mkdir(path.dirname(assetPath), { recursive: true });
              await fs.promises.copyFile(mediaBlobPath, assetPath);
              res.json({ ok: true, attached: true, source: 'server-media', size: stat.size });
              return;
            }
          }
        }
      }

      if (sourceUrl) {
        let parsedStockUrl: URL | null = null;
        try {
          parsedStockUrl = new URL(sourceUrl, 'http://localhost');
        } catch {
          parsedStockUrl = null;
        }
        if (parsedStockUrl && parsedStockUrl.pathname === '/api/stock/proxy') {
          const token = parsedStockUrl.searchParams.get('token') ?? '';
          const verified = verifyStockToken(token);
          if (verified) {
            const upstream = await safeFetchExternalMedia(verified.url, {}, 45000);
            if (upstream.ok) {
              const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
              const isSafeImage =
                contentType === 'image/jpeg' ||
                contentType === 'image/jpg' ||
                contentType === 'image/png';
              const isSafeStream =
                !contentType.includes('svg') &&
                !contentType.includes('html') &&
                (kind !== 'image'
                  ? contentType.startsWith('video/') ||
                    contentType.startsWith('audio/') ||
                    contentType === 'application/octet-stream' ||
                    contentType === ''
                  : isSafeImage);

              if (isSafeStream) {
                const contentLen = Number(upstream.headers.get('content-length') || 0);
                if (contentLen <= STOCK_MAX_MEDIA_BYTES) {
                  await fs.promises.mkdir(path.dirname(assetPath), { recursive: true });
                  const tmpPath = `${assetPath}.${process.pid}.${Date.now()}.tmp`;
                  let transferred = 0;
                  try {
                    if (!upstream.body) {
                      const buf = Buffer.from(await upstream.arrayBuffer());
                      if (buf.length > 0 && buf.length <= STOCK_MAX_MEDIA_BYTES) {
                        transferred = buf.length;
                        await fs.promises.writeFile(tmpPath, buf);
                      }
                    } else {
                      const handle = await fs.promises.open(tmpPath, 'w');
                      try {
                        const reader = upstream.body.getReader();
                        while (true) {
                          const { done, value } = await reader.read();
                          if (done) break;
                          if (!value || value.byteLength === 0) continue;
                          transferred += value.byteLength;
                          if (transferred > STOCK_MAX_MEDIA_BYTES) {
                            await reader.cancel();
                            throw new Error('Stock media exceeds safety limit.');
                          }
                          await handle.write(value);
                        }
                      } finally {
                        await handle.close();
                      }
                    }
                    if (transferred > 128) {
                      await fs.promises.rename(tmpPath, assetPath);
                      res.json({
                        ok: true,
                        attached: true,
                        source: 'stock-direct',
                        size: transferred,
                      });
                      return;
                    }
                    await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
                  } catch {
                    await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
                  }
                }
              } else {
                await upstream.body?.cancel().catch(() => {});
              }
            }
          }
        }
      }

      res.json({ ok: true, attached: false });
    } catch (err) {
      res.status(400).json({
        error: sanitizeServerErrorText(
          err instanceof Error ? err.message : 'Failed to attach server media asset.'
        ),
      });
    }
  });

  async function hasAudioStreamInFile(filePath: string): Promise<boolean> {
    if (!resolvedFfprobePath) return true;
    try {
      const { stdout } = await execFileAsync(
        resolvedFfprobePath,
        [
          '-v',
          'error',
          '-select_streams',
          'a:0',
          '-show_entries',
          'stream=codec_type',
          '-of',
          'csv=p=0',
          filePath,
        ],
        { timeout: 30000 }
      );
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  }

  function buildAtempoFilters(speed: number): string[] {
    const out: string[] = [];
    let rem = clampNum(speed, 0.25, 4);
    while (rem > 2.0 + 1e-4) {
      out.push('atempo=2.0');
      rem /= 2.0;
    }
    while (rem < 0.5 - 1e-4) {
      out.push('atempo=0.5');
      rem /= 0.5;
    }
    if (Math.abs(rem - 1.0) > 0.005) {
      out.push(`atempo=${rem.toFixed(4)}`);
    }
    return out;
  }

  async function mixTimelineAudioViaFfmpeg(params: {
    jobDir: string;
    totalDuration: number;
    audioClips: DirectExportAudioClipPayload[];
    duckIntervals: DirectExportDuckInterval[];
    outPath: string;
    job: DirectExportJobState;
  }): Promise<string | null> {
    const { jobDir, totalDuration, audioClips, duckIntervals, outPath, job } = params;
    if (audioClips.length === 0) return null;

    const checkedCache = new Map<string, boolean>();
    const validClips: Array<DirectExportAudioClipPayload & { assetPath: string }> = [];
    for (const ac of audioClips) {
      const assetPath = resolveSafeExportAssetPath(jobDir, ac.assetKey);
      if (!fs.existsSync(assetPath)) continue;
      let hasAudio = checkedCache.get(assetPath);
      if (hasAudio === undefined) {
        hasAudio = await hasAudioStreamInFile(assetPath);
        checkedCache.set(assetPath, hasAudio);
      }
      if (hasAudio) {
        validClips.push({ ...ac, assetPath });
      }
    }

    if (validClips.length === 0) return null;

    const inputArgs: string[] = [];
    const filterSteps: string[] = [];
    const outLabels: string[] = [];

    validClips.forEach((ac, idx) => {
      const srcOff = Math.max(0, ac.sourceOffset ?? 0);
      const speed = clampNum(ac.speed ?? 1, 0.25, 4);
      const dur = clampNum(ac.duration, 0.04, totalDuration);
      const srcDur = dur * speed;

      if (srcOff > 0.02) {
        inputArgs.push('-ss', srcOff.toFixed(3));
      }
      inputArgs.push('-t', (srcDur + 0.5).toFixed(3), '-vn', '-sn', '-dn', '-i', ac.assetPath);

      const chain: string[] = [
        `atrim=duration=${srcDur.toFixed(4)}`,
        'asetpts=PTS-STARTPTS',
        ...buildAtempoFilters(speed),
        `atrim=duration=${dur.toFixed(4)}`,
        'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo',
      ];

      const fadeIn = Math.min(Math.max(0, ac.fadeIn ?? 0), dur * 0.45);
      const fadeOut = Math.min(Math.max(0, ac.fadeOut ?? 0), dur * 0.45);
      if (fadeIn > 0.01) {
        chain.push(`afade=t=in:st=0:d=${fadeIn.toFixed(4)}`);
      }
      if (fadeOut > 0.01) {
        chain.push(`afade=t=out:st=${Math.max(0, dur - fadeOut).toFixed(4)}:d=${fadeOut.toFixed(4)}`);
      }

      const baseVol = clampNum((ac.volume ?? 100) / 100, 0, 2);
      const startMs = Math.max(0, Math.round(ac.startTime * 1000));
      if (startMs > 0) {
        chain.push(`adelay=${startMs}|${startMs}`);
      }

      const overlappingDucks =
        ac.isBgm && duckIntervals.length > 0
          ? duckIntervals.filter(
              (d) => d.end > ac.startTime && d.start < ac.startTime + dur
            )
          : [];

      if (overlappingDucks.length > 0) {
        const duckRatio = clampNum((100 - (ac.duckingAmount ?? 75)) / 100, 0.05, 1);
        const duckVol = (baseVol * duckRatio).toFixed(4);
        const terms = overlappingDucks
          .slice(0, 32)
          .map((d) => `between(t,${Math.max(0, d.start).toFixed(3)},${Math.max(0, d.end).toFixed(3)})`)
          .join('+');
        chain.push(`volume='if(${terms},${duckVol},${baseVol.toFixed(4)})':eval=frame`);
      } else if (Math.abs(baseVol - 1) > 0.01) {
        chain.push(`volume=${baseVol.toFixed(4)}`);
      }

      const lbl = `aud_${idx}`;
      filterSteps.push(`[${idx}:a]${chain.join(',')}[${lbl}]`);
      outLabels.push(`[${lbl}]`);
    });

    if (validClips.length === 1) {
      filterSteps.push(`${outLabels[0]}apad[aout]`);
    } else {
      filterSteps.push(
        `${outLabels.join('')}amix=inputs=${validClips.length}:duration=longest:dropout_transition=0:normalize=0,apad[aout]`
      );
    }

    const args = [
      '-hide_banner',
      '-y',
      ...inputArgs,
      '-filter_complex',
      filterSteps.join(';'),
      '-map',
      '[aout]',
      '-t',
      totalDuration.toFixed(4),
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-stats_period',
      '0.15',
      '-progress',
      'pipe:1',
      '-nostats',
      outPath,
    ];

    await runFfmpegSpawnWithProgress(args, totalDuration, 30, job, (frac, _fpsVal, stats) => {
      job.elapsedMs = Date.now() - job.startedAt;
      job.stage = 'audio';
      job.stageLabel = 'Mixing audio tracks...';
      job.percent = Math.max(job.percent, Math.min(10, 5 + Math.round(frac * 5)));
      if (stats.totalSizeBytes > 0) job.outputBytes = Math.max(job.outputBytes, stats.totalSizeBytes);
      if (stats.bitrateKbps > 0) job.bitrateKbps = stats.bitrateKbps;
    });
    return fs.existsSync(outPath) ? outPath : null;
  }

  async function executeDirectExportPipeline(
    job: DirectExportJobState,
    manifest: DirectExportStartManifest,
    isResume: boolean
  ): Promise<void> {
    const {
      width,
      height,
      fps,
      bitrateK,
      totalDuration,
      overlayScaleTarget,
      totalFrames,
      explicitAudioKey,
      visualClips,
      overlays,
      loopingOverlays,
      audioClips,
      duckIntervals,
    } = manifest;
    const { jobDir, outputPath } = job;
    const outputTmpPath = path.join(jobDir, 'output.tmp.mp4');

    try {
      const needsWebpEmpty = overlays.some((ov) => ov.assetKey.toLowerCase().endsWith('.webp'));
      const emptyOverlayPngPath = await ensureEmptyOverlayPng(jobDir, manifest.ovWidth, manifest.ovHeight);
      const emptyOverlayWebpPath = needsWebpEmpty
        ? await ensureEmptyOverlayWebp(jobDir, manifest.ovWidth, manifest.ovHeight)
        : emptyOverlayPngPath;

      let explicitAudioPath: string | null = null;
      if (explicitAudioKey) {
        const candidateAudio = resolveSafeExportAssetPath(jobDir, explicitAudioKey);
        if (fs.existsSync(candidateAudio)) {
          explicitAudioPath = candidateAudio;
        }
      }

      const videoDimensionsByKey = new Map<string, { width: number; height: number }>();
      if (resolvedFfprobePath) {
        const uniqueVideoKeys = new Set(
          visualClips.filter((v) => v.assetType === 'video').map((v) => v.assetKey)
        );
        for (const vk of uniqueVideoKeys) {
          if (job.cancelled) throw new Error('Export cancelled.');
          try {
            const vPath = resolveSafeExportAssetPath(jobDir, vk);
            const { stdout } = await execFileAsync(
              resolvedFfprobePath,
              [
                '-v',
                'error',
                '-select_streams',
                'v:0',
                '-show_entries',
                'stream=width,height:stream_tags=rotate:stream_side_data=rotation',
                '-of',
                'json',
                vPath,
              ],
              { timeout: 30000 }
            );
            const parsed = JSON.parse(stdout) as {
              streams?: Array<{
                width?: number;
                height?: number;
                tags?: { rotate?: string | number };
                side_data_list?: Array<{ rotation?: number | string }>;
              }>;
            };
            const st0 = parsed.streams?.[0];
            const pw = Number(st0?.width);
            const ph = Number(st0?.height);
            const tagRot = Math.abs(Number(st0?.tags?.rotate || 0)) % 360;
            const sideRot = st0?.side_data_list?.some(
              (sd) => Math.abs(Number(sd.rotation || 0)) % 360 > 0.5
            );
            if (
              Number.isFinite(pw) &&
              Number.isFinite(ph) &&
              pw > 0 &&
              ph > 0 &&
              tagRot < 0.5 &&
              !sideRot
            ) {
              videoDimensionsByKey.set(vk, { width: pw, height: ph });
            }
          } catch {
            // fallback to safe scale/crop
          }
        }
      }

      const slices = buildTimeSlicesForExport(totalDuration, visualClips, overlays, fps);
      const singleAc = audioClips.length === 1 ? audioClips[0] : null;
      const canInlineSingleAudio = Boolean(
        slices.length === 1 &&
          !explicitAudioPath &&
          singleAc &&
          singleAc.startTime <= 0.02 &&
          singleAc.duration >= totalDuration - 0.15 &&
          Math.abs((singleAc.speed ?? 1) - 1) <= 0.01 &&
          (singleAc.fadeIn ?? 0) <= 0.01 &&
          (singleAc.fadeOut ?? 0) <= 0.01 &&
          Math.abs((singleAc.volume ?? 100) - 100) <= 1 &&
          (!singleAc.isBgm || duckIntervals.length === 0)
      );

      let audioPath = explicitAudioPath;
      let inlineAudioClip: {
        assetPath: string;
        sourceOffset: number;
        reuseFirstVideoInput?: boolean;
      } | null = null;

      if (canInlineSingleAudio && singleAc) {
        const singleAudioPath = resolveSafeExportAssetPath(jobDir, singleAc.assetKey);
        if (fs.existsSync(singleAudioPath) && (await hasAudioStreamInFile(singleAudioPath))) {
          const firstVis = slices[0].visuals[0];
          const sameAsFirstVideo = Boolean(
            firstVis &&
              firstVis.assetType === 'video' &&
              firstVis.assetKey === singleAc.assetKey &&
              firstVis.startTime <= 0.02 &&
              Math.abs((firstVis.speed ?? 1) - 1) <= 0.01 &&
              Math.abs((firstVis.sourceOffset ?? 0) - (singleAc.sourceOffset ?? 0)) <= 0.02
          );
          inlineAudioClip = {
            assetPath: singleAudioPath,
            sourceOffset: Math.max(0, singleAc.sourceOffset ?? 0),
            reuseFirstVideoInput: sameAsFirstVideo,
          };
        }
      } else if (!audioPath && audioClips.length > 0) {
        const mixedOut = path.join(jobDir, 'audio_mixed.m4a');
        const mixedTmpOut = path.join(jobDir, 'audio_mixed.tmp.m4a');
        const existingAudioDur = isResume ? await probeValidMediaDurationSec(mixedOut) : null;
        if (existingAudioDur && existingAudioDur >= Math.max(0.2, totalDuration * 0.5)) {
          audioPath = mixedOut;
        } else {
          await fs.promises.rm(mixedTmpOut, { force: true }).catch(() => {});
          const createdAudio = await mixTimelineAudioViaFfmpeg({
            jobDir,
            totalDuration,
            audioClips,
            duckIntervals,
            outPath: mixedTmpOut,
            job,
          });
          if (job.cancelled) throw new Error('Export cancelled.');
          if (createdAudio && fs.existsSync(mixedTmpOut)) {
            await fs.promises.rename(mixedTmpOut, mixedOut);
            audioPath = mixedOut;
          }
        }
      }
      if (job.cancelled) throw new Error('Export cancelled.');

      job.stage = 'encoding';
      job.encodeStartedAt = Date.now();
      let resumedFrameBase = 0;

      const applyEncodeMetrics = (
        overallFrac: number,
        fpsVal: number,
        stats: FfmpegProgressStats,
        overrideFrames?: number
      ) => {
        const now = Date.now();
        job.elapsedMs = now - job.startedAt;
        const encodeElapsedSec = Math.max(0.15, (now - job.encodeStartedAt) / 1000);
        const estimatedFrames = Math.min(totalFrames, Math.round(overallFrac * totalFrames));
        job.frame = Math.min(totalFrames, Math.max(overrideFrames ?? 0, estimatedFrames));
        const deltaFrames = Math.max(0, job.frame - resumedFrameBase);
        const rawFps =
          fpsVal > 0.1 ? fpsVal : deltaFrames > 0 ? deltaFrames / encodeElapsedSec : 0;
        if (rawFps > 0.1) {
          job.fpsSpeed = job.fpsSpeed > 0.1 ? job.fpsSpeed * 0.4 + rawFps * 0.6 : rawFps;
          job.realtimeFactor = job.fpsSpeed / fps;
        }
        if (stats.bitrateKbps > 0) job.bitrateKbps = stats.bitrateKbps;
        if (stats.totalSizeBytes > 0) job.outputBytes = stats.totalSizeBytes;
        writeDirectJobCheckpoint(job);
      };

      if (slices.length === 1) {
        const existingFullDur = isResume ? await probeValidMediaDurationSec(outputPath) : null;
        const fullValidTol = Math.min(0.85, Math.max(0.15, totalDuration * 0.15));
        if (existingFullDur !== null && existingFullDur >= Math.max(0.15, totalDuration - fullValidTol)) {
          resumedFrameBase = totalFrames;
          job.frame = totalFrames;
          job.percent = 99;
        } else {
          job.stageLabel = 'Encoding H.264 video...';
          await fs.promises.rm(outputTmpPath, { force: true }).catch(() => {});
          const args = buildDirectSliceFfmpegArgs({
            jobDir,
            sliceIndex: 0,
            sliceStart: 0,
            sliceEnd: totalDuration,
            totalDuration,
            width,
            height,
            overlayScaleTarget,
            fps,
            bitrateK,
            visualClips: slices[0].visuals,
            overlays: slices[0].overlays,
            emptyOverlayPngPath,
            emptyOverlayWebpPath,
            loopingOverlays,
            audioPath,
            inlineAudioClip,
            videoDimensionsByKey,
            outPath: outputTmpPath,
          });
          await runFfmpegSpawnWithProgress(args, totalDuration, fps, job, (frac, fpsVal, stats) => {
            job.percent = Math.min(99, Math.max(5, Math.round(5 + frac * 94)));
            applyEncodeMetrics(frac, fpsVal, stats, stats.parsedFrame);
          });
          if (job.cancelled) throw new Error('Export cancelled.');
          await fs.promises.rename(outputTmpPath, outputPath);
        }
      } else {
        const sliceFiles: string[] = [];
        const validSliceMask: boolean[] = new Array(slices.length).fill(false);
        let completedBytes = 0;
        let completedDuration = 0;
        let skippedCount = 0;
        let firstIncompleteIdx = -1;

        for (let i = 0; i < slices.length; i++) {
          if (job.cancelled) throw new Error('Export cancelled.');
          const sl = slices[i];
          const slPath = path.join(jobDir, `slice_${i}.mp4`);
          sliceFiles.push(slPath);
          const slDur = Math.max(0.04, sl.end - sl.start);
          const validTol = Math.min(0.85, slDur * 0.15);

          if (fs.existsSync(slPath)) {
            const probedDur = await probeValidMediaDurationSec(slPath);
            if (probedDur !== null && probedDur >= Math.max(0.15, slDur - validTol)) {
              validSliceMask[i] = true;
              const st = fs.statSync(slPath);
              completedBytes += st.size;
              completedDuration += slDur;
              skippedCount++;
              continue;
            }
          }
          if (firstIncompleteIdx === -1) {
            firstIncompleteIdx = i;
          }
        }

        if (skippedCount > 0) {
          const verifiedFrac = clampNum(completedDuration / Math.max(0.1, totalDuration), 0, 1);
          resumedFrameBase = Math.round(verifiedFrac * totalFrames);
          job.frame = Math.max(job.frame, resumedFrameBase);
          job.percent = Math.min(
            96,
            Math.max(5, Math.round(5 + verifiedFrac * 91))
          );
          job.outputBytes = Math.max(job.outputBytes, completedBytes);
          job.stageLabel =
            firstIncompleteIdx >= 0
              ? `Resuming segment ${firstIncompleteIdx + 1}/${slices.length}...`
              : 'All segments verified — merging MP4...';
          writeDirectJobCheckpoint(job, true);
        }

        for (let i = 0; i < slices.length; i++) {
          if (job.cancelled) throw new Error('Export cancelled.');
          if (validSliceMask[i]) continue;
          const sl = slices[i];
          const slPath = sliceFiles[i];
          const slTmpPath = path.join(jobDir, `slice_${i}.tmp.mp4`);
          const slDur = Math.max(0.04, sl.end - sl.start);

          await fs.promises.rm(slTmpPath, { force: true }).catch(() => {});
          job.stageLabel =
            skippedCount > 0
              ? `Resuming segment ${i + 1}/${slices.length}...`
              : `Encoding segment ${i + 1}/${slices.length}...`;
          const args = buildDirectSliceFfmpegArgs({
            jobDir,
            sliceIndex: i,
            sliceStart: sl.start,
            sliceEnd: sl.end,
            totalDuration,
            width,
            height,
            overlayScaleTarget,
            fps,
            bitrateK,
            visualClips: sl.visuals,
            overlays: sl.overlays,
            emptyOverlayPngPath,
            emptyOverlayWebpPath,
            loopingOverlays,
            audioPath: null,
            videoDimensionsByKey,
            outPath: slTmpPath,
          });
          await runFfmpegSpawnWithProgress(args, slDur, fps, job, (slFrac, fpsVal, stats) => {
            const overallFrac = clampNum(
              (sl.start + slFrac * slDur) / Math.max(0.1, totalDuration),
              0,
              1
            );
            const nextPercent = Math.min(96, Math.max(5, Math.round(5 + overallFrac * 91)));
            job.percent = Math.max(job.percent, nextPercent);
            applyEncodeMetrics(overallFrac, fpsVal, {
              ...stats,
              totalSizeBytes: completedBytes + stats.totalSizeBytes,
            });
          });
          if (job.cancelled) throw new Error('Export cancelled.');
          await fs.promises.rename(slTmpPath, slPath);
          if (fs.existsSync(slPath)) {
            completedBytes += fs.statSync(slPath).size;
            const endFrac = clampNum(sl.end / Math.max(0.1, totalDuration), 0, 1);
            job.frame = Math.max(job.frame, Math.round(endFrac * totalFrames));
            job.percent = Math.max(
              job.percent,
              Math.min(96, Math.max(5, Math.round(5 + endFrac * 91)))
            );
            job.outputBytes = completedBytes;
            writeDirectJobCheckpoint(job, true);
          }
        }

        if (job.cancelled) throw new Error('Export cancelled.');
        job.stage = 'muxing';
        job.stageLabel = 'Merging segments & audio...';
        const concatListPath = path.join(jobDir, 'concat.txt');
        const concatContent = sliceFiles
          .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
          .join('\n');
        await fs.promises.writeFile(concatListPath, concatContent, 'utf8');
        await fs.promises.rm(outputTmpPath, { force: true }).catch(() => {});

        const isM4a = audioPath?.toLowerCase().endsWith('.m4a');
        const muxArgs = [
          '-hide_banner',
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          concatListPath,
          ...(audioPath
            ? [
                '-i',
                audioPath,
                '-map',
                '0:v',
                '-map',
                '1:a',
                '-c:v',
                'copy',
                ...(isM4a ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k']),
                '-t',
                totalDuration.toFixed(4),
              ]
            : ['-c:v', 'copy', '-an']),
          '-movflags',
          '+faststart',
          '-stats_period',
          '0.15',
          '-progress',
          'pipe:1',
          '-nostats',
          outputTmpPath,
        ];
        await runFfmpegSpawnWithProgress(muxArgs, totalDuration, fps, job, (_f, _fps, stats) => {
          job.elapsedMs = Date.now() - job.startedAt;
          job.percent = 99;
          if (stats.totalSizeBytes > 0) job.outputBytes = stats.totalSizeBytes;
        });
        if (job.cancelled) throw new Error('Export cancelled.');
        await fs.promises.rename(outputTmpPath, outputPath);
      }

      if (!job.cancelled) {
        const now = Date.now();
        job.elapsedMs = now - job.startedAt;
        const encodeElapsedMs = Math.max(150, now - job.encodeStartedAt);
        job.frame = totalFrames;
        job.percent = 100;
        job.stage = 'muxing';
        job.stageLabel = 'MP4 ready';
        if (fs.existsSync(outputPath)) {
          job.outputBytes = fs.statSync(outputPath).size;
        }
        const remainingFrames = Math.max(1, totalFrames - resumedFrameBase);
        const postResumeFps = (remainingFrames / encodeElapsedMs) * 1000;
        const finalFps = resumedFrameBase > 0 && job.fpsSpeed > 0.1 ? job.fpsSpeed : postResumeFps;
        job.fpsSpeed = finalFps;
        job.realtimeFactor = finalFps / fps;
        job.status = 'done';
        writeDirectJobCheckpoint(job, true);
      }
    } catch (err) {
      if (!job.cancelled) {
        job.status = 'error';
        job.error = sanitizeServerErrorText(err instanceof Error ? err.message : String(err));
        writeDirectJobCheckpoint(job, true);
      }
    }
  }

  async function tryResumeDirectExportFromDisk(
    jobDir: string,
    allowCancelled = false
  ): Promise<DirectExportJobState | null> {
    const jobId = path.basename(jobDir);
    if (!allowCancelled && cancelledDirectJobIds.has(jobId)) return null;
    const existing = directExportJobs.get(jobId);
    if (existing) return existing;
    if (!resolvedFfmpegPath) return null;

    const pending = resumingDirectJobs.get(jobId);
    if (pending) return await pending;

    const resumePromise = (async (): Promise<DirectExportJobState | null> => {
      try {
        const manifestPath = path.join(jobDir, 'job_manifest.json');
        if (!fs.existsSync(manifestPath)) return null;
        const diskSnap = await readDirectJobCheckpoint(jobDir);
        if (!diskSnap) return null;
        const resumableStatus =
          diskSnap.status === 'running' ||
          (allowCancelled && (diskSnap.status === 'cancelled' || diskSnap.status === 'error'));
        if (!resumableStatus) return null;
        if (typeof diskSnap.updatedAt === 'number' && Date.now() - diskSnap.updatedAt > EXPORT_JOB_TTL_MS) {
          return null;
        }
        const rawManifest = await fs.promises.readFile(manifestPath, 'utf8');
        const manifest = JSON.parse(rawManifest) as DirectExportStartManifest;
        if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.visualClips)) {
          return null;
        }
        if (allowCancelled) {
          cancelledDirectJobIds.delete(jobId);
        } else if (cancelledDirectJobIds.has(jobId)) {
          return null;
        }

        const outputPath = path.join(jobDir, 'output.mp4');
        const job: DirectExportJobState = {
          jobId,
          jobDir,
          status: 'running',
          stage: diskSnap.stage || 'encoding',
          stageLabel: 'Resuming export from checkpoint...',
          percent: clampNum(Number(diskSnap.percent) || 5, 5, 99),
          frame: Math.max(0, Number(diskSnap.frame) || 0),
          totalFrames: manifest.totalFrames,
          fpsSpeed: Math.max(0, Number(diskSnap.fpsSpeed) || 0),
          realtimeFactor: Math.max(0, Number(diskSnap.realtimeFactor) || 0),
          outputBytes: Math.max(0, Number(diskSnap.outputBytes) || 0),
          bitrateKbps: Math.max(0, Number(diskSnap.bitrateKbps) || 0),
          fps: manifest.fps,
          bitrateMbps: manifest.bitrateMbps,
          startedAt: manifest.startedAt || diskSnap.startedAt || Date.now(),
          encodeStartedAt: Date.now(),
          elapsedMs: Math.max(0, Number(diskSnap.elapsedMs) || 0),
          outputPath,
          activeDownloads: 0,
          cancelled: false,
        };
        if (cancelledDirectJobIds.has(jobId)) return null;
        directExportJobs.set(jobId, job);
        writeDirectJobCheckpoint(job, true);
        void executeDirectExportPipeline(job, manifest, true);
        return job;
      } catch {
        return null;
      } finally {
        resumingDirectJobs.delete(jobId);
      }
    })();

    resumingDirectJobs.set(jobId, resumePromise);
    return await resumePromise;
  }

  async function resumeInterruptedDirectExportsOnBoot(): Promise<void> {
    if (!resolvedFfmpegPath) return;
    try {
      const entries = await fs.promises.readdir(EXPORT_JOBS_ROOT, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name === 'shared-cache') continue;
        if (!UPLOAD_ID_PATTERN.test(entry.name)) continue;
        const jobDir = path.join(EXPORT_JOBS_ROOT, entry.name);
        await tryResumeDirectExportFromDisk(jobDir);
      }
    } catch {
      // export root may not exist yet
    }
  }

  app.post('/api/export/start', async (req: Request, res: Response) => {
    try {
      if (!resolvedFfmpegPath) {
        res.status(503).json({ error: 'FFmpeg binary unavailable on server.' });
        return;
      }
      void cleanupStaleExportJobs();

      const body = (req.body ?? {}) as {
        jobId?: string;
        width?: number;
        height?: number;
        fps?: number;
        bitrateMbps?: number;
        totalDuration?: number;
        overlayWidth?: number;
        overlayHeight?: number;
        overlayScaleTarget?: boolean;
        audioAssetKey?: string | null;
        audioClips?: DirectExportAudioClipPayload[];
        duckIntervals?: DirectExportDuckInterval[];
        visualClips?: DirectExportVisualClipPayload[];
        overlays?: DirectExportOverlayPayload[];
        loopingOverlays?: DirectExportLoopingOverlayPayload[];
      };

      const jobDir = resolveSafeExportJobDir(body.jobId);
      const jobId = path.basename(jobDir);
      cancelledDirectJobIds.delete(jobId);

      const existingJob =
        directExportJobs.get(jobId) ?? (await tryResumeDirectExportFromDisk(jobDir));
      if (existingJob && (existingJob.status === 'running' || existingJob.status === 'done')) {
        res.json({ ok: true, jobId, totalFrames: existingJob.totalFrames });
        return;
      }

      const width = Math.max(128, Math.min(4096, Math.round(Number(body.width) / 2) * 2 || 1920));
      const height = Math.max(128, Math.min(4096, Math.round(Number(body.height) / 2) * 2 || 1080));
      const ovWidth = Math.max(
        128,
        Math.min(4096, Math.round(Number(body.overlayWidth || width) / 2) * 2 || width)
      );
      const ovHeight = Math.max(
        128,
        Math.min(4096, Math.round(Number(body.overlayHeight || height) / 2) * 2 || height)
      );
      const fps = Math.max(12, Math.min(120, Math.round(Number(body.fps) || 30)));
      const bitrateMbps = clampNum(Number(body.bitrateMbps) || 8, 0.5, 100);
      const bitrateK = Math.round(bitrateMbps * 1000);
      const totalDuration = clampNum(Number(body.totalDuration) || 0, 0.05, 21600);
      const overlayScaleTarget =
        Boolean(body.overlayScaleTarget) || ovWidth !== width || ovHeight !== height;
      const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));

      const rawVisuals = Array.isArray(body.visualClips) ? body.visualClips : [];
      const rawOverlays = Array.isArray(body.overlays) ? body.overlays : [];
      const rawLoopingOverlays = Array.isArray(body.loopingOverlays) ? body.loopingOverlays : [];
      const rawAudioClips = Array.isArray(body.audioClips) ? body.audioClips : [];
      const rawDuckIntervals = Array.isArray(body.duckIntervals) ? body.duckIntervals : [];

      const visualClips: DirectExportVisualClipPayload[] = [];
      for (const vc of rawVisuals) {
        if (!vc || typeof vc.assetKey !== 'string') continue;
        const assetPath = resolveSafeExportAssetPath(jobDir, vc.assetKey);
        if (!fs.existsSync(assetPath)) {
          res.status(400).json({ error: `Missing uploaded export visual asset: ${vc.assetKey}` });
          return;
        }
        visualClips.push({
          ...vc,
          startTime: clampNum(Number(vc.startTime) || 0, 0, totalDuration),
          duration: clampNum(Number(vc.duration) || 0.1, 0.04, totalDuration),
        });
      }

      const overlays: DirectExportOverlayPayload[] = [];
      for (const ov of rawOverlays) {
        if (!ov || typeof ov.assetKey !== 'string') continue;
        const assetPath = resolveSafeExportAssetPath(jobDir, ov.assetKey);
        if (!fs.existsSync(assetPath)) {
          res.status(400).json({ error: `Missing uploaded export overlay asset: ${ov.assetKey}` });
          return;
        }
        overlays.push({
          assetKey: ov.assetKey,
          startTime: clampNum(Number(ov.startTime) || 0, 0, totalDuration),
          duration: clampNum(Number(ov.duration) || 0.05, 0.04, totalDuration),
        });
      }

      const loopingOverlays: DirectExportLoopingOverlayPayload[] = [];
      for (const lp of rawLoopingOverlays) {
        if (!lp || !Array.isArray(lp.frameKeys) || lp.frameKeys.length === 0) continue;
        const validKeys: string[] = [];
        for (const fk of lp.frameKeys) {
          if (typeof fk !== 'string') continue;
          const assetPath = resolveSafeExportAssetPath(jobDir, fk);
          if (fs.existsSync(assetPath)) validKeys.push(fk);
        }
        if (validKeys.length > 0) {
          loopingOverlays.push({
            frameKeys: validKeys,
            frameDuration: clampNum(Number(lp.frameDuration) || 0.16, 0.04, 2),
            startTime: clampNum(Number(lp.startTime) || 0, 0, totalDuration),
            duration: clampNum(Number(lp.duration) || 0.1, 0.04, totalDuration),
            x: clampNum(Number(lp.x) || 0, -width, width),
            y: clampNum(Number(lp.y) || 0, -height, height),
          });
        }
      }

      const audioClips: DirectExportAudioClipPayload[] = [];
      for (const ac of rawAudioClips) {
        if (!ac || typeof ac.assetKey !== 'string') continue;
        const assetPath = resolveSafeExportAssetPath(jobDir, ac.assetKey);
        if (!fs.existsSync(assetPath)) continue;
        audioClips.push({
          ...ac,
          startTime: clampNum(Number(ac.startTime) || 0, 0, totalDuration),
          duration: clampNum(Number(ac.duration) || 0.1, 0.04, totalDuration),
        });
      }

      const duckIntervals: DirectExportDuckInterval[] = rawDuckIntervals
        .filter((d) => d && Number.isFinite(d.start) && Number.isFinite(d.end) && d.end > d.start)
        .map((d) => ({
          start: clampNum(Number(d.start), 0, totalDuration),
          end: clampNum(Number(d.end), 0, totalDuration),
        }));

      let explicitAudioKey: string | null = null;
      if (typeof body.audioAssetKey === 'string' && body.audioAssetKey.trim()) {
        const candidateAudio = resolveSafeExportAssetPath(jobDir, body.audioAssetKey);
        if (fs.existsSync(candidateAudio)) {
          explicitAudioKey = body.audioAssetKey.trim();
        }
      }

      await fs.promises.mkdir(jobDir, { recursive: true });
      const startedAt = Date.now();
      const manifest: DirectExportStartManifest = {
        version: 1,
        jobId,
        width,
        height,
        ovWidth,
        ovHeight,
        fps,
        bitrateMbps,
        bitrateK,
        totalDuration,
        overlayScaleTarget,
        totalFrames,
        explicitAudioKey,
        visualClips,
        overlays,
        loopingOverlays,
        audioClips,
        duckIntervals,
        startedAt,
      };
      await writeFileAtomic(
        path.join(jobDir, 'job_manifest.json'),
        Buffer.from(JSON.stringify(manifest), 'utf8')
      );

      const outputPath = path.join(jobDir, 'output.mp4');
      const job: DirectExportJobState = {
        jobId,
        jobDir,
        status: 'running',
        stage: 'encoding',
        stageLabel: 'Preparing FFmpeg pipeline...',
        percent: 5,
        frame: 0,
        totalFrames,
        fpsSpeed: 0,
        realtimeFactor: 0,
        outputBytes: 0,
        bitrateKbps: 0,
        fps,
        bitrateMbps,
        startedAt,
        encodeStartedAt: startedAt,
        elapsedMs: 0,
        outputPath,
        activeDownloads: 0,
        cancelled: false,
      };
      directExportJobs.set(jobId, job);
      writeDirectJobCheckpoint(job, true);

      res.json({ ok: true, jobId, totalFrames });
      void executeDirectExportPipeline(job, manifest, false);
    } catch (err) {
      res.status(400).json({
        error: sanitizeServerErrorText(err instanceof Error ? err.message : 'Failed to start direct export.'),
      });
    }
  });

  app.get('/api/export/status/:jobId', async (req: Request, res: Response) => {
    try {
      const jobDir = resolveSafeExportJobDir(req.params.jobId);
      const jobId = path.basename(jobDir);
      const job = directExportJobs.get(jobId) ?? (await tryResumeDirectExportFromDisk(jobDir));
      if (job) {
        res.json({
          status: job.status,
          stage: job.stage,
          stageLabel: job.stageLabel,
          percent: job.percent,
          frame: job.frame,
          totalFrames: job.totalFrames,
          fpsSpeed: job.fpsSpeed,
          realtimeFactor: job.realtimeFactor,
          outputBytes: job.outputBytes,
          bitrateKbps: job.bitrateKbps,
          fps: job.fps ?? 30,
          bitrateMbps: job.bitrateMbps ?? 8,
          elapsedMs: job.status === 'running' ? Date.now() - job.startedAt : job.elapsedMs,
          error: job.error,
        });
        return;
      }

      const diskSnap = await readDirectJobCheckpoint(jobDir);
      if (diskSnap && diskSnap.status !== 'running') {
        const diskOutput = path.join(jobDir, 'output.mp4');
        const hasDiskOutput = fs.existsSync(diskOutput);
        res.json({
          status: hasDiskOutput && diskSnap.status === 'done' ? 'done' : diskSnap.status,
          stage: diskSnap.stage,
          stageLabel: diskSnap.stageLabel,
          percent: diskSnap.percent,
          frame: diskSnap.frame,
          totalFrames: diskSnap.totalFrames,
          fpsSpeed: diskSnap.fpsSpeed,
          realtimeFactor: diskSnap.realtimeFactor,
          outputBytes: hasDiskOutput ? fs.statSync(diskOutput).size : diskSnap.outputBytes,
          bitrateKbps: diskSnap.bitrateKbps,
          fps: diskSnap.fps ?? 30,
          bitrateMbps: diskSnap.bitrateMbps ?? 8,
          elapsedMs: diskSnap.elapsedMs,
          error: diskSnap.error,
        });
        return;
      }

      res.status(404).json({ error: 'Export job not found.' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid export job ID.' });
    }
  });

  app.get('/api/export/download/:jobId', async (req: Request, res: Response) => {
    try {
      const jobDir = resolveSafeExportJobDir(req.params.jobId);
      const jobId = path.basename(jobDir);
      const job = directExportJobs.get(jobId);
      const diskSnap = job ? null : await readDirectJobCheckpoint(jobDir);
      const resolvedOutput = job?.outputPath || path.join(jobDir, 'output.mp4');
      const isDone = job ? job.status === 'done' : diskSnap?.status === 'done';

      if (!isDone || !fs.existsSync(resolvedOutput)) {
        res.status(404).json({ error: 'Exported video file not ready.' });
        return;
      }

      const stat = fs.statSync(resolvedOutput);
      const totalSize = stat.size;
      if (job) {
        job.activeDownloads = (job.activeDownloads ?? 0) + 1;
      }

      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
      const rangeMatch = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
      let resolvedRangeEnd = totalSize > 0 ? totalSize - 1 : 0;

      let downloadReleased = false;
      const releaseDownload = (completedFullRequest: boolean) => {
        if (downloadReleased) return;
        downloadReleased = true;
        if (job) {
          job.activeDownloads = Math.max(0, (job.activeDownloads ?? 1) - 1);
        }
        const isFinalRange = !rangeMatch || resolvedRangeEnd >= totalSize - 1;
        if (completedFullRequest && isFinalRange) {
          setTimeout(() => {
            const current = directExportJobs.get(jobId);
            if (current && (current.activeDownloads ?? 0) > 0) return;
            directExportJobs.delete(jobId);
            void fs.promises.rm(jobDir, { recursive: true, force: true }).catch(() => {});
          }, 90000);
        }
      };

      res.on('finish', () => releaseDownload(true));
      res.on('close', () => releaseDownload(false));

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Export-Total-Bytes', String(totalSize));

      if (rangeMatch && totalSize > 0) {
        const start = Math.max(0, Math.min(totalSize - 1, Number(rangeMatch[1])));
        const requestedEnd = rangeMatch[2] ? Number(rangeMatch[2]) : totalSize - 1;
        const end = Math.max(start, Math.min(totalSize - 1, requestedEnd));
        resolvedRangeEnd = end;
        const chunkLen = end - start + 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(chunkLen));
        const stream = fs.createReadStream(resolvedOutput, { start, end });
        stream.on('error', () => {
          if (!res.headersSent) {
            res.status(500).end();
          } else {
            res.destroy();
          }
        });
        stream.pipe(res);
        return;
      }

      res.setHeader('Content-Length', String(totalSize));
      res.sendFile(resolvedOutput);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid export download.' });
    }
  });

  app.post('/api/export/resume/:jobId', async (req: Request, res: Response) => {
    try {
      if (!resolvedFfmpegPath) {
        res.status(503).json({ error: 'FFmpeg binary unavailable on server.' });
        return;
      }
      const jobDir = resolveSafeExportJobDir(req.params.jobId);
      const jobId = path.basename(jobDir);
      const job = directExportJobs.get(jobId) ?? (await tryResumeDirectExportFromDisk(jobDir, true));
      if (!job) {
        res.status(404).json({ error: 'No resumable export checkpoint found for this job.' });
        return;
      }
      res.json({
        ok: true,
        jobId: job.jobId,
        status: job.status,
        percent: job.percent,
        frame: job.frame,
        totalFrames: job.totalFrames,
        stageLabel: job.stageLabel,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Resume failed.' });
    }
  });

  app.post('/api/export/cancel/:jobId', async (req: Request, res: Response) => {
    try {
      const jobDir = resolveSafeExportJobDir(req.params.jobId);
      const jobId = path.basename(jobDir);
      const shouldDiscard =
        req.query.discard === '1' ||
        req.query.discard === 'true' ||
        Boolean((req.body as { discard?: boolean } | undefined)?.discard);
      cancelledDirectJobIds.add(jobId);
      const job = directExportJobs.get(jobId);
      if (job) {
        job.cancelled = true;
        job.status = 'cancelled';
        job.stageLabel = shouldDiscard ? 'Export cancelled.' : 'Paused — ready to resume from checkpoint.';
        job.elapsedMs = Date.now() - job.startedAt;
        writeDirectJobCheckpoint(job, true);
        if (job.child && !job.child.killed) {
          try {
            job.child.kill('SIGTERM');
            const proc = job.child;
            setTimeout(() => {
              if (!proc.killed) {
                try {
                  proc.kill('SIGKILL');
                } catch {
                  // ignore
                }
              }
            }, 1000);
          } catch {
            // ignore
          }
        }
        directExportJobs.delete(jobId);
      } else if (!shouldDiscard) {
        const diskSnap = await readDirectJobCheckpoint(jobDir);
        if (diskSnap && diskSnap.status === 'running') {
          await writeFileAtomic(
            path.join(jobDir, 'job_status.json'),
            Buffer.from(
              JSON.stringify({
                ...diskSnap,
                status: 'cancelled',
                stageLabel: 'Paused — ready to resume from checkpoint.',
                updatedAt: Date.now(),
              }),
              'utf8'
            )
          ).catch(() => {});
        }
      }
      if (shouldDiscard) {
        await fs.promises.rm(jobDir, { recursive: true, force: true }).catch(() => {});
      }
      res.json({ ok: true, resumable: !shouldDiscard && fs.existsSync(path.join(jobDir, 'job_manifest.json')) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cancel failed.' });
    }
  });

  // Ensure unknown /api/* or /models/* paths always return JSON instead of Vite/SPA index.html
  app.all(['/api', '/api/*', '/models', '/models/*'], (req: Request, res: Response) => {
    res.status(404).json({ error: `Endpoint not found: ${req.method} ${req.path}` });
  });

  // Always serialize Express middleware errors (e.g., invalid JSON body or 413 payload too large) as JSON
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const e = err as { status?: number; statusCode?: number; type?: string; message?: string };
    const status =
      typeof e?.status === 'number'
        ? e.status
        : typeof e?.statusCode === 'number'
        ? e.statusCode
        : e?.type === 'entity.too.large'
        ? 413
        : 400;
    if (req.path.startsWith('/api/') || status >= 400) {
      const msg =
        e?.type === 'entity.too.large' || status === 413
          ? 'Audio/media payload exceeded server limit (HTTP 413).'
          : sanitizeServerErrorText(e?.message || 'Invalid API request payload.');
      res.status(status).json({ error: msg });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distCandidates = [
      process.env.HBL_DIST_DIR?.trim(),
      path.resolve(__dirname, 'dist'),
      path.resolve(__dirname, '..', 'dist'),
      path.resolve(__dirname, '..', '..', 'app.asar.unpacked', 'dist'),
      path.resolve(__dirname, '..', '..', 'app.asar', 'dist'),
    ].filter((p): p is string => Boolean(p));
    const distPath =
      distCandidates.find((p) => fs.existsSync(path.join(p, 'index.html'))) ??
      distCandidates.find((p) => fs.existsSync(p)) ??
      distCandidates[0];
    const indexHtmlPath = path.join(distPath, 'index.html');
    if (fs.existsSync(distPath)) {
      const assetsDir = path.join(distPath, 'assets');
      app.use(
        express.static(distPath, {
          etag: true,
          lastModified: true,
          setHeaders: (res, filePath) => {
            const rel = path.relative(distPath, filePath).replace(/\\/g, '/');
            const lower = rel.toLowerCase();
            if (
              lower === 'index.html' ||
              lower === 'sw.js' ||
              lower === 'registersw.js' ||
              lower === 'manifest.webmanifest' ||
              /^workbox-[^/]+\.js$/.test(lower)
            ) {
              res.setHeader('Cache-Control', 'no-cache');
            } else if (filePath.startsWith(assetsDir + path.sep)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else {
              res.setHeader('Cache-Control', 'public, max-age=86400');
            }
            if (/\.(js|mjs|css|json|svg|html|wasm|webmanifest)$/i.test(lower)) {
              res.setHeader('Vary', 'Accept-Encoding');
            }
          },
        })
      );
      app.get('*', (req: Request, res: Response) => {
        if (
          req.path === '/api' ||
          req.path.startsWith('/api/') ||
          req.path === '/models' ||
          req.path.startsWith('/models/')
        ) {
          res.status(404).json({ error: `Endpoint not found: ${req.method} ${req.path}` });
          return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexHtmlPath, (err) => {
          if (!err || res.headersSent) return;
          fs.readFile(indexHtmlPath, 'utf8', (readErr, html) => {
            if (readErr) {
              res.status(500).type('text/plain').send('Failed to load HBL VidEdit index.html.');
              return;
            }
            res.type('text/html; charset=utf-8').send(html);
          });
        });
      });
    }
  }

  const host = process.env.HOST?.trim() || '0.0.0.0';
  httpServer.listen(PORT, host, () => {
    console.log(`HBL VidEdit server listening on http://localhost:${PORT} (${host}:${PORT})`);
    void resumeInterruptedDirectExportsOnBoot();
  });
}

void startServer();
