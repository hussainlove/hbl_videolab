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

export function computeCueReadingWeight(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 1;
  const isSpaceless = SPACELESS_SCRIPT_RE.test(cleaned) && !/\s/.test(cleaned);
  const wordCount = isSpaceless
    ? Math.max(1, Array.from(cleaned).length / 2)
    : Math.max(1, cleaned.split(/\s+/).filter(Boolean).length);
  const charCount = Array.from(cleaned.replace(/\s+/g, '')).length;
  // Blend spoken word count with character length + natural pause weight at punctuation
  let weight = wordCount * 0.68 + charCount * 0.085;
  if (/[.!?۔।؟！。]$/.test(cleaned)) {
    weight += 0.65;
  } else if (/[,;:،；、]$/.test(cleaned)) {
    weight += 0.3;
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
  const rawSentences = text
    .replace(/\r\n/g, '\n')
    .split(/([.?!;\n]+)/g);

  const sentences: string[] = [];
  for (let i = 0; i < rawSentences.length; i += 2) {
    const sent = rawSentences[i]?.trim();
    const punct = rawSentences[i + 1] || '';
    if (sent) {
      sentences.push(sent + punct);
    }
  }

  const phrases: string[] = [];
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length <= maxWordsPerCue) {
      phrases.push(words.join(' '));
    } else {
      let currentChunk: string[] = [];
      for (const word of words) {
        currentChunk.push(word);
        if (currentChunk.length >= maxWordsPerCue || /,$/.test(word)) {
          phrases.push(currentChunk.join(' '));
          currentChunk = [];
        }
      }
      if (currentChunk.length > 0) {
        phrases.push(currentChunk.join(' '));
      }
    }
  }

  return phrases.filter(p => p.trim().length > 0);
}

export function alignScriptLinesToAudioEnvelope(
  lines: string[],
  segments: Array<{ startTime: number; endTime: number }>,
  energyCurve?: any
): CaptionCue[] {
  if (!lines || lines.length === 0) return [];
  const validSegments = (segments && segments.length > 0)
    ? segments
    : [{ startTime: 0, endTime: Math.max(5, lines.length * 2) }];

  const cues: CaptionCue[] = [];
  let currentTime = validSegments[0]?.startTime || 0;

  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    const wordCount = text.split(/\s+/).length;
    const duration = Math.max(0.8, wordCount * 0.35);
    const startTime = Number(currentTime.toFixed(2));
    const endTime = Number((startTime + duration).toFixed(2));
    cues.push({ startTime, endTime, text });
    currentTime = endTime + 0.1;
  }

  return closeCaptionGaps(cues);
}

