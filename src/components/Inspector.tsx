import { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeftRight,
  Captions,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  Crop,
  Crosshair,
  Diamond,
  Download,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  Image as ImageIcon,
  Layers,
  PenTool,
  Plus,
  RotateCcw,
  Search,
  Smile,
  Snowflake,
  Sparkles,
  Trash2,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import {
  ANIMATION_PRESETS,
  ASPECT_RATIO_DIMENSIONS,
  AspectRatio,
  AUDIO_EQ_PRESETS,
  AudioEqPresetId,
  AUDIO_WAVE_STYLE_OPTIONS,
  AudioWaveStyle,
  buildFamousKeyframePresetPatch,
  buildPanZoomClipPatch,
  BUILTIN_FONT_FAMILIES,
  CAPTION_STYLE_PRESETS,
  CaptionActiveMode,
  CaptionLineMode,
  CaptionPositionPreset,
  buildVisualEffectClipPatch,
  CaptionStylePreset,
  ClipAnimationPreset,
  ClipKeyframe,
  ClipLabelColor,
  CustomFont,
  CustomMaskItem,
  FAMOUS_KEYFRAME_PRESETS,
  FamousKeyframePresetId,
  FILTER_PRESET_VALUES,
  FilterPreset,
  FRAME_PRESETS,
  FramePreset,
  GLOW_COLOR_SWATCHES,
  isAudioTrack,
  KenBurnsPreset,
  KEYFRAME_EASING_OPTIONS,
  KeyframeEasing,
  LOWER_THIRD_PRESET_STYLE_SPECS,
  LOWER_THIRD_STYLE_OPTIONS,
  LowerThirdBadgeIcon,
  LowerThirdVariant,
  MASK_PRESETS,
  MaskShape,
  MediaAsset,
  OUTLINE_EFFECT_PRESETS,
  OutlineEffectPreset,
  SOCIAL_PLATFORM_CATALOG,
  SocialPlatformId,
  SPEED_RAMP_PRESETS,
  SpeedRampPresetId,
  TextAnimation,
  TextConfig,
  TextFontFamily,
  TimelineClip,
  TransitionType,
  VISUAL_EFFECT_PRESETS,
  VisualEffectPreset,
} from '../types/editor';
import { applyCaptionPresetToTextConfig, getYForCaptionPosition } from '../utils/captions';
import { BlendSplicePanel } from './BlendSplicePanel';
import {
  makeAnimationStorageKey,
  makeFrameStorageKey,
  makeFxStorageKey,
  makeMaskStorageKey,
} from '../utils/effectsStorage';
import { detectTextLanguage, ensureScriptFontLoaded } from '../utils/languageSupport';
import { downloadCustomMaskPng } from '../utils/maskStorage';
import {
  CutoutModelMode,
  CutoutStatusInfo,
  ensureMediaPipeVideoSegmenter,
  getCutoutStatus,
  subscribeCutoutUpdates,
} from '../utils/aiCutoutEngine';
import { TRANSITIONS_CATALOG } from '../utils/transitionsStorage';
import { clamp, formatShortTime, uid } from '../utils/time';

interface InspectorProps {
  projectName: string;
  onChangeProjectName: (name: string) => void;
  aspectRatio: AspectRatio;
  onChangeAspectRatio: (ratio: AspectRatio) => void;
  fps: 24 | 30 | 60;
  onChangeFps: (fps: 24 | 30 | 60) => void;
  totalDuration: number;
  clipCount: number;
  currentTime: number;
  onSeek: (time: number) => void;
  selectedClips: TimelineClip[];
  selectedAsset: MediaAsset | null;
  customFonts: CustomFont[];
  customMasks: CustomMaskItem[];
  downloadedTransitionIds: TransitionType[];
  downloadedEffectKeys: string[];
  onImportFonts: (files: FileList) => Promise<CustomFont | null>;
  onOpenAutoFonts: () => void;
  onOpenCustomMaskModal: () => void;
  onApplyCustomMask: (mask: CustomMaskItem) => void;
  onUpdateClip: (id: string, patch: Partial<TimelineClip>, recordHistory?: boolean) => void;
  onBatchUpdateSelected: (patch: Partial<TimelineClip>, recordHistory?: boolean) => void;
  onApplyCaptionStyleToAll?: (config: TextConfig) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onClearSelection: () => void;
  adjacentPrevClip?: TimelineClip | null;
  adjacentNextClip?: TimelineClip | null;
  onApplySeamTransition?: (
    prevClipId: string,
    nextClipId: string,
    transitionType: TransitionType,
    duration: number
  ) => void;
  onApplyTransitionToAll?: (transitionType: TransitionType, duration: number) => void;
  onApplyBgFillToAll?: (
    patch: Pick<TimelineClip, 'mediaFitMode' | 'bgFillMode' | 'bgBlurStrength' | 'bgColor'>
  ) => void;
  onAutoFocusClip?: (clipId: string) => void;
  onAutoFocusAllClips?: () => void;
  onApplySpeedRamp?: (clipId: string, presetId: SpeedRampPresetId) => void;
  onFreezeFrame?: () => void;
  onCopyClipStyle?: (clipId: string) => void;
  onPasteClipStyle?: () => void;
  hasCopiedStyle?: boolean;
  onAutoEnhanceColor?: (clipId: string) => void;
  onNormalizeAudio?: (clipIds: string[]) => void;
  onGroupSelected?: () => void;
  onUngroupSelected?: () => void;
  onCreateCompound?: () => void;
  onDecomposeCompound?: () => void;
  onSaveCompoundToBin?: () => void;
  onSetBatchDuration?: (durationSeconds: number, rippleSequence?: boolean) => void;
  externalToolFocus?: { query: string; nonce: number } | null;
  canvasEditMode?: 'transform' | 'crop' | 'freehand';
  onChangeCanvasEditMode?: (mode: 'transform' | 'crop' | 'freehand') => void;
  timelineImageCount?: number;
  timelineVideoCount?: number;
  onAutoProStyleImages?: () => void;
  onAutoProStyleVideos?: () => void;
  width?: number;
}

const ASPECT_OPTIONS: AspectRatio[] = ['16:9', '9:16', '1:1', '4:5'];
const TEXT_COLORS = ['#FFFFFF', '#F8FAFC', '#FDE68A', '#93C5FD', '#FCA5A5', '#111827'];

function InspectorSearchInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative">
      <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full pl-7 pr-6 py-1 text-[11px] text-slate-100 bg-[#07090F] border border-white/[0.09] rounded-md focus:outline-none focus:border-sky-400 placeholder:text-slate-500"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="glow-btn absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white border border-transparent"
          title="Clear search"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

function StageAlignStrip({
  onAlign,
  onResetScale,
}: {
  onAlign: (patch: { x?: number; y?: number }) => void;
  onResetScale?: () => void;
}) {
  return (
    <div className="p-2 rounded-lg bg-[#090C13] border border-white/[0.08] space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-medium text-slate-300">Quick Stage Align</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onAlign({ x: 0, y: 0 })}
            className="glow-btn px-1.5 py-0.5 rounded text-[9.5px] font-medium bg-[#141A26] hover:bg-sky-500/20 text-sky-200 border border-sky-400/25"
            title="Center horizontally and vertically (0, 0)"
          >
            Center
          </button>
          {onResetScale && (
            <button
              type="button"
              onClick={onResetScale}
              className="glow-btn px-1.5 py-0.5 rounded text-[9.5px] font-medium bg-[#141A26] hover:bg-white/[0.1] text-slate-300 border border-white/[0.08]"
              title="Reset scale to 100%"
            >
              100%
            </button>
          )}
        </div>
      </div>
      <div className="grid grid-cols-6 gap-1">
        {(
          [
            { label: 'L', title: 'Align Left (X: -32%)', patch: { x: -32 } },
            { label: 'CH', title: 'Center Horizontal (X: 0%)', patch: { x: 0 } },
            { label: 'R', title: 'Align Right (X: +32%)', patch: { x: 32 } },
            { label: 'T', title: 'Align Top (Y: -32%)', patch: { y: -32 } },
            { label: 'MV', title: 'Middle Vertical (Y: 0%)', patch: { y: 0 } },
            { label: 'B', title: 'Align Bottom (Y: +32%)', patch: { y: 32 } },
          ] as const
        ).map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => onAlign(item.patch)}
            title={item.title}
            className="glow-btn h-6 rounded text-[10px] font-mono font-semibold bg-[#121620] hover:bg-sky-500/20 text-slate-300 hover:text-white border border-white/[0.08]"
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  allowDirectInput = false,
  inputMin,
  inputMax,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  allowDirectInput?: boolean;
  inputMin?: number;
  inputMax?: number;
  onChange: (val: number) => void;
}) {
  const sliderVal = clamp(value, min, max);
  const effectiveMin = inputMin ?? min;
  const effectiveMax = inputMax ?? max;
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const formattedValue = step < 1 ? String(Number(value.toFixed(2))) : String(Math.round(value));

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs gap-2">
        <span className="text-slate-400">{label}</span>
        {allowDirectInput ? (
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={effectiveMin}
              max={effectiveMax}
              step={step}
              value={isEditing ? draft : formattedValue}
              onFocus={(e) => {
                setIsEditing(true);
                setDraft(formattedValue);
                e.currentTarget.select();
              }}
              onChange={(e) => {
                const raw = e.target.value;
                setDraft(raw);
                const parsed = parseFloat(raw);
                if (Number.isFinite(parsed) && parsed >= effectiveMin) {
                  onChange(clamp(parsed, effectiveMin, effectiveMax));
                }
              }}
              onBlur={() => {
                const parsed = parseFloat(draft);
                if (Number.isFinite(parsed)) {
                  onChange(clamp(parsed, effectiveMin, effectiveMax));
                }
                setIsEditing(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  setIsEditing(false);
                  e.currentTarget.blur();
                }
              }}
              className="w-16 px-1.5 py-0.5 text-right text-xs font-mono text-slate-100 bg-[#07090F] border border-white/[0.12] rounded focus:outline-none focus:border-sky-400"
            />
            {unit && <span className="font-mono text-slate-400 text-[11px]">{unit}</span>}
          </div>
        ) : (
          <span className="font-mono text-slate-200">
            {step < 1 ? value.toFixed(2) : Math.round(value)}
            {unit}
          </span>
        )}
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={sliderVal}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full studio-slider"
      />
    </div>
  );
}

export function Inspector({
  projectName,
  onChangeProjectName,
  aspectRatio,
  onChangeAspectRatio,
  fps,
  onChangeFps,
  totalDuration,
  clipCount,
  currentTime,
  onSeek,
  selectedClips,
  selectedAsset,
  customFonts,
  customMasks,
  downloadedTransitionIds,
  downloadedEffectKeys,
  onImportFonts,
  onOpenAutoFonts,
  onOpenCustomMaskModal,
  onApplyCustomMask,
  onUpdateClip,
  onBatchUpdateSelected,
  onApplyCaptionStyleToAll,
  onDuplicateSelected,
  onDeleteSelected,
  onClearSelection,
  adjacentPrevClip = null,
  adjacentNextClip = null,
  onApplySeamTransition,
  onApplyTransitionToAll,
  onApplyBgFillToAll,
  onAutoFocusClip,
  onAutoFocusAllClips,
  onApplySpeedRamp,
  onFreezeFrame,
  onCopyClipStyle,
  onPasteClipStyle,
  hasCopiedStyle = false,
  onAutoEnhanceColor,
  onNormalizeAudio,
  onGroupSelected,
  onUngroupSelected,
  onCreateCompound,
  onDecomposeCompound,
  onSaveCompoundToBin,
  onSetBatchDuration,
  externalToolFocus = null,
  canvasEditMode = 'transform',
  onChangeCanvasEditMode,
  timelineImageCount = 0,
  timelineVideoCount = 0,
  onAutoProStyleImages,
  onAutoProStyleVideos,
  width = 292,
}: InspectorProps) {
  const fontInputRef = useRef<HTMLInputElement>(null);
  const beforeColorSnapshotRef = useRef<{
    clipId: string;
    patch: Pick<TimelineClip, 'filterPreset' | 'brightness' | 'contrast' | 'saturation' | 'warmth' | 'vignette' | 'blur'>;
  } | null>(null);
  const [isComparingBeforeColor, setIsComparingBeforeColor] = useState(false);

  // Section-specific search filters inside Inspector boxes
  const [seqSearch, setSeqSearch] = useState('');
  const [batchSearch, setBatchSearch] = useState('');
  const [clipSettingSearch, setClipSettingSearch] = useState('');
  const [fontSearch, setFontSearch] = useState('');
  const [captionPresetSearch, setCaptionPresetSearch] = useState('');
  const [fxSearch, setFxSearch] = useState('');
  const [frameSearch, setFrameSearch] = useState('');
  const [maskSearch, setMaskSearch] = useState('');
  const [animSearch, setAnimSearch] = useState('');
  const [transSearch, setTransSearch] = useState('');
  const [colorSearch, setColorSearch] = useState('');
  const [kfEasing, setKfEasing] = useState<KeyframeEasing>('ease-in-out');
  const [selectedKfPreset, setSelectedKfPreset] =
    useState<FamousKeyframePresetId>('zoom-in-smooth');
  const [batchDurationInput, setBatchDurationInput] = useState('4');
  const [batchRippleSequence, setBatchRippleSequence] = useState(true);
  const [cutoutStatus, setCutoutStatus] = useState<CutoutStatusInfo>(() => getCutoutStatus());

  useEffect(() => {
    if (!externalToolFocus) return;
    setClipSettingSearch(externalToolFocus.query);
  }, [externalToolFocus]);

  useEffect(() => {
    return subscribeCutoutUpdates(() => {
      setCutoutStatus(getCutoutStatus());
    });
  }, []);

  const availableTransitions = TRANSITIONS_CATALOG.filter(
    (t) => t.builtIn || downloadedTransitionIds.includes(t.id)
  );
  const installedEffectSet = new Set(downloadedEffectKeys);
  const availableEffects = VISUAL_EFFECT_PRESETS.filter(
    (e) => e.builtIn || installedEffectSet.has(makeFxStorageKey(e.id))
  );
  const availableFrames = FRAME_PRESETS.filter(
    (f) => f.builtIn || installedEffectSet.has(makeFrameStorageKey(f.id))
  );
  const availableMasks = MASK_PRESETS.filter(
    (m) => m.builtIn || installedEffectSet.has(makeMaskStorageKey(m.id))
  );
  const availableAnimations = ANIMATION_PRESETS.filter(
    (a) => a.builtIn || installedEffectSet.has(makeAnimationStorageKey(a.id))
  );

  const singleClip = selectedClips.length === 1 ? selectedClips[0] : null;

  const fontNeedle = fontSearch.trim().toLowerCase();
  const activeFontFamily = singleClip?.textConfig?.fontFamily;
  const filteredBuiltinFonts = fontNeedle
    ? BUILTIN_FONT_FAMILIES.filter(
        (f) => f === activeFontFamily || f.toLowerCase().includes(fontNeedle)
      )
    : BUILTIN_FONT_FAMILIES;
  const filteredCustomFonts = fontNeedle
    ? customFonts.filter(
        (f) => f.family === activeFontFamily || f.family.toLowerCase().includes(fontNeedle)
      )
    : customFonts;

  const fxNeedle = fxSearch.trim().toLowerCase();
  const filteredAvailableEffects = fxNeedle
    ? availableEffects.filter(
        (e) =>
          e.id === 'none' ||
          e.id === singleClip?.fxPreset ||
          e.label.toLowerCase().includes(fxNeedle) ||
          e.category.toLowerCase().includes(fxNeedle)
      )
    : availableEffects;

  const frameNeedle = frameSearch.trim().toLowerCase();
  const filteredAvailableFrames = frameNeedle
    ? availableFrames.filter(
        (f) =>
          f.id === 'none' ||
          f.id === singleClip?.framePreset ||
          f.label.toLowerCase().includes(frameNeedle)
      )
    : availableFrames;

  const maskNeedle = maskSearch.trim().toLowerCase();
  const filteredAvailableMasks = maskNeedle
    ? availableMasks.filter(
        (m) =>
          m.id === 'none' ||
          m.id === singleClip?.maskShape ||
          m.label.toLowerCase().includes(maskNeedle)
      )
    : availableMasks;
  const filteredCustomMasks = maskNeedle
    ? customMasks.filter(
        (m) =>
          m.id === singleClip?.customMaskId || m.name.toLowerCase().includes(maskNeedle)
      )
    : customMasks;

  const animNeedle = animSearch.trim().toLowerCase();
  const filteredAvailableAnimations = animNeedle
    ? availableAnimations.filter(
        (a) =>
          a.id === singleClip?.animationIn ||
          a.id === singleClip?.animationOut ||
          a.id === singleClip?.animationCombo ||
          a.label.toLowerCase().includes(animNeedle) ||
          a.category.toLowerCase().includes(animNeedle)
      )
    : availableAnimations;
  const availableInAnimations = filteredAvailableAnimations.filter((a) => a.category === 'In');
  const availableOutAnimations = filteredAvailableAnimations.filter((a) => a.category === 'Out');
  const availableComboAnimations = filteredAvailableAnimations.filter((a) => a.category === 'Combo');

  const transNeedle = transSearch.trim().toLowerCase();
  const filteredAvailableTransitions = transNeedle
    ? availableTransitions.filter(
        (t) =>
          t.id === singleClip?.transitionIn ||
          t.id === singleClip?.transitionOut ||
          t.label.toLowerCase().includes(transNeedle) ||
          t.category.toLowerCase().includes(transNeedle)
      )
    : availableTransitions;

  const captionPresetNeedle = captionPresetSearch.trim().toLowerCase();
  const filteredCaptionPresets = captionPresetNeedle
    ? CAPTION_STYLE_PRESETS.filter(
        (p) =>
          p.label.toLowerCase().includes(captionPresetNeedle) ||
          p.category.toLowerCase().includes(captionPresetNeedle)
      )
    : CAPTION_STYLE_PRESETS;

  const colorNeedle = colorSearch.trim().toLowerCase();
  const filteredFilterPresetKeys = (Object.keys(FILTER_PRESET_VALUES) as FilterPreset[]).filter(
    (presetKey) => {
      if (!colorNeedle) return true;
      return (
        FILTER_PRESET_VALUES[presetKey].label.toLowerCase().includes(colorNeedle) ||
        presetKey.toLowerCase().includes(colorNeedle)
      );
    }
  );

  // Batch Multi-Selection Inspector
  if (selectedClips.length > 1) {
    const earliest = Math.min(...selectedClips.map((c) => c.startTime));
    const latest = Math.max(...selectedClips.map((c) => c.startTime + c.duration));
    const hasVisual = selectedClips.some(
      (c) => !isAudioTrack(c.track) && !c.textConfig && !c.stickerConfig
    );
    const hasRenderable = selectedClips.some((c) => !isAudioTrack(c.track));
    const avgOpacity = Math.round(
      selectedClips.reduce((acc, c) => acc + c.opacity, 0) / selectedClips.length
    );
    const firstRenderable = selectedClips.find((c) => !isAudioTrack(c.track)) ?? selectedClips[0];
    const currentBatchGlowColor = firstRenderable.glowColor ?? '#38BDF8';
    const currentBatchGlowIntensity = firstRenderable.glowIntensity ?? 0;

    return (
      <aside
        style={{ '--panel-w': `${width}px` } as React.CSSProperties}
        className="@container w-full lg:w-[var(--panel-w)] shrink-0 min-w-0 studio-panel lg:border-l border-white/[0.08] flex flex-col h-full overflow-y-auto overflow-x-hidden studio-scroll"
      >
        <div className="px-3 @[260px]:px-3.5 py-2.5 bg-[#070A11] border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-md bg-sky-500/15 border border-sky-400/35 text-sky-300 flex items-center justify-center shrink-0">
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold text-slate-100 truncate">
                {selectedClips.length} Clips Selected
              </div>
              <div className="text-[10px] text-slate-400 font-mono truncate">
                {formatShortTime(earliest)} – {formatShortTime(latest)}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClearSelection}
            className="glow-btn h-6 text-[10px] font-medium text-slate-300 hover:text-white px-2 bg-white/[0.04] rounded border border-white/[0.08] shrink-0 whitespace-nowrap"
          >
            Clear
          </button>
        </div>

        <div className="px-3 @[260px]:px-3.5 py-1.5 bg-[#0C101A] border-b border-white/[0.08]">
          <InspectorSearchInput
            value={batchSearch}
            onChange={setBatchSearch}
            placeholder="Search batch settings..."
          />
        </div>

        <div className="p-3 @[260px]:p-3.5 space-y-4">
          {(() => {
            const batchNeedle = batchSearch.trim().toLowerCase();
            const showBatch = (keywords: string) =>
              !batchNeedle || keywords.toLowerCase().includes(batchNeedle);
            return (
              <>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={onDuplicateSelected}
              className="glow-btn h-6.5 flex items-center justify-center gap-1 px-2 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#161B26] border border-white/[0.08] rounded-md whitespace-nowrap"
            >
              <Copy className="w-3 h-3 shrink-0" />
              <span>Duplicate</span>
            </button>
            <button
              type="button"
              onClick={onDeleteSelected}
              className="glow-btn h-6.5 flex items-center justify-center gap-1 px-2 text-[10.5px] font-medium text-rose-300 hover:text-white bg-rose-500/10 border border-rose-500/25 rounded-md whitespace-nowrap"
            >
              <Trash2 className="w-3 h-3 shrink-0" />
              <span>Delete All</span>
            </button>
          </div>
          {(onCreateCompound || onGroupSelected) && (
            <div className="grid grid-cols-2 gap-1.5">
              {onCreateCompound && (
                <button
                  type="button"
                  onClick={onCreateCompound}
                  className="h-6.5 flex items-center justify-center gap-1 px-2 text-[10.5px] font-semibold text-white bg-[#B45309] hover:bg-[#D97706] border border-amber-300/40 rounded-md whitespace-nowrap"
                  title="Combine all selected clips into a Compound Clip"
                >
                  <Layers className="w-3 h-3 shrink-0" />
                  <span>Compound Clip</span>
                </button>
              )}
              {onGroupSelected && (
                <button
                  type="button"
                  onClick={onGroupSelected}
                  className="glow-btn h-6.5 flex items-center justify-center gap-1 px-2 text-[10.5px] font-medium text-sky-200 hover:text-white bg-sky-500/15 border border-sky-400/35 rounded-md whitespace-nowrap"
                  title="Link / group selected clips together (Ctrl+G)"
                >
                  <Layers className="w-3 h-3 shrink-0" />
                  <span>Group Links</span>
                </button>
              )}
            </div>
          )}
          {(onAutoProStyleImages || onAutoProStyleVideos) && (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={timelineImageCount === 0 || !onAutoProStyleImages}
                onClick={onAutoProStyleImages}
                title="Apply varied pro animations, effects & motion to all timeline images"
                className="glow-btn h-6 px-1.5 rounded bg-gradient-to-r from-amber-500/20 to-rose-500/20 hover:from-amber-500/35 hover:to-rose-500/35 border border-amber-400/40 text-[10px] font-semibold text-amber-100 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
              >
                <ImageIcon className="w-2.5 h-2.5 text-amber-300 shrink-0" />
                <span>All Images ({timelineImageCount})</span>
              </button>
              <button
                type="button"
                disabled={timelineVideoCount === 0 || !onAutoProStyleVideos}
                onClick={onAutoProStyleVideos}
                title="Apply varied pro animations, effects & smooth cuts to all timeline videos"
                className="glow-btn h-6 px-1.5 rounded bg-gradient-to-r from-fuchsia-500/20 to-sky-500/20 hover:from-fuchsia-500/35 hover:to-sky-500/35 border border-fuchsia-400/40 text-[10px] font-semibold text-fuchsia-100 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
              >
                <Film className="w-2.5 h-2.5 text-fuchsia-300 shrink-0" />
                <span>All Videos ({timelineVideoCount})</span>
              </button>
            </div>
          )}

          {showBatch('batch adjustments duration scale opacity fade in fade out timing picture photo same') && (
          <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
            <div className="text-xs font-medium text-slate-300">Batch Adjustments</div>
            <div className="p-2.5 rounded-lg bg-[#07090F]/80 border border-sky-400/25 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-sky-200">
                  Same Duration (All {selectedClips.length})
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  avg{' '}
                  {(
                    selectedClips.reduce((acc, c) => acc + c.duration, 0) / selectedClips.length
                  ).toFixed(2)}
                  s
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0.1}
                  max={86400}
                  step={0.1}
                  value={batchDurationInput}
                  onChange={(e) => setBatchDurationInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const val = parseFloat(batchDurationInput);
                      if (Number.isFinite(val) && val >= 0.1) {
                        const clamped = Number(clamp(val, 0.1, 86400).toFixed(2));
                        if (onSetBatchDuration) {
                          onSetBatchDuration(clamped, batchRippleSequence);
                        } else {
                          onBatchUpdateSelected({ duration: clamped });
                        }
                      }
                    }
                  }}
                  placeholder="e.g. 2.0"
                  className="w-20 px-2 py-1 text-xs font-mono text-slate-100 bg-[#111622] border border-white/[0.14] rounded-md focus:outline-none focus:border-sky-400"
                />
                <span className="text-[11px] font-mono text-slate-400">sec</span>
                <button
                  type="button"
                  onClick={() => {
                    const val = parseFloat(batchDurationInput);
                    if (!Number.isFinite(val) || val < 0.1) return;
                    const clamped = Number(clamp(val, 0.1, 86400).toFixed(2));
                    setBatchDurationInput(String(clamped));
                    if (onSetBatchDuration) {
                      onSetBatchDuration(clamped, batchRippleSequence);
                    } else {
                      onBatchUpdateSelected({ duration: clamped });
                    }
                  }}
                  className="glow-btn-prism flex-1 h-6 px-2 text-[10.5px] font-semibold text-white rounded whitespace-nowrap"
                >
                  Apply All
                </button>
              </div>
              {(onGroupSelected || onUngroupSelected || onNormalizeAudio) && (
                <div className="flex items-center gap-1.5 pt-1">
                  {onGroupSelected && (
                    <button
                      type="button"
                      onClick={onGroupSelected}
                      title="Link selected clips together (Ctrl+G)"
                      className="flex-1 py-1 px-2 rounded border border-amber-400/35 bg-amber-500/10 hover:bg-amber-500/20 text-[10px] font-medium text-amber-200 transition-colors"
                    >
                      Group (Ctrl+G)
                    </button>
                  )}
                  {onUngroupSelected && (
                    <button
                      type="button"
                      onClick={onUngroupSelected}
                      title="Unlink selected group (Ctrl+Shift+G)"
                      className="flex-1 py-1 px-2 rounded border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-[10px] font-medium text-slate-300 transition-colors"
                    >
                      Ungroup
                    </button>
                  )}
                  {onNormalizeAudio && selectedClips.some((c) => c.track.startsWith('audio') || c.track.startsWith('video')) && (
                    <button
                      type="button"
                      onClick={() => onNormalizeAudio(selectedClips.map((c) => c.id))}
                      title="Normalize audio loudness to balanced broadcast level (-16 dBFS / -1 dB peak)"
                      className="py-1 px-2 rounded border border-emerald-400/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-[10px] font-medium text-emerald-200 transition-colors whitespace-nowrap"
                    >
                      Normalize
                    </button>
                  )}
                </div>
              )}
              <div className="flex flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar">
                {[0.5, 1, 2, 3, 5].map((presetSec) => (
                  <button
                    key={presetSec}
                    type="button"
                    onClick={() => {
                      setBatchDurationInput(String(presetSec));
                      if (onSetBatchDuration) {
                        onSetBatchDuration(presetSec, batchRippleSequence);
                      } else {
                        onBatchUpdateSelected({ duration: presetSec });
                      }
                    }}
                    className="glow-btn h-5.5 px-1.5 text-[10px] font-mono rounded bg-white/[0.04] hover:bg-sky-500/20 text-slate-300 hover:text-sky-200 border border-white/[0.08] shrink-0"
                  >
                    {presetSec}s
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1.5 text-[10.5px] text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={batchRippleSequence}
                  onChange={(e) => setBatchRippleSequence(e.target.checked)}
                  className="rounded border-white/20 bg-[#111622] text-sky-400 focus:ring-0"
                />
                <span>Keep sequence gapless (auto-pack clips)</span>
              </label>
            </div>
            {hasRenderable && (
              <StageAlignStrip
                onAlign={(patch) => onBatchUpdateSelected(patch)}
                onResetScale={() => onBatchUpdateSelected({ scale: 100, scaleX: 100, scaleY: 100 })}
              />
            )}
            <SliderRow
              label="Scale"
              value={Math.round(
                selectedClips.reduce((acc, c) => acc + c.scale, 0) / selectedClips.length
              )}
              min={10}
              max={500}
              allowDirectInput
              inputMin={10}
              inputMax={1000}
              unit="%"
              onChange={(val) => onBatchUpdateSelected({ scale: val })}
            />
            <SliderRow
              label="Opacity"
              value={avgOpacity}
              min={0}
              max={100}
              unit="%"
              onChange={(val) => onBatchUpdateSelected({ opacity: val })}
            />
            <div className="grid grid-cols-1 @[240px]:grid-cols-2 gap-3">
              <SliderRow
                label="Fade In"
                value={selectedClips[0].fadeIn}
                min={0}
                max={2}
                step={0.05}
                unit="s"
                onChange={(val) => onBatchUpdateSelected({ fadeIn: val })}
              />
              <SliderRow
                label="Fade Out"
                value={selectedClips[0].fadeOut}
                min={0}
                max={2}
                step={0.05}
                unit="s"
                onChange={(val) => onBatchUpdateSelected({ fadeOut: val })}
              />
            </div>
          </div>
          )}

          {hasRenderable && showBatch('batch glow visual effect fx motion blur stabilization shake animation pan loop in out blend splice mode screen multiply overlay add') && (
            <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
              <div className="text-xs font-medium text-slate-300">Batch Blend, Glow & Visual FX</div>

              <BlendSplicePanel
                blendMode={firstRenderable.blendMode ?? 'normal'}
                blendIntensity={firstRenderable.blendIntensity ?? 100}
                onChangeBlendMode={(mode) => onBatchUpdateSelected({ blendMode: mode })}
                onChangeBlendIntensity={(val) => onBatchUpdateSelected({ blendIntensity: val })}
                onReset={() => onBatchUpdateSelected({ blendMode: 'normal', blendIntensity: 100 })}
              />

              <div className="space-y-1.5">
                <span className="block text-xs text-slate-400">Glow Color</span>
                <div className="flex flex-wrap items-center gap-2">
                  {GLOW_COLOR_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() =>
                        onBatchUpdateSelected({
                          glowColor: hex,
                          glowIntensity: Math.max(45, currentBatchGlowIntensity),
                        })
                      }
                      className={`w-6 h-6 rounded-full border transition-transform ${
                        currentBatchGlowColor.toUpperCase() === hex
                          ? 'border-white scale-110'
                          : 'border-white/20 hover:scale-105'
                      }`}
                      style={{
                        backgroundColor: hex,
                        boxShadow: `0 0 12px ${hex}88`,
                      }}
                      title={hex}
                    />
                  ))}
                  <input
                    type="color"
                    value={currentBatchGlowColor}
                    onChange={(e) =>
                      onBatchUpdateSelected({
                        glowColor: e.target.value,
                        glowIntensity: Math.max(45, currentBatchGlowIntensity),
                      })
                    }
                    className="w-6 h-6 rounded bg-transparent cursor-pointer border-0 p-0"
                    title="Custom glow color"
                  />
                </div>
              </div>

              <SliderRow
                label="Glow Intensity"
                value={currentBatchGlowIntensity}
                min={0}
                max={100}
                unit="%"
                onChange={(val) => onBatchUpdateSelected({ glowIntensity: val })}
              />

              {hasVisual && (
                <>
                  <SliderRow
                    label="Motion Blur Intensity"
                    value={firstRenderable.motionBlur ?? 0}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(val) => onBatchUpdateSelected({ motionBlur: val })}
                  />
                  <SliderRow
                    label="Video Stabilization"
                    value={firstRenderable.stabilization ?? 0}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(val) => onBatchUpdateSelected({ stabilization: val })}
                  />
                </>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">Visual Effect</label>
                <InspectorSearchInput
                  value={fxSearch}
                  onChange={setFxSearch}
                  placeholder="Search effects..."
                />
                <select
                  value=""
                  onChange={(e) => {
                    const fxId = e.target.value as VisualEffectPreset;
                    if (!fxId) return;
                    onBatchUpdateSelected(buildVisualEffectClipPatch(fxId, undefined, { fxIntensity: fxId === 'none' ? 0 : 75 }));
                  }}
                  className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
                >
                  <option value="">Choose effect for all...</option>
                  {filteredAvailableEffects.map((fx) => (
                    <option key={fx.id} value={fx.id}>
                      {fx.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5 pt-1">
                <label className="block text-xs text-slate-400">Batch Clip Animation</label>
                <InspectorSearchInput
                  value={animSearch}
                  onChange={setAnimSearch}
                  placeholder="Search animations (pan, bounce, loop)..."
                />
                <select
                  value=""
                  onChange={(e) => {
                    const animId = e.target.value as ClipAnimationPreset;
                    if (!animId) return;
                    if (animId === 'none') {
                      onBatchUpdateSelected({
                        animationIn: 'none',
                        animationOut: 'none',
                        animationCombo: 'none',
                      });
                      return;
                    }
                    const info = ANIMATION_PRESETS.find((a) => a.id === animId);
                    if (info?.category === 'Out') {
                      onBatchUpdateSelected({
                        animationOut: animId,
                        animationOutDuration: info.defaultDuration,
                      });
                    } else if (info?.category === 'Combo') {
                      onBatchUpdateSelected({ animationCombo: animId });
                    } else {
                      onBatchUpdateSelected({
                        animationIn: animId,
                        animationInDuration: info?.defaultDuration ?? 0.5,
                      });
                    }
                  }}
                  className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
                >
                  <option value="">Choose animation for all...</option>
                  <option value="none">Clear All Animations</option>
                  {filteredAvailableAnimations.map((a) => (
                    <option key={a.id} value={a.id}>
                      [{a.category}] {a.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {hasVisual && showBatch('batch frame overlay transition in color grade filter preset') && (
            <div className="pt-4 border-t border-white/[0.08] space-y-3">
              <div className="text-xs font-medium text-slate-300">Batch Frame Overlay</div>
              <InspectorSearchInput
                value={frameSearch}
                onChange={setFrameSearch}
                placeholder="Search frames (electro, neon)..."
              />
              <select
                value=""
                onChange={(e) => {
                  const frameId = e.target.value as FramePreset;
                  if (!frameId) return;
                  const info = FRAME_PRESETS.find((f) => f.id === frameId);
                  onBatchUpdateSelected({
                    framePreset: frameId,
                    frameColor: info?.defaultColor ?? '#38BDF8',
                    frameThickness: 50,
                  });
                }}
                className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
              >
                <option value="">Choose frame for all...</option>
                {filteredAvailableFrames.map((fr) => (
                  <option key={fr.id} value={fr.id}>
                    {fr.label}
                  </option>
                ))}
              </select>

              <div className="text-xs font-medium text-slate-300 pt-1">Batch Transition In</div>
              <InspectorSearchInput
                value={transSearch}
                onChange={setTransSearch}
                placeholder="Search transitions..."
              />
              <select
                value=""
                onChange={(e) => {
                  const val = e.target.value as TransitionType;
                  if (!val) return;
                  const preset = TRANSITIONS_CATALOG.find((t) => t.id === val);
                  onBatchUpdateSelected({
                    transitionIn: val,
                    transitionInDuration: preset?.defaultDuration ?? 0.5,
                  });
                }}
                className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
              >
                <option value="">Choose transition for all...</option>
                <option value="none">None (Cut)</option>
                {filteredAvailableTransitions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>

              <div className="text-xs font-medium text-slate-300 pt-1">Batch Color Grade</div>
              <InspectorSearchInput
                value={colorSearch}
                onChange={setColorSearch}
                placeholder="Search color presets..."
              />
              <div className="grid grid-cols-2 @[250px]:grid-cols-3 gap-1.5">
                {filteredFilterPresetKeys.map((presetKey) => (
                  <button
                    key={presetKey}
                    type="button"
                    onClick={() => {
                      const vals = FILTER_PRESET_VALUES[presetKey];
                      onBatchUpdateSelected({
                        filterPreset: presetKey,
                        brightness: vals.brightness,
                        contrast: vals.contrast,
                        saturation: vals.saturation,
                        warmth: vals.warmth,
                        vignette: vals.vignette,
                      });
                    }}
                    className="glow-btn px-2 py-1.5 text-[11px] font-medium rounded-md border bg-[#07090F] border-white/[0.08] text-slate-300 hover:text-white truncate"
                  >
                    {FILTER_PRESET_VALUES[presetKey].label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {showBatch('selected clips list') && (
          <div className="pt-4 border-t border-white/[0.08] space-y-1.5">
            <div className="text-xs font-medium text-slate-300 mb-2">Selected Clips</div>
            <div className="space-y-1 max-h-48 overflow-y-auto studio-scroll pr-1">
              {selectedClips.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between text-[11px] py-1 px-2 rounded bg-[#07090F] border border-white/[0.05]"
                >
                  <span className="text-slate-300 truncate">{c.name}</span>
                  <span className="font-mono text-slate-500 shrink-0 ml-2">{c.track}</span>
                </div>
              ))}
            </div>
          </div>
          )}
              </>
            );
          })()}
        </div>
      </aside>
    );
  }

  const selectedClip = selectedClips[0] ?? null;

  if (!selectedClip) {
    const dims = ASPECT_RATIO_DIMENSIONS[aspectRatio];
    return (
      <aside
        style={{ '--panel-w': `${width}px` } as React.CSSProperties}
        className="@container w-full lg:w-[var(--panel-w)] shrink-0 min-w-0 studio-panel lg:border-l border-white/[0.08] flex flex-col h-full overflow-y-auto overflow-x-hidden studio-scroll"
      >
        <div className="px-3 @[260px]:px-3.5 py-2.5 bg-[#070A11] border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-md bg-teal-500/15 border border-teal-400/35 text-teal-300 flex items-center justify-center shrink-0">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <h2 className="text-[11.5px] font-semibold text-slate-100 tracking-wide truncate">
              Inspector
            </h2>
          </div>
          <span className="text-[10px] font-mono font-semibold text-teal-300 bg-teal-500/12 border border-teal-400/30 rounded px-1.5 py-0.5 shrink-0">
            {aspectRatio}
          </span>
        </div>
        <div className="px-3 @[260px]:px-3.5 py-2 bg-[#0C101A] border-b border-white/[0.08]">
          <InspectorSearchInput
            value={seqSearch}
            onChange={setSeqSearch}
            placeholder="Search details & shortcuts..."
          />
        </div>

        <div className="p-3 @[260px]:p-4 space-y-4">
          {(() => {
            const seqNeedle = seqSearch.trim().toLowerCase();
            const showSeq = (keywords: string) =>
              !seqNeedle || keywords.toLowerCase().includes(seqNeedle);
            const shortcuts = [
              { label: 'Play / Pause', keys: 'Space / K' },
              { label: 'Copy / Cut / Paste', keys: 'Ctrl+C / X / V' },
              { label: 'Copy / Paste Style', keys: 'Ctrl+Shift+C / V' },
              { label: 'Duplicate Clip', keys: 'Ctrl+D' },
              { label: 'Delete / Ripple Delete', keys: 'Del / Shift+Del' },
              { label: 'Split Clip at Playhead', keys: 'S / Ctrl+B' },
              { label: 'Trim Head / Tail to Playhead', keys: 'Q / W' },
              { label: 'Add / Jump Markers', keys: 'Shift+M · Alt+M' },
              { label: 'In / Out / Clear Range', keys: 'I / O / Alt+X' },
              { label: 'Jump Prev / Next Cut', keys: 'PgUp / PgDn' },
              { label: 'Select Right / Left of Head', keys: 'A / Shift+A' },
              { label: 'Command Palette', keys: 'Ctrl+K' },
              { label: 'Group / Ungroup Clips', keys: 'Ctrl+G / Ctrl+Shift+G' },
              { label: 'Shuttle Play / Rewind', keys: 'J / K / L (1x–4x)' },
              { label: 'Nudge Clip / Fit Zoom', keys: '[ / ] · Shift+Z' },
              { label: 'Undo / Redo', keys: 'Ctrl+Z / Ctrl+Y' },
              { label: 'Select All Timeline', keys: 'Ctrl+A' },
              { label: 'Multi-Select Clips', keys: 'Ctrl/Shift+Click' },
              { label: 'Move Selected Object', keys: 'Arrows (Shift=Fast)' },
              { label: 'Step Frame / Jump 1s', keys: ', / . · Left/Right' },
              { label: 'Start / End · Mute', keys: 'Home/End · M' },
              { label: 'Timeline Zoom', keys: '+ / -' },
              { label: 'Save / Export', keys: 'Ctrl+S / Ctrl+E' },
            ].filter(
              (s) =>
                !seqNeedle ||
                s.label.toLowerCase().includes(seqNeedle) ||
                s.keys.toLowerCase().includes(seqNeedle) ||
                'keyboard shortcuts'.includes(seqNeedle)
            );
            return (
              <>
                {showSeq('project title name path') && (
                  <div className="space-y-3 text-xs border-b border-white/[0.08] pb-3.5">
                    <div className="space-y-1">
                      <label className="text-[11px] text-slate-400">Name</label>
                      <input
                        type="text"
                        value={projectName}
                        onChange={(e) => onChangeProjectName(e.target.value)}
                        placeholder="Untitled Project"
                        className="w-full px-2.5 py-1.5 text-xs text-slate-100 bg-[#0A0C10] border border-white/[0.09] rounded-md focus:outline-none focus:border-teal-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-slate-400 block">Workspace</span>
                      <span className="text-[11px] font-mono text-slate-400 bg-[#0A0C10] px-2 py-1.5 rounded-md border border-white/[0.06] block truncate select-all">
                        Local Projects / {projectName || 'Untitled Project'}
                      </span>
                    </div>
                  </div>
                )}

                {(onAutoProStyleImages || onAutoProStyleVideos) && showSeq('pro mix effects animations images videos style auto') && (
                  <div className="space-y-1.5 border-b border-white/[0.08] pb-3">
                    <span className="text-slate-400 text-[10.5px] block">1-Click Pro Mix</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={timelineImageCount === 0 || !onAutoProStyleImages}
                        onClick={onAutoProStyleImages}
                        title="Apply varied pro animations, effects & motion to all timeline images (click again to cycle fresh mix)"
                        className="glow-btn h-6.5 px-2 rounded bg-gradient-to-r from-amber-500/20 to-rose-500/20 hover:from-amber-500/35 hover:to-rose-500/35 border border-amber-400/40 text-[10px] font-semibold text-amber-100 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
                      >
                        <ImageIcon className="w-2.5 h-2.5 text-amber-300 shrink-0" />
                        <span>All Images ({timelineImageCount})</span>
                      </button>
                      <button
                        type="button"
                        disabled={timelineVideoCount === 0 || !onAutoProStyleVideos}
                        onClick={onAutoProStyleVideos}
                        title="Apply varied pro animations, effects & smooth cuts to all timeline videos (click again to cycle fresh mix)"
                        className="glow-btn h-6.5 px-2 rounded bg-gradient-to-r from-fuchsia-500/20 to-sky-500/20 hover:from-fuchsia-500/35 hover:to-sky-500/35 border border-fuchsia-400/40 text-[10px] font-semibold text-fuchsia-100 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
                      >
                        <Film className="w-2.5 h-2.5 text-fuchsia-300 shrink-0" />
                        <span>All Videos ({timelineVideoCount})</span>
                      </button>
                    </div>
                  </div>
                )}

                {showSeq('aspect ratio focus movement reframe') && (
                  <div className="space-y-1.5 text-xs border-b border-white/[0.08] pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400 text-[11px]">Aspect ratio</span>
                      {onAutoFocusAllClips && clipCount > 0 && (
                        <button
                          type="button"
                          onClick={onAutoFocusAllClips}
                          title="Auto-focus & track subject movement across all clips for this canvas size"
                          className="glow-btn h-5 px-2 rounded bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/35 text-[10px] font-medium text-teal-200 whitespace-nowrap"
                        >
                          Focus Motion (All)
                        </button>
                      )}
                    </div>
                    <div className="flex gap-1">
                      {ASPECT_OPTIONS.map((ratio) => (
                        <button
                          key={ratio}
                          type="button"
                          onClick={() => onChangeAspectRatio(ratio)}
                          className={`flex-1 h-6 text-[10.5px] font-mono rounded border whitespace-nowrap ${
                            aspectRatio === ratio
                              ? 'bg-teal-500/20 text-teal-300 border-teal-500/40 font-semibold'
                              : 'bg-[#07090F] text-slate-400 border-white/[0.08] hover:text-white'
                          }`}
                        >
                          {ratio}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {showSeq('resolution color space frame rate fps') && (
                  <div className="space-y-2 text-xs border-b border-white/[0.08] pb-3">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 text-[11px]">Resolution</span>
                      <span className="font-mono text-slate-200 text-[11px]">
                        {dims.width} × {dims.height} (Adapted)
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 text-[11px]">Color space</span>
                      <span className="font-mono text-slate-300 text-[11px]">SDR - Rec.709</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 text-[11px]">Frame rate</span>
                      <div className="flex gap-1">
                        {([24, 30, 60] as const).map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => onChangeFps(rate)}
                            className={`h-6 px-1.5 text-[10px] font-mono rounded border whitespace-nowrap ${
                              fps === rate
                                ? 'bg-teal-500/20 text-teal-300 border-teal-500/40 font-semibold'
                                : 'bg-[#07090F] text-slate-400 border-white/[0.08] hover:text-white'
                            }`}
                          >
                            {rate}fps
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 text-[11px]">Imported media</span>
                      <span className="text-[11px] text-slate-300">Original location</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 text-[11px]">Proxy</span>
                      <span className="text-[11px] text-slate-400 font-mono">Turned off</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 text-[11px]">Arrange layers</span>
                      <span className="text-[11px] text-teal-400 font-mono">Turned on</span>
                    </div>
                  </div>
                )}

                {shortcuts.length > 0 && (
                  <div className="pt-4 border-t border-white/[0.08] space-y-2">
                    <div className="text-xs font-medium text-slate-300">Keyboard Shortcuts</div>
                    <div className="space-y-1.5 text-[11px] text-slate-400">
                      {shortcuts.map((item) => (
                        <div key={item.label} className="flex justify-between">
                          <span>{item.label}</span>
                          <span className="font-mono text-slate-300">{item.keys}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </aside>
    );
  }

  const isAudio = isAudioTrack(selectedClip.track);
  const isTitle = !isAudio && Boolean(selectedClip.textConfig);
  const isSticker = !isAudio && Boolean(selectedClip.stickerConfig);
  const isVisual = !isAudio && !isTitle && !isSticker;
  const isRenderable = isVisual || isTitle || isSticker;

  const applyFilterPreset = (preset: FilterPreset) => {
    const vals = FILTER_PRESET_VALUES[preset];
    onUpdateClip(selectedClip.id, {
      filterPreset: preset,
      brightness: vals.brightness,
      contrast: vals.contrast,
      saturation: vals.saturation,
      warmth: vals.warmth,
      vignette: vals.vignette,
    });
  };

  const activeGlowColor = selectedClip.glowColor ?? '#38BDF8';
  const activeGlowIntensity = selectedClip.glowIntensity ?? 0;
  const activeFxPreset = selectedClip.fxPreset ?? 'none';
  const activeFxIntensity = selectedClip.fxIntensity ?? 75;
  const activeFramePreset = selectedClip.framePreset ?? 'none';
  const activeFrameColor = selectedClip.frameColor ?? '#38BDF8';
  const activeFrameThickness = selectedClip.frameThickness ?? 50;

  return (
    <aside
      style={{ '--panel-w': `${width}px` } as React.CSSProperties}
      className="@container w-full lg:w-[var(--panel-w)] shrink-0 min-w-0 studio-panel lg:border-l border-white/[0.08] flex flex-col h-full overflow-y-auto overflow-x-hidden studio-scroll"
    >
      {/* Header */}
      <div className="px-3 @[260px]:px-3.5 py-2.5 bg-[#070A11] border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-md bg-teal-500/15 border border-teal-400/35 text-teal-300 flex items-center justify-center shrink-0">
            <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="text-[11.5px] font-semibold text-slate-100 truncate">
              {selectedClip.name}
            </div>
            <div className="text-[10px] text-slate-400 font-mono truncate">
              {selectedClip.track} · {formatShortTime(selectedClip.duration)}
            </div>
          </div>
        </div>
        {isRenderable && (
          <div className="flex items-center gap-1 shrink-0">
            {onCopyClipStyle && (
              <button
                type="button"
                onClick={() => onCopyClipStyle(selectedClip.id)}
                className="glow-btn p-1.5 text-slate-300 hover:text-cyan-200 bg-white/[0.04] rounded-md border border-white/[0.08]"
                title="Copy clip style & effects (Ctrl+Shift+C)"
              >
                <ClipboardCopy className="w-3.5 h-3.5" />
              </button>
            )}
            {onPasteClipStyle && (
              <button
                type="button"
                onClick={onPasteClipStyle}
                disabled={!hasCopiedStyle}
                className={`glow-btn p-1.5 rounded-md border disabled:opacity-35 ${
                  hasCopiedStyle
                    ? 'text-teal-200 bg-teal-500/15 border-teal-400/40 hover:bg-teal-500/25'
                    : 'text-slate-400 bg-white/[0.04] border-white/[0.08]'
                }`}
                title="Paste copied style & effects to selected clip(s) (Ctrl+Shift+V)"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onUpdateClip(selectedClip.id, {
                  scale: 100,
                  scaleX: 100,
                  scaleY: 100,
                  x: 0,
                  y: 0,
                  rotation: 0,
                  flipH: false,
                  flipV: false,
                  opacity: 100,
                  cropLeft: 0,
                  cropRight: 0,
                  cropTop: 0,
                  cropBottom: 0,
                  blendMode: 'normal',
                  blendIntensity: 100,
                  brightness: 100,
                  contrast: 100,
                  saturation: 100,
                  warmth: 0,
                  blur: 0,
                  vignette: 0,
                  filterPreset: 'neutral',
                  glowIntensity: 0,
                  motionBlur: 0,
                  stabilization: 0,
                  fxPreset: 'none',
                  fxIntensity: 0,
                  borderEnabled: false,
                  framePreset: 'none',
                  maskShape: 'none',
                  freehandPoints: undefined,
                  animationIn: 'none',
                  animationOut: 'none',
                  animationCombo: 'none',
                  animationIntensity: 75,
                  mediaFitMode: 'cover',
                  bgFillMode: 'none',
                  bgBlurStrength: 45,
                  bgColor: '#0B1120',
                  keyframes: [],
                })
              }
              className="glow-btn p-1.5 text-slate-300 hover:text-white bg-white/[0.04] rounded-md border border-white/[0.08] shrink-0"
              title="Reset clip adjustments"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="px-3 @[260px]:px-3.5 py-2 bg-[#0C101A] border-b border-white/[0.08] space-y-2">
        {(onCreateCompound || onDecomposeCompound) && (
          selectedClip.isCompound ? (
            <div className="space-y-1.5">
              {onDecomposeCompound && (
                <button
                  type="button"
                  onClick={onDecomposeCompound}
                  className="w-full h-6.5 px-2.5 rounded-md bg-[#B45309] hover:bg-[#D97706] border border-amber-300/40 text-[11px] font-semibold text-white flex items-center justify-center gap-1.5"
                >
                  <Layers className="w-3 h-3 shrink-0" />
                  <span>Decompose Compound Clip</span>
                </button>
              )}
              {onSaveCompoundToBin && (
                <button
                  type="button"
                  onClick={onSaveCompoundToBin}
                  className="w-full h-6.5 px-2.5 rounded-md bg-[#141A26] hover:bg-[#B45309] border border-amber-400/35 text-[11px] font-semibold text-amber-200 hover:text-white flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Layers className="w-3 h-3 shrink-0" />
                  <span>Save Compound File to Media Bin</span>
                </button>
              )}
            </div>
          ) : (
            onCreateCompound && (
              <button
                type="button"
                onClick={onCreateCompound}
                className="w-full h-6.5 px-2.5 rounded-md bg-[#141A26] hover:bg-[#B45309] border border-amber-400/35 text-[11px] font-semibold text-amber-200 hover:text-white flex items-center justify-center gap-1.5 transition-colors"
              >
                <Layers className="w-3 h-3 shrink-0" />
                <span>Make Compound Clip</span>
              </button>
            )
          )
        )}
        <InspectorSearchInput
          value={clipSettingSearch}
          onChange={setClipSettingSearch}
          placeholder="Search settings (blend, splice, overlay, dark, light, pan, color, glow)..."
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-medium text-slate-500">Clip Tag</span>
          <div className="flex items-center gap-1.5">
            {([
              { id: 'none', cls: 'bg-slate-600/40 border-white/25', label: 'No Tag' },
              { id: 'cyan', cls: 'bg-cyan-400 border-cyan-200', label: 'Cyan (A-Roll)' },
              { id: 'amber', cls: 'bg-amber-400 border-amber-200', label: 'Amber (B-Roll)' },
              { id: 'rose', cls: 'bg-rose-400 border-rose-200', label: 'Rose (Hook/CTA)' },
              { id: 'emerald', cls: 'bg-emerald-400 border-emerald-200', label: 'Emerald (Voice)' },
              { id: 'violet', cls: 'bg-violet-400 border-violet-200', label: 'Violet (FX/Title)' },
            ] as Array<{ id: ClipLabelColor; cls: string; label: string }>).map((tag) => {
              const active = (selectedClip.labelColor ?? 'none') === tag.id;
              return (
                <button
                  key={tag.id}
                  type="button"
                  title={tag.label}
                  onClick={() => onUpdateClip(selectedClip.id, { labelColor: tag.id })}
                  className={`w-3.5 h-3.5 rounded-full border transition-transform ${tag.cls} ${
                    active ? 'ring-2 ring-white/80 scale-110' : 'opacity-65 hover:opacity-100'
                  }`}
                />
              );
            })}
          </div>
        </div>
      </div>

      <div className="p-3 @[260px]:p-4 space-y-5">
        {(() => {
          const sectionNeedle = clipSettingSearch.trim().toLowerCase();
          const showSection = (keywords: string) =>
            !sectionNeedle || keywords.toLowerCase().includes(sectionNeedle);
          return (
            <>
        {/* Quick Start & Duration Bar (direct manual entry for image, text, sticker & clips) */}
        {showSection('clip timing manual start duration') && (() => {
          const isBoundedMedia =
            selectedAsset?.type === 'video' || selectedAsset?.type === 'audio';
          const maxEditableDur = isBoundedMedia
            ? Math.max(
                0.25,
                Number(
                  (
                    (selectedAsset.duration - selectedClip.sourceOffset) /
                    Math.max(0.1, selectedClip.speed)
                  ).toFixed(2)
                )
              )
            : 86400;
          return (
            <div className="p-2.5 rounded-lg bg-[#090C13] border border-white/[0.08] space-y-2.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-300">
                <span>Clip Timing (Manual)</span>
                <span className="font-mono text-[10px] text-slate-500">
                  {formatShortTime(selectedClip.startTime)} →{' '}
                  {formatShortTime(selectedClip.startTime + selectedClip.duration)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <SliderRow
                  label="Start"
                  value={selectedClip.startTime}
                  min={0}
                  max={Math.max(60, Math.ceil(totalDuration + 15))}
                  step={0.1}
                  allowDirectInput
                  inputMin={0}
                  inputMax={36000}
                  unit="s"
                  onChange={(val) => onUpdateClip(selectedClip.id, { startTime: val })}
                />
                <SliderRow
                  label="Duration"
                  value={selectedClip.duration}
                  min={0.2}
                  max={isBoundedMedia ? Math.max(0.25, maxEditableDur) : Math.max(60, Math.ceil(selectedClip.duration))}
                  step={0.1}
                  allowDirectInput
                  inputMin={0.1}
                  inputMax={maxEditableDur}
                  unit="s"
                  onChange={(val) => onUpdateClip(selectedClip.id, { duration: val })}
                />
              </div>
            </div>
          );
        })()}

        {/* Text Content & Typography Editor */}
        {isTitle && selectedClip.textConfig && showSection('title copy text typeface font size scale rotation alignment color entrance motion backdrop scrim caption subtitle blend splice mode darken multiply burn lighten screen dodge add overlay soft hard contrast difference exclusion hue saturation luminosity') && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs text-slate-400">Title Copy</label>
                {(() => {
                  const detected = detectTextLanguage(selectedClip.textConfig!.text);
                  return (
                    <span className="text-[10px] font-mono text-sky-300/90 truncate">
                      {detected.languageName} · {detected.direction.toUpperCase()}
                    </span>
                  );
                })()}
              </div>
              <textarea
                rows={3}
                dir="auto"
                value={selectedClip.textConfig.text}
                onChange={(e) => {
                  const nextText = e.target.value;
                  const detected = detectTextLanguage(nextText);
                  ensureScriptFontLoaded(nextText);
                  onUpdateClip(selectedClip.id, {
                    textConfig: {
                      ...selectedClip.textConfig!,
                      text: nextText,
                      detectedLanguage: detected.languageName,
                    },
                    name: nextText.split('\n')[0] || 'Title Overlay',
                  });
                }}
                className="w-full px-3 py-2 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400 resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs text-slate-400">Typeface</label>
                <input
                  ref={fontInputRef}
                  type="file"
                  multiple
                  accept=".ttf,.otf,.woff,.woff2"
                  className="hidden"
                  onChange={async (e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      const uploaded = await onImportFonts(e.target.files);
                      if (uploaded) {
                        onUpdateClip(selectedClip.id, {
                          textConfig: {
                            ...selectedClip.textConfig!,
                            fontFamily: uploaded.family,
                          },
                        });
                      }
                      e.target.value = '';
                    }
                  }}
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onOpenAutoFonts}
                    className="glow-btn flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium text-sky-300 hover:text-white border border-transparent"
                    title="Browse and download famous auto fonts"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Auto Fonts</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fontInputRef.current?.click()}
                    className="glow-btn flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium text-slate-300 hover:text-white border border-transparent"
                    title="Upload custom .ttf, .otf, or .woff2 font"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Upload</span>
                  </button>
                </div>
              </div>
              <InspectorSearchInput
                value={fontSearch}
                onChange={setFontSearch}
                placeholder="Search typeface..."
              />
              <select
                value={selectedClip.textConfig.fontFamily}
                onChange={(e) =>
                  onUpdateClip(selectedClip.id, {
                    textConfig: {
                      ...selectedClip.textConfig!,
                      fontFamily: e.target.value as TextFontFamily,
                    },
                  })
                }
                style={{ fontFamily: `"${selectedClip.textConfig.fontFamily}", sans-serif` }}
                className="w-full px-3 py-2 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
              >
                {filteredCustomFonts.length > 0 && (
                  <optgroup label="Custom Fonts">
                    {filteredCustomFonts.map((f) => (
                      <option key={f.id} value={f.family}>
                        {f.family}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Built-in Fonts">
                  {filteredBuiltinFonts.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <SliderRow
              label="Font Size"
              value={selectedClip.textConfig.fontSize}
              min={8}
              max={400}
              allowDirectInput
              inputMin={4}
              inputMax={2000}
              unit="px"
              onChange={(val) =>
                onUpdateClip(selectedClip.id, {
                  textConfig: { ...selectedClip.textConfig!, fontSize: val },
                })
              }
            />

            <StageAlignStrip
              onAlign={(patch) => onUpdateClip(selectedClip.id, patch)}
              onResetScale={() => onUpdateClip(selectedClip.id, { scale: 100, scaleX: 100, scaleY: 100 })}
            />

            <SliderRow
              label="Scale"
              value={selectedClip.scale}
              min={10}
              max={500}
              allowDirectInput
              inputMin={10}
              inputMax={1000}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { scale: val })}
            />
            <SliderRow
              label="Rotation"
              value={selectedClip.rotation ?? 0}
              min={-180}
              max={180}
              unit="°"
              onChange={(val) => onUpdateClip(selectedClip.id, { rotation: val })}
            />

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-400">Alignment</span>
              <div className="flex items-center gap-1 p-1 bg-[#07090F] rounded-lg border border-white/[0.06]">
                {(['left', 'center', 'right'] as const).map((align) => (
                  <button
                    key={align}
                    type="button"
                    onClick={() =>
                      onUpdateClip(selectedClip.id, {
                        textConfig: { ...selectedClip.textConfig!, align },
                      })
                    }
                    className={`glow-btn p-1.5 rounded border border-transparent ${
                      selectedClip.textConfig!.align === align
                        ? 'bg-[#1A2130] text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {align === 'left' ? (
                      <AlignLeft className="w-3.5 h-3.5" />
                    ) : align === 'center' ? (
                      <AlignCenter className="w-3.5 h-3.5" />
                    ) : (
                      <AlignRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs text-slate-400">Color</span>
              <div className="flex flex-wrap items-center gap-2">
                {TEXT_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() =>
                      onUpdateClip(selectedClip.id, {
                        textConfig: { ...selectedClip.textConfig!, color: hex },
                      })
                    }
                    className={`w-6 h-6 rounded-full border transition-transform ${
                      selectedClip.textConfig!.color.toUpperCase() === hex
                        ? 'border-sky-400 scale-110'
                        : 'border-white/20 hover:scale-105'
                    }`}
                    style={{ backgroundColor: hex }}
                    title={hex}
                  />
                ))}
                <input
                  type="color"
                  value={selectedClip.textConfig.color}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      textConfig: { ...selectedClip.textConfig!, color: e.target.value },
                    })
                  }
                  className="w-6 h-6 rounded bg-transparent cursor-pointer border-0 p-0"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Entrance Motion</label>
              <div className="grid grid-cols-2 @[250px]:grid-cols-4 gap-1 p-1 bg-[#07090F] rounded-lg border border-white/[0.06]">
                {(['none', 'fade', 'slide-up', 'scale'] as TextAnimation[]).map((anim) => (
                  <button
                    key={anim}
                    type="button"
                    onClick={() =>
                      onUpdateClip(selectedClip.id, {
                        textConfig: { ...selectedClip.textConfig!, animation: anim },
                      })
                    }
                    className={`glow-btn py-1 text-[11px] rounded border border-transparent capitalize ${
                      selectedClip.textConfig!.animation === anim
                        ? 'bg-[#1A2130] text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {anim === 'slide-up' ? 'Slide' : anim}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-2.5 rounded-lg bg-[#090C13] border border-white/[0.08]">
              <BlendSplicePanel
                compact
                blendMode={selectedClip.blendMode ?? 'normal'}
                blendIntensity={selectedClip.blendIntensity ?? 100}
                opacity={selectedClip.opacity}
                onChangeBlendMode={(mode) => onUpdateClip(selectedClip.id, { blendMode: mode })}
                onChangeBlendIntensity={(val) =>
                  onUpdateClip(selectedClip.id, { blendIntensity: val })
                }
                onChangeOpacity={(val) => onUpdateClip(selectedClip.id, { opacity: val })}
                onReset={() =>
                  onUpdateClip(selectedClip.id, { blendMode: 'normal', blendIntensity: 100 })
                }
              />
            </div>

            {selectedClip.textConfig.lowerThirdVariant &&
            (selectedClip.textConfig.socialPlatform || selectedClip.textConfig.lowerThirdBadgeIcon) ? (
              <div className="p-2.5 rounded-lg bg-[#090C13] border border-white/[0.08] space-y-2.5">
                <span className="block text-[11px] font-medium text-slate-200">
                  {selectedClip.textConfig.socialPlatform
                    ? 'Social Lower Third Style'
                    : 'Animated Lower Third Style'}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {selectedClip.textConfig.socialPlatform ? (
                    <div className="space-y-1">
                      <span className="block text-[10px] text-slate-400">Platform</span>
                      <select
                        value={selectedClip.textConfig.socialPlatform}
                        onChange={(e) => {
                          const nextPlatId = e.target.value as SocialPlatformId;
                          const plat = SOCIAL_PLATFORM_CATALOG.find((p) => p.id === nextPlatId);
                          onUpdateClip(selectedClip.id, {
                            textConfig: {
                              ...selectedClip.textConfig!,
                              socialPlatform: nextPlatId,
                              lowerThirdPrimaryColor:
                                plat?.primaryColor ?? selectedClip.textConfig!.lowerThirdPrimaryColor,
                              lowerThirdAccentColor:
                                plat?.accentColor ?? selectedClip.textConfig!.lowerThirdAccentColor,
                            },
                          });
                        }}
                        className="w-full px-2 py-1.5 text-[11px] text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-md focus:outline-none focus:border-sky-400"
                      >
                        {SOCIAL_PLATFORM_CATALOG.map((plat) => (
                          <option key={plat.id} value={plat.id}>
                            {plat.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <span className="block text-[10px] text-slate-400">Badge Icon</span>
                      <select
                        value={selectedClip.textConfig.lowerThirdBadgeIcon ?? 'none'}
                        onChange={(e) => {
                          onUpdateClip(selectedClip.id, {
                            textConfig: {
                              ...selectedClip.textConfig!,
                              lowerThirdBadgeIcon: e.target.value as LowerThirdBadgeIcon,
                            },
                          });
                        }}
                        className="w-full px-2 py-1.5 text-[11px] text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-md focus:outline-none focus:border-sky-400"
                      >
                        <option value="none">Text Only (No Badge)</option>
                        <option value="verified">Verified Check</option>
                        <option value="live">Live Signal</option>
                        <option value="news">Breaking News</option>
                        <option value="mic">Podcast Mic</option>
                        <option value="cinema">Cinema Reel</option>
                        <option value="trophy">Sports Trophy</option>
                        <option value="spark">Creator Spark</option>
                      </select>
                    </div>
                  )}
                  <div className="space-y-1">
                    <span className="block text-[10px] text-slate-400">Motion Style</span>
                    <select
                      value={selectedClip.textConfig.lowerThirdVariant}
                      onChange={(e) => {
                        const nextVar = e.target.value as LowerThirdVariant;
                        const spec = LOWER_THIRD_PRESET_STYLE_SPECS.find((s) => s.variant === nextVar);
                        const curColor = selectedClip.textConfig!.color.toUpperCase();
                        const nextColor =
                          spec && (curColor === '#0F172A' || curColor === '#FFFFFF')
                            ? spec.textColor
                            : selectedClip.textConfig!.color;
                        onUpdateClip(selectedClip.id, {
                          textConfig: {
                            ...selectedClip.textConfig!,
                            lowerThirdVariant: nextVar,
                            color: nextColor,
                          },
                        });
                      }}
                      className="w-full px-2 py-1.5 text-[11px] text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-md focus:outline-none focus:border-sky-400"
                    >
                      {LOWER_THIRD_STYLE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center justify-between px-2 py-1 rounded bg-[#07090F] border border-white/[0.08] text-[10px] text-slate-300 cursor-pointer">
                    <span>Badge Color</span>
                    <input
                      type="color"
                      value={selectedClip.textConfig.lowerThirdPrimaryColor || '#DC2626'}
                      onChange={(e) =>
                        onUpdateClip(selectedClip.id, {
                          textConfig: {
                            ...selectedClip.textConfig!,
                            lowerThirdPrimaryColor: e.target.value,
                          },
                        })
                      }
                      className="w-5 h-5 bg-transparent border-0 p-0 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between px-2 py-1 rounded bg-[#07090F] border border-white/[0.08] text-[10px] text-slate-300 cursor-pointer">
                    <span>Accent Color</span>
                    <input
                      type="color"
                      value={selectedClip.textConfig.lowerThirdAccentColor || '#38BDF8'}
                      onChange={(e) =>
                        onUpdateClip(selectedClip.id, {
                          textConfig: {
                            ...selectedClip.textConfig!,
                            lowerThirdAccentColor: e.target.value,
                          },
                        })
                      }
                      className="w-5 h-5 bg-transparent border-0 p-0 cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            ) : (
              <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer pt-1">
                <span>Backdrop Scrim</span>
                <input
                  type="checkbox"
                  checked={selectedClip.textConfig.hasScrim}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      textConfig: { ...selectedClip.textConfig!, hasScrim: e.target.checked },
                    })
                  }
                  className="accent-sky-400 w-4 h-4 rounded"
                />
              </label>
            )}

            {/* Caption & Subtitle Settings */}
            <div className="pt-4 border-t border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Captions className="w-3.5 h-3.5 text-sky-400" />
                  <span>Caption Settings</span>
                </span>
                {onApplyCaptionStyleToAll && (
                  <button
                    type="button"
                    onClick={() => onApplyCaptionStyleToAll(selectedClip.textConfig!)}
                    className="glow-btn px-2 py-0.5 rounded text-[10px] font-medium text-sky-300 hover:text-white bg-sky-500/10 border border-sky-400/30 whitespace-nowrap"
                    title="Copy this caption style to all captions on T1"
                  >
                    Apply to All
                  </button>
                )}
              </div>

              <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                <span>Subtitle / Caption Mode</span>
                <input
                  type="checkbox"
                  checked={Boolean(selectedClip.textConfig.isCaption)}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      textConfig: { ...selectedClip.textConfig!, isCaption: e.target.checked },
                    })
                  }
                  className="accent-sky-400 w-4 h-4 rounded"
                />
              </label>

              <div className="space-y-1.5">
                <span className="block text-xs text-slate-400">Caption Style Preset</span>
                <InspectorSearchInput
                  value={captionPresetSearch}
                  onChange={setCaptionPresetSearch}
                  placeholder="Search caption styles..."
                />
                <select
                  value={selectedClip.textConfig.captionStyle ?? 'classic-sub'}
                  onChange={(e) => {
                    const nextCfg = applyCaptionPresetToTextConfig(
                      selectedClip.textConfig!,
                      e.target.value as CaptionStylePreset
                    );
                    onUpdateClip(selectedClip.id, { textConfig: nextCfg });
                  }}
                  className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
                >
                  {CAPTION_STYLE_PRESETS.filter(
                    (p) =>
                      p.id === (selectedClip.textConfig?.captionStyle ?? 'classic-sub') ||
                      filteredCaptionPresets.some((fp) => fp.id === p.id)
                  ).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} ({p.category})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <span className="block text-xs text-slate-400">Line Layout Format</span>
                <div className="grid grid-cols-4 gap-1 p-1 bg-[#07090F] rounded-lg border border-white/[0.06]">
                  {(
                    [
                      { id: 'single-line', label: '1 Line' },
                      { id: 'two-line', label: '2-Line' },
                      { id: 'multi-line', label: 'Multi' },
                      { id: 'word-by-word', label: '1 Word' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        onUpdateClip(selectedClip.id, {
                          textConfig: {
                            ...selectedClip.textConfig!,
                            captionLineMode: item.id as CaptionLineMode,
                          },
                        })
                      }
                      className={`glow-btn py-1 text-[10px] rounded border border-transparent ${
                        (selectedClip.textConfig?.captionLineMode ?? 'single-line') === item.id
                          ? 'bg-[#1A2130] text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <span className="block text-xs text-slate-400">
                  Active Speech Effect (Box &amp; Color)
                </span>
                <select
                  value={
                    selectedClip.textConfig.captionActiveMode ??
                    (selectedClip.textConfig.captionWordHighlight ? 'word-color' : 'none')
                  }
                  onChange={(e) => {
                    const mode = e.target.value as CaptionActiveMode;
                    onUpdateClip(selectedClip.id, {
                      textConfig: {
                        ...selectedClip.textConfig!,
                        captionActiveMode: mode,
                        captionWordHighlight: mode !== 'none',
                      },
                    });
                  }}
                  className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
                >
                  <option value="none">Standard (No Active Word FX)</option>
                  <option value="word-color">Active Color Changer</option>
                  <option value="active-box">Active Speech Box</option>
                  <option value="active-box-scale">Pop + Active Speech Box</option>
                  <option value="underline-bar">Active Word Underline</option>
                  <option value="progressive-fill">Progressive Word Fill</option>
                </select>
              </div>

              <div className="space-y-1">
                <span className="block text-xs text-slate-400">Caption Placement (Move Anywhere)</span>
                <div className="grid grid-cols-4 gap-1 p-1 bg-[#07090F] rounded-lg border border-white/[0.06]">
                  {(
                    [
                      { id: 'bottom', label: 'Bottom' },
                      { id: 'center', label: 'Center' },
                      { id: 'top', label: 'Top' },
                      { id: 'custom', label: 'Free' },
                    ] as const
                  ).map((pos) => (
                    <button
                      key={pos.id}
                      type="button"
                      onClick={() => {
                        const margin = selectedClip.textConfig?.captionSafeMargin ?? 10;
                        const nextY =
                          pos.id === 'custom'
                            ? selectedClip.y
                            : getYForCaptionPosition(pos.id as CaptionPositionPreset, margin, selectedClip.y);
                        const nextX = pos.id === 'custom' ? selectedClip.x : 0;
                        onUpdateClip(selectedClip.id, {
                          x: nextX,
                          y: nextY,
                          textConfig: {
                            ...selectedClip.textConfig!,
                            isCaption: true,
                            captionPosition: pos.id as CaptionPositionPreset,
                            captionX: nextX,
                            captionY: nextY,
                          },
                        });
                      }}
                      className={`glow-btn py-1 text-[10px] rounded border border-transparent ${
                        (selectedClip.textConfig?.captionPosition ?? 'bottom') === pos.id
                          ? 'bg-[#1A2130] text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {pos.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <SliderRow
                  label="Pos X"
                  value={selectedClip.x}
                  min={-80}
                  max={80}
                  step={0.5}
                  allowDirectInput
                  inputMin={-100}
                  inputMax={100}
                  unit="%"
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, {
                      x: val,
                      textConfig: {
                        ...selectedClip.textConfig!,
                        captionPosition: 'custom',
                        captionX: val,
                        captionY: selectedClip.y,
                      },
                    })
                  }
                />
                <SliderRow
                  label="Pos Y"
                  value={selectedClip.y}
                  min={-80}
                  max={80}
                  step={0.5}
                  allowDirectInput
                  inputMin={-100}
                  inputMax={100}
                  unit="%"
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, {
                      y: val,
                      textConfig: {
                        ...selectedClip.textConfig!,
                        captionPosition: 'custom',
                        captionX: selectedClip.x,
                        captionY: val,
                      },
                    })
                  }
                />
              </div>

              <div className="space-y-1">
                <span className="block text-xs text-slate-400">Language Direction</span>
                <div className="grid grid-cols-3 gap-1 p-1 bg-[#07090F] rounded-lg border border-white/[0.06]">
                  {(['auto', 'ltr', 'rtl'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() =>
                        onUpdateClip(selectedClip.id, {
                          textConfig: {
                            ...selectedClip.textConfig!,
                            textDirection: dir,
                          },
                        })
                      }
                      className={`glow-btn py-1 text-[11px] rounded border border-transparent uppercase font-mono ${
                        (selectedClip.textConfig?.textDirection ?? 'auto') === dir
                          ? 'bg-[#1A2130] text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {dir}
                    </button>
                  ))}
                </div>
              </div>

              <SliderRow
                label="Safe Margin"
                value={selectedClip.textConfig.captionSafeMargin ?? 10}
                min={4}
                max={24}
                unit="%"
                onChange={(val) => {
                  const pos = selectedClip.textConfig?.captionPosition ?? 'bottom';
                  onUpdateClip(selectedClip.id, {
                    ...(pos !== 'custom' ? { y: getYForCaptionPosition(pos, val) } : {}),
                    textConfig: {
                      ...selectedClip.textConfig!,
                      captionSafeMargin: val,
                    },
                  });
                }}
              />

              <SliderRow
                label="Outline Width (Optional)"
                value={selectedClip.textConfig.captionOutlineWidth ?? 0}
                min={0}
                max={14}
                unit="px"
                onChange={(val) =>
                  onUpdateClip(selectedClip.id, {
                    textConfig: { ...selectedClip.textConfig!, captionOutlineWidth: val },
                  })
                }
              />

              <div className="grid grid-cols-4 gap-2">
                <label className="space-y-1">
                  <span className="block text-[10px] text-slate-400 truncate">Outline</span>
                  <input
                    type="color"
                    value={selectedClip.textConfig.captionOutlineColor ?? '#050608'}
                    onChange={(e) =>
                      onUpdateClip(selectedClip.id, {
                        textConfig: {
                          ...selectedClip.textConfig!,
                          captionOutlineColor: e.target.value,
                        },
                      })
                    }
                    className="w-full h-7 rounded bg-[#07090F] border border-white/[0.1] cursor-pointer p-0.5"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[10px] text-slate-400 truncate">Word</span>
                  <input
                    type="color"
                    value={selectedClip.textConfig.captionHighlightColor ?? '#FACC15'}
                    onChange={(e) =>
                      onUpdateClip(selectedClip.id, {
                        textConfig: {
                          ...selectedClip.textConfig!,
                          captionHighlightColor: e.target.value,
                          captionWordHighlight: true,
                          ...(!selectedClip.textConfig!.captionActiveMode ||
                          selectedClip.textConfig!.captionActiveMode === 'none'
                            ? { captionActiveMode: 'word-color' as const }
                            : {}),
                        },
                      })
                    }
                    className="w-full h-7 rounded bg-[#07090F] border border-white/[0.1] cursor-pointer p-0.5"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[10px] text-slate-400 truncate">Active Box</span>
                  <input
                    type="color"
                    value={selectedClip.textConfig.captionActiveBoxColor ?? '#0EA5E9'}
                    onChange={(e) =>
                      onUpdateClip(selectedClip.id, {
                        textConfig: {
                          ...selectedClip.textConfig!,
                          captionActiveBoxColor: e.target.value,
                          captionWordHighlight: true,
                          ...(selectedClip.textConfig!.captionActiveMode !== 'active-box' &&
                          selectedClip.textConfig!.captionActiveMode !== 'active-box-scale'
                            ? { captionActiveMode: 'active-box' as const }
                            : {}),
                        },
                      })
                    }
                    className="w-full h-7 rounded bg-[#07090F] border border-white/[0.1] cursor-pointer p-0.5"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[10px] text-slate-400 truncate">Box BG</span>
                  <input
                    type="color"
                    value={selectedClip.textConfig.captionBgColor ?? '#090B10'}
                    onChange={(e) =>
                      onUpdateClip(selectedClip.id, {
                        textConfig: {
                          ...selectedClip.textConfig!,
                          captionBgColor: e.target.value,
                        },
                      })
                    }
                    className="w-full h-7 rounded bg-[#07090F] border border-white/[0.1] cursor-pointer p-0.5"
                  />
                </label>
              </div>

              {(selectedClip.textConfig.captionActiveMode === 'active-box' ||
                selectedClip.textConfig.captionActiveMode === 'active-box-scale') && (
                <SliderRow
                  label="Active Box Radius"
                  value={selectedClip.textConfig.captionActiveBoxRadius ?? 10}
                  min={0}
                  max={24}
                  unit="px"
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, {
                      textConfig: { ...selectedClip.textConfig!, captionActiveBoxRadius: val },
                    })
                  }
                />
              )}

              <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                <span>Active Speech Highlight</span>
                <input
                  type="checkbox"
                  checked={Boolean(selectedClip.textConfig.captionWordHighlight)}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      textConfig: {
                        ...selectedClip.textConfig!,
                        captionWordHighlight: e.target.checked,
                        captionActiveMode: e.target.checked
                          ? selectedClip.textConfig!.captionActiveMode &&
                            selectedClip.textConfig!.captionActiveMode !== 'none'
                            ? selectedClip.textConfig!.captionActiveMode
                            : 'word-color'
                          : 'none',
                      },
                    })
                  }
                  className="accent-sky-400 w-4 h-4 rounded"
                />
              </label>

              <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                <span>ALL CAPS Text</span>
                <input
                  type="checkbox"
                  checked={Boolean(selectedClip.textConfig.captionUppercase)}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      textConfig: {
                        ...selectedClip.textConfig!,
                        captionUppercase: e.target.checked,
                      },
                    })
                  }
                  className="accent-sky-400 w-4 h-4 rounded"
                />
              </label>
            </div>
          </div>
        )}

        {/* Sticker Settings */}
        {isSticker && selectedClip.stickerConfig && showSection('sticker settings label emoji size scale rotation opacity color badge audio wave equalizer mp3 player lower third social platform blend splice mode darken multiply burn lighten screen dodge add overlay soft hard contrast difference exclusion hue saturation luminosity') && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-fuchsia-200 flex items-center gap-1.5">
                <Smile className="w-3.5 h-3.5 text-fuchsia-300" />
                <span>Sticker Settings</span>
              </span>
              <span className="text-[10px] font-mono text-slate-400">
                {selectedClip.stickerConfig.category}
              </span>
            </div>

            {selectedClip.stickerConfig.kind === 'audio-wave' && (
              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">Audio Wave Style</label>
                <select
                  value={selectedClip.stickerConfig.waveStyle ?? 'classic-bars'}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      stickerConfig: {
                        ...selectedClip.stickerConfig!,
                        waveStyle: e.target.value as AudioWaveStyle,
                      },
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-fuchsia-400"
                >
                  {AUDIO_WAVE_STYLE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {selectedClip.stickerConfig.kind === 'social-lower-third' && (
              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">Lower Third Style</label>
                <select
                  value={selectedClip.stickerConfig.lowerThirdVariant ?? 'ring-orbit'}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      stickerConfig: {
                        ...selectedClip.stickerConfig!,
                        lowerThirdVariant: e.target.value as LowerThirdVariant,
                      },
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-fuchsia-400"
                >
                  {LOWER_THIRD_STYLE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 @[230px]:grid-cols-[1fr_76px] gap-2">
              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  {selectedClip.stickerConfig.kind === 'social-lower-third'
                    ? 'Handle / Text (Optional)'
                    : 'Label'}
                </label>
                <input
                  type="text"
                  value={selectedClip.stickerConfig.label}
                  onChange={(e) => {
                    const nextLabel = e.target.value;
                    onUpdateClip(selectedClip.id, {
                      name: nextLabel || 'Sticker',
                      stickerConfig: {
                        ...selectedClip.stickerConfig!,
                        label: nextLabel,
                      },
                    });
                  }}
                  placeholder={
                    selectedClip.stickerConfig.kind === 'social-lower-third'
                      ? '@yourhandle (optional)'
                      : undefined
                  }
                  className="w-full px-2.5 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-fuchsia-400"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">Emoji</label>
                <input
                  type="text"
                  value={selectedClip.stickerConfig.emoji ?? ''}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      stickerConfig: {
                        ...selectedClip.stickerConfig!,
                        emoji: e.target.value,
                      },
                    })
                  }
                  placeholder="🔥"
                  className="w-full px-2.5 py-1.5 text-xs text-center text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-fuchsia-400"
                />
              </div>
            </div>

            <SliderRow
              label="Sticker Size"
              value={selectedClip.stickerConfig.size}
              min={24}
              max={360}
              allowDirectInput
              unit="px"
              onChange={(val) =>
                onUpdateClip(selectedClip.id, {
                  stickerConfig: {
                    ...selectedClip.stickerConfig!,
                    size: val,
                  },
                })
              }
            />

            <StageAlignStrip
              onAlign={(patch) => onUpdateClip(selectedClip.id, patch)}
              onResetScale={() => onUpdateClip(selectedClip.id, { scale: 100, scaleX: 100, scaleY: 100 })}
            />

            <SliderRow
              label="Scale"
              value={selectedClip.scale}
              min={10}
              max={500}
              allowDirectInput
              inputMin={10}
              inputMax={1000}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { scale: val })}
            />
            <SliderRow
              label="Rotation"
              value={selectedClip.rotation ?? 0}
              min={-180}
              max={180}
              unit="°"
              onChange={(val) => onUpdateClip(selectedClip.id, { rotation: val })}
            />
            <SliderRow
              label="Opacity"
              value={selectedClip.opacity}
              min={0}
              max={100}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { opacity: val })}
            />

            <div className="p-2.5 rounded-lg bg-[#090C13] border border-white/[0.08]">
              <BlendSplicePanel
                compact
                accent="fuchsia"
                blendMode={selectedClip.blendMode ?? 'normal'}
                blendIntensity={selectedClip.blendIntensity ?? 100}
                onChangeBlendMode={(mode) => onUpdateClip(selectedClip.id, { blendMode: mode })}
                onChangeBlendIntensity={(val) =>
                  onUpdateClip(selectedClip.id, { blendIntensity: val })
                }
                onReset={() =>
                  onUpdateClip(selectedClip.id, { blendMode: 'normal', blendIntensity: 100 })
                }
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="block text-[10px] text-slate-400 truncate">Primary</span>
                <input
                  type="color"
                  value={selectedClip.stickerConfig.primaryColor}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      stickerConfig: {
                        ...selectedClip.stickerConfig!,
                        primaryColor: e.target.value,
                      },
                    })
                  }
                  className="w-full h-7 rounded bg-[#07090F] border border-white/[0.1] cursor-pointer p-0.5"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[10px] text-slate-400 truncate">Accent</span>
                <input
                  type="color"
                  value={selectedClip.stickerConfig.accentColor}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      stickerConfig: {
                        ...selectedClip.stickerConfig!,
                        accentColor: e.target.value,
                      },
                    })
                  }
                  className="w-full h-7 rounded bg-[#07090F] border border-white/[0.1] cursor-pointer p-0.5"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[10px] text-slate-400 truncate">Text</span>
                <input
                  type="color"
                  value={selectedClip.stickerConfig.textColor}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      stickerConfig: {
                        ...selectedClip.stickerConfig!,
                        textColor: e.target.value,
                      },
                    })
                  }
                  className="w-full h-7 rounded bg-[#07090F] border border-white/[0.1] cursor-pointer p-0.5"
                />
              </label>
            </div>

            <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
              <span>Show Badge Card</span>
              <input
                type="checkbox"
                checked={selectedClip.stickerConfig.showBadgeBg}
                onChange={(e) =>
                  onUpdateClip(selectedClip.id, {
                    stickerConfig: {
                      ...selectedClip.stickerConfig!,
                      showBadgeBg: e.target.checked,
                    },
                  })
                }
                className="accent-fuchsia-400 w-4 h-4 rounded"
              />
            </label>
          </div>
        )}

        {/* Background Blur & Frame Fit (Shorts / Non-Fullscreen Clips) */}
        {isVisual && showSection('background bg blur black bars fit contain cover fill color short vertical') && (() => {
          const fitMode = selectedClip.mediaFitMode ?? 'cover';
          const bgMode = selectedClip.bgFillMode ?? 'none';
          const bgBlur = selectedClip.bgBlurStrength ?? 45;
          const bgColor = selectedClip.bgColor ?? '#0B1120';

          return (
            <div className="pt-3 border-t border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-teal-400" />
                  <span>Background &amp; Fit</span>
                </span>
                {onApplyBgFillToAll && (
                  <button
                    type="button"
                    onClick={() =>
                      onApplyBgFillToAll({
                        mediaFitMode: fitMode,
                        bgFillMode: bgMode,
                        bgBlurStrength: bgBlur,
                        bgColor,
                      })
                    }
                    className="glow-btn h-5.5 px-2 rounded text-[10px] font-medium text-teal-200 bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/35 whitespace-nowrap"
                    title="Apply background blur & fit to all visual clips"
                  >
                    Apply All
                  </button>
                )}
              </div>

              <div className={`grid ${onAutoFocusClip ? 'grid-cols-3' : 'grid-cols-2'} gap-1`}>
                {([
                  { id: 'cover', label: 'Fill Screen' },
                  { id: 'contain', label: 'Fit Full' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateClip(selectedClip.id, { mediaFitMode: opt.id })}
                    className={`glow-btn h-6 rounded text-[10px] font-medium border transition-colors whitespace-nowrap ${
                      fitMode === opt.id
                        ? 'bg-sky-500/20 border-sky-400/50 text-sky-100'
                        : 'bg-[#111622] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                {onAutoFocusClip && (
                  <button
                    type="button"
                    onClick={() => onAutoFocusClip(selectedClip.id)}
                    title="Auto-focus & follow movement on the main scene across this clip"
                    className={`glow-btn h-6 rounded text-[10px] font-medium border transition-colors whitespace-nowrap ${
                      selectedClip.smartReframe
                        ? 'bg-teal-500/20 border-teal-400/45 text-teal-100'
                        : 'bg-[#111622] border-white/[0.08] text-slate-300 hover:text-white'
                    }`}
                  >
                    Focus Motion
                  </button>
                )}
              </div>

              {onAutoFocusAllClips && (
                <button
                  type="button"
                  onClick={onAutoFocusAllClips}
                  title="Follow main scene movement across ALL visual clips on timeline"
                  className="glow-btn w-full h-6 rounded text-[10px] font-medium border bg-teal-500/12 hover:bg-teal-500/22 border-teal-400/35 text-teal-200 transition-colors"
                >
                  Auto Focus &amp; Follow Movement (All Clips)
                </button>
              )}

              <div className="grid grid-cols-3 gap-1">
                {([
                  { id: 'none', label: 'Black' },
                  { id: 'blur', label: 'Blur BG' },
                  { id: 'color', label: 'Color' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onUpdateClip(selectedClip.id, {
                        bgFillMode: opt.id,
                        ...(opt.id === 'blur' ? { bgBlurStrength: bgBlur } : {}),
                        ...(opt.id === 'color' ? { bgColor } : {}),
                      })
                    }
                    className={`glow-btn h-6 rounded text-[10px] font-medium border transition-colors whitespace-nowrap ${
                      bgMode === opt.id
                        ? 'bg-teal-500/20 border-teal-400/50 text-teal-100'
                        : 'bg-[#111622] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {bgMode === 'blur' && (
                <SliderRow
                  label="Blur Strength"
                  value={bgBlur}
                  min={5}
                  max={100}
                  unit="%"
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, { bgBlurStrength: val }, false)
                  }
                />
              )}

              {bgMode === 'color' && (
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1">
                    {['#0B1120', '#18181B', '#1E293B', '#0F172A', '#FFFFFF'].map((sw) => (
                      <button
                        key={sw}
                        type="button"
                        onClick={() => onUpdateClip(selectedClip.id, { bgColor: sw })}
                        className={`w-5 h-5 rounded border transition-transform ${
                          bgColor.toLowerCase() === sw.toLowerCase()
                            ? 'border-teal-300 scale-110'
                            : 'border-white/20'
                        }`}
                        style={{ backgroundColor: sw }}
                        title={sw}
                      />
                    ))}
                  </div>
                  <input
                    type="color"
                    value={bgColor}
                    onChange={(e) => onUpdateClip(selectedClip.id, { bgColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-white/15 rounded cursor-pointer p-0"
                    title="Pick custom background color"
                  />
                </div>
              )}
            </div>
          );
        })()}

        {/* Dedicated Splice / Blending Mode (Visual Clips) */}
        {isVisual && showSection('blending splice mode normal darken multiply color burn linear darker lighten screen dodge add lighter overlay soft hard vivid linear pin mix difference exclusion subtract divide hue saturation color luminosity opacity dark light') && (
          <div className="p-2.5 rounded-lg bg-[#090C13] border border-white/[0.08]">
            <BlendSplicePanel
              blendMode={selectedClip.blendMode ?? 'normal'}
              blendIntensity={selectedClip.blendIntensity ?? 100}
              opacity={selectedClip.opacity}
              onChangeBlendMode={(mode) => onUpdateClip(selectedClip.id, { blendMode: mode })}
              onChangeBlendIntensity={(val) =>
                onUpdateClip(selectedClip.id, { blendIntensity: val })
              }
              onChangeOpacity={(val) => onUpdateClip(selectedClip.id, { opacity: val })}
              onReset={() =>
                onUpdateClip(selectedClip.id, { blendMode: 'normal', blendIntensity: 100 })
              }
            />
          </div>
        )}

        {/* Glowing Color Effects & Visual FX (Visual, Title & Sticker Clips) */}
        {isRenderable && showSection('glow visual effects fx blur motion blur stabilization shake mosaic glitch neon') && (() => {
          const isVideoClip = isVisual && selectedAsset?.type === 'video';
          const activeMotionBlur =
            selectedClip.motionBlur ??
            (activeFxPreset === 'motion-blur' ? activeFxIntensity : 0);
          const isMotionBlurOn = activeMotionBlur > 0 || activeFxPreset === 'motion-blur';
          const activeStabilization = selectedClip.stabilization ?? 0;
          const isStabilizationOn = activeStabilization > 0;

          return (
          <div className={`space-y-3.5 ${isTitle || isSticker ? 'pt-4 border-t border-white/[0.08]' : ''}`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                <span>Glow & Visual Effects</span>
              </span>
              {(activeGlowIntensity > 0 || activeFxPreset !== 'none' || activeMotionBlur > 0 || activeStabilization > 0) && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateClip(selectedClip.id, {
                      motionBlur: 0,
                      stabilization: 0,
                      ...buildVisualEffectClipPatch('none', selectedClip, { glowIntensity: 0 }),
                    })
                  }
                  className="glow-btn px-2 py-0.5 rounded text-[11px] text-slate-400 hover:text-white border border-transparent"
                >
                  Clear FX
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs text-slate-400">Glow Color</span>
              <div className="flex flex-wrap items-center gap-2">
                {GLOW_COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() =>
                      onUpdateClip(selectedClip.id, {
                        glowColor: hex,
                        glowIntensity: activeGlowIntensity > 0 ? activeGlowIntensity : 55,
                      })
                    }
                    className={`w-6 h-6 rounded-full border transition-transform ${
                      activeGlowColor.toUpperCase() === hex
                        ? 'border-white scale-110'
                        : 'border-white/20 hover:scale-105'
                    }`}
                    style={{
                      backgroundColor: hex,
                      boxShadow: `0 0 12px ${hex}99`,
                    }}
                    title={hex}
                  />
                ))}
                <input
                  type="color"
                  value={activeGlowColor}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, {
                      glowColor: e.target.value,
                      glowIntensity: activeGlowIntensity > 0 ? activeGlowIntensity : 55,
                    })
                  }
                  className="w-6 h-6 rounded bg-transparent cursor-pointer border-0 p-0"
                  title="Pick any custom glow color"
                />
              </div>
            </div>

            <SliderRow
              label="Glow Intensity"
              value={activeGlowIntensity}
              min={0}
              max={100}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { glowIntensity: val })}
            />

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">
                Famous Effect (Blur, Mosaic & FX)
              </label>
              <InspectorSearchInput
                value={fxSearch}
                onChange={setFxSearch}
                placeholder="Search effects (glow, blur, glitch)..."
              />
              <select
                value={activeFxPreset}
                onChange={(e) => {
                  const fxId = e.target.value as VisualEffectPreset;
                  onUpdateClip(selectedClip.id, buildVisualEffectClipPatch(fxId, selectedClip));
                }}
                className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
              >
                {filteredAvailableEffects.map((fx) => (
                  <option key={fx.id} value={fx.id}>
                    {fx.id === 'none' ? 'Clean (None)' : `${fx.label} (${fx.category})`}
                  </option>
                ))}
              </select>
            </div>

            {activeFxPreset !== 'none' && (
              <SliderRow
                label="Effect Strength"
                value={activeFxIntensity}
                min={0}
                max={100}
                unit="%"
                onChange={(val) => onUpdateClip(selectedClip.id, { fxIntensity: val })}
              />
            )}

            {isVideoClip && (
              <div className="p-2.5 rounded-lg bg-[#07090F]/80 border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                    <Wind className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Motion Blur</span>
                  </span>
                  <button
                    type="button"
                    aria-pressed={isMotionBlurOn}
                    onClick={() =>
                      onUpdateClip(
                        selectedClip.id,
                        isMotionBlurOn
                          ? {
                              motionBlur: 0,
                              ...(activeFxPreset === 'motion-blur'
                                ? { fxPreset: 'none', fxIntensity: 0 }
                                : {}),
                            }
                          : { motionBlur: 60 }
                      )
                    }
                    className={`glow-btn px-2.5 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                      isMotionBlurOn
                        ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                        : 'bg-[#111622] border-white/[0.1] text-slate-400 hover:text-white'
                    }`}
                  >
                    {isMotionBlurOn ? 'On' : 'Off'}
                  </button>
                </div>
                <SliderRow
                  label="Blur Intensity"
                  value={activeMotionBlur}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, {
                      motionBlur: val,
                      ...(activeFxPreset === 'motion-blur' ? { fxIntensity: val } : {}),
                    })
                  }
                />
              </div>
            )}

            {isVideoClip && (
              <div className="p-2.5 rounded-lg bg-[#07090F]/80 border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                    <Crosshair className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Video Stabilization</span>
                  </span>
                  <button
                    type="button"
                    aria-pressed={isStabilizationOn}
                    onClick={() =>
                      onUpdateClip(selectedClip.id, {
                        stabilization: isStabilizationOn ? 0 : 65,
                      })
                    }
                    className={`glow-btn px-2.5 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                      isStabilizationOn
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                        : 'bg-[#111622] border-white/[0.1] text-slate-400 hover:text-white'
                    }`}
                  >
                    {isStabilizationOn ? 'On' : 'Off'}
                  </button>
                </div>
                <SliderRow
                  label="Stabilization Strength"
                  value={activeStabilization}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, {
                      stabilization: val,
                    })
                  }
                />
                {isStabilizationOn && (
                  <p className="text-[10.5px] text-slate-500">
                    Adaptive frame-shift smoothing with +{Math.round(activeStabilization * 0.09)}% crop margin.
                  </p>
                )}
              </div>
            )}
          </div>
          );
        })()}

        {/* Chroma Key & Background Cutout (Visual / Video Clips) */}
        {isVisual && showSection('chroma key cutout green screen background removal spill tolerance model feather') && (() => {
          const isChromaOn = Boolean(selectedClip.chromaKeyEnabled);
          const isCutoutOn = Boolean(selectedClip.bgRemovalCutout);
          const chromaColor = selectedClip.chromaKeyColor ?? '#00b140';
          const chromaTol = selectedClip.chromaKeyTolerance ?? 35;
          const chromaSpill = selectedClip.chromaKeySpill ?? 20;
          const activeCutoutModel: CutoutModelMode = selectedClip.cutoutModel ?? 'auto';
          const edgeFeather = selectedClip.cutoutEdgeFeather ?? 1.2;
          const edgeShrink = selectedClip.cutoutEdgeShrink ?? 0;

          return (
            <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Chroma Key & BG Cutout</span>
                </span>
                {(isChromaOn || isCutoutOn) && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateClip(selectedClip.id, {
                        chromaKeyEnabled: false,
                        bgRemovalCutout: false,
                      })
                    }
                    className="glow-btn px-2 py-0.5 rounded text-[11px] text-slate-400 hover:text-white border border-transparent"
                  >
                    Reset
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateClip(selectedClip.id, {
                      chromaKeyEnabled: !isChromaOn,
                      bgRemovalCutout: false,
                    })
                  }
                  className={`h-6.5 px-2 rounded-md text-[10.5px] font-medium border transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
                    isChromaOn
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'bg-[#07090F] text-slate-400 hover:text-white border-white/[0.09]'
                  }`}
                >
                  <span>Chroma Key</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextCutout = !isCutoutOn;
                    if (nextCutout && selectedAsset?.type === 'video') {
                      void ensureMediaPipeVideoSegmenter();
                    }
                    onUpdateClip(selectedClip.id, {
                      bgRemovalCutout: nextCutout,
                      chromaKeyEnabled: false,
                      cutoutModel: selectedClip.cutoutModel ?? 'auto',
                      cutoutEdgeFeather: selectedClip.cutoutEdgeFeather ?? 1.2,
                      cutoutEdgeShrink: selectedClip.cutoutEdgeShrink ?? 0,
                    });
                  }}
                  className={`h-6.5 px-2 rounded-md text-[10.5px] font-medium border transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
                    isCutoutOn
                      ? 'bg-sky-500/20 text-sky-200 border-sky-400/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'bg-[#07090F] text-slate-400 hover:text-white border-white/[0.09]'
                  }`}
                >
                  <span>BG Cutout AI</span>
                </button>
              </div>

              {isChromaOn && (
                <div className="p-3 rounded-lg bg-[#07090F]/90 border border-emerald-500/30 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-300">Key Screen Color</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onUpdateClip(selectedClip.id, { chromaKeyColor: '#00b140' })}
                        className={`w-5 h-5 rounded-full border ${chromaColor === '#00b140' ? 'border-white scale-110' : 'border-white/20'}`}
                        style={{ backgroundColor: '#00b140' }}
                        title="Green Screen"
                      />
                      <button
                        type="button"
                        onClick={() => onUpdateClip(selectedClip.id, { chromaKeyColor: '#0055ff' })}
                        className={`w-5 h-5 rounded-full border ${chromaColor === '#0055ff' ? 'border-white scale-110' : 'border-white/20'}`}
                        style={{ backgroundColor: '#0055ff' }}
                        title="Blue Screen"
                      />
                      <input
                        type="color"
                        value={chromaColor}
                        onChange={(e) => onUpdateClip(selectedClip.id, { chromaKeyColor: e.target.value })}
                        className="w-6 h-6 rounded bg-transparent cursor-pointer border-0 p-0"
                      />
                    </div>
                  </div>
                  <SliderRow
                    label="Color Tolerance"
                    value={chromaTol}
                    min={5}
                    max={85}
                    unit="%"
                    onChange={(val) => onUpdateClip(selectedClip.id, { chromaKeyTolerance: val })}
                  />
                  <SliderRow
                    label="Spill Reduction"
                    value={chromaSpill}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(val) => onUpdateClip(selectedClip.id, { chromaKeySpill: val })}
                  />
                </div>
              )}

              {isCutoutOn && (
                <div className="p-3 rounded-lg bg-[#07090F]/90 border border-sky-500/30 space-y-3">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-sky-300 font-medium truncate">
                      {cutoutStatus.engineLabel}
                      {cutoutStatus.state === 'loading' && typeof cutoutStatus.progress === 'number'
                        ? ` · ${cutoutStatus.progress}%`
                        : ''}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                        cutoutStatus.state === 'error'
                          ? 'bg-rose-500/20 text-rose-300'
                          : cutoutStatus.state === 'loading' || cutoutStatus.state === 'processing'
                          ? 'bg-amber-500/20 text-amber-200 animate-pulse'
                          : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {cutoutStatus.state === 'error'
                        ? 'Fallback'
                        : cutoutStatus.state === 'loading' || cutoutStatus.state === 'processing'
                        ? 'AI Running'
                        : 'Active'}
                    </span>
                  </div>

                  {cutoutStatus.state === 'error' && cutoutStatus.errorMessage && (
                    <p className="text-[10.5px] text-rose-300/90 leading-snug">
                      {cutoutStatus.errorMessage}
                    </p>
                  )}

                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-400">AI Cutout Model</label>
                    <select
                      value={activeCutoutModel}
                      onChange={(e) =>
                        onUpdateClip(selectedClip.id, {
                          cutoutModel: e.target.value as CutoutModelMode,
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0F17] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
                    >
                      <option value="auto">Auto Smart AI (ORMBG Studio + Hair AI)</option>
                      <option value="birefnet">BiRefNet Pro Ultra (Fine Hair, Fur & Edges)</option>
                      <option value="rmbg">ORMBG Studio HD (Fast Universal Matte)</option>
                      <option value="portrait">Portrait Hair AI (Real-Time Video GPU)</option>
                    </select>
                  </div>

                  <SliderRow
                    label="Edge Feather (Smooth)"
                    value={edgeFeather}
                    min={0}
                    max={8}
                    step={0.2}
                    unit="px"
                    onChange={(val) =>
                      onUpdateClip(selectedClip.id, { cutoutEdgeFeather: val })
                    }
                  />

                  <SliderRow
                    label="Edge Refine (Halo Trim)"
                    value={edgeShrink}
                    min={-15}
                    max={25}
                    step={1}
                    unit="%"
                    onChange={(val) =>
                      onUpdateClip(selectedClip.id, { cutoutEdgeShrink: val })
                    }
                  />

                  <p className="text-[10.5px] text-slate-400 leading-relaxed">
                    Guided matte refinement + color decontamination cleanly isolates hair strands, dark outfits, and soft edges with zero background halo.
                  </p>
                </div>
              )}
            </div>
          );
        })()}

        {/* Border & Outline Effect (Unified for Cutout Silhouette & Full Media Frame) */}
        {isVisual && showSection('border effect outline stroke radius width color silhouette glow dashed double gradient shadow electro') && (() => {
          const isBorderOn = Boolean(selectedClip.borderEnabled);
          const borderStyle = selectedClip.borderStyle ?? 'auto';
          const borderEffect: OutlineEffectPreset = selectedClip.borderEffect ?? 'solid';
          const effectMeta =
            OUTLINE_EFFECT_PRESETS.find((e) => e.id === borderEffect) ?? OUTLINE_EFFECT_PRESETS[0];
          const borderColor = selectedClip.borderColor ?? effectMeta.defaultColor;
          const borderSecondaryColor =
            selectedClip.borderSecondaryColor ?? effectMeta.defaultSecondaryColor;
          const borderWidth = selectedClip.borderWidth ?? 6;
          const borderRounded = selectedClip.borderRounded ?? 12;
          const borderOpacity = selectedClip.borderOpacity ?? 100;
          const hasExplicitCutout = Boolean(
            selectedClip.bgRemovalCutout || selectedClip.chromaKeyEnabled
          );

          return (
            <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                  <span>Outline & Border FX</span>
                </span>
                <button
                  type="button"
                  aria-pressed={isBorderOn}
                  onClick={() =>
                    onUpdateClip(selectedClip.id, {
                      borderEnabled: !isBorderOn,
                      borderWidth: isBorderOn ? selectedClip.borderWidth : 6,
                      borderRounded: isBorderOn ? selectedClip.borderRounded : 12,
                      borderEffect: selectedClip.borderEffect ?? 'solid',
                      borderStyle: selectedClip.borderStyle ?? 'auto',
                      ...(isBorderOn &&
                      (selectedClip.fxPreset === 'border' || selectedClip.fxPreset === 'outline')
                        ? { fxPreset: 'none', fxIntensity: 0 }
                        : {}),
                    })
                  }
                  className={`glow-btn px-2.5 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                    isBorderOn
                      ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                      : 'bg-[#111622] border-white/[0.1] text-slate-400 hover:text-white'
                  }`}
                >
                  {isBorderOn ? 'On' : 'Off'}
                </button>
              </div>

              {isBorderOn && (
                <div className="space-y-3 p-3 rounded-lg bg-[#07090F]/90 border border-white/[0.08]">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Apply Target</span>
                      <span className="text-sky-300/90 font-medium">
                        {borderStyle === 'auto'
                          ? hasExplicitCutout
                            ? 'Auto -> Character'
                            : 'Auto (Transparent / Border)'
                          : borderStyle === 'silhouette'
                          ? 'Character Outline'
                          : 'Frame Border'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() => onUpdateClip(selectedClip.id, { borderStyle: 'auto' })}
                        className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                          borderStyle === 'auto'
                            ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                            : 'bg-[#0B0F17] border-white/[0.08] text-slate-400 hover:text-white'
                        }`}
                      >
                        Auto
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateClip(selectedClip.id, { borderStyle: 'silhouette' })}
                        className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                          borderStyle === 'silhouette'
                            ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                            : 'bg-[#0B0F17] border-white/[0.08] text-slate-400 hover:text-white'
                        }`}
                      >
                        Outline
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateClip(selectedClip.id, { borderStyle: 'frame' })}
                        className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                          borderStyle === 'frame'
                            ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                            : 'bg-[#0B0F17] border-white/[0.08] text-slate-400 hover:text-white'
                        }`}
                      >
                        Border
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-[11px] text-slate-400">Outline Effect Style</span>
                    <div className="grid grid-cols-3 gap-1">
                      {OUTLINE_EFFECT_PRESETS.map((preset) => {
                        const isActive = borderEffect === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            title={preset.description}
                            onClick={() =>
                              onUpdateClip(selectedClip.id, {
                                borderEffect: preset.id,
                                borderColor: selectedClip.borderColor ?? preset.defaultColor,
                                borderSecondaryColor: preset.defaultSecondaryColor,
                              })
                            }
                            className={`h-6 px-1.5 rounded text-[10px] font-medium border transition-colors whitespace-nowrap truncate ${
                              isActive
                                ? 'bg-sky-500/25 border-sky-400/60 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                                : 'bg-[#0B0F17] border-white/[0.08] text-slate-400 hover:text-white hover:border-white/20'
                            }`}
                          >
                            {preset.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="flex items-center justify-between px-2 py-1.5 rounded bg-[#0B0F17] border border-white/[0.07]">
                      <span className="text-[11px] text-slate-300">Color</span>
                      <input
                        type="color"
                        value={borderColor}
                        onChange={(e) => onUpdateClip(selectedClip.id, { borderColor: e.target.value })}
                        className="w-6 h-5 rounded bg-transparent cursor-pointer border-0 p-0"
                      />
                    </div>
                    {effectMeta.usesSecondaryColor && (
                      <div className="flex items-center justify-between px-2 py-1.5 rounded bg-[#0B0F17] border border-white/[0.07]">
                        <span className="text-[11px] text-slate-300">Accent</span>
                        <input
                          type="color"
                          value={borderSecondaryColor}
                          onChange={(e) =>
                            onUpdateClip(selectedClip.id, { borderSecondaryColor: e.target.value })
                          }
                          className="w-6 h-5 rounded bg-transparent cursor-pointer border-0 p-0"
                        />
                      </div>
                    )}
                  </div>

                  <SliderRow
                    label="Thickness"
                    value={borderWidth}
                    min={1}
                    max={36}
                    unit="px"
                    onChange={(val) => onUpdateClip(selectedClip.id, { borderWidth: val })}
                  />
                  {borderStyle !== 'silhouette' && (
                    <SliderRow
                      label="Corner Radius"
                      value={borderRounded}
                      min={0}
                      max={64}
                      unit="px"
                      onChange={(val) => onUpdateClip(selectedClip.id, { borderRounded: val })}
                    />
                  )}
                  <SliderRow
                    label="Opacity"
                    value={borderOpacity}
                    min={10}
                    max={100}
                    unit="%"
                    onChange={(val) => onUpdateClip(selectedClip.id, { borderOpacity: val })}
                  />
                </div>
              )}
            </div>
          );
        })()}

        {/* Frame Overlay (Visual Clips) */}
        {isVisual && showSection('frame overlay border electro neon cinema thickness') && (
          <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-200">Frame Overlay</span>
              {activeFramePreset !== 'none' && (
                <button
                  type="button"
                  onClick={() => onUpdateClip(selectedClip.id, { framePreset: 'none' })}
                  className="glow-btn px-2 py-0.5 rounded text-[11px] text-slate-400 hover:text-white border border-transparent"
                >
                  Remove
                </button>
              )}
            </div>

            <InspectorSearchInput
              value={frameSearch}
              onChange={setFrameSearch}
              placeholder="Search frames (electro, neon, cinema)..."
            />

            <select
              value={activeFramePreset}
              onChange={(e) => {
                const frameId = e.target.value as FramePreset;
                const info = FRAME_PRESETS.find((f) => f.id === frameId);
                onUpdateClip(selectedClip.id, {
                  framePreset: frameId,
                  frameColor: info?.defaultColor ?? '#38BDF8',
                  frameThickness: selectedClip.frameThickness ?? 50,
                });
              }}
              className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
            >
              {filteredAvailableFrames.map((fr) => (
                <option key={fr.id} value={fr.id}>
                  {fr.label}
                </option>
              ))}
            </select>

            {activeFramePreset !== 'none' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-400">Frame Color</span>
                  <input
                    type="color"
                    value={activeFrameColor}
                    onChange={(e) =>
                      onUpdateClip(selectedClip.id, { frameColor: e.target.value })
                    }
                    className="w-7 h-6 rounded bg-transparent cursor-pointer border-0 p-0"
                  />
                </div>
                <SliderRow
                  label="Frame Size"
                  value={activeFrameThickness}
                  min={15}
                  max={100}
                  unit="%"
                  onChange={(val) => onUpdateClip(selectedClip.id, { frameThickness: val })}
                />
              </>
            )}
          </div>
        )}

        {/* Crop, Shapes & Free-Hand Mask (Visual Clips) */}
        {isVisual && showSection('crop left right top bottom video mask custom shape freehand free hand feather invert circle rectangle') && (() => {
          const activeMaskShape = selectedClip.maskShape ?? 'none';
          const cropL = selectedClip.cropLeft ?? 0;
          const cropR = selectedClip.cropRight ?? 0;
          const cropT = selectedClip.cropTop ?? 0;
          const cropB = selectedClip.cropBottom ?? 0;
          const hasAnyCrop = cropL > 0 || cropR > 0 || cropT > 0 || cropB > 0;
          const activeCustomMask =
            activeMaskShape === 'custom' && selectedClip.customMaskId
              ? customMasks.find((m) => m.id === selectedClip.customMaskId) ??
                (selectedClip.customMaskDataUrl
                  ? {
                      id: selectedClip.customMaskId,
                      name: 'Active Custom Mask',
                      dataUrl: selectedClip.customMaskDataUrl,
                      createdAt: 0,
                    }
                  : null)
              : null;

          return (
            <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
              {/* Directional Crop Controls */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Crop className="w-3.5 h-3.5 text-amber-400" />
                  <span>Crop &amp; Sides</span>
                </span>
                <div className="flex items-center gap-1">
                  {onChangeCanvasEditMode && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeCanvasEditMode(canvasEditMode === 'crop' ? 'transform' : 'crop')
                      }
                      className={`glow-btn px-2 py-0.5 rounded text-[10px] font-medium border ${
                        canvasEditMode === 'crop'
                          ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                          : 'bg-[#141822] border-white/[0.1] text-slate-300 hover:text-white'
                      }`}
                    >
                      {canvasEditMode === 'crop' ? 'Cropping On Screen' : 'Crop on Video'}
                    </button>
                  )}
                  {hasAnyCrop && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateClip(selectedClip.id, {
                          cropLeft: 0,
                          cropRight: 0,
                          cropTop: 0,
                          cropBottom: 0,
                        })
                      }
                      className="glow-btn px-1.5 py-0.5 rounded text-[10px] text-rose-300 hover:text-white border border-rose-500/25"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 @[240px]:grid-cols-2 gap-2.5">
                <SliderRow
                  label="Crop Left"
                  value={cropL}
                  min={0}
                  max={Math.max(0, 94 - cropR)}
                  unit="%"
                  onChange={(val) => onUpdateClip(selectedClip.id, { cropLeft: val })}
                />
                <SliderRow
                  label="Crop Right"
                  value={cropR}
                  min={0}
                  max={Math.max(0, 94 - cropL)}
                  unit="%"
                  onChange={(val) => onUpdateClip(selectedClip.id, { cropRight: val })}
                />
                <SliderRow
                  label="Crop Top"
                  value={cropT}
                  min={0}
                  max={Math.max(0, 94 - cropB)}
                  unit="%"
                  onChange={(val) => onUpdateClip(selectedClip.id, { cropTop: val })}
                />
                <SliderRow
                  label="Crop Bottom"
                  value={cropB}
                  min={0}
                  max={Math.max(0, 94 - cropT)}
                  unit="%"
                  onChange={(val) => onUpdateClip(selectedClip.id, { cropBottom: val })}
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-sky-400" />
                  <span>Shapes &amp; Free-Hand Mask</span>
                </span>
                {activeMaskShape !== 'none' && (
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateClip(selectedClip.id, {
                        maskShape: 'none',
                        customMaskId: undefined,
                        customMaskDataUrl: undefined,
                        freehandPoints: undefined,
                      });
                      if (canvasEditMode === 'freehand') onChangeCanvasEditMode?.('transform');
                    }}
                    className="glow-btn px-2 py-0.5 rounded text-[11px] text-slate-400 hover:text-white border border-transparent"
                  >
                    Remove
                  </button>
                )}
              </div>

              <InspectorSearchInput
                value={maskSearch}
                onChange={setMaskSearch}
                placeholder="Search mask shapes, freehand & custom..."
              />

              <select
                value={
                  activeMaskShape === 'custom' && selectedClip.customMaskId
                    ? `custom:${selectedClip.customMaskId}`
                    : activeMaskShape
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.startsWith('custom:')) {
                    const id = val.slice(7);
                    const found = customMasks.find((m) => m.id === id);
                    if (found) onApplyCustomMask(found);
                  } else {
                    const shape = val as MaskShape;
                    onUpdateClip(selectedClip.id, {
                      maskShape: shape,
                      maskCenterX: selectedClip.maskCenterX ?? 0,
                      maskCenterY: selectedClip.maskCenterY ?? 0,
                      maskWidth: selectedClip.maskWidth ?? 65,
                      maskHeight: selectedClip.maskHeight ?? 65,
                      maskFeather: selectedClip.maskFeather ?? 4,
                    });
                    if (shape === 'freehand') {
                      onChangeCanvasEditMode?.('freehand');
                    }
                  }
                }}
                className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
              >
                {filteredAvailableMasks.map((mk) => (
                  <option key={mk.id} value={mk.id}>
                    {mk.label}
                  </option>
                ))}
                {filteredCustomMasks.length > 0 && (
                  <optgroup label="My Custom Masks">
                    {filteredCustomMasks.map((cm) => (
                      <option key={cm.id} value={`custom:${cm.id}`}>
                        {cm.name} (Custom)
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>

              <div className="flex flex-nowrap items-center gap-1">
                {onChangeCanvasEditMode && (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeCanvasEditMode(canvasEditMode === 'freehand' ? 'transform' : 'freehand')
                    }
                    className={`glow-btn flex-1 h-6 px-1.5 text-[10px] font-medium rounded border flex items-center justify-center gap-1 whitespace-nowrap ${
                      canvasEditMode === 'freehand'
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                        : 'bg-[#141822] border-emerald-400/30 text-emerald-200'
                    }`}
                  >
                    <PenTool className="w-2.5 h-2.5 shrink-0" />
                    <span>{canvasEditMode === 'freehand' ? 'Done' : 'Free-Hand'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenCustomMaskModal}
                  className="glow-btn flex-1 h-6 px-1.5 text-[10px] font-medium rounded bg-[#141822] border border-sky-400/30 text-sky-200 flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Sparkles className="w-2.5 h-2.5 shrink-0" />
                  <span>Design / Upload</span>
                </button>
                {activeCustomMask && (
                  <button
                    type="button"
                    onClick={() => downloadCustomMaskPng(activeCustomMask)}
                    className="glow-btn h-6 px-1.5 text-[10px] font-medium rounded bg-[#141822] border border-white/[0.12] text-slate-200 flex items-center gap-1 whitespace-nowrap shrink-0"
                    title="Download active custom mask as PNG"
                  >
                    <Download className="w-2.5 h-2.5 text-sky-300" />
                    <span>PNG</span>
                  </button>
                )}
              </div>

              {activeMaskShape !== 'none' && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-1 @[240px]:grid-cols-2 gap-3">
                    <SliderRow
                      label="Center X"
                      value={selectedClip.maskCenterX ?? 0}
                      min={-50}
                      max={50}
                      unit="%"
                      onChange={(val) => onUpdateClip(selectedClip.id, { maskCenterX: val })}
                    />
                    <SliderRow
                      label="Center Y"
                      value={selectedClip.maskCenterY ?? 0}
                      min={-50}
                      max={50}
                      unit="%"
                      onChange={(val) => onUpdateClip(selectedClip.id, { maskCenterY: val })}
                    />
                  </div>
                  <div className="grid grid-cols-1 @[240px]:grid-cols-2 gap-3">
                    <SliderRow
                      label="Width"
                      value={selectedClip.maskWidth ?? 65}
                      min={10}
                      max={180}
                      unit="%"
                      onChange={(val) => onUpdateClip(selectedClip.id, { maskWidth: val })}
                    />
                    <SliderRow
                      label="Height"
                      value={selectedClip.maskHeight ?? 65}
                      min={10}
                      max={180}
                      unit="%"
                      onChange={(val) => onUpdateClip(selectedClip.id, { maskHeight: val })}
                    />
                  </div>
                  <SliderRow
                    label="Feather"
                    value={selectedClip.maskFeather ?? 4}
                    min={0}
                    max={60}
                    unit="px"
                    onChange={(val) => onUpdateClip(selectedClip.id, { maskFeather: val })}
                  />
                  <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                    <span>Invert Mask</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedClip.maskInvert)}
                      onChange={(e) =>
                        onUpdateClip(selectedClip.id, { maskInvert: e.target.checked })
                      }
                      className="accent-sky-400 w-4 h-4 rounded"
                    />
                  </label>
                </div>
              )}
            </div>
          );
        })()}

        {/* Keyframe Animation (Visual, Title & Sticker Clips) */}
        {isRenderable && showSection('keyframe animation interpolation easing bounce hold speed ramp preset smooth linear position scale rotation opacity') && (() => {
          const sortedKeyframes = [...(selectedClip.keyframes ?? [])].sort(
            (a, b) => a.time - b.time
          );
          const localPlayhead = Number(
            clamp(currentTime - selectedClip.startTime, 0, selectedClip.duration).toFixed(2)
          );
          const matchingKf = sortedKeyframes.find(
            (kf) => Math.abs(kf.time - localPlayhead) < 0.06
          );
          const prevKf = [...sortedKeyframes]
            .reverse()
            .find((kf) => kf.time < localPlayhead - 0.05);
          const nextKf = sortedKeyframes.find((kf) => kf.time > localPlayhead + 0.05);

          const handleUpsertKeyframe = () => {
            const payload: ClipKeyframe = {
              id: matchingKf ? matchingKf.id : uid('kf'),
              time: localPlayhead,
              x: selectedClip.x,
              y: selectedClip.y,
              scale: selectedClip.scale,
              opacity: selectedClip.opacity,
              rotation: selectedClip.rotation ?? 0,
              easing: kfEasing,
            };
            const nextList = matchingKf
              ? sortedKeyframes.map((k) => (k.id === matchingKf.id ? payload : k))
              : [...sortedKeyframes, payload];
            onUpdateClip(selectedClip.id, { keyframes: nextList });
          };

          const handleDeleteKeyframe = (kfId: string) => {
            onUpdateClip(selectedClip.id, {
              keyframes: sortedKeyframes.filter((k) => k.id !== kfId),
            });
          };

          const handleApplyPreset = (presetId: FamousKeyframePresetId) => {
            setSelectedKfPreset(presetId);
            const patch = buildFamousKeyframePresetPatch(selectedClip, presetId);
            onUpdateClip(selectedClip.id, patch);
          };

          return (
            <div className="pt-4 border-t border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Diamond className="w-3.5 h-3.5 text-amber-400" />
                  <span>Keyframe Animation</span>
                </span>
                <div className="flex items-center gap-2">
                  {sortedKeyframes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onUpdateClip(selectedClip.id, { keyframes: [] })}
                      className="glow-btn px-1.5 py-0.5 rounded text-[10px] text-slate-400 hover:text-rose-300 border border-transparent"
                      title="Remove all keyframes"
                    >
                      Clear All
                    </button>
                  )}
                  <span className="text-[11px] font-mono text-slate-400">
                    @{formatShortTime(localPlayhead)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!prevKf}
                  onClick={() => prevKf && onSeek(selectedClip.startTime + prevKf.time)}
                  className="glow-btn h-6 w-6 rounded bg-[#07090F] border border-white/[0.08] text-slate-300 hover:text-white disabled:opacity-35 flex items-center justify-center shrink-0"
                  title="Jump to previous keyframe"
                >
                  <ChevronLeft className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={handleUpsertKeyframe}
                  className="glow-btn flex-1 h-6 px-2 text-[10.5px] font-medium rounded bg-amber-500/15 border border-amber-400/40 text-amber-200 hover:text-white flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Diamond className="w-2.5 h-2.5" />
                  <span>{matchingKf ? 'Update Keyframe' : 'Add Keyframe'}</span>
                </button>
                <button
                  type="button"
                  disabled={!nextKf}
                  onClick={() => nextKf && onSeek(selectedClip.startTime + nextKf.time)}
                  className="glow-btn h-6 w-6 rounded bg-[#07090F] border border-white/[0.08] text-slate-300 hover:text-white disabled:opacity-35 flex items-center justify-center shrink-0"
                  title="Jump to next keyframe"
                >
                  <ChevronRight className="w-3 h-3" />
                </button>
              </div>

              {/* Famous Keyframe Presets */}
              <div className="space-y-1.5 p-2 rounded-lg bg-[#07090F]/80 border border-white/[0.07]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-300">
                    Famous Keyframe Presets
                  </span>
                  <span className="text-[10px] text-amber-300/80 font-mono">1-Click</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={selectedKfPreset}
                    onChange={(e) => setSelectedKfPreset(e.target.value as FamousKeyframePresetId)}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-[11px] text-slate-100 bg-[#0B0F17] border border-white/[0.1] rounded-md focus:outline-none focus:border-amber-400"
                  >
                    {FAMOUS_KEYFRAME_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleApplyPreset(selectedKfPreset)}
                    className="glow-btn px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-200 hover:text-white shrink-0"
                  >
                    Apply
                  </button>
                </div>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {(
                    [
                      { id: 'zoom-in-smooth', label: 'Zoom In' },
                      { id: 'ken-burns-drift', label: 'Ken Burns' },
                      { id: 'beat-pulse-loop', label: 'Beat Pulse' },
                      { id: 'pop-bounce-in', label: 'Pop Bounce' },
                      { id: 'impact-shake', label: 'Shake' },
                      { id: 'spin-360', label: '360° Spin' },
                    ] as Array<{ id: FamousKeyframePresetId; label: string }>
                  ).map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => handleApplyPreset(chip.id)}
                      className="glow-btn px-2 py-0.5 text-[10px] rounded bg-[#111622] border border-white/[0.08] text-slate-300 hover:text-amber-200 hover:border-amber-400/40"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Interpolation Curve (All 7 Easing Curves) */}
              <div className="space-y-1.5 text-[11px]">
                <span className="block text-slate-400">Interpolation Curve</span>
                <div className="flex flex-wrap gap-1 p-1 bg-[#07090F] rounded border border-white/[0.08]">
                  {KEYFRAME_EASING_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      title={opt.description}
                      onClick={() => {
                        setKfEasing(opt.id);
                        if (matchingKf) {
                          onUpdateClip(selectedClip.id, {
                            keyframes: sortedKeyframes.map((k) =>
                              k.id === matchingKf.id ? { ...k, easing: opt.id } : k
                            ),
                          });
                        }
                      }}
                      className={`glow-btn px-2 py-0.5 rounded text-[10px] border border-transparent ${
                        (matchingKf?.easing ?? kfEasing) === opt.id
                          ? 'bg-[#1A2130] text-sky-200 border-sky-400/30'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {sortedKeyframes.length > 0 ? (
                <div className="space-y-1 max-h-40 overflow-y-auto studio-scroll pr-0.5">
                  {sortedKeyframes.map((kf) => {
                    const isAtPlayhead = Math.abs(kf.time - localPlayhead) < 0.06;
                    const easingMeta = KEYFRAME_EASING_OPTIONS.find((e) => e.id === kf.easing);
                    return (
                      <div
                        key={kf.id}
                        className={`glow-card flex items-center justify-between gap-2 px-2 py-1 rounded text-[11px] border ${
                          isAtPlayhead
                            ? 'bg-amber-500/15 border-amber-400/50 text-amber-100'
                            : 'bg-[#07090F] border-white/[0.06] text-slate-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSeek(selectedClip.startTime + kf.time)}
                          className="no-multi-glow flex-1 text-left flex items-center gap-1.5 truncate"
                          title="Seek playhead to keyframe"
                        >
                          <Diamond className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                          <span className="font-mono">{kf.time.toFixed(2)}s</span>
                          <span className="text-[10px] text-sky-300/80 shrink-0">
                            {easingMeta?.label ?? kf.easing}
                          </span>
                          <span className="text-slate-500 truncate">
                            S:{Math.round(kf.scale)}% O:{Math.round(kf.opacity)}% R:{Math.round(kf.rotation)}°
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteKeyframe(kf.id)}
                          className="glow-btn text-slate-500 hover:text-rose-400 p-1 rounded border border-transparent"
                          title="Delete keyframe"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Move playhead & adjust Position, Scale, Rotation or Opacity, then add keyframes or pick a preset above.
                </p>
              )}
            </div>
          );
        })()}

        {/* Timing & Fades (All clips) */}
        {showSection('timing fades duration playback speed ramp montage hero bullet jump cut flash reverse freeze frame fade in fade out') && (
        <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
          <div className="text-xs font-medium text-slate-300">Timing & Fades</div>
          {(() => {
            const isBoundedMedia =
              selectedAsset?.type === 'video' || selectedAsset?.type === 'audio';
            const maxEditableDur = isBoundedMedia
              ? Math.max(
                  0.25,
                  Number(
                    (
                      (selectedAsset.duration - selectedClip.sourceOffset) /
                      Math.max(0.1, selectedClip.speed)
                    ).toFixed(2)
                  )
                )
              : 86400;
            return (
              <SliderRow
                label="Duration"
                value={selectedClip.duration}
                min={0.2}
                max={isBoundedMedia ? Math.max(0.25, maxEditableDur) : Math.max(60, Math.ceil(selectedClip.duration))}
                step={0.1}
                allowDirectInput
                inputMin={0.1}
                inputMax={maxEditableDur}
                unit="s"
                onChange={(val) => onUpdateClip(selectedClip.id, { duration: val })}
              />
            );
          })()}
          {!isTitle && !isSticker && (
            <>
              <SliderRow
                label="Playback Speed"
                value={selectedClip.speed}
                min={0.25}
                max={4}
                step={0.05}
                unit="x"
                onChange={(val) => onUpdateClip(selectedClip.id, { speed: val, speedRamp: 'none' })}
              />

              {/* Reverse & Freeze Frame */}
              {(selectedAsset?.type === 'video' || selectedAsset?.type === 'audio') && (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateClip(selectedClip.id, { reversed: !selectedClip.reversed })
                    }
                    className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg border text-[11px] font-medium transition-all ${
                      selectedClip.reversed
                        ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                        : 'bg-[#121620] border-white/[0.1] text-slate-300 hover:text-white hover:border-white/25'
                    }`}
                    title="Play clip backward in preview and export"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{selectedClip.reversed ? 'Reversed On' : 'Reverse'}</span>
                  </button>
                  {selectedAsset?.type === 'video' && onFreezeFrame && (
                    <button
                      type="button"
                      onClick={onFreezeFrame}
                      className="flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg border bg-[#121620] border-white/[0.1] text-slate-300 hover:text-cyan-200 hover:border-cyan-400/40 text-[11px] font-medium transition-all"
                      title="Capture current frame at playhead as a 2.5s freeze-frame image"
                    >
                      <Snowflake className="w-3.5 h-3.5 text-sky-300" />
                      <span>Freeze Frame</span>
                    </button>
                  )}
                </div>
              )}

              {/* Speed Ramp Presets */}
              {selectedAsset?.type === 'video' && onApplySpeedRamp && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10.5px] font-medium text-slate-400">
                      Speed Ramp Curve
                    </span>
                    {selectedClip.speedRamp && selectedClip.speedRamp !== 'none' && (
                      <span className="text-[10px] text-amber-300 font-medium capitalize">
                        {selectedClip.speedRamp}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {SPEED_RAMP_PRESETS.map((preset) => {
                      const active = (selectedClip.speedRamp ?? 'none') === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => onApplySpeedRamp(selectedClip.id, preset.id)}
                          title={preset.description}
                          className={`py-1.5 px-1.5 rounded-md border text-[10px] font-medium transition-all truncate ${
                            active
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                              : 'bg-[#111520] border-white/[0.08] text-slate-300 hover:text-white hover:border-white/25'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
          <div className="grid grid-cols-1 @[240px]:grid-cols-2 gap-3">
            <SliderRow
              label="Fade In"
              value={selectedClip.fadeIn}
              min={0}
              max={2}
              step={0.05}
              unit="s"
              onChange={(val) => onUpdateClip(selectedClip.id, { fadeIn: val })}
            />
            <SliderRow
              label="Fade Out"
              value={selectedClip.fadeOut}
              min={0}
              max={2}
              step={0.05}
              unit="s"
              onChange={(val) => onUpdateClip(selectedClip.id, { fadeOut: val })}
            />
          </div>
        </div>
        )}

        {/* Clip Animations (In, Out & Combo Loop for Visual, Title & Sticker Clips) */}
        {isRenderable && showSection('animations in out combo loop motion pan drift zoom bounce pulse shake spin') && (() => {
          const activeAnimIn = selectedClip.animationIn ?? 'none';
          const activeAnimOut = selectedClip.animationOut ?? 'none';
          const activeAnimCombo = selectedClip.animationCombo ?? 'none';
          const hasAnyAnim =
            activeAnimIn !== 'none' || activeAnimOut !== 'none' || activeAnimCombo !== 'none';

          return (
            <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-sky-400" />
                  <span>Animations (In, Out & Loop)</span>
                </span>
                {hasAnyAnim && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateClip(selectedClip.id, {
                        animationIn: 'none',
                        animationOut: 'none',
                        animationCombo: 'none',
                      })
                    }
                    className="glow-btn px-2 py-0.5 rounded text-[11px] text-slate-400 hover:text-white border border-transparent"
                  >
                    Clear
                  </button>
                )}
              </div>

              <InspectorSearchInput
                value={animSearch}
                onChange={setAnimSearch}
                placeholder="Search animations (bounce, slide, pulse)..."
              />

              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">In Animation</label>
                <select
                  value={activeAnimIn}
                  onChange={(e) => {
                    const val = e.target.value as ClipAnimationPreset;
                    const preset = ANIMATION_PRESETS.find((a) => a.id === val);
                    onUpdateClip(selectedClip.id, {
                      animationIn: val,
                      animationInDuration:
                        selectedClip.animationInDuration ?? preset?.defaultDuration ?? 0.5,
                    });
                  }}
                  className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
                >
                  <option value="none">None</option>
                  {availableInAnimations.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              {activeAnimIn !== 'none' && (
                <SliderRow
                  label="In Anim Duration"
                  value={selectedClip.animationInDuration ?? 0.5}
                  min={0.15}
                  max={2.5}
                  step={0.05}
                  unit="s"
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, { animationInDuration: val })
                  }
                />
              )}

              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">Out Animation</label>
                <select
                  value={activeAnimOut}
                  onChange={(e) => {
                    const val = e.target.value as ClipAnimationPreset;
                    const preset = ANIMATION_PRESETS.find((a) => a.id === val);
                    onUpdateClip(selectedClip.id, {
                      animationOut: val,
                      animationOutDuration:
                        selectedClip.animationOutDuration ?? preset?.defaultDuration ?? 0.5,
                    });
                  }}
                  className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
                >
                  <option value="none">None</option>
                  {availableOutAnimations.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              {activeAnimOut !== 'none' && (
                <SliderRow
                  label="Out Anim Duration"
                  value={selectedClip.animationOutDuration ?? 0.5}
                  min={0.15}
                  max={2.5}
                  step={0.05}
                  unit="s"
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, { animationOutDuration: val })
                  }
                />
              )}

              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">Combo / Loop Motion</label>
                <select
                  value={activeAnimCombo}
                  onChange={(e) => {
                    const val = e.target.value as ClipAnimationPreset;
                    if (val === 'pan-zoom' && isVisual) {
                      onUpdateClip(selectedClip.id, {
                        ...buildPanZoomClipPatch(selectedClip),
                        animationCombo: 'pan-zoom',
                      });
                    } else {
                      onUpdateClip(selectedClip.id, {
                        animationCombo: val,
                      });
                    }
                  }}
                  className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
                >
                  <option value="none">None</option>
                  {availableComboAnimations.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>

              {hasAnyAnim && (
                <SliderRow
                  label="Animation Intensity"
                  value={selectedClip.animationIntensity ?? 75}
                  min={10}
                  max={150}
                  unit="%"
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, { animationIntensity: val })
                  }
                />
              )}
            </div>
          );
        })()}

        {/* Clip Transitions (Visual, Title & Sticker Clips) */}
        {isRenderable && showSection('transitions cut dissolve wipe zoom slide adjacent seam between clips') && (
          <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">Transitions</span>
              {(adjacentPrevClip || adjacentNextClip) && (
                <span className="text-[10px] text-sky-300/80 font-mono">Seam Ready</span>
              )}
            </div>
            <InspectorSearchInput
              value={transSearch}
              onChange={setTransSearch}
              placeholder="Search transitions..."
            />

            {onApplySeamTransition && (adjacentPrevClip || adjacentNextClip) && (
              <div className="p-2.5 rounded-lg bg-[#090C13] border border-sky-400/20 space-y-2.5">
                <div className="text-[11px] font-medium text-sky-200 flex items-center gap-1.5">
                  <ArrowLeftRight className="w-3.5 h-3.5 text-sky-400" />
                  <span>Between Adjacent Clips</span>
                </div>
                {adjacentPrevClip && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span className="truncate">Prev: {adjacentPrevClip.name} ↔ This</span>
                      <span className="font-mono text-sky-300 shrink-0 ml-1">
                        {selectedClip.transitionIn && selectedClip.transitionIn !== 'none'
                          ? selectedClip.transitionIn
                          : 'Cut'}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {(['dissolve', 'slide-left', 'zoom-in', 'none'] as TransitionType[]).map((tId) => {
                        const active = (selectedClip.transitionIn ?? 'none') === tId;
                        const label =
                          tId === 'dissolve'
                            ? 'Dissolve'
                            : tId === 'slide-left'
                            ? 'Slide'
                            : tId === 'zoom-in'
                            ? 'Zoom'
                            : 'Cut';
                        return (
                          <button
                            key={tId}
                            type="button"
                            onClick={() =>
                              onApplySeamTransition(
                                adjacentPrevClip.id,
                                selectedClip.id,
                                tId,
                                selectedClip.transitionInDuration ?? 0.5
                              )
                            }
                            className={`glow-btn py-1 px-1.5 text-[10px] font-medium rounded border ${
                              active
                                ? 'bg-sky-500/20 border-sky-400 text-sky-100'
                                : 'bg-[#07090F] border-white/[0.08] text-slate-300 hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {adjacentNextClip && (
                  <div className="space-y-1.5 pt-1 border-t border-white/[0.06]">
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span className="truncate">This ↔ Next: {adjacentNextClip.name}</span>
                      <span className="font-mono text-sky-300 shrink-0 ml-1">
                        {adjacentNextClip.transitionIn && adjacentNextClip.transitionIn !== 'none'
                          ? adjacentNextClip.transitionIn
                          : 'Cut'}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {(['dissolve', 'slide-left', 'zoom-in', 'none'] as TransitionType[]).map((tId) => {
                        const active = (adjacentNextClip.transitionIn ?? 'none') === tId;
                        const label =
                          tId === 'dissolve'
                            ? 'Dissolve'
                            : tId === 'slide-left'
                            ? 'Slide'
                            : tId === 'zoom-in'
                            ? 'Zoom'
                            : 'Cut';
                        return (
                          <button
                            key={tId}
                            type="button"
                            onClick={() =>
                              onApplySeamTransition(
                                selectedClip.id,
                                adjacentNextClip.id,
                                tId,
                                adjacentNextClip.transitionInDuration ?? 0.5
                              )
                            }
                            className={`glow-btn py-1 px-1.5 text-[10px] font-medium rounded border ${
                              active
                                ? 'bg-sky-500/20 border-sky-400 text-sky-100'
                                : 'bg-[#07090F] border-white/[0.08] text-slate-300 hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Transition In</label>
              <select
                value={selectedClip.transitionIn ?? 'none'}
                onChange={(e) => {
                  const val = e.target.value as TransitionType;
                  const preset = TRANSITIONS_CATALOG.find((t) => t.id === val);
                  onUpdateClip(selectedClip.id, {
                    transitionIn: val,
                    transitionInDuration:
                      selectedClip.transitionInDuration ?? preset?.defaultDuration ?? 0.5,
                  });
                }}
                className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
              >
                <option value="none">Cut (None)</option>
                {filteredAvailableTransitions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            {(selectedClip.transitionIn ?? 'none') !== 'none' && (
              <SliderRow
                label="In Duration"
                value={selectedClip.transitionInDuration ?? 0.5}
                min={0.15}
                max={2.5}
                step={0.05}
                unit="s"
                onChange={(val) =>
                  onUpdateClip(selectedClip.id, { transitionInDuration: val })
                }
              />
            )}

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Transition Out</label>
              <select
                value={selectedClip.transitionOut ?? 'none'}
                onChange={(e) => {
                  const val = e.target.value as TransitionType;
                  const preset = TRANSITIONS_CATALOG.find((t) => t.id === val);
                  onUpdateClip(selectedClip.id, {
                    transitionOut: val,
                    transitionOutDuration:
                      selectedClip.transitionOutDuration ?? preset?.defaultDuration ?? 0.5,
                  });
                }}
                className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
              >
                <option value="none">Cut (None)</option>
                {filteredAvailableTransitions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            {(selectedClip.transitionOut ?? 'none') !== 'none' && (
              <SliderRow
                label="Out Duration"
                value={selectedClip.transitionOutDuration ?? 0.5}
                min={0.15}
                max={2.5}
                step={0.05}
                unit="s"
                onChange={(val) =>
                  onUpdateClip(selectedClip.id, { transitionOutDuration: val })
                }
              />
            )}

            {onApplyTransitionToAll && (
              <button
                type="button"
                onClick={() => {
                  const chosen =
                    selectedClip.transitionIn && selectedClip.transitionIn !== 'none'
                      ? selectedClip.transitionIn
                      : selectedClip.transitionOut && selectedClip.transitionOut !== 'none'
                      ? selectedClip.transitionOut
                      : 'dissolve';
                  const dur =
                    selectedClip.transitionIn && selectedClip.transitionIn !== 'none'
                      ? selectedClip.transitionInDuration ?? 0.5
                      : selectedClip.transitionOutDuration ?? 0.5;
                  onApplyTransitionToAll(chosen, dur);
                }}
                className="glow-btn w-full h-6.5 px-2 text-[10.5px] font-medium rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
                title="Apply this transition between all clips on timeline"
              >
                <ArrowLeftRight className="w-3 h-3 text-sky-300" />
                <span>Apply Transition to All Clips</span>
              </button>
            )}
          </div>
        )}

        {/* Transform & Motion (Visual Clips) */}
        {isVisual && showSection('crop framing aspect fill fit transform motion ken burns camera pan zoom keyframes start end scale position rotation opacity') && (() => {
          const isPanZoom = selectedClip.kenBurns === 'pan-zoom';
          const pzStartScale = selectedClip.panZoomStartScale ?? 100;
          const pzStartX = selectedClip.panZoomStartX ?? 0;
          const pzStartY = selectedClip.panZoomStartY ?? 0;
          const pzEndScale = selectedClip.panZoomEndScale ?? 120;
          const pzEndX = selectedClip.panZoomEndX ?? 0;
          const pzEndY = selectedClip.panZoomEndY ?? 0;
          const pzEasing: KeyframeEasing = selectedClip.panZoomEasing ?? 'ease-in-out';

          const applyPanZoomPatch = (overrides: {
            panZoomStartScale?: number;
            panZoomStartX?: number;
            panZoomStartY?: number;
            panZoomEndScale?: number;
            panZoomEndX?: number;
            panZoomEndY?: number;
            panZoomEasing?: KeyframeEasing;
          }) => {
            onUpdateClip(
              selectedClip.id,
              buildPanZoomClipPatch(selectedClip, {
                ...(overrides.panZoomStartScale !== undefined
                  ? { startScale: overrides.panZoomStartScale }
                  : {}),
                ...(overrides.panZoomStartX !== undefined
                  ? { startX: overrides.panZoomStartX }
                  : {}),
                ...(overrides.panZoomStartY !== undefined
                  ? { startY: overrides.panZoomStartY }
                  : {}),
                ...(overrides.panZoomEndScale !== undefined
                  ? { endScale: overrides.panZoomEndScale }
                  : {}),
                ...(overrides.panZoomEndX !== undefined
                  ? { endX: overrides.panZoomEndX }
                  : {}),
                ...(overrides.panZoomEndY !== undefined
                  ? { endY: overrides.panZoomEndY }
                  : {}),
                ...(overrides.panZoomEasing !== undefined
                  ? { easing: overrides.panZoomEasing }
                  : {}),
              })
            );
          };

          return (
          <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">Transform & Motion</span>
              {!isPanZoom && (
                <button
                  type="button"
                  onClick={() => onUpdateClip(selectedClip.id, buildPanZoomClipPatch(selectedClip))}
                  className="glow-btn px-2 py-0.5 rounded text-[10px] font-medium bg-sky-500/15 border border-sky-400/35 text-sky-200 hover:text-white"
                >
                  + Pan & Zoom
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Ken Burns / Pan & Zoom Preset</label>
              <select
                value={selectedClip.kenBurns}
                onChange={(e) => {
                  const nextKb = e.target.value as KenBurnsPreset;
                  if (nextKb === 'pan-zoom') {
                    onUpdateClip(selectedClip.id, buildPanZoomClipPatch(selectedClip));
                  } else {
                    onUpdateClip(selectedClip.id, {
                      kenBurns: nextKb,
                    });
                  }
                }}
                className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-lg focus:outline-none focus:border-sky-400"
              >
                <option value="none">Static</option>
                <option value="pan-zoom">Pan & Zoom (Keyframes)</option>
                <option value="zoom-in">Slow Zoom In</option>
                <option value="zoom-out">Slow Zoom Out</option>
                <option value="pan-left">Pan Left</option>
                <option value="pan-right">Pan Right</option>
              </select>
            </div>

            {isPanZoom && (
              <div className="p-2.5 rounded-lg bg-[#090C13] border border-amber-400/25 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-amber-200 flex items-center gap-1.5">
                    <Diamond className="w-3 h-3 text-amber-400" />
                    <span>Pan & Zoom Keyframes</span>
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        applyPanZoomPatch({
                          panZoomStartScale: pzEndScale,
                          panZoomStartX: pzEndX,
                          panZoomStartY: pzEndY,
                          panZoomEndScale: pzStartScale,
                          panZoomEndX: pzStartX,
                          panZoomEndY: pzStartY,
                        })
                      }
                      className="glow-btn px-1.5 py-0.5 rounded text-[10px] text-slate-300 hover:text-white bg-[#07090F] border border-white/[0.1]"
                      title="Swap start and end keyframes"
                    >
                      Swap
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateClip(selectedClip.id, {
                          kenBurns: 'none',
                          keyframes: (selectedClip.keyframes ?? []).filter(
                            (k) => k.id !== 'kf_panzoom_start' && k.id !== 'kf_panzoom_end'
                          ),
                        })
                      }
                      className="glow-btn px-1.5 py-0.5 rounded text-[10px] text-rose-300 hover:text-white bg-rose-500/10 border border-rose-400/20"
                      title="Clear Pan & Zoom preset"
                    >
                      Off
                    </button>
                  </div>
                </div>

                {/* Quick Motion Presets */}
                <div className="grid grid-cols-3 gap-1">
                  {[
                    { label: 'Zoom In', s1: 100, x1: 0, y1: 0, s2: 125, x2: 0, y2: 0 },
                    { label: 'Zoom Out', s1: 125, x1: 0, y1: 0, s2: 100, x2: 0, y2: 0 },
                    { label: 'Pan L→R', s1: 118, x1: -10, y1: 0, s2: 118, x2: 10, y2: 0 },
                    { label: 'Pan R→L', s1: 118, x1: 10, y1: 0, s2: 118, x2: -10, y2: 0 },
                    { label: 'Tilt Up', s1: 118, x1: 0, y1: 8, s2: 118, x2: 0, y2: -8 },
                    { label: 'Reset', s1: 100, x1: 0, y1: 0, s2: 100, x2: 0, y2: 0 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() =>
                        applyPanZoomPatch({
                          panZoomStartScale: p.s1,
                          panZoomStartX: p.x1,
                          panZoomStartY: p.y1,
                          panZoomEndScale: p.s2,
                          panZoomEndX: p.x2,
                          panZoomEndY: p.y2,
                        })
                      }
                      className="glow-btn px-1.5 py-1 text-[10px] font-medium rounded bg-[#07090F] border border-white/[0.08] text-slate-300 hover:text-white truncate"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {/* Easing */}
                <div className="space-y-1.5 text-[11px]">
                  <span className="block text-slate-400">Motion Curve</span>
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-[#07090F] rounded border border-white/[0.08]">
                    {KEYFRAME_EASING_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        title={opt.description}
                        onClick={() => applyPanZoomPatch({ panZoomEasing: opt.id })}
                        className={`glow-btn px-2 py-0.5 rounded text-[10px] border border-transparent ${
                          pzEasing === opt.id
                            ? 'bg-[#1A2130] text-sky-200 border-sky-400/30'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Start Keyframe */}
                <div className="p-2 rounded bg-[#07090F] border border-white/[0.07] space-y-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-medium text-emerald-300 font-mono">
                      Start (0.00s)
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onSeek(selectedClip.startTime)}
                        className="glow-btn px-1.5 py-0.5 rounded text-[10px] text-slate-300 hover:text-white bg-[#141822] border border-white/[0.08]"
                      >
                        Jump
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          applyPanZoomPatch({
                            panZoomStartScale: clamp(selectedClip.scale, 10, 400),
                            panZoomStartX: clamp(selectedClip.x, -100, 100),
                            panZoomStartY: clamp(selectedClip.y, -100, 100),
                          })
                        }
                        className="glow-btn px-1.5 py-0.5 rounded text-[10px] text-sky-300 hover:text-white bg-[#141822] border border-sky-400/25"
                        title="Capture current canvas scale & position as Start keyframe"
                      >
                        Use Current
                      </button>
                    </div>
                  </div>
                  <SliderRow
                    label="Start Scale"
                    value={pzStartScale}
                    min={25}
                    max={400}
                    allowDirectInput
                    inputMin={10}
                    inputMax={400}
                    unit="%"
                    onChange={(val) => applyPanZoomPatch({ panZoomStartScale: val })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <SliderRow
                      label="Start X"
                      value={pzStartX}
                      min={-100}
                      max={100}
                      allowDirectInput
                      inputMin={-100}
                      inputMax={100}
                      unit="%"
                      onChange={(val) => applyPanZoomPatch({ panZoomStartX: val })}
                    />
                    <SliderRow
                      label="Start Y"
                      value={pzStartY}
                      min={-100}
                      max={100}
                      allowDirectInput
                      inputMin={-100}
                      inputMax={100}
                      unit="%"
                      onChange={(val) => applyPanZoomPatch({ panZoomStartY: val })}
                    />
                  </div>
                </div>

                {/* End Keyframe */}
                <div className="p-2 rounded bg-[#07090F] border border-white/[0.07] space-y-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-medium text-amber-300 font-mono">
                      End ({selectedClip.duration.toFixed(2)}s)
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onSeek(selectedClip.startTime + selectedClip.duration)}
                        className="glow-btn px-1.5 py-0.5 rounded text-[10px] text-slate-300 hover:text-white bg-[#141822] border border-white/[0.08]"
                      >
                        Jump
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          applyPanZoomPatch({
                            panZoomEndScale: clamp(selectedClip.scale, 10, 400),
                            panZoomEndX: clamp(selectedClip.x, -100, 100),
                            panZoomEndY: clamp(selectedClip.y, -100, 100),
                          })
                        }
                        className="glow-btn px-1.5 py-0.5 rounded text-[10px] text-sky-300 hover:text-white bg-[#141822] border border-sky-400/25"
                        title="Capture current canvas scale & position as End keyframe"
                      >
                        Use Current
                      </button>
                    </div>
                  </div>
                  <SliderRow
                    label="End Scale"
                    value={pzEndScale}
                    min={25}
                    max={400}
                    allowDirectInput
                    inputMin={10}
                    inputMax={400}
                    unit="%"
                    onChange={(val) => applyPanZoomPatch({ panZoomEndScale: val })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <SliderRow
                      label="End X"
                      value={pzEndX}
                      min={-100}
                      max={100}
                      allowDirectInput
                      inputMin={-100}
                      inputMax={100}
                      unit="%"
                      onChange={(val) => applyPanZoomPatch({ panZoomEndX: val })}
                    />
                    <SliderRow
                      label="End Y"
                      value={pzEndY}
                      min={-100}
                      max={100}
                      allowDirectInput
                      inputMin={-100}
                      inputMax={100}
                      unit="%"
                      onChange={(val) => applyPanZoomPatch({ panZoomEndY: val })}
                    />
                  </div>
                </div>
              </div>
            )}

            <StageAlignStrip
              onAlign={(patch) => onUpdateClip(selectedClip.id, patch)}
              onResetScale={() => onUpdateClip(selectedClip.id, { scale: 100, scaleX: 100, scaleY: 100 })}
            />

            <SliderRow
              label="Scale"
              value={selectedClip.scale}
              min={25}
              max={400}
              allowDirectInput
              inputMin={10}
              inputMax={1000}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { scale: val })}
            />
            <div className="grid grid-cols-1 @[240px]:grid-cols-2 gap-2.5">
              <SliderRow
                label="Width (Scale X)"
                value={selectedClip.scaleX ?? 100}
                min={10}
                max={300}
                unit="%"
                onChange={(val) => onUpdateClip(selectedClip.id, { scaleX: val })}
              />
              <SliderRow
                label="Height (Scale Y)"
                value={selectedClip.scaleY ?? 100}
                min={10}
                max={300}
                unit="%"
                onChange={(val) => onUpdateClip(selectedClip.id, { scaleY: val })}
              />
            </div>
            <SliderRow
              label="Rotation"
              value={selectedClip.rotation ?? 0}
              min={-180}
              max={180}
              unit="°"
              onChange={(val) => onUpdateClip(selectedClip.id, { rotation: val })}
            />
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onUpdateClip(selectedClip.id, { flipH: !selectedClip.flipH })}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg border text-[11px] font-medium transition-all ${
                  selectedClip.flipH
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                    : 'bg-[#121620] border-white/[0.1] text-slate-300 hover:text-white hover:border-white/25'
                }`}
                title="Mirror clip horizontally (left ↔ right)"
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
                <span>Flip H</span>
              </button>
              <button
                type="button"
                onClick={() => onUpdateClip(selectedClip.id, { flipV: !selectedClip.flipV })}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg border text-[11px] font-medium transition-all ${
                  selectedClip.flipV
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                    : 'bg-[#121620] border-white/[0.1] text-slate-300 hover:text-white hover:border-white/25'
                }`}
                title="Flip clip vertically (upside down)"
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
                <span>Flip V</span>
              </button>
            </div>
            <SliderRow
              label="Opacity"
              value={selectedClip.opacity}
              min={0}
              max={100}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { opacity: val })}
            />
          </div>
          );
        })()}

        {/* Color Grade (Visual Clips) */}
        {isVisual && showSection('color grade filter preset 4k 8k hdr dolby imax crystal studio portrait night noir brightness contrast saturation temperature warmth vignette blur') && (
          <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
            <div className="flex items-center justify-between gap-1.5">
              <div className="text-xs font-medium text-slate-300 truncate">Color Grade &amp; Filters</div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  title="Hold to preview original ungraded clip (Before vs After)"
                  onPointerDown={() => {
                    beforeColorSnapshotRef.current = {
                      clipId: selectedClip.id,
                      patch: {
                        filterPreset: selectedClip.filterPreset,
                        brightness: selectedClip.brightness,
                        contrast: selectedClip.contrast,
                        saturation: selectedClip.saturation,
                        warmth: selectedClip.warmth,
                        vignette: selectedClip.vignette,
                        blur: selectedClip.blur,
                      },
                    };
                    setIsComparingBeforeColor(true);
                    onUpdateClip(
                      selectedClip.id,
                      {
                        filterPreset: 'neutral',
                        brightness: 100,
                        contrast: 100,
                        saturation: 100,
                        warmth: 0,
                        vignette: 0,
                        blur: 0,
                      },
                      false
                    );
                  }}
                  onPointerUp={() => {
                    const snap = beforeColorSnapshotRef.current;
                    if (snap && snap.clipId === selectedClip.id) {
                      onUpdateClip(snap.clipId, snap.patch, false);
                    }
                    beforeColorSnapshotRef.current = null;
                    setIsComparingBeforeColor(false);
                  }}
                  onPointerLeave={() => {
                    const snap = beforeColorSnapshotRef.current;
                    if (snap && snap.clipId === selectedClip.id) {
                      onUpdateClip(snap.clipId, snap.patch, false);
                    }
                    beforeColorSnapshotRef.current = null;
                    setIsComparingBeforeColor(false);
                  }}
                  className={`glow-btn h-5.5 px-1.5 rounded text-[10px] font-medium border whitespace-nowrap ${
                    isComparingBeforeColor
                      ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                      : 'bg-[#0D111A] border-white/[0.12] text-slate-300 hover:text-white'
                  }`}
                >
                  {isComparingBeforeColor ? 'Original' : 'Before'}
                </button>
                {onAutoEnhanceColor && (
                  <button
                    type="button"
                    onClick={() => onAutoEnhanceColor(selectedClip.id)}
                    title="Analyze frame pixels and automatically balance brightness, contrast, saturation & warmth"
                    className="glow-btn h-5.5 px-2 rounded text-[10px] font-medium bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 whitespace-nowrap shrink-0 flex items-center gap-1"
                  >
                    <Sparkles className="w-2.5 h-2.5" />
                    <span>Auto</span>
                  </button>
                )}
              </div>
            </div>
            <InspectorSearchInput
              value={colorSearch}
              onChange={setColorSearch}
              placeholder="Search filters (4K, 8K, HDR, Dolby, cinema)..."
            />
            <div className="grid grid-cols-2 @[250px]:grid-cols-3 gap-1">
              {filteredFilterPresetKeys.map((presetKey) => {
                const active = selectedClip.filterPreset === presetKey;
                return (
                  <button
                    key={presetKey}
                    type="button"
                    onClick={() => applyFilterPreset(presetKey)}
                    className={`glow-btn h-6 px-1.5 text-[10px] font-medium rounded border truncate ${
                      active
                        ? 'bg-blue-600/20 border-sky-400 text-sky-200'
                        : 'bg-[#07090F] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    {FILTER_PRESET_VALUES[presetKey].label}
                  </button>
                );
              })}
            </div>

            <SliderRow
              label="Brightness"
              value={selectedClip.brightness}
              min={50}
              max={150}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { brightness: val })}
            />
            <SliderRow
              label="Contrast"
              value={selectedClip.contrast}
              min={50}
              max={150}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { contrast: val })}
            />
            <SliderRow
              label="Saturation"
              value={selectedClip.saturation}
              min={0}
              max={200}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { saturation: val })}
            />
            <SliderRow
              label="Temperature"
              value={selectedClip.warmth}
              min={-50}
              max={50}
              onChange={(val) => onUpdateClip(selectedClip.id, { warmth: val })}
            />
            <SliderRow
              label="Vignette"
              value={selectedClip.vignette}
              min={0}
              max={100}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { vignette: val })}
            />
            <SliderRow
              label="Blur"
              value={selectedClip.blur}
              min={0}
              max={16}
              step={0.5}
              unit="px"
              onChange={(val) => onUpdateClip(selectedClip.id, { blur: val })}
            />
          </div>
        )}

        {/* Audio Volume (Audio clips or Video assets) */}
        {(isAudio || selectedAsset?.type === 'video') && showSection('audio level mute volume sound') && (
          <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">Audio Level</span>
              <div className="flex items-center gap-2">
                {onNormalizeAudio && (
                  <button
                    type="button"
                    onClick={() => onNormalizeAudio([selectedClip.id])}
                    title="Auto-balance loudness to broadcast level (-16 dBFS RMS / -1 dB peak safe)"
                    className="px-1.5 py-0.5 rounded border border-emerald-400/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-[10px] font-medium text-emerald-200 transition-colors"
                  >
                    Normalize
                  </button>
                )}
                <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedClip.muted}
                    onChange={(e) => onUpdateClip(selectedClip.id, { muted: e.target.checked })}
                    className="accent-sky-400 rounded"
                  />
                  <span>Mute</span>
                </label>
              </div>
            </div>
            <SliderRow
              label="Volume"
              value={selectedClip.volume}
              min={0}
              max={200}
              unit="%"
              onChange={(val) => onUpdateClip(selectedClip.id, { volume: val })}
            />

            {/* Voice Enhance & Audio EQ Presets */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-medium text-slate-400">
                  Voice Enhance &amp; Audio EQ
                </span>
                {selectedClip.audioEqPreset && selectedClip.audioEqPreset !== 'normal' && (
                  <span className="text-[10px] text-emerald-300 font-medium capitalize">
                    {AUDIO_EQ_PRESETS.find((p) => p.id === selectedClip.audioEqPreset)?.label}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {AUDIO_EQ_PRESETS.map((preset) => {
                  const active = (selectedClip.audioEqPreset ?? 'normal') === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        onUpdateClip(selectedClip.id, {
                          audioEqPreset: preset.id as AudioEqPresetId,
                        })
                      }
                      title={preset.description}
                      className={`py-1.5 px-1.5 rounded-md border text-[10px] font-medium transition-all truncate ${
                        active
                          ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                          : 'bg-[#111520] border-white/[0.08] text-slate-300 hover:text-white hover:border-white/25'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Background Music & Auto-Ducking settings (available for audio clips) */}
            {isAudio && (
              <div className="mt-3 pt-3 border-t border-white/[0.06] space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex flex-col">
                    <span className="text-xs font-medium text-slate-200">Background Music (BGM)</span>
                    <span className="text-[10px] text-slate-400">Mark clip as background soundtrack</span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedClip.isBgm)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        onUpdateClip(selectedClip.id, {
                          isBgm: checked,
                          duckingEnabled: checked ? (selectedClip.duckingEnabled ?? true) : false,
                          duckingAmount: selectedClip.duckingAmount ?? 75,
                        });
                      }}
                      className="sr-only peer"
                    />
                    <div className="w-8 h-4 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-3 after:w-3.5 after:transition-all peer-checked:bg-violet-600"></div>
                  </label>
                </div>

                {selectedClip.isBgm && (
                  <div className="p-2.5 rounded-lg bg-violet-950/20 border border-violet-500/25 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex flex-col">
                        <span className="text-xs font-medium text-violet-200">Auto-Ducking Under Speech</span>
                        <span className="text-[10px] text-slate-400">Lowers volume when voice is detected</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={selectedClip.duckingEnabled !== false}
                        onChange={(e) =>
                          onUpdateClip(selectedClip.id, { duckingEnabled: e.target.checked })
                        }
                        className="accent-violet-500 rounded"
                      />
                    </div>

                    {selectedClip.duckingEnabled !== false && (
                      <>
                        <SliderRow
                          label="Ducking Reduction"
                          value={selectedClip.duckingAmount ?? 75}
                          min={20}
                          max={95}
                          step={5}
                          unit="%"
                          onChange={(val) =>
                            onUpdateClip(selectedClip.id, { duckingAmount: val })
                          }
                        />
                        <div className="text-[10px] text-violet-300/80 leading-normal">
                          Music level automatically drops to {100 - (selectedClip.duckingAmount ?? 75)}% whenever dialogue, speech, or captions are active.
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
            </>
          );
        })()}
      </div>
    </aside>
  );
}
