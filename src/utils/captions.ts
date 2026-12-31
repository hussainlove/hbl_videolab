import {
  CAPTION_STYLE_PRESETS,
  CaptionPositionPreset,
  CaptionStylePreset,
  TextConfig,
  TimelineClip,
} from '../types/editor';
import { clamp } from './time';

export interface CaptionCue {
  startTime: number;
  endTime: number;
  text: string;
}

export interface AudioEnergyCurve {
  startOffset: number;
  dt: number;
  rms: number[];
  threshold: number;
}

function parseHexToRgbValues(hex?: string): { r: number; g: number; b: number } | null {
  if (!hex || typeof hex !== 'string') return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    return {
      r: parseInt(cleaned[0] + cleaned[0], 16),
      g: parseInt(cleaned[1] + cleaned[1], 16),
      b: parseInt(cleaned[2] + cleaned[2], 16),
    };
  }
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    return {
      r: parseInt(cleaned.slice(0, 2), 16),
      g: parseInt(cleaned.slice(2, 4), 16),
      b: parseInt(cleaned.slice(4, 6), 16),
    };
  }
  return null;
}

function relativeLuminance(rgb: { r: number; g: number; b: number }): number {
  const chan = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan(rgb.r) + 0.7152 * chan(rgb.g) + 0.0722 * chan(rgb.b);
}

/**
 * Ensures text drawn inside a solid active-word highlight box always stays legible.
 * Preserves the user's chosen text color whenever it has sufficient contrast (>= 2.6:1),
 * and falls back to crisp dark or white ink if the two colors collide (e.g. blue on blue).
 */
export function resolveActiveBoxTextColor(boxHex: string, desiredTextHex?: string): string {
  const boxRgb = parseHexToRgbValues(boxHex);
  const candidate = desiredTextHex && desiredTextHex.trim() ? desiredTextHex.trim() : '#FFFFFF';
  const textRgb = parseHexToRgbValues(candidate);
  if (!boxRgb) return candidate;

  const boxLum = relativeLuminance(boxRgb);
  if (textRgb) {
    const textLum = relativeLuminance(textRgb);
    const ratio = (Math.max(boxLum, textLum) + 0.05) / (Math.min(boxLum, textLum) + 0.05);
    if (ratio >= 2.6) {
      return candidate;
    }
  }

  return boxLum > 0.42 ? '#0B0F19' : '#FFFFFF';
}

/**
 * Ensures sorted, non-overlapping caption cues with zero gaps between consecutive cues
 * by extending each cue's endTime cleanly to meet the next cue's startTime.
 */
export function closeCaptionGaps(cues: CaptionCue[], minCueDuration = 0.3): CaptionCue[] {
  const cleaned = cues
    .filter((c) => Boolean(c && typeof c.text === 'string' && c.text.trim().length > 0))
    .map((c) => {
      const start = Math.max(0, Number(c.startTime) || 0);
      const end = Math.max(start + minCueDuration, Number(c.endTime) || start + minCueDuration);
      return {
        startTime: Number(start.toFixed(2)),
        endTime: Number(end.toFixed(2)),
        text: c.text.trim(),
      };
    })
    .sort((a, b) => a.startTime - b.startTime);

  if (cleaned.length <= 1) return cleaned;

  const result: CaptionCue[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const cue = cleaned[i];
    const prev = result[result.length - 1];
    let startTime = cue.startTime;
    if (prev && startTime < prev.startTime + minCueDuration) {
      startTime = Number((prev.startTime + minCueDuration).toFixed(2));
    }
    const endTime = Number(Math.max(startTime + minCueDuration, cue.endTime).toFixed(2));
    if (prev) {
      prev.endTime = startTime;
    }
    result.push({
      startTime,
      endTime,
      text: cue.text,
    });
  }

  return result;
}

/**
 * Ensures sorted, non-overlapping caption cues while only closing brief breathing micro-gaps
 * (<= maxGapSec). Longer silent pauses remain open so captions stay synced to real voice onset.
 */
export function closeShortCaptionGaps(
  cues: CaptionCue[],
  maxGapSec = 0.45,
  minCueDuration = 0.25
): CaptionCue[] {
  const cleaned = cues
    .filter((c) => Boolean(c && typeof c.text === 'string' && c.text.trim().length > 0))
    .map((c) => {
      const start = Math.max(0, Number(c.startTime) || 0);
      const end = Math.max(start + minCueDuration, Number(c.endTime) || start + minCueDuration);
      return {
        startTime: Number(start.toFixed(2)),
        endTime: Number(end.toFixed(2)),
        text: c.text.trim(),
      };
    })
    .sort((a, b) => a.startTime - b.startTime);

  if (cleaned.length <= 1) return cleaned;

  const result: CaptionCue[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const cue = cleaned[i];
    const prev = result[result.length - 1];
    let startTime = cue.startTime;
    if (prev && startTime < prev.startTime + minCueDuration) {
      startTime = Number((prev.startTime + minCueDuration).toFixed(2));
    }
    const endTime = Number(Math.max(startTime + minCueDuration, cue.endTime).toFixed(2));
    if (prev) {
      const gap = startTime - prev.endTime;
      if (gap < 0 || gap <= maxGapSec) {
        prev.endTime = startTime;
      }
    }
    result.push({
      startTime,
      endTime,
      text: cue.text,
    });
  }

  return result;
}

function parseTimestampToSeconds(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 3) {
    const h = parseFloat(parts[0]) || 0;
    const m = parseFloat(parts[1]) || 0;
    const s = parseFloat(parts[2]) || 0;
    return Math.max(0, h * 3600 + m * 60 + s);
  }
  if (parts.length === 2) {
    const m = parseFloat(parts[0]) || 0;
    const s = parseFloat(parts[1]) || 0;
    return Math.max(0, m * 60 + s);
  }
  return Math.max(0, parseFloat(cleaned) || 0);
}

function formatSubtitleTimestamp(sec: number, separator: ',' | '.'): string {
  const safe = Math.max(0, sec);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(clamp(n, 0, 999)).padStart(3, '0');
  return `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}${separator}${pad3(ms)}`;
}

export function parseSrtOrVtt(content: string): CaptionCue[] {
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return [];

  // ASS / SSA Dialogue lines support
  if (/^\[Script Info\]/im.test(normalized) || /^Dialogue:\s*\d+,/im.test(normalized)) {
    const assCues: CaptionCue[] = [];
    for (const rawLine of normalized.split('\n')) {
      const line = rawLine.trim();
      if (!line.startsWith('Dialogue:')) continue;
      const body = line.slice('Dialogue:'.length).trim();
      const parts = body.split(',');
      if (parts.length < 10) continue;
      const startTime = parseTimestampToSeconds(parts[1]);
      const endTime = Math.max(startTime + 0.3, parseTimestampToSeconds(parts[2]));
      const text = parts
        .slice(9)
        .join(',')
        .replace(/\\N|\\n/g, '\n')
        .replace(/\{\\[^}]*\}/g, '')
        .trim();
      if (text) {
        assCues.push({
          startTime: Number(startTime.toFixed(2)),
          endTime: Number(endTime.toFixed(2)),
          text,
        });
      }
    }
    if (assCues.length > 0) return assCues;
  }

  // LRC lyric timestamp format [mm:ss.xx]Text
  const lrcLines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^\[\d+:\d+(?:\.\d+)?\]/.test(l));
  if (lrcLines.length >= 2) {
    const parsedLrc: Array<{ time: number; text: string }> = [];
    for (const line of lrcLines) {
      const m = /^\[(\d+:\d+(?:\.\d+)?)\](.*)$/.exec(line);
      if (!m) continue;
      const t = parseTimestampToSeconds(m[1]);
      const txt = m[2].trim();
      if (txt) parsedLrc.push({ time: t, text: txt });
    }
    if (parsedLrc.length > 0) {
      return parsedLrc.map((entry, idx) => {
        const nextT = parsedLrc[idx + 1]?.time;
        const endT = nextT && nextT > entry.time + 0.3 ? nextT : entry.time + 2.5;
        return {
          startTime: Number(entry.time.toFixed(2)),
          endTime: Number(endT.toFixed(2)),
          text: entry.text,
        };
      });
    }
  }

  const blocks = normalized.split(/\n{2,}/);
  const cues: CaptionCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;
    const header = lines[0].toUpperCase();
    if (
      header.startsWith('WEBVTT') ||
      header.startsWith('NOTE') ||
      header.startsWith('STYLE') ||
      header.startsWith('REGION')
    ) {
      continue;
    }

    // Standard SRT/VTT (-->) or YouTube SBV (start,end)
    const timingLineIdx = lines.findIndex(
      (l) => l.includes('-->') || /^\d+:\d{2}:\d{2}(?:\.\d+)?,\d+:\d{2}:\d{2}(?:\.\d+)?$/.test(l)
    );
    if (timingLineIdx === -1) continue;

    const timingLine = lines[timingLineIdx];
    const [startRaw, endRawWithSettings] = timingLine.includes('-->')
      ? timingLine.split('-->')
      : timingLine.split(',');
    if (!startRaw || !endRawWithSettings) continue;

    const endRaw = endRawWithSettings.trim().split(/\s+/)[0] ?? '';
    const startTime = parseTimestampToSeconds(startRaw);
    const endTime = Math.max(startTime + 0.3, parseTimestampToSeconds(endRaw));
    const text = lines
      .slice(timingLineIdx + 1)
      .join('\n')
      .replace(/\{\\[^}]*\}/g, '') // Strip ASS/SSA inline override tags
      .replace(/<[^>]+>/g, '') // Strip HTML/WebVTT voice & style tags
      .trim();

    if (text) {
      cues.push({
        startTime: Number(startTime.toFixed(2)),
        endTime: Number(endTime.toFixed(2)),
        text,
      });
    }
  }

  return cues;
}

const SPACELESS_SCRIPT_RE = /[\u4E00-\u9FFF\u3040-\u30FF\u0E00-\u0E7F\u1000-\u109F\u1780-\u17FF]/;

export function splitScriptIntoCaptionCues(
  script: string,
  startAt = 0,
  secondsPerCue = 2.4,
  maxWordsPerCue = 6
): CaptionCue[] {
  const safeDur = clamp(secondsPerCue, 0.6, 15);
  const maxWords = clamp(Math.round(maxWordsPerCue), 1, 24);
  const rawLines = script
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const phrases: string[] = [];
  for (const line of rawLines) {
    const words = line.split(/\s+/).filter(Boolean);
    if (words.length === 1 && SPACELESS_SCRIPT_RE.test(line) && Array.from(line).length > maxWords * 2) {
      // Split spaceless scripts (Chinese/Japanese/Thai/Myanmar/Khmer) by grapheme chunks
      const chars = Array.from(line);
      const chunkSize = Math.max(6, maxWords * 2);
      for (let i = 0; i < chars.length; i += chunkSize) {
        phrases.push(chars.slice(i, i + chunkSize).join(''));
      }
      continue;
    }

    if (words.length <= maxWords) {
      phrases.push(words.join(' '));
    } else {
      for (let i = 0; i < words.length; i += maxWords) {
        phrases.push(words.slice(i, i + maxWords).join(' '));
      }
    }
  }

  let cursor = Math.max(0, startAt);
  return phrases.map((text) => {
    const unitCount = SPACELESS_SCRIPT_RE.test(text) && !/\s/.test(text)
      ? Math.max(1, Array.from(text).length / 2)
      : text.split(/\s+/).length;
    const wordScale = clamp(unitCount / maxWords, 0.65, 1.35);
    const dur = Number((safeDur * wordScale).toFixed(2));
    const cue: CaptionCue = {
      startTime: Number(cursor.toFixed(2)),
      endTime: Number((cursor + dur).toFixed(2)),
      text,
    };
    cursor += dur;
    return cue;
  });
}

function estimateWordSyllables(word: string): number {
  const clean = word.replace(/[^\p{L}\p{N}]/gu, '');
  if (!clean) return 0.25;
  // Numbers are spoken slightly slower per digit cluster
  if (/^\d+$/.test(clean)) return Math.max(1, Math.min(4, clean.length * 0.75));
  // Arabic / Urdu / Persian scripts: consonant skeleton length correlates closely with syllables
  if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(clean)) {
    const chars = Array.from(clean).length;
    return Math.max(1, Math.round((chars / 2.2) * 10) / 10);
  }
  // Devanagari / Indic scripts
  if (/[\u0900-\u0D7F]/.test(clean)) {
    const chars = Array.from(clean).length;
    return Math.max(1, Math.round((chars / 2.0) * 10) / 10);
  }
  // Latin (English / Roman Urdu / Spanish / etc.): vowel group heuristic
  const lower = clean.toLowerCase();
  if (lower.length <= 2) return 1;
  const trimmed = lower.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/i, '').replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

export function computeCueReadingWeight(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 1;
  const isSpaceless = SPACELESS_SCRIPT_RE.test(cleaned) && !/\s/.test(cleaned);
  let syllableSum = 0;
  if (isSpaceless) {
    syllableSum = Math.max(1, Array.from(cleaned).length / 1.45);
  } else {
    const words = cleaned.split(/\s+/).filter(Boolean);
    for (const w of words) {
      syllableSum += estimateWordSyllables(w);
    }
    syllableSum = Math.max(1, syllableSum);
  }
  const charCount = Array.from(cleaned.replace(/\s+/g, '')).length;
  // Blend spoken syllable count with character density + natural breath pause weight at punctuation
  let weight = syllableSum * 0.56 + charCount * 0.055;
  if (/[.!?۔।؟！。]$/.test(cleaned)) {
    weight += 0.78;
  } else if (/[,;:،；、]$/.test(cleaned)) {
    weight += 0.36;
  }
  return Math.max(0.5, weight);
}

/**
 * Aligns plain-text script lines across detected speech segments using
 * word/character/punctuation-weighted reading durations so captions flow
 * naturally like professional broadcast subtitles.
 */
export function alignScriptLinesToSpeechSegments(
  scriptLines: string[],
  segments: Array<{ startTime: number; endTime: number }>
): CaptionCue[] {
  const lines = scriptLines.map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0 || segments.length === 0) return [];

  const totalStart = segments[0].startTime;
  const totalEnd = segments[segments.length - 1].endTime;

  // Build cumulative speech-time axis (skipping silent gaps between segments)
  const segDurs = segments.map((s) => Math.max(0.25, s.endTime - s.startTime));
  const totalSpeechTime = segDurs.reduce((acc, d) => acc + d, 0);

  if (totalSpeechTime <= 0.1) {
    const dur = Math.max(1, totalEnd - totalStart);
    const weights = lines.map(computeCueReadingWeight);
    const totalW = weights.reduce((a, b) => a + b, 0);
    let cursor = totalStart;
    return lines.map((text, idx) => {
      const span = (weights[idx] / totalW) * dur;
      const startTime = Number(cursor.toFixed(2));
      const endTime = Number((cursor + span).toFixed(2));
      cursor += span;
      return { startTime, endTime: Math.max(startTime + 0.25, endTime), text };
    });
  }

  // Maps a position s in [0, totalSpeechTime] onto real timeline time inside segments
  const speechPosToTime = (pos: number): number => {
    let rem = clamp(pos, 0, totalSpeechTime);
    for (let i = 0; i < segments.length; i++) {
      const d = segDurs[i];
      if (rem <= d || i === segments.length - 1) {
        const frac = clamp(rem / d, 0, 1);
        return segments[i].startTime + frac * (segments[i].endTime - segments[i].startTime);
      }
      rem -= d;
    }
    return totalEnd;
  };

  // Exact 1-to-1 match when line count equals segment count
  if (segments.length === lines.length) {
    return lines.map((text, i) => ({
      startTime: Number(segments[i].startTime.toFixed(2)),
      endTime: Number(Math.max(segments[i].startTime + 0.25, segments[i].endTime).toFixed(2)),
      text,
    }));
  }

  const weights = lines.map(computeCueReadingWeight);
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const synced: CaptionCue[] = [];
  let accW = 0;
  for (let i = 0; i < lines.length; i++) {
    const startSpeechPos = (accW / totalWeight) * totalSpeechTime;
    accW += weights[i];
    const endSpeechPos = (accW / totalWeight) * totalSpeechTime;

    const rawStart = speechPosToTime(startSpeechPos);
    const rawEnd = speechPosToTime(endSpeechPos);
    const startTime = Number(rawStart.toFixed(2));
    const endTime = Number(Math.max(startTime + 0.28, rawEnd).toFixed(2));
    synced.push({ startTime, endTime, text: lines[i] });
  }
  return synced;
}

/**
 * Re-splits existing timed caption cues into exact maxWordsPerLine chunks
 * while preserving the overall speech timing proportionally.
 */
export function rechunkCaptionCuesByWords(
  cues: CaptionCue[],
  maxWordsPerLine: number
): CaptionCue[] {
  const sorted = [...cues]
    .filter((c) => c.text.trim().length > 0 && c.endTime > c.startTime)
    .sort((a, b) => a.startTime - b.startTime);
  if (sorted.length === 0) return [];

  const maxWords = clamp(Math.round(maxWordsPerLine), 1, 24);
  const mergedTokens: string[] = [];
  for (const cue of sorted) {
    const words = cue.text.trim().split(/\s+/).filter(Boolean);
    mergedTokens.push(...words);
  }
  if (mergedTokens.length === 0) return [];

  const groupedLines: string[] = [];
  for (let i = 0; i < mergedTokens.length; i += maxWords) {
    groupedLines.push(mergedTokens.slice(i, i + maxWords).join(' '));
  }

  const segments = sorted.map((c) => ({ startTime: c.startTime, endTime: c.endTime }));
  return alignScriptLinesToSpeechSegments(groupedLines, segments);
}

function getSortedCaptionSourceClips(clips: TimelineClip[]): TimelineClip[] {
  const captionClips = clips.filter((c) => Boolean(c.textConfig?.isCaption));
  const sourceClips =
    captionClips.length > 0
      ? captionClips
      : clips.filter((c) => Boolean(c.textConfig?.text.trim()));

  return [...sourceClips].sort((a, b) => a.startTime - b.startTime);
}

export function exportClipsToSrt(clips: TimelineClip[]): string {
  const sorted = getSortedCaptionSourceClips(clips);
  return sorted
    .map((clip, idx) => {
      const start = formatSubtitleTimestamp(clip.startTime, ',');
      const end = formatSubtitleTimestamp(clip.startTime + clip.duration, ',');
      return `${idx + 1}\n${start} --> ${end}\n${clip.textConfig?.text.trim() ?? ''}`;
    })
    .join('\n\n');
}

export function exportClipsToVtt(clips: TimelineClip[]): string {
  const sorted = getSortedCaptionSourceClips(clips);
  if (sorted.length === 0) return '';
  const body = sorted
    .map((clip) => {
      const start = formatSubtitleTimestamp(clip.startTime, '.');
      const end = formatSubtitleTimestamp(clip.startTime + clip.duration, '.');
      return `${start} --> ${end}\n${clip.textConfig?.text.trim() ?? ''}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${body}`;
}

function formatAssTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.min(99, Math.round((safe - Math.floor(safe)) * 100));
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${hours}:${pad2(mins)}:${pad2(secs)}.${pad2(cs)}`;
}

export function exportClipsToAss(clips: TimelineClip[]): string {
  const sorted = getSortedCaptionSourceClips(clips);
  if (sorted.length === 0) return '';
  const sampleCfg = sorted[0].textConfig;
  const font = sampleCfg?.fontFamily || 'Plus Jakarta Sans';
  const size = Math.round(sampleCfg?.fontSize || 44);
  const header = `[Script Info]
Title: HBL VidEdit Subtitles
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${font},${size},&H00FFFFFF,&H0000FFFF,&H00080605,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,40,40,60,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const lines = sorted.map((clip) => {
    const start = formatAssTimestamp(clip.startTime);
    const end = formatAssTimestamp(clip.startTime + clip.duration);
    const text = (clip.textConfig?.text.trim() ?? '').replace(/\n/g, '\\N');
    return `Dialogue: 0,${start},${end},Default,,0,0,0,,${text}`;
  });
  return `${header}\n${lines.join('\n')}`;
}

export function exportClipsToTxt(clips: TimelineClip[]): string {
  const sorted = getSortedCaptionSourceClips(clips);
  return sorted
    .map((clip) => clip.textConfig?.text.trim() ?? '')
    .filter(Boolean)
    .join('\n');
}

export function getYForCaptionPosition(
  pos: CaptionPositionPreset,
  safeMargin = 10,
  customY = 34
): number {
  if (pos === 'custom') return clamp(customY, -85, 85);
  const clampedMargin = clamp(safeMargin, 2, 30);
  if (pos === 'top') return -(44 - clampedMargin);
  if (pos === 'center') return 0;
  return 44 - clampedMargin;
}

export function applyCaptionPresetToTextConfig(
  base: TextConfig,
  presetId: CaptionStylePreset
): TextConfig {
  const preset =
    CAPTION_STYLE_PRESETS.find((p) => p.id === presetId) ?? CAPTION_STYLE_PRESETS[0];

  return {
    ...base,
    isCaption: true,
    captionStyle: preset.id,
    captionPosition: base.captionPosition ?? 'bottom',
    captionX: base.captionX,
    captionY: base.captionY,
    captionLineMode: preset.lineMode,
    captionActiveMode: preset.activeMode,
    fontFamily: preset.fontFamily,
    fontSize: preset.fontSize,
    fontWeight: preset.fontWeight,
    color: preset.color,
    align: 'center',
    hasScrim: preset.hasScrim,
    scrimOpacity: preset.scrimOpacity,
    captionBgColor: preset.bgColor,
    captionHighlightColor: preset.highlightColor,
    captionActiveBoxColor: preset.activeBoxColor,
    captionActiveBoxRadius: preset.activeBoxRadius,
    captionOutlineColor: preset.outlineColor,
    captionOutlineWidth: base.captionOutlineWidth ?? preset.outlineWidth,
    captionUppercase: preset.uppercase,
    captionWordHighlight: preset.wordHighlight || preset.activeMode !== 'none',
  };
}

export function splitScriptIntoNaturalPhrases(text: string, maxWordsPerCue = 8): string[] {
  if (!text || !text.trim()) return [];
  const safeMax = clamp(Math.round(maxWordsPerCue || 8), 1, 24);
  const rawSentences = text
    .replace(/\r\n/g, '\n')
    .split(/([.?!;۔؟।！。\n]+)/g);

  const sentences: string[] = [];
  for (let i = 0; i < rawSentences.length; i += 2) {
    const sent = rawSentences[i]?.trim();
    const punct = (rawSentences[i + 1] || '').replace(/\n+/g, '').trim();
    if (sent) {
      sentences.push(punct ? sent + punct : sent);
    }
  }

  const phrases: string[] = [];
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean);
    if (
      words.length === 1 &&
      SPACELESS_SCRIPT_RE.test(sentence) &&
      Array.from(sentence).length > safeMax * 2
    ) {
      const chars = Array.from(sentence);
      const chunkSize = Math.max(6, safeMax * 2);
      for (let i = 0; i < chars.length; i += chunkSize) {
        phrases.push(chars.slice(i, i + chunkSize).join(''));
      }
      continue;
    }
    if (words.length <= safeMax) {
      phrases.push(words.join(' '));
    } else {
      let currentChunk: string[] = [];
      for (const word of words) {
        currentChunk.push(word);
        if (currentChunk.length >= safeMax || /[,،；、]$/.test(word)) {
          phrases.push(currentChunk.join(' '));
          currentChunk = [];
        }
      }
      if (currentChunk.length > 0) {
        phrases.push(currentChunk.join(' '));
      }
    }
  }

  return phrases.filter((p) => p.trim().length > 0);
}

/**
 * Aligns script lines strictly to detected voice segments and (when available)
 * the 20ms RMS audio energy envelope, snapping phrase boundaries to real pauses
 * and local RMS energy valleys while preserving silent gaps (> 0.45s).
 */
export function alignScriptLinesToAudioEnvelope(
  lines: string[],
  segments: Array<{ startTime: number; endTime: number }>,
  energyCurve?: AudioEnergyCurve | null
): CaptionCue[] {
  const cleanedLines = (lines || []).map((l) => l.trim()).filter(Boolean);
  if (cleanedLines.length === 0) return [];

  const validSegments = (segments || [])
    .filter(
      (s) =>
        s &&
        Number.isFinite(s.startTime) &&
        Number.isFinite(s.endTime) &&
        s.endTime > s.startTime
    )
    .map((s) => ({
      startTime: Math.max(0, Number(s.startTime)),
      endTime: Math.max(Number(s.startTime) + 0.15, Number(s.endTime)),
    }))
    .sort((a, b) => a.startTime - b.startTime);

  if (validSegments.length === 0) {
    return splitScriptIntoCaptionCues(cleanedLines.join('\n'), 0, 2.0, 8);
  }

  // Exact 1-to-1 match when line count matches detected spoken segments
  if (cleanedLines.length === validSegments.length) {
    return closeShortCaptionGaps(
      cleanedLines.map((text, i) => ({
        startTime: Number(validSegments[i].startTime.toFixed(2)),
        endTime: Number(validSegments[i].endTime.toFixed(2)),
        text,
      })),
      0.45,
      0.25
    );
  }

  // Single line covers active span
  if (cleanedLines.length === 1) {
    return [
      {
        startTime: Number(validSegments[0].startTime.toFixed(2)),
        endTime: Number(validSegments[validSegments.length - 1].endTime.toFixed(2)),
        text: cleanedLines[0],
      },
    ];
  }

  const hasCurve = Boolean(
    energyCurve &&
      Array.isArray(energyCurve.rms) &&
      energyCurve.rms.length >= 4 &&
      Number.isFinite(energyCurve.dt) &&
      energyCurve.dt > 0
  );

  // Build weighted speech samples strictly inside validSegments (skipping silence gaps)
  const sampleTimes: number[] = [];
  const cumWeights: number[] = [];
  const sampleSegIdx: number[] = [];
  let totalSpeechWeight = 0;

  if (hasCurve && energyCurve) {
    const dt = energyCurve.dt;
    const baseOffset = Number.isFinite(energyCurve.startOffset) ? energyCurve.startOffset : 0;
    const thresh = Math.max(0.002, energyCurve.threshold || 0.005);

    validSegments.forEach((seg, sIdx) => {
      const startIdx = clamp(
        Math.floor((seg.startTime - baseOffset) / dt),
        0,
        energyCurve.rms.length - 1
      );
      const endIdx = clamp(
        Math.ceil((seg.endTime - baseOffset) / dt),
        startIdx,
        energyCurve.rms.length - 1
      );
      for (let i = startIdx; i <= endIdx; i++) {
        const t = clamp(baseOffset + i * dt, seg.startTime, seg.endTime);
        const rmsVal = Math.max(0, Number(energyCurve.rms[i]) || 0);
        // Blend baseline time progression with active speech energy so pauses advance slowly
        // while spoken syllables drive proportional progress
        const activeBoost = rmsVal >= thresh * 0.65 ? Math.min(2.5, rmsVal / thresh) : 0.08;
        const w = (0.35 + 0.65 * activeBoost) * dt;
        totalSpeechWeight += w;
        sampleTimes.push(t);
        cumWeights.push(totalSpeechWeight);
        sampleSegIdx.push(sIdx);
      }
    });
  }

  // When no RMS curve is provided, build uniform samples inside validSegments so pause snapping still works
  if (sampleTimes.length < 2 || totalSpeechWeight <= 0.01) {
    sampleTimes.length = 0;
    cumWeights.length = 0;
    sampleSegIdx.length = 0;
    totalSpeechWeight = 0;
    const step = 0.05;
    validSegments.forEach((seg, sIdx) => {
      const segDur = Math.max(step, seg.endTime - seg.startTime);
      const count = Math.max(2, Math.ceil(segDur / step));
      const dtLocal = segDur / count;
      for (let i = 0; i <= count; i++) {
        const t = clamp(seg.startTime + i * dtLocal, seg.startTime, seg.endTime);
        totalSpeechWeight += dtLocal;
        sampleTimes.push(t);
        cumWeights.push(totalSpeechWeight);
        sampleSegIdx.push(sIdx);
      }
    });
  }

  const findSampleAtWeight = (targetW: number): number => {
    const clampedW = clamp(targetW, 0, totalSpeechWeight);
    let lo = 0;
    let hi = cumWeights.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumWeights[mid] < clampedW) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const snapSplitToEnergyValley = (sampleIdx: number, minTime: number, maxTime: number): number => {
    if (!hasCurve || !energyCurve) return sampleTimes[sampleIdx];
    const targetTime = sampleTimes[sampleIdx];
    const segIdx = sampleSegIdx[sampleIdx];
    const seg = validSegments[segIdx];
    const windowSec = 0.28;
    const winStart = Math.max(minTime, seg.startTime + 0.12, targetTime - windowSec);
    const winEnd = Math.min(maxTime, seg.endTime - 0.12, targetTime + windowSec);
    if (winEnd <= winStart) return clamp(targetTime, minTime, maxTime);

    const dt = energyCurve.dt;
    const baseOffset = Number.isFinite(energyCurve.startOffset) ? energyCurve.startOffset : 0;
    const iMin = clamp(Math.floor((winStart - baseOffset) / dt), 0, energyCurve.rms.length - 1);
    const iMax = clamp(Math.ceil((winEnd - baseOffset) / dt), iMin, energyCurve.rms.length - 1);
    const peakLocal = Math.max(
      0.005,
      ...energyCurve.rms.slice(iMin, iMax + 1).map((v) => Math.max(0, v))
    );

    let bestTime = clamp(targetTime, winStart, winEnd);
    let bestScore = Number.POSITIVE_INFINITY;
    for (let i = iMin; i <= iMax; i++) {
      const t = baseOffset + i * dt;
      const distPenalty = (Math.abs(t - targetTime) / windowSec) * 0.28 * peakLocal;
      const score = Math.max(0, energyCurve.rms[i]) + distPenalty;
      if (score < bestScore) {
        bestScore = score;
        bestTime = t;
      }
    }
    return clamp(bestTime, minTime, maxTime);
  };

  const weights = cleanedLines.map(computeCueReadingWeight);
  const totalTextWeight = weights.reduce((a, b) => a + b, 0);

  // Compute exact segment boundary positions along cumulative weight axis so we snap to real pauses
  const segBoundaries: Array<{ segEndTime: number; nextSegStartTime: number; gap: number; weightAtEnd: number }> = [];
  for (let i = 0; i < sampleSegIdx.length - 1; i++) {
    if (sampleSegIdx[i] !== sampleSegIdx[i + 1]) {
      const prevSeg = validSegments[sampleSegIdx[i]];
      const nextSeg = validSegments[sampleSegIdx[i + 1]];
      segBoundaries.push({
        segEndTime: prevSeg.endTime,
        nextSegStartTime: nextSeg.startTime,
        gap: nextSeg.startTime - prevSeg.endTime,
        weightAtEnd: cumWeights[i],
      });
    }
  }

  // Exact DP (Viterbi) pause-aware forced alignment when segment count >= line count
  if (validSegments.length >= cleanedLines.length && validSegments.length <= 180) {
    const N = cleanedLines.length;
    const M = validSegments.length;
    const segDurs = validSegments.map((s) => Math.max(0.15, s.endTime - s.startTime));
    const totalSegDur = segDurs.reduce((a, b) => a + b, 0);
    const cumSegDur: number[] = [0];
    for (let j = 0; j < M; j++) cumSegDur.push(cumSegDur[j] + segDurs[j]);

    const INF = 1e15;
    // dp[i][j] = min cost aligning first i lines to first j segments
    const dp: number[][] = Array.from({ length: N + 1 }, () => new Array(M + 1).fill(INF));
    const prevIdx: number[][] = Array.from({ length: N + 1 }, () => new Array(M + 1).fill(0));
    dp[0][0] = 0;

    for (let i = 1; i <= N; i++) {
      const targetFrac = weights[i - 1] / totalTextWeight;
      const lineEndsSentence = /[.!?۔।؟！。]$/.test(cleanedLines[i - 1]);
      for (let j = i; j <= M - (N - i); j++) {
        for (let k = i - 1; k < j; k++) {
          if (dp[i - 1][k] >= INF) continue;
          const groupDur = cumSegDur[j] - cumSegDur[k];
          const groupFrac = groupDur / Math.max(0.01, totalSegDur);
          const relErr = (groupFrac - targetFrac) / Math.max(targetFrac, 0.04);
          let cost = dp[i - 1][k] + relErr * relErr;
          // Reward placing sentence endings right before a real silence pause
          if (lineEndsSentence && j < M) {
            const gapAfter = validSegments[j].startTime - validSegments[j - 1].endTime;
            if (gapAfter >= 0.3) {
              cost -= Math.min(0.45, gapAfter * 0.35);
            }
          }
          // Slightly penalize splitting across a huge silence pause inside a single caption line
          for (let g = k + 1; g < j; g++) {
            const innerGap = validSegments[g].startTime - validSegments[g - 1].endTime;
            if (innerGap > 0.75) {
              cost += Math.min(0.8, (innerGap - 0.75) * 0.65);
            }
          }
          if (cost < dp[i][j]) {
            dp[i][j] = cost;
            prevIdx[i][j] = k;
          }
        }
      }
    }

    if (dp[N][M] < INF) {
      const groups: Array<{ startIdx: number; endIdx: number }> = new Array(N);
      let curJ = M;
      for (let i = N; i >= 1; i--) {
        const k = prevIdx[i][curJ];
        groups[i - 1] = { startIdx: k, endIdx: curJ - 1 };
        curJ = k;
      }
      const dpCues: CaptionCue[] = groups.map((g, i) => {
        const startTime = Number(validSegments[g.startIdx].startTime.toFixed(2));
        const endTime = Number(
          Math.max(startTime + 0.2, validSegments[g.endIdx].endTime).toFixed(2)
        );
        return { startTime, endTime, text: cleanedLines[i] };
      });
      return closeShortCaptionGaps(dpCues, 0.45, 0.2);
    }
  }

  // First determine split boundaries (N - 1 internal boundaries between N lines)
  const usedPauseBoundarySet = new Set<number>();
  const splitStartTimes: number[] = [validSegments[0].startTime];
  const splitEndTimes: number[] = [];

  let accTextW = 0;
  for (let i = 0; i < cleanedLines.length - 1; i++) {
    accTextW += weights[i];
    const targetSpeechW = (accTextW / totalTextWeight) * totalSpeechWeight;
    const minPrevEnd = Math.max(splitStartTimes[i] + 0.28, validSegments[0].startTime + 0.28);
    const remainingMin = (cleanedLines.length - 1 - i) * 0.28;
    const maxAllowedEnd = Math.max(
      minPrevEnd,
      validSegments[validSegments.length - 1].endTime - remainingMin
    );

    // Prefer snapping to a nearby real silence pause (> 0.26s) within the proportional weight window
    let snappedBoundaryIdx = -1;
    let bestPauseDist = Number.POSITIVE_INFINITY;
    const lineEndsSentence = /[.!?۔।؟！。]$/.test(cleanedLines[i]);
    const maxPauseSnapWeight = Math.max(
      totalSpeechWeight * 0.09,
      ((weights[i] + weights[i + 1]) * 0.5 / totalTextWeight) *
        totalSpeechWeight *
        (lineEndsSentence ? 0.62 : 0.48)
    );

    for (let bIdx = 0; bIdx < segBoundaries.length; bIdx++) {
      if (usedPauseBoundarySet.has(bIdx)) continue;
      const b = segBoundaries[bIdx];
      if (b.gap <= 0.26) continue;
      if (b.segEndTime < minPrevEnd || b.nextSegStartTime > maxAllowedEnd + 0.05) continue;
      const dist = Math.abs(b.weightAtEnd - targetSpeechW);
      if (dist <= maxPauseSnapWeight && dist < bestPauseDist) {
        bestPauseDist = dist;
        snappedBoundaryIdx = bIdx;
      }
    }

    if (snappedBoundaryIdx >= 0) {
      const snappedBoundary = segBoundaries[snappedBoundaryIdx];
      usedPauseBoundarySet.add(snappedBoundaryIdx);
      splitEndTimes.push(snappedBoundary.segEndTime);
      splitStartTimes.push(snappedBoundary.nextSegStartTime);
    } else {
      const sIdx = findSampleAtWeight(targetSpeechW);
      const splitTime = snapSplitToEnergyValley(sIdx, minPrevEnd, maxAllowedEnd);
      splitEndTimes.push(splitTime);
      splitStartTimes.push(splitTime);
    }
  }
  splitEndTimes.push(validSegments[validSegments.length - 1].endTime);

  const cues: CaptionCue[] = cleanedLines.map((text, idx) => {
    const startTime = Number(splitStartTimes[idx].toFixed(2));
    const nextRawStart =
      idx < cleanedLines.length - 1 ? Number(splitStartTimes[idx + 1].toFixed(2)) : Number.POSITIVE_INFINITY;
    const targetEnd = Number(Math.max(startTime + 0.18, splitEndTimes[idx]).toFixed(2));
    const endTime = Number(
      Math.max(startTime + 0.16, Math.min(nextRawStart, targetEnd)).toFixed(2)
    );
    return { startTime, endTime, text };
  });

  return closeShortCaptionGaps(cues, 0.45, 0.18);
}

/** Shifts all caption cues forward/backward by deltaSeconds (e.g., -0.1s or +0.25s nudge). */
export function shiftCaptionCues(cues: CaptionCue[], deltaSeconds: number): CaptionCue[] {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds === 0) return cues;
  return cues.map((cue) => {
    const duration = Math.max(0.2, cue.endTime - cue.startTime);
    const nextStart = Math.max(0, Number((cue.startTime + deltaSeconds).toFixed(2)));
    const nextEnd = Number((nextStart + duration).toFixed(2));
    return { ...cue, startTime: nextStart, endTime: nextEnd };
  });
}

/** Cleans whitespace, punctuation spacing, and smart-capitalizes Latin sentence starts. */
export function autoCleanCaptionText(text: string): string {
  if (!text) return '';
  let out = text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,.;:!?])(?=[^\s\d,.;:!?'")\]])/g, '$1 ')
    .replace(/\bi\b/g, 'I')
    .trim();

  // Capitalize first Latin letter of sentence/line while leaving Urdu/Arabic/Hindi untouched
  out = out.replace(/(^|[.!?]\s+|\n)([a-z])/g, (_, prefix: string, ch: string) => prefix + ch.toUpperCase());
  return out;
}

/** Performs case-insensitive or case-sensitive literal Find & Replace inside caption text. */
export function replaceCaptionText(
  text: string,
  find: string,
  replaceWith: string,
  matchCase = false
): { text: string; count: number } {
  if (!find) return { text, count: 0 };
  const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escaped, matchCase ? 'g' : 'gi');
  let count = 0;
  const next = text.replace(re, () => {
    count += 1;
    return replaceWith;
  });
  return { text: next, count };
}

/** Merges two adjacent caption cues into a single combined cue preserving full time span. */
export function mergeAdjacentCaptionCues(a: CaptionCue, b: CaptionCue): CaptionCue {
  const first = a.startTime <= b.startTime ? a : b;
  const second = a.startTime <= b.startTime ? b : a;
  return {
    startTime: Number(Math.max(0, first.startTime).toFixed(2)),
    endTime: Number(Math.max(first.startTime + 0.25, second.endTime).toFixed(2)),
    text: `${first.text.trim()} ${second.text.trim()}`.replace(/\s+/g, ' ').trim(),
  };
}

/** Splits a caption cue proportionally at the middle word boundary using syllable weights. */
export function splitCaptionCueInHalf(cue: CaptionCue): [CaptionCue, CaptionCue] | null {
  const words = cue.text.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  const midWordIdx = Math.ceil(words.length / 2);
  const leftText = words.slice(0, midWordIdx).join(' ');
  const rightText = words.slice(midWordIdx).join(' ');
  const wL = computeCueReadingWeight(leftText);
  const wR = computeCueReadingWeight(rightText);
  const dur = Math.max(0.4, cue.endTime - cue.startTime);
  const splitPoint = Number((cue.startTime + dur * (wL / Math.max(0.1, wL + wR))).toFixed(2));
  return [
    { startTime: Number(cue.startTime.toFixed(2)), endTime: splitPoint, text: leftText },
    { startTime: splitPoint, endTime: Number(cue.endTime.toFixed(2)), text: rightText },
  ];
}


