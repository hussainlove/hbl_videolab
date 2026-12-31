import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Captions,
  Check,
  Download,
  Film,
  Frame,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Music,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Sliders,
  Smile,
  Sparkles,
  Square,
  Star,
  Trash2,
  Type,
  Upload,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { BUILTIN_MOTION_ASSETS } from '../data/sampleProject';
import {
  ANIMATION_PRESETS,
  AnimationCategory,
  AnimationPresetInfo,
  ClipAnimationPreset,
  ContextPropertiesTarget,
  CustomFont,
  CustomMaskItem,
  FAMOUS_STICKERS,
  FRAME_PRESETS,
  FramePreset,
  FramePresetInfo,
  MASK_PRESETS,
  MaskPresetInfo,
  MaskShape,
  MediaAsset,
  MusicCategory,
  MusicPresetInfo,
  SOCIAL_PLATFORM_CATALOG,
  SocialPlatformId,
  SourcePreviewItem,
  StickerCategory,
  StickerPresetInfo,
  TextConfig,
  TimelineClip,
  TITLE_AND_LOWER_THIRD_TEMPLATES,
  TitleTemplateCategory,
  TitleTemplateItem,
  TransitionPreset,
  TransitionType,
  VISUAL_EFFECT_PRESETS,
  VisualEffectCategory,
  VisualEffectInfo,
  VisualEffectPreset,
} from '../types/editor';
import {
  FAMOUS_SFX_CATALOG,
  SfxCategory,
  SfxPresetInfo,
  synthesizeSfxTrack,
  FAMOUS_MUSIC_CATALOG,
  synthesizeMusicTrack,
} from '../utils/audioSynth';
import { CaptionCue } from '../utils/captions';
import {
  collectCompoundThumbnailUrls,
  isCompoundAudioOnly,
} from '../utils/compoundClips';
import {
  makeAnimationStorageKey,
  makeFrameStorageKey,
  makeFxStorageKey,
  makeMaskStorageKey,
  makeTitleStorageKey,
} from '../utils/effectsStorage';
import { downloadCustomMaskPng } from '../utils/maskStorage';
import { TRANSITIONS_CATALOG } from '../utils/transitionsStorage';
import { clamp, formatShortTime, uid } from '../utils/time';
import {
  downloadStockItemAsFile,
  searchStockMedia,
  STOCK_QUICK_CATEGORIES,
  StockLicenseMode,
  StockMediaFilterType,
  StockMediaItem,
  triggerBrowserStockDownload,
} from '../utils/stockMedia';
import type { TextPresetSeed } from './TextStudioModal';

interface MediaBinProps {
  assets: MediaAsset[];
  customFonts: CustomFont[];
  customMasks: CustomMaskItem[];
  downloadedTransitionIds: TransitionType[];
  downloadedEffectKeys: string[];
  hasSelectedClip: boolean;
  hasSelectedVisualClip: boolean;
  hasRenderableClips?: boolean;
  onImportFiles: (files: FileList) => Promise<void>;
  onImportStockFile?: (file: File, addToTimeline?: boolean) => Promise<MediaAsset | null>;
  onImportFonts: (files: FileList) => Promise<CustomFont | null>;
  onOpenAutoFonts: () => void;
  onOpenCustomMaskModal: () => void;
  onOpenProperties: (target: ContextPropertiesTarget) => void;
  onDownloadTransition: (preset: TransitionPreset) => Promise<void>;
  onDownloadAllTransitions: () => Promise<void>;
  onApplyTransition: (type: TransitionType, edge: 'in' | 'out', defaultDuration: number) => void;
  onQuickAddTransition?: (type: TransitionType, defaultDuration: number) => void;
  onApplyTransitionToAll?: (type: TransitionType, defaultDuration: number) => void;
  onDownloadEffectItem: (key: string, label: string) => Promise<void>;
  onDownloadAllEffects: () => Promise<void>;
  onDownloadAllFrames: () => Promise<void>;
  onDownloadAllMasks: () => Promise<void>;
  onDownloadAllAnimations: () => Promise<void>;
  onDownloadAllCaptionPresets?: () => Promise<void>;
  onDownloadAllPacks?: () => Promise<void>;
  onApplyVisualEffect: (presetId: VisualEffectPreset) => void;
  onAddFxAsLayer?: (presetId: VisualEffectPreset) => void;
  onApplyFramePreset: (frameId: FramePreset) => void;
  onApplyMaskPreset: (maskShape: MaskShape) => void;
  onApplyCustomMask: (mask: CustomMaskItem) => void;
  onApplyAnimationPreset: (
    animationId: ClipAnimationPreset,
    category?: AnimationCategory
  ) => void;
  onAddAnimationAsLayer?: (
    animationId: ClipAnimationPreset,
    category?: AnimationCategory
  ) => void;
  onAddAssetToTimeline: (asset: MediaAsset) => void;
  onAddAssetsToTimeline: (assets: MediaAsset[]) => void;
  onCreateCompoundFromAssets?: (assets: MediaAsset[]) => void;
  onAddTitleTemplate: (name: string, config: TextConfig, x?: number, y?: number, duration?: number) => void;
  onAddSticker: (preset: StickerPresetInfo) => void;
  onAddSfxToTimeline?: (presetId: string) => void;
  onAddMusicToTimeline?: (presetId: string, duration?: number) => void;
  onDownloadAllTitleTemplates?: () => Promise<void>;
  customTitleTemplates?: TitleTemplateItem[];
  onSaveCustomTitleTemplate?: (tpl: TitleTemplateItem) => void;
  onDeleteCustomTitleTemplate?: (id: string) => void;
  captionCount: number;
  captionClips?: TimelineClip[];
  currentTime?: number;
  onSeek?: (time: number) => void;
  onUpdateCaptionText?: (clipId: string, text: string) => void;
  onDeleteCaptionCue?: (clipId: string) => void;
  defaultCaptionConfig: TextConfig;
  autoSyncCaptions?: boolean;
  onChangeAutoSyncCaptions?: (next: boolean) => void;
  onChangeDefaultCaptionConfig: (patch: Partial<TextConfig>) => void;
  onApplyCaptionStyleToAll: (config: TextConfig) => void;
  onGenerateCaptions: (cues: CaptionCue[], config: TextConfig, atPlayhead?: boolean) => void;
  onAutoDetectAudioCaptions: (targetLanguage: string, maxWordsPerCue: number) => Promise<void>;
  onOfflineWhisperCaptions: (targetLanguage: string, maxWordsPerCue: number) => Promise<void>;
  onOfflineSyncAudioCaptions: (scriptText?: string, maxWordsPerCue?: number) => Promise<void>;
  onTranslateCaptions: (
    targetLanguage: string,
    scriptText?: string,
    cueSeconds?: number,
    maxWordsPerCue?: number
  ) => Promise<boolean>;
  isAutoCaptionLoading: boolean;
  autoCaptionStatus: {
    kind: 'info' | 'success' | 'error';
    message: string;
    progressPercent?: number;
    completedChunks?: number;
    totalChunks?: number;
    detectedLanguage?: string;
    script?: string;
    direction?: 'ltr' | 'rtl';
  } | null;
  onDismissAutoCaptionStatus: () => void;
  onExportCaptionsSrt: () => void;
  onExportCaptionsVtt: () => void;
  onExportCaptionsAss?: () => void;
  onExportCaptionsTxt?: () => void;
  onClearCaptions: () => void;
  onOpenCaptionStudio?: () => void;
  onOpenTextStudio?: (seed?: TextPresetSeed) => void;
  isImporting: boolean;
  defaultImageDuration?: number;
  onChangeDefaultImageDuration?: (sec: number) => void;
  onDeleteAsset?: (assetId: string) => void;
  onPreviewAsset?: (asset: MediaAsset) => void;
  onPreviewItem?: (item: SourcePreviewItem) => void;
  timelineImageCount?: number;
  timelineVideoCount?: number;
  onAutoProStyleImages?: () => void;
  onAutoProStyleVideos?: () => void;
  width?: number;
}

const serialCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function compareSerialWise(a: MediaAsset, b: MediaAsset): number {
  const numCmp = serialCollator.compare(a.name, b.name);
  if (numCmp !== 0) return numCmp;
  return a.name.localeCompare(b.name);
}

type BinTab = 'media' | 'stock' | 'music' | 'titles' | 'stickers' | 'sfx' | 'transitions' | 'backdrops';
type MusicCategoryFilter = 'All' | MusicCategory;
type TitlesSubTab = 'titles' | 'captions';
type TitleCategoryFilter =
  | 'All'
  | 'Lower Thirds'
  | 'Titles'
  | 'Gaming'
  | 'Subscribe'
  | 'WhatsApp'
  | 'TikTok'
  | 'Facebook'
  | 'Instagram'
  | 'YouTube'
  | 'News'
  | 'Urdu / RTL';
type SfxCategoryFilter = 'All' | SfxCategory;
type MediaViewMode = 'list' | 'grid';
type StickerCategoryFilter = 'All' | StickerCategory;
type FxSubTab = 'effects' | 'frames' | 'masks' | 'animations' | 'transitions';
type FxCategoryFilter = 'All' | VisualEffectCategory;
type AnimCategoryFilter = 'All' | AnimationCategory;
type FavoriteSection =
  | 'media'
  | 'stock'
  | 'music'
  | 'titles'
  | 'stickers'
  | 'sfx'
  | 'effects'
  | 'frames'
  | 'masks'
  | 'animations'
  | 'transitions'
  | 'backdrops';

function FavoriteStarButton({
  active,
  onToggle,
  size = 'sm',
  className = '',
  label,
}: {
  active: boolean;
  onToggle: () => void;
  size?: 'xs' | 'sm';
  className?: string;
  label?: string;
}) {
  const boxCls = size === 'xs' ? 'w-5.5 h-5.5' : 'w-6 h-6';
  const iconCls = size === 'xs' ? 'w-2.5 h-2.5' : 'w-3 h-3';
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      aria-pressed={active}
      title={active ? `Remove ${label ? `"${label}" ` : ''}from Favorites` : `Add ${label ? `"${label}" ` : ''}to Favorites`}
      className={`glow-btn ${boxCls} rounded border flex items-center justify-center shrink-0 transition-colors ${
        active
          ? 'bg-amber-500/25 border-amber-400/60 text-amber-300 hover:bg-amber-500/35'
          : 'bg-[#07090F]/80 border-white/[0.1] text-slate-400 hover:text-amber-300 hover:border-amber-400/40'
      } ${className}`}
    >
      <Star className={`${iconCls} ${active ? 'fill-amber-300 text-amber-300' : ''}`} />
    </button>
  );
}

function FavoritesFilterButton({
  active,
  count,
  onClick,
  compact = false,
}: {
  active: boolean;
  count: number;
  onClick: () => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title="Filter by Favorites"
      className={`glow-btn ${compact ? 'h-6 px-1.5 text-[10px]' : 'h-6 px-1.5 text-[10px]'} font-medium rounded border whitespace-nowrap shrink-0 flex items-center gap-1 transition-colors ${
        active
          ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
          : 'bg-[#07090F] border-white/[0.08] text-slate-400 hover:text-amber-200 hover:border-amber-400/35'
      }`}
    >
      <Star className={`w-2.5 h-2.5 ${active ? 'fill-amber-300 text-amber-300' : ''}`} />
      <span>Fav{count > 0 ? ` (${count})` : ''}</span>
    </button>
  );
}

function SectionSearchBar({
  value,
  onChange,
  placeholder,
  compact = false,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  compact?: boolean;
}) {
  return (
    <div className="relative flex-1 min-w-0">
      <Search className={`${compact ? 'w-3 h-3 left-2' : 'w-3.5 h-3.5 left-2.5'} text-slate-500 absolute top-1/2 -translate-y-1/2 pointer-events-none`} />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full ${compact ? 'h-6.5 pl-6.5 pr-5.5 text-[11px] rounded-md' : 'pl-8 pr-7 py-1.5 text-xs rounded-lg'} text-slate-100 bg-[#07090F] border border-white/[0.1] focus:outline-none focus:border-sky-400 placeholder:text-slate-500`}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="glow-btn absolute right-1 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white border border-transparent"
          title="Clear search"
        >
          <X className="w-2.5 h-2.5" />
        </button>
      )}
    </div>
  );
}

function BinViewControls({
  viewMode,
  onChangeViewMode,
  tileSize,
  onChangeTileSize,
  minSize = 68,
  maxSize = 240,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  afterSearch,
  trailing,
}: {
  viewMode: MediaViewMode;
  onChangeViewMode: (mode: MediaViewMode) => void;
  tileSize: number;
  onChangeTileSize: (size: number) => void;
  minSize?: number;
  maxSize?: number;
  searchValue?: string;
  onSearchChange?: (next: string) => void;
  searchPlaceholder?: string;
  afterSearch?: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  const pct = Math.round(((tileSize - minSize) / (maxSize - minSize)) * 100);
  const hasSearch = typeof searchValue === 'string' && Boolean(onSearchChange);
  return (
    <div className="flex items-center gap-1 min-w-0">
      {hasSearch && onSearchChange && (
        <SectionSearchBar
          value={searchValue}
          onChange={onSearchChange}
          placeholder={searchPlaceholder ?? 'Search...'}
          compact
        />
      )}

      {afterSearch}

      {/* Compact inline View Size Slider on the same row as search bar */}
      <div
        className="flex items-center gap-0.5 shrink-0 px-1 h-6.5 rounded-md bg-[#0A0C10] border border-white/[0.08]"
        title={`Tile / file size: ${tileSize}px (${pct}%)`}
      >
        <input
          type="range"
          min={minSize}
          max={maxSize}
          step={4}
          value={tileSize}
          onChange={(e) => onChangeTileSize(Number(e.target.value))}
          aria-label="Item size"
          className="w-10 @[320px]:w-12 @[380px]:w-16 h-1 rounded-full appearance-none cursor-pointer accent-cyan-400"
          style={{
            background: `linear-gradient(90deg, #14b8a6 0%, #22d3ee ${pct}%, rgba(255,255,255,0.14) ${pct}%)`,
          }}
        />
        <span className="hidden @[380px]:inline text-[9px] font-mono tabular-nums text-slate-400 w-6 text-right shrink-0">
          {pct}%
        </span>
      </div>

      <div
        role="group"
        aria-label="View mode"
        className="flex items-center gap-0.5 p-0.5 rounded-md bg-[#0A0C10] border border-white/[0.08] shrink-0"
      >
        <button
          type="button"
          onClick={() => onChangeViewMode('list')}
          aria-pressed={viewMode === 'list'}
          title="List view"
          aria-label="List view"
          className={`glow-btn w-5.5 h-5.5 rounded border border-transparent flex items-center justify-center ${
            viewMode === 'list'
              ? 'bg-teal-500/20 text-teal-300'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <List className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => onChangeViewMode('grid')}
          aria-pressed={viewMode === 'grid'}
          title="Grid view"
          aria-label="Grid view"
          className={`glow-btn w-5.5 h-5.5 rounded border border-transparent flex items-center justify-center ${
            viewMode === 'grid'
              ? 'bg-teal-500/20 text-teal-300'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <LayoutGrid className="w-3 h-3" />
        </button>
      </div>

      {trailing}
    </div>
  );
}

export function MediaBin({
  assets,
  customFonts,
  customMasks,
  downloadedTransitionIds,
  downloadedEffectKeys,
  hasSelectedClip,
  hasSelectedVisualClip,
  hasRenderableClips = true,
  onImportFiles,
  onImportStockFile,
  onImportFonts,
  onOpenAutoFonts,
  onOpenCustomMaskModal,
  onOpenProperties,
  onDownloadTransition,
  onDownloadAllTransitions,
  onApplyTransition,
  onQuickAddTransition,
  onApplyTransitionToAll,
  onDownloadEffectItem,
  onDownloadAllEffects,
  onDownloadAllFrames,
  onDownloadAllMasks,
  onDownloadAllAnimations,
  onDownloadAllCaptionPresets,
  onDownloadAllPacks,
  onApplyVisualEffect,
  onAddFxAsLayer,
  onApplyFramePreset,
  onApplyMaskPreset,
  onApplyCustomMask,
  onApplyAnimationPreset,
  onAddAnimationAsLayer,
  onAddAssetToTimeline,
  onAddAssetsToTimeline,
  onCreateCompoundFromAssets,
  onAddTitleTemplate,
  onAddSticker,
  onAddSfxToTimeline,
  onAddMusicToTimeline,
  onDownloadAllTitleTemplates,
  customTitleTemplates = [],
  onSaveCustomTitleTemplate,
  onDeleteCustomTitleTemplate,
  captionCount,
  captionClips = [],
  currentTime = 0,
  onSeek,
  onUpdateCaptionText,
  onDeleteCaptionCue,
  defaultCaptionConfig,
  autoSyncCaptions = true,
  onChangeAutoSyncCaptions,
  onChangeDefaultCaptionConfig,
  onApplyCaptionStyleToAll,
  onGenerateCaptions,
  onAutoDetectAudioCaptions,
  onOfflineWhisperCaptions,
  onOfflineSyncAudioCaptions,
  onTranslateCaptions,
  isAutoCaptionLoading,
  autoCaptionStatus,
  onDismissAutoCaptionStatus,
  onExportCaptionsSrt,
  onExportCaptionsVtt,
  onExportCaptionsAss,
  onExportCaptionsTxt,
  onClearCaptions,
  onOpenCaptionStudio,
  onOpenTextStudio,
  isImporting,
  defaultImageDuration = 4,
  onChangeDefaultImageDuration,
  width = 272,
  onDeleteAsset,
  onPreviewAsset,
  onPreviewItem,
  timelineImageCount = 0,
  timelineVideoCount = 0,
  onAutoProStyleImages,
  onAutoProStyleVideos,
}: MediaBinProps) {
  const [tab, setTab] = useState<BinTab>('media');
  const [titlesSubTab, setTitlesSubTab] = useState<TitlesSubTab>('titles');
  const [titleCategory, setTitleCategory] = useState<TitleCategoryFilter>('All');
  const [titlePlatformFilter, setTitlePlatformFilter] = useState<'all' | SocialPlatformId>('all');
  const [sfxCategory, setSfxCategory] = useState<SfxCategoryFilter>('All');
  const [playingSfxId, setPlayingSfxId] = useState<string | null>(null);
  const sfxAudioRef = useRef<HTMLAudioElement | null>(null);
  const sfxUrlCacheRef = useRef<Map<string, string>>(new Map());

  // Background Music (BGM) state
  const [musicCategory, setMusicCategory] = useState<MusicCategoryFilter>('All');
  const [playingMusicId, setPlayingMusicId] = useState<string | null>(null);
  const [musicDurations, setMusicDurations] = useState<Record<string, number>>({});
  const musicAudioRef = useRef<HTMLAudioElement | null>(null);
  const musicUrlCacheRef = useRef<Map<string, string>>(new Map());

  const [viewModesByTab, setViewModesByTab] = useState<Record<BinTab, MediaViewMode>>(() => {
    const defaults: Record<BinTab, MediaViewMode> = {
      media: 'grid',
      stock: 'grid',
      music: 'list',
      titles: 'list',
      stickers: 'grid',
      sfx: 'list',
      transitions: 'list',
      backdrops: 'grid',
    };
    try {
      const legacyMedia = window.localStorage.getItem('framecut.mediaViewMode');
      if (legacyMedia === 'list' || legacyMedia === 'grid') {
        defaults.media = legacyMedia;
      }
      const raw = window.localStorage.getItem('framecut.binViewModes');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<BinTab, unknown>>;
        (Object.keys(defaults) as BinTab[]).forEach((k) => {
          if (parsed[k] === 'list' || parsed[k] === 'grid') {
            defaults[k] = parsed[k] as MediaViewMode;
          }
        });
      }
    } catch {
      // ignore storage failure
    }
    return defaults;
  });
  const [binTileSize, setBinTileSize] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('framecut.binTileSize'));
      if (Number.isFinite(saved) && saved >= 68 && saved <= 240) {
        return Math.round(saved);
      }
    } catch {
      // ignore storage failure
    }
    return 124;
  });
  const mediaViewMode = viewModesByTab.media;
  const isCompactTile = binTileSize < 102;
  const isLargeTile = binTileSize >= 172;
  const listThumbW = Math.round(clamp(binTileSize * 0.42, 30, 88));
  const listThumbH = Math.round(clamp(binTileSize * 0.28, 22, 56));
  const listPadPx = Math.round(clamp((binTileSize - 68) / 30 + 6, 6, 12));
  const listIconBoxPx = Math.round(clamp(binTileSize * 0.27, 24, 48));
  const [fxSubTab, setFxSubTab] = useState<FxSubTab>('effects');
  const [fxCategory, setFxCategory] = useState<FxCategoryFilter>('All');
  const [animCategory, setAnimCategory] = useState<AnimCategoryFilter>('All');
  const [stickerCategory, setStickerCategory] = useState<StickerCategoryFilter>('All');
  const [stickerPlatformFilter, setStickerPlatformFilter] = useState<'all' | SocialPlatformId>('all');

  // Unified persistent Favorites across every section
  const [favoritesMap, setFavoritesMap] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem('hblvidedit.favorites.v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const clean: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (v === true) clean[k] = true;
        }
        return clean;
      }
    } catch {
      // ignore storage failure
    }
    return {};
  });
  const [favoriteStockItems, setFavoriteStockItems] = useState<Record<string, StockMediaItem>>(() => {
    try {
      const raw = window.localStorage.getItem('hblvidedit.favoriteStockItems.v1');
      if (raw) return JSON.parse(raw) as Record<string, StockMediaItem>;
    } catch {
      // ignore storage failure
    }
    return {};
  });
  const [favoritesOnlySections, setFavoritesOnlySections] = useState<Record<FavoriteSection, boolean>>({
    media: false,
    stock: false,
    music: false,
    titles: false,
    stickers: false,
    sfx: false,
    effects: false,
    frames: false,
    masks: false,
    animations: false,
    transitions: false,
    backdrops: false,
  });

  const makeFavKey = (section: FavoriteSection, id: string) => `${section}:${id}`;
  const isFavoriteItem = (section: FavoriteSection, id: string) =>
    Boolean(favoritesMap[makeFavKey(section, id)]);
  const toggleFavoriteItem = (section: FavoriteSection, id: string, stockItem?: StockMediaItem) => {
    const key = makeFavKey(section, id);
    const willBeFav = !favoritesMap[key];
    setFavoritesMap((prev) => {
      const next = { ...prev };
      if (willBeFav) next[key] = true;
      else delete next[key];
      try {
        window.localStorage.setItem('hblvidedit.favorites.v1', JSON.stringify(next));
      } catch {
        // ignore storage failure
      }
      return next;
    });
    if (section === 'stock') {
      setFavoriteStockItems((prev) => {
        const next = { ...prev };
        if (willBeFav && stockItem) next[id] = stockItem;
        else if (!willBeFav) delete next[id];
        try {
          window.localStorage.setItem('hblvidedit.favoriteStockItems.v1', JSON.stringify(next));
        } catch {
          // ignore storage failure
        }
        return next;
      });
    }
  };
  const toggleFavOnlySection = (section: FavoriteSection) => {
    setFavoritesOnlySections((prev) => ({ ...prev, [section]: !prev[section] }));
  };
  const countSectionFavorites = (section: FavoriteSection) => {
    const prefix = `${section}:`;
    let count = 0;
    for (const k of Object.keys(favoritesMap)) {
      if (k.startsWith(prefix) && favoritesMap[k]) count++;
    }
    return count;
  };

  // Dedicated search queries per section box
  const [mediaQuery, setMediaQuery] = useState('');
  const [titlesQuery, setTitlesQuery] = useState('');
  const [stickersQuery, setStickersQuery] = useState('');
  const [sfxQuery, setSfxQuery] = useState('');
  const [musicQuery, setMusicQuery] = useState('');
  const [effectsQuery, setEffectsQuery] = useState('');
  const [framesQuery, setFramesQuery] = useState('');
  const [masksQuery, setMasksQuery] = useState('');
  const [animationsQuery, setAnimationsQuery] = useState('');
  const [transitionsQuery, setTransitionsQuery] = useState('');
  const [motionQuery, setMotionQuery] = useState('');

  const [isDragOver, setIsDragOver] = useState(false);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [assetContextMenu, setAssetContextMenu] = useState<{
    x: number;
    y: number;
    asset: MediaAsset;
  } | null>(null);
  const [visibleMediaLimit, setVisibleMediaLimit] = useState(120);
  const [imageDurDraft, setImageDurDraft] = useState(String(defaultImageDuration));
  const [isEditingImageDur, setIsEditingImageDur] = useState(false);
  const anchorAssetIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fontInputRef = useRef<HTMLInputElement>(null);

  // Copyright-free Stock Videos & Images state
  const [stockQueryInput, setStockQueryInput] = useState('nature');
  const [stockActiveQuery, setStockActiveQuery] = useState('nature');
  const [stockTypeFilter, setStockTypeFilter] = useState<StockMediaFilterType>('all');
  const [stockLicenseMode, setStockLicenseMode] = useState<StockLicenseMode>('all');
  const [stockItems, setStockItems] = useState<StockMediaItem[]>([]);
  const [stockPage, setStockPage] = useState(1);
  const [stockHasMore, setStockHasMore] = useState(false);
  const [stockSources, setStockSources] = useState<string[]>([]);
  const [isStockLoading, setIsStockLoading] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);
  const [busyStockIds, setBusyStockIds] = useState<Record<string, boolean>>({});
  const [importedStockIds, setImportedStockIds] = useState<Record<string, boolean>>({});
  const [previewStockItem, setPreviewStockItem] = useState<StockMediaItem | null>(null);
  const stockBootstrappedRef = useRef(false);
  const stockAbortRef = useRef<AbortController | null>(null);

  const effectCatalog = VISUAL_EFFECT_PRESETS;
  const frameCatalog = FRAME_PRESETS;
  const maskCatalog = MASK_PRESETS;
  const installedEffectSet = useMemo(() => new Set(downloadedEffectKeys), [downloadedEffectKeys]);
  const pendingEffects = useMemo(() => effectCatalog.filter(e => !e.builtIn && !installedEffectSet.has(makeFxStorageKey(e.id))), [effectCatalog, installedEffectSet]);
  const filteredEffects = useMemo(
    () =>
      effectCatalog.filter(
        (e) =>
          (!favoritesOnlySections.effects || Boolean(favoritesMap[`effects:${e.id}`])) &&
          (fxCategory === 'All' || e.category === fxCategory) &&
          (!effectsQuery ||
            e.label.toLowerCase().includes(effectsQuery.toLowerCase()) ||
            e.description.toLowerCase().includes(effectsQuery.toLowerCase()))
      ),
    [effectCatalog, fxCategory, effectsQuery, favoritesOnlySections.effects, favoritesMap]
  );

  const pendingFrames = useMemo(() => frameCatalog.filter(f => !f.builtIn && !installedEffectSet.has(makeFrameStorageKey(f.id))), [frameCatalog, installedEffectSet]);
  const filteredFrames = useMemo(
    () =>
      frameCatalog.filter(
        (f) =>
          (!favoritesOnlySections.frames || Boolean(favoritesMap[`frames:${f.id}`])) &&
          (!framesQuery ||
            f.label.toLowerCase().includes(framesQuery.toLowerCase()) ||
            f.description.toLowerCase().includes(framesQuery.toLowerCase()))
      ),
    [frameCatalog, framesQuery, favoritesOnlySections.frames, favoritesMap]
  );

  const pendingMasks = useMemo(() => maskCatalog.filter(m => !m.builtIn && !installedEffectSet.has(makeMaskStorageKey(m.id))), [maskCatalog, installedEffectSet]);
  const filteredMasks = useMemo(
    () =>
      maskCatalog.filter(
        (m) =>
          (!favoritesOnlySections.masks || Boolean(favoritesMap[`masks:${m.id}`])) &&
          (!masksQuery ||
            m.label.toLowerCase().includes(masksQuery.toLowerCase()) ||
            m.description.toLowerCase().includes(masksQuery.toLowerCase()))
      ),
    [maskCatalog, masksQuery, favoritesOnlySections.masks, favoritesMap]
  );

  const installedTransitions = useMemo(() => new Set(downloadedTransitionIds), [downloadedTransitionIds]);
  const pendingTransitions = useMemo(() => TRANSITIONS_CATALOG.filter(t => !t.builtIn && !installedTransitions.has(t.id)), [installedTransitions]);
  const filteredTransitions = useMemo(
    () =>
      TRANSITIONS_CATALOG.filter(
        (t) =>
          (!favoritesOnlySections.transitions || Boolean(favoritesMap[`transitions:${t.id}`])) &&
          (!transitionsQuery ||
            t.label.toLowerCase().includes(transitionsQuery.toLowerCase()) ||
            t.description.toLowerCase().includes(transitionsQuery.toLowerCase()))
      ),
    [transitionsQuery, favoritesOnlySections.transitions, favoritesMap]
  );
  const pendingAnimationsCount = useMemo(
    () => ANIMATION_PRESETS.filter((a) => a.id !== 'none' && !a.builtIn && !installedEffectSet.has(makeAnimationStorageKey(a.id))).length,
    [installedEffectSet]
  );
  const pendingTitlesCount = useMemo(
    () => TITLE_AND_LOWER_THIRD_TEMPLATES.filter((t) => !t.builtIn && !installedEffectSet.has(makeTitleStorageKey(t.id))).length,
    [installedEffectSet]
  );
  const totalPendingPackCount =
    pendingEffects.length +
    pendingFrames.length +
    pendingMasks.length +
    pendingTransitions.length +
    pendingAnimationsCount +
    pendingTitlesCount;
  const [isDownloadingAllPacks, setIsDownloadingAllPacks] = useState(false);
  const triggerDownloadAllPacks = async () => {
    if (isDownloadingAllPacks) return;
    setIsDownloadingAllPacks(true);
    try {
      if (onDownloadAllPacks) {
        await onDownloadAllPacks();
      } else {
        await Promise.all([
          onDownloadAllEffects(),
          onDownloadAllFrames(),
          onDownloadAllMasks(),
          onDownloadAllAnimations(),
          onDownloadAllTransitions(),
          onDownloadAllTitleTemplates ? onDownloadAllTitleTemplates() : Promise.resolve(),
          onDownloadAllCaptionPresets ? onDownloadAllCaptionPresets() : Promise.resolve(),
        ]);
      }
    } finally {
      setIsDownloadingAllPacks(false);
    }
  };


  const runStockSearch = async (opts?: {
    query?: string;
    type?: StockMediaFilterType;
    license?: StockLicenseMode;
    page?: number;
    append?: boolean;
  }) => {
    const q = (opts?.query ?? stockQueryInput).trim() || 'nature';
    const nextType = opts?.type ?? stockTypeFilter;
    const nextLic = opts?.license ?? stockLicenseMode;
    const nextPage = opts?.page ?? 1;
    const append = Boolean(opts?.append);

    stockAbortRef.current?.abort();
    const ac = new AbortController();
    stockAbortRef.current = ac;

    setIsStockLoading(true);
    setStockError(null);
    setStockActiveQuery(q);

    try {
      const res = await searchStockMedia({
        query: q,
        type: nextType,
        license: nextLic,
        page: nextPage,
        signal: ac.signal,
      });
      setStockPage(res.page);
      setStockHasMore(res.hasMore);
      setStockSources(res.sources);
      setStockItems((prev) => {
        if (!append) return res.items;
        const seen = new Set(prev.map((x) => x.id));
        const extra = res.items.filter((x) => !seen.has(x.id));
        return [...prev, ...extra];
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setStockError(err instanceof Error ? err.message : 'Failed to load stock media.');
    } finally {
      if (stockAbortRef.current === ac) {
        setIsStockLoading(false);
      }
    }
  };

  useEffect(() => {
    if (tab === 'stock' && !stockBootstrappedRef.current) {
      stockBootstrappedRef.current = true;
      void runStockSearch({ query: stockQueryInput, page: 1 });
    }
  }, [tab]);

  const handleUseStockItem = async (item: StockMediaItem, addToTimeline: boolean) => {
    setBusyStockIds((prev) => ({ ...prev, [item.id]: true }));
    setStockError(null);
    try {
      const file = await downloadStockItemAsFile(item);
      if (onImportStockFile) {
        await onImportStockFile(file, addToTimeline);
      } else {
        const dt = new DataTransfer();
        dt.items.add(file);
        await onImportFiles(dt.files);
      }
      setImportedStockIds((prev) => ({ ...prev, [item.id]: true }));
    } catch (err) {
      setStockError(err instanceof Error ? err.message : 'Could not download stock file.');
    } finally {
      setBusyStockIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  useEffect(() => {
    const sfxCache = sfxUrlCacheRef.current;
    const musicCache = musicUrlCacheRef.current;
    return () => {
      if (sfxAudioRef.current) {
        sfxAudioRef.current.pause();
        sfxAudioRef.current = null;
      }
      if (musicAudioRef.current) {
        musicAudioRef.current.pause();
        musicAudioRef.current = null;
      }
      for (const url of sfxCache.values()) {
        URL.revokeObjectURL(url);
      }
      sfxCache.clear();
      for (const url of musicCache.values()) {
        URL.revokeObjectURL(url);
      }
      musicCache.clear();
    };
  }, []);

  const stopSfxPreview = () => {
    if (sfxAudioRef.current) {
      sfxAudioRef.current.pause();
      sfxAudioRef.current.currentTime = 0;
    }
    setPlayingSfxId(null);
  };

  const handleToggleSfxPreview = (sfx: SfxPresetInfo) => {
    if (playingSfxId === sfx.id) {
      stopSfxPreview();
      return;
    }
    stopSfxPreview();
    stopMusicPreview();
    let previewUrl = sfxUrlCacheRef.current.get(sfx.id);
    if (!previewUrl) {
      const synth = synthesizeSfxTrack(sfx.id);
      previewUrl = synth.url;
      sfxUrlCacheRef.current.set(sfx.id, previewUrl);
    }
    const audio = new Audio(previewUrl);
    audio.volume = 0.85;
    audio.onended = () => setPlayingSfxId((cur) => (cur === sfx.id ? null : cur));
    sfxAudioRef.current = audio;
    setPlayingSfxId(sfx.id);
    void audio.play().catch(() => setPlayingSfxId(null));
  };

  const stopMusicPreview = () => {
    if (musicAudioRef.current) {
      musicAudioRef.current.pause();
      musicAudioRef.current.currentTime = 0;
    }
    setPlayingMusicId(null);
  };

  const handleToggleMusicPreview = (music: MusicPresetInfo) => {
    if (playingMusicId === music.id) {
      stopMusicPreview();
      return;
    }
    stopMusicPreview();
    stopSfxPreview();
    let previewUrl = musicUrlCacheRef.current.get(music.id);
    if (!previewUrl) {
      const synth = synthesizeMusicTrack(music.id, 45);
      previewUrl = synth.url;
      musicUrlCacheRef.current.set(music.id, previewUrl);
    }
    const audio = new Audio(previewUrl);
    audio.volume = 0.8;
    audio.onended = () => setPlayingMusicId((cur) => (cur === music.id ? null : cur));
    musicAudioRef.current = audio;
    setPlayingMusicId(music.id);
    void audio.play().catch(() => setPlayingMusicId(null));
  };

  const handleSetTabViewMode = (targetTab: BinTab, mode: MediaViewMode) => {
    setViewModesByTab((prev) => {
      const next = { ...prev, [targetTab]: mode };
      try {
        window.localStorage.setItem('framecut.binViewModes', JSON.stringify(next));
        if (targetTab === 'media') {
          window.localStorage.setItem('framecut.mediaViewMode', mode);
        }
      } catch {
        // ignore storage failure
      }
      return next;
    });
  };

  const handleSetBinTileSize = (nextSize: number) => {
    const clamped = Math.round(clamp(nextSize, 68, 240));
    setBinTileSize(clamped);
    try {
      window.localStorage.setItem('framecut.binTileSize', String(clamped));
    } catch {
      // ignore storage failure
    }
  };

  const mediaAssets = useMemo(() => assets.filter((a) => a.type !== 'motion'), [assets]);
  const motionAssets = useMemo(
    () => [
      ...BUILTIN_MOTION_ASSETS,
      ...assets.filter((a) => a.type === 'motion' && !BUILTIN_MOTION_ASSETS.some((b) => b.id === a.id)),
    ],
    [assets]
  );

  const mediaNeedle = mediaQuery.trim().toLowerCase();
  const filteredMediaAssets = useMemo(() => {
    const sorted = [...mediaAssets].sort(compareSerialWise);
    return sorted.filter((a) => {
      if (favoritesOnlySections.media && !favoritesMap[`media:${a.id}`]) return false;
      if (!mediaNeedle) return true;
      return (
        a.name.toLowerCase().includes(mediaNeedle) ||
        a.type.toLowerCase().includes(mediaNeedle)
      );
    });
  }, [mediaAssets, mediaNeedle, favoritesOnlySections.media, favoritesMap]);

  const renderedMediaAssets = useMemo(() => {
    return filteredMediaAssets.slice(0, visibleMediaLimit);
  }, [filteredMediaAssets, visibleMediaLimit]);

  const selectedAssetSet = useMemo(() => new Set(selectedAssetIds), [selectedAssetIds]);
  const validSelectedIds = useMemo(
    () => selectedAssetIds.filter((id) => filteredMediaAssets.some((a) => a.id === id)),
    [selectedAssetIds, filteredMediaAssets]
  );
  const selectedAssetsOrdered = useMemo(
    () => filteredMediaAssets.filter((a) => selectedAssetSet.has(a.id)),
    [filteredMediaAssets, selectedAssetSet]
  );

  useEffect(() => {
    if (!assetContextMenu) return;
    const closeMenu = () => setAssetContextMenu(null);
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setAssetContextMenu(null);
    };
    window.addEventListener('pointerdown', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [assetContextMenu]);

  const handleAssetClick = (e: React.MouseEvent, asset: MediaAsset) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (e.metaKey || e.ctrlKey) {
      setSelectedAssetIds((prev) =>
        prev.includes(asset.id) ? prev.filter((id) => id !== asset.id) : [...prev, asset.id]
      );
      anchorAssetIdRef.current = asset.id;
      return;
    }
    if (e.shiftKey && anchorAssetIdRef.current) {
      const idxA = filteredMediaAssets.findIndex((a) => a.id === anchorAssetIdRef.current);
      const idxB = filteredMediaAssets.findIndex((a) => a.id === asset.id);
      if (idxA !== -1 && idxB !== -1) {
        const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        const rangeIds = filteredMediaAssets.slice(lo, hi + 1).map((a) => a.id);
        setSelectedAssetIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
        return;
      }
    }
    setSelectedAssetIds([asset.id]);
    anchorAssetIdRef.current = asset.id;
    onPreviewAsset?.(asset);
  };

  const handleDeleteAssetClick = (assetId: string) => {
    if (onDeleteAsset) {
      onDeleteAsset(assetId);
      setSelectedAssetIds((prev) => prev.filter((id) => id !== assetId));
    }
  };

  const handleBulkDeleteSelected = () => {
    if (onDeleteAsset && validSelectedIds.length > 0) {
      validSelectedIds.forEach((id) => onDeleteAsset(id));
      setSelectedAssetIds([]);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await onImportFiles(e.dataTransfer.files);
    }
  };

  return (
    <aside
      style={{ '--panel-w': `${width}px` } as React.CSSProperties}
      className="@container w-full lg:w-[var(--panel-w)] shrink-0 min-w-0 studio-panel lg:border-r border-white/[0.08] flex flex-col h-full select-none overflow-hidden"
    >
      {/* Studio Library Category Rail */}
      <div className="shrink-0 bg-[#070A11] border-b border-white/[0.08] px-1 pt-1 overflow-x-auto no-scrollbar">
        <div className="flex items-stretch gap-0.5 min-w-max">
          {(
            [
              { id: 'media', label: 'Media', Icon: Film, title: 'Imported Media Library' },
              { id: 'stock', label: 'Stock', Icon: Globe, title: 'Free Stock Videos & Images' },
              { id: 'music', label: 'Audio', Icon: Music, title: 'Background Music Library' },
              { id: 'titles', label: 'Text', Icon: Type, title: 'Titles, Lower Thirds & Captions' },
              { id: 'stickers', label: 'Stickers', Icon: Smile, title: 'Reactions, Badges & Arrow Stickers' },
              { id: 'sfx', label: 'SFX', Icon: Volume2, title: 'Sound Effects Library' },
              { id: 'transitions', label: 'Effects', Icon: Sparkles, title: 'Effects, Frames, Masks, Animations & Transitions' },
              { id: 'backdrops', label: 'Motion', Icon: Layers, title: 'Motion Backdrops & Generators' },
            ] as const
          ).map(({ id, label, Icon, title }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                title={title}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-w-[40px] px-1.5 py-1 rounded-t-md text-[9.5px] font-medium whitespace-nowrap shrink-0 transition-colors border border-b-0 ${
                  active
                    ? 'text-teal-200 bg-[#0C101A] border-white/[0.08]'
                    : 'text-slate-400 border-transparent hover:text-slate-100 hover:bg-white/[0.04]'
                }`}
              >
                <Icon className={`w-3 h-3 shrink-0 ${active ? 'text-teal-400' : 'text-slate-400'}`} />
                <span className="leading-none">{label}</span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-1 top-0 h-[2px] rounded-full bg-teal-400"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* One-Click Download All Pack Strip (shows only until everything is unlocked) */}
      {totalPendingPackCount > 0 && (
        <div className="shrink-0 px-2 py-1 bg-[#0A0F1A] border-b border-sky-500/20 flex items-center justify-between gap-1.5">
          <span className="text-[10px] font-medium text-sky-200/90 truncate">
            {totalPendingPackCount} items ready
          </span>
          <button
            type="button"
            disabled={isDownloadingAllPacks}
            onClick={() => void triggerDownloadAllPacks()}
            className="glow-btn-prism h-5 px-2 rounded text-[10px] font-semibold text-white flex items-center gap-1 shrink-0 disabled:opacity-60 whitespace-nowrap"
            title="Download all Effects, Animations, Frames, Masks, Transitions, Titles & Caption presets in one click"
          >
            {isDownloadingAllPacks ? (
              <Loader2 className="w-2.5 h-2.5 animate-spin" />
            ) : (
              <Download className="w-2.5 h-2.5" />
            )}
            <span>{isDownloadingAllPacks ? 'Downloading...' : 'Download All'}</span>
          </button>
        </div>
      )}

      {tab === 'media' && (
        <div
          tabIndex={0}
          onKeyDown={(e) => {
            const target = e.target as HTMLElement | null;
            const isTyping =
              target &&
              (target.tagName === 'INPUT' ||
                target.tagName === 'TEXTAREA' ||
                target.tagName === 'SELECT' ||
                target.isContentEditable);
            if (isTyping) return;
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
              e.preventDefault();
              e.stopPropagation();
              setSelectedAssetIds(filteredMediaAssets.map((a) => a.id));
            } else if (
              (e.key === 'Delete' || e.key === 'Backspace') &&
              validSelectedIds.length > 0 &&
              onDeleteAsset
            ) {
              e.preventDefault();
              e.stopPropagation();
              handleBulkDeleteSelected();
            }
          }}
          className="flex-1 flex flex-col min-h-0 outline-none"
        >
          <div className="px-2.5 py-2 border-b border-white/[0.08] space-y-1.5">
            <BinViewControls
              viewMode={viewModesByTab.media}
              onChangeViewMode={(mode) => handleSetTabViewMode('media', mode)}
              tileSize={binTileSize}
              onChangeTileSize={handleSetBinTileSize}
              searchValue={mediaQuery}
              onSearchChange={setMediaQuery}
              searchPlaceholder="Search media..."
              trailing={
                <>
                  <FavoritesFilterButton
                    compact
                    active={favoritesOnlySections.media}
                    count={mediaAssets.filter((a) => Boolean(favoritesMap[`media:${a.id}`])).length}
                    onClick={() => toggleFavOnlySection('media')}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isImporting}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'import-media',
                        title: 'Upload Media Tool',
                        description:
                          'Upload video, image, or audio files. Multiple files are automatically sorted serial-wise.',
                      });
                    }}
                    title={isImporting ? 'Importing media...' : 'Upload video, image, or audio'}
                    aria-label="Upload media"
                    className="glow-btn w-6.5 h-6.5 rounded-md bg-[#141822] hover:bg-[#1B212F] border border-white/[0.1] text-sky-300 hover:text-white flex items-center justify-center shrink-0 disabled:opacity-50"
                  >
                    {isImporting ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Upload className="w-3 h-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('stock')}
                    title="Browse & download copyright-free stock videos and images"
                    aria-label="Browse free stock media"
                    className="glow-btn w-6.5 h-6.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-300 hover:text-white flex items-center justify-center shrink-0"
                  >
                    <Globe className="w-3 h-3" />
                  </button>
                </>
              }
            />

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="video/*,image/*,audio/*,.mp4,.mov,.m4v,.webm,.mkv,.avi,.flv,.ts,.mts,.m2ts,.wmv,.3gp,.ogv,.mpeg,.mpg,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.wma,.amr,.aiff,.aif,.caf,.jpg,.jpeg,.png,.webp,.gif,.bmp,.svg,.avif"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void onImportFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />

            {mediaAssets.length > 0 && (
              <div className="flex flex-nowrap items-center justify-between gap-1 pt-0.5 overflow-x-auto no-scrollbar">
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedAssetIds(
                        validSelectedIds.length === filteredMediaAssets.length &&
                          filteredMediaAssets.length > 0
                          ? []
                          : filteredMediaAssets.map((a) => a.id)
                      )
                    }
                    className="glow-btn h-6 px-1.5 rounded text-[10px] font-medium text-slate-200 hover:text-white bg-white/[0.04] border border-white/[0.08] whitespace-nowrap shrink-0"
                    title="Select all files in natural serial order (1, 2, 3, ..., 10, 11...)"
                  >
                    {validSelectedIds.length === filteredMediaAssets.length &&
                    filteredMediaAssets.length > 0
                      ? 'Deselect'
                      : `Select (${filteredMediaAssets.length})`}
                  </button>
                  {validSelectedIds.length > 0 && (
                    <>
                      <span className="text-[10px] font-mono text-sky-300 whitespace-nowrap shrink-0">
                        {validSelectedIds.length}
                      </span>
                      {onDeleteAsset && (
                        <button
                          type="button"
                          onClick={handleBulkDeleteSelected}
                          className="glow-btn h-6 px-1.5 rounded text-[10px] font-medium text-rose-300 hover:text-white bg-rose-500/10 border border-rose-500/30 whitespace-nowrap shrink-0 flex items-center gap-1"
                          title="Delete selected files from media bin"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                          <span>Del</span>
                        </button>
                      )}
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {onChangeDefaultImageDuration && (
                    <label
                      className="flex items-center gap-0.5 h-6 px-1.5 rounded bg-[#07090F] border border-white/[0.1] text-[10px] text-slate-400 shrink-0"
                      title="Default duration (seconds) for images added to timeline"
                    >
                      <span>Img</span>
                      <input
                        type="number"
                        min={0.1}
                        max={86400}
                        step={0.1}
                        value={isEditingImageDur ? imageDurDraft : String(defaultImageDuration)}
                        onFocus={(e) => {
                          setIsEditingImageDur(true);
                          setImageDurDraft(String(defaultImageDuration));
                          e.currentTarget.select();
                        }}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setImageDurDraft(raw);
                          const parsed = parseFloat(raw);
                          if (Number.isFinite(parsed) && parsed >= 0.1) {
                            onChangeDefaultImageDuration(Number(clamp(parsed, 0.1, 86400).toFixed(2)));
                          }
                        }}
                        onBlur={() => {
                          const parsed = parseFloat(imageDurDraft);
                          if (Number.isFinite(parsed) && parsed >= 0.1) {
                            onChangeDefaultImageDuration(Number(clamp(parsed, 0.1, 86400).toFixed(2)));
                          }
                          setIsEditingImageDur(false);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur();
                        }}
                        className="w-8 bg-transparent text-right font-mono text-[10px] text-slate-100 focus:outline-none"
                      />
                      <span className="font-mono text-slate-500">s</span>
                    </label>
                  )}

                  {onCreateCompoundFromAssets && validSelectedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onCreateCompoundFromAssets(selectedAssetsOrdered)}
                      className="h-6 px-2 text-[10px] font-semibold rounded bg-[#B45309] hover:bg-[#D97706] text-white border border-amber-300/40 whitespace-nowrap shrink-0 flex items-center gap-1"
                      title={`Combine ${selectedAssetsOrdered.length} selected file(s) into ONE reusable Compound File`}
                    >
                      <Layers className="w-3 h-3 shrink-0" />
                      <span>Compound File ({selectedAssetsOrdered.length})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      onAddAssetsToTimeline(
                        selectedAssetsOrdered.length > 0
                          ? selectedAssetsOrdered
                          : filteredMediaAssets
                      )
                    }
                    className="glow-btn-prism h-6 px-2 text-[10px] font-semibold rounded text-white whitespace-nowrap shrink-0"
                    title="Add selected (or all) files serially to timeline in natural 1, 2, 3... order"
                  >
                    {selectedAssetsOrdered.length > 0
                      ? `Add (${selectedAssetsOrdered.length})`
                      : `Add All (${filteredMediaAssets.length})`}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setIsDragOver(true);
              }
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                void handleDrop(e);
              }
            }}
            className={`flex-1 overflow-y-auto studio-scroll p-3 transition-colors ${
              isDragOver
                ? 'bg-sky-500/[0.08] ring-1 ring-inset ring-sky-400/50'
                : ''
            }`}
          >
            {filteredMediaAssets.length === 0 ? (
              <div className="py-12 px-3 text-center text-xs text-slate-500 space-y-1.5">
                <div>
                  {mediaAssets.length === 0
                    ? 'Drop media files here or click the upload icon above.'
                    : 'No matching media found.'}
                </div>
              </div>
            ) : mediaViewMode === 'list' ? (
              <div className="space-y-2">
                {renderedMediaAssets.map((asset, idx) => {
                  const isSelected = selectedAssetSet.has(asset.id);
                  return (
                    <div
                      key={asset.id}
                      draggable
                      onClick={(e) => handleAssetClick(e, asset)}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewAsset?.(asset);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!selectedAssetSet.has(asset.id)) {
                          setSelectedAssetIds([asset.id]);
                          anchorAssetIdRef.current = asset.id;
                        }
                        const maxX = typeof window !== 'undefined' ? window.innerWidth - 230 : e.clientX;
                        const maxY = typeof window !== 'undefined' ? window.innerHeight - 230 : e.clientY;
                        setAssetContextMenu({
                          x: Math.max(8, Math.min(e.clientX, maxX)),
                          y: Math.max(8, Math.min(e.clientY, maxY)),
                          asset,
                        });
                      }}
                      onDragStart={(e) => {
                        const batchAssets =
                          isSelected && selectedAssetsOrdered.length > 1
                            ? selectedAssetsOrdered
                            : [asset];
                        const batchIds = batchAssets.map((a) => a.id);
                        e.dataTransfer.setData(
                          'application/x-framecut-assets',
                          JSON.stringify(batchIds)
                        );
                        e.dataTransfer.setData('application/x-framecut-asset', asset.id);
                        const allAudio = batchAssets.every(
                          (a) =>
                            a.type === 'audio' ||
                            (a.type === 'compound' && isCompoundAudioOnly(a.compoundChildren))
                        );
                        const hasVisual = batchAssets.some(
                          (a) =>
                            a.type !== 'audio' &&
                            !(a.type === 'compound' && isCompoundAudioOnly(a.compoundChildren))
                        );
                        if (allAudio) {
                          e.dataTransfer.setData('application/x-framecut-kind-a', '1');
                        }
                        if (hasVisual) {
                          e.dataTransfer.setData('application/x-framecut-kind-v', '1');
                        }
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      title={`${asset.name} — Right-click for file properties & duration settings`}
                      style={{ padding: `${listPadPx}px` }}
                      className={`glow-card group flex items-center gap-2.5 rounded-lg border cursor-grab active:cursor-grabbing ${
                        isSelected
                          ? 'bg-[#182338] border-sky-400/60 ring-1 ring-sky-400/30'
                          : 'bg-[#141822] hover:bg-[#1B212F] border-white/[0.06]'
                      }`}
                    >
                      <div
                        style={{ width: `${listThumbW}px`, height: `${listThumbH}px` }}
                        className="relative rounded bg-[#07090F] overflow-hidden shrink-0 flex items-center justify-center border border-white/[0.06]"
                      >
                        {asset.type === 'compound' ? (() => {
                          const thumbs = collectCompoundThumbnailUrls(asset.compoundChildren, assets, 4);
                          if (thumbs.length >= 2) {
                            return (
                              <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-[1px] bg-black">
                                {thumbs.slice(0, 4).map((u, ti) => (
                                  <img
                                    key={ti}
                                    src={u}
                                    alt={asset.name}
                                    loading="lazy"
                                    className="w-full h-full object-cover"
                                  />
                                ))}
                              </div>
                            );
                          }
                          if (asset.thumbnailUrl || thumbs[0]) {
                            return (
                              <img
                                src={asset.thumbnailUrl || thumbs[0]}
                                alt={asset.name}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />
                            );
                          }
                          return <Layers className="w-4 h-4 text-amber-400" />;
                        })() : asset.thumbnailUrl ? (
                          <img
                            src={asset.thumbnailUrl}
                            alt={asset.name}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : asset.type === 'video' ? (
                          <Film className="w-4 h-4 text-sky-400" />
                        ) : asset.type === 'audio' ? (
                          <Music className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-amber-400" />
                        )}
                        <span className="pointer-events-none absolute top-0.5 left-0.5 px-1 rounded bg-black/75 text-[9px] font-mono text-slate-200 leading-tight">
                          #{idx + 1}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className={`${isLargeTile ? 'text-[13px]' : isCompactTile ? 'text-[11px]' : 'text-xs'} font-medium text-slate-200 truncate`}>
                          {asset.name}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums flex items-center gap-1.5">
                          {asset.type === 'compound' ? (
                            <span className="px-1 py-[1px] rounded bg-[#B45309] text-white text-[9px] font-semibold leading-tight">
                              COMPOUND · {asset.compoundFileCount ?? asset.compoundChildren?.length ?? 0}
                            </span>
                          ) : (
                            <span className="capitalize">{asset.type}</span>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>
                            {formatShortTime(
                              asset.type === 'image' ? defaultImageDuration : asset.duration
                            )}
                          </span>
                        </div>
                      </div>

                      <FavoriteStarButton
                        size="sm"
                        active={isFavoriteItem('media', asset.id)}
                        onToggle={() => toggleFavoriteItem('media', asset.id)}
                        label={asset.name}
                      />

                      <button
                        type="button"
                        onClick={() => onAddAssetToTimeline(asset)}
                        className="glow-btn w-7 h-7 rounded-md bg-white/[0.06] text-slate-300 hover:text-white border border-transparent flex items-center justify-center shrink-0"
                        title="Add to timeline"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>

                      {onDeleteAsset && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteAssetClick(asset.id);
                          }}
                          className="glow-btn w-7 h-7 rounded-md bg-white/[0.06] text-slate-400 hover:text-rose-400 border border-transparent hover:border-rose-500/30 flex items-center justify-center shrink-0"
                          title="Delete file from media bin"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div
                className="grid gap-2"
                style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }}
              >
                {renderedMediaAssets.map((asset, idx) => {
                  const isSelected = selectedAssetSet.has(asset.id);
                  return (
                    <div
                      key={asset.id}
                      draggable
                      onClick={(e) => handleAssetClick(e, asset)}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewAsset?.(asset);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!selectedAssetSet.has(asset.id)) {
                          setSelectedAssetIds([asset.id]);
                          anchorAssetIdRef.current = asset.id;
                        }
                        const maxX = typeof window !== 'undefined' ? window.innerWidth - 230 : e.clientX;
                        const maxY = typeof window !== 'undefined' ? window.innerHeight - 230 : e.clientY;
                        setAssetContextMenu({
                          x: Math.max(8, Math.min(e.clientX, maxX)),
                          y: Math.max(8, Math.min(e.clientY, maxY)),
                          asset,
                        });
                      }}
                      onDragStart={(e) => {
                        const batchAssets =
                          isSelected && selectedAssetsOrdered.length > 1
                            ? selectedAssetsOrdered
                            : [asset];
                        const batchIds = batchAssets.map((a) => a.id);
                        e.dataTransfer.setData(
                          'application/x-framecut-assets',
                          JSON.stringify(batchIds)
                        );
                        e.dataTransfer.setData('application/x-framecut-asset', asset.id);
                        const allAudio = batchAssets.every(
                          (a) =>
                            a.type === 'audio' ||
                            (a.type === 'compound' && isCompoundAudioOnly(a.compoundChildren))
                        );
                        const hasVisual = batchAssets.some(
                          (a) =>
                            a.type !== 'audio' &&
                            !(a.type === 'compound' && isCompoundAudioOnly(a.compoundChildren))
                        );
                        if (allAudio) {
                          e.dataTransfer.setData('application/x-framecut-kind-a', '1');
                        }
                        if (hasVisual) {
                          e.dataTransfer.setData('application/x-framecut-kind-v', '1');
                        }
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      title={`${asset.name} — Right-click for properties`}
                      className={`glow-card group relative rounded-lg border overflow-hidden cursor-grab active:cursor-grabbing flex flex-col ${
                        isSelected
                          ? 'bg-[#182338] border-sky-400/60 ring-1 ring-sky-400/30'
                          : 'bg-[#141822] hover:bg-[#1B212F] border-white/[0.06]'
                      }`}
                    >
                      <div className="relative aspect-video bg-[#07090F] overflow-hidden flex items-center justify-center">
                        {asset.type === 'compound' ? (() => {
                          const thumbs = collectCompoundThumbnailUrls(asset.compoundChildren, assets, 4);
                          if (thumbs.length >= 2) {
                            return (
                              <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-[1px] bg-black">
                                {thumbs.slice(0, 4).map((u, ti) => (
                                  <img
                                    key={ti}
                                    src={u}
                                    alt={asset.name}
                                    loading="lazy"
                                    className="w-full h-full object-cover"
                                  />
                                ))}
                              </div>
                            );
                          }
                          if (asset.thumbnailUrl || thumbs[0]) {
                            return (
                              <img
                                src={asset.thumbnailUrl || thumbs[0]}
                                alt={asset.name}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />
                            );
                          }
                          return <Layers className="w-5 h-5 text-amber-400" />;
                        })() : asset.thumbnailUrl ? (
                          <img
                            src={asset.thumbnailUrl}
                            alt={asset.name}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : asset.type === 'video' ? (
                          <Film className="w-5 h-5 text-sky-400" />
                        ) : asset.type === 'audio' ? (
                          <Music className="w-5 h-5 text-emerald-400" />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-amber-400" />
                        )}
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-black/80 via-black/35 to-transparent" />
                        <span className="pointer-events-none absolute top-1 left-1 px-1 py-0.5 rounded bg-black/75 text-[9px] font-mono text-slate-200 leading-none">
                          #{idx + 1}
                        </span>
                        {asset.type === 'compound' && (
                          <span className="pointer-events-none absolute top-1 right-1 px-1.5 py-0.5 rounded bg-[#B45309] text-[8.5px] font-semibold text-white leading-none flex items-center gap-0.5">
                            <Layers className="w-2.5 h-2.5" />
                            <span>{asset.compoundFileCount ?? asset.compoundChildren?.length ?? 0}</span>
                          </span>
                        )}
                        <span className="pointer-events-none absolute bottom-1 left-1.5 text-[10px] font-mono tabular-nums text-slate-200">
                          {formatShortTime(
                            asset.type === 'image' ? defaultImageDuration : asset.duration
                          )}
                        </span>
                        <FavoriteStarButton
                          size="xs"
                          active={isFavoriteItem('media', asset.id)}
                          onToggle={() => toggleFavoriteItem('media', asset.id)}
                          label={asset.name}
                          className={`absolute top-1.5 right-8 ${isFavoriteItem('media', asset.id) ? 'opacity-100' : 'opacity-90 @[220px]:opacity-0 group-hover:opacity-100 focus:opacity-100'} transition-opacity`}
                        />
                        <button
                          type="button"
                          onClick={() => onAddAssetToTimeline(asset)}
                          className="glow-btn absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-black/70 text-slate-200 hover:text-white border border-white/[0.15] flex items-center justify-center opacity-90 @[220px]:opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                          title="Add to timeline"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>

                        {onDeleteAsset && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteAssetClick(asset.id);
                            }}
                            className="glow-btn absolute bottom-1.5 right-1.5 w-6 h-6 rounded-md bg-black/75 text-rose-300 hover:text-white hover:bg-rose-600/90 border border-rose-400/35 flex items-center justify-center opacity-95 transition-colors"
                            title="Delete file from media bin"
                            aria-label={`Delete ${asset.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {!isCompactTile && (
                        <div className={`${isLargeTile ? 'p-2.5' : 'p-1.5'} min-w-0`}>
                          <div
                            className={`${isLargeTile ? 'text-xs' : 'text-[11px]'} font-medium text-slate-200 truncate`}
                            title={asset.name}
                          >
                            {asset.name}
                          </div>
                          <div className="text-[10px] text-slate-500 capitalize truncate mt-0.5">
                            {asset.type === 'compound'
                              ? `Compound File (${asset.compoundFileCount ?? asset.compoundChildren?.length ?? 0})`
                              : asset.type}
                          </div>
                        </div>
                      )}
                      {isCompactTile && (
                        <div
                          className="px-1.5 py-1 text-[9.5px] text-slate-300 truncate"
                          title={asset.name}
                        >
                          {asset.name}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {filteredMediaAssets.length > renderedMediaAssets.length && (
              <div className="mt-3 pt-2.5 border-t border-white/[0.08] flex flex-col items-center gap-1.5">
                <div className="text-[11px] font-mono text-slate-400">
                  Showing {renderedMediaAssets.length} of {filteredMediaAssets.length} files
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVisibleMediaLimit((n) => n + 250)}
                    className="glow-btn px-2.5 py-1 rounded-md text-[11px] font-medium text-sky-200 bg-sky-500/15 border border-sky-400/35 hover:bg-sky-500/25"
                  >
                    Load +250 More
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleMediaLimit(filteredMediaAssets.length)}
                    className="glow-btn px-2.5 py-1 rounded-md text-[11px] font-medium text-slate-300 bg-white/[0.05] border border-white/[0.1] hover:text-white"
                  >
                    Show All ({filteredMediaAssets.length})
                  </button>
                </div>
              </div>
            )}
          </div>

          {assetContextMenu && (() => {
            const targetAssets =
              selectedAssetSet.has(assetContextMenu.asset.id) && selectedAssetsOrdered.length > 0
                ? selectedAssetsOrdered
                : [assetContextMenu.asset];
            const targetCount = targetAssets.length;
            return (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                style={{ left: assetContextMenu.x, top: assetContextMenu.y }}
                className="fixed z-50 w-56 rounded-lg bg-[#0D111A] border border-white/[0.14] shadow-2xl p-1 text-xs text-slate-200"
              >
                {onCreateCompoundFromAssets && (
                  <button
                    type="button"
                    onClick={() => {
                      onCreateCompoundFromAssets(targetAssets);
                      setAssetContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[#B45309] hover:bg-[#D97706] text-white font-semibold text-left transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      Create Compound File{targetCount > 1 ? ` (${targetCount})` : ''}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (targetCount > 1) {
                      onAddAssetsToTimeline(targetAssets);
                    } else {
                      onAddAssetToTimeline(assetContextMenu.asset);
                    }
                    setAssetContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-white/[0.08] text-slate-200 text-left mt-0.5"
                >
                  <Plus className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="truncate">
                    Add to Timeline{targetCount > 1 ? ` (${targetCount})` : ''}
                  </span>
                </button>
                {onPreviewAsset && (
                  <button
                    type="button"
                    onClick={() => {
                      onPreviewAsset(assetContextMenu.asset);
                      setAssetContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-white/[0.08] text-slate-200 text-left"
                  >
                    <Play className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Preview Media</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onOpenProperties({ kind: 'asset', assetId: assetContextMenu.asset.id });
                    setAssetContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-white/[0.08] text-slate-200 text-left"
                >
                  <Sliders className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>Properties &amp; Settings</span>
                </button>
                {onDeleteAsset && (
                  <>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <button
                      type="button"
                      onClick={() => {
                        if (targetCount > 1 && selectedAssetSet.has(assetContextMenu.asset.id)) {
                          handleBulkDeleteSelected();
                        } else {
                          handleDeleteAssetClick(assetContextMenu.asset.id);
                        }
                        setAssetContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-rose-500/20 text-rose-300 hover:text-rose-200 text-left"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Delete{targetCount > 1 ? ` (${targetCount})` : ''}</span>
                    </button>
                  </>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {tab === 'stock' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="p-3 border-b border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Free Copyright-Free Stock</span>
              </span>
              {stockSources.length > 0 && (
                <span className="text-[10px] font-mono text-emerald-300/90 truncate">
                  {stockSources.join(' · ')}
                </span>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runStockSearch({ query: stockQueryInput, page: 1 });
              }}
            >
              <BinViewControls
                viewMode={viewModesByTab.stock}
                onChangeViewMode={(mode) => handleSetTabViewMode('stock', mode)}
                tileSize={binTileSize}
                onChangeTileSize={handleSetBinTileSize}
                searchValue={stockQueryInput}
                onSearchChange={setStockQueryInput}
                searchPlaceholder="Search stock..."
                trailing={
                  <button
                    type="submit"
                    disabled={isStockLoading}
                    className="glow-btn-prism h-6.5 px-2 rounded-md text-[10px] font-semibold text-white shrink-0 disabled:opacity-50"
                  >
                    {isStockLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Go'}
                  </button>
                }
              />
            </form>

            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1 bg-[#07090F] p-0.5 rounded-md border border-white/[0.08]">
                {(['all', 'video', 'image'] as StockMediaFilterType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setStockTypeFilter(t);
                      void runStockSearch({ query: stockQueryInput, type: t, page: 1 });
                    }}
                    className={`px-2 py-0.5 text-[10px] font-medium rounded transition-colors ${
                      stockTypeFilter === t
                        ? 'bg-sky-500/25 text-sky-100 border border-sky-400/40'
                        : 'text-slate-400 hover:text-white border border-transparent'
                    }`}
                  >
                    {t === 'all' ? 'All' : t === 'video' ? 'Videos' : 'Images'}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <FavoritesFilterButton
                  active={favoritesOnlySections.stock}
                  count={Object.keys(favoriteStockItems).length}
                  onClick={() => toggleFavOnlySection('stock')}
                />
                <button
                  type="button"
                  onClick={() => {
                    const nextLic: StockLicenseMode = stockLicenseMode === 'cc0' ? 'all' : 'cc0';
                    setStockLicenseMode(nextLic);
                    void runStockSearch({ query: stockQueryInput, license: nextLic, page: 1 });
                  }}
                  title="Toggle strict CC0 / Public Domain zero-attribution filter"
                  className={`px-2 py-1 text-[10px] font-medium rounded border transition-colors ${
                    stockLicenseMode === 'cc0'
                      ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                      : 'bg-[#07090F] border-white/[0.08] text-slate-400 hover:text-white'
                  }`}
                >
                  {stockLicenseMode === 'cc0' ? 'CC0 / PD Only' : 'All Free'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto studio-scroll-thin pb-0.5">
              {STOCK_QUICK_CATEGORIES.map((topic) => {
                const isActive =
                  stockActiveQuery.toLowerCase() === topic.toLowerCase() && stockItems.length > 0;
                return (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => {
                      setStockQueryInput(topic);
                      void runStockSearch({ query: topic, page: 1 });
                    }}
                    className={`glow-btn px-2 py-0.5 rounded text-[10px] font-medium border whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                        : 'bg-[#07090F] border-white/[0.07] text-slate-400 hover:text-white'
                    }`}
                  >
                    {topic}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto studio-scroll p-3 space-y-2.5">
            {stockError && (
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-400/30 text-[11px] text-rose-200 flex items-center justify-between gap-2">
                <span className="leading-snug">{stockError}</span>
                <button
                  type="button"
                  onClick={() => void runStockSearch({ query: stockQueryInput, page: 1 })}
                  className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-[10px] font-semibold shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            {(() => {
              const displayedStockItems = favoritesOnlySections.stock
                ? Object.values(favoriteStockItems).filter(
                    (it) =>
                      (stockTypeFilter === 'all' || it.type === stockTypeFilter) &&
                      (!stockQueryInput.trim() ||
                        it.title.toLowerCase().includes(stockQueryInput.trim().toLowerCase()) ||
                        it.source.toLowerCase().includes(stockQueryInput.trim().toLowerCase()))
                  )
                : stockItems;

              if (isStockLoading && displayedStockItems.length === 0 && !favoritesOnlySections.stock) {
                return (
                  <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                    <Loader2 className="w-5 h-5 text-emerald-400 animate-spin" />
                    <span>Searching free stock videos & images...</span>
                  </div>
                );
              }
              if (displayedStockItems.length === 0) {
                return (
                  <div className="py-10 px-3 text-center text-xs text-slate-500 space-y-1.5">
                    <div>
                      {favoritesOnlySections.stock
                        ? 'No favorite stock clips yet. Click ★ on any stock video or image.'
                        : `No copyright-free results found for "${stockActiveQuery}".`}
                    </div>
                    {!favoritesOnlySections.stock && (
                      <div className="text-[11px] text-slate-600">
                        Try broader English keywords like nature, city, ocean, sunset, or tech.
                      </div>
                    )}
                  </div>
                );
              }
              return (
              <>
                {viewModesByTab.stock === 'list' ? (
                  <div className="space-y-2">
                    {displayedStockItems.map((item) => {
                      const isBusy = Boolean(busyStockIds[item.id]);
                      const isAdded = Boolean(importedStockIds[item.id]);
                      return (
                        <div
                          key={item.id}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            onPreviewItem?.({ kind: 'stock', item });
                          }}
                          onDoubleClick={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            onPreviewItem?.({ kind: 'stock', item });
                          }}
                          style={{ padding: `${listPadPx}px` }}
                          className="glow-card group flex items-center gap-2.5 rounded-lg bg-[#141822] hover:bg-[#191F2C] border border-white/[0.07] cursor-pointer"
                        >
                          <div
                            style={{ width: `${listThumbW}px`, height: `${listThumbH}px` }}
                            className="relative rounded bg-[#07090F] overflow-hidden shrink-0 border border-white/[0.08]"
                          >
                            {item.thumbUrl ? (
                              <img
                                src={item.thumbUrl}
                                alt={item.title}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center">
                                {item.type === 'video' ? (
                                  <Film className="w-4 h-4 text-sky-400" />
                                ) : (
                                  <ImageIcon className="w-4 h-4 text-amber-400" />
                                )}
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => setPreviewStockItem(item)}
                              title="Preview stock item"
                              className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity"
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div
                              className={`${isLargeTile ? 'text-[13px]' : isCompactTile ? 'text-[11px]' : 'text-xs'} font-medium text-slate-200 truncate`}
                              title={item.title}
                            >
                              {item.title}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate mt-0.5">
                              {item.type === 'video' && item.duration
                                ? `${formatShortTime(item.duration)} · `
                                : `${item.width}x${item.height} · `}
                              {item.license} · {item.source}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <FavoriteStarButton
                              size="sm"
                              active={isFavoriteItem('stock', item.id)}
                              onToggle={() => toggleFavoriteItem('stock', item.id, item)}
                              label={item.title}
                            />
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleUseStockItem(item, true)}
                              className="glow-btn px-2 py-1 rounded bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/40 text-[10px] font-semibold text-sky-100 flex items-center gap-1 disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : isAdded ? (
                                <Check className="w-3 h-3 text-emerald-300" />
                              ) : (
                                <Plus className="w-3 h-3" />
                              )}
                              <span>{isAdded ? 'Added' : 'Use'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    className="grid gap-2"
                    style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }}
                  >
                    {displayedStockItems.map((item) => {
                      const isBusy = Boolean(busyStockIds[item.id]);
                      const isAdded = Boolean(importedStockIds[item.id]);

                      return (
                        <div
                          key={item.id}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            onPreviewItem?.({ kind: 'stock', item });
                          }}
                          onDoubleClick={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            onPreviewItem?.({ kind: 'stock', item });
                          }}
                          className="glow-card group rounded-lg bg-[#141822] hover:bg-[#191F2C] border border-white/[0.07] overflow-hidden flex flex-col cursor-pointer"
                        >
                          <div className="relative aspect-video bg-[#07090F] overflow-hidden">
                            {item.thumbUrl ? (
                              <img
                                src={item.thumbUrl}
                                alt={item.title}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center">
                                {item.type === 'video' ? (
                                  <Film className="w-5 h-5 text-sky-400" />
                                ) : (
                                  <ImageIcon className="w-5 h-5 text-amber-400" />
                                )}
                              </div>
                            )}

                            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />

                            <span
                              className={`pointer-events-none absolute top-1 left-1 px-1 py-0.5 rounded text-[9px] font-mono leading-none ${
                                item.type === 'video'
                                  ? 'bg-sky-500/85 text-white'
                                  : 'bg-amber-500/85 text-black font-semibold'
                              }`}
                            >
                              {item.type === 'video'
                                ? item.duration
                                  ? `VID ${formatShortTime(item.duration)}`
                                  : 'VIDEO'
                                : `${item.width}x${item.height}`}
                            </span>

                            {!isCompactTile && (
                              <span
                                className="pointer-events-none absolute bottom-1 left-1.5 px-1 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/35 text-[9px] font-medium text-emerald-200 leading-none"
                                title={`${item.license} · ${item.source} · By ${item.author}`}
                              >
                                {item.license}
                              </span>
                            )}

                            <FavoriteStarButton
                              size="xs"
                              active={isFavoriteItem('stock', item.id)}
                              onToggle={() => toggleFavoriteItem('stock', item.id, item)}
                              label={item.title}
                              className="absolute top-1 right-8"
                            />
                            <button
                              type="button"
                              onClick={() => setPreviewStockItem(item)}
                              title={item.type === 'video' ? 'Preview stock video' : 'Preview stock image'}
                              className="glow-btn absolute top-1 right-1 w-6 h-6 rounded-md bg-black/70 hover:bg-black/90 text-white border border-white/[0.18] flex items-center justify-center"
                            >
                              <Play className="w-3 h-3" />
                            </button>
                          </div>

                          <div className={`${isCompactTile ? 'p-1.5 space-y-1' : 'p-2 space-y-1.5'} flex-1 flex flex-col justify-between`}>
                            <div>
                              <div
                                className={`${isCompactTile ? 'text-[10px]' : 'text-[11px]'} font-medium text-slate-200 truncate`}
                                title={`${item.title} (${item.source})`}
                              >
                                {item.title}
                              </div>
                              {!isCompactTile && (
                                <div className="text-[10px] text-slate-500 truncate">
                                  {item.source} · {item.author}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleUseStockItem(item, true)}
                                title="Download into project & add directly to timeline"
                                className="glow-btn flex-1 py-1 px-1.5 rounded bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/40 text-[10px] font-semibold text-sky-100 flex items-center justify-center gap-1 disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : isAdded ? (
                                  <Check className="w-3 h-3 text-emerald-300" />
                                ) : (
                                  <Plus className="w-3 h-3" />
                                )}
                                <span>{isAdded ? 'Added' : 'Use'}</span>
                              </button>

                              {!isCompactTile && (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleUseStockItem(item, false)}
                                    title="Save to Project Media library only"
                                    className="glow-btn py-1 px-1.5 rounded bg-[#07090F] hover:bg-white/[0.08] border border-white/[0.1] text-[10px] text-slate-300 hover:text-white flex items-center justify-center disabled:opacity-50"
                                  >
                                    <BookmarkPlus className="w-3 h-3" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => triggerBrowserStockDownload(item)}
                                    title="Download file to computer"
                                    className="glow-btn py-1 px-1.5 rounded bg-[#07090F] hover:bg-white/[0.08] border border-white/[0.1] text-[10px] text-emerald-300 hover:text-emerald-200 flex items-center justify-center"
                                  >
                                    <Download className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {!favoritesOnlySections.stock && stockHasMore && (
                  <div className="pt-1 flex justify-center">
                    <button
                      type="button"
                      disabled={isStockLoading}
                      onClick={() =>
                        void runStockSearch({
                          query: stockActiveQuery,
                          page: stockPage + 1,
                          append: true,
                        })
                      }
                      className="glow-btn w-full py-1.5 px-3 rounded-lg bg-[#07090F] hover:bg-white/[0.06] border border-white/[0.1] text-[11px] font-medium text-sky-200 flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      {isStockLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      <span>Load More Free Stock</span>
                    </button>
                  </div>
                )}
              </>
              );
            })()}
          </div>

          {previewStockItem && (
            <div
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setPreviewStockItem(null)}
            >
              <div
                className="w-full max-w-2xl rounded-xl bg-[#0D111A] border border-white/[0.12] shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {previewStockItem.title}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">
                      {previewStockItem.license} · {previewStockItem.source} · By {previewStockItem.author} · {previewStockItem.width}×{previewStockItem.height}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewStockItem(null)}
                    className="glow-btn w-7 h-7 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="bg-black flex items-center justify-center max-h-[60vh] overflow-hidden">
                  {previewStockItem.type === 'video' ? (
                    <video
                      src={previewStockItem.previewUrl}
                      poster={previewStockItem.thumbUrl || undefined}
                      controls
                      autoPlay
                      loop
                      playsInline
                      className="max-h-[60vh] w-full object-contain"
                    />
                  ) : (
                    <img
                      src={previewStockItem.previewUrl}
                      alt={previewStockItem.title}
                      className="max-h-[60vh] w-full object-contain"
                    />
                  )}
                </div>

                <div className="px-3 py-2 border-t border-white/[0.08] flex flex-nowrap items-center justify-end gap-1.5 overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => triggerBrowserStockDownload(previewStockItem)}
                    className="glow-btn h-7 px-2.5 rounded-md bg-[#141822] hover:bg-[#1B212F] border border-white/[0.1] text-[11px] font-medium text-emerald-200 flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyStockIds[previewStockItem.id])}
                    onClick={() => {
                      const target = previewStockItem;
                      setPreviewStockItem(null);
                      void handleUseStockItem(target, false);
                    }}
                    className="glow-btn h-7 px-2.5 rounded-md bg-[#141822] hover:bg-[#1B212F] border border-white/[0.1] text-[11px] font-medium text-slate-200 flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <BookmarkPlus className="w-3 h-3" />
                    <span>Save</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyStockIds[previewStockItem.id])}
                    onClick={() => {
                      const target = previewStockItem;
                      setPreviewStockItem(null);
                      void handleUseStockItem(target, true);
                    }}
                    className="glow-btn-prism h-7 px-2.5 rounded-md text-[11px] font-semibold text-white flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Use in Timeline</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'titles' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-2 @[250px]:px-3 pt-2 pb-2 border-b border-white/[0.08] space-y-1.5">
            {titlesSubTab === 'titles' ? (
              <div className="space-y-1.5">
                <BinViewControls
                  viewMode={viewModesByTab.titles}
                  onChangeViewMode={(mode) => handleSetTabViewMode('titles', mode)}
                  tileSize={binTileSize}
                  onChangeTileSize={handleSetBinTileSize}
                  searchValue={titlesQuery}
                  onSearchChange={setTitlesQuery}
                  searchPlaceholder="Search titles..."
                  afterSearch={
                    <div
                      role="group"
                      aria-label="Text section"
                      className="flex items-center gap-0.5 p-0.5 rounded-md bg-[#07090F] border border-white/[0.08] shrink-0"
                    >
                      <button
                        type="button"
                        onClick={() => setTitlesSubTab('titles')}
                        title="Titles & Lower Thirds"
                        className="glow-btn h-5.5 px-1.5 text-[10px] font-medium rounded border border-transparent whitespace-nowrap flex items-center gap-1 bg-[#1A2130] text-sky-200"
                      >
                        <Type className="w-3 h-3 shrink-0" />
                        <span className="hidden @[360px]:inline">Titles</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTitlesSubTab('captions')}
                        title={`Captions (${captionCount})`}
                        className="glow-btn h-5.5 px-1.5 text-[10px] font-medium rounded border border-transparent whitespace-nowrap flex items-center gap-1 text-slate-400 hover:text-white"
                      >
                        <Captions className="w-3 h-3 shrink-0" />
                        <span className="hidden @[360px]:inline">Captions</span>
                        {captionCount > 0 && (
                          <span className="text-[9px] font-mono text-sky-300">{captionCount}</span>
                        )}
                      </button>
                    </div>
                  }
                />

                <div className="flex items-center gap-1 overflow-x-auto studio-scroll-thin pb-1">
                  <FavoritesFilterButton
                    active={favoritesOnlySections.titles}
                    count={countSectionFavorites('titles')}
                    onClick={() => toggleFavOnlySection('titles')}
                  />
                  {(
                    [
                      'All',
                      'Lower Thirds',
                      'Titles',
                      'Gaming',
                      'Subscribe',
                      'WhatsApp',
                      'TikTok',
                      'Facebook',
                      'Instagram',
                      'YouTube',
                      'News',
                      'Urdu / RTL',
                    ] as TitleCategoryFilter[]
                  ).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setTitleCategory(cat)}
                      className={`glow-btn px-2 py-1 text-[10px] font-medium rounded-md border whitespace-nowrap shrink-0 ${
                        titleCategory === cat
                          ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                          : 'bg-[#07090F] border-white/[0.07] text-slate-400 hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                {titleCategory === 'Lower Thirds' && (
                  <div className="flex items-center gap-1 overflow-x-auto studio-scroll-thin pb-0.5">
                    <button
                      type="button"
                      onClick={() => setTitlePlatformFilter('all')}
                      className={`glow-btn px-1.5 py-0.5 text-[9.5px] font-medium rounded border whitespace-nowrap shrink-0 ${
                        titlePlatformFilter === 'all'
                          ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                          : 'bg-[#0A0C10] border-white/[0.07] text-slate-400 hover:text-white'
                      }`}
                    >
                      All Social (120)
                    </button>
                    {SOCIAL_PLATFORM_CATALOG.map((plat) => (
                      <button
                        key={plat.id}
                        type="button"
                        onClick={() => setTitlePlatformFilter(plat.id)}
                        className={`glow-btn px-1.5 py-0.5 text-[9.5px] font-medium rounded border whitespace-nowrap shrink-0 ${
                          titlePlatformFilter === plat.id
                            ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                            : 'bg-[#0A0C10] border-white/[0.07] text-slate-400 hover:text-white'
                        }`}
                      >
                        {plat.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-1 min-w-0">
                  <SectionSearchBar
                    value={titlesQuery}
                    onChange={setTitlesQuery}
                    placeholder="Search captions..."
                    compact
                  />
                  <div
                    role="group"
                    aria-label="Text section"
                    className="flex items-center gap-0.5 p-0.5 rounded-md bg-[#07090F] border border-white/[0.08] shrink-0"
                  >
                    <button
                      type="button"
                      onClick={() => setTitlesSubTab('titles')}
                      title="Titles & Lower Thirds"
                      className="glow-btn h-5.5 px-1.5 text-[10px] font-medium rounded border border-transparent whitespace-nowrap flex items-center gap-1 text-slate-400 hover:text-white"
                    >
                      <Type className="w-3 h-3 shrink-0" />
                      <span className="hidden @[360px]:inline">Titles</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTitlesSubTab('captions')}
                      title={`Captions (${captionCount})`}
                      className="glow-btn h-5.5 px-1.5 text-[10px] font-medium rounded border border-transparent whitespace-nowrap flex items-center gap-1 bg-[#1A2130] text-sky-200"
                    >
                      <Captions className="w-3 h-3 shrink-0" />
                      <span className="hidden @[360px]:inline">Captions</span>
                      {captionCount > 0 && (
                        <span className="text-[9px] font-mono text-sky-300">{captionCount}</span>
                      )}
                    </button>
                  </div>
                  {captionCount > 0 && (
                    <button
                      type="button"
                      onClick={onClearCaptions}
                      className="glow-btn h-6.5 px-1.5 rounded text-[10px] text-rose-300 hover:text-rose-200 border border-rose-500/30 bg-rose-500/10 shrink-0"
                      title="Clear all captions"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    disabled={isAutoCaptionLoading}
                    onClick={() => void onAutoDetectAudioCaptions('auto', 6)}
                    className="glow-btn-prism h-6.5 px-1.5 rounded-md text-[10px] font-semibold text-white flex items-center justify-center gap-1 disabled:opacity-50 whitespace-nowrap"
                    title="Auto Captions (HD Voice Sync)"
                  >
                    {isAutoCaptionLoading ? (
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                    ) : (
                      <Captions className="w-3 h-3 text-sky-200 shrink-0" />
                    )}
                    <span className="truncate">
                      {isAutoCaptionLoading
                        ? `${typeof autoCaptionStatus?.progressPercent === 'number' ? `${autoCaptionStatus.progressPercent}%` : '...'}`
                        : 'Auto Sync'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenCaptionStudio?.()}
                    className="glow-btn h-6.5 px-1.5 rounded-md bg-[#141822] hover:bg-[#1B212F] border border-white/[0.1] text-[10px] font-medium text-sky-200 hover:text-white flex items-center justify-center gap-1 whitespace-nowrap"
                    title="Open Caption Studio"
                  >
                    <Captions className="w-3 h-3 text-sky-400 shrink-0" />
                    <span className="truncate">Cap Studio</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenTextStudio?.()}
                    className="glow-btn h-6.5 px-1.5 rounded-md bg-[#141822] hover:bg-[#1B212F] border border-white/[0.1] text-[10px] font-medium text-slate-200 hover:text-white flex items-center justify-center gap-1 whitespace-nowrap"
                    title="Open Text Studio"
                  >
                    <Type className="w-3 h-3 text-violet-400 shrink-0" />
                    <span className="truncate">Txt Studio</span>
                  </button>
                </div>

                {(isAutoCaptionLoading || autoCaptionStatus) && (
                  <div className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                    autoCaptionStatus?.kind === 'error'
                      ? 'bg-rose-500/10 border-rose-400/40 text-rose-200'
                      : autoCaptionStatus?.kind === 'success'
                      ? 'bg-emerald-500/10 border-emerald-400/40 text-emerald-200'
                      : 'bg-sky-500/10 border-sky-400/40 text-sky-200'
                  }`}>
                    {isAutoCaptionLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0 mt-0.5 text-sky-300" />
                    ) : (
                      <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium break-words">
                          {isAutoCaptionLoading
                            ? autoCaptionStatus?.message || 'Transcribing & syncing audio captions...'
                            : autoCaptionStatus?.message}
                        </span>
                        {isAutoCaptionLoading && typeof autoCaptionStatus?.progressPercent === 'number' && (
                          <span className="text-[10px] font-mono tabular-nums text-sky-200 shrink-0">
                            {autoCaptionStatus.progressPercent}%
                          </span>
                        )}
                      </div>
                      {isAutoCaptionLoading && (
                        <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                          <div
                            className={`h-full bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400 transition-all duration-300 ${
                              typeof autoCaptionStatus?.progressPercent === 'number' ? '' : 'animate-pulse'
                            }`}
                            style={{
                              width: `${
                                typeof autoCaptionStatus?.progressPercent === 'number'
                                  ? Math.max(4, Math.min(100, autoCaptionStatus.progressPercent))
                                  : 45
                              }%`,
                            }}
                          />
                        </div>
                      )}
                      {autoCaptionStatus?.detectedLanguage && !isAutoCaptionLoading && (
                        <div className="text-[10px] opacity-80">
                          Detected: {autoCaptionStatus.detectedLanguage}
                        </div>
                      )}
                    </div>
                    {autoCaptionStatus && !isAutoCaptionLoading && (
                      <button
                        type="button"
                        onClick={onDismissAutoCaptionStatus}
                        className="p-0.5 rounded hover:bg-white/10 shrink-0 text-slate-400 hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto studio-scroll p-3 space-y-2.5">
            {titlesSubTab === 'titles' ? (
              <div
                className={viewModesByTab.titles === 'grid' ? 'grid gap-2' : 'space-y-2'}
                style={
                  viewModesByTab.titles === 'grid'
                    ? { gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }
                    : undefined
                }
              >
                {TITLE_AND_LOWER_THIRD_TEMPLATES.filter((tpl) => {
                  if (favoritesOnlySections.titles && !isFavoriteItem('titles', tpl.id)) return false;
                  if (
                    titleCategory === 'Lower Thirds' &&
                    titlePlatformFilter !== 'all' &&
                    tpl.config.socialPlatform !== titlePlatformFilter
                  ) {
                    return false;
                  }
                  const catLower = titleCategory.toLowerCase();
                  const matchesCategory =
                    titleCategory === 'All' ||
                    tpl.category === titleCategory ||
                    Boolean(tpl.tags?.some((t) => t.toLowerCase() === catLower)) ||
                    tpl.name.toLowerCase().includes(catLower) ||
                    tpl.subtitle.toLowerCase().includes(catLower);
                  const q = titlesQuery.trim().toLowerCase();
                  const matchesQuery =
                    !q ||
                    tpl.name.toLowerCase().includes(q) ||
                    tpl.subtitle.toLowerCase().includes(q) ||
                    tpl.category.toLowerCase().includes(q) ||
                    tpl.config.text.toLowerCase().includes(q) ||
                    (tpl.config.socialPlatform?.toLowerCase().includes(q) ?? false) ||
                    (tpl.config.lowerThirdVariant?.toLowerCase().includes(q) ?? false) ||
                    Boolean(tpl.tags?.some((t) => t.toLowerCase().includes(q)));
                  return matchesCategory && matchesQuery;
                }).map((tpl) => {
                  const badgeBg = tpl.config.captionBgColor || 'rgba(10, 12, 16, 0.92)';
                  const accentColor =
                    tpl.config.lowerThirdAccentColor ||
                    tpl.config.captionOutlineColor ||
                    tpl.config.color ||
                    '#38BDF8';
                  const isRtlTpl = tpl.config.textDirection === 'rtl';
                  const socialPlat = tpl.config.socialPlatform;
                  const socialVar = tpl.config.lowerThirdVariant;
                  const tplBadgeIcon = tpl.config.lowerThirdBadgeIcon;
                  const hasLtBadge = Boolean(socialPlat || (tplBadgeIcon && tplBadgeIcon !== 'none'));
                  const catPlat = socialPlat
                    ? SOCIAL_PLATFORM_CATALOG.find((p) => p.id === socialPlat)
                    : undefined;
                  const ltPrimary = tpl.config.lowerThirdPrimaryColor || catPlat?.primaryColor || '#DC2626';
                  const ltAccent = tpl.config.lowerThirdAccentColor || catPlat?.accentColor || '#38BDF8';
                  const isCircleBadge =
                    socialVar === 'ring-orbit' ||
                    socialVar === 'pulse-radar' ||
                    socialVar === 'neon-glow-bar' ||
                    socialVar === 'glass-frosted' ||
                    socialVar === 'minimal-line' ||
                    socialVar === 'glitch-rgb' ||
                    socialVar === 'verified-creator' ||
                    socialVar === 'gradient-wave' ||
                    socialVar === 'podcast-wave' ||
                    socialVar === 'outline-stroke';
                  const socialGlyph = socialPlat
                    ? socialPlat === 'youtube'
                      ? '▶'
                      : socialPlat === 'instagram'
                      ? '◎'
                      : socialPlat === 'tiktok'
                      ? '♪'
                      : socialPlat === 'facebook'
                      ? 'f'
                      : socialPlat === 'x'
                      ? '𝕏'
                      : socialPlat === 'whatsapp'
                      ? '✆'
                      : socialPlat === 'linkedin'
                      ? 'in'
                      : socialPlat === 'snapchat'
                      ? '👻'
                      : socialPlat === 'telegram'
                      ? '✈'
                      : socialPlat === 'twitch'
                      ? '👾'
                      : socialPlat === 'pinterest'
                      ? 'P'
                      : '@'
                    : tplBadgeIcon === 'verified'
                    ? '✓'
                    : tplBadgeIcon === 'live'
                    ? '●'
                    : tplBadgeIcon === 'news'
                    ? 'N'
                    : tplBadgeIcon === 'mic'
                    ? '🎙'
                    : tplBadgeIcon === 'cinema'
                    ? '🎬'
                    : tplBadgeIcon === 'trophy'
                    ? '🏆'
                    : tplBadgeIcon === 'spark'
                    ? '✦'
                    : '';
                  const dragPayload = JSON.stringify({
                    name: tpl.name,
                    config: tpl.config,
                    x: tpl.x,
                    y: tpl.y,
                    duration: tpl.duration,
                  });

                  return viewModesByTab.titles === 'grid' ? (
                    <div
                      key={tpl.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-framecut-title', dragPayload);
                        e.dataTransfer.setData('application/x-framecut-kind-t', '1');
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'title', name: tpl.name, category: tpl.category, config: tpl.config });
                      }}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'title', name: tpl.name, category: tpl.category, config: tpl.config });
                      }}
                      className={`glow-card group rounded-lg bg-[#141822] hover:bg-[#1B212F] border border-white/[0.06] cursor-grab active:cursor-grabbing flex flex-col justify-between overflow-hidden ${
                        isCompactTile ? 'p-1.5 gap-1.5' : 'p-2 gap-2'
                      }`}
                      title={`${tpl.name} (${tpl.subtitle}) — Double-click to preview, click + to add, or drag onto timeline`}
                    >
                      {socialVar && (socialPlat || tplBadgeIcon) ? (
                        <div
                          className="w-full rounded bg-[#07090F] border border-white/[0.06] flex items-center justify-center px-1.5 overflow-hidden relative"
                          style={{ height: `${Math.round(clamp(binTileSize * 0.46, 40, 94))}px` }}
                        >
                          <div className="relative flex items-center w-[94%] max-w-[144px] h-7">
                            {(socialVar === 'ring-orbit' ||
                              socialVar === 'split-flap' ||
                              socialVar === 'floating-card-3d' ||
                              socialVar === 'breaking-ticker' ||
                              socialVar === 'double-slash') && (
                              <span
                                className={`absolute ${hasLtBadge ? 'left-3' : 'left-0'} right-0 h-5 ${
                                  socialVar === 'floating-card-3d'
                                    ? 'rounded-full translate-y-0.5 translate-x-0.5'
                                    : socialVar === 'breaking-ticker'
                                    ? '-skew-x-6 rounded-xs translate-x-1 translate-y-0.5'
                                    : socialVar === 'double-slash'
                                    ? '-skew-x-12 rounded-xs translate-x-1.5'
                                    : 'rounded-md translate-x-1'
                                }`}
                                style={{
                                  background:
                                    socialVar === 'floating-card-3d' || socialVar === 'breaking-ticker'
                                      ? ltPrimary
                                      : ltAccent,
                                }}
                              />
                            )}
                            {socialVar === 'minimal-line' ||
                            socialVar === 'underline-brush' ||
                            socialVar === 'editorial-brackets' ||
                            socialVar === 'typewriter-tag' ? (
                              <div
                                className={`relative ${hasLtBadge ? 'left-5 pl-2' : 'left-0 px-1.5'} flex-1 flex flex-col justify-center min-w-0`}
                              >
                                <span
                                  dir={isRtlTpl ? 'rtl' : 'ltr'}
                                  className="text-[8.5px] font-bold truncate leading-tight"
                                  style={{ color: tpl.config.color || '#FFFFFF' }}
                                >
                                  {socialVar === 'editorial-brackets'
                                    ? `[ ${tpl.config.text} ]`
                                    : socialVar === 'typewriter-tag'
                                    ? `${tpl.config.text} |`
                                    : tpl.config.text}
                                </span>
                                <span
                                  className={`w-full rounded-full mt-0.5 ${
                                    socialVar === 'underline-brush'
                                      ? 'h-1.5 -skew-x-12'
                                      : socialVar === 'typewriter-tag'
                                      ? 'h-[2px]'
                                      : 'h-1'
                                  }`}
                                  style={{
                                    background:
                                      socialVar === 'underline-brush'
                                        ? `linear-gradient(90deg, ${ltAccent}, ${ltPrimary})`
                                        : socialVar === 'editorial-brackets'
                                        ? ltAccent
                                        : `linear-gradient(90deg, ${ltPrimary}, #FFFFFF, ${ltAccent})`,
                                  }}
                                />
                              </div>
                            ) : (
                              <span
                                className={`relative ${hasLtBadge ? 'left-3 pl-4 pr-1.5' : 'left-0 px-2.5'} flex-1 h-5 shadow-sm flex items-center overflow-hidden ${
                                  socialVar === 'kinetic-ribbon'
                                    ? '-skew-x-12 rounded-none bg-white border-r-4'
                                    : socialVar === 'breaking-ticker'
                                    ? '-skew-x-6 rounded-xs border-l-4 text-white'
                                    : socialVar === 'double-slash'
                                    ? '-skew-x-12 rounded-xs bg-slate-900/90 border-l-4 border-r-2'
                                    : socialVar === 'ring-orbit' || socialVar === 'split-flap'
                                    ? 'rounded-md bg-white'
                                    : socialVar === 'neon-glow-bar' || socialVar === 'outline-stroke'
                                    ? 'rounded-full bg-slate-900/75 border-2'
                                    : socialVar === 'cyber-hud'
                                    ? 'rounded-xs bg-slate-950/90 border'
                                    : socialVar === 'gradient-wave'
                                    ? 'rounded-full border border-white/40'
                                    : socialVar === 'verified-creator' || socialVar === 'podcast-wave'
                                    ? 'rounded-full bg-slate-900/90 border border-white/25'
                                    : socialVar === 'glass-frosted'
                                    ? 'rounded-full bg-white/20 border border-white/65'
                                    : socialVar === 'glitch-rgb'
                                    ? 'rounded bg-slate-900/85 border border-white/80'
                                    : 'rounded-full bg-white'
                                }`}
                                style={{
                                  background:
                                    socialVar === 'gradient-wave'
                                      ? `linear-gradient(120deg, ${ltPrimary}, ${ltAccent})`
                                      : socialVar === 'breaking-ticker'
                                      ? `linear-gradient(90deg, ${ltPrimary}, #0F172A)`
                                      : undefined,
                                  borderColor:
                                    socialVar === 'neon-glow-bar' ||
                                    socialVar === 'kinetic-ribbon' ||
                                    socialVar === 'outline-stroke' ||
                                    socialVar === 'cyber-hud' ||
                                    socialVar === 'double-slash' ||
                                    socialVar === 'breaking-ticker'
                                      ? ltAccent
                                      : undefined,
                                  boxShadow:
                                    socialVar === 'neon-glow-bar' || socialVar === 'cyber-hud'
                                      ? `0 0 8px ${ltAccent}`
                                      : socialVar === 'glitch-rgb'
                                      ? '-2px 0 #22D3EE, 2px 0 #FE2C55'
                                      : undefined,
                                }}
                              >
                                <span
                                  dir={isRtlTpl ? 'rtl' : 'ltr'}
                                  className={`text-[8.5px] font-bold truncate leading-none ${
                                    socialVar === 'kinetic-ribbon' || socialVar === 'double-slash'
                                      ? 'skew-x-12'
                                      : socialVar === 'breaking-ticker'
                                      ? 'skew-x-6'
                                      : ''
                                  }`}
                                  style={{ color: tpl.config.color }}
                                >
                                  {tpl.config.text}
                                </span>
                              </span>
                            )}
                            {hasLtBadge && (
                              <span
                                className={`absolute left-0 z-10 flex items-center justify-center text-white font-black text-[9.5px] shadow-md ${
                                  isCircleBadge ? 'w-6.5 h-6.5 rounded-full' : 'w-7 h-5.5 rounded-lg'
                                } ${
                                  socialVar === 'ring-orbit' ||
                                  socialVar === 'pulse-radar' ||
                                  socialVar === 'verified-creator'
                                    ? 'ring-2 ring-white/80'
                                    : ''
                                }`}
                                style={{
                                  background:
                                    socialPlat === 'instagram'
                                      ? 'linear-gradient(135deg, #FEDA75, #D62976, #4F5BD5)'
                                      : socialVar === 'verified-creator'
                                      ? '#0EA5E9'
                                      : ltPrimary,
                                  boxShadow:
                                    socialVar === 'neon-glow-bar' || socialVar === 'cyber-hud'
                                      ? `0 0 8px ${ltAccent}`
                                      : undefined,
                                }}
                              >
                                {socialGlyph}
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div
                          className="w-full rounded bg-[#07090F] border flex items-center justify-center px-1.5 overflow-hidden text-center relative"
                          style={{
                            height: `${Math.round(clamp(binTileSize * 0.46, 40, 94))}px`,
                            borderColor: `${accentColor}45`,
                            background: `linear-gradient(135deg, ${badgeBg}, rgba(7, 9, 15, 0.96))`,
                          }}
                        >
                          <span
                            className="absolute left-0 top-0 bottom-0 w-1 opacity-90"
                            style={{ backgroundColor: accentColor }}
                          />
                          <span
                            dir={isRtlTpl ? 'rtl' : 'ltr'}
                            className="font-bold truncate leading-tight px-1"
                            style={{
                              fontSize: `${Math.round(clamp(binTileSize * 0.105, 10, 16))}px`,
                              color: tpl.config.color || '#FFFFFF',
                              textShadow: `0 1px 6px ${accentColor}55`,
                            }}
                          >
                            {tpl.config.text || tpl.name}
                          </span>
                        </div>
                      )}
                      <div className="min-w-0 flex items-center justify-between gap-1">
                        <div className="min-w-0 flex-1">
                          <div className={`${isCompactTile ? 'text-[10px]' : 'text-[11px]'} font-semibold text-slate-200 truncate`}>
                            {tpl.name}
                          </div>
                          {!isCompactTile && (
                            <div className="text-[9.5px] text-slate-400 truncate">
                              {tpl.tags?.[0] ?? tpl.category} · {tpl.subtitle}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <FavoriteStarButton
                            size="xs"
                            active={isFavoriteItem('titles', tpl.id)}
                            onToggle={() => toggleFavoriteItem('titles', tpl.id)}
                            label={tpl.name}
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddTitleTemplate(tpl.name, tpl.config, tpl.x, tpl.y, tpl.duration);
                            }}
                            className="glow-btn w-6 h-6 rounded bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/40 text-sky-100 flex items-center justify-center shrink-0"
                            title="Add title"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div
                      key={tpl.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-framecut-title', dragPayload);
                        e.dataTransfer.setData('application/x-framecut-kind-t', '1');
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'title', name: tpl.name, category: tpl.category, config: tpl.config });
                      }}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'title', name: tpl.name, category: tpl.category, config: tpl.config });
                      }}
                      title={`${tpl.name} — Double-click to preview or drag directly onto timeline`}
                      style={{ padding: `${listPadPx + 2}px` }}
                      className="glow-card rounded-lg bg-[#141822] border border-white/[0.06] cursor-grab active:cursor-grabbing"
                    >
                      <div className="flex items-center justify-between gap-2">
                        {socialPlat && (
                          <span
                            className={`flex items-center justify-center text-white font-black text-[10px] shrink-0 shadow-sm ${
                              isCircleBadge ? 'w-6 h-6 rounded-full' : 'w-6.5 h-5.5 rounded-md'
                            }`}
                            style={{
                              background:
                                socialPlat === 'instagram'
                                  ? 'linear-gradient(135deg, #FEDA75, #D62976, #4F5BD5)'
                                  : ltPrimary,
                            }}
                          >
                            {socialGlyph}
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className={`${isLargeTile ? 'text-[13px]' : isCompactTile ? 'text-[11px]' : 'text-xs'} font-semibold text-slate-200 truncate`}>
                            {tpl.name}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {tpl.category} · {tpl.config.text}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <FavoriteStarButton
                            size="sm"
                            active={isFavoriteItem('titles', tpl.id)}
                            onToggle={() => toggleFavoriteItem('titles', tpl.id)}
                            label={tpl.name}
                          />
                          <button
                            type="button"
                            onClick={() => onAddTitleTemplate(tpl.name, tpl.config, tpl.x, tpl.y, tpl.duration)}
                            className="glow-btn px-2.5 py-1 rounded-md bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/45 text-[11px] font-semibold text-sky-100 flex items-center gap-1 shrink-0"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-2">
                {captionClips.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    No active caption cues on timeline yet.<br />
                    Click "Auto Transcribe" above.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {captionClips
                      .filter(
                        (c) =>
                          !titlesQuery.trim() ||
                          (c.textConfig?.text || c.name || '')
                            .toLowerCase()
                            .includes(titlesQuery.trim().toLowerCase())
                      )
                      .map((c, idx) => (
                      <div
                        key={c.id}
                        className="glow-card p-2 rounded-lg bg-[#141822] border border-white/[0.06] flex items-center gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => onSeek?.(c.startTime)}
                          className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] font-mono text-sky-300 shrink-0 hover:bg-white/[0.1]"
                          title="Seek to cue timestamp"
                        >
                          #{idx + 1} {formatShortTime(c.startTime)}
                        </button>
                        <input
                          type="text"
                          value={c.textConfig?.text ?? ''}
                          onChange={(e) => onUpdateCaptionText?.(c.id, e.target.value)}
                          className="flex-1 min-w-0 bg-transparent text-xs text-slate-200 focus:outline-none px-1"
                        />
                        <button
                          type="button"
                          onClick={() => onDeleteCaptionCue?.(c.id)}
                          className="glow-btn p-1 text-slate-400 hover:text-rose-400 shrink-0"
                          title="Delete caption cue"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'stickers' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-2.5 py-2 border-b border-white/[0.08] space-y-1.5">
            <BinViewControls
              viewMode={viewModesByTab.stickers}
              onChangeViewMode={(mode) => handleSetTabViewMode('stickers', mode)}
              tileSize={binTileSize}
              onChangeTileSize={handleSetBinTileSize}
              searchValue={stickersQuery}
              onSearchChange={setStickersQuery}
              searchPlaceholder="Search stickers..."
            />
            <div className="flex items-center gap-1 overflow-x-auto studio-scroll-thin pb-1">
              <FavoritesFilterButton
                active={favoritesOnlySections.stickers}
                count={countSectionFavorites('stickers')}
                onClick={() => toggleFavOnlySection('stickers')}
              />
              {(
                [
                  'All',
                  'Trending',
                  'Lower Third',
                  'Subscribe',
                  'Social',
                  'Audio Wave',
                  'Badges',
                  'Reactions',
                  'Arrows',
                ] as StickerCategoryFilter[]
              ).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setStickerCategory(cat)}
                  className={`glow-btn px-2 py-1 text-[10px] font-medium rounded-md border whitespace-nowrap shrink-0 ${
                    stickerCategory === cat
                      ? 'bg-teal-500/20 border-teal-400/50 text-teal-200'
                      : 'bg-[#0A0C10] border-white/[0.07] text-slate-400 hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
            {stickerCategory === 'Lower Third' && (
              <div className="flex items-center gap-1 overflow-x-auto studio-scroll-thin pb-0.5">
                <button
                  type="button"
                  onClick={() => setStickerPlatformFilter('all')}
                  className={`glow-btn px-1.5 py-0.5 text-[9.5px] font-medium rounded border whitespace-nowrap shrink-0 ${
                    stickerPlatformFilter === 'all'
                      ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                      : 'bg-[#0A0C10] border-white/[0.07] text-slate-400 hover:text-white'
                  }`}
                >
                  All Platforms (120)
                </button>
                {SOCIAL_PLATFORM_CATALOG.map((plat) => (
                  <button
                    key={plat.id}
                    type="button"
                    onClick={() => setStickerPlatformFilter(plat.id)}
                    className={`glow-btn px-1.5 py-0.5 text-[9.5px] font-medium rounded border whitespace-nowrap shrink-0 ${
                      stickerPlatformFilter === plat.id
                        ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                        : 'bg-[#0A0C10] border-white/[0.07] text-slate-400 hover:text-white'
                    }`}
                  >
                    {plat.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto studio-scroll p-3">
            <div
              className={viewModesByTab.stickers === 'grid' ? 'grid gap-2' : 'space-y-2'}
              style={
                viewModesByTab.stickers === 'grid'
                  ? { gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }
                  : undefined
              }
            >
              {FAMOUS_STICKERS.filter((s) => {
                if (favoritesOnlySections.stickers && !isFavoriteItem('stickers', s.id)) return false;
                if (stickerCategory !== 'All' && s.category !== stickerCategory) return false;
                if (
                  stickerCategory === 'Lower Third' &&
                  stickerPlatformFilter !== 'all' &&
                  s.socialPlatform !== stickerPlatformFilter
                ) {
                  return false;
                }
                const q = stickersQuery.trim().toLowerCase();
                if (!q) return true;
                return (
                  s.label.toLowerCase().includes(q) ||
                  s.category.toLowerCase().includes(q) ||
                  s.description.toLowerCase().includes(q) ||
                  (s.socialPlatform?.toLowerCase().includes(q) ?? false) ||
                  (s.lowerThirdVariant?.toLowerCase().includes(q) ?? false) ||
                  (s.subscribeVariant?.toLowerCase().includes(q) ?? false)
                );
              }).map((stk) => {
                const isSub = stk.kind === 'subscribe-btn';
                const previewBg =
                  stk.subscribeVariant === 'minimal-outline' ||
                  stk.subscribeVariant === 'glass-blur'
                    ? 'rgba(255,255,255,0.08)'
                    : stk.subscribeVariant === 'neon-cyber' ||
                      stk.subscribeVariant === 'dark-bell' ||
                      stk.subscribeVariant === 'channel-card' ||
                      stk.subscribeVariant === 'glitch-rgb'
                    ? '#111827'
                    : `linear-gradient(135deg, ${stk.primaryColor}, ${stk.accentColor})`;
                const previewBorder =
                  stk.subscribeVariant === 'minimal-outline'
                    ? 'rgba(255,255,255,0.65)'
                    : stk.subscribeVariant === 'neon-cyber'
                    ? '#22D3EE'
                    : stk.subscribeVariant === 'teal-studio'
                    ? '#14B8A6'
                    : 'rgba(255,255,255,0.18)';
                const previewColor =
                  stk.subscribeVariant === 'white-click' ||
                  stk.subscribeVariant === 'gold-vip'
                    ? '#0F172A'
                    : '#FFFFFF';

                if (viewModesByTab.stickers === 'grid') {
                  return (
                    <div
                      key={stk.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-framecut-sticker', stk.id);
                        e.dataTransfer.setData('application/x-framecut-kind-t', '1');
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'sticker', preset: stk });
                      }}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'sticker', preset: stk });
                      }}
                      title={`${stk.label} — Double-click to preview, click + to add, or drag onto timeline`}
                      className={`glow-card group relative rounded-lg bg-[#141822] hover:bg-[#1B212F] border border-white/[0.06] cursor-grab active:cursor-grabbing flex flex-col justify-between overflow-hidden ${
                        isCompactTile ? 'p-1.5 gap-1' : 'p-2 gap-1.5'
                      }`}
                    >
                      <div
                        className="relative w-full rounded-md bg-[#0A0C10] border border-white/[0.06] flex items-center justify-center overflow-hidden px-1.5"
                        style={{ height: `${Math.round(clamp(binTileSize * 0.56, 44, 118))}px` }}
                      >
                        <FavoriteStarButton
                          size="xs"
                          active={isFavoriteItem('stickers', stk.id)}
                          onToggle={() => toggleFavoriteItem('stickers', stk.id)}
                          label={stk.label}
                          className={`absolute top-1 right-1 z-10 ${isFavoriteItem('stickers', stk.id) ? 'opacity-100' : 'opacity-80 @[220px]:opacity-0 group-hover:opacity-100 focus:opacity-100'} transition-opacity`}
                        />
                        {isSub ? (
                          <div
                            className="rounded-full flex items-center justify-center font-bold tracking-wide border max-w-full truncate"
                            style={{
                              background: previewBg,
                              borderColor: previewBorder,
                              color: previewColor,
                              padding: `${Math.round(clamp(binTileSize * 0.04, 3, 8))}px ${Math.round(clamp(binTileSize * 0.08, 6, 16))}px`,
                              fontSize: `${Math.round(clamp(binTileSize * 0.085, 8, 13))}px`,
                            }}
                          >
                            <span className="truncate">
                              {stk.subscribeVariant === 'urdu-bell' ? 'سبسکرائب' : 'SUBSCRIBE'}
                            </span>
                          </div>
                        ) : (stk.kind === 'pill-badge' || stk.kind === 'neon-tag' || stk.kind === 'callout-stamp') ? (
                          <div
                            className={`flex items-center justify-center gap-1 font-extrabold tracking-wide max-w-full truncate border ${
                              stk.kind === 'pill-badge' ? 'rounded-full' : 'rounded-md'
                            }`}
                            style={{
                              background:
                                stk.kind === 'neon-tag'
                                  ? 'rgba(9, 13, 24, 0.92)'
                                  : `linear-gradient(135deg, ${stk.primaryColor}, ${stk.accentColor})`,
                              borderColor: stk.kind === 'neon-tag' ? stk.primaryColor : stk.accentColor,
                              borderStyle: stk.kind === 'callout-stamp' ? 'dashed' : 'solid',
                              color: stk.textColor || '#FFFFFF',
                              padding: `${Math.round(clamp(binTileSize * 0.038, 3, 7))}px ${Math.round(clamp(binTileSize * 0.07, 6, 14))}px`,
                              fontSize: `${Math.round(clamp(binTileSize * 0.082, 8, 12))}px`,
                              boxShadow: stk.kind === 'neon-tag' ? `0 0 10px ${stk.primaryColor}44` : undefined,
                            }}
                          >
                            {stk.emoji && <span className="shrink-0">{stk.emoji}</span>}
                            <span className="truncate">{stk.label}</span>
                          </div>
                        ) : stk.waveStyle === 'pure-wave' ? (
                          <div className="flex items-center justify-center gap-[3px] h-7">
                            {[0.32, 0.58, 0.9, 0.68, 1, 0.72, 0.92, 0.54, 0.78, 0.42, 0.62, 0.3].map((h, idx) => (
                              <span
                                key={idx}
                                className="w-[3px] rounded-full"
                                style={{
                                  height: `${Math.round(h * 26)}px`,
                                  background: `linear-gradient(180deg, ${stk.primaryColor}, ${stk.accentColor})`,
                                }}
                              />
                            ))}
                          </div>
                        ) : stk.waveStyle === 'white-mic-wave' ? (
                          <div className="flex items-center justify-center gap-2 h-7">
                            <svg
                              width="16"
                              height="22"
                              viewBox="0 0 18 24"
                              fill="none"
                              aria-hidden="true"
                              className="shrink-0"
                            >
                              <rect x="5" y="1.5" width="8" height="12" rx="4" fill="#FFFFFF" />
                              <path
                                d="M2.5 10.5C2.5 14.09 5.41 17 9 17C12.59 17 15.5 14.09 15.5 10.5M9 17V21.5M5.5 21.5H12.5"
                                stroke="#FFFFFF"
                                strokeWidth="2"
                                strokeLinecap="round"
                              />
                            </svg>
                            <div className="flex items-center gap-[2.5px] h-6">
                              {[0.28, 0.52, 0.82, 1, 0.68, 0.9, 0.58, 0.76, 0.42, 0.25].map((h, idx) => (
                                <span
                                  key={idx}
                                  className="w-[2.5px] rounded-full bg-white"
                                  style={{
                                    height: `${Math.round(h * 22)}px`,
                                  }}
                                />
                              ))}
                            </div>
                          </div>
                        ) : stk.kind === 'social-lower-third' ? (() => {
                          const v = stk.lowerThirdVariant ?? 'ring-orbit';
                          const isCircle =
                            v === 'ring-orbit' ||
                            v === 'pulse-radar' ||
                            v === 'neon-glow-bar' ||
                            v === 'glass-frosted' ||
                            v === 'minimal-line' ||
                            v === 'glitch-rgb' ||
                            v === 'verified-creator' ||
                            v === 'gradient-wave' ||
                            v === 'podcast-wave' ||
                            v === 'outline-stroke';
                          const glyph =
                            stk.socialPlatform === 'youtube'
                              ? '▶'
                              : stk.socialPlatform === 'instagram'
                              ? '◎'
                              : stk.socialPlatform === 'tiktok'
                              ? '♪'
                              : stk.socialPlatform === 'facebook'
                              ? 'f'
                              : stk.socialPlatform === 'x'
                              ? '𝕏'
                              : stk.socialPlatform === 'whatsapp'
                              ? '✆'
                              : stk.socialPlatform === 'linkedin'
                              ? 'in'
                              : stk.socialPlatform === 'snapchat'
                              ? '👻'
                              : stk.socialPlatform === 'telegram'
                              ? '✈'
                              : stk.socialPlatform === 'twitch'
                              ? '👾'
                              : stk.socialPlatform === 'pinterest'
                              ? 'P'
                              : '@';
                          return (
                            <div className="relative flex items-center justify-center w-full px-1.5">
                              <div className="relative flex items-center w-[92%] max-w-[138px] h-7">
                                {(v === 'ring-orbit' ||
                                  v === 'split-flap' ||
                                  v === 'floating-card-3d' ||
                                  v === 'breaking-ticker' ||
                                  v === 'double-slash') && (
                                  <span
                                    className={`absolute left-3 right-0 h-5 ${
                                      v === 'floating-card-3d'
                                        ? 'rounded-full translate-y-0.5 translate-x-0.5'
                                        : v === 'breaking-ticker'
                                        ? '-skew-x-6 rounded-xs translate-x-1 translate-y-0.5'
                                        : v === 'double-slash'
                                        ? '-skew-x-12 rounded-xs translate-x-1.5'
                                        : 'rounded-md translate-x-1'
                                    }`}
                                    style={{
                                      background:
                                        v === 'floating-card-3d' || v === 'breaking-ticker'
                                          ? stk.primaryColor
                                          : stk.accentColor || stk.primaryColor,
                                    }}
                                  />
                                )}
                                {v === 'minimal-line' ||
                                v === 'underline-brush' ||
                                v === 'editorial-brackets' ||
                                v === 'typewriter-tag' ? (
                                  <span
                                    className={`relative left-4 flex-1 rounded-full translate-y-1.5 ${
                                      v === 'underline-brush' ? 'h-1.5 -skew-x-12' : 'h-1'
                                    }`}
                                    style={{
                                      background:
                                        v === 'underline-brush'
                                          ? `linear-gradient(90deg, ${stk.accentColor}, ${stk.primaryColor})`
                                          : `linear-gradient(90deg, ${stk.primaryColor}, #FFFFFF, ${stk.accentColor})`,
                                    }}
                                  />
                                ) : (
                                  <span
                                    className={`relative left-3 flex-1 h-5 shadow-sm ${
                                      v === 'kinetic-ribbon'
                                        ? '-skew-x-12 rounded-none bg-white border-r-4'
                                        : v === 'breaking-ticker'
                                        ? '-skew-x-6 rounded-xs border-l-4'
                                        : v === 'double-slash'
                                        ? '-skew-x-12 rounded-xs bg-slate-900/90 border-l-4'
                                        : v === 'ring-orbit' || v === 'split-flap'
                                        ? 'rounded-md bg-white'
                                        : v === 'neon-glow-bar' || v === 'outline-stroke'
                                        ? 'rounded-full bg-slate-900/75 border-2'
                                        : v === 'cyber-hud'
                                        ? 'rounded-xs bg-slate-950/90 border'
                                        : v === 'gradient-wave'
                                        ? 'rounded-full border border-white/40'
                                        : v === 'verified-creator' || v === 'podcast-wave'
                                        ? 'rounded-full bg-slate-900/90 border border-white/25'
                                        : v === 'glass-frosted'
                                        ? 'rounded-full bg-white/20 border border-white/65 backdrop-blur-xs'
                                        : v === 'glitch-rgb'
                                        ? 'rounded bg-slate-900/85 border border-white/80'
                                        : 'rounded-full bg-white'
                                    }`}
                                    style={{
                                      background:
                                        v === 'gradient-wave'
                                          ? `linear-gradient(120deg, ${stk.primaryColor}, ${stk.accentColor})`
                                          : v === 'breaking-ticker'
                                          ? `linear-gradient(90deg, ${stk.primaryColor}, #0F172A)`
                                          : undefined,
                                      borderColor:
                                        v === 'neon-glow-bar' ||
                                        v === 'kinetic-ribbon' ||
                                        v === 'outline-stroke' ||
                                        v === 'cyber-hud' ||
                                        v === 'double-slash' ||
                                        v === 'breaking-ticker'
                                          ? stk.accentColor || stk.primaryColor
                                          : undefined,
                                      boxShadow:
                                        v === 'neon-glow-bar' || v === 'cyber-hud'
                                          ? `0 0 8px ${stk.accentColor || stk.primaryColor}`
                                          : v === 'glitch-rgb'
                                          ? '-2px 0 #22D3EE, 2px 0 #FE2C55'
                                          : undefined,
                                    }}
                                  />
                                )}
                                <span
                                  className={`absolute left-0 z-10 flex items-center justify-center text-white font-black text-[10px] shadow-md ${
                                    isCircle ? 'w-7 h-7 rounded-full' : 'w-8 h-6 rounded-lg'
                                  } ${
                                    v === 'ring-orbit' ||
                                    v === 'pulse-radar' ||
                                    v === 'verified-creator'
                                      ? 'ring-2 ring-white/80'
                                      : ''
                                  }`}
                                  style={{
                                    background:
                                      stk.socialPlatform === 'instagram'
                                        ? 'linear-gradient(135deg, #FEDA75, #D62976, #4F5BD5)'
                                        : v === 'verified-creator'
                                        ? '#0EA5E9'
                                        : stk.primaryColor,
                                    boxShadow:
                                      v === 'neon-glow-bar' || v === 'cyber-hud'
                                        ? `0 0 8px ${stk.accentColor || stk.primaryColor}`
                                        : undefined,
                                  }}
                                >
                                  {glyph}
                                </span>
                              </div>
                            </div>
                          );
                        })() : (
                          <span
                            style={{
                              fontSize: `${Math.round(clamp(binTileSize * 0.28, 18, 48))}px`,
                              lineHeight: 1,
                            }}
                          >
                            {stk.emoji || stk.label}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex items-center justify-between gap-1">
                        <div className="min-w-0">
                          <div className={`${isCompactTile ? 'text-[9.5px]' : 'text-[11px]'} font-semibold text-slate-200 truncate`}>
                            {stk.label}
                          </div>
                          {!isCompactTile && (
                            <div className="text-[9.5px] text-slate-500 truncate mt-0.5">
                              {isSub ? stk.description : stk.category}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddSticker(stk);
                          }}
                          className={`glow-btn w-6 h-6 rounded border flex items-center justify-center shrink-0 ${
                            isSub
                              ? 'bg-teal-500/18 hover:bg-teal-500/30 border-teal-400/40 text-teal-100'
                              : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.14] text-slate-100'
                          }`}
                          title="Add sticker"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={stk.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-framecut-sticker', stk.id);
                      e.dataTransfer.setData('application/x-framecut-kind-t', '1');
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('button')) return;
                      onPreviewItem?.({ kind: 'sticker', preset: stk });
                    }}
                    onDoubleClick={(e) => {
                      if ((e.target as HTMLElement).closest('button')) return;
                      onPreviewItem?.({ kind: 'sticker', preset: stk });
                    }}
                    title={`${stk.label} — Double-click to preview or drag directly onto timeline`}
                    style={{ padding: `${listPadPx + 1}px` }}
                    className="glow-card group flex items-center justify-between gap-2 rounded-lg bg-[#141822] hover:bg-[#1B212F] border border-white/[0.06] cursor-grab active:cursor-grabbing"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isSub ? (
                        <div
                          className="rounded-full shrink-0 flex items-center justify-center gap-1 font-bold tracking-wide border truncate"
                          style={{
                            height: `${Math.round(clamp(binTileSize * 0.25, 24, 42))}px`,
                            minWidth: `${Math.round(clamp(binTileSize * 0.52, 52, 92))}px`,
                            paddingLeft: '8px',
                            paddingRight: '8px',
                            fontSize: `${Math.round(clamp(binTileSize * 0.075, 8, 12))}px`,
                            background: previewBg,
                            borderColor: previewBorder,
                            color: previewColor,
                          }}
                        >
                          <span className="truncate">
                            {stk.subscribeVariant === 'urdu-bell' ? 'سبسکرائب' : 'SUB'}
                          </span>
                        </div>
                      ) : stk.kind === 'social-lower-third' ? (
                        <div className="relative shrink-0 flex items-center w-14 h-7">
                          <span
                            className={`ml-3 w-11 h-4 bg-white shadow-xs ${
                              stk.lowerThirdVariant === 'ring-orbit' ? 'rounded-sm' : 'rounded-full'
                            }`}
                          />
                          <span
                            className={`absolute left-0 flex items-center justify-center text-white font-black text-[9px] shadow ${
                              stk.lowerThirdVariant === 'ring-orbit'
                                ? 'w-6 h-6 rounded-full ring-1 ring-white/80'
                                : 'w-7 h-5 rounded-md'
                            }`}
                            style={{
                              background:
                                stk.socialPlatform === 'instagram'
                                  ? 'linear-gradient(135deg, #FEDA75, #D62976, #4F5BD5)'
                                  : stk.primaryColor,
                            }}
                          >
                            {stk.socialPlatform === 'youtube'
                              ? '▶'
                              : stk.socialPlatform === 'instagram'
                              ? '◎'
                              : stk.socialPlatform === 'tiktok'
                              ? '♪'
                              : stk.socialPlatform === 'facebook'
                              ? 'f'
                              : stk.socialPlatform === 'x'
                              ? '𝕏'
                              : stk.socialPlatform === 'whatsapp'
                              ? '✆'
                              : stk.socialPlatform === 'linkedin'
                              ? 'in'
                              : stk.socialPlatform === 'snapchat'
                              ? '👻'
                              : stk.socialPlatform === 'telegram'
                              ? '✈'
                              : stk.socialPlatform === 'twitch'
                              ? '👾'
                              : stk.socialPlatform === 'pinterest'
                              ? 'P'
                              : '@'}
                          </span>
                        </div>
                      ) : (
                        <div
                          className="rounded-md shrink-0 flex items-center justify-center border border-white/[0.1]"
                          style={{
                            width: `${listIconBoxPx}px`,
                            height: `${listIconBoxPx}px`,
                            fontSize: `${Math.round(clamp(listIconBoxPx * 0.5, 13, 24))}px`,
                            background: `radial-gradient(circle at 30% 30%, ${stk.accentColor}44, #090C14)`,
                          }}
                        >
                          {stk.emoji || '✨'}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className={`${isLargeTile ? 'text-[13px]' : isCompactTile ? 'text-[11px]' : 'text-xs'} font-semibold text-slate-200 truncate`}>
                          {stk.label}
                        </div>
                        <div className="text-[10.5px] text-slate-400 truncate mt-0.5">
                          {isSub ? stk.description : stk.category}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <FavoriteStarButton
                        size="sm"
                        active={isFavoriteItem('stickers', stk.id)}
                        onToggle={() => toggleFavoriteItem('stickers', stk.id)}
                        label={stk.label}
                      />
                      <button
                        type="button"
                        onClick={() => onAddSticker(stk)}
                        className={`glow-btn px-2.5 py-1 rounded border text-[11px] font-semibold flex items-center gap-1 shrink-0 ${
                          isSub
                            ? 'bg-teal-500/18 hover:bg-teal-500/30 border-teal-400/40 text-teal-100'
                            : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.14] text-slate-100'
                        }`}
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'sfx' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-2.5 py-2 border-b border-white/[0.08] space-y-1.5">
            <BinViewControls
              viewMode={viewModesByTab.sfx}
              onChangeViewMode={(mode) => handleSetTabViewMode('sfx', mode)}
              tileSize={binTileSize}
              onChangeTileSize={handleSetBinTileSize}
              searchValue={sfxQuery}
              onSearchChange={setSfxQuery}
              searchPlaceholder="Search SFX..."
            />
            <div className="flex items-center gap-1 overflow-x-auto studio-scroll-thin pb-1">
              <FavoritesFilterButton
                active={favoritesOnlySections.sfx}
                count={countSectionFavorites('sfx')}
                onClick={() => toggleFavOnlySection('sfx')}
              />
              {(['All', 'UI Clicks', 'Whooshes', 'Impacts', 'Transitions', 'Bells', 'Glitches'] as SfxCategoryFilter[]).map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSfxCategory(cat)}
                    className={`glow-btn px-2 py-1 text-[10px] font-medium rounded-md border whitespace-nowrap shrink-0 ${
                      sfxCategory === cat
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                        : 'bg-[#07090F] border-white/[0.07] text-slate-400 hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                )
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto studio-scroll p-3">
            <div
              className={viewModesByTab.sfx === 'grid' ? 'grid gap-2' : 'space-y-2'}
              style={
                viewModesByTab.sfx === 'grid'
                  ? { gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }
                  : undefined
              }
            >
              {FAMOUS_SFX_CATALOG.filter(
                (sfx) =>
                  (!favoritesOnlySections.sfx || isFavoriteItem('sfx', sfx.id)) &&
                  (sfxCategory === 'All' || sfx.category === sfxCategory) &&
                  (!sfxQuery ||
                    sfx.label.toLowerCase().includes(sfxQuery.toLowerCase()) ||
                    sfx.category.toLowerCase().includes(sfxQuery.toLowerCase()))
              ).map((sfx) => {
                const isPlaying = playingSfxId === sfx.id;
                if (viewModesByTab.sfx === 'grid') {
                  return (
                    <div
                      key={sfx.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-framecut-sfx', sfx.id);
                        e.dataTransfer.setData('application/x-framecut-kind-a', '1');
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({
                          kind: 'sfx',
                          id: sfx.id,
                          label: sfx.label,
                          category: sfx.category,
                          duration: sfx.duration,
                          description: sfx.description,
                        });
                      }}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({
                          kind: 'sfx',
                          id: sfx.id,
                          label: sfx.label,
                          category: sfx.category,
                          duration: sfx.duration,
                          description: sfx.description,
                        });
                      }}
                      title={`${sfx.label} — Double-click to preview in monitor or drag onto audio track`}
                      className={`glow-card group rounded-lg bg-[#141822] hover:bg-[#1B212F] border border-white/[0.06] cursor-grab active:cursor-grabbing flex flex-col justify-between ${
                        isCompactTile ? 'p-1.5 gap-1.5' : 'p-2.5 gap-2'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleSfxPreview(sfx)}
                          className={`rounded-md shrink-0 flex items-center justify-center border transition-colors ${
                            isPlaying
                              ? 'bg-emerald-500 text-black border-emerald-400'
                              : 'bg-[#07090F] text-emerald-400 border-white/[0.1] hover:border-emerald-400/50'
                          }`}
                          style={{
                            width: `${Math.round(clamp(binTileSize * 0.24, 24, 38))}px`,
                            height: `${Math.round(clamp(binTileSize * 0.24, 24, 38))}px`,
                          }}
                          title={isPlaying ? 'Stop preview' : 'Preview audio effect'}
                        >
                          {isPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 ml-0.5 fill-current" />}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <FavoriteStarButton
                            size="xs"
                            active={isFavoriteItem('sfx', sfx.id)}
                            onToggle={() => toggleFavoriteItem('sfx', sfx.id)}
                            label={sfx.label}
                          />
                          <button
                            type="button"
                            onClick={() => onAddSfxToTimeline?.(sfx.id)}
                            disabled={!hasRenderableClips}
                            className="glow-btn w-6 h-6 rounded bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 text-emerald-100 flex items-center justify-center shrink-0 disabled:opacity-40"
                            title="Add sound effect to audio track"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className={`${isCompactTile ? 'text-[10px]' : 'text-xs'} font-semibold text-slate-200 truncate`}>
                          {sfx.label}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate mt-0.5">
                          {isCompactTile ? formatShortTime(sfx.duration) : `${sfx.category} · ${formatShortTime(sfx.duration)}`}
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={sfx.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-framecut-sfx', sfx.id);
                      e.dataTransfer.setData('application/x-framecut-kind-a', '1');
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('button')) return;
                      onPreviewItem?.({
                        kind: 'sfx',
                        id: sfx.id,
                        label: sfx.label,
                        category: sfx.category,
                        duration: sfx.duration,
                        description: sfx.description,
                      });
                    }}
                    onDoubleClick={(e) => {
                      if ((e.target as HTMLElement).closest('button')) return;
                      onPreviewItem?.({
                        kind: 'sfx',
                        id: sfx.id,
                        label: sfx.label,
                        category: sfx.category,
                        duration: sfx.duration,
                        description: sfx.description,
                      });
                    }}
                    title={`${sfx.label} — Double-click to preview in monitor or drag onto audio track`}
                    style={{ padding: `${listPadPx + 1}px` }}
                    className="glow-card group flex items-center justify-between gap-2 rounded-lg bg-[#141822] hover:bg-[#1B212F] border border-white/[0.06] cursor-grab active:cursor-grabbing"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => handleToggleSfxPreview(sfx)}
                        style={{ width: `${listIconBoxPx}px`, height: `${listIconBoxPx}px` }}
                        className={`rounded-md shrink-0 flex items-center justify-center border transition-colors ${
                          isPlaying
                            ? 'bg-emerald-500 text-black border-emerald-400'
                            : 'bg-[#07090F] text-emerald-400 border-white/[0.1] hover:border-emerald-400/50'
                        }`}
                        title={isPlaying ? 'Stop preview' : 'Preview audio effect'}
                      >
                        {isPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 ml-0.5 fill-current" />}
                      </button>
                      <div className="min-w-0">
                        <div className={`${isLargeTile ? 'text-[13px]' : isCompactTile ? 'text-[11px]' : 'text-xs'} font-semibold text-slate-200 truncate`}>
                          {sfx.label}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {sfx.category} · {formatShortTime(sfx.duration)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <FavoriteStarButton
                        size="sm"
                        active={isFavoriteItem('sfx', sfx.id)}
                        onToggle={() => toggleFavoriteItem('sfx', sfx.id)}
                        label={sfx.label}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (onAddSfxToTimeline) {
                            onAddSfxToTimeline(sfx.id);
                          }
                        }}
                        disabled={!hasRenderableClips}
                        className="glow-btn px-2.5 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 text-[11px] font-semibold text-emerald-100 flex items-center gap-1 shrink-0 disabled:opacity-40"
                        title="Add sound effect to audio track"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'music' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-2.5 py-2 border-b border-white/[0.08] space-y-1.5">
            <BinViewControls
              viewMode={viewModesByTab.music}
              onChangeViewMode={(mode) => handleSetTabViewMode('music', mode)}
              tileSize={binTileSize}
              onChangeTileSize={handleSetBinTileSize}
              searchValue={musicQuery}
              onSearchChange={setMusicQuery}
              searchPlaceholder="Search audio..."
            />
            {/* Emotion Category Filter Tabs */}
            <div className="flex items-center gap-1 overflow-x-auto studio-scroll-thin pb-1">
              <FavoritesFilterButton
                active={favoritesOnlySections.music}
                count={countSectionFavorites('music')}
                onClick={() => toggleFavOnlySection('music')}
              />
              {(
                [
                  'All',
                  'Islamic',
                  'Horror',
                  'Dramatic',
                  'Vlog & Travel',
                  'Motivation',
                  'Psychology',
                ] as MusicCategoryFilter[]
              ).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setMusicCategory(cat)}
                  className={`glow-btn px-2 py-1 text-[10px] font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                    musicCategory === cat
                      ? 'bg-violet-600/30 border-violet-400/60 text-violet-200'
                      : 'bg-[#07090F] border-white/[0.07] text-slate-400 hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* Smart Feature Info Badge */}
            <div className="p-1.5 rounded-lg bg-violet-950/30 border border-violet-500/20 text-[10px] text-violet-300 flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3 h-3 text-violet-400 shrink-0" />
                <span className="truncate">Royalty-Free Procedural Synth</span>
              </div>
              <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 font-mono text-[9px] shrink-0 border border-violet-400/30">
                Auto-Ducking
              </span>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto studio-scroll p-3">
            <div
              className={viewModesByTab.music === 'grid' ? 'grid gap-2' : 'space-y-2.5'}
              style={
                viewModesByTab.music === 'grid'
                  ? { gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }
                  : undefined
              }
            >
            {FAMOUS_MUSIC_CATALOG.filter(
              (track) =>
                (!favoritesOnlySections.music || isFavoriteItem('music', track.id)) &&
                (musicCategory === 'All' || track.category === musicCategory) &&
                (!musicQuery ||
                  track.label.toLowerCase().includes(musicQuery.toLowerCase()) ||
                  track.category.toLowerCase().includes(musicQuery.toLowerCase()) ||
                  track.description.toLowerCase().includes(musicQuery.toLowerCase()) ||
                  track.tags?.some((t) => t.toLowerCase().includes(musicQuery.toLowerCase())))
            ).map((track) => {
              const isPlaying = playingMusicId === track.id;
              const selectedDuration = musicDurations[track.id] ?? track.defaultDuration;
              return viewModesByTab.music === 'grid' ? (
                <div
                  key={track.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      'application/x-framecut-music',
                      JSON.stringify({
                        id: track.id,
                        duration: selectedDuration === 0 ? undefined : selectedDuration,
                      })
                    );
                    e.dataTransfer.setData('application/x-framecut-kind-a', '1');
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    onPreviewItem?.({
                      kind: 'music',
                      id: track.id,
                      label: track.label,
                      category: track.category,
                      accent: track.accent,
                      duration: selectedDuration === 0 ? undefined : selectedDuration,
                      description: track.description,
                    });
                  }}
                  onDoubleClick={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    onPreviewItem?.({
                      kind: 'music',
                      id: track.id,
                      label: track.label,
                      category: track.category,
                      accent: track.accent,
                      duration: selectedDuration === 0 ? undefined : selectedDuration,
                      description: track.description,
                    });
                  }}
                  title={`${track.label} — Double-click to preview in monitor or drag onto audio track`}
                  className={`glow-card group flex flex-col justify-between rounded-lg bg-[#141822] hover:bg-[#1B212F] border border-white/[0.07] cursor-grab active:cursor-grabbing transition-all ${
                    isCompactTile ? 'p-1.5 gap-1.5' : 'p-2.5 gap-2'
                  }`}
                  style={{ borderTopWidth: '3px', borderTopColor: track.accent }}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleMusicPreview(track)}
                      style={{
                        width: `${Math.round(clamp(binTileSize * 0.24, 24, 38))}px`,
                        height: `${Math.round(clamp(binTileSize * 0.24, 24, 38))}px`,
                      }}
                      className={`rounded-md shrink-0 flex items-center justify-center border transition-colors ${
                        isPlaying
                          ? 'bg-violet-500 text-white border-violet-400 animate-pulse'
                          : 'bg-[#07090F] text-violet-400 border-white/[0.1] hover:border-violet-400/50'
                      }`}
                      title={isPlaying ? 'Stop music preview' : 'Preview track (45s)'}
                    >
                      {isPlaying ? (
                        <Square className="w-3 h-3 fill-current" />
                      ) : (
                        <Play className="w-3 h-3 ml-0.5 fill-current" />
                      )}
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <FavoriteStarButton
                        size="xs"
                        active={isFavoriteItem('music', track.id)}
                        onToggle={() => toggleFavoriteItem('music', track.id)}
                        label={track.label}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onAddMusicToTimeline?.(
                            track.id,
                            selectedDuration === 0 ? undefined : selectedDuration
                          )
                        }
                        className="glow-btn w-6 h-6 rounded bg-violet-500/25 hover:bg-violet-500/40 border border-violet-400/40 text-violet-100 flex items-center justify-center shrink-0"
                        title="Add BGM to timeline"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className={`${isCompactTile ? 'text-[10px]' : 'text-xs'} font-semibold text-slate-100 truncate`}>
                      {track.label}
                    </div>
                    {!isCompactTile && (
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">
                        {track.category}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  key={track.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      'application/x-framecut-music',
                      JSON.stringify({
                        id: track.id,
                        duration: selectedDuration === 0 ? undefined : selectedDuration,
                      })
                    );
                    e.dataTransfer.setData('application/x-framecut-kind-a', '1');
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    onPreviewItem?.({
                      kind: 'music',
                      id: track.id,
                      label: track.label,
                      category: track.category,
                      accent: track.accent,
                      duration: selectedDuration === 0 ? undefined : selectedDuration,
                      description: track.description,
                    });
                  }}
                  onDoubleClick={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    onPreviewItem?.({
                      kind: 'music',
                      id: track.id,
                      label: track.label,
                      category: track.category,
                      accent: track.accent,
                      duration: selectedDuration === 0 ? undefined : selectedDuration,
                      description: track.description,
                    });
                  }}
                  title={`${track.label} — Double-click to preview in monitor or drag onto audio track`}
                  className="glow-card group flex flex-col rounded-lg bg-[#141822] hover:bg-[#1B212F] border border-white/[0.07] cursor-grab active:cursor-grabbing transition-all"
                  style={{
                    padding: `${listPadPx + 2}px`,
                    borderLeftWidth: '3px',
                    borderLeftColor: track.accent,
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => handleToggleMusicPreview(track)}
                        style={{ width: `${listIconBoxPx}px`, height: `${listIconBoxPx}px` }}
                        className={`rounded-md shrink-0 flex items-center justify-center border mt-0.5 transition-colors ${
                          isPlaying
                            ? 'bg-violet-500 text-white border-violet-400 shadow-md shadow-violet-500/30 animate-pulse'
                            : 'bg-[#07090F] text-violet-400 border-white/[0.1] hover:border-violet-400/50'
                        }`}
                        title={isPlaying ? 'Stop music preview' : 'Preview track (45s)'}
                      >
                        {isPlaying ? (
                          <Square className="w-3 h-3 fill-current" />
                        ) : (
                          <Play className="w-3 h-3 ml-0.5 fill-current" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`${isLargeTile ? 'text-[13px]' : isCompactTile ? 'text-[11px]' : 'text-xs'} font-semibold text-slate-100`}>
                            {track.label}
                          </span>
                          <span
                            className="px-1.5 py-0.2 rounded text-[9px] font-medium border"
                            style={{
                              backgroundColor: `${track.accent}20`,
                              borderColor: `${track.accent}40`,
                              color: track.accent,
                            }}
                          >
                            {track.category}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 leading-tight mt-1 line-clamp-2">
                          {track.description}
                        </p>
                      </div>
                    </div>
                    <FavoriteStarButton
                      size="sm"
                      active={isFavoriteItem('music', track.id)}
                      onToggle={() => toggleFavoriteItem('music', track.id)}
                      label={track.label}
                    />
                  </div>

                  {/* Duration Selector & Add BGM Button */}
                  <div className="mt-2.5 pt-2 border-t border-white/[0.05] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-slate-400 shrink-0">Duration:</span>
                      <div className="flex items-center gap-0.5">
                        {[
                          { label: '30s', val: 30 },
                          { label: '60s', val: 60 },
                          { label: '2m', val: 120 },
                          { label: '5m', val: 300 },
                          { label: 'Fit', val: 0 },
                        ].map((d) => (
                          <button
                            key={d.label}
                            type="button"
                            onClick={() =>
                              setMusicDurations((prev) => ({ ...prev, [track.id]: d.val }))
                            }
                            className={`px-1.5 py-0.5 rounded text-[9px] font-medium border transition-colors ${
                              selectedDuration === d.val
                                ? 'bg-violet-500/30 border-violet-400/60 text-violet-200'
                                : 'bg-[#0B0E17] border-white/[0.06] text-slate-400 hover:text-white'
                            }`}
                            title={d.val === 0 ? 'Automatically match project/timeline duration' : `Generate ${d.label} loop`}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (onAddMusicToTimeline) {
                          onAddMusicToTimeline(
                            track.id,
                            selectedDuration === 0 ? undefined : selectedDuration
                          );
                        }
                      }}
                      className="glow-btn px-2.5 py-1 rounded bg-gradient-to-r from-violet-600/30 to-indigo-600/30 hover:from-violet-600/50 hover:to-indigo-600/50 border border-violet-400/40 text-[11px] font-semibold text-violet-100 flex items-center gap-1 shrink-0"
                      title="Add to Background Music track A2 with auto-ducking"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add BGM</span>
                    </button>
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        </div>
      )}

      {tab === 'transitions' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="p-2 border-b border-white/[0.08] overflow-x-auto studio-scroll-thin">
            <div className="flex items-center gap-1 p-0.5 bg-[#07090F] rounded-lg border border-white/[0.06] min-w-max">
              {(['effects', 'frames', 'masks', 'animations', 'transitions'] as FxSubTab[]).map((sub) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => setFxSubTab(sub)}
                  className={`glow-btn py-1 px-2.5 text-[10px] font-medium rounded-md border whitespace-nowrap capitalize ${
                    fxSubTab === sub
                      ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  {sub}
                </button>
              ))}
            </div>
          </div>

          <div className="px-2.5 py-2 border-b border-white/[0.08]">
            <BinViewControls
              viewMode={viewModesByTab.transitions}
              onChangeViewMode={(mode) => handleSetTabViewMode('transitions', mode)}
              tileSize={binTileSize}
              onChangeTileSize={handleSetBinTileSize}
              searchValue={
                fxSubTab === 'effects'
                  ? effectsQuery
                  : fxSubTab === 'frames'
                  ? framesQuery
                  : fxSubTab === 'masks'
                  ? masksQuery
                  : fxSubTab === 'animations'
                  ? animationsQuery
                  : transitionsQuery
              }
              onSearchChange={
                fxSubTab === 'effects'
                  ? setEffectsQuery
                  : fxSubTab === 'frames'
                  ? setFramesQuery
                  : fxSubTab === 'masks'
                  ? setMasksQuery
                  : fxSubTab === 'animations'
                  ? setAnimationsQuery
                  : setTransitionsQuery
              }
              searchPlaceholder={`Search ${fxSubTab}...`}
            />
          </div>

          <div className="flex-1 overflow-y-auto studio-scroll p-3 space-y-2.5">
            {fxSubTab === 'effects' && (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-200">
                      Famous Internet FX Library
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">
                      {effectCatalog.length - pendingEffects.length}/{effectCatalog.length}
                    </span>
                  </div>

                  {(onAutoProStyleImages || onAutoProStyleVideos) && (
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        disabled={timelineImageCount === 0 || !onAutoProStyleImages}
                        onClick={onAutoProStyleImages}
                        title="Apply varied pro animations, effects & motion to all timeline images (click again to cycle fresh mix)"
                        className="glow-btn h-6 px-1.5 rounded bg-gradient-to-r from-amber-500/20 to-rose-500/20 hover:from-amber-500/35 hover:to-rose-500/35 border border-amber-400/40 text-[10px] font-semibold text-amber-100 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
                      >
                        <ImageIcon className="w-2.5 h-2.5 text-amber-300 shrink-0" />
                        <span>All Images ({timelineImageCount})</span>
                      </button>
                      <button
                        type="button"
                        disabled={timelineVideoCount === 0 || !onAutoProStyleVideos}
                        onClick={onAutoProStyleVideos}
                        title="Apply varied pro animations, effects & smooth cuts to all timeline videos (click again to cycle fresh mix)"
                        className="glow-btn h-6 px-1.5 rounded bg-gradient-to-r from-fuchsia-500/20 to-sky-500/20 hover:from-fuchsia-500/35 hover:to-sky-500/35 border border-fuchsia-400/40 text-[10px] font-semibold text-fuchsia-100 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
                      >
                        <Film className="w-2.5 h-2.5 text-fuchsia-300 shrink-0" />
                        <span>All Videos ({timelineVideoCount})</span>
                      </button>
                    </div>
                  )}

                  {/* Interactive Category Filter Bar */}
                  <div className="flex items-center gap-1 overflow-x-auto studio-scroll-thin pb-0.5">
                    <FavoritesFilterButton
                      active={favoritesOnlySections.effects}
                      count={countSectionFavorites('effects')}
                      onClick={() => toggleFavOnlySection('effects')}
                    />
                    {(['All', 'Glow', 'Blur', 'Mosaic', 'Cinema', 'Glitch', 'Stylize'] as FxCategoryFilter[]).map(
                      (cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setFxCategory(cat)}
                          className={`glow-btn h-6 px-1.5 text-[10px] font-medium rounded border whitespace-nowrap shrink-0 ${
                            fxCategory === cat
                              ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                              : 'bg-[#07090F] border-white/[0.07] text-slate-400 hover:text-white'
                          }`}
                        >
                          {cat}
                        </button>
                      )
                    )}
                  </div>

                  {pendingEffects.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void onDownloadAllEffects()}
                      className="glow-btn w-full h-6.5 px-2 rounded-md bg-gradient-to-r from-blue-600/20 via-purple-500/15 to-cyan-500/20 border border-sky-400/35 text-[10.5px] font-medium text-sky-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Download className="w-3 h-3 text-sky-300" />
                      <span>Download All Famous FX ({pendingEffects.length})</span>
                    </button>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] text-slate-500">
                      {hasSelectedClip ? 'Apply or drag onto clip' : 'Select clip or download FX'}
                    </span>
                    {hasSelectedClip && (
                      <button
                        type="button"
                        onClick={() => onApplyVisualEffect('none')}
                        className="glow-btn h-5.5 px-1.5 rounded text-[10px] text-slate-400 hover:text-white border border-transparent whitespace-nowrap"
                      >
                        Reset FX
                      </button>
                    )}
                  </div>
                </div>

                <div
                  className={viewModesByTab.transitions === 'grid' ? 'grid gap-2 pt-0.5' : 'space-y-2 pt-0.5'}
                  style={
                    viewModesByTab.transitions === 'grid'
                      ? { gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }
                      : undefined
                  }
                >
                  {filteredEffects.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 col-span-full">
                      No matching effects found.
                    </div>
                  ) : (
                    filteredEffects.map((fx: VisualEffectInfo) => {
                      const storageKey = makeFxStorageKey(fx.id);
                      const isReady = Boolean(fx.builtIn || installedEffectSet.has(storageKey));

                      return (
                        <div
                          key={fx.id}
                          draggable={isReady}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onOpenProperties({ kind: 'fx', fxId: fx.id });
                          }}
                          onDragStart={(e) => {
                            if (!isReady) return;
                            e.dataTransfer.setData('application/x-framecut-fx', fx.id);
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            onPreviewItem?.({ kind: 'fx', fx });
                          }}
                          onDoubleClick={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            onPreviewItem?.({ kind: 'fx', fx });
                          }}
                          title="Double-click to preview FX · Right-click for strength & glow settings"
                          style={viewModesByTab.transitions === 'list' ? { padding: `${listPadPx + 1}px` } : undefined}
                          className={`glow-card rounded-lg bg-[#141822] border border-white/[0.06] ${
                            viewModesByTab.transitions === 'grid'
                              ? isCompactTile
                                ? 'p-1.5 flex flex-col justify-between gap-1.5'
                                : 'p-2 flex flex-col justify-between gap-2'
                              : 'space-y-2'
                          } ${
                            isReady ? 'cursor-grab active:cursor-grabbing' : ''
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <div
                              className="w-7 h-7 rounded-md shrink-0 flex items-center justify-center border border-white/[0.1]"
                              style={{
                                background: `radial-gradient(circle at 30% 30%, ${fx.accent}55, #090C14)`,
                                boxShadow: `0 0 12px ${fx.accent}33`,
                              }}
                            >
                              <Sparkles className="w-3.5 h-3.5" style={{ color: fx.accent }} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-slate-200 truncate flex items-center gap-1.5">
                                <span className="truncate">{fx.label}</span>
                                {!fx.builtIn && isReady && (
                                  <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                {fx.category} · {fx.description}
                              </div>
                            </div>
                            <FavoriteStarButton
                              size="xs"
                              active={isFavoriteItem('effects', fx.id)}
                              onToggle={() => toggleFavoriteItem('effects', fx.id)}
                              label={fx.label}
                            />
                          </div>

                          {isReady ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={!hasSelectedClip}
                                onClick={() => onApplyVisualEffect(fx.id)}
                                className="glow-btn flex-1 h-6 px-1.5 text-[10px] font-medium rounded bg-[#07090F] text-slate-200 hover:text-white border border-white/[0.08] disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap"
                                title="Apply directly onto selected clip"
                              >
                                Apply
                              </button>
                              {onAddFxAsLayer && fx.id !== 'none' && (
                                <button
                                  type="button"
                                  onClick={() => onAddFxAsLayer(fx.id)}
                                  className="glow-btn h-6 px-1.5 text-[10px] font-medium rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 shrink-0 whitespace-nowrap"
                                  title="Add as independent FX overlay track above videos"
                                >
                                  + Layer
                                </button>
                              )}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void onDownloadEffectItem(storageKey, fx.label)}
                              className="glow-btn w-full h-6 px-2 text-[10px] font-medium rounded bg-[#07090F] text-slate-200 hover:text-white border border-white/[0.1] flex items-center justify-center gap-1 whitespace-nowrap"
                            >
                              <Download className="w-2.5 h-2.5" />
                              <span>Download & Save</span>
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}

            {fxSubTab === 'frames' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-200 truncate">
                      Electro & Studio Frames
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <FavoritesFilterButton
                        active={favoritesOnlySections.frames}
                        count={countSectionFavorites('frames')}
                        onClick={() => toggleFavOnlySection('frames')}
                      />
                      <span className="text-[11px] font-mono text-slate-500">
                        {frameCatalog.length - pendingFrames.length}/{frameCatalog.length}
                      </span>
                    </div>
                  </div>

                  {pendingFrames.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void onDownloadAllFrames()}
                      className="glow-btn w-full h-6.5 px-2 rounded-md bg-gradient-to-r from-blue-600/20 via-purple-500/15 to-cyan-500/20 border border-sky-400/35 text-[10.5px] font-medium text-sky-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Download className="w-3 h-3 text-sky-300" />
                      <span>Download All Frames ({pendingFrames.length})</span>
                    </button>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      {hasSelectedClip ? 'Apply frame overlay' : 'Select a video/image clip'}
                    </span>
                    {hasSelectedClip && (
                      <button
                        type="button"
                        onClick={() => onApplyFramePreset('none')}
                        className="glow-btn px-2 py-0.5 rounded text-[11px] text-slate-400 hover:text-white border border-transparent"
                      >
                        Remove Frame
                      </button>
                    )}
                  </div>
                </div>

                <div
                  className={viewModesByTab.transitions === 'grid' ? 'grid gap-2 pt-0.5' : 'space-y-2 pt-0.5'}
                  style={
                    viewModesByTab.transitions === 'grid'
                      ? { gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }
                      : undefined
                  }
                >
                  {filteredFrames.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 col-span-full">
                      No matching frames found.
                    </div>
                  ) : (
                    filteredFrames.map((frame: FramePresetInfo) => {
                      const storageKey = makeFrameStorageKey(frame.id);
                      const isReady = Boolean(frame.builtIn || installedEffectSet.has(storageKey));

                      return (
                        <div
                          key={frame.id}
                          draggable={isReady}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onOpenProperties({ kind: 'frame', frameId: frame.id });
                          }}
                          onDragStart={(e) => {
                            if (!isReady) return;
                            e.dataTransfer.setData('application/x-framecut-frame', frame.id);
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            onPreviewItem?.({ kind: 'frame', frame });
                          }}
                          onDoubleClick={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            onPreviewItem?.({ kind: 'frame', frame });
                          }}
                          title="Double-click to preview frame · Right-click for thickness & color settings"
                          style={viewModesByTab.transitions === 'list' ? { padding: `${listPadPx + 1}px` } : undefined}
                          className={`glow-card rounded-lg bg-[#141822] border border-white/[0.06] ${
                            viewModesByTab.transitions === 'grid'
                              ? isCompactTile
                                ? 'p-1.5 flex flex-col justify-between gap-1.5'
                                : 'p-2 flex flex-col justify-between gap-2'
                              : 'space-y-2'
                          } ${
                            isReady ? 'cursor-grab active:cursor-grabbing' : ''
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <div
                              className="w-7 h-7 rounded-md shrink-0 flex items-center justify-center border border-white/[0.1]"
                              style={{
                                background: `radial-gradient(circle at 30% 30%, ${frame.accent}55, #090C14)`,
                              }}
                            >
                              <Frame className="w-3.5 h-3.5" style={{ color: frame.accent }} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-slate-200 truncate flex items-center gap-1.5">
                                <span className="truncate">{frame.label}</span>
                                {!frame.builtIn && isReady && (
                                  <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                {frame.description}
                              </div>
                            </div>
                            <FavoriteStarButton
                              size="xs"
                              active={isFavoriteItem('frames', frame.id)}
                              onToggle={() => toggleFavoriteItem('frames', frame.id)}
                              label={frame.label}
                            />
                          </div>

                          {isReady ? (
                            <button
                              type="button"
                              disabled={!hasSelectedClip}
                              onClick={() => onApplyFramePreset(frame.id)}
                              className="glow-btn w-full py-1.5 px-2.5 text-[11px] font-medium rounded bg-[#07090F] text-slate-200 hover:text-white border border-white/[0.08] disabled:opacity-40 disabled:pointer-events-none"
                            >
                              Apply Frame
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void onDownloadEffectItem(storageKey, frame.label)}
                              className="glow-btn w-full py-1.5 px-2.5 text-[11px] font-medium rounded bg-[#07090F] text-slate-200 hover:text-white border border-white/[0.1] flex items-center justify-center gap-1.5"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download & Save</span>
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}

            {fxSubTab === 'masks' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-200 truncate">
                      Video Masks & Custom PNG
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <FavoritesFilterButton
                        active={favoritesOnlySections.masks}
                        count={countSectionFavorites('masks')}
                        onClick={() => toggleFavOnlySection('masks')}
                      />
                      <button
                        type="button"
                        onClick={onOpenCustomMaskModal}
                        className="glow-btn px-2.5 py-1 rounded-md text-[11px] font-medium text-sky-200 bg-sky-500/15 border border-sky-400/35 hover:bg-sky-500/25 flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Custom PNG</span>
                      </button>
                    </div>
                  </div>

                  {pendingMasks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void onDownloadAllMasks()}
                      className="glow-btn w-full h-6.5 px-2 rounded-md bg-gradient-to-r from-blue-600/20 via-purple-500/15 to-cyan-500/20 border border-sky-400/35 text-[10.5px] font-medium text-sky-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Download className="w-3 h-3 text-sky-300" />
                      <span>Download All Masks ({pendingMasks.length})</span>
                    </button>
                  )}
                </div>

                <div
                  className={viewModesByTab.transitions === 'grid' ? 'grid gap-2 pt-0.5' : 'space-y-2 pt-0.5'}
                  style={
                    viewModesByTab.transitions === 'grid'
                      ? { gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }
                      : undefined
                  }
                >
                  {customMasks.length > 0 && (
                    <div className="space-y-1.5 pb-2 border-b border-white/[0.08] col-span-full">
                      <span className="text-[11px] font-medium text-sky-300">Your Custom PNG Masks</span>
                      {customMasks.map((cm) => (
                        <div
                          key={cm.id}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData('application/x-framecut-custom-mask', cm.id);
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          title={`${cm.name} — Drag directly onto any visual clip`}
                          className="glow-card flex items-center justify-between p-2 rounded-lg bg-[#141822] border border-white/[0.06] cursor-grab active:cursor-grabbing"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-6 h-6 rounded bg-[#07090F] border border-white/[0.1] overflow-hidden flex items-center justify-center shrink-0">
                              <img src={cm.dataUrl} alt={cm.name} className="w-full h-full object-contain" />
                            </div>
                            <span className="text-xs text-slate-200 truncate">{cm.name}</span>
                          </div>
                          <button
                            type="button"
                            disabled={!hasSelectedClip}
                            onClick={() => onApplyCustomMask(cm)}
                            className="glow-btn px-2 py-1 rounded text-[11px] font-medium bg-sky-500/20 text-sky-100 border border-sky-400/40 disabled:opacity-40"
                          >
                            Apply
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {filteredMasks.map((mask: MaskPresetInfo) => {
                    const storageKey = makeMaskStorageKey(mask.id);
                    const isReady = Boolean(mask.builtIn || installedEffectSet.has(storageKey));

                    return (
                      <div
                        key={mask.id}
                        draggable={isReady}
                        onDragStart={(e) => {
                          if (!isReady) return;
                          e.dataTransfer.setData('application/x-framecut-mask', mask.id);
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('button')) return;
                          onPreviewItem?.({ kind: 'mask', mask });
                        }}
                        onDoubleClick={(e) => {
                          if ((e.target as HTMLElement).closest('button')) return;
                          onPreviewItem?.({ kind: 'mask', mask });
                        }}
                        title={isReady ? `${mask.label} — Double-click to preview or drag onto any clip` : mask.label}
                        className={`glow-card p-2.5 rounded-lg bg-[#141822] border border-white/[0.06] space-y-2 ${
                          isReady ? 'cursor-grab active:cursor-grabbing' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-slate-200 truncate">{mask.label}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5 truncate">{mask.description}</div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <FavoriteStarButton
                              size="xs"
                              active={isFavoriteItem('masks', mask.id)}
                              onToggle={() => toggleFavoriteItem('masks', mask.id)}
                              label={mask.label}
                            />
                            {isReady ? (
                              <button
                                type="button"
                                disabled={!hasSelectedClip}
                                onClick={() => onApplyMaskPreset(mask.id)}
                                className="glow-btn px-2.5 py-1 rounded text-[11px] font-medium bg-purple-500/20 text-purple-200 border border-purple-400/40 disabled:opacity-40"
                              >
                                Apply
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void onDownloadEffectItem(storageKey, mask.label)}
                                className="glow-btn px-2.5 py-1 rounded text-[11px] font-medium bg-[#07090F] text-slate-200 border border-white/[0.1] flex items-center gap-1"
                              >
                                <Download className="w-3 h-3" />
                                <span>Download</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {fxSubTab === 'animations' && (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-200">
                      Clip Intro & Outro Animations
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">
                      {ANIMATION_PRESETS.length} presets
                    </span>
                  </div>

                  {(onAutoProStyleImages || onAutoProStyleVideos) && (
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        disabled={timelineImageCount === 0 || !onAutoProStyleImages}
                        onClick={onAutoProStyleImages}
                        title="Apply varied pro animations, effects & motion to all timeline images (click again to cycle fresh mix)"
                        className="glow-btn h-6 px-1.5 rounded bg-gradient-to-r from-amber-500/20 to-rose-500/20 hover:from-amber-500/35 hover:to-rose-500/35 border border-amber-400/40 text-[10px] font-semibold text-amber-100 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
                      >
                        <ImageIcon className="w-2.5 h-2.5 text-amber-300 shrink-0" />
                        <span>All Images ({timelineImageCount})</span>
                      </button>
                      <button
                        type="button"
                        disabled={timelineVideoCount === 0 || !onAutoProStyleVideos}
                        onClick={onAutoProStyleVideos}
                        title="Apply varied pro animations, effects & smooth cuts to all timeline videos (click again to cycle fresh mix)"
                        className="glow-btn h-6 px-1.5 rounded bg-gradient-to-r from-fuchsia-500/20 to-sky-500/20 hover:from-fuchsia-500/35 hover:to-sky-500/35 border border-fuchsia-400/40 text-[10px] font-semibold text-fuchsia-100 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
                      >
                        <Film className="w-2.5 h-2.5 text-fuchsia-300 shrink-0" />
                        <span>All Videos ({timelineVideoCount})</span>
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-1 overflow-x-auto studio-scroll-thin pb-0.5">
                    <FavoritesFilterButton
                      active={favoritesOnlySections.animations}
                      count={countSectionFavorites('animations')}
                      onClick={() => toggleFavOnlySection('animations')}
                    />
                    {(['All', 'In', 'Out', 'Combo'] as AnimCategoryFilter[]).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setAnimCategory(cat)}
                        className={`glow-btn h-6 px-1.5 text-[10px] font-medium rounded border whitespace-nowrap shrink-0 ${
                          animCategory === cat
                            ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                            : 'bg-[#07090F] border-white/[0.07] text-slate-400 hover:text-white'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  className={viewModesByTab.transitions === 'grid' ? 'grid gap-2 pt-0.5' : 'space-y-2 pt-0.5'}
                  style={
                    viewModesByTab.transitions === 'grid'
                      ? { gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }
                      : undefined
                  }
                >
                  {ANIMATION_PRESETS.filter(
                    (anim) =>
                      (!favoritesOnlySections.animations || isFavoriteItem('animations', anim.id)) &&
                      (animCategory === 'All' || anim.category === animCategory) &&
                      (!animationsQuery ||
                        anim.label.toLowerCase().includes(animationsQuery.toLowerCase()) ||
                        anim.description.toLowerCase().includes(animationsQuery.toLowerCase()))
                  ).map((anim: AnimationPresetInfo) => (
                    <div
                      key={anim.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-framecut-animation', anim.id);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'animation', animation: anim });
                      }}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'animation', animation: anim });
                      }}
                      title={`${anim.label} — Double-click to preview or drag onto any clip`}
                      style={viewModesByTab.transitions === 'list' ? { padding: `${listPadPx + 1}px` } : undefined}
                      className={`glow-card rounded-lg bg-[#141822] border border-white/[0.06] cursor-grab active:cursor-grabbing ${
                        viewModesByTab.transitions === 'grid'
                          ? 'p-2 flex flex-col justify-between gap-2'
                          : 'flex items-center justify-between gap-2'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-200 truncate">{anim.label}</div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {anim.category} · {anim.description}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <FavoriteStarButton
                          size="xs"
                          active={isFavoriteItem('animations', anim.id)}
                          onToggle={() => toggleFavoriteItem('animations', anim.id)}
                          label={anim.label}
                        />
                        <button
                          type="button"
                          disabled={!hasSelectedClip}
                          onClick={() => onApplyAnimationPreset(anim.id, anim.category)}
                          className="glow-btn h-6 px-1.5 rounded text-[10px] font-medium bg-sky-500/20 text-sky-100 border border-sky-400/40 disabled:opacity-40 shrink-0 whitespace-nowrap"
                          title="Apply directly onto selected clip"
                        >
                          Apply
                        </button>
                        {onAddAnimationAsLayer && anim.id !== 'none' && (
                          <button
                            type="button"
                            onClick={() => onAddAnimationAsLayer(anim.id, anim.category)}
                            className="glow-btn h-6 px-1.5 rounded text-[10px] font-medium bg-fuchsia-500/15 hover:bg-fuchsia-500/25 text-fuchsia-200 border border-fuchsia-400/35 shrink-0 whitespace-nowrap"
                            title="Add as independent animation overlay track above videos"
                          >
                            + Layer
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {fxSubTab === 'transitions' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-200 truncate">
                      Seam Transitions
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <FavoritesFilterButton
                        active={favoritesOnlySections.transitions}
                        count={countSectionFavorites('transitions')}
                        onClick={() => toggleFavOnlySection('transitions')}
                      />
                      <span className="text-[11px] font-mono text-slate-500">
                        {TRANSITIONS_CATALOG.length - pendingTransitions.length}/{TRANSITIONS_CATALOG.length}
                      </span>
                    </div>
                  </div>

                  {pendingTransitions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void onDownloadAllTransitions()}
                      className="glow-btn w-full h-6.5 px-2 rounded-md bg-teal-500/12 hover:bg-teal-500/20 border border-teal-400/35 text-[10.5px] font-medium text-teal-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Download className="w-3 h-3 text-teal-300" />
                      <span>Download All ({pendingTransitions.length})</span>
                    </button>
                  )}
                </div>

                <div
                  className={viewModesByTab.transitions === 'grid' ? 'grid gap-2 pt-0.5' : 'space-y-2 pt-0.5'}
                  style={
                    viewModesByTab.transitions === 'grid'
                      ? { gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }
                      : undefined
                  }
                >
                  {filteredTransitions.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 col-span-full">
                      No matching transitions found.
                    </div>
                  ) : (
                    filteredTransitions.map((preset) => {
                      const isReady = Boolean(preset.builtIn || installedTransitions.has(preset.id));

                      return (
                        <div
                          key={preset.id}
                          draggable={isReady}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onOpenProperties({ kind: 'transition', transitionId: preset.id });
                          }}
                          onDragStart={(e) => {
                            if (!isReady) return;
                            e.dataTransfer.setData('application/x-framecut-transition', preset.id);
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            onPreviewItem?.({ kind: 'transition', transition: preset });
                          }}
                          onDoubleClick={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            onPreviewItem?.({ kind: 'transition', transition: preset });
                          }}
                          title="Double-click to preview · Click + to add or drag onto seam (Right-click for settings)"
                          className={`glow-card p-2 rounded-lg bg-[#141822] border border-white/[0.06] space-y-1.5 ${
                            isReady ? 'cursor-grab active:cursor-grabbing' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-slate-200 truncate flex items-center gap-1.5">
                                <span className="truncate">{preset.label}</span>
                                {!preset.builtIn && isReady && (
                                  <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                {preset.category} · {preset.description}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <FavoriteStarButton
                                size="xs"
                                active={isFavoriteItem('transitions', preset.id)}
                                onToggle={() => toggleFavoriteItem('transitions', preset.id)}
                                label={preset.label}
                              />
                              {isReady && (
                                <button
                                  type="button"
                                  disabled={!hasRenderableClips}
                                  onClick={() =>
                                    onQuickAddTransition
                                      ? onQuickAddTransition(preset.id, preset.defaultDuration)
                                      : onApplyTransition(preset.id, 'in', preset.defaultDuration)
                                  }
                                  title="Auto-add transition to timeline (+)"
                                  className="glow-btn h-6 shrink-0 flex items-center gap-0.5 px-1.5 rounded bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/45 text-[10px] font-semibold text-sky-100 disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap"
                                >
                                  <Plus className="w-2.5 h-2.5" />
                                  <span>Add</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {isReady ? (
                            <div className="grid grid-cols-3 gap-1">
                              <button
                                type="button"
                                disabled={!hasSelectedClip}
                                onClick={() =>
                                  onApplyTransition(preset.id, 'in', preset.defaultDuration)
                                }
                                className="glow-btn h-6 px-1 text-[10px] font-medium rounded bg-[#07090F] text-slate-300 hover:text-white border border-white/[0.08] disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap"
                              >
                                In
                              </button>
                              <button
                                type="button"
                                disabled={!hasSelectedClip}
                                onClick={() =>
                                  onApplyTransition(preset.id, 'out', preset.defaultDuration)
                                }
                                className="glow-btn h-6 px-1 text-[10px] font-medium rounded bg-[#07090F] text-slate-300 hover:text-white border border-white/[0.08] disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap"
                              >
                                Out
                              </button>
                              <button
                                type="button"
                                disabled={!hasRenderableClips}
                                onClick={() =>
                                  onApplyTransitionToAll?.(preset.id, preset.defaultDuration)
                                }
                                title="Apply this transition between all clips on timeline"
                                className="glow-btn h-6 px-1 text-[10px] font-medium rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 hover:text-white border border-sky-400/30 disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap"
                              >
                                Apply All
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void onDownloadTransition(preset)}
                              className="glow-btn w-full h-6 px-2 text-[10px] font-medium rounded bg-[#07090F] text-slate-200 hover:text-white border border-white/[0.1] flex items-center justify-center gap-1 whitespace-nowrap"
                            >
                              <Download className="w-2.5 h-2.5" />
                              <span>Download & Save</span>
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'backdrops' && (() => {
        const motionNeedle = motionQuery.trim().toLowerCase();
        const filteredMotionAssets = motionAssets.filter((a) => {
          if (favoritesOnlySections.backdrops && !isFavoriteItem('backdrops', a.id)) return false;
          if (!motionNeedle) return true;
          return a.name.toLowerCase().includes(motionNeedle);
        });
        return (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="px-2.5 py-2 border-b border-white/[0.08]">
              <BinViewControls
                viewMode={viewModesByTab.backdrops}
                onChangeViewMode={(mode) => handleSetTabViewMode('backdrops', mode)}
                tileSize={binTileSize}
                onChangeTileSize={handleSetBinTileSize}
                searchValue={motionQuery}
                onSearchChange={setMotionQuery}
                searchPlaceholder="Search backdrops..."
                trailing={
                  <FavoritesFilterButton
                    compact
                    active={favoritesOnlySections.backdrops}
                    count={countSectionFavorites('backdrops')}
                    onClick={() => toggleFavOnlySection('backdrops')}
                  />
                }
              />
            </div>

            <div className="flex-1 overflow-y-auto studio-scroll p-3 space-y-2">
              <p className="text-xs text-slate-400 pb-1">
                Procedural GPU motion backgrounds for fast intro cards and loops.
              </p>
              {filteredMotionAssets.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No matching motion backdrops found.
                </div>
              ) : viewModesByTab.backdrops === 'grid' ? (
                <div
                  className="grid gap-2"
                  style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${binTileSize}px, 1fr))` }}
                >
                  {filteredMotionAssets.map((asset) => (
                    <div
                      key={asset.id}
                      draggable
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenProperties({ kind: 'asset', assetId: asset.id });
                      }}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-framecut-asset', asset.id);
                        e.dataTransfer.setData('application/x-framecut-kind-v', '1');
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'asset', asset });
                      }}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'asset', asset });
                      }}
                      title="Double-click to preview · Right-click for duration & look settings"
                      className="glow-card group rounded-lg bg-[#141822] hover:bg-[#1B212F] border border-white/[0.06] cursor-grab overflow-hidden flex flex-col"
                    >
                      <div
                        className="relative aspect-video w-full border-b border-white/[0.06] flex items-center justify-center"
                        style={{
                          background:
                            asset.motionVariant === 'amber-horizon'
                              ? 'linear-gradient(135deg, #0F172A, #92400E, #F59E0B)'
                              : asset.motionVariant === 'kinetic-grid'
                              ? 'radial-gradient(circle, rgba(59,130,246,0.45), #090D14)'
                              : 'linear-gradient(135deg, #0B1120, #1D4ED8, #0F172A)',
                        }}
                      >
                        <Sparkles className="w-4 h-4 text-white/85" />
                        <FavoriteStarButton
                          size="xs"
                          active={isFavoriteItem('backdrops', asset.id)}
                          onToggle={() => toggleFavoriteItem('backdrops', asset.id)}
                          label={asset.name}
                          className="absolute top-1.5 right-8"
                        />
                        <button
                          type="button"
                          onClick={() => onAddAssetToTimeline(asset)}
                          className="glow-btn absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-black/65 text-slate-200 hover:text-white border border-white/[0.15] flex items-center justify-center"
                          title="Add motion backdrop"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <span className="pointer-events-none absolute bottom-1 left-1.5 text-[9.5px] font-mono text-white/85">
                          {formatShortTime(asset.duration)}
                        </span>
                      </div>
                      <div className={`${isCompactTile ? 'p-1.5' : 'p-2'} min-w-0`}>
                        <div className={`${isCompactTile ? 'text-[10px]' : 'text-[11px]'} font-medium text-slate-200 truncate`}>
                          {asset.name}
                        </div>
                        {!isCompactTile && (
                          <div className="text-[10px] text-slate-500">Motion</div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredMotionAssets.map((asset) => (
                    <div
                      key={asset.id}
                      draggable
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenProperties({ kind: 'asset', assetId: asset.id });
                      }}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-framecut-asset', asset.id);
                        e.dataTransfer.setData('application/x-framecut-kind-v', '1');
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'asset', asset });
                      }}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        onPreviewItem?.({ kind: 'asset', asset });
                      }}
                      title="Double-click to preview · Right-click for duration & look settings"
                      style={{ padding: `${listPadPx}px` }}
                      className="glow-card group flex items-center gap-2.5 rounded-lg bg-[#141822] hover:bg-[#1B212F] border border-white/[0.06] cursor-grab"
                    >
                      <div
                        style={{ width: `${listThumbW}px`, height: `${listThumbH}px` }}
                        className="rounded shrink-0 border border-white/[0.08] flex items-center justify-center"
                        data-variant={asset.motionVariant}
                      >
                        <div
                          className="w-full h-full rounded flex items-center justify-center"
                          style={{
                            background:
                              asset.motionVariant === 'amber-horizon'
                                ? 'linear-gradient(135deg, #0F172A, #92400E, #F59E0B)'
                                : asset.motionVariant === 'kinetic-grid'
                                ? 'radial-gradient(circle, rgba(59,130,246,0.45), #090D14)'
                                : 'linear-gradient(135deg, #0B1120, #1D4ED8, #0F172A)',
                          }}
                        >
                          <Sparkles className="w-3.5 h-3.5 text-white/80" />
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className={`${isLargeTile ? 'text-[13px]' : isCompactTile ? 'text-[11px]' : 'text-xs'} font-medium text-slate-200 truncate`}>
                          {asset.name}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          Motion · {formatShortTime(asset.duration)}
                        </div>
                      </div>
                      <FavoriteStarButton
                        size="sm"
                        active={isFavoriteItem('backdrops', asset.id)}
                        onToggle={() => toggleFavoriteItem('backdrops', asset.id)}
                        label={asset.name}
                      />
                      <button
                        type="button"
                        onClick={() => onAddAssetToTimeline(asset)}
                        className="glow-btn w-7 h-7 rounded-md bg-white/[0.06] text-slate-300 hover:text-white border border-transparent flex items-center justify-center shrink-0"
                        title="Add motion backdrop"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </aside>
  );
}
