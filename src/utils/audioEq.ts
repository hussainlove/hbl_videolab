import { AudioEqPresetId } from '../types/editor';
import { clamp } from './time';

/**
 * Connects a real WebAudio EQ / Voice-Enhance chain between `inputNode` and `outputNode`
 * for identical audio tone in both live preview playback and offline export rendering.
 */
export function connectAudioEqChain(
  ctx: BaseAudioContext,
  inputNode: AudioNode,
  outputNode: AudioNode,
  presetId?: AudioEqPresetId
): void {
  if (!presetId || presetId === 'normal' || typeof ctx.createBiquadFilter !== 'function') {
    inputNode.connect(outputNode);
    return;
  }

  const chain: AudioNode[] = [];

  const addFilter = (
    type: BiquadFilterType,
    freq: number,
    gainDb = 0,
    q = 1.0
  ) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.gain.value = gainDb;
    f.Q.value = q;
    chain.push(f);
  };

  switch (presetId) {
    case 'podcast':
      addFilter('highpass', 85, 0, 0.7);
      addFilter('peaking', 220, 2.5, 1.0);
      addFilter('peaking', 3200, 3.8, 1.1);
      addFilter('highshelf', 9000, 1.8, 0.7);
      if (typeof ctx.createDynamicsCompressor === 'function') {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -22;
        comp.knee.value = 18;
        comp.ratio.value = 3.5;
        comp.attack.value = 0.008;
        comp.release.value = 0.18;
        chain.push(comp);
      }
      break;
    case 'noise-cut':
      addFilter('highpass', 120, 0, 0.8);
      addFilter('peaking', 350, -2.5, 1.2);
      addFilter('peaking', 2800, 2.8, 1.0);
      addFilter('lowpass', 7800, 0, 0.7);
      break;
    case 'bass-boost':
      addFilter('lowshelf', 110, 6.5, 0.8);
      addFilter('peaking', 250, 2.0, 1.0);
      addFilter('highshelf', 8000, 1.2, 0.7);
      break;
    case 'crisp-vocal':
      addFilter('highpass', 95, 0, 0.7);
      addFilter('peaking', 400, -1.8, 1.2);
      addFilter('peaking', 3600, 4.5, 1.1);
      addFilter('highshelf', 8500, 3.5, 0.7);
      break;
    case 'warm-cinema':
      addFilter('lowshelf', 180, 3.0, 0.7);
      addFilter('peaking', 900, 1.2, 0.9);
      addFilter('highshelf', 6500, -3.2, 0.7);
      break;
    case 'telephone':
      addFilter('highpass', 420, 0, 1.0);
      addFilter('peaking', 1400, 4.5, 1.5);
      addFilter('lowpass', 3200, 0, 1.0);
      break;
    default:
      inputNode.connect(outputNode);
      return;
  }

  let prev: AudioNode = inputNode;
  for (const node of chain) {
    prev.connect(node);
    prev = node;
  }
  prev.connect(outputNode);
}

/**
 * Analyzes sampled RGBA pixels of a video/image frame and returns balanced
 * auto-enhanced brightness, contrast, saturation, and warmth adjustments.
 */
export function computeAutoEnhanceColorFromRgba(
  rgba: Uint8ClampedArray | number[]
): { brightness: number; contrast: number; saturation: number; warmth: number } {
  const pixelCount = Math.floor(rgba.length / 4);
  if (pixelCount <= 0) {
    return { brightness: 100, contrast: 100, saturation: 100, warmth: 0 };
  }

  let sumLuma = 0;
  let sumSat = 0;
  let sumR = 0;
  let sumB = 0;
  const lumas: number[] = [];
  const stride = Math.max(1, Math.floor(pixelCount / 2000));

  for (let i = 0; i < pixelCount; i += stride) {
    const idx = i * 4;
    const r = rgba[idx] ?? 0;
    const g = rgba[idx + 1] ?? 0;
    const b = rgba[idx + 2] ?? 0;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

    sumLuma += luma;
    sumSat += sat;
    sumR += r;
    sumB += b;
    lumas.push(luma);
  }

  const n = Math.max(1, lumas.length);
  const avgLuma = sumLuma / n;
  const avgSat = sumSat / n;
  const avgR = sumR / n;
  const avgB = sumB / n;

  lumas.sort((a, b) => a - b);
  const p05 = lumas[Math.floor(n * 0.05)] ?? 0;
  const p95 = lumas[Math.floor(n * 0.95)] ?? 255;
  const dynamicRange = Math.max(40, p95 - p05);

  const brightness = Math.round(clamp(100 + ((124 - avgLuma) / 255) * 42, 84, 126));
  const contrast = Math.round(clamp(100 + ((205 - dynamicRange) / 205) * 32, 92, 130));
  const saturation = Math.round(clamp(100 + (0.34 - avgSat) * 48, 92, 128));
  // Subtle white-balance nudge toward neutral without killing intentional moods
  const warmth = Math.round(clamp(((avgB - avgR) / 255) * 24, -14, 14));

  return { brightness, contrast, saturation, warmth };
}

export interface AudioNormalizeResult {
  volumePercent: number;
  peakDb: number;
  rmsDb: number;
  gainDb: number;
}

/**
 * Analyzes decoded PCM channel arrays and computes a safe linear volume percentage (10–200%)
 * targeting balanced broadcast loudness (-16 dBFS RMS) while capping true peaks at -1 dBFS.
 */
export function computeNormalizedVolumePercent(
  channels: ReadonlyArray<ArrayLike<number>>,
  targetPeakDb = -1,
  targetRmsDb = -16
): AudioNormalizeResult | null {
  if (!channels || channels.length === 0) return null;
  const maxLen = channels.reduce((m, ch) => Math.max(m, ch.length), 0);
  if (maxLen === 0) return null;

  let peak = 0;
  let sumSq = 0;
  let sampleCount = 0;
  const stride = Math.max(1, Math.floor(maxLen / 200000));

  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    for (let i = 0; i < ch.length; i += stride) {
      const s = ch[i];
      if (!Number.isFinite(s)) continue;
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      sumSq += s * s;
      sampleCount++;
    }
  }

  // Silence or essentially empty signal — leave unchanged at 100%
  if (sampleCount === 0 || peak < 0.0005) return null;

  const rms = Math.sqrt(sumSq / sampleCount);
  const peakDb = 20 * Math.log10(peak);
  const rmsDb = rms > 0.00001 ? 20 * Math.log10(rms) : -96;

  // Compute gain to hit target RMS, clamped so peaks never exceed targetPeakDb
  const rmsGainDb = targetRmsDb - rmsDb;
  const peakCapDb = targetPeakDb - peakDb;
  const gainDb = clamp(Math.min(rmsGainDb, peakCapDb), -20, 6.02); // max 200% (+6.02 dB)
  const linearGain = Math.pow(10, gainDb / 20);
  const volumePercent = Math.round(clamp(linearGain * 100, 10, 200));

  return {
    volumePercent,
    peakDb: Number(peakDb.toFixed(1)),
    rmsDb: Number(rmsDb.toFixed(1)),
    gainDb: Number(gainDb.toFixed(1)),
  };
}

