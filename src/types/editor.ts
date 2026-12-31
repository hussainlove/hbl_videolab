export type MediaType = 'video' | 'image' | 'audio' | 'motion' | 'compound';

export type TrackKind = 'T' | 'V' | 'A';

export type TrackId = string;

export interface TrackControlState {
  locked: boolean;
  hidden: boolean;
  muted?: boolean;
  solo?: boolean;
}

export type TrackSettingsMap = Record<string, TrackControlState>;

export const DEFAULT_TRACK_SETTINGS: TrackSettingsMap = {
  T1: { locked: false, hidden: false },
  V1: { locked: false, hidden: false },
  A1: { locked: false, hidden: false },
};

export function getTrackKind(trackId: string): TrackKind {
  const prefix = trackId.charAt(0).toUpperCase();
  if (prefix === 'T') return 'T';
  if (prefix === 'A') return 'A';
  return 'V';
}

export function getTrackIndex(trackId: string): number {
  const match = /\d+$/.exec(trackId);
  if (!match) return 1;
  const parsed = parseInt(match[0], 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
}

export function makeTrackId(kind: TrackKind, index: number): TrackId {
  return `${kind}${Math.max(1, Math.round(index))}`;
}

export function isTitleTrack(trackId: string): boolean {
  return getTrackKind(trackId) === 'T';
}

export function isVisualTrack(trackId: string): boolean {
  return getTrackKind(trackId) === 'V';
}

export function isAudioTrack(trackId: string): boolean {
  return getTrackKind(trackId) === 'A';
}

export function isRenderablePayloadClip(clip: { track: string }): boolean {
  return !isAudioTrack(clip.track);
}

export function isVisualPayloadClip(clip: {
  track: string;
  textConfig?: unknown;
  stickerConfig?: unknown;
  overlayLayerConfig?: unknown;
}): boolean {
  return (
    !isAudioTrack(clip.track) &&
    !clip.textConfig &&
    !clip.stickerConfig &&
    !clip.overlayLayerConfig
  );
}

export function isOverlayLayerClip(clip: {
  track: string;
  overlayLayerConfig?: unknown;
}): boolean {
  return !isAudioTrack(clip.track) && Boolean(clip.overlayLayerConfig);
}

export function isTextPayloadClip(clip: {
  track: string;
  textConfig?: unknown;
}): boolean {
  return !isAudioTrack(clip.track) && Boolean(clip.textConfig);
}

export function isStickerPayloadClip(clip: {
  track: string;
  stickerConfig?: unknown;
}): boolean {
  return !isAudioTrack(clip.track) && Boolean(clip.stickerConfig);
}

export function getTrackControl(
  settings: TrackSettingsMap | undefined,
  trackId: string
): TrackControlState {
  const entry = settings?.[trackId];
  return entry
    ? {
        locked: Boolean(entry.locked),
        hidden: Boolean(entry.hidden),
        muted: Boolean(entry.muted),
        solo: Boolean(entry.solo),
      }
    : { locked: false, hidden: false, muted: false, solo: false };
}

export interface OrderedTrackInfo {
  id: TrackId;
  kind: TrackKind;
  index: number;
  code: string;
  name: string;
  label: string;
}

export type TrackDescriptor = OrderedTrackInfo;

function buildTrackDescriptor(kind: TrackKind, index: number): OrderedTrackInfo {
  const id = makeTrackId(kind, index);
  const name = kind === 'T' ? 'Titles' : kind === 'V' ? 'Visual' : 'Audio';
  return {
    id,
    kind,
    index,
    code: id,
    name,
    label: `${id} · ${name}`,
  };
}

export function getOrderedTracks(
  clips: Array<{ track: string }>,
  extraTrackIds: string[] = [],
  trackSettings?: TrackSettingsMap,
  trackOrder?: TrackId[]
): OrderedTrackInfo[] {
  const maxByKind: Record<TrackKind, number> = { T: 1, V: 1, A: 1 };
  const register = (trackId: string) => {
    if (!trackId) return;
    const kind = getTrackKind(trackId);
    const idx = getTrackIndex(trackId);
    if (idx > maxByKind[kind]) maxByKind[kind] = idx;
  };

  for (const c of clips) register(c.track);
  for (const id of extraTrackIds) register(id);
  if (trackSettings) {
    for (const id of Object.keys(trackSettings)) register(id);
  }
  if (trackOrder) {
    for (const id of trackOrder) register(id);
  }

  const defaultRenderable: OrderedTrackInfo[] = [];
  for (let i = maxByKind.T; i >= 1; i--) {
    defaultRenderable.push(buildTrackDescriptor('T', i));
  }
  for (let i = maxByKind.V; i >= 1; i--) {
    defaultRenderable.push(buildTrackDescriptor('V', i));
  }

  const defaultAudio: OrderedTrackInfo[] = [];
  for (let i = 1; i <= maxByKind.A; i++) {
    defaultAudio.push(buildTrackDescriptor('A', i));
  }

  if (!trackOrder || trackOrder.length === 0) {
    return [...defaultRenderable, ...defaultAudio];
  }

  const byId = new Map<string, OrderedTrackInfo>();
  for (const t of defaultRenderable) byId.set(t.id, t);
  for (const t of defaultAudio) byId.set(t.id, t);

  const orderedRenderable: OrderedTrackInfo[] = [];
  const orderedAudio: OrderedTrackInfo[] = [];
  const placed = new Set<string>();

  for (const id of trackOrder) {
    const desc = byId.get(id);
    if (!desc || placed.has(id)) continue;
    placed.add(id);
    if (desc.kind === 'A') orderedAudio.push(desc);
    else orderedRenderable.push(desc);
  }

  // Insert any newly discovered renderable tracks cleanly (new V2+/T2+ sit near top of their kind or top overlay)
  for (const desc of defaultRenderable) {
    if (placed.has(desc.id)) continue;
    placed.add(desc.id);
    if (desc.index > 1) {
      orderedRenderable.unshift(desc);
    } else {
      orderedRenderable.push(desc);
    }
  }

  for (const desc of defaultAudio) {
    if (placed.has(desc.id)) continue;
    placed.add(desc.id);
    orderedAudio.push(desc);
  }

  return [...orderedRenderable, ...orderedAudio];
}

export function moveTrackInOrder(
  orderedTrackIds: TrackId[],
  trackId: TrackId,
  target: 'up' | 'down' | number
): TrackId[] {
  const isAudio = isAudioTrack(trackId);
  const renderable = orderedTrackIds.filter((id) => !isAudioTrack(id));
  const audio = orderedTrackIds.filter((id) => isAudioTrack(id));
  const list = isAudio ? [...audio] : [...renderable];
  const fromIdx = list.indexOf(trackId);
  if (fromIdx === -1) return orderedTrackIds;

  let toIdx = fromIdx;
  if (target === 'up') {
    toIdx = Math.max(0, fromIdx - 1);
  } else if (target === 'down') {
    toIdx = Math.min(list.length - 1, fromIdx + 1);
  } else {
    toIdx = Math.max(0, Math.min(list.length - 1, Math.round(target)));
  }

  if (toIdx === fromIdx) return orderedTrackIds;
  const [removed] = list.splice(fromIdx, 1);
  list.splice(toIdx, 0, removed);

  return isAudio ? [...renderable, ...list] : [...list, ...audio];
}

/**
 * Returns draw priority rank (higher = foreground overlay drawn on top).
 * When `trackOrder` is supplied (top row = index 0 = top overlay), respects exact custom track order.
 */
export function getTrackLayerRank(trackId: TrackId, trackOrder?: TrackId[]): number {
  if (trackOrder && trackOrder.length > 0) {
    const renderable = trackOrder.filter((id) => !isAudioTrack(id));
    const idx = renderable.indexOf(trackId);
    if (idx !== -1) {
      return (renderable.length - idx) * 1000;
    }
  }
  return (isTitleTrack(trackId) ? 10000 : 0) + getTrackIndex(trackId);
}

export function findOrExpandTrackForSpan(
  clips: Array<{ track: string; startTime: number; duration: number }>,
  kind: TrackKind,
  startTime: number,
  duration: number,
  trackSettings?: TrackSettingsMap,
  preferredTrackId?: string,
  extraTrackIds: string[] = []
): TrackId {
  let maxIndex = 1;
  const checkIndex = (id: string) => {
    if (getTrackKind(id) === kind) {
      maxIndex = Math.max(maxIndex, getTrackIndex(id));
    }
  };
  for (const c of clips) checkIndex(c.track);
  for (const id of extraTrackIds) checkIndex(id);
  if (trackSettings) {
    for (const id of Object.keys(trackSettings)) checkIndex(id);
  }
  if (preferredTrackId) checkIndex(preferredTrackId);

  const endTime = startTime + Math.max(0.05, duration);
  const hasOverlapOnTrack = (candidateId: string): boolean =>
    clips.some((c) => {
      if (c.track !== candidateId) return false;
      const cEnd = c.startTime + c.duration;
      return startTime < cEnd - 0.02 && c.startTime < endTime - 0.02;
    });

  const candidates: number[] = [];
  if (preferredTrackId && getTrackKind(preferredTrackId) === kind) {
    candidates.push(getTrackIndex(preferredTrackId));
  }
  for (let i = 1; i <= maxIndex; i++) {
    if (!candidates.includes(i)) candidates.push(i);
  }

  for (const idx of candidates) {
    const id = makeTrackId(kind, idx);
    if (getTrackControl(trackSettings, id).locked) continue;
    if (!hasOverlapOnTrack(id)) {
      return id;
    }
  }

  return makeTrackId(kind, maxIndex + 1);
}

export function getExpectedTrackKindForAsset(
  assetType: MediaType,
  asset?: Pick<MediaAsset, 'compoundChildren'>
): TrackKind {
  if (assetType === 'audio') return 'A';
  if (
    assetType === 'compound' &&
    asset?.compoundChildren &&
    asset.compoundChildren.length > 0 &&
    asset.compoundChildren.every((child) => isAudioTrack(child.track))
  ) {
    return 'A';
  }
  return 'V';
}

export function getExpectedTrackKindForClip(clip: {
  track: string;
  textConfig?: unknown;
  stickerConfig?: unknown;
}): TrackKind {
  if (isAudioTrack(clip.track)) return 'A';
  if (clip.textConfig || clip.stickerConfig) return 'T';
  return 'V';
}

export function resolveCompatiblePreferredTrack(
  expectedKind: TrackKind,
  preferredTrackId?: TrackId
): TrackId | undefined {
  if (!preferredTrackId) return undefined;
  return getTrackKind(preferredTrackId) === expectedKind ? preferredTrackId : undefined;
}

export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:5';

export type KenBurnsPreset =
  | 'none'
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right'
  | 'pan-zoom';

export type FilterPreset =
  | 'neutral'
  | 'warm-film'
  | 'cool-slate'
  | 'mono-contrast'
  | 'vivid'
  | 'clarendon'
  | 'juno'
  | 'lark'
  | 'gingham'
  | 'valencia'
  | 'nashville'
  | 'xpro2'
  | 'lofi'
  | 'toaster'
  | 'aden'
  | 'reyes'
  | 'ludwig'
  | 'perpetua'
  | 'slumber'
  | 'kodak-portra'
  | 'fuji-velvia'
  | 'teal-orange-lut'
  | 'golden-hour'
  | 'cyberpunk-lut'
  | 'moonlight'
  | 'matte-fade'
  | 'bleach-bypass'
  | 'sepia-antique'
  | 'mocha-espresso'
  | 'rose-pastel'
  | 'emerald-cine'
  | '4k-ultra'
  | '4k-cinema'
  | '8k-hyper'
  | '8k-crystal'
  | 'hdr-pro'
  | 'hdr-vivid'
  | 'hdr-soft'
  | 'hdr-max'
  | 'dolby-cine'
  | 'imax-grade'
  | 'crystal-clear'
  | 'studio-pro'
  | 'portrait-hd'
  | 'lowlight-boost'
  | 'documentary-hd'
  | 'sunset-hdr'
  | 'dark-luxury'
  | 'ultra-noir';

export type TextFontFamily = string;

export const BUILTIN_FONT_FAMILIES: string[] = [
  'Plus Jakarta Sans',
  'Outfit',
  'Syne',
  'Montserrat',
  'Poppins',
  'Bebas Neue',
  'Oswald',
  'Antonio',
  'Playfair Display',
  'Cormorant Garamond',
  'Lora',
  'JetBrains Mono',
];

export interface CustomFont {
  id: string;
  family: string;
  fileName: string;
}

export type TextAnimation = 'none' | 'fade' | 'slide-up' | 'scale';

export type TransitionType =
  | 'none'
  | 'dissolve'
  | 'dip-black'
  | 'slide-left'
  | 'slide-right'
  | 'slide-up'
  | 'slide-down'
  | 'wipe-left'
  | 'wipe-right'
  | 'wipe-up'
  | 'zoom-in'
  | 'zoom-out'
  | 'blur-dissolve'
  | 'flash-white'
  | 'iris-circle'
  | 'spin-zoom'
  | 'glitch-rgb'
  | 'film-burn';

export interface TransitionPreset {
  id: TransitionType;
  label: string;
  category: 'Basic' | 'Slide' | 'Wipe' | 'Zoom' | 'FX';
  description: string;
  builtIn?: boolean;
  defaultDuration: number;
}

export type VisualEffectPreset =
  | 'none'
  | 'neon-bloom'
  | 'cyber-glow'
  | 'golden-aura'
  | 'dream-halation'
  | 'prism-rgb'
  | 'duo-neon'
  | 'lens-flare'
  | 'light-leak'
  | 'soft-glow-pro'
  | 'aurora-prism'
  | 'gaussian-blur'
  | 'radial-blur'
  | 'tilt-shift'
  | 'motion-blur'
  | 'frosted-glass'
  | 'bokeh-blur'
  | 'spin-blur'
  | 'edge-blur'
  | 'mosaic'
  | 'mosaic-glass'
  | 'crystal-facets'
  | 'halftone-dots'
  | 'pixel-8bit'
  | 'led-matrix'
  | 'teal-orange'
  | 'vintage-sepia'
  | 'noir-cinema'
  | 'night-vision'
  | 'matrix-code'
  | 'thermal-cam'
  | 'vhs-glitch'
  | 'chromatic-shake'
  | 'tv-static'
  | 'quad-split'
  | 'kaleidoscope'
  | 'retro-scan'
  | 'cinema-grain'
  | 'mirror-kaleido'
  | 'sketch-ink'
  | 'pop-poster'
  | 'flash-strobe'
  | 'fisheye-vignette'
  | 'black-noise'
  | 'white-noise'
  | 'bw-dust-noise'
  | 'black-noise-dust'
  | 'frame-electro'
  | 'black-fade'
  | 'border'
  | 'outline'
  | 'golden-hour'
  | 'ice-frost'
  | 'sunset-glow'
  | 'cyberpunk-duo'
  | 'rain-drops'
  | 'snowfall-glow'
  | 'diamond-sparkle'
  | 'confetti-party'
  | 'light-rays'
  | 'rainbow-prism'
  | 'viral-vlog-pop'
  | 'y2k-dream-bloom'
  | 'velocity-flash'
  | 'rgb-beat-split'
  | 'dark-luxury-lut'
  | 'warm-retro-90s';

export type VisualEffectCategory = 'Glow' | 'Blur' | 'Mosaic' | 'Cinema' | 'Glitch' | 'Stylize';

export interface VisualEffectInfo {
  id: VisualEffectPreset;
  label: string;
  category: VisualEffectCategory;
  description: string;
  accent: string;
  defaultGlowColor: string;
  defaultGlowIntensity: number;
  builtIn?: boolean;
}

export const VISUAL_EFFECT_PRESETS: VisualEffectInfo[] = [
  {
    id: 'none',
    label: 'Clean',
    category: 'Glow',
    description: 'Original untouched frame',
    accent: '#94A3B8',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 0,
    builtIn: true,
  },
  // Glow & Light FX
  {
    id: 'neon-bloom',
    label: 'Neon Bloom',
    category: 'Glow',
    description: 'Luminous soft highlight glow & vivid pop',
    accent: '#38BDF8',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 55,
    builtIn: true,
  },
  {
    id: 'cyber-glow',
    label: 'Cyber Glow',
    category: 'Glow',
    description: 'Electric cyan & magenta neon edge aura',
    accent: '#EC4899',
    defaultGlowColor: '#A855F7',
    defaultGlowIntensity: 62,
    builtIn: true,
  },
  {
    id: 'golden-aura',
    label: 'Golden Aura',
    category: 'Glow',
    description: 'Warm amber sunlit halo & soft bloom',
    accent: '#F59E0B',
    defaultGlowColor: '#F59E0B',
    defaultGlowIntensity: 52,
    builtIn: false,
  },
  {
    id: 'dream-halation',
    label: 'Dream Halation',
    category: 'Glow',
    description: 'Soft rose-peach cinema film halation',
    accent: '#FB7185',
    defaultGlowColor: '#FB7185',
    defaultGlowIntensity: 48,
    builtIn: false,
  },
  {
    id: 'prism-rgb',
    label: 'Prism RGB Split',
    category: 'Glow',
    description: 'Luminous chromatic RGB edge shimmer',
    accent: '#22D3EE',
    defaultGlowColor: '#22D3EE',
    defaultGlowIntensity: 40,
    builtIn: false,
  },
  {
    id: 'duo-neon',
    label: 'Electric Duotone',
    category: 'Glow',
    description: 'Deep indigo & cyan neon stage wash',
    accent: '#6366F1',
    defaultGlowColor: '#6366F1',
    defaultGlowIntensity: 50,
    builtIn: false,
  },
  {
    id: 'lens-flare',
    label: 'Anamorphic Lens Flare',
    category: 'Glow',
    description: 'Cinema horizontal cyan optical streak & ring',
    accent: '#38BDF8',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 45,
    builtIn: false,
  },
  {
    id: 'light-leak',
    label: 'Warm Film Light Leak',
    category: 'Glow',
    description: 'Analog amber-crimson edge light burn sweep',
    accent: '#FB923C',
    defaultGlowColor: '#F59E0B',
    defaultGlowIntensity: 42,
    builtIn: false,
  },
  {
    id: 'soft-glow-pro',
    label: 'Orton Dream Glow',
    category: 'Glow',
    description: 'Soft-focus dreamy highlight diffusion glaze',
    accent: '#F9A8D4',
    defaultGlowColor: '#EC4899',
    defaultGlowIntensity: 38,
    builtIn: false,
  },
  {
    id: 'aurora-prism',
    label: 'Aurora Rainbow Glow',
    category: 'Glow',
    description: 'Iridescent cyan-violet-rose prism wash',
    accent: '#C084FC',
    defaultGlowColor: '#A855F7',
    defaultGlowIntensity: 54,
    builtIn: false,
  },
  // Famous Blur FX
  {
    id: 'gaussian-blur',
    label: 'Soft Gaussian Blur',
    category: 'Blur',
    description: 'Smooth optical defocus across entire frame',
    accent: '#60A5FA',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 0,
    builtIn: true,
  },
  {
    id: 'radial-blur',
    label: 'Radial Zoom Blur',
    category: 'Blur',
    description: 'Dynamic concentric action focal zoom blur',
    accent: '#38BDF8',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 25,
    builtIn: false,
  },
  {
    id: 'tilt-shift',
    label: 'Tilt-Shift Blur',
    category: 'Blur',
    description: 'Razor-sharp center with dreamy top/bottom blur',
    accent: '#34D399',
    defaultGlowColor: '#34D399',
    defaultGlowIntensity: 0,
    builtIn: false,
  },
  {
    id: 'motion-blur',
    label: 'Speed Motion Blur',
    category: 'Blur',
    description: 'Directional horizontal kinetic blur streaks',
    accent: '#818CF8',
    defaultGlowColor: '#818CF8',
    defaultGlowIntensity: 18,
    builtIn: true,
  },
  {
    id: 'frosted-glass',
    label: 'Frosted Glass Blur',
    category: 'Blur',
    description: 'Silky frosted matte blur with soft veil',
    accent: '#CBD5E1',
    defaultGlowColor: '#94A3B8',
    defaultGlowIntensity: 15,
    builtIn: false,
  },
  {
    id: 'bokeh-blur',
    label: 'Cinema Bokeh Orbs',
    category: 'Blur',
    description: 'Soft lens blur with floating glowing bokeh discs',
    accent: '#FDE68A',
    defaultGlowColor: '#F59E0B',
    defaultGlowIntensity: 32,
    builtIn: false,
  },
  {
    id: 'spin-blur',
    label: 'Vortex Spin Blur',
    category: 'Blur',
    description: 'Rotational swirling action vortex blur',
    accent: '#38BDF8',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 20,
    builtIn: false,
  },
  {
    id: 'edge-blur',
    label: 'Radial Edge Blur',
    category: 'Blur',
    description: 'Focused sharp subject with feathered edge blur',
    accent: '#93C5FD',
    defaultGlowColor: '#3B82F6',
    defaultGlowIntensity: 0,
    builtIn: false,
  },
  // Famous Mosaic & Pixel FX
  {
    id: 'mosaic',
    label: 'Mosaic Pixelate',
    category: 'Mosaic',
    description: 'Classic crisp square mosaic pixel blocks',
    accent: '#FBBF24',
    defaultGlowColor: '#F59E0B',
    defaultGlowIntensity: 0,
    builtIn: true,
  },
  {
    id: 'mosaic-glass',
    label: 'Frosted Mosaic Tiles',
    category: 'Mosaic',
    description: 'Translucent architectural glass tile grid',
    accent: '#2DD4BF',
    defaultGlowColor: '#2DD4BF',
    defaultGlowIntensity: 18,
    builtIn: false,
  },
  {
    id: 'crystal-facets',
    label: 'Crystal Mosaic Grid',
    category: 'Mosaic',
    description: 'Geometric beveled mosaic tile pattern',
    accent: '#C084FC',
    defaultGlowColor: '#A855F7',
    defaultGlowIntensity: 22,
    builtIn: false,
  },
  {
    id: 'halftone-dots',
    label: 'Halftone Pop Dots',
    category: 'Mosaic',
    description: 'Retro editorial print halftone dot screen',
    accent: '#F472B6',
    defaultGlowColor: '#EC4899',
    defaultGlowIntensity: 15,
    builtIn: false,
  },
  {
    id: 'pixel-8bit',
    label: '8-Bit Retro Arcade',
    category: 'Mosaic',
    description: 'Chunky 8-bit console pixelation & punchy color',
    accent: '#4ADE80',
    defaultGlowColor: '#10B981',
    defaultGlowIntensity: 20,
    builtIn: false,
  },
  {
    id: 'led-matrix',
    label: 'LED Billboard Matrix',
    category: 'Mosaic',
    description: 'Concert LED wall pixel dot grid glow',
    accent: '#38BDF8',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 28,
    builtIn: false,
  },
  // Cinema & Color Grading FX
  {
    id: 'teal-orange',
    label: 'Teal & Orange Cinema',
    category: 'Cinema',
    description: 'Hollywood blockbuster teal shadows & warm skin',
    accent: '#14B8A6',
    defaultGlowColor: '#F59E0B',
    defaultGlowIntensity: 18,
    builtIn: false,
  },
  {
    id: 'vintage-sepia',
    label: 'Vintage 70s Kodak',
    category: 'Cinema',
    description: 'Nostalgic warm analog Kodak film fade',
    accent: '#D97706',
    defaultGlowColor: '#F59E0B',
    defaultGlowIntensity: 14,
    builtIn: false,
  },
  {
    id: 'noir-cinema',
    label: 'Silver Film Noir',
    category: 'Cinema',
    description: 'Dramatic high-contrast B&W silver cinema',
    accent: '#E2E8F0',
    defaultGlowColor: '#94A3B8',
    defaultGlowIntensity: 0,
    builtIn: false,
  },
  {
    id: 'night-vision',
    label: 'Night Vision NVG',
    category: 'Cinema',
    description: 'Tactical phosphor green NVG optics & vignette',
    accent: '#22C55E',
    defaultGlowColor: '#10B981',
    defaultGlowIntensity: 36,
    builtIn: false,
  },
  {
    id: 'matrix-code',
    label: 'Cyber Matrix Tint',
    category: 'Cinema',
    description: 'Iconic emerald digital cinema grade & scanlines',
    accent: '#10B981',
    defaultGlowColor: '#10B981',
    defaultGlowIntensity: 34,
    builtIn: false,
  },
  {
    id: 'thermal-cam',
    label: 'Thermal Heat Cam',
    category: 'Cinema',
    description: 'Infrared heat-map false color predator look',
    accent: '#F97316',
    defaultGlowColor: '#EC4899',
    defaultGlowIntensity: 26,
    builtIn: false,
  },
  // Glitch & Viral FX
  {
    id: 'vhs-glitch',
    label: 'VHS Tape Drift',
    category: 'Glitch',
    description: 'Classic analog tape tracking & RGB drift',
    accent: '#F43F5E',
    defaultGlowColor: '#F43F5E',
    defaultGlowIntensity: 30,
    builtIn: false,
  },
  {
    id: 'chromatic-shake',
    label: 'Chromatic RGB Shake',
    category: 'Glitch',
    description: 'Energetic RGB split & viral beat shake',
    accent: '#06B6D4',
    defaultGlowColor: '#22D3EE',
    defaultGlowIntensity: 35,
    builtIn: false,
  },
  {
    id: 'tv-static',
    label: 'Analog TV Static',
    category: 'Glitch',
    description: 'Broadcast snow grain & horizontal sync tear',
    accent: '#94A3B8',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 18,
    builtIn: false,
  },
  {
    id: 'quad-split',
    label: '4-Screen Music Split',
    category: 'Glitch',
    description: 'Iconic 2x2 music video multi-frame grid',
    accent: '#A855F7',
    defaultGlowColor: '#A855F7',
    defaultGlowIntensity: 25,
    builtIn: false,
  },
  {
    id: 'kaleidoscope',
    label: '4-Way Kaleidoscope',
    category: 'Glitch',
    description: 'Quad symmetrical X+Y mirror reflection',
    accent: '#EC4899',
    defaultGlowColor: '#EC4899',
    defaultGlowIntensity: 28,
    builtIn: false,
  },
  // Famous Stylize FX
  {
    id: 'retro-scan',
    label: 'Retro CRT Scan',
    category: 'Stylize',
    description: 'Analog CRT scanlines & luminous sweep bar',
    accent: '#818CF8',
    defaultGlowColor: '#818CF8',
    defaultGlowIntensity: 45,
    builtIn: false,
  },
  {
    id: 'cinema-grain',
    label: '35mm Film Grain',
    category: 'Stylize',
    description: 'Organic analog cinema grain & warm contrast',
    accent: '#D97706',
    defaultGlowColor: '#F59E0B',
    defaultGlowIntensity: 12,
    builtIn: false,
  },
  {
    id: 'mirror-kaleido',
    label: 'Mirror Symmetry',
    category: 'Stylize',
    description: 'Crisp mirrored reflection split down center',
    accent: '#38BDF8',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 24,
    builtIn: false,
  },
  {
    id: 'sketch-ink',
    label: 'Comic Ink Poster',
    category: 'Stylize',
    description: 'Graphic high-contrast ink illustration look',
    accent: '#F8FAFC',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 0,
    builtIn: false,
  },
  {
    id: 'pop-poster',
    label: 'Pop Art Vivid',
    category: 'Stylize',
    description: 'Punchy ultra-saturated graphic magazine pop',
    accent: '#F43F5E',
    defaultGlowColor: '#EC4899',
    defaultGlowIntensity: 30,
    builtIn: false,
  },
  {
    id: 'flash-strobe',
    label: 'Club Strobe Pulse',
    category: 'Stylize',
    description: 'Rhythmic beat-synced luminous club flash',
    accent: '#E879F9',
    defaultGlowColor: '#A855F7',
    defaultGlowIntensity: 48,
    builtIn: false,
  },
  {
    id: 'fisheye-vignette',
    label: '90s Skate Vignette',
    category: 'Stylize',
    description: 'Deep wide-angle circular lens vignette & punch',
    accent: '#FBBF24',
    defaultGlowColor: '#F59E0B',
    defaultGlowIntensity: 0,
    builtIn: false,
  },
  {
    id: 'black-noise',
    label: 'Black Noise',
    category: 'Glitch',
    description: 'Dark static charcoal noise speckles & analog interference',
    accent: '#64748B',
    defaultGlowColor: '#334155',
    defaultGlowIntensity: 0,
    builtIn: true,
  },
  {
    id: 'white-noise',
    label: 'White Noise',
    category: 'Glitch',
    description: 'Bright snow white static noise & high-frequency TV grain',
    accent: '#F8FAFC',
    defaultGlowColor: '#E2E8F0',
    defaultGlowIntensity: 18,
    builtIn: true,
  },
  {
    id: 'bw-dust-noise',
    label: 'B&W Dust Noise',
    category: 'Glitch',
    description: 'Monochrome black & white analog dust particles, film hair scratches & static noise speckles',
    accent: '#CBD5E1',
    defaultGlowColor: '#94A3B8',
    defaultGlowIntensity: 0,
    builtIn: true,
  },
  {
    id: 'black-noise-dust',
    label: 'Black Noise Dust',
    category: 'Glitch',
    description: 'Subtle dark black grain with light minimal film dust flecks and delicate micro-scratches',
    accent: '#64748B',
    defaultGlowColor: '#475569',
    defaultGlowIntensity: 0,
    builtIn: true,
  },
  {
    id: 'frame-electro',
    label: 'Frame Electro',
    category: 'Glow',
    description: 'High-voltage animated electric plasma lightning border frame',
    accent: '#22D3EE',
    defaultGlowColor: '#22D3EE',
    defaultGlowIntensity: 55,
    builtIn: true,
  },
  {
    id: 'black-fade',
    label: 'Black Fade',
    category: 'Cinema',
    description: 'Deep cinematic black fade vignette & smooth dark edge fade',
    accent: '#475569',
    defaultGlowColor: '#0F172A',
    defaultGlowIntensity: 0,
    builtIn: true,
  },
  {
    id: 'border',
    label: 'Border',
    category: 'Stylize',
    description: 'Customizable frame border effect around image or video clips',
    accent: '#F8FAFC',
    defaultGlowColor: '#FFFFFF',
    defaultGlowIntensity: 0,
    builtIn: true,
  },
  {
    id: 'outline',
    label: 'Outline',
    category: 'Stylize',
    description: 'Crisp silhouette outline effect for cutout characters, PNGs, or frames',
    accent: '#38BDF8',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 0,
    builtIn: true,
  },
  {
    id: 'golden-hour',
    label: 'Golden Hour Warmth',
    category: 'Cinema',
    description: 'Warm sunset amber film sunlight glaze & soft golden halo',
    accent: '#F59E0B',
    defaultGlowColor: '#FBBF24',
    defaultGlowIntensity: 34,
    builtIn: true,
  },
  {
    id: 'ice-frost',
    label: 'Arctic Ice Frost',
    category: 'Cinema',
    description: 'Crisp cool cyan winter grade with crystalline edge sheen',
    accent: '#38BDF8',
    defaultGlowColor: '#7DD3FC',
    defaultGlowIntensity: 28,
    builtIn: true,
  },
  {
    id: 'sunset-glow',
    label: 'Sunset Rose Haze',
    category: 'Glow',
    description: 'Dreamy magenta-coral horizon bloom across frame highlights',
    accent: '#FB7185',
    defaultGlowColor: '#F43F5E',
    defaultGlowIntensity: 42,
    builtIn: true,
  },
  {
    id: 'cyberpunk-duo',
    label: 'Cyberpunk Neon Duo',
    category: 'Glow',
    description: 'Electric cyan left / hot magenta right split neon wash',
    accent: '#E879F9',
    defaultGlowColor: '#22D3EE',
    defaultGlowIntensity: 52,
    builtIn: true,
  },
  {
    id: 'rain-drops',
    label: 'Animated Rain Drops',
    category: 'Stylize',
    description: 'Falling cinematic rain streaks for moody & lo-fi edits',
    accent: '#60A5FA',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 18,
    builtIn: true,
  },
  {
    id: 'snowfall-glow',
    label: 'Winter Snowfall',
    category: 'Stylize',
    description: 'Gentle drifting glowing snowflakes across the entire scene',
    accent: '#E0F2FE',
    defaultGlowColor: '#FFFFFF',
    defaultGlowIntensity: 22,
    builtIn: true,
  },
  {
    id: 'diamond-sparkle',
    label: 'Diamond Sparkle Glint',
    category: 'Glow',
    description: 'Twinkling 4-point star sparkles for glam, reels & weddings',
    accent: '#FDE047',
    defaultGlowColor: '#FEF08A',
    defaultGlowIntensity: 48,
    builtIn: true,
  },
  {
    id: 'confetti-party',
    label: 'Party Confetti Burst',
    category: 'Stylize',
    description: 'Colorful falling celebration confetti for hype moments',
    accent: '#F472B6',
    defaultGlowColor: '#EC4899',
    defaultGlowIntensity: 24,
    builtIn: true,
  },
  {
    id: 'light-rays',
    label: 'Heavenly Light Rays',
    category: 'Glow',
    description: 'Volumetric angled sunbeam god-rays sweeping diagonally',
    accent: '#FCD34D',
    defaultGlowColor: '#FDE68A',
    defaultGlowIntensity: 45,
    builtIn: true,
  },
  {
    id: 'rainbow-prism',
    label: 'Prism Rainbow Leak',
    category: 'Glow',
    description: 'Vibrant animated prism spectrum light leak wash',
    accent: '#A855F7',
    defaultGlowColor: '#C084FC',
    defaultGlowIntensity: 44,
    builtIn: true,
  },
  {
    id: 'viral-vlog-pop',
    label: 'Trending Vlog Pop',
    category: 'Glow',
    description: 'Crisp creator contrast pop + warm skin-friendly studio radiance',
    accent: '#38BDF8',
    defaultGlowColor: '#38BDF8',
    defaultGlowIntensity: 32,
    builtIn: true,
  },
  {
    id: 'y2k-dream-bloom',
    label: 'Y2K Dream Bloom',
    category: 'Glow',
    description: 'Viral pastel rose & lavender dream highlight mist for Reels & Shorts',
    accent: '#F472B6',
    defaultGlowColor: '#F472B6',
    defaultGlowIntensity: 48,
    builtIn: true,
  },
  {
    id: 'velocity-flash',
    label: 'Velocity Beat Flash',
    category: 'Glitch',
    description: 'Sharp rhythm-synced strobe highlight flash for viral velocity edits',
    accent: '#F8FAFC',
    defaultGlowColor: '#E2E8F0',
    defaultGlowIntensity: 38,
    builtIn: true,
  },
  {
    id: 'rgb-beat-split',
    label: 'RGB Beat Split',
    category: 'Glitch',
    description: 'Trending TikTok cyan/magenta beat-driven chromatic frame split',
    accent: '#22D3EE',
    defaultGlowColor: '#EC4899',
    defaultGlowIntensity: 42,
    builtIn: true,
  },
  {
    id: 'dark-luxury-lut',
    label: 'Dark Luxury Reel',
    category: 'Cinema',
    description: 'Deep obsidian shadows paired with rich warm gold luxury highlights',
    accent: '#FBBF24',
    defaultGlowColor: '#F59E0B',
    defaultGlowIntensity: 26,
    builtIn: true,
  },
  {
    id: 'warm-retro-90s',
    label: 'Retro 90s Camcorder',
    category: 'Cinema',
    description: 'Nostalgic warm 90s tape color cast with subtle analog scan lines',
    accent: '#FB923C',
    defaultGlowColor: '#F97316',
    defaultGlowIntensity: 22,
    builtIn: true,
  },
];

export type FramePreset =
  | 'none'
  | 'solid-thin'
  | 'solid-thick'
  | 'double-line'
  | 'dashed-border'
  | 'dotted-border'
  | 'inset-bevel'
  | 'soft-vignette-border'
  | 'shadow-frame'
  | 'wood-gallery'
  | 'rainbow-border'
  | 'rgb-gaming'
  | 'fire-border'
  | 'laser-scan'
  | 'glitter-sparkle'
  | 'frosted-border'
  | 'ornate-royal'
  | 'corner-accents'
  | 'crt-tv'
  | 'split-bars-vertical'
  | 'newspaper-print'
  | 'torn-paper'
  | 'comic-halftone'
  | 'glitch-border'
  | 'tape-corners'
  | 'electro-frame'
  | 'electro-pulse'
  | 'cinema-bars'
  | 'polaroid'
  | 'neon-border'
  | 'rounded-card'
  | 'rec-viewfinder'
  | 'film-strip'
  | 'double-gold'
  | 'vhs-cam'
  | 'split-mat'
  | 'glow-bezel';

export interface FramePresetInfo {
  id: FramePreset;
  label: string;
  description: string;
  accent: string;
  defaultColor: string;
  builtIn?: boolean;
}

export const FRAME_PRESETS: FramePresetInfo[] = [
  {
    id: 'none',
    label: 'No Frame',
    description: 'Full edge-to-edge frame',
    accent: '#94A3B8',
    defaultColor: '#38BDF8',
    builtIn: true,
  },
  {
    id: 'solid-thin',
    label: 'Solid Hairline Border',
    description: 'Clean minimal single-line edge border',
    accent: '#F8FAFC',
    defaultColor: '#FFFFFF',
    builtIn: true,
  },
  {
    id: 'solid-thick',
    label: 'Solid Bold Frame',
    description: 'Thick crisp outer studio border',
    accent: '#E2E8F0',
    defaultColor: '#FFFFFF',
    builtIn: true,
  },
  {
    id: 'double-line',
    label: 'Double Rule Border',
    description: 'Parallel inner & outer hairline border',
    accent: '#38BDF8',
    defaultColor: '#FFFFFF',
    builtIn: true,
  },
  {
    id: 'dashed-border',
    label: 'Dashed Stitch Border',
    description: 'Crisp dashed cutline perimeter frame',
    accent: '#38BDF8',
    defaultColor: '#38BDF8',
    builtIn: true,
  },
  {
    id: 'dotted-border',
    label: 'Dotted Marquee Border',
    description: 'Symmetric dotted ring around the frame',
    accent: '#FBBF24',
    defaultColor: '#F8FAFC',
    builtIn: true,
  },
  {
    id: 'inset-bevel',
    label: '3D Bevel Frame',
    description: 'Sculpted metallic light/shadow 3D edge',
    accent: '#CBD5E1',
    defaultColor: '#94A3B8',
    builtIn: true,
  },
  {
    id: 'soft-vignette-border',
    label: 'Soft Vignette Border',
    description: 'Smooth feathered tinted edge fade',
    accent: '#64748B',
    defaultColor: '#020617',
    builtIn: true,
  },
  {
    id: 'shadow-frame',
    label: 'Drop Shadow Floating Card',
    description: 'Elevated white mat frame with soft drop shadow',
    accent: '#F1F5F9',
    defaultColor: '#F8FAFC',
    builtIn: true,
  },
  {
    id: 'wood-gallery',
    label: 'Classic Museum Frame',
    description: 'Rich carved gallery frame with warm gold inner trim',
    accent: '#D97706',
    defaultColor: '#78350F',
    builtIn: true,
  },
  {
    id: 'rainbow-border',
    label: 'Animated Rainbow Border',
    description: 'Flowing multi-spectrum gradient border',
    accent: '#EC4899',
    defaultColor: '#EC4899',
    builtIn: true,
  },
  {
    id: 'rgb-gaming',
    label: 'RGB Gaming Chase',
    description: 'High-energy rotating RGB stream edge border',
    accent: '#22D3EE',
    defaultColor: '#22D3EE',
    builtIn: true,
  },
  {
    id: 'fire-border',
    label: 'Blazing Fire Border',
    description: 'Flickering amber-crimson flame edge glow',
    accent: '#F97316',
    defaultColor: '#F97316',
    builtIn: true,
  },
  {
    id: 'laser-scan',
    label: 'Cyber Laser Scan Frame',
    description: 'Animated dual laser tracer running along perimeter',
    accent: '#10B981',
    defaultColor: '#10B981',
    builtIn: true,
  },
  {
    id: 'glitter-sparkle',
    label: 'Glitter Sparkle Border',
    description: 'Shimmering metallic rim with twinkling star glints',
    accent: '#FDE047',
    defaultColor: '#FDE047',
    builtIn: true,
  },
  {
    id: 'frosted-border',
    label: 'Frosted Glass Matte',
    description: 'Translucent icy glass border with crisp rim highlight',
    accent: '#BAE6FD',
    defaultColor: '#E0F2FE',
    builtIn: true,
  },
  {
    id: 'ornate-royal',
    label: 'Royal Ornate Corners',
    description: 'Filigree gold flourishes & layered heritage border',
    accent: '#FBBF24',
    defaultColor: '#FBBF24',
    builtIn: true,
  },
  {
    id: 'corner-accents',
    label: 'Tech HUD Corner Brackets',
    description: 'Minimal precision L-brackets with tick marks',
    accent: '#38BDF8',
    defaultColor: '#38BDF8',
    builtIn: true,
  },
  {
    id: 'crt-tv',
    label: 'Retro CRT TV Tube',
    description: 'Curved vintage television bezel with subtle scan sheen',
    accent: '#94A3B8',
    defaultColor: '#0F172A',
    builtIn: true,
  },
  {
    id: 'split-bars-vertical',
    label: 'Vertical Pillar Bars',
    description: 'Sleek left & right side framing bars',
    accent: '#E2E8F0',
    defaultColor: '#050608',
    builtIn: true,
  },
  {
    id: 'newspaper-print',
    label: 'Editorial Print Margin',
    description: 'Vintage newspaper ink margin & ruled border lines',
    accent: '#D6D3D1',
    defaultColor: '#F5F5F4',
    builtIn: true,
  },
  {
    id: 'torn-paper',
    label: 'Torn Paper Edge',
    description: 'Hand-ripped textured paper deckle border',
    accent: '#F5F5F4',
    defaultColor: '#F8FAFC',
    builtIn: true,
  },
  {
    id: 'comic-halftone',
    label: 'Comic Book Panel',
    description: 'Bold ink comic gutter with halftone dot corner accent',
    accent: '#FACC15',
    defaultColor: '#09090B',
    builtIn: true,
  },
  {
    id: 'glitch-border',
    label: 'RGB Glitch Border',
    description: 'Chromatic cyan/magenta offset stutter edge bars',
    accent: '#F43F5E',
    defaultColor: '#22D3EE',
    builtIn: true,
  },
  {
    id: 'tape-corners',
    label: 'Scrapbook Washi Tape',
    description: 'Warm craft border pinned with translucent corner tape',
    accent: '#FCD34D',
    defaultColor: '#FEF3C7',
    builtIn: true,
  },
  {
    id: 'electro-frame',
    label: 'Electro Lightning Frame',
    description: 'High-voltage animated electric plasma arcs border',
    accent: '#22D3EE',
    defaultColor: '#22D3EE',
    builtIn: true,
  },
  {
    id: 'electro-pulse',
    label: 'Electro Neon Pulse',
    description: 'Multi-color electric cyan-violet energy circuit frame',
    accent: '#A855F7',
    defaultColor: '#A855F7',
    builtIn: false,
  },
  {
    id: 'cinema-bars',
    label: 'Cinema 2.39:1 Bars',
    description: 'Classic anamorphic letterbox bars',
    accent: '#E2E8F0',
    defaultColor: '#050608',
    builtIn: true,
  },
  {
    id: 'polaroid',
    label: 'Polaroid Print',
    description: 'Iconic instant photo matte border',
    accent: '#F8FAFC',
    defaultColor: '#F8FAFC',
    builtIn: true,
  },
  {
    id: 'neon-border',
    label: 'Neon Glow Frame',
    description: 'Luminous outer neon border halo',
    accent: '#38BDF8',
    defaultColor: '#38BDF8',
    builtIn: true,
  },
  {
    id: 'rounded-card',
    label: 'Rounded Studio Card',
    description: 'Modern rounded corners with dark bezel',
    accent: '#60A5FA',
    defaultColor: '#05070C',
    builtIn: false,
  },
  {
    id: 'rec-viewfinder',
    label: 'Camera Viewfinder',
    description: 'Pro DSLR corner brackets & focus cross',
    accent: '#F43F5E',
    defaultColor: '#FFFFFF',
    builtIn: false,
  },
  {
    id: 'film-strip',
    label: '35mm Film Sprockets',
    description: 'Authentic analog cinema perforation rails',
    accent: '#F59E0B',
    defaultColor: '#0A0B0E',
    builtIn: false,
  },
  {
    id: 'double-gold',
    label: 'Luxury Double Line',
    description: 'Editorial twin hairline metallic frame',
    accent: '#FBBF24',
    defaultColor: '#FBBF24',
    builtIn: false,
  },
  {
    id: 'vhs-cam',
    label: 'Retro Camcorder',
    description: '90s camcorder corner guide & date bezel',
    accent: '#22D3EE',
    defaultColor: '#22D3EE',
    builtIn: false,
  },
  {
    id: 'split-mat',
    label: 'Gallery Matte',
    description: 'Clean exhibition passe-partout frame',
    accent: '#E2E8F0',
    defaultColor: '#F1F5F9',
    builtIn: false,
  },
  {
    id: 'glow-bezel',
    label: 'Prism Gradient Bezel',
    description: 'Iridescent cyan-violet glowing perimeter',
    accent: '#A855F7',
    defaultColor: '#A855F7',
    builtIn: false,
  },
];

export type OutlineEffectPreset =
  | 'solid'
  | 'neon'
  | 'double'
  | 'dashed'
  | 'gradient'
  | 'shadow'
  | 'electro';

export interface OutlineEffectInfo {
  id: OutlineEffectPreset;
  label: string;
  shortLabel: string;
  description: string;
  defaultColor: string;
  defaultSecondaryColor: string;
  usesSecondaryColor?: boolean;
}

export const OUTLINE_EFFECT_PRESETS: OutlineEffectInfo[] = [
  {
    id: 'solid',
    label: 'Solid Crisp Outline',
    shortLabel: 'Solid',
    description: 'Clean uniform outline around transparent cutout or frame border on full media',
    defaultColor: '#FFFFFF',
    defaultSecondaryColor: '#38BDF8',
  },
  {
    id: 'neon',
    label: 'Neon Halo Glow',
    shortLabel: 'Neon',
    description: 'Luminous neon aura surrounding cutout character or outer frame',
    defaultColor: '#38BDF8',
    defaultSecondaryColor: '#E0F2FE',
    usesSecondaryColor: true,
  },
  {
    id: 'double',
    label: 'Double Rim Accent',
    shortLabel: 'Double',
    description: 'Dual concentric outline / parallel double border line',
    defaultColor: '#38BDF8',
    defaultSecondaryColor: '#FFFFFF',
    usesSecondaryColor: true,
  },
  {
    id: 'dashed',
    label: 'Sticker Cutline (Dashed)',
    shortLabel: 'Dashed',
    description: 'Dashed stitch outline on full frame or crisp cutout sticker contour',
    defaultColor: '#FACC15',
    defaultSecondaryColor: '#FFFFFF',
  },
  {
    id: 'gradient',
    label: 'Prism Gradient Rim',
    shortLabel: 'Gradient',
    description: 'Smooth multi-tone gradient outline across character or frame border',
    defaultColor: '#38BDF8',
    defaultSecondaryColor: '#EC4899',
    usesSecondaryColor: true,
  },
  {
    id: 'shadow',
    label: '3D Studio Pop Shadow',
    shortLabel: '3D Pop',
    description: 'Crisp rim stroke paired with elevated depth shadow behind subject or frame',
    defaultColor: '#FFFFFF',
    defaultSecondaryColor: '#020617',
    usesSecondaryColor: true,
  },
  {
    id: 'electro',
    label: 'Electro Pulse Rim',
    shortLabel: 'Electro',
    description: 'Animated high-voltage electric rim outline / neon frame border',
    defaultColor: '#22D3EE',
    defaultSecondaryColor: '#A855F7',
    usesSecondaryColor: true,
  },
];

export const GLOW_COLOR_SWATCHES = [
  '#38BDF8',
  '#3B82F6',
  '#A855F7',
  '#EC4899',
  '#F59E0B',
  '#10B981',
];

export type AnimationCategory = 'In' | 'Out' | 'Combo';

export type ClipAnimationPreset =
  | 'none'
  | 'fade-in'
  | 'pop-bounce'
  | 'slide-up-in'
  | 'slide-down-in'
  | 'slide-left-in'
  | 'slide-right-in'
  | 'zoom-punch-in'
  | 'elastic-snap'
  | 'spin-in'
  | 'flip-in'
  | 'glitch-in'
  | 'cinematic-reveal'
  | 'drop-bounce'
  | 'swirl-in'
  | 'skew-snap-in'
  | 'zoom-rotate-in'
  | 'curtain-wipe-in'
  | 'fade-out'
  | 'zoom-out-exit'
  | 'slide-up-out'
  | 'slide-down-out'
  | 'slide-left-out'
  | 'slide-right-out'
  | 'spin-out'
  | 'shrink-drop'
  | 'bounce-out'
  | 'swirl-out'
  | 'curtain-wipe-out'
  | 'flicker-out'
  | 'pulse-beat'
  | 'float-hover'
  | 'wiggle-jiggle'
  | 'pendulum-swing'
  | 'shake-quake'
  | 'cinematic-breathe'
  | 'flash-pulse'
  | 'spin-orbit'
  | 'rubber-band'
  | 'heartbeat-loop'
  | 'blink-strobe'
  | 'glitch-jitter'
  | 'tada-celebrate'
  | 'pan-horizontal'
  | 'pan-vertical'
  | 'pan-diagonal'
  | 'pan-ken-loop'
  | 'pan-zoom'
  | 'zoom-bounce-in'
  | 'stomp-slam-in'
  | 'spiral-pop-in'
  | 'blur-fade-out'
  | 'glitch-out'
  | 'jello-loop'
  | 'wave-drift-loop'
  | 'spotlight-pulse'
  | 'whip-zoom-in'
  | 'flash-pop-in'
  | 'blur-slide-up-in'
  | 'whip-zoom-out'
  | 'drop-bounce-out'
  | 'reels-beat-pump'
  | 'handheld-cam'
  | 'neon-flicker-loop';

export interface AnimationPresetInfo {
  id: ClipAnimationPreset;
  label: string;
  category: AnimationCategory;
  description: string;
  accent: string;
  defaultDuration: number;
  builtIn?: boolean;
}

export const ANIMATION_PRESETS: AnimationPresetInfo[] = [
  // In Animations
  {
    id: 'fade-in',
    label: 'Soft Fade In',
    category: 'In',
    description: 'Smooth silky opacity entrance',
    accent: '#38BDF8',
    defaultDuration: 0.5,
    builtIn: true,
  },
  {
    id: 'pop-bounce',
    label: 'Pop Bounce In',
    category: 'In',
    description: 'Energetic overshoot spring scale bounce',
    accent: '#A855F7',
    defaultDuration: 0.55,
    builtIn: true,
  },
  {
    id: 'slide-up-in',
    label: 'Slide Up Reveal',
    category: 'In',
    description: 'Clean upward motion slide with fade',
    accent: '#22D3EE',
    defaultDuration: 0.5,
    builtIn: true,
  },
  {
    id: 'slide-down-in',
    label: 'Drop Down In',
    category: 'In',
    description: 'Smooth downward drop entrance',
    accent: '#60A5FA',
    defaultDuration: 0.5,
    builtIn: false,
  },
  {
    id: 'slide-left-in',
    label: 'Whip Slide Left',
    category: 'In',
    description: 'Snappy whip pan slide from right to center',
    accent: '#818CF8',
    defaultDuration: 0.45,
    builtIn: false,
  },
  {
    id: 'slide-right-in',
    label: 'Whip Slide Right',
    category: 'In',
    description: 'Snappy whip pan slide from left to center',
    accent: '#34D399',
    defaultDuration: 0.45,
    builtIn: false,
  },
  {
    id: 'zoom-punch-in',
    label: 'Zoom Punch Slam',
    category: 'In',
    description: 'High-impact oversized zoom punch drop',
    accent: '#F43F5E',
    defaultDuration: 0.45,
    builtIn: false,
  },
  {
    id: 'elastic-snap',
    label: 'Elastic Rubber Snap',
    category: 'In',
    description: 'Elastic spring settle with playful bounce',
    accent: '#EC4899',
    defaultDuration: 0.75,
    builtIn: false,
  },
  {
    id: 'spin-in',
    label: 'Vortex Spin In',
    category: 'In',
    description: '360° dynamic rotational zoom entrance',
    accent: '#F59E0B',
    defaultDuration: 0.6,
    builtIn: false,
  },
  {
    id: 'flip-in',
    label: '3D Flip Slant In',
    category: 'In',
    description: 'Perspective skew & scale flip reveal',
    accent: '#2DD4BF',
    defaultDuration: 0.55,
    builtIn: false,
  },
  {
    id: 'glitch-in',
    label: 'Cyber Glitch Snap',
    category: 'In',
    description: 'High-frequency digital jitter & flash entry',
    accent: '#06B6D4',
    defaultDuration: 0.5,
    builtIn: false,
  },
  {
    id: 'cinematic-reveal',
    label: 'Cinema Blur Reveal',
    category: 'In',
    description: 'Rack-focus optical blur clear to sharp',
    accent: '#FDE68A',
    defaultDuration: 0.7,
    builtIn: false,
  },
  {
    id: 'drop-bounce',
    label: 'Gravity Drop Bounce',
    category: 'In',
    description: 'Drops from above and bounces crisply into place',
    accent: '#38BDF8',
    defaultDuration: 0.65,
    builtIn: true,
  },
  {
    id: 'swirl-in',
    label: 'Spiral Swirl Zoom',
    category: 'In',
    description: 'Spiraling zoom-in twist entrance',
    accent: '#C084FC',
    defaultDuration: 0.6,
    builtIn: false,
  },
  {
    id: 'skew-snap-in',
    label: 'Kinetic Skew Whip',
    category: 'In',
    description: 'High-speed slanted horizontal whip-in',
    accent: '#FB7185',
    defaultDuration: 0.45,
    builtIn: false,
  },
  {
    id: 'zoom-rotate-in',
    label: 'Whip Zoom Spin',
    category: 'In',
    description: 'Punchy oversized zoom with quarter-turn snap',
    accent: '#FBBF24',
    defaultDuration: 0.5,
    builtIn: false,
  },
  {
    id: 'curtain-wipe-in',
    label: 'Curtain Open Reveal',
    category: 'In',
    description: 'Expanding horizontal stage curtain unfold',
    accent: '#34D399',
    defaultDuration: 0.55,
    builtIn: false,
  },
  // Out Animations
  {
    id: 'fade-out',
    label: 'Soft Fade Out',
    category: 'Out',
    description: 'Smooth cinematic opacity dissolve out',
    accent: '#94A3B8',
    defaultDuration: 0.5,
    builtIn: true,
  },
  {
    id: 'zoom-out-exit',
    label: 'Shrink Zoom Out',
    category: 'Out',
    description: 'Clean zoom shrink fade exit',
    accent: '#38BDF8',
    defaultDuration: 0.45,
    builtIn: true,
  },
  {
    id: 'slide-up-out',
    label: 'Fly Up Exit',
    category: 'Out',
    description: 'Fast upward swipe-away exit',
    accent: '#818CF8',
    defaultDuration: 0.45,
    builtIn: false,
  },
  {
    id: 'slide-down-out',
    label: 'Sink Down Exit',
    category: 'Out',
    description: 'Smooth downward drop exit',
    accent: '#60A5FA',
    defaultDuration: 0.45,
    builtIn: false,
  },
  {
    id: 'slide-left-out',
    label: 'Whip Left Exit',
    category: 'Out',
    description: 'Fast whip exit to the left',
    accent: '#34D399',
    defaultDuration: 0.4,
    builtIn: false,
  },
  {
    id: 'slide-right-out',
    label: 'Whip Right Exit',
    category: 'Out',
    description: 'Fast whip exit to the right',
    accent: '#2DD4BF',
    defaultDuration: 0.4,
    builtIn: false,
  },
  {
    id: 'spin-out',
    label: 'Whirl Spin Out',
    category: 'Out',
    description: 'Spinning shrink vortex exit',
    accent: '#F59E0B',
    defaultDuration: 0.55,
    builtIn: false,
  },
  {
    id: 'shrink-drop',
    label: 'Collapse Blur Out',
    category: 'Out',
    description: 'Soft scale drop with optical blur exit',
    accent: '#FB7185',
    defaultDuration: 0.5,
    builtIn: false,
  },
  {
    id: 'bounce-out',
    label: 'Spring Pop Out',
    category: 'Out',
    description: 'Quick anticipation pop before vanishing',
    accent: '#EC4899',
    defaultDuration: 0.5,
    builtIn: true,
  },
  {
    id: 'swirl-out',
    label: 'Spiral Vortex Exit',
    category: 'Out',
    description: 'Twisting spiral zoom-out fade',
    accent: '#A855F7',
    defaultDuration: 0.55,
    builtIn: false,
  },
  {
    id: 'curtain-wipe-out',
    label: 'Curtain Close Exit',
    category: 'Out',
    description: 'Horizontal fold-close curtain exit',
    accent: '#22D3EE',
    defaultDuration: 0.5,
    builtIn: false,
  },
  {
    id: 'flicker-out',
    label: 'CRT Power-Off Flicker',
    category: 'Out',
    description: 'Retro tube flicker and vertical collapse',
    accent: '#F43F5E',
    defaultDuration: 0.5,
    builtIn: false,
  },
  // Combo / Continuous Loop Animations
  {
    id: 'pulse-beat',
    label: 'Bass Pulse Beat',
    category: 'Combo',
    description: 'Rhythmic beat-synced scale heartbeat loop',
    accent: '#EC4899',
    defaultDuration: 0.6,
    builtIn: true,
  },
  {
    id: 'float-hover',
    label: 'Zero-G Float Loop',
    category: 'Combo',
    description: 'Smooth levitating vertical & tilt float',
    accent: '#38BDF8',
    defaultDuration: 0.6,
    builtIn: true,
  },
  {
    id: 'wiggle-jiggle',
    label: 'Playful Wiggle',
    category: 'Combo',
    description: 'Bouncy micro-rotation & sway jiggle loop',
    accent: '#FBBF24',
    defaultDuration: 0.5,
    builtIn: false,
  },
  {
    id: 'pendulum-swing',
    label: 'Pendulum Swing',
    category: 'Combo',
    description: 'Rhythmic left-right pendulum rock motion',
    accent: '#A855F7',
    defaultDuration: 0.6,
    builtIn: false,
  },
  {
    id: 'shake-quake',
    label: 'Camera Action Quake',
    category: 'Combo',
    description: 'High-energy handheld impact tremor loop',
    accent: '#F43F5E',
    defaultDuration: 0.5,
    builtIn: false,
  },
  {
    id: 'cinematic-breathe',
    label: 'Cinema Slow Breathe',
    category: 'Combo',
    description: 'Subtle organic living camera breathe zoom',
    accent: '#34D399',
    defaultDuration: 0.8,
    builtIn: false,
  },
  {
    id: 'flash-pulse',
    label: 'Neon Blink Pulse',
    category: 'Combo',
    description: 'Subtle rhythmic neon alpha pulse glow',
    accent: '#22D3EE',
    defaultDuration: 0.5,
    builtIn: false,
  },
  {
    id: 'spin-orbit',
    label: 'Continuous Spin Orbit',
    category: 'Combo',
    description: 'Smooth continuous turntable rotation loop',
    accent: '#C084FC',
    defaultDuration: 0.8,
    builtIn: false,
  },
  {
    id: 'rubber-band',
    label: 'Elastic Rubber Band',
    category: 'Combo',
    description: 'Squash-and-stretch rhythmic rubber bounce',
    accent: '#F59E0B',
    defaultDuration: 0.6,
    builtIn: true,
  },
  {
    id: 'heartbeat-loop',
    label: 'Double Heartbeat',
    category: 'Combo',
    description: 'Lub-dub double pulse pop loop',
    accent: '#FB7185',
    defaultDuration: 0.6,
    builtIn: false,
  },
  {
    id: 'blink-strobe',
    label: 'LIVE Strobe Blink',
    category: 'Combo',
    description: 'Broadcast-style crisp attention blink loop',
    accent: '#EF4444',
    defaultDuration: 0.5,
    builtIn: false,
  },
  {
    id: 'glitch-jitter',
    label: 'Cyber Glitch Loop',
    category: 'Combo',
    description: 'Periodic digital micro-tear jitter loop',
    accent: '#06B6D4',
    defaultDuration: 0.5,
    builtIn: false,
  },
  {
    id: 'tada-celebrate',
    label: 'Tada Pop Shake',
    category: 'Combo',
    description: 'Celebratory tilt + scale burst loop',
    accent: '#FACC15',
    defaultDuration: 0.6,
    builtIn: false,
  },
  {
    id: 'pan-horizontal',
    label: 'Pan Left ↔ Right Loop',
    category: 'Combo',
    description: 'Smooth continuous horizontal camera pan loop',
    accent: '#38BDF8',
    defaultDuration: 0.8,
    builtIn: true,
  },
  {
    id: 'pan-vertical',
    label: 'Pan Up ↕ Down Loop',
    category: 'Combo',
    description: 'Smooth continuous vertical tilt pan loop',
    accent: '#2DD4BF',
    defaultDuration: 0.8,
    builtIn: true,
  },
  {
    id: 'pan-diagonal',
    label: 'Pan Diagonal Drift Loop',
    category: 'Combo',
    description: 'Continuous diagonal glide pan across frame',
    accent: '#A855F7',
    defaultDuration: 0.8,
    builtIn: true,
  },
  {
    id: 'pan-ken-loop',
    label: 'Cinema Pan & Zoom Loop',
    category: 'Combo',
    description: 'Slow organic figure-8 pan with subtle zoom',
    accent: '#F59E0B',
    defaultDuration: 0.8,
    builtIn: true,
  },
  {
    id: 'pan-zoom',
    label: 'Pan & Zoom (Keyframes)',
    category: 'Combo',
    description: 'Custom Start & End Scale and Position keyframes for images & videos',
    accent: '#38BDF8',
    defaultDuration: 1.0,
    builtIn: true,
  },
  {
    id: 'zoom-bounce-in',
    label: 'Zoom Bounce Slam',
    category: 'In',
    description: 'Fast elastic zoom pop entrance with crisp settle bounce',
    accent: '#22D3EE',
    defaultDuration: 0.55,
    builtIn: true,
  },
  {
    id: 'stomp-slam-in',
    label: 'Beat Stomp Slam',
    category: 'In',
    description: 'High-impact oversized bass drop slam into place',
    accent: '#F43F5E',
    defaultDuration: 0.4,
    builtIn: true,
  },
  {
    id: 'spiral-pop-in',
    label: 'Spiral Pop Twist',
    category: 'In',
    description: 'Energetic half-spin spring pop reveal for stickers & titles',
    accent: '#C084FC',
    defaultDuration: 0.6,
    builtIn: true,
  },
  {
    id: 'blur-fade-out',
    label: 'Cinema Dissolve Out',
    category: 'Out',
    description: 'Smooth slight-zoom fade exit for cinematic cuts',
    accent: '#94A3B8',
    defaultDuration: 0.55,
    builtIn: true,
  },
  {
    id: 'glitch-out',
    label: 'Cyber Glitch Exit',
    category: 'Out',
    description: 'Digital jitter flicker & horizontal tear exit',
    accent: '#06B6D4',
    defaultDuration: 0.45,
    builtIn: true,
  },
  {
    id: 'jello-loop',
    label: 'Viral Jello Squash',
    category: 'Combo',
    description: 'Bouncy cartoon squash-and-stretch jello pulse loop',
    accent: '#FBBF24',
    defaultDuration: 0.6,
    builtIn: true,
  },
  {
    id: 'wave-drift-loop',
    label: 'Smooth Wave Drift',
    category: 'Combo',
    description: 'Silky underwater wave sway & gentle floating tilt',
    accent: '#34D399',
    defaultDuration: 0.8,
    builtIn: true,
  },
  {
    id: 'spotlight-pulse',
    label: 'Club Beat Glow',
    category: 'Combo',
    description: 'Punchy rhythmic brightness & beat scale thump loop',
    accent: '#E879F9',
    defaultDuration: 0.5,
    builtIn: true,
  },
  {
    id: 'whip-zoom-in',
    label: 'Whip Zoom In',
    category: 'In',
    description: 'Fast trending Reels/Shorts swoosh zoom reveal with motion blur',
    accent: '#38BDF8',
    defaultDuration: 0.42,
    builtIn: true,
  },
  {
    id: 'flash-pop-in',
    label: 'Flash Pop Snap',
    category: 'In',
    description: 'Instant punchy beat pop-in for viral hooks & stickers',
    accent: '#FACC15',
    defaultDuration: 0.36,
    builtIn: true,
  },
  {
    id: 'blur-slide-up-in',
    label: 'Whip Slide Up',
    category: 'In',
    description: 'Smooth fast vertical whip-pan slide with soft blur trail',
    accent: '#2DD4BF',
    defaultDuration: 0.48,
    builtIn: true,
  },
  {
    id: 'whip-zoom-out',
    label: 'Whip Zoom Out',
    category: 'Out',
    description: 'Fast swoosh pull-away transition exit with radial blur',
    accent: '#FB7185',
    defaultDuration: 0.42,
    builtIn: true,
  },
  {
    id: 'drop-bounce-out',
    label: 'Spring Drop Exit',
    category: 'Out',
    description: 'Playful spring dip & fast gravity drop off-screen',
    accent: '#F97316',
    defaultDuration: 0.5,
    builtIn: true,
  },
  {
    id: 'reels-beat-pump',
    label: 'Reels Beat Pump',
    category: 'Combo',
    description: 'Trending Phonk & Reels tempo scale punch with subtle tilt bounce',
    accent: '#F43F5E',
    defaultDuration: 0.55,
    builtIn: true,
  },
  {
    id: 'handheld-cam',
    label: 'Handheld Vlog Cam',
    category: 'Combo',
    description: 'Natural organic handheld camera operator float & micro-motion',
    accent: '#34D399',
    defaultDuration: 0.9,
    builtIn: true,
  },
  {
    id: 'neon-flicker-loop',
    label: 'Neon Sign Flicker',
    category: 'Combo',
    description: 'Electric street neon tube flicker loop for titles & glowing badges',
    accent: '#22D3EE',
    defaultDuration: 0.6,
    builtIn: true,
  },
];

export type StickerCategory =
  | 'Trending'
  | 'Lower Third'
  | 'Subscribe'
  | 'Social'
  | 'Reactions'
  | 'Badges'
  | 'Arrows'
  | 'Audio Wave';

export type StickerStyleKind =
  | 'pill-badge'
  | 'emoji-badge'
  | 'callout-stamp'
  | 'neon-tag'
  | 'arrow-vector'
  | 'hud-indicator'
  | 'star-rating'
  | 'audio-wave'
  | 'subscribe-btn'
  | 'social-lower-third';

export type SocialPlatformId =
  | 'youtube'
  | 'instagram'
  | 'tiktok'
  | 'facebook'
  | 'x'
  | 'whatsapp'
  | 'linkedin'
  | 'snapchat'
  | 'telegram'
  | 'twitch'
  | 'pinterest'
  | 'threads';

export type LowerThirdBadgeIcon =
  | 'none'
  | 'verified'
  | 'live'
  | 'mic'
  | 'news'
  | 'cinema'
  | 'trophy'
  | 'spark';

export type LowerThirdVariant =
  | 'ring-orbit'
  | 'logo-pill'
  | 'neon-glow-bar'
  | 'glass-frosted'
  | 'split-flap'
  | 'pulse-radar'
  | 'kinetic-ribbon'
  | 'minimal-line'
  | 'floating-card-3d'
  | 'glitch-rgb'
  | 'breaking-ticker'
  | 'gradient-wave'
  | 'editorial-brackets'
  | 'cyber-hud'
  | 'verified-creator'
  | 'underline-brush'
  | 'double-slash'
  | 'podcast-wave'
  | 'outline-stroke'
  | 'typewriter-tag';

export const LOWER_THIRD_STYLE_OPTIONS: Array<{ id: LowerThirdVariant; label: string }> = [
  { id: 'ring-orbit', label: 'Orbit Rings + Pill Banner' },
  { id: 'logo-pill', label: 'Bold Icon + Clean Capsule' },
  { id: 'neon-glow-bar', label: 'Neon Glow Pulse Bar' },
  { id: 'glass-frosted', label: 'Frosted Glass Capsule' },
  { id: 'split-flap', label: 'Split Tab + Accent Stripe' },
  { id: 'pulse-radar', label: 'Radar Wave + Clean Pill' },
  { id: 'kinetic-ribbon', label: 'Kinetic Skewed Ribbon' },
  { id: 'minimal-line', label: 'Minimalist Glowing Beam' },
  { id: 'floating-card-3d', label: '3D Extruded Floating Pill' },
  { id: 'glitch-rgb', label: 'RGB Cyber Glitch Bar' },
  { id: 'breaking-ticker', label: 'Breaking News Live Ticker' },
  { id: 'gradient-wave', label: 'Aurora Gradient Wave Pill' },
  { id: 'editorial-brackets', label: 'Kinetic Corner Brackets' },
  { id: 'cyber-hud', label: 'Cyber HUD Tech Frame' },
  { id: 'verified-creator', label: 'Verified Check Creator Bar' },
  { id: 'underline-brush', label: 'Signature Brush Sweep' },
  { id: 'double-slash', label: 'Pro Sports Double Slash' },
  { id: 'podcast-wave', label: 'Live Audio Equalizer Bar' },
  { id: 'outline-stroke', label: 'Hollow Neon Outline Pill' },
  { id: 'typewriter-tag', label: 'Documentary Cursor Reveal' },
];

export const SOCIAL_PLATFORM_CATALOG: Array<{
  id: SocialPlatformId;
  name: string;
  primaryColor: string;
  accentColor: string;
}> = [
  { id: 'youtube', name: 'YouTube', primaryColor: '#DC2626', accentColor: '#FF4D4D' },
  { id: 'instagram', name: 'Instagram', primaryColor: '#E1306C', accentColor: '#F59E0B' },
  { id: 'tiktok', name: 'TikTok', primaryColor: '#0F172A', accentColor: '#25F4EE' },
  { id: 'facebook', name: 'Facebook', primaryColor: '#1877F2', accentColor: '#38BDF8' },
  { id: 'x', name: 'X / Twitter', primaryColor: '#0F172A', accentColor: '#38BDF8' },
  { id: 'whatsapp', name: 'WhatsApp', primaryColor: '#25D366', accentColor: '#128C7E' },
  { id: 'linkedin', name: 'LinkedIn', primaryColor: '#0A66C2', accentColor: '#38BDF8' },
  { id: 'snapchat', name: 'Snapchat', primaryColor: '#FACC15', accentColor: '#EAB308' },
  { id: 'telegram', name: 'Telegram', primaryColor: '#229ED9', accentColor: '#38BDF8' },
  { id: 'twitch', name: 'Twitch', primaryColor: '#9146FF', accentColor: '#C084FC' },
  { id: 'pinterest', name: 'Pinterest', primaryColor: '#E60023', accentColor: '#FB7185' },
  { id: 'threads', name: 'Threads', primaryColor: '#18181B', accentColor: '#A1A1AA' },
];

export const LOWER_THIRD_PRESET_STYLE_SPECS: Array<{
  variant: LowerThirdVariant;
  idSuffix: string;
  shortTitle: string;
  textColor: string;
  description: string;
}> = [
  {
    variant: 'ring-orbit',
    idSuffix: 'orbit',
    shortTitle: 'Orbit Ring',
    textColor: '#0F172A',
    description: 'Transparent circle badge, counter-orbiting rings & sliding white banner',
  },
  {
    variant: 'logo-pill',
    idSuffix: 'pill',
    shortTitle: 'Clean Pill',
    textColor: '#0F172A',
    description: 'Bold rounded platform icon with sleek sliding white capsule bar',
  },
  {
    variant: 'neon-glow-bar',
    idSuffix: 'neon',
    shortTitle: 'Neon Pulse',
    textColor: '#FFFFFF',
    description: 'Transparent glowing neon-ring badge with animated luminous edge runner',
  },
  {
    variant: 'glass-frosted',
    idSuffix: 'glass',
    shortTitle: 'Glass Blur',
    textColor: '#FFFFFF',
    description: 'Translucent frosted glass capsule with specular shine sweep',
  },
  {
    variant: 'split-flap',
    idSuffix: 'split',
    shortTitle: 'Split Tab',
    textColor: '#0F172A',
    description: 'Kinetic two-stage unfolding tab with crisp colored trailing accent',
  },
  {
    variant: 'pulse-radar',
    idSuffix: 'radar',
    shortTitle: 'Radar Wave',
    textColor: '#0F172A',
    description: 'Expanding sonar radar pulse rings with clean sliding white capsule',
  },
  {
    variant: 'kinetic-ribbon',
    idSuffix: 'kinetic',
    shortTitle: 'Kinetic Slash',
    textColor: '#0F172A',
    description: 'Angled broadcast parallelogram ribbon with dual sliding speed slashes',
  },
  {
    variant: 'minimal-line',
    idSuffix: 'minimal',
    shortTitle: 'Minimal Beam',
    textColor: '#FFFFFF',
    description: 'Borderless floating icon with animated horizontal glow beam reveal',
  },
  {
    variant: 'floating-card-3d',
    idSuffix: '3d',
    shortTitle: '3D Float',
    textColor: '#0F172A',
    description: '3D layered capsule with gentle hovering motion & glossy highlight',
  },
  {
    variant: 'glitch-rgb',
    idSuffix: 'glitch',
    shortTitle: 'RGB Glitch',
    textColor: '#FFFFFF',
    description: 'High-energy cyan/magenta cyber glitch bar with laser scan sweep',
  },
  {
    variant: 'breaking-ticker',
    idSuffix: 'news',
    shortTitle: 'Live Ticker',
    textColor: '#0F172A',
    description: 'Broadcast live-pulse bar with bold sliding dual-tone ribbon accent',
  },
  {
    variant: 'gradient-wave',
    idSuffix: 'gradient',
    shortTitle: 'Aurora Pill',
    textColor: '#FFFFFF',
    description: 'Flowing live multi-stop gradient capsule with glossy sweep highlight',
  },
  {
    variant: 'editorial-brackets',
    idSuffix: 'brackets',
    shortTitle: 'Brackets Reveal',
    textColor: '#FFFFFF',
    description: 'Zero-fill kinetic expanding corner brackets around bold floating text',
  },
  {
    variant: 'cyber-hud',
    idSuffix: 'hud',
    shortTitle: 'Cyber HUD',
    textColor: '#FFFFFF',
    description: 'Notched sci-fi viewfinder corners with animated scanline telemetry rail',
  },
  {
    variant: 'verified-creator',
    idSuffix: 'verified',
    shortTitle: 'Verified Check',
    textColor: '#0F172A',
    description: 'Floating creator pill with popping animated blue checkmark seal',
  },
  {
    variant: 'underline-brush',
    idSuffix: 'brush',
    shortTitle: 'Brush Sweep',
    textColor: '#FFFFFF',
    description: 'No-background floating handle with animated luminous paint stroke underline',
  },
  {
    variant: 'double-slash',
    idSuffix: 'slash',
    shortTitle: 'Sports Slash',
    textColor: '#0F172A',
    description: 'Pro broadcast twin speed slashes launching a beveled action strip',
  },
  {
    variant: 'podcast-wave',
    idSuffix: 'wave',
    shortTitle: 'Audio Wave',
    textColor: '#FFFFFF',
    description: 'Translucent creator bar with live dancing equalizer spectrum bars',
  },
  {
    variant: 'outline-stroke',
    idSuffix: 'stroke',
    shortTitle: 'Hollow Neon',
    textColor: '#FFFFFF',
    description: 'Transparent interior pill with animated luminous rotating gradient border',
  },
  {
    variant: 'typewriter-tag',
    idSuffix: 'cursor',
    shortTitle: 'Cursor Tag',
    textColor: '#FFFFFF',
    description: 'Clean backgroundless documentary tag with animated blinking cursor rule',
  },
];

const SOCIAL_LOWER_THIRD_PRESETS: StickerPresetInfo[] = SOCIAL_PLATFORM_CATALOG.flatMap((plat) =>
  LOWER_THIRD_PRESET_STYLE_SPECS.map((spec) => ({
    id: `lt-${plat.id}-${spec.idSuffix}`,
    label: `${plat.name} · ${spec.shortTitle}`,
    emoji: '',
    category: 'Lower Third' as const,
    kind: 'social-lower-third' as const,
    socialPlatform: plat.id,
    lowerThirdVariant: spec.variant,
    description: `${plat.name}: ${spec.description} (transparent, no bg)`,
    primaryColor:
      spec.variant === 'logo-pill' && plat.id === 'youtube' ? '#FF0000' : plat.primaryColor,
    accentColor: plat.accentColor,
    textColor: spec.textColor,
    showBadgeBg: false,
    defaultSize: 132,
  }))
);

export type SubscribeButtonVariant =
  | 'classic-red'
  | 'dark-bell'
  | 'white-click'
  | 'cursor-click'
  | 'like-sub-bar'
  | 'channel-card'
  | 'neon-cyber'
  | 'gold-vip'
  | 'glass-blur'
  | 'shorts-cta'
  | 'button-3d'
  | 'minimal-outline'
  | 'urdu-bell'
  | 'teal-studio'
  | 'join-duo'
  | 'glitch-rgb';

export type AudioWaveStyle =
  | 'classic-bars'
  | 'mirror-eq'
  | 'smooth-sine'
  | 'circular-ring'
  | 'voice-note'
  | 'spotify-bar'
  | 'podcast-mic'
  | 'cyber-led'
  | 'oscilloscope'
  | 'bass-ripples'
  | 'vu-meter'
  | 'tiktok-rgb'
  | 'liquid-ribbon'
  | 'dot-matrix'
  | 'dj-strip'
  | 'ai-orb'
  | 'mp3-player'
  | 'mp3-player-borderless'
  | 'spectrum-arc'
  | 'vinyl-spin'
  | 'cassette-tape'
  | 'equalizer-3d'
  | 'heart-ecg'
  | 'neon-pill-eq'
  | 'stereo-wings'
  | 'beat-rings'
  | 'pure-wave'
  | 'white-mic-wave';

export const AUDIO_WAVE_STYLE_OPTIONS: Array<{ id: AudioWaveStyle; label: string }> = [
  { id: 'classic-bars', label: 'Classic Equalizer Bars' },
  { id: 'mirror-eq', label: 'Mirror Center Equalizer' },
  { id: 'smooth-sine', label: 'Smooth Neon Sine Wave' },
  { id: 'circular-ring', label: 'Circular Beat Ring (NCS)' },
  { id: 'voice-note', label: 'Voice Note Waveform' },
  { id: 'spotify-bar', label: 'Spotify / Music Bar Wave' },
  { id: 'podcast-mic', label: 'Podcast Studio Stereo Wave' },
  { id: 'cyber-led', label: 'LED Matrix VU Equalizer' },
  { id: 'oscilloscope', label: 'Oscilloscope Bass Pulse' },
  { id: 'bass-ripples', label: 'Subwoofer Bass Ripples' },
  { id: 'vu-meter', label: 'Retro Analog VU Meter' },
  { id: 'tiktok-rgb', label: 'TikTok / Reels RGB Wave' },
  { id: 'liquid-ribbon', label: 'Lo-Fi Liquid Ribbon Wave' },
  { id: 'dot-matrix', label: 'Minimal Dot Matrix Wave' },
  { id: 'dj-strip', label: 'DJ Track Beat Waveform' },
  { id: 'ai-orb', label: 'AI Voice Harmonic Ribbon' },
  { id: 'mp3-player', label: 'MP3 Player + Audio Wave' },
  { id: 'mp3-player-borderless', label: 'mp3-2 (Media Player + Wave, No Border)' },
  { id: 'spectrum-arc', label: 'Rainbow Spectrum Arc' },
  { id: 'vinyl-spin', label: 'Spinning Vinyl Record + Beat Bars' },
  { id: 'cassette-tape', label: 'Retro Cassette Tape Deck' },
  { id: 'equalizer-3d', label: '3D Glowing Capsule Equalizer' },
  { id: 'heart-ecg', label: 'Heartbeat ECG Pulse Wave' },
  { id: 'neon-pill-eq', label: 'Floating Neon Pill Soundbar' },
  { id: 'stereo-wings', label: 'Symmetrical Stereo Wings Wave' },
  { id: 'beat-rings', label: 'Triple Sonic Beat Rings' },
  { id: 'pure-wave', label: 'PURE WAVE (No Outline, No Text)' },
  { id: 'white-mic-wave', label: 'White Mic + Audio Wave' },
];

export interface StickerConfig {
  stickerId: string;
  label: string;
  emoji?: string;
  category: StickerCategory;
  kind: StickerStyleKind;
  waveStyle?: AudioWaveStyle;
  subscribeVariant?: SubscribeButtonVariant;
  socialPlatform?: SocialPlatformId;
  lowerThirdVariant?: LowerThirdVariant;
  size: number;
  primaryColor: string;
  accentColor: string;
  textColor: string;
  showBadgeBg?: boolean;
}

export interface StickerPresetInfo {
  id: string;
  label: string;
  emoji?: string;
  category: StickerCategory;
  kind: StickerStyleKind;
  waveStyle?: AudioWaveStyle;
  subscribeVariant?: SubscribeButtonVariant;
  socialPlatform?: SocialPlatformId;
  lowerThirdVariant?: LowerThirdVariant;
  description: string;
  primaryColor: string;
  accentColor: string;
  textColor: string;
  showBadgeBg?: boolean;
  defaultSize?: number;
  defaultCombo?: ClipAnimationPreset;
}

export const FAMOUS_STICKERS: StickerPresetInfo[] = [
  // Subscribe Buttons Collection (Vector-drawn + Animated)
  {
    id: 'sub-classic-red',
    label: 'SUBSCRIBE',
    emoji: '▶',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'classic-red',
    description: 'Classic red subscribe pill with crisp white play icon',
    primaryColor: '#EF4444',
    accentColor: '#B91C1C',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'sub-animated-cursor',
    label: 'SUBSCRIBE',
    emoji: '🔔',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'cursor-click',
    description: 'Animated cursor glides in, clicks Subscribe to Subscribed & rings bell',
    primaryColor: '#EF4444',
    accentColor: '#FACC15',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 128,
  },
  {
    id: 'sub-yt-dark-bell',
    label: 'SUBSCRIBE',
    emoji: '🔔',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'dark-bell',
    description: 'Sleek charcoal dark pill with red play dot & ringing golden bell',
    primaryColor: '#18181B',
    accentColor: '#EF4444',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
  },
  {
    id: 'sub-yt-white-click',
    label: 'SUBSCRIBE',
    emoji: '✓',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'white-click',
    description: 'Clean white studio button with animated click burst to Subscribed',
    primaryColor: '#FFFFFF',
    accentColor: '#EF4444',
    textColor: '#0F172A',
    showBadgeBg: true,
    defaultSize: 126,
  },
  {
    id: 'sub-like-share-bar',
    label: 'SUBSCRIBE',
    emoji: '👍',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'like-sub-bar',
    description: 'Full creator action bar with Like thumb, Subscribe & ringing bell',
    primaryColor: '#EF4444',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
  },
  {
    id: 'sub-channel-card',
    label: 'MY CHANNEL',
    emoji: '🔔',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'channel-card',
    description: 'Modern channel banner card with avatar badge, Subscribe & bell',
    primaryColor: '#EF4444',
    accentColor: '#14B8A6',
    textColor: '#F8FAFC',
    showBadgeBg: true,
    defaultSize: 122,
  },
  {
    id: 'sub-neon-cyber',
    label: 'SUBSCRIBE',
    emoji: '⚡',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'neon-cyber',
    description: 'Dark glowing neon cyan-to-magenta gaming Subscribe button',
    primaryColor: '#22D3EE',
    accentColor: '#EC4899',
    textColor: '#F8FAFC',
    showBadgeBg: true,
    defaultSize: 126,
  },
  {
    id: 'sub-gold-vip',
    label: 'SUBSCRIBE',
    emoji: '★',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'gold-vip',
    description: 'Luxury brushed gold gradient Subscribe button with light sweep',
    primaryColor: '#F59E0B',
    accentColor: '#FEF08A',
    textColor: '#1C1917',
    showBadgeBg: true,
    defaultSize: 126,
  },
  {
    id: 'sub-glass-blur',
    label: 'SUBSCRIBE',
    emoji: '▶',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'glass-blur',
    description: 'Frosted translucent glass pill with red play icon for cinematic shots',
    primaryColor: '#FFFFFF',
    accentColor: '#EF4444',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
  },
  {
    id: 'sub-shorts-vertical',
    label: 'SUBSCRIBE NOW',
    emoji: '▶',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'shorts-cta',
    description: 'Bold vertical-ready Reels & Shorts gradient Subscribe CTA',
    primaryColor: '#FF004F',
    accentColor: '#F97316',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
    defaultCombo: 'pop-bounce',
  },
  {
    id: 'sub-3d-press',
    label: 'SUBSCRIBE',
    emoji: '▶',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'button-3d',
    description: 'Tactile 3D extruded red Subscribe button with press-down animation',
    primaryColor: '#EF4444',
    accentColor: '#991B1B',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
  },
  {
    id: 'sub-minimal-outline',
    label: 'SUBSCRIBE',
    emoji: '▶',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'minimal-outline',
    description: 'Clean minimal transparent outline Subscribe button for vlogs & docs',
    primaryColor: '#FFFFFF',
    accentColor: '#EF4444',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
  },
  {
    id: 'sub-urdu-hindi',
    label: 'سبسکرائب کریں',
    emoji: '🔔',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'urdu-bell',
    description: 'Urdu Subscribe button pill with animated golden notification bell',
    primaryColor: '#DC2626',
    accentColor: '#FACC15',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
  },
  {
    id: 'sub-teal-studio',
    label: 'FOLLOW & SUB',
    emoji: '🔔',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'teal-studio',
    description: 'Refined dark slate & teal studio Subscribe & Follow button',
    primaryColor: '#14B8A6',
    accentColor: '#0F172A',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
  },
  {
    id: 'sub-join-member',
    label: 'SUBSCRIBE',
    emoji: '★',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'join-duo',
    description: 'Dual Join membership + Subscribe pill with ringing bell',
    primaryColor: '#EF4444',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
  },
  {
    id: 'sub-glitch-rgb',
    label: 'SUBSCRIBE',
    emoji: '▶',
    category: 'Subscribe',
    kind: 'subscribe-btn',
    subscribeVariant: 'glitch-rgb',
    description: 'Dynamic cyan/crimson RGB glitch Subscribe button for gaming & tech',
    primaryColor: '#06B6D4',
    accentColor: '#F43F5E',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
  },
  // Animated Transparent Social Media Lower Thirds (12 Platforms x 10 Animated Styles = 120 Presets, No Background)
  ...SOCIAL_LOWER_THIRD_PRESETS,
  // Social & Creator Stickers
  {
    id: 'sub-youtube',
    label: 'SUBSCRIBE',
    emoji: '▶',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Classic red creator subscribe button',
    primaryColor: '#EF4444',
    accentColor: '#DC2626',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 120,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'bell-notify',
    label: 'TURN ON BELL',
    emoji: '🔔',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Notification bell alert callout',
    primaryColor: '#F59E0B',
    accentColor: '#D97706',
    textColor: '#0F172A',
    showBadgeBg: true,
    defaultSize: 118,
    defaultCombo: 'wiggle-jiggle',
  },
  {
    id: 'like-thumb',
    label: 'LIKE',
    emoji: '👍',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Blue thumbs-up reaction pill',
    primaryColor: '#2563EB',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
    defaultCombo: 'pop-bounce',
  },
  {
    id: 'love-heart',
    label: 'LOVE',
    emoji: '❤️',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Glowing crimson heart reaction',
    primaryColor: '#E11D48',
    accentColor: '#FB7185',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
    defaultCombo: 'heartbeat-loop',
  },
  {
    id: 'follow-plus',
    label: 'FOLLOW +',
    emoji: '✨',
    category: 'Social',
    kind: 'neon-tag',
    description: 'Iridescent creator follow pill',
    primaryColor: '#6366F1',
    accentColor: '#EC4899',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 118,
  },
  {
    id: 'share-arrow',
    label: 'SHARE',
    emoji: '↗',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Share this reel callout',
    primaryColor: '#0284C7',
    accentColor: '#22D3EE',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 112,
  },
  {
    id: 'comment-bubble',
    label: 'COMMENT',
    emoji: '💬',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Interactive comment prompt sticker',
    primaryColor: '#1E293B',
    accentColor: '#38BDF8',
    textColor: '#F8FAFC',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'live-dot',
    label: 'LIVE',
    emoji: '●',
    category: 'Social',
    kind: 'hud-indicator',
    description: 'Live stream broadcast badge',
    primaryColor: '#DC2626',
    accentColor: '#FCA5A5',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 112,
    defaultCombo: 'blink-strobe',
  },
  {
    id: 'link-in-bio',
    label: 'LINK IN BIO',
    emoji: '🔗',
    category: 'Social',
    kind: 'neon-tag',
    description: 'Short-form reel link pointer pill',
    primaryColor: '#9333EA',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'watch-next',
    label: 'WATCH NEXT',
    emoji: '⏭',
    category: 'Social',
    kind: 'pill-badge',
    description: 'End-screen next video sticker',
    primaryColor: '#0F172A',
    accentColor: '#F59E0B',
    textColor: '#FEF3C7',
    showBadgeBg: true,
    defaultSize: 114,
  },
  {
    id: 'verified-check',
    label: 'VERIFIED',
    emoji: '✓',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Blue verified badge seal',
    primaryColor: '#0EA5E9',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
  },
  {
    id: 'sound-on',
    label: 'SOUND ON',
    emoji: '🔊',
    category: 'Social',
    kind: 'neon-tag',
    description: 'Reels / TikTok audio on sticker',
    primaryColor: '#059669',
    accentColor: '#34D399',
    textColor: '#ECFDF5',
    showBadgeBg: true,
    defaultSize: 114,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'social-instagram',
    label: 'INSTAGRAM',
    emoji: '📸',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Instagram gradient profile & story sticker',
    primaryColor: '#E1306C',
    accentColor: '#F77737',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'social-reels',
    label: 'IG REELS',
    emoji: '🎬',
    category: 'Social',
    kind: 'neon-tag',
    description: 'Instagram Reels creator badge',
    primaryColor: '#833AB4',
    accentColor: '#FD1D1D',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'social-tiktok',
    label: 'TIKTOK',
    emoji: '🎵',
    category: 'Social',
    kind: 'neon-tag',
    description: 'TikTok cyan & magenta neon badge',
    primaryColor: '#25F4EE',
    accentColor: '#FE2C55',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 118,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'social-youtube',
    label: 'YOUTUBE',
    emoji: '▶',
    category: 'Social',
    kind: 'pill-badge',
    description: 'YouTube channel badge pill',
    primaryColor: '#FF0000',
    accentColor: '#B91C1C',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 118,
  },
  {
    id: 'social-shorts',
    label: 'YT SHORTS',
    emoji: '⚡',
    category: 'Social',
    kind: 'pill-badge',
    description: 'YouTube Shorts vertical creator tag',
    primaryColor: '#FF0033',
    accentColor: '#FB7185',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'social-facebook',
    label: 'FACEBOOK',
    emoji: '👍',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Facebook blue page follow sticker',
    primaryColor: '#1877F2',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'social-whatsapp',
    label: 'WHATSAPP',
    emoji: '💬',
    category: 'Social',
    kind: 'pill-badge',
    description: 'WhatsApp green chat & channel pill',
    primaryColor: '#25D366',
    accentColor: '#128C7E',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'social-snapchat',
    label: 'SNAPCHAT',
    emoji: '👻',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Snapchat bright yellow ghost badge',
    primaryColor: '#FFFC00',
    accentColor: '#FACC15',
    textColor: '#0F172A',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'social-x-twitter',
    label: 'FOLLOW ON 𝕏',
    emoji: '𝕏',
    category: 'Social',
    kind: 'neon-tag',
    description: 'X / Twitter handle & thread pill',
    primaryColor: '#38BDF8',
    accentColor: '#E2E8F0',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
  },
  {
    id: 'social-telegram',
    label: 'TELEGRAM',
    emoji: '✈️',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Telegram channel join sticker',
    primaryColor: '#26A5E4',
    accentColor: '#0284C7',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'social-discord',
    label: 'DISCORD',
    emoji: '🎮',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Discord server community invite pill',
    primaryColor: '#5865F2',
    accentColor: '#818CF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'social-twitch',
    label: 'TWITCH',
    emoji: '👾',
    category: 'Social',
    kind: 'neon-tag',
    description: 'Twitch live gaming stream badge',
    primaryColor: '#9146FF',
    accentColor: '#C084FC',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'social-linkedin',
    label: 'LINKEDIN',
    emoji: '💼',
    category: 'Social',
    kind: 'pill-badge',
    description: 'LinkedIn professional connect sticker',
    primaryColor: '#0A66C2',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
  },
  {
    id: 'social-threads',
    label: 'THREADS',
    emoji: '@',
    category: 'Social',
    kind: 'neon-tag',
    description: 'Meta Threads conversation tag',
    primaryColor: '#E2E8F0',
    accentColor: '#94A3B8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
  },
  {
    id: 'social-pinterest',
    label: 'PINTEREST',
    emoji: '📌',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Pinterest board pin callout',
    primaryColor: '#E60023',
    accentColor: '#FB7185',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
  },
  {
    id: 'social-reddit',
    label: 'REDDIT',
    emoji: '👽',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Reddit community upvote badge',
    primaryColor: '#FF4500',
    accentColor: '#F97316',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
  },
  {
    id: 'social-spotify',
    label: 'SPOTIFY',
    emoji: '🎧',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Spotify podcast & music listen tag',
    primaryColor: '#1DB954',
    accentColor: '#15803D',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'social-dm-me',
    label: 'DM ME',
    emoji: '✉️',
    category: 'Social',
    kind: 'neon-tag',
    description: 'Direct message CTA sticker',
    primaryColor: '#6366F1',
    accentColor: '#EC4899',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
  },
  {
    id: 'social-tap-here',
    label: 'TAP HERE',
    emoji: '👆',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Interactive story tap pointer',
    primaryColor: '#0EA5E9',
    accentColor: '#6366F1',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
    defaultCombo: 'pop-bounce',
  },
  {
    id: 'social-double-tap',
    label: 'DOUBLE TAP',
    emoji: '❤️',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Reels double tap heart CTA',
    primaryColor: '#E11D48',
    accentColor: '#F43F5E',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
    defaultCombo: 'heartbeat-loop',
  },
  {
    id: 'social-save-post',
    label: 'SAVE POST',
    emoji: '🔖',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Bookmark save reel callout',
    primaryColor: '#F59E0B',
    accentColor: '#FBBF24',
    textColor: '#0F172A',
    showBadgeBg: true,
    defaultSize: 114,
  },
  {
    id: 'social-repost',
    label: 'REPOST',
    emoji: '🔁',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Repost & share viral tag',
    primaryColor: '#10B981',
    accentColor: '#34D399',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
  },

  // Viral Reactions & Emojis
  {
    id: 'fire-hot',
    label: 'FIRE',
    emoji: '🔥',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Flaming hot viral reaction',
    primaryColor: '#F97316',
    accentColor: '#FACC15',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 138,
    defaultCombo: 'float-hover',
  },
  {
    id: 'hundred-100',
    label: '100%',
    emoji: '💯',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Classic 100 keep-it-real reaction',
    primaryColor: '#EF4444',
    accentColor: '#F97316',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 136,
    defaultCombo: 'tada-celebrate',
  },
  {
    id: 'mind-blown',
    label: 'MIND BLOWN',
    emoji: '🤯',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Exploding head reaction emoji',
    primaryColor: '#A855F7',
    accentColor: '#EC4899',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 138,
  },
  {
    id: 'laugh-tears',
    label: 'HAHA',
    emoji: '😂',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Tears of joy comedy reaction',
    primaryColor: '#FACC15',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 138,
    defaultCombo: 'wiggle-jiggle',
  },
  {
    id: 'clap-applause',
    label: 'BRAVO',
    emoji: '👏',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Applause celebration hands',
    primaryColor: '#F59E0B',
    accentColor: '#FDE68A',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 136,
  },
  {
    id: 'star-eyes',
    label: 'WOW',
    emoji: '🤩',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Star-struck amazement emoji',
    primaryColor: '#FBBF24',
    accentColor: '#F43F5E',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 138,
  },
  {
    id: 'party-popper',
    label: 'PARTY',
    emoji: '🎉',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Celebration confetti popper',
    primaryColor: '#EC4899',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 138,
    defaultCombo: 'tada-celebrate',
  },
  {
    id: 'shocked-omg',
    label: 'OMG!',
    emoji: '😱',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Shocked viral reaction emoji',
    primaryColor: '#38BDF8',
    accentColor: '#818CF8',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 138,
  },
  {
    id: 'sparkles-magic',
    label: 'MAGIC',
    emoji: '✨',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Aesthetic glowing sparkles',
    primaryColor: '#FDE047',
    accentColor: '#A855F7',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 136,
    defaultCombo: 'flash-pulse',
  },
  {
    id: 'rocket-boost',
    label: 'BOOST',
    emoji: '🚀',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Launch rocket sticker',
    primaryColor: '#38BDF8',
    accentColor: '#F43F5E',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 136,
    defaultCombo: 'float-hover',
  },
  {
    id: 'trophy-win',
    label: 'WINNER',
    emoji: '🏆',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Gold championship trophy',
    primaryColor: '#F59E0B',
    accentColor: '#FEF08A',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 138,
  },
  {
    id: 'crown-king',
    label: 'VIP KING',
    emoji: '👑',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Royal golden crown sticker',
    primaryColor: '#FBBF24',
    accentColor: '#F59E0B',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 136,
  },

  // Callouts & Badges
  {
    id: 'badge-new',
    label: 'NEW!',
    emoji: '★',
    category: 'Badges',
    kind: 'callout-stamp',
    description: 'Bright fresh release stamp',
    primaryColor: '#10B981',
    accentColor: '#34D399',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
  },
  {
    id: 'badge-hot',
    label: 'HOT 🔥',
    category: 'Badges',
    kind: 'callout-stamp',
    description: 'Trending hot callout tag',
    primaryColor: '#EA580C',
    accentColor: '#FACC15',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
  },
  {
    id: 'badge-sale',
    label: '50% OFF',
    emoji: '🏷️',
    category: 'Badges',
    kind: 'callout-stamp',
    description: 'Promo discount burst tag',
    primaryColor: '#E11D48',
    accentColor: '#F43F5E',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
    defaultCombo: 'rubber-band',
  },
  {
    id: 'badge-top1',
    label: 'TOP #1',
    emoji: '🏅',
    category: 'Badges',
    kind: 'callout-stamp',
    description: 'Gold #1 ranked ribbon sticker',
    primaryColor: '#D97706',
    accentColor: '#FDE047',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
  },
  {
    id: 'badge-warning',
    label: 'WARNING',
    emoji: '⚠️',
    category: 'Badges',
    kind: 'callout-stamp',
    description: 'Alert attention hazard badge',
    primaryColor: '#FACC15',
    accentColor: '#0F172A',
    textColor: '#0F172A',
    showBadgeBg: true,
    defaultSize: 120,
  },
  {
    id: 'badge-breaking',
    label: 'BREAKING',
    emoji: '⚡',
    category: 'Badges',
    kind: 'callout-stamp',
    description: 'Bold breaking news banner',
    primaryColor: '#B91C1C',
    accentColor: '#FFFFFF',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
  },
  {
    id: 'badge-vs',
    label: 'VS',
    category: 'Badges',
    kind: 'neon-tag',
    description: 'Comparison battle emblem',
    primaryColor: '#2563EB',
    accentColor: '#EC4899',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 128,
  },
  {
    id: 'badge-protip',
    label: 'PRO TIP',
    emoji: '💡',
    category: 'Badges',
    kind: 'neon-tag',
    description: 'Tutorial creator tip callout',
    primaryColor: '#4F46E5',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 118,
  },
  {
    id: 'badge-vip',
    label: 'VIP',
    emoji: '💎',
    category: 'Badges',
    kind: 'neon-tag',
    description: 'Luxury diamond VIP seal',
    primaryColor: '#7C3AED',
    accentColor: '#FDE047',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 120,
  },
  {
    id: 'badge-247',
    label: '24/7',
    category: 'Badges',
    kind: 'callout-stamp',
    description: 'Always-on neon clock stamp',
    primaryColor: '#0891B2',
    accentColor: '#22D3EE',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 118,
  },

  // Arrows & HUD
  {
    id: 'arrow-curved',
    label: 'Curved Arrow',
    emoji: '↪',
    category: 'Arrows',
    kind: 'arrow-vector',
    description: 'Glowing curved callout pointer arrow',
    primaryColor: '#FACC15',
    accentColor: '#F97316',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 144,
    defaultCombo: 'float-hover',
  },
  {
    id: 'arrow-right',
    label: 'Arrow Right',
    emoji: '➔',
    category: 'Arrows',
    kind: 'arrow-vector',
    description: 'Bold neon directional vector arrow',
    primaryColor: '#38BDF8',
    accentColor: '#A855F7',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 144,
  },
  {
    id: 'arrow-up',
    label: 'Point Up',
    emoji: '⬆',
    category: 'Arrows',
    kind: 'arrow-vector',
    description: 'Bold neon upward highlight arrow',
    primaryColor: '#EC4899',
    accentColor: '#F43F5E',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 144,
  },
  {
    id: 'pointer-tap',
    label: 'TAP HERE',
    emoji: '👆',
    category: 'Arrows',
    kind: 'emoji-badge',
    description: 'Interactive finger tap callout',
    primaryColor: '#38BDF8',
    accentColor: '#FFFFFF',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 120,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'hud-rec',
    label: 'REC',
    emoji: '●',
    category: 'Arrows',
    kind: 'hud-indicator',
    description: 'DSLR camera recording viewfinder badge',
    primaryColor: '#EF4444',
    accentColor: '#FFFFFF',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
    defaultCombo: 'blink-strobe',
  },
  {
    id: 'hud-target',
    label: 'FOCUS',
    emoji: '◎',
    category: 'Arrows',
    kind: 'hud-indicator',
    description: 'Glowing circular target reticle',
    primaryColor: '#22D3EE',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 148,
    defaultCombo: 'spin-orbit',
  },
  {
    id: 'five-stars',
    label: '5 STARS',
    emoji: '★★★★★',
    category: 'Arrows',
    kind: 'star-rating',
    description: 'Glowing five-star review strip',
    primaryColor: '#FACC15',
    accentColor: '#F59E0B',
    textColor: '#FEF08A',
    showBadgeBg: true,
    defaultSize: 120,
  },
  {
    id: 'bolt-energy',
    label: 'ENERGY',
    emoji: '⚡',
    category: 'Arrows',
    kind: 'emoji-badge',
    description: 'High-voltage electric lightning bolt',
    primaryColor: '#FACC15',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 140,
    defaultCombo: 'flash-pulse',
  },

  // Famous & Essential Audio Wave Stickers
  {
    id: 'wave-mp3-player',
    label: 'MP3',
    emoji: '🎵',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'mp3-player',
    description: 'MP3 player deck with spinning vinyl disc, play controls, live timer & animated audio wave',
    primaryColor: '#38BDF8',
    accentColor: '#A855F7',
    textColor: '#F8FAFC',
    showBadgeBg: true,
    defaultSize: 215,
  },
  {
    id: 'wave-mp3-2',
    label: 'mp3-2',
    emoji: '🎵',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'mp3-player-borderless',
    description: 'Clean borderless media player deck with animated audio wave, scrubber & play controls (mp3-2)',
    primaryColor: '#38BDF8',
    accentColor: '#A855F7',
    textColor: '#F8FAFC',
    showBadgeBg: false,
    defaultSize: 215,
  },
  {
    id: 'wave-pure-clean',
    label: 'PURE WAVE',
    emoji: '',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'pure-wave',
    description: 'Clean minimal audio wave bars with NO outline, NO background box, and NO text',
    primaryColor: '#38BDF8',
    accentColor: '#A855F7',
    textColor: '#F8FAFC',
    showBadgeBg: false,
    defaultSize: 195,
  },
  {
    id: 'wave-white-mic',
    label: 'WHITE MIC WAVE',
    emoji: '',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'white-mic-wave',
    description: 'Clean pure white microphone icon with animated white audio wave bars (no box or text)',
    primaryColor: '#FFFFFF',
    accentColor: '#F8FAFC',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 210,
  },
  {
    id: 'wave-classic-eq',
    label: 'EQUALIZER',
    emoji: '🎵',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'classic-bars',
    description: 'Classic vertical neon spectrum equalizer bars',
    primaryColor: '#38BDF8',
    accentColor: '#6366F1',
    textColor: '#E0F2FE',
    showBadgeBg: true,
    defaultSize: 185,
  },
  {
    id: 'wave-mirror-tiktok',
    label: 'MUSIC BEAT',
    emoji: '🎶',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'mirror-eq',
    description: 'Symmetrical center-mirrored Reels & TikTok visualizer bars',
    primaryColor: '#EC4899',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 195,
  },
  {
    id: 'wave-smooth-sine',
    label: 'VOICE FLOW',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'smooth-sine',
    description: 'Silky multi-layered glowing harmonic sine wave',
    primaryColor: '#22D3EE',
    accentColor: '#A855F7',
    textColor: '#F8FAFC',
    showBadgeBg: false,
    defaultSize: 200,
  },
  {
    id: 'wave-circular-ncs',
    label: 'BASS DROP',
    emoji: '🎧',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'circular-ring',
    description: 'Iconic NCS / Trap circular radial beat spectrum ring',
    primaryColor: '#38BDF8',
    accentColor: '#EC4899',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 205,
  },
  {
    id: 'wave-voice-note',
    label: '0:15 VOICE',
    emoji: '▶',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'voice-note',
    description: 'WhatsApp / Messenger voice note playback waveform pill',
    primaryColor: '#25D366',
    accentColor: '#34D399',
    textColor: '#ECFDF5',
    showBadgeBg: true,
    defaultSize: 195,
  },
  {
    id: 'wave-spotify-code',
    label: 'NOW PLAYING',
    emoji: '🎧',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'spotify-bar',
    description: 'Spotify-style scannable track waveform card',
    primaryColor: '#1DB954',
    accentColor: '#4ADE80',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 195,
  },
  {
    id: 'wave-podcast-onair',
    label: 'PODCAST',
    emoji: '🎙️',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'podcast-mic',
    description: 'Broadcast studio microphone with dual stereo waves',
    primaryColor: '#F59E0B',
    accentColor: '#F43F5E',
    textColor: '#FEF3C7',
    showBadgeBg: true,
    defaultSize: 200,
  },
  {
    id: 'wave-cyber-led',
    label: 'LED VU METER',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'cyber-led',
    description: 'Retro-cyber segmented LED matrix equalizer with peak caps',
    primaryColor: '#10B981',
    accentColor: '#F43F5E',
    textColor: '#F8FAFC',
    showBadgeBg: true,
    defaultSize: 190,
  },
  {
    id: 'wave-oscilloscope',
    label: 'PULSE LINE',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'oscilloscope',
    description: 'High-energy beat oscilloscope / sound pulse line',
    primaryColor: '#FACC15',
    accentColor: '#F97316',
    textColor: '#FEF9C3',
    showBadgeBg: false,
    defaultSize: 195,
  },
  {
    id: 'wave-bass-ripples',
    label: 'SUB BASS',
    emoji: '🔊',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'bass-ripples',
    description: 'Concentric pulsing subwoofer shockwave rings',
    primaryColor: '#8B5CF6',
    accentColor: '#22D3EE',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 195,
  },
  {
    id: 'wave-vu-analog',
    label: 'STEREO VU',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'vu-meter',
    description: 'Classic vintage analog dual-needle VU sound meter',
    primaryColor: '#FBBF24',
    accentColor: '#EF4444',
    textColor: '#FEF3C7',
    showBadgeBg: true,
    defaultSize: 190,
  },
  {
    id: 'wave-tiktok-rgb',
    label: 'ORIGINAL SOUND',
    emoji: '🎵',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'tiktok-rgb',
    description: 'Viral TikTok cyan & magenta chromatic offset wave',
    primaryColor: '#25F4EE',
    accentColor: '#FE2C55',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 195,
  },
  {
    id: 'wave-liquid-lofi',
    label: 'LO-FI CHILL',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'liquid-ribbon',
    description: 'Smooth gradient-filled aesthetic lo-fi ribbon wave',
    primaryColor: '#60A5FA',
    accentColor: '#C084FC',
    textColor: '#F1F5F9',
    showBadgeBg: false,
    defaultSize: 195,
  },
  {
    id: 'wave-dot-matrix',
    label: 'VLOG AUDIO',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'dot-matrix',
    description: 'Clean minimal floating dot-grid sound visualizer',
    primaryColor: '#E2E8F0',
    accentColor: '#38BDF8',
    textColor: '#F8FAFC',
    showBadgeBg: false,
    defaultSize: 190,
  },
  {
    id: 'wave-dj-waveform',
    label: 'DJ MIX WAVE',
    emoji: '🎛️',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'dj-strip',
    description: 'Club DJ deck high-density beat track waveform strip',
    primaryColor: '#06B6D4',
    accentColor: '#F97316',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 205,
  },
  {
    id: 'wave-ai-siri',
    label: 'AI VOICE',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'ai-orb',
    description: 'Iridescent Siri / AI assistant flowing voice energy wave',
    primaryColor: '#22D3EE',
    accentColor: '#EC4899',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 200,
  },
  // Extra Audio Wave Stickers (New!)
  {
    id: 'wave-spectrum-arc',
    label: 'SPECTRUM ARC',
    emoji: '🌈',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'spectrum-arc',
    description: 'Semi-circular DJ rainbow audio spectrum analyzer arc',
    primaryColor: '#06B6D4',
    accentColor: '#EC4899',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 205,
  },
  {
    id: 'wave-vinyl-spin',
    label: 'VINYL BEAT',
    emoji: '💿',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'vinyl-spin',
    description: 'Spinning retro vinyl LP disc with glowing radial beat bars',
    primaryColor: '#F59E0B',
    accentColor: '#22D3EE',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 200,
  },
  {
    id: 'wave-cassette-deck',
    label: 'MIXTAPE 90S',
    emoji: '📼',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'cassette-tape',
    description: 'Classic 90s cassette tape deck with dual spinning reels & live wave',
    primaryColor: '#F97316',
    accentColor: '#38BDF8',
    textColor: '#F8FAFC',
    showBadgeBg: true,
    defaultSize: 215,
  },
  {
    id: 'wave-equalizer-3d',
    label: '3D EQ STUDIO',
    emoji: '📊',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'equalizer-3d',
    description: 'Glowing stacked LED capsule equalizer columns with peak caps',
    primaryColor: '#10B981',
    accentColor: '#FACC15',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 205,
  },
  {
    id: 'wave-heart-ecg',
    label: 'PULSE ECG',
    emoji: '💓',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'heart-ecg',
    description: 'Live neon heartbeat ECG pulse monitor sweep line',
    primaryColor: '#F43F5E',
    accentColor: '#FB7185',
    textColor: '#FFE4E6',
    showBadgeBg: false,
    defaultSize: 205,
  },
  {
    id: 'wave-neon-pill',
    label: 'SOUNDBAR NEON',
    emoji: '🔊',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'neon-pill-eq',
    description: 'Sleek floating glass pill equalizer bar for reels & lyrics',
    primaryColor: '#38BDF8',
    accentColor: '#A855F7',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 210,
  },
  {
    id: 'wave-stereo-wings',
    label: 'STEREO WINGS',
    emoji: '🎧',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'stereo-wings',
    description: 'Symmetrical mirrored wing beat bars radiating from center',
    primaryColor: '#22D3EE',
    accentColor: '#F43F5E',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 215,
  },
  {
    id: 'wave-sonic-rings',
    label: 'SONIC RINGS',
    emoji: '🌀',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'beat-rings',
    description: 'Triple concentric pulsing neon subwoofer soundwave rings',
    primaryColor: '#A855F7',
    accentColor: '#22D3EE',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 195,
  },
  {
    id: 'wave-gold-podcast',
    label: 'GOLD PODCAST',
    emoji: '🎙️',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'podcast-mic',
    description: 'Luxury gold & obsidian stereo studio podcast waveform',
    primaryColor: '#FBBF24',
    accentColor: '#F97316',
    textColor: '#FEF3C7',
    showBadgeBg: true,
    defaultSize: 205,
  },
  {
    id: 'wave-emerald-bass',
    label: 'BASS DROP EQ',
    emoji: '🔥',
    category: 'Audio Wave',
    kind: 'audio-wave',
    waveStyle: 'classic-bars',
    description: 'High-contrast emerald-to-cyan club bass equalizer bars',
    primaryColor: '#10B981',
    accentColor: '#06B6D4',
    textColor: '#ECFDF5',
    showBadgeBg: false,
    defaultSize: 200,
  },
  // Famous Social, Viral, Badge, Reaction & Arrow Stickers
  {
    id: 'social-follow-me',
    label: 'FOLLOW ME',
    emoji: '➕',
    category: 'Social',
    kind: 'neon-tag',
    description: 'Glowing viral Follow Me creator callout pill',
    primaryColor: '#0EA5E9',
    accentColor: '#22D3EE',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'social-like-share',
    label: 'LIKE & SHARE',
    emoji: '👍',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Clean creator engagement Like & Share badge',
    primaryColor: '#2563EB',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
  },
  {
    id: 'social-comment-below',
    label: 'COMMENT BELOW',
    emoji: '💬',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Eye-catching comment call-to-action pill',
    primaryColor: '#7C3AED',
    accentColor: '#C084FC',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
  },
  {
    id: 'social-link-in-bio',
    label: 'LINK IN BIO',
    emoji: '🔗',
    category: 'Social',
    kind: 'neon-tag',
    description: 'High-converting Link in Bio neon reels sticker',
    primaryColor: '#EC4899',
    accentColor: '#F472B6',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
    defaultCombo: 'float-hover',
  },
  {
    id: 'social-save-this',
    label: 'SAVE THIS',
    emoji: '🔖',
    category: 'Social',
    kind: 'pill-badge',
    description: 'Bookmark Save This reminder badge for tutorials',
    primaryColor: '#10B981',
    accentColor: '#34D399',
    textColor: '#052E16',
    showBadgeBg: true,
    defaultSize: 120,
  },
  {
    id: 'social-watch-full',
    label: 'WATCH FULL VIDEO',
    emoji: '🎬',
    category: 'Social',
    kind: 'callout-stamp',
    description: 'Teaser trailer Watch Full Video callout badge',
    primaryColor: '#EF4444',
    accentColor: '#FCA5A5',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 128,
  },
  {
    id: 'badge-4k-uhd',
    label: '4K ULTRA HD',
    emoji: '✨',
    category: 'Badges',
    kind: 'hud-indicator',
    description: 'Broadcast studio 4K Ultra HD corner quality badge',
    primaryColor: '#0EA5E9',
    accentColor: '#F8FAFC',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 112,
  },
  {
    id: 'badge-breaking-news',
    label: 'BREAKING NEWS',
    emoji: '🚨',
    category: 'Badges',
    kind: 'callout-stamp',
    description: 'High-urgency red newsroom Breaking News alert stamp',
    primaryColor: '#DC2626',
    accentColor: '#FDE047',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 132,
    defaultCombo: 'blink-strobe',
  },
  {
    id: 'badge-live-stream',
    label: 'LIVE NOW',
    emoji: '🔴',
    category: 'Badges',
    kind: 'hud-indicator',
    description: 'Glowing broadcast LIVE NOW indicator pill',
    primaryColor: '#EF4444',
    accentColor: '#FCA5A5',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'badge-trending-1',
    label: 'TRENDING #1',
    emoji: '🔥',
    category: 'Badges',
    kind: 'neon-tag',
    description: 'Viral Trending #1 glowing flame badge',
    primaryColor: '#F97316',
    accentColor: '#FACC15',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
  },
  {
    id: 'badge-new-episode',
    label: 'NEW EPISODE',
    emoji: '🆕',
    category: 'Badges',
    kind: 'pill-badge',
    description: 'Fresh New Episode podcast & vlog release badge',
    primaryColor: '#14B8A6',
    accentColor: '#5EEAD4',
    textColor: '#042F2E',
    showBadgeBg: true,
    defaultSize: 122,
  },
  {
    id: 'badge-verified',
    label: 'VERIFIED',
    emoji: '✅',
    category: 'Badges',
    kind: 'pill-badge',
    description: 'Clean blue checkmark Verified creator badge',
    primaryColor: '#3B82F6',
    accentColor: '#93C5FD',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'badge-sale-50',
    label: '50% OFF',
    emoji: '🏷️',
    category: 'Badges',
    kind: 'callout-stamp',
    description: 'Bold promo e-commerce 50% OFF discount stamp',
    primaryColor: '#F59E0B',
    accentColor: '#FEF08A',
    textColor: '#1C1917',
    showBadgeBg: true,
    defaultSize: 122,
    defaultCombo: 'wiggle-jiggle',
  },
  {
    id: 'badge-5-stars',
    label: 'TOP RATED',
    emoji: '⭐',
    category: 'Badges',
    kind: 'star-rating',
    description: 'Five-star glowing Top Rated product review badge',
    primaryColor: '#FACC15',
    accentColor: '#F59E0B',
    textColor: '#FEF9C3',
    showBadgeBg: true,
    defaultSize: 124,
  },
  {
    id: 'react-100-viral',
    label: '100% REAL',
    emoji: '💯',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Viral 100% reaction sticker with bold pop',
    primaryColor: '#EF4444',
    accentColor: '#F87171',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
    defaultCombo: 'pop-bounce',
  },
  {
    id: 'react-boom-fire',
    label: 'VIRAL FIRE',
    emoji: '🔥',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Hype fire emoji burst reaction sticker',
    primaryColor: '#F97316',
    accentColor: '#FACC15',
    textColor: '#FFFFFF',
    showBadgeBg: false,
    defaultSize: 116,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'react-mind-blown',
    label: 'WOW!',
    emoji: '🤯',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Mind-blown shocked reaction sticker for big reveals',
    primaryColor: '#A855F7',
    accentColor: '#E879F9',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 116,
  },
  {
    id: 'react-trophy-win',
    label: 'WINNER',
    emoji: '🏆',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Golden trophy celebration winner sticker',
    primaryColor: '#F59E0B',
    accentColor: '#FDE047',
    textColor: '#FEF9C3',
    showBadgeBg: true,
    defaultSize: 118,
  },
  {
    id: 'react-clap-bravo',
    label: 'BRAVO!',
    emoji: '👏',
    category: 'Reactions',
    kind: 'emoji-badge',
    description: 'Applause reaction sticker for highlights & wins',
    primaryColor: '#10B981',
    accentColor: '#6EE7B7',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 114,
  },
  {
    id: 'arrow-swipe-up',
    label: 'SWIPE UP',
    emoji: '⬆️',
    category: 'Arrows',
    kind: 'arrow-vector',
    description: 'Animated neon Swipe Up pointer for Shorts & Reels',
    primaryColor: '#22D3EE',
    accentColor: '#0EA5E9',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 120,
    defaultCombo: 'float-hover',
  },
  {
    id: 'arrow-tap-here',
    label: 'TAP HERE',
    emoji: '👉',
    category: 'Arrows',
    kind: 'arrow-vector',
    description: 'Bright pointer arrow urging viewers to tap or click',
    primaryColor: '#FACC15',
    accentColor: '#F97316',
    textColor: '#1C1917',
    showBadgeBg: true,
    defaultSize: 120,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'arrow-look-here',
    label: 'LOOK HERE',
    emoji: '🎯',
    category: 'Arrows',
    kind: 'arrow-vector',
    description: 'Precision neon focus pointer for tutorials & highlights',
    primaryColor: '#EC4899',
    accentColor: '#A855F7',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 120,
  },
  // All Trending Creator, Reels, Gaming & Viral Stickers
  {
    id: 'trend-wait-for-it',
    label: 'WAIT FOR IT...',
    emoji: '⏳',
    category: 'Trending',
    kind: 'neon-tag',
    description: 'Viral hook sticker keeping viewers glued till the climax',
    primaryColor: '#EC4899',
    accentColor: '#8B5CF6',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'trend-pov',
    label: 'POV:',
    emoji: '🎬',
    category: 'Trending',
    kind: 'callout-stamp',
    description: 'Classic Reels & TikTok POV storytelling header stamp',
    primaryColor: '#0F172A',
    accentColor: '#38BDF8',
    textColor: '#F8FAFC',
    showBadgeBg: true,
    defaultSize: 120,
    defaultCombo: 'float-hover',
  },
  {
    id: 'trend-part-2',
    label: 'PART 2',
    emoji: '🔥',
    category: 'Trending',
    kind: 'pill-badge',
    description: 'Eye-catching fiery Part 2 continuation pill badge',
    primaryColor: '#F59E0B',
    accentColor: '#EF4444',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 120,
    defaultCombo: 'wiggle-jiggle',
  },
  {
    id: 'trend-story-time',
    label: 'STORY TIME',
    emoji: '📖',
    category: 'Trending',
    kind: 'pill-badge',
    description: 'Vibrant creator Story Time vlog & podcast opener pill',
    primaryColor: '#7C3AED',
    accentColor: '#EC4899',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
    defaultCombo: 'float-hover',
  },
  {
    id: 'trend-sound-on',
    label: 'SOUND ON',
    emoji: '🔊',
    category: 'Trending',
    kind: 'neon-tag',
    description: 'Crisp emerald neon Sound On intro prompt sticker',
    primaryColor: '#10B981',
    accentColor: '#22D3EE',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'trend-dont-scroll',
    label: "DON'T SCROLL!",
    emoji: '🛑',
    category: 'Trending',
    kind: 'callout-stamp',
    description: 'High-retention hook badge to stop feed scrolling',
    primaryColor: '#DC2626',
    accentColor: '#FDE047',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
    defaultCombo: 'tada-celebrate',
  },
  {
    id: 'trend-viral-edit',
    label: 'VIRAL EDIT',
    emoji: '⚡',
    category: 'Trending',
    kind: 'neon-tag',
    description: 'Electric RGB Viral Edit badge for velocity & beat edits',
    primaryColor: '#06B6D4',
    accentColor: '#F43F5E',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
    defaultCombo: 'spotlight-pulse',
  },
  {
    id: 'trend-trending-now',
    label: 'TRENDING #1',
    emoji: '🚀',
    category: 'Trending',
    kind: 'pill-badge',
    description: 'Blazing Trending #1 viral rocket creator sticker',
    primaryColor: '#EA580C',
    accentColor: '#FACC15',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'trend-watch-till-end',
    label: 'WATCH TILL END',
    emoji: '👀',
    category: 'Trending',
    kind: 'callout-stamp',
    description: 'Suspenseful Watch Till End completion booster badge',
    primaryColor: '#2563EB',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 128,
    defaultCombo: 'float-hover',
  },
  {
    id: 'trend-fyp-viral',
    label: '#FYP #VIRAL',
    emoji: '📱',
    category: 'Trending',
    kind: 'neon-tag',
    description: 'Iconic TikTok & Reels cyan-magenta #FYP neon tag',
    primaryColor: '#25F4EE',
    accentColor: '#FE2C55',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
    defaultCombo: 'spotlight-pulse',
  },
  {
    id: 'trend-clutch-gg',
    label: 'CLUTCH!',
    emoji: '🎮',
    category: 'Trending',
    kind: 'neon-tag',
    description: 'Esports hype Clutch highlight stamp for gaming clips',
    primaryColor: '#22D3EE',
    accentColor: '#A855F7',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
    defaultCombo: 'shake-quake',
  },
  {
    id: 'trend-mvp',
    label: 'MVP',
    emoji: '👑',
    category: 'Trending',
    kind: 'pill-badge',
    description: 'Golden Crown MVP trophy badge for top plays & wins',
    primaryColor: '#F59E0B',
    accentColor: '#FDE047',
    textColor: '#1C1917',
    showBadgeBg: true,
    defaultSize: 118,
    defaultCombo: 'tada-celebrate',
  },
  {
    id: 'trend-no-cap',
    label: 'NO CAP',
    emoji: '🧢',
    category: 'Trending',
    kind: 'pill-badge',
    description: 'Gen-Z viral No Cap street reaction sticker',
    primaryColor: '#1D4ED8',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 118,
    defaultCombo: 'rubber-band',
  },
  {
    id: 'trend-aesthetic-vibe',
    label: 'AESTHETIC',
    emoji: '🌸',
    category: 'Trending',
    kind: 'neon-tag',
    description: 'Soft rose pastel Aesthetic sticker for lifestyle & mini vlogs',
    primaryColor: '#F472B6',
    accentColor: '#C084FC',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
    defaultCombo: 'cinematic-breathe',
  },
  {
    id: 'trend-must-watch',
    label: 'MUST WATCH',
    emoji: '🎥',
    category: 'Trending',
    kind: 'callout-stamp',
    description: 'Bold crimson Must Watch stamp for trailers & highlights',
    primaryColor: '#E11D48',
    accentColor: '#FFFFFF',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'trend-mashallah',
    label: 'MASHALLAH',
    emoji: '🌙',
    category: 'Trending',
    kind: 'pill-badge',
    description: 'Elegant emerald & gold Mashallah sticker for family & Islamic reels',
    primaryColor: '#047857',
    accentColor: '#10B981',
    textColor: '#FEF3C7',
    showBadgeBg: true,
    defaultSize: 124,
    defaultCombo: 'cinematic-breathe',
  },
  {
    id: 'trend-jummah-mubarak',
    label: 'JUMMAH MUBARAK',
    emoji: '🕌',
    category: 'Trending',
    kind: 'neon-tag',
    description: 'Gold-trimmed emerald Jummah Mubarak greeting badge',
    primaryColor: '#065F46',
    accentColor: '#FBBF24',
    textColor: '#FEF9C3',
    showBadgeBg: true,
    defaultSize: 132,
    defaultCombo: 'float-hover',
  },
  {
    id: 'trend-subhanallah',
    label: 'SUBHANALLAH',
    emoji: '✨',
    category: 'Trending',
    kind: 'pill-badge',
    description: 'Peaceful teal & gold SubhanAllah spiritual aesthetic badge',
    primaryColor: '#0F766E',
    accentColor: '#FDE047',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 126,
    defaultCombo: 'cinematic-breathe',
  },
  {
    id: 'trend-exclusive-drop',
    label: 'NEW DROP',
    emoji: '💥',
    category: 'Trending',
    kind: 'neon-tag',
    description: 'Indigo & hot-pink New Drop release announcement badge',
    primaryColor: '#6366F1',
    accentColor: '#EC4899',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 120,
    defaultCombo: 'jello-loop',
  },
  {
    id: 'trend-save-share',
    label: 'SAVE & SHARE',
    emoji: '📲',
    category: 'Trending',
    kind: 'pill-badge',
    description: 'Algorithm-boosting Save & Share action callout',
    primaryColor: '#0EA5E9',
    accentColor: '#14B8A6',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 124,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'trend-follow-daily',
    label: 'FOLLOW FOR MORE',
    emoji: '🔔',
    category: 'Trending',
    kind: 'pill-badge',
    description: 'Creator growth Follow For More pill with bell cue',
    primaryColor: '#7C3AED',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 130,
    defaultCombo: 'wiggle-jiggle',
  },
  {
    id: 'trend-pro-tip',
    label: 'PRO TIP',
    emoji: '💡',
    category: 'Trending',
    kind: 'callout-stamp',
    description: 'Bright amber Pro Tip stamp for tutorials & tech guides',
    primaryColor: '#D97706',
    accentColor: '#FEF08A',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 118,
    defaultCombo: 'float-hover',
  },
  {
    id: 'trend-before-after',
    label: 'BEFORE / AFTER',
    emoji: '🪄',
    category: 'Trending',
    kind: 'neon-tag',
    description: 'Transformation Before / After comparison tag for edits & makeovers',
    primaryColor: '#334155',
    accentColor: '#38BDF8',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 130,
    defaultCombo: 'pulse-beat',
  },
  {
    id: 'trend-exclusive-alert',
    label: 'EXCLUSIVE',
    emoji: '🚨',
    category: 'Trending',
    kind: 'callout-stamp',
    description: 'Breaking Exclusive red-and-gold highlight news stamp',
    primaryColor: '#B91C1C',
    accentColor: '#FACC15',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 122,
    defaultCombo: 'blink-strobe',
  },
  {
    id: 'trend-so-funny',
    label: 'SO FUNNY',
    emoji: '😂',
    category: 'Trending',
    kind: 'emoji-badge',
    description: 'Trending laughing reaction meme sticker for comedy clips',
    primaryColor: '#F59E0B',
    accentColor: '#FDE047',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 118,
    defaultCombo: 'tada-celebrate',
  },
  {
    id: 'trend-love-this',
    label: 'LOVE THIS',
    emoji: '😍',
    category: 'Trending',
    kind: 'emoji-badge',
    description: 'Trending heart-eyes admiration reaction badge',
    primaryColor: '#EC4899',
    accentColor: '#F43F5E',
    textColor: '#FFFFFF',
    showBadgeBg: true,
    defaultSize: 118,
    defaultCombo: 'heartbeat-loop',
  },
];

export interface MediaAsset {
  id: string;
  name: string;
  type: MediaType;
  url: string;
  thumbnailUrl?: string;
  duration: number;
  width?: number;
  height?: number;
  waveform?: number[];
  motionVariant?: 'slate-sweep' | 'amber-horizon' | 'kinetic-grid';
  isSample?: boolean;
  defaultScale?: number;
  defaultOpacity?: number;
  defaultRotation?: number;
  defaultFadeIn?: number;
  defaultFadeOut?: number;
  defaultKenBurns?: KenBurnsPreset;
  defaultVolume?: number;
  defaultMuted?: boolean;
  defaultFilterPreset?: FilterPreset;
  defaultFxPreset?: VisualEffectPreset;
  defaultGlowColor?: string;
  defaultGlowIntensity?: number;
  defaultFramePreset?: FramePreset;
  defaultAnimationIn?: ClipAnimationPreset;
  defaultAnimationOut?: ClipAnimationPreset;
  defaultAnimationCombo?: ClipAnimationPreset;
  isCompound?: boolean;
  compoundChildren?: TimelineClip[];
  compoundFileCount?: number;
}

export type CaptionStylePreset =
  | 'classic-sub'
  | 'boxed-dark'
  | 'active-speech-box'
  | 'active-box-scale'
  | 'bold-highlight'
  | 'neon-karaoke'
  | 'progressive-fill'
  | 'underline-focus'
  | 'multi-line-story'
  | 'single-word-punch'
  | 'yellow-cinema'
  | 'minimal-clean'
  | 'reels-emerald-box'
  | 'tiktok-crimson-pop'
  | 'podcast-indigo-pill'
  | 'creator-amber-glow'
  | 'glass-pill-strip'
  | 'news-ticker-bar'
  | 'yellow-box-black'
  | 'white-paper-tag'
  | 'cinema-serif-drama'
  | 'mono-documentary'
  | 'urdu-arabic-clean'
  | 'cyber-violet-wave'
  | (string & {});

export type CaptionStyleCategory = 'Standard' | 'Active Speech' | 'Boxed' | 'Social' | 'Cinema';

export type CaptionPositionPreset = 'bottom' | 'center' | 'top' | 'custom';

export type CaptionLineMode = 'single-line' | 'two-line' | 'multi-line' | 'word-by-word';

export type CaptionActiveMode =
  | 'none'
  | 'word-color'
  | 'active-box'
  | 'active-box-scale'
  | 'underline-bar'
  | 'progressive-fill';

export interface CaptionStyleInfo {
  id: CaptionStylePreset;
  label: string;
  category: CaptionStyleCategory;
  description: string;
  accent: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: 500 | 600 | 700;
  color: string;
  hasScrim: boolean;
  scrimOpacity: number;
  bgColor: string;
  highlightColor: string;
  activeBoxColor: string;
  activeBoxRadius: number;
  outlineColor: string;
  outlineWidth: number;
  uppercase: boolean;
  wordHighlight: boolean;
  lineMode: CaptionLineMode;
  activeMode: CaptionActiveMode;
  builtIn?: boolean;
  downloadSize?: string;
}

const BASE_CAPTION_STYLE_PRESETS: CaptionStyleInfo[] = [
  {
    id: 'classic-sub',
    label: 'Classic Single-Line',
    category: 'Standard',
    description: 'Clean single-line subtitle with zero outline by default',
    accent: '#F8FAFC',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 44,
    fontWeight: 600,
    color: '#FFFFFF',
    hasScrim: false,
    scrimOpacity: 75,
    bgColor: '#090B10',
    highlightColor: '#38BDF8',
    activeBoxColor: '#0284C7',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: false,
    lineMode: 'single-line',
    activeMode: 'none',
    builtIn: true,
  },
  {
    id: 'active-speech-box',
    label: 'Active Speech Box',
    category: 'Active Speech',
    description: 'Jumping colored pill box highlights each word as spoken',
    accent: '#0EA5E9',
    fontFamily: 'Montserrat',
    fontSize: 48,
    fontWeight: 700,
    color: '#E2E8F0',
    hasScrim: true,
    scrimOpacity: 68,
    bgColor: '#090D16',
    highlightColor: '#FFFFFF',
    activeBoxColor: '#0EA5E9',
    activeBoxRadius: 10,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: true,
    lineMode: 'two-line',
    activeMode: 'active-box',
    builtIn: true,
  },
  {
    id: 'active-box-scale',
    label: 'Pop + Active Box',
    category: 'Active Speech',
    description: 'Active spoken word pops in size inside a bright highlight box',
    accent: '#8B5CF6',
    fontFamily: 'Outfit',
    fontSize: 50,
    fontWeight: 700,
    color: '#F8FAFC',
    hasScrim: false,
    scrimOpacity: 65,
    bgColor: '#090B10',
    highlightColor: '#FFFFFF',
    activeBoxColor: '#7C3AED',
    activeBoxRadius: 12,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: true,
    wordHighlight: true,
    lineMode: 'multi-line',
    activeMode: 'active-box-scale',
    builtIn: true,
  },
  {
    id: 'bold-highlight',
    label: 'Active Color Changer',
    category: 'Active Speech',
    description: 'Bold creator subtitles with live spoken word color change',
    accent: '#FACC15',
    fontFamily: 'Montserrat',
    fontSize: 52,
    fontWeight: 700,
    color: '#FFFFFF',
    hasScrim: false,
    scrimOpacity: 70,
    bgColor: '#090B10',
    highlightColor: '#FACC15',
    activeBoxColor: '#FACC15',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: true,
    wordHighlight: true,
    lineMode: 'multi-line',
    activeMode: 'word-color',
    builtIn: true,
  },
  {
    id: 'boxed-dark',
    label: 'Dark Strip Box',
    category: 'Boxed',
    description: 'High-contrast broadcast background subtitle strip',
    accent: '#94A3B8',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 40,
    fontWeight: 600,
    color: '#F8FAFC',
    hasScrim: true,
    scrimOpacity: 82,
    bgColor: '#090B10',
    highlightColor: '#38BDF8',
    activeBoxColor: '#0284C7',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: false,
    lineMode: 'two-line',
    activeMode: 'none',
    builtIn: true,
  },
  {
    id: 'yellow-cinema',
    label: 'Cinema Gold 2-Line',
    category: 'Cinema',
    description: 'Warm cinema yellow subtitle in balanced 2-line format',
    accent: '#FDE047',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 44,
    fontWeight: 600,
    color: '#FDE047',
    hasScrim: false,
    scrimOpacity: 75,
    bgColor: '#090B10',
    highlightColor: '#FFFFFF',
    activeBoxColor: '#CA8A04',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: false,
    lineMode: 'two-line',
    activeMode: 'none',
    builtIn: true,
  },
  {
    id: 'minimal-clean',
    label: 'Minimal Editorial',
    category: 'Standard',
    description: 'Clean lower-frame editorial caption typography',
    accent: '#CBD5E1',
    fontFamily: 'Outfit',
    fontSize: 38,
    fontWeight: 500,
    color: '#F8FAFC',
    hasScrim: false,
    scrimOpacity: 50,
    bgColor: '#090B10',
    highlightColor: '#38BDF8',
    activeBoxColor: '#0284C7',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: false,
    lineMode: 'single-line',
    activeMode: 'none',
    builtIn: true,
  },
  {
    id: 'multi-line-story',
    label: 'Multi-Line Story Block',
    category: 'Standard',
    description: 'Wrapped multi-line paragraph subtitles with dark card box',
    accent: '#60A5FA',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 40,
    fontWeight: 600,
    color: '#F8FAFC',
    hasScrim: true,
    scrimOpacity: 78,
    bgColor: '#090B10',
    highlightColor: '#38BDF8',
    activeBoxColor: '#2563EB',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: false,
    lineMode: 'multi-line',
    activeMode: 'none',
    builtIn: true,
  },
  {
    id: 'neon-karaoke',
    label: 'Neon Karaoke Box',
    category: 'Active Speech',
    description: 'Glowing cyan highlight box around active spoken word',
    accent: '#22D3EE',
    fontFamily: 'Outfit',
    fontSize: 48,
    fontWeight: 700,
    color: '#F8FAFC',
    hasScrim: true,
    scrimOpacity: 64,
    bgColor: '#0B1020',
    highlightColor: '#22D3EE',
    activeBoxColor: '#0891B2',
    activeBoxRadius: 10,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: true,
    lineMode: 'single-line',
    activeMode: 'active-box',
    builtIn: false,
    downloadSize: '18 KB',
  },
  {
    id: 'progressive-fill',
    label: 'Progressive Word Fill',
    category: 'Active Speech',
    description: 'Spoken words stay illuminated in sequence across the line',
    accent: '#34D399',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 46,
    fontWeight: 700,
    color: '#94A3B8',
    hasScrim: true,
    scrimOpacity: 72,
    bgColor: '#070A12',
    highlightColor: '#34D399',
    activeBoxColor: '#10B981',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: true,
    lineMode: 'multi-line',
    activeMode: 'progressive-fill',
    builtIn: false,
    downloadSize: '16 KB',
  },
  {
    id: 'underline-focus',
    label: 'Active Speech Underline',
    category: 'Active Speech',
    description: 'Clean bar underlines each word as it is spoken',
    accent: '#F43F5E',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 46,
    fontWeight: 700,
    color: '#FFFFFF',
    hasScrim: false,
    scrimOpacity: 60,
    bgColor: '#090B10',
    highlightColor: '#F43F5E',
    activeBoxColor: '#F43F5E',
    activeBoxRadius: 6,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: true,
    lineMode: 'single-line',
    activeMode: 'underline-bar',
    builtIn: false,
    downloadSize: '15 KB',
  },
  {
    id: 'cyber-violet-wave',
    label: 'Cyber Violet Wave',
    category: 'Active Speech',
    description: 'Electric violet active speech box with cyan text pop',
    accent: '#A855F7',
    fontFamily: 'Syne',
    fontSize: 48,
    fontWeight: 700,
    color: '#E2E8F0',
    hasScrim: true,
    scrimOpacity: 60,
    bgColor: '#0D081C',
    highlightColor: '#22D3EE',
    activeBoxColor: '#9333EA',
    activeBoxRadius: 12,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: true,
    lineMode: 'two-line',
    activeMode: 'active-box-scale',
    builtIn: false,
    downloadSize: '21 KB',
  },
  {
    id: 'single-word-punch',
    label: 'Single-Word Impact',
    category: 'Social',
    description: 'One large spoken word flashes at a time for reels & shorts',
    accent: '#EC4899',
    fontFamily: 'Oswald',
    fontSize: 66,
    fontWeight: 700,
    color: '#FFFFFF',
    hasScrim: false,
    scrimOpacity: 60,
    bgColor: '#090B10',
    highlightColor: '#FFFFFF',
    activeBoxColor: '#EC4899',
    activeBoxRadius: 12,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: true,
    wordHighlight: true,
    lineMode: 'word-by-word',
    activeMode: 'active-box-scale',
    builtIn: false,
    downloadSize: '22 KB',
  },
  {
    id: 'reels-emerald-box',
    label: 'Reels Emerald Box',
    category: 'Social',
    description: 'High-retention emerald pill box for short-form dialogue',
    accent: '#10B981',
    fontFamily: 'Montserrat',
    fontSize: 50,
    fontWeight: 700,
    color: '#F8FAFC',
    hasScrim: false,
    scrimOpacity: 65,
    bgColor: '#06120E',
    highlightColor: '#FFFFFF',
    activeBoxColor: '#059669',
    activeBoxRadius: 10,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: true,
    wordHighlight: true,
    lineMode: 'multi-line',
    activeMode: 'active-box',
    builtIn: false,
    downloadSize: '19 KB',
  },
  {
    id: 'tiktok-crimson-pop',
    label: 'Shorts Crimson Pop',
    category: 'Social',
    description: 'Punchy red-rose active speech box with scale pop',
    accent: '#FB7185',
    fontFamily: 'Bebas Neue',
    fontSize: 58,
    fontWeight: 700,
    color: '#FFFFFF',
    hasScrim: false,
    scrimOpacity: 65,
    bgColor: '#090B10',
    highlightColor: '#FFFFFF',
    activeBoxColor: '#E11D48',
    activeBoxRadius: 10,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: true,
    wordHighlight: true,
    lineMode: 'two-line',
    activeMode: 'active-box-scale',
    builtIn: false,
    downloadSize: '20 KB',
  },
  {
    id: 'podcast-indigo-pill',
    label: 'Podcast Indigo Pill',
    category: 'Social',
    description: 'Studio podcast look with indigo active box & dark scrim',
    accent: '#6366F1',
    fontFamily: 'Poppins',
    fontSize: 44,
    fontWeight: 600,
    color: '#E0E7FF',
    hasScrim: true,
    scrimOpacity: 74,
    bgColor: '#0B1024',
    highlightColor: '#FFFFFF',
    activeBoxColor: '#4F46E5',
    activeBoxRadius: 10,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: true,
    lineMode: 'two-line',
    activeMode: 'active-box',
    builtIn: false,
    downloadSize: '19 KB',
  },
  {
    id: 'creator-amber-glow',
    label: 'Creator Amber Changer',
    category: 'Social',
    description: 'Warm amber spoken-word color switcher on soft dark strip',
    accent: '#F59E0B',
    fontFamily: 'Outfit',
    fontSize: 48,
    fontWeight: 700,
    color: '#F1F5F9',
    hasScrim: true,
    scrimOpacity: 55,
    bgColor: '#0A0908',
    highlightColor: '#FBBF24',
    activeBoxColor: '#D97706',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: true,
    lineMode: 'multi-line',
    activeMode: 'word-color',
    builtIn: false,
    downloadSize: '17 KB',
  },
  {
    id: 'glass-pill-strip',
    label: 'Translucent Pill Strip',
    category: 'Boxed',
    description: 'Frosted dark translucent backdrop pill for clean interviews',
    accent: '#38BDF8',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 40,
    fontWeight: 600,
    color: '#F8FAFC',
    hasScrim: true,
    scrimOpacity: 52,
    bgColor: '#111827',
    highlightColor: '#38BDF8',
    activeBoxColor: '#0EA5E9',
    activeBoxRadius: 12,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: false,
    lineMode: 'single-line',
    activeMode: 'none',
    builtIn: false,
    downloadSize: '14 KB',
  },
  {
    id: 'news-ticker-bar',
    label: 'Broadcast Ticker Single',
    category: 'Boxed',
    description: 'Crisp single-line broadcast bar with navy slate backing',
    accent: '#3B82F6',
    fontFamily: 'Antonio',
    fontSize: 44,
    fontWeight: 700,
    color: '#FFFFFF',
    hasScrim: true,
    scrimOpacity: 88,
    bgColor: '#0F172A',
    highlightColor: '#60A5FA',
    activeBoxColor: '#2563EB',
    activeBoxRadius: 6,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: true,
    wordHighlight: false,
    lineMode: 'single-line',
    activeMode: 'none',
    builtIn: false,
    downloadSize: '15 KB',
  },
  {
    id: 'yellow-box-black',
    label: 'High-Contrast Gold Box',
    category: 'Boxed',
    description: 'Bold black text over vibrant yellow caption box strip',
    accent: '#FACC15',
    fontFamily: 'Montserrat',
    fontSize: 42,
    fontWeight: 700,
    color: '#090B10',
    hasScrim: true,
    scrimOpacity: 94,
    bgColor: '#FACC15',
    highlightColor: '#FFFFFF',
    activeBoxColor: '#111827',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: true,
    wordHighlight: false,
    lineMode: 'two-line',
    activeMode: 'none',
    builtIn: false,
    downloadSize: '16 KB',
  },
  {
    id: 'white-paper-tag',
    label: 'Clean White Tag',
    category: 'Boxed',
    description: 'Editorial dark ink typography on crisp white card box',
    accent: '#F8FAFC',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 40,
    fontWeight: 700,
    color: '#0F172A',
    hasScrim: true,
    scrimOpacity: 94,
    bgColor: '#F8FAFC',
    highlightColor: '#0284C7',
    activeBoxColor: '#E0F2FE',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: false,
    lineMode: 'single-line',
    activeMode: 'none',
    builtIn: false,
    downloadSize: '15 KB',
  },
  {
    id: 'cinema-serif-drama',
    label: 'Cinema Serif Drama',
    category: 'Cinema',
    description: 'Classic film-festival serif subtitles in 2-line format',
    accent: '#E2E8F0',
    fontFamily: 'Playfair Display',
    fontSize: 44,
    fontWeight: 600,
    color: '#F8FAFC',
    hasScrim: false,
    scrimOpacity: 60,
    bgColor: '#090B10',
    highlightColor: '#FDE68A',
    activeBoxColor: '#B45309',
    activeBoxRadius: 8,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: false,
    lineMode: 'two-line',
    activeMode: 'none',
    builtIn: false,
    downloadSize: '17 KB',
  },
  {
    id: 'mono-documentary',
    label: 'Documentary Mono',
    category: 'Cinema',
    description: 'Sharp monospace tech/doc style with subtle charcoal plate',
    accent: '#2DD4BF',
    fontFamily: 'JetBrains Mono',
    fontSize: 36,
    fontWeight: 600,
    color: '#E2E8F0',
    hasScrim: true,
    scrimOpacity: 76,
    bgColor: '#090D12',
    highlightColor: '#2DD4BF',
    activeBoxColor: '#0F766E',
    activeBoxRadius: 6,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: true,
    lineMode: 'multi-line',
    activeMode: 'progressive-fill',
    builtIn: false,
    downloadSize: '18 KB',
  },
  {
    id: 'urdu-arabic-clean',
    label: 'RTL Urdu/Arabic Clean',
    category: 'Cinema',
    description: 'Legible multi-line RTL broadcast strip with zero outline',
    accent: '#34D399',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 44,
    fontWeight: 600,
    color: '#FFFFFF',
    hasScrim: true,
    scrimOpacity: 74,
    bgColor: '#090C12',
    highlightColor: '#34D399',
    activeBoxColor: '#059669',
    activeBoxRadius: 10,
    outlineColor: '#050608',
    outlineWidth: 0,
    uppercase: false,
    wordHighlight: false,
    lineMode: 'two-line',
    activeMode: 'none',
    builtIn: true,
    downloadSize: '16 KB',
  },
];

interface CaptionPresetTheme {
  key: string;
  name: string;
  color: string;
  bgColor: string;
  highlightColor: string;
  activeBoxColor: string;
  outlineColor: string;
}

const CAPTION_PRESET_THEMES: CaptionPresetTheme[] = [
  { key: 'sky-pulse', name: 'Sky Pulse', color: '#FFFFFF', bgColor: '#090B10', highlightColor: '#38BDF8', activeBoxColor: '#0284C7', outlineColor: '#050608' },
  { key: 'solar-gold', name: 'Solar Gold', color: '#FFFFFF', bgColor: '#090B10', highlightColor: '#FACC15', activeBoxColor: '#EAB308', outlineColor: '#050608' },
  { key: 'neon-lime', name: 'Neon Lime', color: '#F8FAFC', bgColor: '#08110B', highlightColor: '#A3E635', activeBoxColor: '#65A30D', outlineColor: '#050608' },
  { key: 'cyber-rose', name: 'Cyber Rose', color: '#FFFFFF', bgColor: '#120710', highlightColor: '#FB7185', activeBoxColor: '#E11D48', outlineColor: '#050608' },
  { key: 'electric-cyan', name: 'Electric Cyan', color: '#FFFFFF', bgColor: '#061117', highlightColor: '#22D3EE', activeBoxColor: '#0891B2', outlineColor: '#050608' },
  { key: 'violet-spark', name: 'Violet Spark', color: '#FFFFFF', bgColor: '#10081B', highlightColor: '#C084FC', activeBoxColor: '#7C3AED', outlineColor: '#050608' },
  { key: 'coral-blaze', name: 'Coral Blaze', color: '#FFFFFF', bgColor: '#140907', highlightColor: '#FB923C', activeBoxColor: '#EA580C', outlineColor: '#050608' },
  { key: 'emerald-mint', name: 'Emerald Mint', color: '#FFFFFF', bgColor: '#061410', highlightColor: '#34D399', activeBoxColor: '#059669', outlineColor: '#050608' },
  { key: 'cobalt-pro', name: 'Cobalt Pro', color: '#FFFFFF', bgColor: '#091022', highlightColor: '#60A5FA', activeBoxColor: '#2563EB', outlineColor: '#050608' },
  { key: 'magenta-pop', name: 'Magenta Pop', color: '#FFFFFF', bgColor: '#180614', highlightColor: '#F472B6', activeBoxColor: '#DB2777', outlineColor: '#050608' },
  { key: 'amber-cinema', name: 'Amber Cinema', color: '#FEF3C7', bgColor: '#0E0A06', highlightColor: '#FBBF24', activeBoxColor: '#D97706', outlineColor: '#050608' },
  { key: 'ice-ivory', name: 'Ice Ivory', color: '#F1F5F9', bgColor: '#0B1018', highlightColor: '#7DD3FC', activeBoxColor: '#0369A1', outlineColor: '#050608' },
  { key: 'obsidian-ink', name: 'Obsidian Gold', color: '#111827', bgColor: '#FACC15', highlightColor: '#FFFFFF', activeBoxColor: '#111827', outlineColor: '#000000' },
  { key: 'paper-cobalt', name: 'Paper Cobalt', color: '#0F172A', bgColor: '#F8FAFC', highlightColor: '#2563EB', activeBoxColor: '#DBEAFE', outlineColor: '#050608' },
  { key: 'ruby-velvet', name: 'Ruby Velvet', color: '#FFF1F2', bgColor: '#18070B', highlightColor: '#F43F5E', activeBoxColor: '#BE123C', outlineColor: '#050608' },
  { key: 'mint-frost', name: 'Mint Frost', color: '#ECFDF5', bgColor: '#071411', highlightColor: '#2DD4BF', activeBoxColor: '#0D9488', outlineColor: '#050608' },
];

function buildExtendedCaptionPresets(): CaptionStyleInfo[] {
  const specs: Array<{
    prefix: string;
    labelSuffix: string;
    category: CaptionStyleCategory;
    activeMode: CaptionActiveMode;
    lineMode: CaptionLineMode;
    fontFamily: string;
    fontSize: number;
    fontWeight: 500 | 600 | 700;
    hasScrim: boolean;
    scrimOpacity: number;
    activeBoxRadius: number;
    outlineWidth: number;
    uppercase: boolean;
    description: string;
    count: number;
    themeOffset: number;
  }> = [
    // 1. Active Speech Box Editions (20)
    {
      prefix: 'activebox-pro',
      labelSuffix: 'Active Box',
      category: 'Active Speech',
      activeMode: 'active-box',
      lineMode: 'single-line',
      fontFamily: 'Montserrat',
      fontSize: 44,
      fontWeight: 700,
      hasScrim: true,
      scrimOpacity: 74,
      activeBoxRadius: 10,
      outlineWidth: 0,
      uppercase: true,
      description: 'Crisp active spoken-word highlight box over dark slate plate',
      count: 16,
      themeOffset: 0,
    },
    // 2. Pop + Active Speech Box Editions (19)
    {
      prefix: 'popbox-reel',
      labelSuffix: 'Pop Box',
      category: 'Social',
      activeMode: 'active-box-scale',
      lineMode: 'word-by-word',
      fontFamily: 'Syne',
      fontSize: 52,
      fontWeight: 700,
      hasScrim: false,
      scrimOpacity: 0,
      activeBoxRadius: 14,
      outlineWidth: 4,
      uppercase: true,
      description: 'Punchy kinetic word zoom inside glowing speech box for Reels & Shorts',
      count: 16,
      themeOffset: 3,
    },
    // 3. Active Word Color Changer Editions (16)
    {
      prefix: 'wordshift-clean',
      labelSuffix: 'Word Shift',
      category: 'Active Speech',
      activeMode: 'word-color',
      lineMode: 'two-line',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 44,
      fontWeight: 700,
      hasScrim: false,
      scrimOpacity: 0,
      activeBoxRadius: 8,
      outlineWidth: 3,
      uppercase: false,
      description: 'Direct active spoken word color highlight for high legibility',
      count: 16,
      themeOffset: 1,
    },
    // 4. Progressive Word Fill Karaoke Editions (16)
    {
      prefix: 'progfill-karaoke',
      labelSuffix: 'Karaoke Fill',
      category: 'Active Speech',
      activeMode: 'progressive-fill',
      lineMode: 'single-line',
      fontFamily: 'Outfit',
      fontSize: 46,
      fontWeight: 700,
      hasScrim: true,
      scrimOpacity: 68,
      activeBoxRadius: 10,
      outlineWidth: 0,
      uppercase: false,
      description: 'Words progressively lock into highlight color as voice speaks',
      count: 16,
      themeOffset: 5,
    },
    // 5. Active Word Underline Bar Editions (15)
    {
      prefix: 'underline-focus',
      labelSuffix: 'Underline FX',
      category: 'Active Speech',
      activeMode: 'underline-bar',
      lineMode: 'single-line',
      fontFamily: 'Poppins',
      fontSize: 42,
      fontWeight: 600,
      hasScrim: true,
      scrimOpacity: 72,
      activeBoxRadius: 6,
      outlineWidth: 0,
      uppercase: false,
      description: 'Precision glowing underline bar tracks the active spoken word',
      count: 15,
      themeOffset: 2,
    },
    // 6. Social Creators Bold Punch (16)
    {
      prefix: 'social-creator',
      labelSuffix: 'Creator Punch',
      category: 'Social',
      activeMode: 'word-color',
      lineMode: 'word-by-word',
      fontFamily: 'Bebas Neue',
      fontSize: 56,
      fontWeight: 700,
      hasScrim: false,
      scrimOpacity: 0,
      activeBoxRadius: 12,
      outlineWidth: 5,
      uppercase: true,
      description: 'Bold condensed social creator word-by-word punch caption',
      count: 16,
      themeOffset: 4,
    },
    // 7. Social Capsule Active Box (14)
    {
      prefix: 'social-capsule',
      labelSuffix: 'Capsule Box',
      category: 'Social',
      activeMode: 'active-box',
      lineMode: 'two-line',
      fontFamily: 'Antonio',
      fontSize: 46,
      fontWeight: 700,
      hasScrim: true,
      scrimOpacity: 82,
      activeBoxRadius: 20,
      outlineWidth: 0,
      uppercase: true,
      description: 'Full pill capsule active speech box with sleek creator plate',
      count: 14,
      themeOffset: 6,
    },
    // 8. Boxed Lower-Third & Broadcast Plates (14)
    {
      prefix: 'boxed-studio',
      labelSuffix: 'Studio Plate',
      category: 'Boxed',
      activeMode: 'active-box',
      lineMode: 'single-line',
      fontFamily: 'Oswald',
      fontSize: 42,
      fontWeight: 600,
      hasScrim: true,
      scrimOpacity: 90,
      activeBoxRadius: 6,
      outlineWidth: 0,
      uppercase: true,
      description: 'Studio broadcast backdrop plate with framed spoken-word box',
      count: 14,
      themeOffset: 7,
    },
    // 9. Cinema Editorial Serif & Documentary Mono (14)
    {
      prefix: 'cinema-luxe',
      labelSuffix: 'Cinema Luxe',
      category: 'Cinema',
      activeMode: 'word-color',
      lineMode: 'two-line',
      fontFamily: 'Playfair Display',
      fontSize: 44,
      fontWeight: 600,
      hasScrim: false,
      scrimOpacity: 55,
      activeBoxRadius: 8,
      outlineWidth: 0,
      uppercase: false,
      description: 'Film-grade editorial serif subtitle with gentle spoken accent',
      count: 14,
      themeOffset: 8,
    },
    // 10. Clean Standard Broadcast (14)
    {
      prefix: 'standard-broadcast',
      labelSuffix: 'Clean Sub',
      category: 'Standard',
      activeMode: 'none',
      lineMode: 'two-line',
      fontFamily: 'Lora',
      fontSize: 42,
      fontWeight: 600,
      hasScrim: true,
      scrimOpacity: 64,
      activeBoxRadius: 8,
      outlineWidth: 0,
      uppercase: false,
      description: 'Balanced 2-line broadcast subtitle with clean backdrop plate',
      count: 14,
      themeOffset: 9,
    },
  ];

  // Exact count = 16 + 16 + 16 + 16 + 15 + 16 + 14 + 14 + 14 + 14 = 151 (+ 24 base = 175 presets!)
  const extra: CaptionStyleInfo[] = [];
  for (const spec of specs) {
    for (let i = 0; i < spec.count; i++) {
      const theme = CAPTION_PRESET_THEMES[(i + spec.themeOffset) % CAPTION_PRESET_THEMES.length];
      const useDarkTextOnBrightPlate = theme.key === 'obsidian-ink' || theme.key === 'paper-cobalt';
      const hasOutline = spec.outlineWidth > 0 && !useDarkTextOnBrightPlate;
      const boxDarkPlate = !useDarkTextOnBrightPlate && spec.activeMode === 'active-box' && theme.key === 'ice-ivory';
      extra.push({
        id: `${spec.prefix}-${theme.key}`,
        label: `${theme.name} ${spec.labelSuffix}`,
        category: spec.category,
        description: `${spec.description} — ${theme.name} palette`,
        accent: theme.highlightColor,
        fontFamily: i % 3 === 1 && spec.prefix === 'cinema-luxe'
          ? 'Cormorant Garamond'
          : i % 3 === 2 && spec.prefix === 'cinema-luxe'
          ? 'JetBrains Mono'
          : spec.fontFamily,
        fontSize: spec.fontSize,
        fontWeight: spec.fontWeight,
        color: theme.color,
        hasScrim: spec.hasScrim || useDarkTextOnBrightPlate,
        scrimOpacity: useDarkTextOnBrightPlate ? 94 : boxDarkPlate ? 82 : spec.scrimOpacity,
        bgColor: theme.bgColor,
        highlightColor:
          spec.activeMode === 'active-box' || spec.activeMode === 'active-box-scale'
            ? useDarkTextOnBrightPlate && theme.key === 'paper-cobalt'
              ? '#1E3A8A'
              : '#FFFFFF'
            : theme.highlightColor,
        activeBoxColor: theme.activeBoxColor,
        activeBoxRadius: spec.activeBoxRadius,
        outlineColor: theme.outlineColor,
        outlineWidth: hasOutline ? spec.outlineWidth : 0,
        uppercase: spec.uppercase,
        wordHighlight: spec.activeMode !== 'none',
        lineMode: spec.lineMode,
        activeMode: spec.activeMode,
        builtIn: true,
      });
    }
  }
  return extra;
}

export const CAPTION_STYLE_PRESETS: CaptionStyleInfo[] = [
  ...BASE_CAPTION_STYLE_PRESETS.map((preset) => ({ ...preset, builtIn: true })),
  ...buildExtendedCaptionPresets(),
];

export interface TextConfig {
  text: string;
  fontFamily: TextFontFamily;
  fontSize: number;
  fontWeight: 500 | 600 | 700;
  color: string;
  align: 'left' | 'center' | 'right';
  hasScrim: boolean;
  scrimOpacity: number;
  animation: TextAnimation;
  isCaption?: boolean;
  captionStyle?: CaptionStylePreset;
  captionPosition?: CaptionPositionPreset;
  captionX?: number;
  captionY?: number;
  captionLineMode?: CaptionLineMode;
  captionActiveMode?: CaptionActiveMode;
  captionHighlightColor?: string;
  captionActiveBoxColor?: string;
  captionActiveBoxRadius?: number;
  captionBgColor?: string;
  captionOutlineColor?: string;
  captionOutlineWidth?: number;
  captionUppercase?: boolean;
  captionWordHighlight?: boolean;
  captionSafeMargin?: number;
  captionScale?: number;
  textDirection?: 'auto' | 'ltr' | 'rtl';
  detectedLanguage?: string;
  socialPlatform?: SocialPlatformId;
  lowerThirdVariant?: LowerThirdVariant;
  lowerThirdBadgeIcon?: LowerThirdBadgeIcon;
  lowerThirdPrimaryColor?: string;
  lowerThirdAccentColor?: string;
}

export type KeyframeEasing =
  | 'ease-in-out'
  | 'linear'
  | 'ease-in'
  | 'ease-out'
  | 'cubic-bezier'
  | 'bounce'
  | 'hold';

export const KEYFRAME_EASING_OPTIONS: Array<{
  id: KeyframeEasing;
  label: string;
  description: string;
}> = [
  { id: 'ease-in-out', label: 'Smooth', description: 'Silky S-curve ease in & out' },
  { id: 'linear', label: 'Linear', description: 'Constant mechanical velocity' },
  { id: 'ease-in', label: 'Ease In', description: 'Slow launch accelerating into target' },
  { id: 'ease-out', label: 'Ease Out', description: 'Fast punch settling softly' },
  { id: 'cubic-bezier', label: 'Speed Ramp', description: 'Dramatic viral exponential snap curve' },
  { id: 'bounce', label: 'Bounce', description: 'Playful spring overshoot settle' },
  { id: 'hold', label: 'Hold', description: 'Instant stop-motion step jump' },
];

export type FamousKeyframePresetId =
  | 'zoom-in-smooth'
  | 'zoom-out-reveal'
  | 'ken-burns-drift'
  | 'beat-pulse-loop'
  | 'whip-slide-in'
  | 'dutch-tilt-zoom'
  | 'fade-rise-in'
  | 'pop-bounce-in'
  | 'impact-shake'
  | 'spin-360'
  | 'slide-across'
  | 'fade-arch';

export interface FamousKeyframePreset {
  id: FamousKeyframePresetId;
  label: string;
  description: string;
  defaultEasing: KeyframeEasing;
}

export const FAMOUS_KEYFRAME_PRESETS: FamousKeyframePreset[] = [
  {
    id: 'zoom-in-smooth',
    label: 'Smooth Zoom In',
    description: 'Gradual 100% -> 124% push in',
    defaultEasing: 'ease-in-out',
  },
  {
    id: 'zoom-out-reveal',
    label: 'Dramatic Zoom Out',
    description: 'Wide reveal 128% -> 100%',
    defaultEasing: 'ease-out',
  },
  {
    id: 'ken-burns-drift',
    label: 'Ken Burns Pan & Zoom',
    description: 'Documentary 104% -> 120% diagonal drift',
    defaultEasing: 'ease-in-out',
  },
  {
    id: 'beat-pulse-loop',
    label: 'Beat Pulse Pump',
    description: 'Rhythmic mid-clip 100% -> 116% -> 100% beat',
    defaultEasing: 'cubic-bezier',
  },
  {
    id: 'whip-slide-in',
    label: 'Whip Slide Enter',
    description: 'Fast off-screen glide into center',
    defaultEasing: 'ease-out',
  },
  {
    id: 'dutch-tilt-zoom',
    label: 'Dutch Tilt Zoom',
    description: 'Dynamic zoom with -5° to +4° cinema tilt',
    defaultEasing: 'ease-in-out',
  },
  {
    id: 'fade-rise-in',
    label: 'Fade & Rise In',
    description: 'Opacity 0% -> 100% with gentle upward float',
    defaultEasing: 'ease-out',
  },
  {
    id: 'pop-bounce-in',
    label: 'Pop Bounce In',
    description: 'Snappy 35% -> 108% -> 100% overshoot pop',
    defaultEasing: 'bounce',
  },
  {
    id: 'impact-shake',
    label: 'Impact Camera Shake',
    description: 'High-energy beat drop multi-keyframe jolt',
    defaultEasing: 'linear',
  },
  {
    id: 'spin-360',
    label: '360° Spin Turn',
    description: 'Full 360-degree rotation turn with zoom dip',
    defaultEasing: 'cubic-bezier',
  },
  {
    id: 'slide-across',
    label: 'Pan Left -> Right',
    description: 'Smooth horizontal camera sweep across frame',
    defaultEasing: 'ease-in-out',
  },
  {
    id: 'fade-arch',
    label: 'Fade In & Fade Out',
    description: 'Clean opacity 0% -> 100% -> 100% -> 0%',
    defaultEasing: 'ease-in-out',
  },
];

export interface ClipKeyframe {
  id: string;
  time: number; // local seconds from clip.startTime
  x: number;
  y: number;
  scale: number;
  opacity: number;
  rotation: number;
  easing: KeyframeEasing;
}

export type MaskShape =
  | 'none'
  | 'circle'
  | 'ellipse'
  | 'rectangle'
  | 'rounded-rect'
  | 'radial-gradient'
  | 'linear-gradient'
  | 'split-horizontal'
  | 'split-vertical'
  | 'diagonal-slash'
  | 'cinema-239'
  | 'film-strip-holes'
  | 'star'
  | 'starburst'
  | 'heart'
  | 'diamond'
  | 'triangle'
  | 'hexagon'
  | 'octagon'
  | 'pill-capsule'
  | 'arch-window'
  | 'keyhole'
  | 'cloud'
  | 'cross-plus'
  | 'arrow-right'
  | 'freehand'
  | 'custom';

export interface MaskPresetInfo {
  id: MaskShape;
  label: string;
  description: string;
  accent: string;
  builtIn?: boolean;
}

export const MASK_PRESETS: MaskPresetInfo[] = [
  {
    id: 'none',
    label: 'No Mask',
    description: 'Full unmasked frame',
    accent: '#94A3B8',
    builtIn: true,
  },
  {
    id: 'freehand',
    label: 'Free-Hand Lasso Mask',
    description: 'Draw any free-hand shape directly over your video',
    accent: '#34D399',
    builtIn: true,
  },
  {
    id: 'circle',
    label: 'Circle Spotlight',
    description: 'Crisp circular mask cutout',
    accent: '#38BDF8',
    builtIn: true,
  },
  {
    id: 'ellipse',
    label: 'Oval Portrait',
    description: 'Smooth horizontal/vertical oval mask',
    accent: '#60A5FA',
    builtIn: true,
  },
  {
    id: 'rectangle',
    label: 'Rectangle Crop',
    description: 'Sharp geometric rectangular window',
    accent: '#818CF8',
    builtIn: true,
  },
  {
    id: 'rounded-rect',
    label: 'Rounded Card Mask',
    description: 'Soft corner-radius studio frame mask',
    accent: '#22D3EE',
    builtIn: true,
  },
  {
    id: 'radial-gradient',
    label: 'Radial Spotlight Fade',
    description: 'Soft circular feathered radial vignette fade',
    accent: '#38BDF8',
    builtIn: true,
  },
  {
    id: 'linear-gradient',
    label: 'Soft Linear Fade',
    description: 'Smooth feathered transparency gradient',
    accent: '#A855F7',
    builtIn: true,
  },
  {
    id: 'split-horizontal',
    label: 'Horizontal Split Filmstrip',
    description: 'Top/bottom widescreen split reveal',
    accent: '#34D399',
    builtIn: true,
  },
  {
    id: 'split-vertical',
    label: 'Vertical Split Mirror',
    description: 'Clean vertical column split mask',
    accent: '#2DD4BF',
    builtIn: true,
  },
  {
    id: 'diagonal-slash',
    label: 'Diagonal Action Slash',
    description: 'Dynamic angled editorial diagonal split mask',
    accent: '#F43F5E',
    builtIn: true,
  },
  {
    id: 'cinema-239',
    label: 'Cinema 2.39:1 Window',
    description: 'Ultra-wide anamorphic widescreen cutout',
    accent: '#E2E8F0',
    builtIn: true,
  },
  {
    id: 'film-strip-holes',
    label: 'Film Aperture Frame',
    description: 'Classic rounded 35mm cinema gate cutout',
    accent: '#F59E0B',
    builtIn: true,
  },
  {
    id: 'star',
    label: '5-Point Star Mask',
    description: 'Bold starburst cutout silhouette',
    accent: '#FBBF24',
    builtIn: true,
  },
  {
    id: 'starburst',
    label: '12-Point Burst Badge',
    description: 'High-impact multi-point comic burst cutout',
    accent: '#F97316',
    builtIn: true,
  },
  {
    id: 'heart',
    label: 'Heart Shape Mask',
    description: 'Classic romantic heart cutout',
    accent: '#FB7185',
    builtIn: true,
  },
  {
    id: 'diamond',
    label: 'Diamond Rhombus',
    description: 'Editorial geometric diamond mask',
    accent: '#C084FC',
    builtIn: true,
  },
  {
    id: 'triangle',
    label: 'Triangle Prism',
    description: 'Sharp equilateral pyramid triangle mask',
    accent: '#22D3EE',
    builtIn: true,
  },
  {
    id: 'hexagon',
    label: 'Hexagon Shield',
    description: 'Modern 6-sided honeycomb polygon mask',
    accent: '#38BDF8',
    builtIn: true,
  },
  {
    id: 'octagon',
    label: 'Octagon Frame',
    description: 'Architectural 8-sided chamfered polygon mask',
    accent: '#818CF8',
    builtIn: true,
  },
  {
    id: 'pill-capsule',
    label: 'Pill / Stadium Mask',
    description: 'Ultra-rounded sleek horizontal capsule cutout',
    accent: '#10B981',
    builtIn: true,
  },
  {
    id: 'arch-window',
    label: 'Arch Portal Mask',
    description: 'Architectural rounded cathedral arch window',
    accent: '#FDE047',
    builtIn: true,
  },
  {
    id: 'keyhole',
    label: 'Keyhole Reveal Mask',
    description: 'Iconic mystery keyhole peek cutout',
    accent: '#EC4899',
    builtIn: true,
  },
  {
    id: 'cloud',
    label: 'Soft Cloud Cutout',
    description: 'Playful puffy cloud silhouette cutout',
    accent: '#BAE6FD',
    builtIn: true,
  },
  {
    id: 'cross-plus',
    label: 'Swiss Cross / Plus',
    description: 'Bold geometric plus sign mask cutout',
    accent: '#F8FAFC',
    builtIn: true,
  },
  {
    id: 'arrow-right',
    label: 'Directional Arrow',
    description: 'Forward kinetic arrow pointer cutout',
    accent: '#34D399',
    builtIn: true,
  },
];

export interface CustomMaskItem {
  id: string;
  name: string;
  dataUrl: string;
  createdAt: number;
}

export type BlendModeCategory =
  | 'normal'
  | 'darken'
  | 'lighten'
  | 'contrast'
  | 'inversion'
  | 'color';

export type BlendMode =
  | 'normal'
  | 'darken'
  | 'multiply'
  | 'color-burn'
  | 'linear-burn'
  | 'darker-color'
  | 'lighten'
  | 'screen'
  | 'color-dodge'
  | 'lighter'
  | 'lighter-color'
  | 'overlay'
  | 'soft-light'
  | 'hard-light'
  | 'vivid-light'
  | 'linear-light'
  | 'pin-light'
  | 'hard-mix'
  | 'difference'
  | 'exclusion'
  | 'subtract'
  | 'divide'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';

export interface BlendModeOption {
  id: BlendMode;
  label: string;
  shortLabel?: string;
  category: BlendModeCategory;
  description: string;
}

export const BLEND_MODE_CATEGORIES: Array<{ id: 'all' | BlendModeCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'darken', label: 'Darken' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'contrast', label: 'Overlay / Contrast' },
  { id: 'inversion', label: 'Invert' },
  { id: 'color', label: 'Color' },
];

export const BLEND_MODE_OPTIONS: BlendModeOption[] = [
  { id: 'normal', label: 'Normal', category: 'normal', description: 'Standard opaque/alpha compositing' },

  // Darken group
  { id: 'darken', label: 'Darken', category: 'darken', description: 'Keeps darker pixels from overlapping layers' },
  { id: 'multiply', label: 'Multiply', category: 'darken', description: 'Darkens shadows and drops pure white' },
  { id: 'color-burn', label: 'Color Burn', category: 'darken', description: 'Deep dramatic contrast in darker tones' },
  { id: 'linear-burn', label: 'Linear Burn', category: 'darken', description: 'Rich deep shadow splice preserving rich color' },
  { id: 'darker-color', label: 'Darker Color', category: 'darken', description: 'Selects lower luminance pixel color directly' },

  // Lighten group
  { id: 'lighten', label: 'Lighten', category: 'lighten', description: 'Keeps brighter pixels from overlapping layers' },
  { id: 'screen', label: 'Screen', category: 'lighten', description: 'Brightens by removing black (great for flares & overlays)' },
  { id: 'color-dodge', label: 'Color Dodge', category: 'lighten', description: 'Vibrant glowing highlights splice' },
  { id: 'lighter', label: 'Linear Dodge (Add)', shortLabel: 'Add', category: 'lighten', description: 'Additive glow & light-leak splice' },
  { id: 'lighter-color', label: 'Lighter Color', category: 'lighten', description: 'Selects higher luminance pixel color directly' },

  // Contrast / Overlay group
  { id: 'overlay', label: 'Overlay', category: 'contrast', description: 'Rich high-contrast blend preserving highlights & shadows' },
  { id: 'soft-light', label: 'Soft Light', category: 'contrast', description: 'Gentle diffused cinematic contrast splice' },
  { id: 'hard-light', label: 'Hard Light', category: 'contrast', description: 'Punchy spotlight contrast splice' },
  { id: 'vivid-light', label: 'Vivid Light', category: 'contrast', description: 'Intense burn & dodge hybrid contrast splice' },
  { id: 'linear-light', label: 'Linear Light', category: 'contrast', description: 'High-energy linear burn/dodge contrast' },
  { id: 'pin-light', label: 'Pin Light', category: 'contrast', description: 'Replaces midtones with extreme light & shadow' },
  { id: 'hard-mix', label: 'Hard Mix', category: 'contrast', description: 'Bold posterized high-threshold splice' },

  // Inversion / Comparative group
  { id: 'difference', label: 'Difference', category: 'inversion', description: 'Inverted contrast psychedelic splice' },
  { id: 'exclusion', label: 'Exclusion', category: 'inversion', description: 'Softer inverted tonal splice' },
  { id: 'subtract', label: 'Subtract', category: 'inversion', description: 'Subtracts top pixel brightness for moody dark tones' },
  { id: 'divide', label: 'Divide', category: 'inversion', description: 'Bright luminous division splice' },

  // Component / Color group
  { id: 'hue', label: 'Hue', category: 'color', description: 'Applies hue while preserving base luminosity' },
  { id: 'saturation', label: 'Saturation', category: 'color', description: 'Applies color saturation from top clip' },
  { id: 'color', label: 'Color', category: 'color', description: 'Colorizes base video with top clip tones' },
  { id: 'luminosity', label: 'Luminosity', category: 'color', description: 'Applies brightness detail over base color' },
];

const CUSTOM_PIXEL_BLEND_MODES = new Set<BlendMode>([
  'linear-burn',
  'darker-color',
  'lighter-color',
  'vivid-light',
  'linear-light',
  'pin-light',
  'hard-mix',
  'subtract',
  'divide',
]);

const NATIVE_CANVAS_BLEND_MAP: Partial<Record<BlendMode, GlobalCompositeOperation>> = {
  normal: 'source-over',
  darken: 'darken',
  multiply: 'multiply',
  'color-burn': 'color-burn',
  lighten: 'lighten',
  screen: 'screen',
  'color-dodge': 'color-dodge',
  lighter: 'lighter',
  overlay: 'overlay',
  'soft-light': 'soft-light',
  'hard-light': 'hard-light',
  difference: 'difference',
  exclusion: 'exclusion',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
};

export function isCustomPixelBlendMode(mode?: BlendMode): boolean {
  return Boolean(mode && CUSTOM_PIXEL_BLEND_MODES.has(mode));
}

export function toCanvasBlendOperation(mode?: BlendMode): GlobalCompositeOperation {
  if (!mode || CUSTOM_PIXEL_BLEND_MODES.has(mode)) return 'source-over';
  return NATIVE_CANVAS_BLEND_MAP[mode] ?? 'source-over';
}

export interface TimelineClip {
  id: string;
  assetId: string;
  track: TrackId;
  name: string;
  startTime: number;
  duration: number;
  sourceOffset: number;
  speed: number;
  volume: number;
  muted: boolean;
  opacity: number;
  blendMode?: BlendMode;
  blendIntensity?: number;
  scale: number;
  scaleX?: number;
  scaleY?: number;
  cropLeft?: number;
  cropRight?: number;
  cropTop?: number;
  cropBottom?: number;
  freehandPoints?: Array<{ x: number; y: number }>;
  x: number;
  y: number;
  rotation?: number;
  flipH?: boolean;
  flipV?: boolean;
  audioMirrorStereo?: boolean;
  reversed?: boolean;
  fadeIn: number;
  fadeOut: number;
  kenBurns: KenBurnsPreset;
  filterPreset: FilterPreset;
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  blur: number;
  vignette: number;
  textConfig?: TextConfig;
  stickerConfig?: StickerConfig;
  overlayLayerConfig?: {
    kind: 'fx' | 'animation';
    label: string;
    accent?: string;
  };
  transitionIn?: TransitionType;
  transitionInDuration?: number;
  transitionOut?: TransitionType;
  transitionOutDuration?: number;
  animationIn?: ClipAnimationPreset;
  animationInDuration?: number;
  animationOut?: ClipAnimationPreset;
  animationOutDuration?: number;
  animationCombo?: ClipAnimationPreset;
  animationIntensity?: number;
  glowColor?: string;
  glowIntensity?: number;
  fxPreset?: VisualEffectPreset;
  fxIntensity?: number;
  motionBlur?: number;
  stabilization?: number;
  framePreset?: FramePreset;
  frameColor?: string;
  frameThickness?: number;
  keyframes?: ClipKeyframe[];
  panZoomStartScale?: number;
  panZoomStartX?: number;
  panZoomStartY?: number;
  panZoomEndScale?: number;
  panZoomEndX?: number;
  panZoomEndY?: number;
  panZoomEasing?: KeyframeEasing;
  maskShape?: MaskShape;
  maskCenterX?: number;
  maskCenterY?: number;
  maskWidth?: number;
  maskHeight?: number;
  maskFeather?: number;
  maskInvert?: boolean;
  customMaskId?: string;
  customMaskDataUrl?: string;
  // Chroma Key & Cutout
  chromaKeyEnabled?: boolean;
  chromaKeyColor?: string;
  chromaKeyTolerance?: number;
  chromaKeySpill?: number;
  bgRemovalCutout?: boolean;
  cutoutModel?: 'auto' | 'birefnet' | 'rmbg' | 'portrait';
  cutoutEdgeFeather?: number;
  cutoutEdgeShrink?: number;
  // Border Effect & Outline
  borderEnabled?: boolean;
  borderStyle?: 'auto' | 'frame' | 'silhouette';
  borderEffect?: OutlineEffectPreset;
  borderColor?: string;
  borderSecondaryColor?: string;
  borderWidth?: number;
  borderRounded?: number;
  borderOpacity?: number;
  // Compound Clip / Nested Group
  isCompound?: boolean;
  compoundChildren?: TimelineClip[];
  // Canvas Background / Fit (fills black bars behind shorts or scaled clips)
  mediaFitMode?: 'cover' | 'contain';
  smartReframe?: boolean;
  bgFillMode?: 'none' | 'blur' | 'color';
  bgBlurStrength?: number;
  bgColor?: string;
  // Audio Role & Ducking
  isBgm?: boolean;
  duckingEnabled?: boolean;
  duckingAmount?: number;
  audioRole?: 'voice' | 'bgm' | 'sfx';
  // Speed Ramp Velocity Preset
  speedRamp?: SpeedRampPresetId;
  // Audio EQ / Voice Enhance Preset
  audioEqPreset?: AudioEqPresetId;
  // Timeline Organization Color Tag
  labelColor?: ClipLabelColor;
  // Linked / Grouped Clips ID (Ctrl+G / Ctrl+Shift+G)
  groupId?: string;
}

export type ClipLabelColor = 'none' | 'cyan' | 'amber' | 'rose' | 'emerald' | 'violet';

export type AudioEqPresetId =
  | 'normal'
  | 'podcast'
  | 'noise-cut'
  | 'bass-boost'
  | 'crisp-vocal'
  | 'warm-cinema'
  | 'telephone';

export interface AudioEqPresetInfo {
  id: AudioEqPresetId;
  label: string;
  description: string;
}

export const AUDIO_EQ_PRESETS: AudioEqPresetInfo[] = [
  { id: 'normal', label: 'Normal', description: 'Unprocessed original audio' },
  { id: 'podcast', label: 'Podcast', description: 'Warm chest + crisp presence + gentle leveling' },
  { id: 'noise-cut', label: 'Voice Clean', description: 'Cuts low rumble & harsh hiss for clearer speech' },
  { id: 'bass-boost', label: 'Bass Boost', description: 'Punchy low-end warmth for music & cinematic hits' },
  { id: 'crisp-vocal', label: 'Crisp Vocal', description: 'High-clarity air & speech intelligibility' },
  { id: 'warm-cinema', label: 'Warm', description: 'Smooth studio warmth with softened highs' },
  { id: 'telephone', label: 'Radio / Phone', description: 'Band-pass vintage phone / walkie-talkie tone' },
];

export type TimelineMarkerColor = 'cyan' | 'amber' | 'rose' | 'emerald' | 'violet';

export interface TimelineMarker {
  id: string;
  time: number;
  label: string;
  color: TimelineMarkerColor;
  kind?: 'marker' | 'beat' | 'chapter';
}

export type SpeedRampPresetId =
  | 'none'
  | 'montage'
  | 'hero'
  | 'bullet'
  | 'jump-cut'
  | 'flash-in'
  | 'flash-out';

export interface SpeedRampPresetInfo {
  id: SpeedRampPresetId;
  label: string;
  description: string;
  segments: Array<{ fracStart: number; fracEnd: number; speed: number }>;
}

export const SPEED_RAMP_PRESETS: SpeedRampPresetInfo[] = [
  { id: 'none', label: 'Normal', description: 'Constant 1× playback speed', segments: [{ fracStart: 0, fracEnd: 1, speed: 1 }] },
  {
    id: 'montage',
    label: 'Montage',
    description: 'Slow intro, fast burst, smooth slow outro',
    segments: [
      { fracStart: 0, fracEnd: 0.3, speed: 0.65 },
      { fracStart: 0.3, fracEnd: 0.72, speed: 2.2 },
      { fracStart: 0.72, fracEnd: 1, speed: 0.6 },
    ],
  },
  {
    id: 'hero',
    label: 'Hero',
    description: 'Fast entry, dramatic slow-motion peak, fast exit',
    segments: [
      { fracStart: 0, fracEnd: 0.28, speed: 2.4 },
      { fracStart: 0.28, fracEnd: 0.74, speed: 0.45 },
      { fracStart: 0.74, fracEnd: 1, speed: 2.2 },
    ],
  },
  {
    id: 'bullet',
    label: 'Bullet',
    description: 'Rapid ramp into deep 0.35× bullet time',
    segments: [
      { fracStart: 0, fracEnd: 0.22, speed: 2.8 },
      { fracStart: 0.22, fracEnd: 0.8, speed: 0.35 },
      { fracStart: 0.8, fracEnd: 1, speed: 1.5 },
    ],
  },
  {
    id: 'jump-cut',
    label: 'Jump Cut',
    description: 'Punchy rhythmic fast-slow-fast pacing',
    segments: [
      { fracStart: 0, fracEnd: 0.25, speed: 1.8 },
      { fracStart: 0.25, fracEnd: 0.5, speed: 0.55 },
      { fracStart: 0.5, fracEnd: 0.75, speed: 2.0 },
      { fracStart: 0.75, fracEnd: 1, speed: 0.75 },
    ],
  },
  {
    id: 'flash-in',
    label: 'Flash In',
    description: 'Explosive 3× entry settling to crisp 1×',
    segments: [
      { fracStart: 0, fracEnd: 0.26, speed: 3.0 },
      { fracStart: 0.26, fracEnd: 1, speed: 1.0 },
    ],
  },
  {
    id: 'flash-out',
    label: 'Flash Out',
    description: 'Crisp 1× body launching into 3× whip exit',
    segments: [
      { fracStart: 0, fracEnd: 0.72, speed: 1.0 },
      { fracStart: 0.72, fracEnd: 1, speed: 3.0 },
    ],
  },
];

export type MusicCategory =
  | 'Islamic'
  | 'Horror'
  | 'Dramatic'
  | 'Vlog & Travel'
  | 'Motivation'
  | 'Psychology';

export interface MusicPresetInfo {
  id: string;
  label: string;
  category: MusicCategory;
  description: string;
  defaultDuration: number;
  accent: string;
  tags?: string[];
}

export function buildVisualEffectClipPatch(
  presetId: VisualEffectPreset,
  clip?: Partial<
    Pick<
      TimelineClip,
      | 'fxPreset'
      | 'fxIntensity'
      | 'glowColor'
      | 'glowIntensity'
      | 'borderEnabled'
      | 'borderStyle'
      | 'borderEffect'
      | 'borderColor'
      | 'borderSecondaryColor'
      | 'borderWidth'
      | 'borderRounded'
      | 'borderOpacity'
    >
  >,
  overrides?: {
    fxIntensity?: number;
    glowColor?: string;
    glowIntensity?: number;
  }
): Partial<TimelineClip> {
  if (presetId === 'none') {
    const clearBorder =
      clip?.fxPreset === 'border' || clip?.fxPreset === 'outline'
        ? { borderEnabled: false }
        : {};
    return {
      fxPreset: 'none',
      fxIntensity: 0,
      ...(overrides?.glowIntensity !== undefined ? { glowIntensity: overrides.glowIntensity } : {}),
      ...clearBorder,
    };
  }

  const info = VISUAL_EFFECT_PRESETS.find((x) => x.id === presetId);
  const resolvedIntensity =
    overrides?.fxIntensity !== undefined
      ? overrides.fxIntensity
      : clip?.fxIntensity && clip.fxIntensity > 0
      ? clip.fxIntensity
      : 75;

  const basePatch: Partial<TimelineClip> = {
    fxPreset: presetId,
    fxIntensity: resolvedIntensity,
  };

  if (overrides?.glowColor !== undefined) {
    basePatch.glowColor = overrides.glowColor;
  } else if (info && info.defaultGlowIntensity > 0) {
    basePatch.glowColor = info.defaultGlowColor;
  }

  if (overrides?.glowIntensity !== undefined) {
    basePatch.glowIntensity = overrides.glowIntensity;
  } else if (info && info.defaultGlowIntensity > 0) {
    basePatch.glowIntensity = info.defaultGlowIntensity;
  }

  if (presetId === 'border' || presetId === 'outline') {
    const isBorder = presetId === 'border';
    const scaledWidthFromIntensity =
      overrides?.fxIntensity !== undefined
        ? Math.max(2, Math.round((overrides.fxIntensity / 100) * 12))
        : undefined;
    return {
      ...basePatch,
      borderEnabled: true,
      borderStyle: isBorder ? 'frame' : 'auto',
      borderEffect: clip?.borderEffect ?? 'solid',
      borderWidth:
        scaledWidthFromIntensity ??
        (clip?.borderWidth && clip.borderWidth > 0 ? clip.borderWidth : 6),
      borderColor: overrides?.glowColor ?? clip?.borderColor ?? (isBorder ? '#FFFFFF' : '#38BDF8'),
      borderSecondaryColor: clip?.borderSecondaryColor ?? '#EC4899',
      borderRounded: clip?.borderRounded ?? (isBorder ? 12 : 12),
      borderOpacity: clip?.borderOpacity ?? 100,
    };
  }

  return basePatch;
}

export function buildPanZoomClipPatch(
  clip: Pick<
    TimelineClip,
    | 'duration'
    | 'scale'
    | 'x'
    | 'y'
    | 'opacity'
    | 'rotation'
    | 'keyframes'
    | 'panZoomStartScale'
    | 'panZoomStartX'
    | 'panZoomStartY'
    | 'panZoomEndScale'
    | 'panZoomEndX'
    | 'panZoomEndY'
    | 'panZoomEasing'
  >,
  overrides?: Partial<{
    startScale: number;
    startX: number;
    startY: number;
    endScale: number;
    endX: number;
    endY: number;
    easing: KeyframeEasing;
  }>
): Partial<TimelineClip> {
  const dur = Math.max(0.1, Number(clip.duration.toFixed(2)));
  const startScale = overrides?.startScale ?? clip.panZoomStartScale ?? clip.scale ?? 100;
  const startX = overrides?.startX ?? clip.panZoomStartX ?? clip.x ?? 0;
  const startY = overrides?.startY ?? clip.panZoomStartY ?? clip.y ?? 0;
  const endScale =
    overrides?.endScale ??
    clip.panZoomEndScale ??
    Math.min(400, Math.round((startScale + 22) * 10) / 10);
  const endX = overrides?.endX ?? clip.panZoomEndX ?? clip.x ?? 0;
  const endY = overrides?.endY ?? clip.panZoomEndY ?? clip.y ?? 0;
  const easing: KeyframeEasing = overrides?.easing ?? clip.panZoomEasing ?? 'ease-in-out';

  const existingMiddle = (clip.keyframes ?? []).filter(
    (k) =>
      k.id !== 'kf_panzoom_start' &&
      k.id !== 'kf_panzoom_end' &&
      k.time > 0.04 &&
      k.time < dur - 0.04
  );

  const startKf: ClipKeyframe = {
    id: 'kf_panzoom_start',
    time: 0,
    x: startX,
    y: startY,
    scale: startScale,
    opacity: clip.opacity,
    rotation: clip.rotation ?? 0,
    easing,
  };
  const endKf: ClipKeyframe = {
    id: 'kf_panzoom_end',
    time: dur,
    x: endX,
    y: endY,
    scale: endScale,
    opacity: clip.opacity,
    rotation: clip.rotation ?? 0,
    easing,
  };

  return {
    kenBurns: 'pan-zoom',
    panZoomStartScale: startScale,
    panZoomStartX: startX,
    panZoomStartY: startY,
    panZoomEndScale: endScale,
    panZoomEndX: endX,
    panZoomEndY: endY,
    panZoomEasing: easing,
    keyframes: [startKf, ...existingMiddle, endKf].sort((a, b) => a.time - b.time),
  };
}

export function buildFamousKeyframePresetPatch(
  clip: Pick<TimelineClip, 'duration' | 'scale' | 'x' | 'y' | 'opacity' | 'rotation'>,
  presetId: FamousKeyframePresetId,
  easingOverride?: KeyframeEasing
): Partial<TimelineClip> {
  const dur = Math.max(0.2, Number(clip.duration.toFixed(2)));
  const preset = FAMOUS_KEYFRAME_PRESETS.find((p) => p.id === presetId);
  const easing = easingOverride ?? preset?.defaultEasing ?? 'ease-in-out';
  const baseX = clip.x ?? 0;
  const baseY = clip.y ?? 0;
  const baseScale = clip.scale ?? 100;
  const baseOpacity = clip.opacity ?? 100;
  const baseRot = clip.rotation ?? 0;
  const mk = (
    idx: number,
    frac: number,
    ov: Partial<Omit<ClipKeyframe, 'id' | 'time'>>
  ): ClipKeyframe => ({
    id: `kf_${presetId}_${idx}_${Math.round(frac * 100)}`,
    time: Number((dur * frac).toFixed(2)),
    x: ov.x ?? baseX,
    y: ov.y ?? baseY,
    scale: ov.scale ?? baseScale,
    opacity: ov.opacity ?? baseOpacity,
    rotation: ov.rotation ?? baseRot,
    easing: ov.easing ?? easing,
  });

  let keyframes: ClipKeyframe[] = [];
  switch (presetId) {
    case 'zoom-in-smooth':
      keyframes = [
        mk(0, 0, { scale: baseScale }),
        mk(1, 1, { scale: Math.min(400, Math.round(baseScale * 1.24)) }),
      ];
      break;
    case 'zoom-out-reveal':
      keyframes = [
        mk(0, 0, { scale: Math.min(400, Math.round(baseScale * 1.28)) }),
        mk(1, 1, { scale: baseScale }),
      ];
      break;
    case 'ken-burns-drift':
      keyframes = [
        mk(0, 0, { scale: Math.round(baseScale * 1.05), x: baseX - 3, y: baseY - 2 }),
        mk(1, 1, { scale: Math.min(400, Math.round(baseScale * 1.22)), x: baseX + 3, y: baseY + 2 }),
      ];
      break;
    case 'beat-pulse-loop':
      keyframes = [
        mk(0, 0, { scale: baseScale }),
        mk(1, 0.35, { scale: Math.min(400, Math.round(baseScale * 1.16)) }),
        mk(2, 0.65, { scale: baseScale }),
        mk(3, 0.85, { scale: Math.min(400, Math.round(baseScale * 1.12)) }),
        mk(4, 1, { scale: baseScale }),
      ];
      break;
    case 'whip-slide-in': {
      const enterFrac = Math.min(0.35, 0.55 / dur);
      keyframes = [
        mk(0, 0, { x: -38, opacity: 25, scale: Math.round(baseScale * 1.06) }),
        mk(1, enterFrac, { x: baseX + 2, opacity: 100, scale: baseScale }),
        mk(2, Math.min(1, enterFrac + 0.12), { x: baseX, opacity: 100, scale: baseScale }),
      ];
      break;
    }
    case 'dutch-tilt-zoom':
      keyframes = [
        mk(0, 0, { scale: baseScale, rotation: baseRot - 5 }),
        mk(1, 1, { scale: Math.min(400, Math.round(baseScale * 1.18)), rotation: baseRot + 4 }),
      ];
      break;
    case 'fade-rise-in': {
      const enterFrac = Math.min(0.4, 0.65 / dur);
      keyframes = [
        mk(0, 0, { y: baseY + 12, opacity: 0 }),
        mk(1, enterFrac, { y: baseY, opacity: 100 }),
      ];
      break;
    }
    case 'pop-bounce-in': {
      const midFrac = Math.min(0.28, 0.4 / dur);
      const settleFrac = Math.min(0.45, 0.7 / dur);
      keyframes = [
        mk(0, 0, { scale: Math.max(25, Math.round(baseScale * 0.38)), opacity: 0 }),
        mk(1, midFrac, { scale: Math.min(400, Math.round(baseScale * 1.1)), opacity: 100 }),
        mk(2, settleFrac, { scale: baseScale, opacity: 100 }),
      ];
      break;
    }
    case 'impact-shake': {
      const s = Math.min(400, Math.round(baseScale * 1.08));
      keyframes = [
        mk(0, 0, { scale: s, x: baseX - 4, y: baseY - 3, rotation: baseRot - 2 }),
        mk(1, 0.08, { scale: s, x: baseX + 4, y: baseY + 3, rotation: baseRot + 2 }),
        mk(2, 0.16, { scale: s, x: baseX - 3, y: baseY + 2, rotation: baseRot - 1.5 }),
        mk(3, 0.24, { scale: s, x: baseX + 2, y: baseY - 2, rotation: baseRot + 1 }),
        mk(4, 0.36, { scale: baseScale, x: baseX, y: baseY, rotation: baseRot }),
      ];
      break;
    }
    case 'spin-360':
      keyframes = [
        mk(0, 0, { rotation: baseRot, scale: baseScale }),
        mk(1, 0.5, { rotation: baseRot + 180, scale: Math.max(40, Math.round(baseScale * 0.85)) }),
        mk(2, 1, { rotation: baseRot + 360, scale: baseScale }),
      ];
      break;
    case 'slide-across':
      keyframes = [
        mk(0, 0, { scale: Math.max(baseScale, 118), x: -12 }),
        mk(1, 1, { scale: Math.max(baseScale, 118), x: 12 }),
      ];
      break;
    case 'fade-arch':
      keyframes = [
        mk(0, 0, { opacity: 0 }),
        mk(1, Math.min(0.25, 0.5 / dur), { opacity: 100 }),
        mk(2, Math.max(0.75, 1 - 0.5 / dur), { opacity: 100 }),
        mk(3, 1, { opacity: 0 }),
      ];
      break;
  }

  return { keyframes };
}

export type ExportEncoderModel =
  | 'auto'
  | 'h264-fast'
  | 'h264-hq'
  | 'hevc'
  | 'av1'
  | 'vp8'
  | 'vp9';

export interface ExportSettings {
  format: 'mp4' | 'webm';
  resolution: '720p' | '1080p' | '4k';
  fps: 24 | 30 | 60;
  quality: 'fast' | 'balanced' | 'master';
  bitrateMbps?: number;
  encoderModel?: ExportEncoderModel;
}

export interface RenderProgress {
  phase: 'preparing' | 'audio' | 'encoding' | 'muxing' | 'done' | 'error' | 'cancelled';
  currentFrame: number;
  totalFrames: number;
  percent: number;
  elapsedMs: number;
  fpsSpeed: number;
  realtimeFactor: number;
  stageLabel?: string;
  outputBytes?: number;
  bitrateKbps?: number;
  etaSeconds?: number;
  uploadMbps?: number;
  previewDataUrl?: string;
  errorMessage?: string;
}

export interface ExportResult {
  blob: Blob;
  url: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  renderTimeMs: number;
  frameCount: number;
  averageFps: number;
  realtimeFactor: number;
  codecLabel: string;
}

export const ASPECT_RATIO_DIMENSIONS: Record<AspectRatio, { width: number; height: number; label: string }> = {
  '16:9': { width: 1920, height: 1080, label: '16:9 Landscape' },
  '9:16': { width: 1080, height: 1920, label: '9:16 Vertical' },
  '1:1': { width: 1080, height: 1080, label: '1:1 Square' },
  '4:5': { width: 1080, height: 1350, label: '4:5 Portrait' },
};

export interface FilterPresetConfig {
  label: string;
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  vignette: number;
  sepia?: number;
  hueRotate?: number;
  tintColor?: string;
  tintAlpha?: number;
  tintBlend?: 'multiply' | 'screen' | 'overlay' | 'soft-light' | 'color';
}

export const FILTER_PRESET_VALUES: Record<FilterPreset, FilterPresetConfig> = {
  neutral: { label: 'Neutral', brightness: 100, contrast: 100, saturation: 100, warmth: 0, vignette: 0 },
  '4k-ultra': {
    label: '4K Ultra HD',
    brightness: 104,
    contrast: 120,
    saturation: 118,
    warmth: -2,
    vignette: 4,
    tintColor: '#E0F2FE',
    tintAlpha: 0.08,
    tintBlend: 'overlay',
  },
  '4k-cinema': {
    label: '4K Cinema',
    brightness: 102,
    contrast: 124,
    saturation: 110,
    warmth: 6,
    vignette: 14,
    tintColor: '#0EA5E9',
    tintAlpha: 0.09,
    tintBlend: 'soft-light',
  },
  '8k-hyper': {
    label: '8K Hyper HD',
    brightness: 106,
    contrast: 128,
    saturation: 126,
    warmth: -4,
    vignette: 6,
    tintColor: '#F0F9FF',
    tintAlpha: 0.1,
    tintBlend: 'overlay',
  },
  '8k-crystal': {
    label: '8K Crystal',
    brightness: 108,
    contrast: 122,
    saturation: 116,
    warmth: -8,
    vignette: 0,
    tintColor: '#BAE6FD',
    tintAlpha: 0.12,
    tintBlend: 'soft-light',
  },
  'hdr-pro': {
    label: 'HDR Pro',
    brightness: 107,
    contrast: 126,
    saturation: 124,
    warmth: 2,
    vignette: 8,
    tintColor: '#F8FAFC',
    tintAlpha: 0.11,
    tintBlend: 'overlay',
  },
  'hdr-vivid': {
    label: 'HDR Vivid',
    brightness: 108,
    contrast: 132,
    saturation: 142,
    warmth: 4,
    vignette: 8,
    tintColor: '#38BDF8',
    tintAlpha: 0.1,
    tintBlend: 'soft-light',
  },
  'hdr-soft': {
    label: 'HDR Soft',
    brightness: 109,
    contrast: 114,
    saturation: 112,
    warmth: 4,
    vignette: 0,
    tintColor: '#FEF3C7',
    tintAlpha: 0.09,
    tintBlend: 'screen',
  },
  'hdr-max': {
    label: 'HDR Max',
    brightness: 106,
    contrast: 138,
    saturation: 148,
    warmth: 0,
    vignette: 12,
    tintColor: '#FFFFFF',
    tintAlpha: 0.12,
    tintBlend: 'overlay',
  },
  'dolby-cine': {
    label: 'Dolby Vision',
    brightness: 103,
    contrast: 130,
    saturation: 122,
    warmth: -3,
    vignette: 18,
    tintColor: '#0284C7',
    tintAlpha: 0.13,
    tintBlend: 'soft-light',
  },
  'imax-grade': {
    label: 'IMAX Grade',
    brightness: 101,
    contrast: 126,
    saturation: 120,
    warmth: 5,
    vignette: 16,
    tintColor: '#F59E0B',
    tintAlpha: 0.1,
    tintBlend: 'soft-light',
  },
  'crystal-clear': {
    label: 'Crystal Clear',
    brightness: 105,
    contrast: 118,
    saturation: 108,
    warmth: -3,
    vignette: 0,
    tintColor: '#E2E8F0',
    tintAlpha: 0.08,
    tintBlend: 'overlay',
  },
  'studio-pro': {
    label: 'Studio Pro',
    brightness: 106,
    contrast: 116,
    saturation: 112,
    warmth: 2,
    vignette: 6,
    tintColor: '#F1F5F9',
    tintAlpha: 0.07,
    tintBlend: 'soft-light',
  },
  'portrait-hd': {
    label: 'Portrait HD',
    brightness: 107,
    contrast: 108,
    saturation: 110,
    warmth: 9,
    vignette: 8,
    tintColor: '#FDE68A',
    tintAlpha: 0.1,
    tintBlend: 'soft-light',
  },
  'lowlight-boost': {
    label: 'Night Boost',
    brightness: 124,
    contrast: 116,
    saturation: 106,
    warmth: -4,
    vignette: 0,
    tintColor: '#93C5FD',
    tintAlpha: 0.08,
    tintBlend: 'screen',
  },
  'documentary-hd': {
    label: 'Docu HD',
    brightness: 101,
    contrast: 122,
    saturation: 98,
    warmth: -6,
    vignette: 12,
    tintColor: '#64748B',
    tintAlpha: 0.1,
    tintBlend: 'soft-light',
  },
  'sunset-hdr': {
    label: 'Sunset HDR',
    brightness: 106,
    contrast: 124,
    saturation: 132,
    warmth: 22,
    vignette: 14,
    tintColor: '#FB923C',
    tintAlpha: 0.15,
    tintBlend: 'soft-light',
  },
  'dark-luxury': {
    label: 'Dark Luxury',
    brightness: 94,
    contrast: 128,
    saturation: 90,
    warmth: 10,
    vignette: 28,
    tintColor: '#92400E',
    tintAlpha: 0.14,
    tintBlend: 'soft-light',
  },
  'ultra-noir': {
    label: '4K Noir B&W',
    brightness: 103,
    contrast: 142,
    saturation: 0,
    warmth: 0,
    vignette: 28,
  },
  'warm-film': { label: 'Warm Film', brightness: 102, contrast: 108, saturation: 94, warmth: 18, vignette: 24 },
  'cool-slate': { label: 'Cool Slate', brightness: 98, contrast: 112, saturation: 85, warmth: -20, vignette: 20 },
  'mono-contrast': { label: 'Mono Ink', brightness: 104, contrast: 128, saturation: 0, warmth: 0, vignette: 30 },
  vivid: { label: 'Crisp Vivid', brightness: 103, contrast: 110, saturation: 125, warmth: 6, vignette: 10 },
  clarendon: {
    label: 'Clarendon',
    brightness: 104,
    contrast: 122,
    saturation: 128,
    warmth: -8,
    vignette: 12,
    tintColor: '#38BDF8',
    tintAlpha: 0.14,
    tintBlend: 'soft-light',
  },
  juno: {
    label: 'Juno',
    brightness: 104,
    contrast: 116,
    saturation: 130,
    warmth: 12,
    vignette: 10,
    tintColor: '#F59E0B',
    tintAlpha: 0.12,
    tintBlend: 'soft-light',
  },
  lark: {
    label: 'Lark',
    brightness: 110,
    contrast: 96,
    saturation: 112,
    warmth: -6,
    vignette: 0,
    tintColor: '#BAE6FD',
    tintAlpha: 0.14,
    tintBlend: 'screen',
  },
  gingham: {
    label: 'Gingham',
    brightness: 107,
    contrast: 88,
    saturation: 84,
    warmth: 8,
    vignette: 14,
    hueRotate: -8,
    tintColor: '#E9D5FF',
    tintAlpha: 0.18,
    tintBlend: 'soft-light',
  },
  valencia: {
    label: 'Valencia',
    brightness: 106,
    contrast: 106,
    saturation: 112,
    warmth: 16,
    vignette: 15,
    sepia: 14,
    tintColor: '#FDE68A',
    tintAlpha: 0.16,
    tintBlend: 'soft-light',
  },
  nashville: {
    label: 'Nashville',
    brightness: 106,
    contrast: 118,
    saturation: 116,
    warmth: 14,
    vignette: 18,
    sepia: 18,
    tintColor: '#F9A8D4',
    tintAlpha: 0.22,
    tintBlend: 'screen',
  },
  xpro2: {
    label: 'X-Pro II',
    brightness: 98,
    contrast: 128,
    saturation: 124,
    warmth: 15,
    vignette: 42,
    sepia: 22,
    tintColor: '#0EA5E9',
    tintAlpha: 0.16,
    tintBlend: 'overlay',
  },
  lofi: {
    label: 'Lo-Fi',
    brightness: 98,
    contrast: 138,
    saturation: 122,
    warmth: 4,
    vignette: 36,
  },
  toaster: {
    label: 'Toaster',
    brightness: 94,
    contrast: 132,
    saturation: 105,
    warmth: 24,
    vignette: 48,
    sepia: 25,
    tintColor: '#EA580C',
    tintAlpha: 0.22,
    tintBlend: 'soft-light',
  },
  aden: {
    label: 'Aden',
    brightness: 109,
    contrast: 88,
    saturation: 82,
    warmth: 10,
    vignette: 10,
    hueRotate: -12,
    tintColor: '#FBCFE8',
    tintAlpha: 0.16,
    tintBlend: 'screen',
  },
  reyes: {
    label: 'Reyes',
    brightness: 110,
    contrast: 86,
    saturation: 78,
    warmth: 18,
    vignette: 14,
    sepia: 22,
  },
  ludwig: {
    label: 'Ludwig',
    brightness: 104,
    contrast: 112,
    saturation: 92,
    warmth: 6,
    vignette: 16,
  },
  perpetua: {
    label: 'Perpetua',
    brightness: 105,
    contrast: 102,
    saturation: 108,
    warmth: -10,
    vignette: 12,
    tintColor: '#5EEAD4',
    tintAlpha: 0.14,
    tintBlend: 'soft-light',
  },
  slumber: {
    label: 'Slumber',
    brightness: 103,
    contrast: 90,
    saturation: 72,
    warmth: 14,
    vignette: 26,
    sepia: 20,
    tintColor: '#FDE047',
    tintAlpha: 0.12,
    tintBlend: 'soft-light',
  },
  'kodak-portra': {
    label: 'Kodak Portra',
    brightness: 105,
    contrast: 104,
    saturation: 108,
    warmth: 14,
    vignette: 14,
    tintColor: '#FDBA74',
    tintAlpha: 0.14,
    tintBlend: 'soft-light',
  },
  'fuji-velvia': {
    label: 'Fuji Velvia',
    brightness: 99,
    contrast: 124,
    saturation: 138,
    warmth: 4,
    vignette: 20,
  },
  'teal-orange-lut': {
    label: 'Teal & Orange',
    brightness: 100,
    contrast: 118,
    saturation: 120,
    warmth: 8,
    vignette: 26,
    tintColor: '#0D9488',
    tintAlpha: 0.18,
    tintBlend: 'overlay',
  },
  'golden-hour': {
    label: 'Golden Hour',
    brightness: 106,
    contrast: 108,
    saturation: 122,
    warmth: 32,
    vignette: 16,
    tintColor: '#F59E0B',
    tintAlpha: 0.2,
    tintBlend: 'soft-light',
  },
  'cyberpunk-lut': {
    label: 'Cyberpunk',
    brightness: 98,
    contrast: 126,
    saturation: 136,
    warmth: -24,
    vignette: 32,
    hueRotate: -16,
    tintColor: '#EC4899',
    tintAlpha: 0.2,
    tintBlend: 'overlay',
  },
  moonlight: {
    label: 'Moonlight',
    brightness: 92,
    contrast: 116,
    saturation: 74,
    warmth: -34,
    vignette: 36,
    tintColor: '#1D4ED8',
    tintAlpha: 0.22,
    tintBlend: 'soft-light',
  },
  'matte-fade': {
    label: 'Matte Fade',
    brightness: 106,
    contrast: 84,
    saturation: 82,
    warmth: 4,
    vignette: 18,
    tintColor: '#334155',
    tintAlpha: 0.18,
    tintBlend: 'screen',
  },
  'bleach-bypass': {
    label: 'Bleach Bypass',
    brightness: 97,
    contrast: 142,
    saturation: 56,
    warmth: -8,
    vignette: 34,
  },
  'sepia-antique': {
    label: 'Antique Sepia',
    brightness: 101,
    contrast: 108,
    saturation: 65,
    warmth: 26,
    vignette: 32,
    sepia: 65,
  },
  'mocha-espresso': {
    label: 'Mocha Tone',
    brightness: 96,
    contrast: 114,
    saturation: 86,
    warmth: 22,
    vignette: 26,
    sepia: 24,
    tintColor: '#78350F',
    tintAlpha: 0.2,
    tintBlend: 'soft-light',
  },
  'rose-pastel': {
    label: 'Rose Pastel',
    brightness: 108,
    contrast: 94,
    saturation: 104,
    warmth: 8,
    vignette: 8,
    tintColor: '#FB7185',
    tintAlpha: 0.16,
    tintBlend: 'screen',
  },
  'emerald-cine': {
    label: 'Emerald Cine',
    brightness: 97,
    contrast: 116,
    saturation: 92,
    warmth: -14,
    vignette: 28,
    tintColor: '#059669',
    tintAlpha: 0.2,
    tintBlend: 'soft-light',
  },
};

export type ToolContextId =
  | 'split'
  | 'duplicate'
  | 'delete'
  | 'select-all'
  | 'add-text'
  | 'snap'
  | 'zoom'
  | 'aspect-ratio'
  | 'undo'
  | 'redo'
  | 'clear-project'
  | 'save-project'
  | 'export-video'
  | 'playback'
  | 'preview-quality'
  | 'preview-audio'
  | 'import-media'
  | 'extract-audio'
  | 'compound'
  | 'font-library'
  | 'custom-mask-studio'
  | 'caption-settings'
  | 'auto-style-images'
  | 'auto-style-videos';

export type ContextPropertiesTarget =
  | { kind: 'asset'; assetId: string }
  | { kind: 'clip'; clipId: string }
  | { kind: 'fx'; fxId: VisualEffectPreset }
  | { kind: 'frame'; frameId: FramePreset }
  | { kind: 'mask'; maskShape: MaskShape }
  | { kind: 'custom-mask'; customMaskId: string }
  | { kind: 'animation'; animationId: ClipAnimationPreset }
  | { kind: 'transition'; transitionId: TransitionType }
  | {
      kind: 'title-template';
      id: string;
      name: string;
      subtitle: string;
      x: number;
      y: number;
      config: TextConfig;
    }
  | { kind: 'tool'; toolId: ToolContextId; title: string; description: string; shortcut?: string };

export type CropSizePresetId =
  | 'original'
  | '1:1'
  | '16:9'
  | '9:16'
  | '4:5'
  | '4:3'
  | '3:4'
  | '3:2'
  | '2:3'
  | '21:9'
  | '9:21'
  | '16:10'
  | '5:4'
  | 'half-left'
  | 'half-right'
  | 'half-top'
  | 'half-bottom'
  | 'trim-10'
  | 'trim-20';

export interface CropSizePresetInfo {
  id: CropSizePresetId;
  label: string;
  tag: string;
  ratio?: number;
  fixedCrop?: { cropLeft: number; cropRight: number; cropTop: number; cropBottom: number };
}

export const CROP_SIZE_PRESETS: CropSizePresetInfo[] = [
  { id: 'original', label: 'Original', tag: 'Full', fixedCrop: { cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0 } },
  { id: '1:1', label: '1:1', tag: 'Square', ratio: 1 },
  { id: '16:9', label: '16:9', tag: 'YouTube', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', tag: 'Reels/TikTok', ratio: 9 / 16 },
  { id: '4:5', label: '4:5', tag: 'Instagram', ratio: 4 / 5 },
  { id: '4:3', label: '4:3', tag: 'Classic', ratio: 4 / 3 },
  { id: '3:4', label: '3:4', tag: 'Portrait', ratio: 3 / 4 },
  { id: '3:2', label: '3:2', tag: 'Photo', ratio: 3 / 2 },
  { id: '2:3', label: '2:3', tag: 'Vertical', ratio: 2 / 3 },
  { id: '21:9', label: '21:9', tag: 'Cinema', ratio: 21 / 9 },
  { id: '9:21', label: '9:21', tag: 'Tall Story', ratio: 9 / 21 },
  { id: '16:10', label: '16:10', tag: 'Wide', ratio: 16 / 10 },
  { id: '5:4', label: '5:4', tag: 'Frame', ratio: 5 / 4 },
  { id: 'half-left', label: 'Left 50%', tag: 'Split L', fixedCrop: { cropLeft: 0, cropRight: 50, cropTop: 0, cropBottom: 0 } },
  { id: 'half-right', label: 'Right 50%', tag: 'Split R', fixedCrop: { cropLeft: 50, cropRight: 0, cropTop: 0, cropBottom: 0 } },
  { id: 'half-top', label: 'Top 50%', tag: 'Split T', fixedCrop: { cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 50 } },
  { id: 'half-bottom', label: 'Bottom 50%', tag: 'Split B', fixedCrop: { cropLeft: 0, cropRight: 0, cropTop: 50, cropBottom: 0 } },
  { id: 'trim-10', label: 'Margin 10%', tag: 'Border -10%', fixedCrop: { cropLeft: 10, cropRight: 10, cropTop: 10, cropBottom: 10 } },
  { id: 'trim-20', label: 'Center 60%', tag: 'Border -20%', fixedCrop: { cropLeft: 20, cropRight: 20, cropTop: 20, cropBottom: 20 } },
];

export function computeCropPatchForSizePreset(
  presetId: CropSizePresetId,
  clip: { scaleX?: number; scaleY?: number },
  asset?: { width?: number; height?: number; type?: MediaType } | null,
  projectAspectRatio: AspectRatio = '16:9'
): { cropLeft: number; cropRight: number; cropTop: number; cropBottom: number } {
  const preset = CROP_SIZE_PRESETS.find((p) => p.id === presetId);
  if (!preset) {
    return { cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0 };
  }
  if (preset.fixedCrop) {
    return { ...preset.fixedCrop };
  }
  const targetRatio = preset.ratio ?? 1;
  const projDims = ASPECT_RATIO_DIMENSIONS[projectAspectRatio] ?? { width: 1920, height: 1080 };
  const baseW =
    asset?.type === 'motion'
      ? projDims.width
      : asset?.width && asset.width > 0
      ? asset.width
      : projDims.width;
  const baseH =
    asset?.type === 'motion'
      ? projDims.height
      : asset?.height && asset.height > 0
      ? asset.height
      : projDims.height;

  const sx = Math.max(0.1, (clip.scaleX ?? 100) / 100);
  const sy = Math.max(0.1, (clip.scaleY ?? 100) / 100);
  const srcRatio = Math.max(0.05, (baseW * sx) / (baseH * sy));

  if (Math.abs(targetRatio - srcRatio) < 0.005) {
    return { cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0 };
  }

  if (targetRatio < srcRatio) {
    const totalTrimPct = Math.max(0, Math.min(92, (1 - targetRatio / srcRatio) * 100));
    const side = Math.round((totalTrimPct / 2) * 10) / 10;
    return { cropLeft: side, cropRight: side, cropTop: 0, cropBottom: 0 };
  }

  const totalTrimPct = Math.max(0, Math.min(92, (1 - srcRatio / targetRatio) * 100));
  const vert = Math.round((totalTrimPct / 2) * 10) / 10;
  return { cropLeft: 0, cropRight: 0, cropTop: vert, cropBottom: vert };
}

export type TitleTemplateCategory = 'Titles' | 'Lower Thirds';

export interface TitleTemplateItem {
  id: string;
  name: string;
  subtitle: string;
  category: TitleTemplateCategory;
  tags?: string[];
  x: number;
  y: number;
  duration: number;
  config: TextConfig;
  builtIn?: boolean;
  isCustom?: boolean;
}

export const TITLE_AND_LOWER_THIRD_TEMPLATES: TitleTemplateItem[] = [
  // Title Templates
  {
    id: 'headline',
    name: 'Center Headline',
    subtitle: 'Bold clean display centerpiece',
    category: 'Titles',
    builtIn: true,
    x: 0,
    y: 0,
    duration: 3.0,
    config: {
      text: 'Main Sequence Title',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 68,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'center',
      hasScrim: false,
      scrimOpacity: 60,
      animation: 'slide-up',
      captionOutlineWidth: 0,
      captionOutlineColor: '#050608',
    },
  },
  {
    id: 'serif-chapter',
    name: 'Editorial Serif',
    subtitle: 'Cinema chapter card typography',
    category: 'Titles',
    x: 0,
    y: -4,
    duration: 3.5,
    config: {
      text: 'Chapter One\nQuiet Horizon',
      fontFamily: 'Playfair Display',
      fontSize: 64,
      fontWeight: 600,
      color: '#FFFBEB',
      align: 'center',
      hasScrim: false,
      scrimOpacity: 50,
      animation: 'scale',
    },
  },
  {
    id: 'kinetic-impact',
    name: 'Condensed Impact',
    subtitle: 'Athletic bold uppercase opener',
    category: 'Titles',
    x: 0,
    y: 0,
    duration: 2.5,
    config: {
      text: 'BUILT FOR SPEED',
      fontFamily: 'Oswald',
      fontSize: 78,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 55,
      captionBgColor: '#090B10',
      animation: 'scale',
    },
  },
  {
    id: 'neon-cyber-title',
    name: 'Neon Cyber Glow',
    subtitle: 'Electric blue & outline display',
    category: 'Titles',
    x: 0,
    y: 0,
    duration: 3.0,
    config: {
      text: 'FUTURE VISION',
      fontFamily: 'Oswald',
      fontSize: 74,
      fontWeight: 700,
      color: '#38BDF8',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 68,
      captionBgColor: '#060A14',
      captionOutlineColor: '#FFFFFF',
      captionOutlineWidth: 2,
      animation: 'scale',
    },
  },
  {
    id: 'gold-luxury-title',
    name: 'Gold Luxury Title',
    subtitle: 'Warm gold serif cinematic header',
    category: 'Titles',
    x: 0,
    y: -2,
    duration: 3.5,
    config: {
      text: 'GRAND PREMIERE\n2026 EDITION',
      fontFamily: 'Playfair Display',
      fontSize: 62,
      fontWeight: 700,
      color: '#FDE047',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 52,
      captionBgColor: '#0F0B04',
      captionOutlineColor: '#78350F',
      captionOutlineWidth: 2,
      animation: 'fade',
    },
  },
  {
    id: 'youtube-hook-title',
    name: 'Viral Hook Banner',
    subtitle: 'High-contrast creator intro hook',
    category: 'Titles',
    x: 0,
    y: -8,
    duration: 2.5,
    config: {
      text: 'WAIT FOR THE END!',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 64,
      fontWeight: 700,
      color: '#FACC15',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 86,
      captionBgColor: '#DC2626',
      captionOutlineColor: '#050608',
      captionOutlineWidth: 3,
      animation: 'scale',
    },
  },
  {
    id: 'doc-quote-card',
    name: 'Documentary Quote',
    subtitle: 'Editorial stacked quote block',
    category: 'Titles',
    x: 0,
    y: 0,
    duration: 4.0,
    config: {
      text: '“Every frame tells\na deeper story.”',
      fontFamily: 'Playfair Display',
      fontSize: 52,
      fontWeight: 500,
      color: '#F8FAFC',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 64,
      captionBgColor: '#090D16',
      animation: 'fade',
    },
  },
  {
    id: 'urdu-arabic-title',
    name: 'Urdu / Arabic Center Title',
    subtitle: 'RTL Nastaliq / Naskh centerpiece',
    category: 'Titles',
    x: 0,
    y: 0,
    duration: 3.5,
    config: {
      text: 'خوش آمدید · نیا سفر',
      fontFamily: 'Noto Nastaliq Urdu',
      fontSize: 58,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 62,
      captionBgColor: '#07090F',
      textDirection: 'rtl',
      animation: 'fade',
    },
  },

  // Lower Third Formats
  ...SOCIAL_PLATFORM_CATALOG.flatMap((plat) => {
    const defaultTextByPlatform: Record<SocialPlatformId, string> = {
      youtube: '@YourChannel',
      instagram: '@yourhandle',
      tiktok: '@your.tiktok',
      facebook: 'Your Page Name',
      x: '@yourhandle',
      whatsapp: '+92 300 0000000',
      linkedin: 'Your Name',
      snapchat: '@yoursnap',
      telegram: 't.me/YourChannel',
      twitch: 'twitch.tv/yourname',
      pinterest: '@yourpins',
      threads: '@yourthreads',
    };
    const extraTags = plat.id === 'x' ? ['X', 'Twitter'] : [];
    return LOWER_THIRD_PRESET_STYLE_SPECS.map((spec): TitleTemplateItem => ({
      id: `title-lt-${plat.id}-${spec.idSuffix}`,
      name: `${plat.name} · ${spec.shortTitle}`,
      subtitle: `${plat.name}: ${spec.description} (no bg · editable)`,
      category: 'Lower Thirds',
      tags: ['Lower Thirds', 'Social', plat.name, ...extraTags, spec.shortTitle, spec.variant],
      builtIn: true,
      x: 0,
      y: 30,
      duration: 4.5,
      config: {
        text: defaultTextByPlatform[plat.id],
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 34,
        fontWeight: 700,
        color: spec.textColor,
        align: 'left',
        hasScrim: false,
        scrimOpacity: 0,
        animation: 'none',
        socialPlatform: plat.id,
        lowerThirdVariant: spec.variant,
        lowerThirdPrimaryColor:
          spec.variant === 'logo-pill' && plat.id === 'youtube' ? '#FF0000' : plat.primaryColor,
        lowerThirdAccentColor: plat.accentColor,
      },
    }));
  }),
  // Famous Broadcast, Creator, Documentary, Podcast, Sports & News Animated Lower Thirds (Transparent, Zero Bg)
  {
    id: 'title-lt-famous-breaking-live',
    name: 'Breaking News · Live Ribbon',
    subtitle: 'Broadcast live ticker pulse with crisp no-bg floating ribbon',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'News', 'Live', 'Broadcast', 'Animated'],
    builtIn: true,
    x: -16,
    y: 32,
    duration: 4.5,
    config: {
      text: 'BREAKING NEWS\nLive Studio Update',
      fontFamily: 'Oswald',
      fontSize: 34,
      fontWeight: 700,
      color: '#0F172A',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'breaking-ticker',
      lowerThirdBadgeIcon: 'live',
      lowerThirdPrimaryColor: '#DC2626',
      lowerThirdAccentColor: '#FACC15',
    },
  },
  {
    id: 'title-lt-famous-verified-creator',
    name: 'Verified Creator · Blue Check',
    subtitle: 'Popping blue verified check pill with clean floating bio',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Verified', 'Creator', 'Animated'],
    builtIn: true,
    x: -18,
    y: 31,
    duration: 4.5,
    config: {
      text: 'Alex Mercer · Verified\nFilmmaker & Editor',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 32,
      fontWeight: 700,
      color: '#0F172A',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'verified-creator',
      lowerThirdBadgeIcon: 'verified',
      lowerThirdPrimaryColor: '#0EA5E9',
      lowerThirdAccentColor: '#38BDF8',
    },
  },
  {
    id: 'title-lt-famous-editorial-brackets',
    name: 'Documentary · Bracket Bio',
    subtitle: 'Zero-fill kinetic corner brackets revealing bold speaker title',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Documentary', 'Minimal', 'Brackets', 'Animated'],
    builtIn: true,
    x: -20,
    y: 31,
    duration: 4.5,
    config: {
      text: 'DR. SARAH KHAN\nChief Science Advisor',
      fontFamily: 'Playfair Display',
      fontSize: 34,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'editorial-brackets',
      lowerThirdBadgeIcon: 'none',
      lowerThirdPrimaryColor: '#F59E0B',
      lowerThirdAccentColor: '#38BDF8',
    },
  },
  {
    id: 'title-lt-famous-podcast-mic',
    name: 'Podcast Host · Live Mic Wave',
    subtitle: 'Mic badge & live dancing equalizer bars beside speaker name',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Podcast', 'Audio', 'Mic', 'Animated'],
    builtIn: true,
    x: -18,
    y: 32,
    duration: 4.5,
    config: {
      text: 'Host · Studio Mic\nEpisode 42 Live',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 32,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'podcast-wave',
      lowerThirdBadgeIcon: 'mic',
      lowerThirdPrimaryColor: '#8B5CF6',
      lowerThirdAccentColor: '#22D3EE',
    },
  },
  {
    id: 'title-lt-famous-sports-slash',
    name: 'Sports Broadcast · Double Slash',
    subtitle: 'High-velocity twin speed slashes with beveled match card',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Sports', 'Broadcast', 'Slash', 'Animated'],
    builtIn: true,
    x: -16,
    y: 32,
    duration: 4.5,
    config: {
      text: 'FINAL HIGHLIGHTS\nPlayer of the Match',
      fontFamily: 'Oswald',
      fontSize: 34,
      fontWeight: 700,
      color: '#0F172A',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'double-slash',
      lowerThirdBadgeIcon: 'trophy',
      lowerThirdPrimaryColor: '#F59E0B',
      lowerThirdAccentColor: '#EF4444',
    },
  },
  {
    id: 'title-lt-famous-brush-signature',
    name: 'Signature Brush · Gold Sweep',
    subtitle: 'Backgroundless creator signature with animated paint brush stroke',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Signature', 'Brush', 'Minimal', 'Animated'],
    builtIn: true,
    x: -18,
    y: 32,
    duration: 4.5,
    config: {
      text: 'Shot & Edited by Studio Lab',
      fontFamily: 'Playfair Display',
      fontSize: 34,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'underline-brush',
      lowerThirdBadgeIcon: 'spark',
      lowerThirdPrimaryColor: '#F59E0B',
      lowerThirdAccentColor: '#FDE047',
    },
  },
  {
    id: 'title-lt-famous-cyber-hud',
    name: 'Gaming HUD · Cyber Viewfinder',
    subtitle: 'Sci-fi notched corner HUD with scanning rail (transparent)',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Gaming', 'Cyber', 'HUD', 'Animated'],
    builtIn: true,
    x: -18,
    y: 32,
    duration: 4.5,
    config: {
      text: 'PRO ARENA // LIVE STREAM',
      fontFamily: 'JetBrains Mono',
      fontSize: 30,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'cyber-hud',
      lowerThirdBadgeIcon: 'spark',
      lowerThirdPrimaryColor: '#06B6D4',
      lowerThirdAccentColor: '#EC4899',
    },
  },
  {
    id: 'title-lt-famous-aurora-gradient',
    name: 'Aurora Wave · Creator Capsule',
    subtitle: 'Flowing multi-stop gradient pill with specular glass shine',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Gradient', 'Creator', 'Animated'],
    builtIn: true,
    x: -18,
    y: 32,
    duration: 4.5,
    config: {
      text: 'Featured Guest · Special Talk',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 32,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'gradient-wave',
      lowerThirdBadgeIcon: 'verified',
      lowerThirdPrimaryColor: '#6366F1',
      lowerThirdAccentColor: '#EC4899',
    },
  },
  {
    id: 'title-lt-famous-hollow-outline',
    name: 'Hollow Neon · Electric Stroke',
    subtitle: 'Fully transparent interior with luminous dual-color animated outline',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Neon', 'Outline', 'Animated'],
    builtIn: true,
    x: -18,
    y: 32,
    duration: 4.5,
    config: {
      text: 'NIGHT EDITION · PODCAST',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 32,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'outline-stroke',
      lowerThirdBadgeIcon: 'none',
      lowerThirdPrimaryColor: '#22D3EE',
      lowerThirdAccentColor: '#A855F7',
    },
  },
  {
    id: 'title-lt-famous-cinema-cursor',
    name: 'Cinema Credit · Cursor Reveal',
    subtitle: 'Clean backgroundless director credit with blinking cursor bar',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Cinema', 'Director', 'Documentary', 'Animated'],
    builtIn: true,
    x: -20,
    y: 32,
    duration: 4.5,
    config: {
      text: 'Directed by A. Rahman · Karachi',
      fontFamily: 'JetBrains Mono',
      fontSize: 30,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'typewriter-tag',
      lowerThirdBadgeIcon: 'cinema',
      lowerThirdPrimaryColor: '#38BDF8',
      lowerThirdAccentColor: '#FACC15',
    },
  },
  {
    id: 'title-lt-famous-urdu-news',
    name: 'Urdu News · Live Lower Third',
    subtitle: 'RTL Nastaliq breaking broadcast bar with live pulse beacon',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Urdu', 'News', 'RTL', 'Animated'],
    builtIn: true,
    x: 16,
    y: 32,
    duration: 4.5,
    config: {
      text: 'بریکنگ نیوز · براہِ راست نشریات',
      fontFamily: 'Noto Nastaliq Urdu',
      fontSize: 34,
      fontWeight: 700,
      color: '#0F172A',
      align: 'left',
      textDirection: 'rtl',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'breaking-ticker',
      lowerThirdBadgeIcon: 'news',
      lowerThirdPrimaryColor: '#DC2626',
      lowerThirdAccentColor: '#FACC15',
    },
  },
  {
    id: 'title-lt-famous-urdu-brackets',
    name: 'Urdu Documentary · Bracket Bio',
    subtitle: 'Clean RTL floating Nastaliq bio with kinetic corner brackets',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Urdu', 'Documentary', 'RTL', 'Animated'],
    builtIn: true,
    x: 18,
    y: 32,
    duration: 4.5,
    config: {
      text: 'خصوصی گفتگو · اسٹوڈیو رپورٹ',
      fontFamily: 'Noto Nastaliq Urdu',
      fontSize: 34,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      textDirection: 'rtl',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'editorial-brackets',
      lowerThirdBadgeIcon: 'none',
      lowerThirdPrimaryColor: '#F59E0B',
      lowerThirdAccentColor: '#38BDF8',
    },
  },
  {
    id: 'title-lt-famous-location-beam',
    name: 'Travel Vlog · Location Glow Beam',
    subtitle: 'Transparent location name floating above animated light beam',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Travel', 'Location', 'Vlog', 'Animated'],
    builtIn: true,
    x: -20,
    y: 32,
    duration: 4.5,
    config: {
      text: 'Hunza Valley · 06:15 AM',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 32,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'minimal-line',
      lowerThirdBadgeIcon: 'spark',
      lowerThirdPrimaryColor: '#10B981',
      lowerThirdAccentColor: '#38BDF8',
    },
  },
  {
    id: 'title-lt-famous-keynote-3d',
    name: 'Keynote Speaker · 3D Floating Pill',
    subtitle: '3D hovering verified pill for talks, tutorials & interviews',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Keynote', 'Speaker', '3D', 'Animated'],
    builtIn: true,
    x: -18,
    y: 32,
    duration: 4.5,
    config: {
      text: 'Zara Ahmed · Product Lead',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 32,
      fontWeight: 700,
      color: '#0F172A',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'floating-card-3d',
      lowerThirdBadgeIcon: 'verified',
      lowerThirdPrimaryColor: '#2563EB',
      lowerThirdAccentColor: '#60A5FA',
    },
  },
  {
    id: 'title-lt-famous-glass-cinema',
    name: 'Glass Editorial · Interview Tag',
    subtitle: 'Frosted transparent glass pill with specular sweep',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Glass', 'Editorial', 'Cinema', 'Animated'],
    builtIn: true,
    x: -18,
    y: 32,
    duration: 4.5,
    config: {
      text: 'Behind The Scenes · Director Cut',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 32,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'glass-frosted',
      lowerThirdBadgeIcon: 'cinema',
      lowerThirdPrimaryColor: '#38BDF8',
      lowerThirdAccentColor: '#F8FAFC',
    },
  },
  {
    id: 'title-lt-famous-split-report',
    name: 'Special Report · Split Accent Bar',
    subtitle: 'Two-stage unfolding white capsule with bold editorial divider',
    category: 'Lower Thirds',
    tags: ['Lower Thirds', 'Famous', 'Report', 'Split', 'Broadcast', 'Animated'],
    builtIn: true,
    x: -18,
    y: 32,
    duration: 4.5,
    config: {
      text: 'SPECIAL REPORT · Exclusive',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 32,
      fontWeight: 700,
      color: '#0F172A',
      align: 'left',
      hasScrim: false,
      scrimOpacity: 0,
      animation: 'none',
      lowerThirdVariant: 'split-flap',
      lowerThirdBadgeIcon: 'news',
      lowerThirdPrimaryColor: '#DC2626',
      lowerThirdAccentColor: '#0EA5E9',
    },
  },
  {
    id: 'lower-third',
    name: 'Lower Third · Monospace',
    subtitle: 'Editorial location & timestamp bar',
    category: 'Lower Thirds',
    builtIn: true,
    x: -28,
    y: 34,
    duration: 4.0,
    config: {
      text: 'Location  ·  04:20 PM',
      fontFamily: 'JetBrains Mono',
      fontSize: 30,
      fontWeight: 500,
      color: '#F8FAFC',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 78,
      captionBgColor: '#090B10',
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-speaker-name',
    name: 'Lower Third · Speaker Name',
    subtitle: 'Two-line name & designation card',
    category: 'Lower Thirds',
    x: -26,
    y: 33,
    duration: 4.5,
    config: {
      text: 'ALEX MERCER\nCreative Director · Studio Lab',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 34,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 84,
      captionBgColor: '#0F172A',
      captionOutlineColor: '#38BDF8',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-breaking-news',
    name: 'Lower Third · Breaking News',
    subtitle: 'Bold broadcast news red banner',
    category: 'Lower Thirds',
    x: -22,
    y: 35,
    duration: 4.5,
    config: {
      text: 'BREAKING NEWS\nLive coverage from downtown studio',
      fontFamily: 'Oswald',
      fontSize: 36,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 92,
      captionBgColor: '#B91C1C',
      captionOutlineColor: '#050608',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-social-handle',
    name: 'Lower Third · Social Handle',
    subtitle: 'Creator @handle & subscribe bar',
    category: 'Lower Thirds',
    x: -28,
    y: 34,
    duration: 4.0,
    config: {
      text: '@YourChannel\nFollow for daily edits',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 32,
      fontWeight: 700,
      color: '#38BDF8',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 86,
      captionBgColor: '#070B14',
      animation: 'scale',
    },
  },
  {
    id: 'lt-podcast-guest',
    name: 'Lower Third · Podcast Guest',
    subtitle: 'Warm amber interview lower third',
    category: 'Lower Thirds',
    x: -26,
    y: 34,
    duration: 4.5,
    config: {
      text: 'GUEST INTERVIEW\nEpisode 42 · Full Talk',
      fontFamily: 'Playfair Display',
      fontSize: 34,
      fontWeight: 600,
      color: '#FDE68A',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 84,
      captionBgColor: '#1C140A',
      animation: 'fade',
    },
  },
  {
    id: 'lt-chapter-step',
    name: 'Lower Third · Step / Chapter',
    subtitle: 'Tutorial step progress tag',
    category: 'Lower Thirds',
    x: -28,
    y: 34,
    duration: 3.5,
    config: {
      text: 'STEP 01  ·  SETUP GUIDE',
      fontFamily: 'JetBrains Mono',
      fontSize: 30,
      fontWeight: 700,
      color: '#34D399',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 86,
      captionBgColor: '#061A14',
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-minimal-glass',
    name: 'Lower Third · Minimal Glass',
    subtitle: 'Clean subtle lower-center credit',
    category: 'Lower Thirds',
    x: 0,
    y: 36,
    duration: 4.0,
    config: {
      text: 'Directed & Edited by HBL Studio',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 28,
      fontWeight: 600,
      color: '#F1F5F9',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 70,
      captionBgColor: '#090B10',
      animation: 'fade',
    },
  },
  {
    id: 'lt-urdu-news',
    name: 'Lower Third · Urdu News RTL',
    subtitle: 'Right-aligned Urdu broadcast ticker',
    category: 'Lower Thirds',
    x: 24,
    y: 34,
    duration: 4.5,
    config: {
      text: 'تازہ ترین خبر · براہِ راست نشریات',
      fontFamily: 'Noto Nastaliq Urdu',
      fontSize: 34,
      fontWeight: 700,
      color: '#FEF08A',
      align: 'right',
      hasScrim: true,
      scrimOpacity: 90,
      captionBgColor: '#991B1B',
      textDirection: 'rtl',
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-youtube-subscribe',
    name: 'Lower Third · Subscribe CTA',
    subtitle: 'Creator channel bell & subscribe bar',
    category: 'Lower Thirds',
    x: -26,
    y: 34,
    duration: 4.0,
    config: {
      text: 'SUBSCRIBE NOW  ·  NEW VIDEOS WEEKLY',
      fontFamily: 'Oswald',
      fontSize: 32,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 92,
      captionBgColor: '#DC2626',
      captionOutlineColor: '#050608',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-live-ticker',
    name: 'Lower Third · Live Update Bar',
    subtitle: 'Broadcast accent cyan live status bar',
    category: 'Lower Thirds',
    tags: ['News', 'Lower Thirds'],
    builtIn: true,
    x: 0,
    y: 36,
    duration: 4.5,
    config: {
      text: 'LIVE STUDIO  |  HIGHLIGHTS & REPLAY',
      fontFamily: 'JetBrains Mono',
      fontSize: 28,
      fontWeight: 700,
      color: '#22D3EE',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 88,
      captionBgColor: '#060A14',
      animation: 'fade',
    },
  },
  // === NEW GAMING LOWER THIRDS ===
  {
    id: 'lt-gaming-esports-hud',
    name: 'Gaming · Esports Pro HUD',
    subtitle: 'Neon cyan cyber player banner for live gaming',
    category: 'Lower Thirds',
    tags: ['Gaming', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.5,
    config: {
      text: '🎮 PRO GAMER  ·  @YourGamerTag\nLIVE RANKED MATCH · 120 FPS',
      fontFamily: 'Oswald',
      fontSize: 30,
      fontWeight: 700,
      color: '#22D3EE',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 92,
      captionBgColor: '#081026',
      captionOutlineColor: '#7C3AED',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-gaming-mvp-clutch',
    name: 'Gaming · Match MVP Banner',
    subtitle: 'Purple & gold competitive kill leader card',
    category: 'Lower Thirds',
    tags: ['Gaming', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.0,
    config: {
      text: '🏆 MVP CLUTCH PLAY\nLive Stream Highlights · Follow Now',
      fontFamily: 'Oswald',
      fontSize: 31,
      fontWeight: 700,
      color: '#FDE047',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 90,
      captionBgColor: '#2E1065',
      captionOutlineColor: '#A855F7',
      captionOutlineWidth: 1,
      animation: 'scale',
    },
  },
  {
    id: 'lt-gaming-streamer-kick',
    name: 'Gaming · Live Streamer Bar',
    subtitle: 'Acid green Kick / Twitch streamer handle bar',
    category: 'Lower Thirds',
    tags: ['Gaming', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: -25,
    y: 34,
    duration: 4.5,
    config: {
      text: '🕹️ STREAMING LIVE NOW\nKick / Twitch · @StreamerHandle',
      fontFamily: 'JetBrains Mono',
      fontSize: 28,
      fontWeight: 700,
      color: '#4ADE80',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 92,
      captionBgColor: '#051B11',
      captionOutlineColor: '#16A34A',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-gaming-squad-drop',
    name: 'Gaming · Battle Royale Squad',
    subtitle: 'Orange fiery squad callout banner',
    category: 'Lower Thirds',
    tags: ['Gaming', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.0,
    config: {
      text: '🔥 SQUAD LEADER  ·  LIVE DROP\nPUBG / Valorant / Warzone Highlights',
      fontFamily: 'Oswald',
      fontSize: 30,
      fontWeight: 700,
      color: '#FB923C',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 90,
      captionBgColor: '#1C0D06',
      captionOutlineColor: '#EA580C',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  // === NEW SUBSCRIBER BANNERS ===
  {
    id: 'lt-sub-red-bell',
    name: 'Subscriber · Red Bell CTA Banner',
    subtitle: 'High-impact YouTube subscribe + notification bell strip',
    category: 'Lower Thirds',
    tags: ['Subscribe', 'YouTube', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: 0,
    y: 35,
    duration: 4.0,
    config: {
      text: '🔔 SUBSCRIBE  ·  HIT THE BELL ICON  ·  NEW VIDEOS DAILY',
      fontFamily: 'Oswald',
      fontSize: 30,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 95,
      captionBgColor: '#DC2626',
      captionOutlineColor: '#090B10',
      captionOutlineWidth: 1,
      animation: 'scale',
    },
  },
  {
    id: 'lt-sub-like-share-trio',
    name: 'Subscriber · Like Share Subscribe',
    subtitle: 'Full creator engagement dark-crimson trio bar',
    category: 'Lower Thirds',
    tags: ['Subscribe', 'YouTube', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: 0,
    y: 35,
    duration: 4.5,
    config: {
      text: '👍 LIKE   ·   💬 COMMENT   ·   🔗 SHARE   ·   🔔 SUBSCRIBE',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 28,
      fontWeight: 700,
      color: '#FEF08A',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 92,
      captionBgColor: '#7F1D1D',
      captionOutlineColor: '#EF4444',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-sub-vip-member',
    name: 'Subscriber · VIP Channel Join',
    subtitle: 'Gold & obsidian channel membership banner',
    category: 'Lower Thirds',
    tags: ['Subscribe', 'YouTube', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.0,
    config: {
      text: '⭐ JOIN CHANNEL VIP MEMBERSHIP\nUnlock Exclusive Perks & Badges',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 29,
      fontWeight: 700,
      color: '#FDE047',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 92,
      captionBgColor: '#171104',
      captionOutlineColor: '#CA8A04',
      captionOutlineWidth: 1,
      animation: 'fade',
    },
  },
  {
    id: 'lt-sub-urdu-cta',
    name: 'Subscriber · Urdu Subscribe Bar',
    subtitle: 'Right-aligned Urdu subscribe & bell prompt',
    category: 'Lower Thirds',
    tags: ['Subscribe', 'YouTube', 'Urdu / RTL', 'Lower Thirds'],
    builtIn: true,
    x: 20,
    y: 34,
    duration: 4.5,
    config: {
      text: '🔔 چینل کو سبسکرائب کریں · بیل آئیکن ضرور دبائیں',
      fontFamily: 'Noto Nastaliq Urdu',
      fontSize: 32,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'right',
      hasScrim: true,
      scrimOpacity: 94,
      captionBgColor: '#B91C1C',
      textDirection: 'rtl',
      animation: 'slide-up',
    },
  },
  // === NEW WHATSAPP BANNERS ===
  {
    id: 'lt-whatsapp-contact',
    name: 'WhatsApp · Business Number Bar',
    subtitle: 'Emerald WhatsApp contact & inquiry lower third',
    category: 'Lower Thirds',
    tags: ['WhatsApp', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.5,
    config: {
      text: '💬 WHATSAPP US: +92 300 0000000\nDirect Chat · Business Inquiries',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 29,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 94,
      captionBgColor: '#15803D',
      captionOutlineColor: '#22C55E',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-whatsapp-order-cta',
    name: 'WhatsApp · Order & Support CTA',
    subtitle: 'Fast reply WhatsApp ordering strip',
    category: 'Lower Thirds',
    tags: ['WhatsApp', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: 0,
    y: 35,
    duration: 4.0,
    config: {
      text: '💬 MESSAGE ON WHATSAPP NOW  ·  +92 300 1234567',
      fontFamily: 'Oswald',
      fontSize: 30,
      fontWeight: 700,
      color: '#DCFCE7',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 92,
      captionBgColor: '#064E3B',
      captionOutlineColor: '#10B981',
      captionOutlineWidth: 1,
      animation: 'scale',
    },
  },
  {
    id: 'lt-whatsapp-urdu-bar',
    name: 'WhatsApp · Urdu Contact Banner',
    subtitle: 'RTL Urdu WhatsApp contact & booking bar',
    category: 'Lower Thirds',
    tags: ['WhatsApp', 'Urdu / RTL', 'Lower Thirds'],
    builtIn: true,
    x: 22,
    y: 34,
    duration: 4.5,
    config: {
      text: '💬 واٹس ایپ پر رابطہ کریں · 0300-0000000',
      fontFamily: 'Noto Nastaliq Urdu',
      fontSize: 32,
      fontWeight: 700,
      color: '#ECFDF5',
      align: 'right',
      hasScrim: true,
      scrimOpacity: 94,
      captionBgColor: '#047857',
      textDirection: 'rtl',
      animation: 'slide-up',
    },
  },
  // === NEW TIKTOK BANNERS ===
  {
    id: 'lt-tiktok-creator',
    name: 'TikTok · Creator Handle Bar',
    subtitle: 'TikTok cyan-pink signature handle lower third',
    category: 'Lower Thirds',
    tags: ['TikTok', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.0,
    config: {
      text: '♪ TIKTOK  ·  @YourTikTokHandle\nFollow for Daily Viral Shorts',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 30,
      fontWeight: 700,
      color: '#22D3EE',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 94,
      captionBgColor: '#09090B',
      captionOutlineColor: '#F43F5E',
      captionOutlineWidth: 1,
      animation: 'scale',
    },
  },
  {
    id: 'lt-tiktok-follow-part2',
    name: 'TikTok · Part 2 Follow Banner',
    subtitle: 'Pink & obsidian TikTok engagement bar',
    category: 'Lower Thirds',
    tags: ['TikTok', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: 0,
    y: 35,
    duration: 4.0,
    config: {
      text: '♪ FOLLOW ON TIKTOK FOR PART 2  ·  @YourHandle',
      fontFamily: 'Oswald',
      fontSize: 30,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 94,
      captionBgColor: '#BE123C',
      captionOutlineColor: '#22D3EE',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  // === NEW FACEBOOK BANNERS ===
  {
    id: 'lt-facebook-page',
    name: 'Facebook · Page Follow Banner',
    subtitle: 'Classic royal blue Facebook page promo bar',
    category: 'Lower Thirds',
    tags: ['Facebook', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.5,
    config: {
      text: 'f FACEBOOK  ·  fb.com/YourPage\nLike & Follow Our Official Page',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 29,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 94,
      captionBgColor: '#1D4ED8',
      captionOutlineColor: '#60A5FA',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-facebook-live',
    name: 'Facebook · Live Broadcast Bar',
    subtitle: 'Facebook Live royal-red broadcast tag',
    category: 'Lower Thirds',
    tags: ['Facebook', 'News', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.5,
    config: {
      text: 'f LIVE ON FACEBOOK  ·  SHARE THIS STREAM',
      fontFamily: 'Oswald',
      fontSize: 31,
      fontWeight: 700,
      color: '#DBEAFE',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 94,
      captionBgColor: '#1E3A8A',
      captionOutlineColor: '#3B82F6',
      captionOutlineWidth: 1,
      animation: 'fade',
    },
  },
  // === INSTAGRAM, YOUTUBE, X, TELEGRAM & ALL SOCIAL HUB ===
  {
    id: 'lt-instagram-reels',
    name: 'Instagram · Creator Handle Pill',
    subtitle: 'Instagram pink-magenta creator lower third',
    category: 'Lower Thirds',
    tags: ['Instagram', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.0,
    config: {
      text: '◎ INSTAGRAM  ·  @YourInstagram\nReels · Behind the Scenes',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 29,
      fontWeight: 700,
      color: '#FDF2F8',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 92,
      captionBgColor: '#9D174D',
      captionOutlineColor: '#F472B6',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-youtube-channel',
    name: 'YouTube · Official Channel Tag',
    subtitle: 'Red & slate YouTube channel handle bar',
    category: 'Lower Thirds',
    tags: ['YouTube', 'Subscribe', 'Social', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.0,
    config: {
      text: '▶ YOUTUBE  ·  youtube.com/@YourChannel\nSubscribe & Watch Full Episode',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 29,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 94,
      captionBgColor: '#991B1B',
      captionOutlineColor: '#F87171',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-x-twitter-tag',
    name: 'X (Twitter) · Verified Tag',
    subtitle: 'Sleek monochrome X verified social tag',
    category: 'Lower Thirds',
    tags: ['Social', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.0,
    config: {
      text: '𝕏  @YourXHandle  ✓\nBreaking Updates & Threads',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 29,
      fontWeight: 700,
      color: '#F8FAFC',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 94,
      captionBgColor: '#09090B',
      captionOutlineColor: '#38BDF8',
      captionOutlineWidth: 1,
      animation: 'fade',
    },
  },
  {
    id: 'lt-telegram-channel',
    name: 'Telegram · Channel Invite Bar',
    subtitle: 'Sky blue Telegram community channel banner',
    category: 'Lower Thirds',
    tags: ['Social', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.0,
    config: {
      text: '✈ TELEGRAM  ·  t.me/YourChannel\nJoin Free Alerts & Downloads',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 29,
      fontWeight: 700,
      color: '#E0F2FE',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 92,
      captionBgColor: '#0369A1',
      captionOutlineColor: '#38BDF8',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  {
    id: 'lt-all-social-hub',
    name: 'All Social Media · Follow Strip',
    subtitle: 'Combined YouTube · TikTok · Instagram · Facebook · WhatsApp strip',
    category: 'Lower Thirds',
    tags: ['Social', 'YouTube', 'TikTok', 'Instagram', 'Facebook', 'WhatsApp', 'Lower Thirds'],
    builtIn: true,
    x: 0,
    y: 35,
    duration: 4.5,
    config: {
      text: '▶ YT  ·  ♪ TikTok  ·  ◎ IG  ·  f FB  ·  💬 WA   |   @YourBrand',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 27,
      fontWeight: 700,
      color: '#38BDF8',
      align: 'center',
      hasScrim: true,
      scrimOpacity: 94,
      captionBgColor: '#060A14',
      captionOutlineColor: '#8B5CF6',
      captionOutlineWidth: 1,
      animation: 'fade',
    },
  },
  {
    id: 'lt-modern-glass-pill',
    name: 'Modern Banner · Cyber Glass Split',
    subtitle: 'Sleek translucent dark glass presenter banner',
    category: 'Lower Thirds',
    tags: ['News', 'Lower Thirds'],
    builtIn: true,
    x: -24,
    y: 34,
    duration: 4.5,
    config: {
      text: 'PRESENTER NAME\nTech Host & Creator  ·  Studio 2026',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 30,
      fontWeight: 700,
      color: '#F1F5F9',
      align: 'left',
      hasScrim: true,
      scrimOpacity: 88,
      captionBgColor: '#0F172A',
      captionOutlineColor: '#22D3EE',
      captionOutlineWidth: 1,
      animation: 'slide-up',
    },
  },
  ...Array.from({ length: 195 }, (_, i) => {
    const baseCategories = ['Titles', 'Lower Thirds', 'Cinematic', 'Social', 'Gaming', 'Subscribe', 'WhatsApp', 'TikTok', 'Facebook', 'News', 'Urdu / RTL'];
    const baseFonts = ['Plus Jakarta Sans', 'Playfair Display', 'Oswald', 'JetBrains Mono', 'Noto Nastaliq Urdu'];
    const baseColors = ['#FFFFFF', '#38BDF8', '#FDE047', '#34D399', '#F43F5E', '#A855F7', '#FB923C', '#22D3EE'];
    const baseBgColors = ['#090B10', '#0F172A', '#1C140A', '#061A14', '#1E1B4B', '#2E1065', '#060A14'];
    const cat = baseCategories[i % baseCategories.length];
    const font = baseFonts[i % baseFonts.length];
    const color = baseColors[i % baseColors.length];
    const bg = baseBgColors[i % baseBgColors.length];
    const isLower = cat !== 'Titles' || i % 3 === 1;
    return {
      id: `template-gen-${i + 1}`,
      name: `${cat} Banner ${i + 1}`,
      subtitle: `Professional ${cat.toLowerCase()} banner style #${i + 1}`,
      category: (isLower ? 'Lower Thirds' : 'Titles') as TitleTemplateCategory,
      tags: [cat, isLower ? 'Lower Thirds' : 'Titles'],
      builtIn: true,
      x: isLower ? -26 : 0,
      y: isLower ? 34 : (i % 2 === 0 ? 0 : -3),
      duration: 3.5,
      config: {
        text: isLower ? `${cat} Banner ${i + 1}\n@YourChannel · Follow Now` : `Cinematic Headline ${i + 1}`,
        fontFamily: font,
        fontSize: isLower ? 30 : 64,
        fontWeight: 700 as (500 | 600 | 700),
        color: color,
        align: (isLower ? 'left' : 'center') as ('left' | 'center' | 'right'),
        hasScrim: true,
        scrimOpacity: 84,
        captionBgColor: bg,
        captionOutlineColor: '#050608',
        captionOutlineWidth: i % 4 === 0 ? 1 : 0,
        animation: (i % 2 === 0 ? 'slide-up' : 'fade') as TextAnimation,
      },
    };
  }),
];

export type SourcePreviewItem =
  | { kind: 'asset'; asset: MediaAsset }
  | {
      kind: 'stock';
      item: {
        id: string;
        title: string;
        type: 'video' | 'image';
        thumbUrl?: string;
        previewUrl?: string;
        downloadUrl?: string;
        duration?: number;
        width?: number;
        height?: number;
        license?: string;
        source?: string;
        author?: string;
        suggestedFilename?: string;
        mimeType?: string;
      };
    }
  | { kind: 'title'; name: string; category?: string; config: TextConfig }
  | { kind: 'sticker'; preset: StickerPresetInfo }
  | { kind: 'fx'; fx: VisualEffectInfo }
  | { kind: 'frame'; frame: FramePresetInfo }
  | { kind: 'mask'; mask: MaskPresetInfo }
  | { kind: 'animation'; animation: AnimationPresetInfo }
  | { kind: 'transition'; transition: TransitionPreset }
  | { kind: 'sfx'; id: string; label: string; category?: string; duration: number; description?: string }
  | { kind: 'music'; id: string; label: string; category?: string; accent?: string; duration?: number; description?: string };
