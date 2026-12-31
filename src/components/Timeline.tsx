import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  AudioLines,
  Captions,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Cpu,
  Crop,
  Diamond,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Film,
  Link2,
  Flag,
  Frame,
  Gauge,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Magnet,
  Maximize2,
  Mic,
  Music,
  Palette,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  ScissorsLineDashed,
  Search,
  Shapes,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Smile,
  Snowflake,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  Wand2,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { DirectPrerenderStatus } from '../utils/directPrerender';
import {
  ClipAnimationPreset,
  ClipLabelColor,
  ContextPropertiesTarget,
  DEFAULT_TRACK_SETTINGS,
  findOrExpandTrackForSpan,
  FramePreset,
  getExpectedTrackKindForClip,
  getOrderedTracks,
  getTrackControl,
  getTrackKind,
  isAudioTrack,
  makeTrackId,
  MaskShape,
  MediaAsset,
  TextConfig,
  TimelineClip,
  TimelineMarker,
  TimelineMarkerColor,
  TrackDescriptor,
  TrackId,
  TrackKind,
  TrackSettingsMap,
  TransitionType,
  VisualEffectPreset,
} from '../types/editor';
import { TRANSITIONS_CATALOG } from '../utils/transitionsStorage';
import { clamp, formatShortTime, snapTime } from '../utils/time';
import { resolveEffectiveTrackMasks } from '../utils/trackSolo';
import { MediaTimelinePreview } from './MediaTimelinePreview';

interface TimelineProps {
  clips: TimelineClip[];
  assets: MediaAsset[];
  currentTime: number;
  subscribePlaybackTime?: (listener: (time: number) => void) => () => void;
  totalDuration: number;
  isPlaying?: boolean;
  selectedClipIds: string[];
  onChangeSelection: (ids: string[]) => void;
  onSelectAll: () => void;
  onSeek: (time: number) => void;
  onMoveClips: (
    updates: Array<{ id: string; startTime: number; track?: TrackId }>,
    recordHistory?: boolean
  ) => void;
  onTrimClip: (
    id: string,
    newStartTime: number,
    newDuration: number,
    newSourceOffset: number,
    recordHistory?: boolean
  ) => void;
  onSplitAtPlayhead: (splitAnyIfUnselected?: boolean) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onAddQuickText: () => void;
  onOpenCaptions?: () => void;
  onSyncImagesToVoice?: () => void;
  timelineImageCount?: number;
  timelineVideoCount?: number;
  onAutoProStyleImages?: () => void;
  onAutoProStyleVideos?: () => void;
  onDropAssetsAtTime: (assetIds: string[], time: number, targetTrackId?: TrackId) => void;
  onDropFilesAtTime?: (files: FileList, time: number, targetTrackId?: TrackId) => void;
  onDropStickerAtTime?: (stickerId: string, time: number, targetTrackId?: TrackId) => void;
  onDropSfxAtTime?: (presetId: string, time: number, targetTrackId?: TrackId) => void;
  onDropTitleAtTime?: (
    payload: { name: string; config: TextConfig; x?: number; y?: number; duration?: number },
    time: number,
    targetTrackId?: TrackId
  ) => void;
  onDropMusicAtTime?: (
    presetId: string,
    duration: number | undefined,
    time: number,
    targetTrackId?: TrackId
  ) => void;
  onDropTransitionOnClip?: (clipId: string, transitionType: TransitionType) => void;
  onDropEffectOnClip?: (clipId: string, fxPreset: VisualEffectPreset) => void;
  onDropFrameOnClip?: (clipId: string, framePreset: FramePreset) => void;
  onDropMaskOnClip?: (clipId: string, maskShape: MaskShape, customMaskId?: string) => void;
  onDropAnimationOnClip?: (clipId: string, animationId: ClipAnimationPreset) => void;
  onDropFxAsLayer?: (fxPreset: VisualEffectPreset, time: number, targetTrackId?: TrackId) => void;
  onDropAnimationAsLayer?: (animationId: ClipAnimationPreset, time: number, targetTrackId?: TrackId) => void;
  onOpenProperties: (target: ContextPropertiesTarget) => void;
  snapEnabled: boolean;
  onChangeSnapEnabled: (enabled: boolean) => void;
  pixelsPerSecond: number;
  onChangePixelsPerSecond: (pps: number) => void;
  trackSettings?: TrackSettingsMap;
  extraTrackIds?: string[];
  trackOrder?: TrackId[];
  onAddTrack?: (kind: TrackKind) => void;
  onRemoveEmptyTrack?: (trackId: TrackId) => void;
  onToggleTrackLock?: (trackId: TrackId) => void;
  onToggleTrackHide?: (trackId: TrackId) => void;
  onToggleTrackMute?: (trackId: TrackId) => void;
  onToggleTrackSolo?: (trackId: TrackId) => void;
  onReorderTrack?: (trackId: TrackId, target: 'up' | 'down' | number) => void;
  onMoveClipsToNewTrack?: (
    updates: Array<{ id: string; startTime: number }>,
    kind: TrackKind,
    placement: 'top' | 'bottom'
  ) => void;
  selectedTrackId?: TrackId | null;
  onSelectTrack?: (trackId: TrackId | null) => void;
  onDuplicateTrack?: (trackId: TrackId) => void;
  downloadedTransitionIds?: TransitionType[];
  onApplySeamTransition?: (
    prevClipId: string,
    nextClipId: string,
    transitionType: TransitionType,
    duration: number
  ) => void;
  onApplyTransitionToAll?: (transitionType: TransitionType, duration: number) => void;
  onResizeTransition?: (
    clipId: string,
    edge: 'in' | 'out',
    duration: number,
    recordHistory?: boolean
  ) => void;
  onChangeClipVolume?: (
    clipId: string,
    volume: number,
    recordHistory?: boolean
  ) => void;
  onChangeTrackVolume?: (
    trackId: TrackId,
    volume: number,
    recordHistory?: boolean
  ) => void;
  onSetBatchDuration?: (durationSeconds: number, rippleSequence?: boolean) => void;
  prerenderStatus?: DirectPrerenderStatus;
  onManualRender?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onExtractAudio?: () => void;
  isExtractingAudio?: boolean;
  onCreateCompound?: () => void;
  onDecomposeCompound?: () => void;
  onSaveCompoundToBin?: () => void;
  onExtendClipToPlayhead?: () => void;
  onOpenAutoSyncCmd?: () => void;
  onFocusInspectorTool?: (query: string) => void;
  onOpenMaskModal?: () => void;
  onOpenFonts?: () => void;
  onOpenExport?: () => void;
  height?: number;
  isTimelineExpanded?: boolean;
  onToggleTimelineExpand?: () => void;
  markers?: TimelineMarker[];
  onAddMarker?: (time?: number) => void;
  onDeleteMarker?: (id: string) => void;
  onJumpMarker?: (dir: 'prev' | 'next') => void;
  onFreezeFrame?: () => void;
  onAutoCutSilence?: () => void;
  onDetectBeatMarkers?: () => void;
  isDetectingSilenceOrBeats?: boolean;
  onRippleDeleteSelected?: () => void;
  isRecordingVoiceover?: boolean;
  voiceoverRecordSeconds?: number;
  onToggleVoiceoverRecord?: () => void;
  workAreaIn?: number | null;
  workAreaOut?: number | null;
  onCloseAllGaps?: () => void;
}

type TimelineToolCategory = 'Edit' | 'Creative' | 'Transform' | 'Effects' | 'Timeline';

type TimelineToolId =
  | 'split'
  | 'extract-audio'
  | 'compound'
  | 'duplicate'
  | 'delete'
  | 'select-all'
  | 'clear-selection'
  | 'undo'
  | 'redo'
  | 'add-text'
  | 'captions'
  | 'autosync-cmd'
  | 'sync-voice'
  | 'auto-style-images'
  | 'auto-style-videos'
  | 'fonts'
  | 'export'
  | 'mask'
  | 'crop'
  | 'keyframes'
  | 'animations'
  | 'speed'
  | 'blend'
  | 'transitions'
  | 'effects'
  | 'bg-remove'
  | 'outline'
  | 'frames'
  | 'color'
  | 'audio-mix'
  | 'render'
  | 'snap'
  | 'jump-start'
  | 'jump-end'
  | 'micro-zoom'
  | 'fit-zoom'
  | 'add-track-v'
  | 'add-track-a'
  | 'add-track-t'
  | 'marker'
  | 'freeze-frame'
  | 'auto-cut-silence'
  | 'beat-markers'
  | 'voiceover-record'
  | 'ripple-delete'
  | 'close-gaps';

interface TimelineToolMeta {
  id: TimelineToolId;
  label: string;
  category: TimelineToolCategory;
  description: string;
  shortcut?: string;
}

const TIMELINE_TOOL_CATEGORIES: Array<'All' | TimelineToolCategory> = [
  'All',
  'Edit',
  'Creative',
  'Transform',
  'Effects',
  'Timeline',
];

const TIMELINE_TOOL_CATALOG: TimelineToolMeta[] = [
  { id: 'split', label: 'Split', category: 'Edit', description: 'Cut selected clip at playhead', shortcut: 'S' },
  { id: 'extract-audio', label: 'Detach Audio', category: 'Edit', description: 'Detach audio from video clip onto an audio track', shortcut: 'Ctrl+Shift+E' },
  { id: 'compound', label: 'Compound', category: 'Edit', description: 'Group selected clips into compound clip or decompose', shortcut: 'Ctrl+G' },
  { id: 'duplicate', label: 'Duplicate', category: 'Edit', description: 'Clone selected clips or track', shortcut: 'Ctrl+D' },
  { id: 'delete', label: 'Delete', category: 'Edit', description: 'Remove selected clips', shortcut: 'Del' },
  { id: 'undo', label: 'Undo', category: 'Edit', description: 'Undo last edit action', shortcut: 'Ctrl+Z' },
  { id: 'redo', label: 'Redo', category: 'Edit', description: 'Redo last undone action', shortcut: 'Ctrl+Y' },
  { id: 'select-all', label: 'Select All', category: 'Edit', description: 'Select every clip on timeline', shortcut: 'Ctrl+A' },
  { id: 'clear-selection', label: 'Deselect', category: 'Edit', description: 'Clear active clip & track selection' },
  { id: 'add-text', label: 'Add Text', category: 'Creative', description: 'Open Text Overlay Studio' },
  { id: 'captions', label: 'Captions', category: 'Creative', description: 'Open Captions Studio' },
  { id: 'autosync-cmd', label: 'Auto-Sync CMD', category: 'Creative', description: 'Folder voiceover + images auto-sync console' },
  { id: 'sync-voice', label: 'Sync to Voice', category: 'Creative', description: 'Auto-sync images to voice duration' },
  { id: 'auto-style-images', label: 'All Images FX', category: 'Effects', description: 'Apply unique pro animations, visual FX & transitions to all images' },
  { id: 'auto-style-videos', label: 'All Videos FX', category: 'Effects', description: 'Apply unique pro animations, visual FX & transitions to all videos' },
  { id: 'fonts', label: 'Fonts', category: 'Creative', description: 'Open Font Library manager' },
  { id: 'export', label: 'Export', category: 'Creative', description: 'Open video export & render dialog' },
  { id: 'mask', label: 'Mask', category: 'Transform', description: 'Video Mask presets & custom mask designer' },
  { id: 'crop', label: 'Crop', category: 'Transform', description: 'Crop, framing, scale & position controls' },
  { id: 'keyframes', label: 'Keyframes', category: 'Transform', description: 'Animate scale, position, rotation & opacity' },
  { id: 'animations', label: 'Animations', category: 'Transform', description: 'Clip In, Out & continuous Loop motions' },
  { id: 'speed', label: 'Speed', category: 'Transform', description: 'Playback speed & clip fade durations' },
  { id: 'blend', label: 'Blend', category: 'Transform', description: 'Blend / splice mode & layer opacity' },
  { id: 'transitions', label: 'Transitions', category: 'Effects', description: 'Dissolve, Wipe, Slide & Zoom transitions' },
  { id: 'effects', label: 'Effects', category: 'Effects', description: 'Glow, Blur, Shake, Glitch & visual FX' },
  { id: 'bg-remove', label: 'Cutout / BG', category: 'Effects', description: 'AI Cutout, chroma key & background removal' },
  { id: 'outline', label: 'Outline', category: 'Effects', description: 'Silhouette border & stroke outline effect' },
  { id: 'frames', label: 'Frames', category: 'Effects', description: 'Cinema, Neon & Electro frame overlays' },
  { id: 'color', label: 'Color', category: 'Effects', description: 'Color grading, filters, brightness & warmth' },
  { id: 'audio-mix', label: 'Audio Level', category: 'Effects', description: 'Clip volume, level & mute controls' },
  { id: 'render', label: 'Render Timeline', category: 'Timeline', description: 'Pre-render clips & overlays' },
  { id: 'snap', label: 'Snap', category: 'Timeline', description: 'Toggle magnetic edge snapping' },
  { id: 'jump-start', label: 'Start', category: 'Timeline', description: 'Jump playhead to 0:00' },
  { id: 'jump-end', label: 'End', category: 'Timeline', description: 'Jump playhead to timeline end' },
  { id: 'micro-zoom', label: 'Micro Zoom', category: 'Timeline', description: 'Toggle ultra-compact 2 px/s zoom' },
  { id: 'fit-zoom', label: 'Fit', category: 'Timeline', description: 'Fit full project inside view' },
  { id: 'add-track-v', label: '+ Video Track', category: 'Timeline', description: 'Add a new Video track' },
  { id: 'add-track-a', label: '+ Audio Track', category: 'Timeline', description: 'Add a new Audio track' },
  { id: 'add-track-t', label: '+ Title Track', category: 'Timeline', description: 'Add a new Title track' },
  { id: 'marker', label: 'Marker', category: 'Timeline', description: 'Drop a timeline marker flag at playhead', shortcut: 'Shift+M' },
  { id: 'freeze-frame', label: 'Freeze Frame', category: 'Edit', description: 'Capture current video frame as a 2.5s still clip' },
  { id: 'auto-cut-silence', label: 'Cut Silence', category: 'Edit', description: 'Automatically detect and remove long silent pauses' },
  { id: 'beat-markers', label: 'Beat Sync', category: 'Timeline', description: 'Analyze audio/BGM and place beat markers on ruler' },
  { id: 'voiceover-record', label: 'Record Voice', category: 'Creative', description: 'Record live microphone voiceover directly onto timeline' },
  { id: 'ripple-delete', label: 'Ripple Delete', category: 'Edit', description: 'Delete selected clips and close gap automatically', shortcut: 'Shift+Del' },
  { id: 'close-gaps', label: 'Close Gaps', category: 'Timeline', description: 'Tighten and close empty spaces between clips on unlocked tracks' },
];

const DEFAULT_TIMELINE_TOOLS: TimelineToolId[] = [
  'split',
  'freeze-frame',
  'auto-cut-silence',
  'extract-audio',
  'compound',
  'voiceover-record',
  'duplicate',
  'delete',
  'ripple-delete',
  'close-gaps',
  'select-all',
  'add-text',
  'captions',
  'autosync-cmd',
  'sync-voice',
  'beat-markers',
  'marker',
  'auto-style-images',
  'auto-style-videos',
  'render',
  'snap',
];

const TIMELINE_TOOLBAR_STORAGE_KEY = 'hblvidedit.timelineToolbarTools';
const TIMELINE_TOOL_ID_SET = new Set<string>(TIMELINE_TOOL_CATALOG.map((t) => t.id));

function loadSavedTimelineTools(): TimelineToolId[] {
  try {
    const raw = window.localStorage.getItem(TIMELINE_TOOLBAR_STORAGE_KEY);
    if (!raw) return DEFAULT_TIMELINE_TOOLS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_TIMELINE_TOOLS;
    const unique: TimelineToolId[] = [];
    for (const id of parsed) {
      if (typeof id === 'string' && TIMELINE_TOOL_ID_SET.has(id) && !unique.includes(id as TimelineToolId)) {
        unique.push(id as TimelineToolId);
      }
    }
    if (unique.length === 0) return DEFAULT_TIMELINE_TOOLS;
    const autoSyncMigKey = 'hblvidedit.timelineToolbarTools.autoSyncCmdV1';
    if (!window.localStorage.getItem(autoSyncMigKey)) {
      window.localStorage.setItem(autoSyncMigKey, '1');
      if (!unique.includes('autosync-cmd')) {
        const syncIdx = unique.indexOf('sync-voice');
        if (syncIdx >= 0) unique.splice(syncIdx, 0, 'autosync-cmd');
        else unique.push('autosync-cmd');
        window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(unique));
      }
    }
    const extractMigKey = 'hblvidedit.timelineToolbarTools.extractAudioV1';
    if (!window.localStorage.getItem(extractMigKey)) {
      window.localStorage.setItem(extractMigKey, '1');
      if (!unique.includes('extract-audio')) {
        const splitIdx = unique.indexOf('split');
        if (splitIdx >= 0) unique.splice(splitIdx + 1, 0, 'extract-audio');
        else unique.unshift('extract-audio');
        window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(unique));
      }
    }
    const compoundMigKey = 'hblvidedit.timelineToolbarTools.compoundV1';
    if (!window.localStorage.getItem(compoundMigKey)) {
      window.localStorage.setItem(compoundMigKey, '1');
      if (!unique.includes('compound')) {
        const dupIdx = unique.indexOf('duplicate');
        if (dupIdx >= 0) unique.splice(dupIdx, 0, 'compound');
        else unique.push('compound');
        window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(unique));
      }
    }
    const autoStyleMigKey = 'hblvidedit.timelineToolbarTools.autoStyleMediaV1';
    if (!window.localStorage.getItem(autoStyleMigKey)) {
      window.localStorage.setItem(autoStyleMigKey, '1');
      let changed = false;
      const syncIdx = unique.indexOf('sync-voice');
      let insertAt = syncIdx >= 0 ? syncIdx + 1 : unique.length;
      if (!unique.includes('auto-style-images')) {
        unique.splice(insertAt, 0, 'auto-style-images');
        insertAt += 1;
        changed = true;
      }
      if (!unique.includes('auto-style-videos')) {
        unique.splice(insertAt, 0, 'auto-style-videos');
        changed = true;
      }
      if (changed) {
        window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(unique));
      }
    }
    const proToolsMigKey = 'hblvidedit.timelineToolbarTools.proToolsV1';
    if (!window.localStorage.getItem(proToolsMigKey)) {
      window.localStorage.setItem(proToolsMigKey, '1');
      let changed = false;
      const toInsert: TimelineToolId[] = ['freeze-frame', 'auto-cut-silence', 'beat-markers', 'marker'];
      for (const toolId of toInsert) {
        if (!unique.includes(toolId)) {
          const anchor =
            toolId === 'freeze-frame' || toolId === 'auto-cut-silence'
              ? unique.indexOf('split')
              : unique.indexOf('sync-voice');
          if (anchor >= 0) unique.splice(anchor + 1, 0, toolId);
          else unique.push(toolId);
          changed = true;
        }
      }
      if (changed) {
        window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(unique));
      }
    }
    const proToolsMigKeyV2 = 'hblvidedit.timelineToolbarTools.proToolsV2';
    if (!window.localStorage.getItem(proToolsMigKeyV2)) {
      window.localStorage.setItem(proToolsMigKeyV2, '1');
      let changed = false;
      if (!unique.includes('voiceover-record')) {
        const anchor = unique.indexOf('captions');
        if (anchor >= 0) unique.splice(anchor + 1, 0, 'voiceover-record');
        else unique.push('voiceover-record');
        changed = true;
      }
      if (!unique.includes('ripple-delete')) {
        const anchor = unique.indexOf('delete');
        if (anchor >= 0) unique.splice(anchor + 1, 0, 'ripple-delete');
        else unique.push('ripple-delete');
        changed = true;
      }
      if (changed) {
        window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(unique));
      }
    }
    const proToolsMigKeyV3 = 'hblvidedit.timelineToolbarTools.proToolsV3';
    if (!window.localStorage.getItem(proToolsMigKeyV3)) {
      window.localStorage.setItem(proToolsMigKeyV3, '1');
      if (!unique.includes('close-gaps')) {
        const anchor = unique.indexOf('ripple-delete');
        if (anchor >= 0) unique.splice(anchor + 1, 0, 'close-gaps');
        else unique.push('close-gaps');
        window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(unique));
      }
    }
    return unique;
  } catch {
    return DEFAULT_TIMELINE_TOOLS;
  }
}

type TrackDensity = 'xsmall' | 'compact' | 'normal' | 'tall';

const TRACK_DENSITY_STORAGE_KEY = 'framecut_track_density_v1';

const TRACK_HEIGHTS_BY_DENSITY: Record<TrackDensity, { T: number; V: number; A: number }> = {
  xsmall: { T: 30, V: 34, A: 30 },
  compact: { T: 42, V: 50, A: 44 },
  normal: { T: 50, V: 62, A: 54 },
  tall: { T: 60, V: 78, A: 66 },
};

function loadSavedTrackDensity(): TrackDensity {
  try {
    const val = window.localStorage.getItem(TRACK_DENSITY_STORAGE_KEY);
    if (val === 'xsmall' || val === 'compact' || val === 'normal' || val === 'tall') return val;
  } catch {
    // ignore storage errors
  }
  return 'compact';
}

const TITLE_TRACK_THEMES = [
  {
    badgeClass: 'bg-[#5B21B6] text-violet-100 border-violet-300',
    accentClass: 'bg-violet-500',
    headerTintClass: 'bg-[#2B174D] hover:bg-[#351C5E]',
    laneTintClass: 'bg-[#1A0F2E]',
    clipClass: 'bg-[#5B21B6] border-violet-300',
    waveformClass: 'bg-violet-300',
  },
  {
    badgeClass: 'bg-[#86198F] text-fuchsia-100 border-fuchsia-300',
    accentClass: 'bg-fuchsia-500',
    headerTintClass: 'bg-[#3D1442] hover:bg-[#4A1950]',
    laneTintClass: 'bg-[#240D28]',
    clipClass: 'bg-[#86198F] border-fuchsia-300',
    waveformClass: 'bg-fuchsia-300',
  },
  {
    badgeClass: 'bg-[#9D174D] text-pink-100 border-pink-300',
    accentClass: 'bg-pink-500',
    headerTintClass: 'bg-[#42132A] hover:bg-[#501733]',
    laneTintClass: 'bg-[#260C19]',
    clipClass: 'bg-[#9D174D] border-pink-300',
    waveformClass: 'bg-pink-300',
  },
  {
    badgeClass: 'bg-[#6B21A8] text-purple-100 border-purple-300',
    accentClass: 'bg-purple-500',
    headerTintClass: 'bg-[#31154A] hover:bg-[#3C1A5B]',
    laneTintClass: 'bg-[#1E0E2D]',
    clipClass: 'bg-[#6B21A8] border-purple-300',
    waveformClass: 'bg-purple-300',
  },
  {
    badgeClass: 'bg-[#9F1239] text-rose-100 border-rose-300',
    accentClass: 'bg-rose-500',
    headerTintClass: 'bg-[#421222] hover:bg-[#50162A]',
    laneTintClass: 'bg-[#260B14]',
    clipClass: 'bg-[#9F1239] border-rose-300',
    waveformClass: 'bg-rose-300',
  },
];

const VISUAL_TRACK_THEMES = [
  {
    badgeClass: 'bg-[#0369A1] text-sky-100 border-sky-300',
    accentClass: 'bg-sky-500',
    headerTintClass: 'bg-[#0E2B45] hover:bg-[#133656]',
    laneTintClass: 'bg-[#0A1A29]',
    clipClass: 'bg-[#0369A1] border-sky-300',
    waveformClass: 'bg-sky-300',
  },
  {
    badgeClass: 'bg-[#B45309] text-amber-100 border-amber-300',
    accentClass: 'bg-amber-500',
    headerTintClass: 'bg-[#3E240B] hover:bg-[#4C2C0E]',
    laneTintClass: 'bg-[#241608]',
    clipClass: 'bg-[#B45309] border-amber-300',
    waveformClass: 'bg-amber-300',
  },
  {
    badgeClass: 'bg-[#0E7490] text-cyan-100 border-cyan-300',
    accentClass: 'bg-cyan-500',
    headerTintClass: 'bg-[#0D303A] hover:bg-[#123C48]',
    laneTintClass: 'bg-[#091D23]',
    clipClass: 'bg-[#0E7490] border-cyan-300',
    waveformClass: 'bg-cyan-300',
  },
  {
    badgeClass: 'bg-[#C2410C] text-orange-100 border-orange-300',
    accentClass: 'bg-orange-500',
    headerTintClass: 'bg-[#411E0C] hover:bg-[#4F250F]',
    laneTintClass: 'bg-[#261208]',
    clipClass: 'bg-[#C2410C] border-orange-300',
    waveformClass: 'bg-orange-300',
  },
  {
    badgeClass: 'bg-[#3730A3] text-indigo-100 border-indigo-300',
    accentClass: 'bg-indigo-500',
    headerTintClass: 'bg-[#1B1D4A] hover:bg-[#23255C]',
    laneTintClass: 'bg-[#12132E]',
    clipClass: 'bg-[#3730A3] border-indigo-300',
    waveformClass: 'bg-indigo-300',
  },
];

const AUDIO_TRACK_THEMES = [
  {
    badgeClass: 'bg-[#047857] text-emerald-100 border-emerald-300',
    accentClass: 'bg-emerald-500',
    headerTintClass: 'bg-[#0B3026] hover:bg-[#0F3C30]',
    laneTintClass: 'bg-[#081D18]',
    clipClass: 'bg-[#047857] border-emerald-300',
    waveformClass: 'bg-emerald-200',
  },
  {
    badgeClass: 'bg-[#0F766E] text-teal-100 border-teal-300',
    accentClass: 'bg-teal-500',
    headerTintClass: 'bg-[#0C3030] hover:bg-[#103D3D]',
    laneTintClass: 'bg-[#081E1E]',
    clipClass: 'bg-[#0F766E] border-teal-300',
    waveformClass: 'bg-teal-200',
  },
  {
    badgeClass: 'bg-[#4D7C0F] text-lime-100 border-lime-300',
    accentClass: 'bg-lime-500',
    headerTintClass: 'bg-[#21330C] hover:bg-[#293F0F]',
    laneTintClass: 'bg-[#152008]',
    clipClass: 'bg-[#4D7C0F] border-lime-300',
    waveformClass: 'bg-lime-200',
  },
  {
    badgeClass: 'bg-[#15803D] text-green-100 border-green-300',
    accentClass: 'bg-green-500',
    headerTintClass: 'bg-[#0E331D] hover:bg-[#124024]',
    laneTintClass: 'bg-[#092013]',
    clipClass: 'bg-[#15803D] border-green-300',
    waveformClass: 'bg-green-200',
  },
  {
    badgeClass: 'bg-[#075985] text-sky-100 border-sky-300',
    accentClass: 'bg-sky-500',
    headerTintClass: 'bg-[#0B283C] hover:bg-[#0E334D]',
    laneTintClass: 'bg-[#081825]',
    clipClass: 'bg-[#075985] border-sky-300',
    waveformClass: 'bg-sky-200',
  },
];

function getTrackVisualMeta(track: TrackDescriptor, density: TrackDensity = 'compact') {
  const heights = TRACK_HEIGHTS_BY_DENSITY[density];
  const slot = Math.max(0, (track.index || 1) - 1);
  if (track.kind === 'T') {
    const theme = TITLE_TRACK_THEMES[slot % TITLE_TRACK_THEMES.length];
    return { heightPx: heights.T, ...theme, Icon: Type };
  }
  if (track.kind === 'V') {
    const theme = VISUAL_TRACK_THEMES[slot % VISUAL_TRACK_THEMES.length];
    return { heightPx: heights.V, ...theme, Icon: Film };
  }
  const theme = AUDIO_TRACK_THEMES[slot % AUDIO_TRACK_THEMES.length];
  return { heightPx: heights.A, ...theme, Icon: Music };
}

interface MarqueeBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function Timeline({
  clips,
  assets,
  currentTime,
  subscribePlaybackTime,
  totalDuration,
  isPlaying = false,
  selectedClipIds,
  onChangeSelection,
  onSelectAll,
  onSeek,
  onMoveClips,
  onTrimClip,
  onSplitAtPlayhead,
  onDuplicateSelected,
  onDeleteSelected,
  onAddQuickText,
  onOpenCaptions,
  onSyncImagesToVoice,
  timelineImageCount = 0,
  timelineVideoCount = 0,
  onAutoProStyleImages,
  onAutoProStyleVideos,
  onDropAssetsAtTime,
  onDropFilesAtTime,
  onDropStickerAtTime,
  onDropSfxAtTime,
  onDropTitleAtTime,
  onDropMusicAtTime,
  onDropTransitionOnClip,
  onDropEffectOnClip,
  onDropFrameOnClip,
  onDropMaskOnClip,
  onDropAnimationOnClip,
  onDropFxAsLayer,
  onDropAnimationAsLayer,
  onOpenProperties,
  snapEnabled,
  onChangeSnapEnabled,
  pixelsPerSecond,
  onChangePixelsPerSecond,
  trackSettings = DEFAULT_TRACK_SETTINGS,
  extraTrackIds = [],
  trackOrder,
  onAddTrack,
  onRemoveEmptyTrack,
  onToggleTrackLock,
  onToggleTrackHide,
  onToggleTrackMute,
  onToggleTrackSolo,
  onReorderTrack,
  onMoveClipsToNewTrack,
  selectedTrackId = null,
  onSelectTrack,
  onDuplicateTrack,
  downloadedTransitionIds = [],
  onApplySeamTransition,
  onApplyTransitionToAll,
  onResizeTransition,
  onChangeClipVolume,
  onChangeTrackVolume,
  onSetBatchDuration,
  prerenderStatus,
  onManualRender,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onExtractAudio,
  isExtractingAudio = false,
  onCreateCompound,
  onDecomposeCompound,
  onSaveCompoundToBin,
  onExtendClipToPlayhead,
  onOpenAutoSyncCmd,
  onFocusInspectorTool,
  onOpenMaskModal,
  onOpenFonts,
  onOpenExport,
  height = 256,
  isTimelineExpanded = false,
  onToggleTimelineExpand,
  markers = [],
  onAddMarker,
  onDeleteMarker,
  onJumpMarker,
  onFreezeFrame,
  onAutoCutSilence,
  onDetectBeatMarkers,
  isDetectingSilenceOrBeats = false,
  onRippleDeleteSelected,
  isRecordingVoiceover = false,
  voiceoverRecordSeconds = 0,
  onToggleVoiceoverRecord,
  workAreaIn = null,
  workAreaOut = null,
  onCloseAllGaps,
}: TimelineProps) {
  const [trackDensity, setTrackDensity] = useState<TrackDensity>(() => loadSavedTrackDensity());
  const [customTrackHeights, setCustomTrackHeights] = useState<Record<string, number>>(() => {
    try {
      const raw = window.localStorage.getItem('framecut_track_heights_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed as Record<string, number>;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  });
  const [resizingTrackId, setResizingTrackId] = useState<string | null>(null);
  const [clipContextMenu, setClipContextMenu] = useState<{
    x: number;
    y: number;
    clip: TimelineClip;
  } | null>(null);
  const saveTrackHeights = useCallback((next: Record<string, number>) => {
    try {
      window.localStorage.setItem('framecut_track_heights_v1', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }, []);
  const getEffectiveTrackHeight = useCallback(
    (track: TrackDescriptor) => {
      const override = customTrackHeights[track.id];
      if (typeof override === 'number' && Number.isFinite(override)) {
        return clamp(Math.round(override), 26, 180);
      }
      return getTrackVisualMeta(track, trackDensity).heightPx;
    },
    [customTrackHeights, trackDensity]
  );
  const startTrackHeightResize = useCallback(
    (track: TrackDescriptor, e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const startY = e.clientY;
      const startH = getEffectiveTrackHeight(track);
      setResizingTrackId(track.id);
      document.body.style.cursor = 'ns-resize';
      document.body.style.userSelect = 'none';

      let latestH = startH;
      const onMove = (moveEv: PointerEvent) => {
        const dy = moveEv.clientY - startY;
        latestH = Math.round(clamp(startH + dy, 26, 180));
        setCustomTrackHeights((prev) => ({ ...prev, [track.id]: latestH }));
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        setResizingTrackId(null);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        setCustomTrackHeights((prev) => {
          const next = { ...prev, [track.id]: latestH };
          saveTrackHeights(next);
          return next;
        });
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [getEffectiveTrackHeight, saveTrackHeights]
  );
  const resetTrackHeight = useCallback(
    (trackId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      setCustomTrackHeights((prev) => {
        if (!(trackId in prev)) return prev;
        const next = { ...prev };
        delete next[trackId];
        saveTrackHeights(next);
        return next;
      });
    },
    [saveTrackHeights]
  );
  const selectTrackDensity = useCallback(
    (next: TrackDensity) => {
      setCustomTrackHeights({});
      saveTrackHeights({});
      setTrackDensity(next);
      try {
        window.localStorage.setItem(TRACK_DENSITY_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
    },
    [saveTrackHeights]
  );
  const [toolbarSearch, setToolbarSearch] = useState('');
  const [toolbarCategory, setToolbarCategory] = useState<'All' | TimelineToolCategory>('All');
  const [activeSnapLine, setActiveSnapLine] = useState<number | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<MarqueeBox | null>(null);
  const [dragTargetTrackId, setDragTargetTrackId] = useState<TrackId | null>(null);
  const [dropCursorTime, setDropCursorTime] = useState<number | null>(null);
  const [dragHoverClipId, setDragHoverClipId] = useState<string | null>(null);
  const [dragNewTrackBanner, setDragNewTrackBanner] = useState<{
    kind: TrackKind;
    placement: 'top' | 'bottom';
  } | null>(null);
  const [trackReorderDrag, setTrackReorderDrag] = useState<{
    sourceId: TrackId;
    overId: TrackId;
    edge: 'before' | 'after';
  } | null>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(600);
  const [batchDurDraft, setBatchDurDraft] = useState('4');
  const [toolbarTools, setToolbarTools] = useState<TimelineToolId[]>(() => loadSavedTimelineTools());
  const [isToolbarEditorOpen, setIsToolbarEditorOpen] = useState(false);
  const [toolDragState, setToolDragState] = useState<{
    sourceId: TimelineToolId;
    overId: TimelineToolId;
    edge: 'before' | 'after';
  } | null>(null);

  const persistToolbarTools = useCallback((next: TimelineToolId[]) => {
    setToolbarTools(next);
    try {
      window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }, []);

  const moveToolbarTool = useCallback(
    (sourceId: TimelineToolId, targetId: TimelineToolId, edge: 'before' | 'after') => {
      if (sourceId === targetId) return;
      setToolbarTools((prev) => {
        const filtered = prev.filter((id) => id !== sourceId);
        const targetIdx = filtered.indexOf(targetId);
        if (targetIdx === -1) return prev;
        const insertIdx = edge === 'after' ? targetIdx + 1 : targetIdx;
        const next = [
          ...filtered.slice(0, insertIdx),
          sourceId,
          ...filtered.slice(insertIdx),
        ];
        try {
          window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    []
  );

  const stepToolbarTool = useCallback((toolId: TimelineToolId, dir: -1 | 1) => {
    setToolbarTools((prev) => {
      const idx = prev.indexOf(toolId);
      const nextIdx = idx + dir;
      if (idx === -1 || nextIdx < 0 || nextIdx >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(nextIdx, 0, item);
      try {
        window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const addToolbarTool = useCallback((toolId: TimelineToolId) => {
    setToolbarTools((prev) => {
      if (prev.includes(toolId)) return prev;
      const next = [...prev, toolId];
      try {
        window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const removeToolbarTool = useCallback((toolId: TimelineToolId) => {
    setToolbarTools((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((id) => id !== toolId);
      try {
        window.localStorage.setItem(TIMELINE_TOOLBAR_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
  const [resizingTransInfo, setResizingTransInfo] = useState<{
    clipId: string;
    edge: 'in' | 'out';
    duration: number;
  } | null>(null);
  const [draggingClipVolume, setDraggingClipVolume] = useState<{
    clipId: string;
    volume: number;
  } | null>(null);
  const [draggingTrackVolume, setDraggingTrackVolume] = useState<{
    trackId: TrackId;
    volume: number;
  } | null>(null);
  const [seamPopover, setSeamPopover] = useState<{
    prevClipId: string;
    nextClipId: string;
    prevName: string;
    nextName: string;
    trackId: TrackId;
    activeType: TransitionType;
    duration: number;
    leftPx: number;
  } | null>(null);
  const [seamSearch, setSeamSearch] = useState('');

  const timelineRootRef = useRef<HTMLElement>(null);
  const tracksScrollRef = useRef<HTMLDivElement>(null);
  const labelsScrollRef = useRef<HTMLDivElement>(null);
  const rulerScrollRef = useRef<HTMLDivElement>(null);
  const tracksAreaRef = useRef<HTMLDivElement>(null);
  const rulerPlayheadRef = useRef<HTMLDivElement>(null);
  const tracksPlayheadRef = useRef<HTMLDivElement>(null);
  const trackRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const syncingScrollRef = useRef<'tracks' | 'labels' | null>(null);
  const anchorClipIdRef = useRef<string | null>(null);
  const userHasScrolledRef = useRef(false);
  const isProgrammaticScrollRef = useRef(false);
  const isRulerDraggingRef = useRef(false);
  const lastPlayheadTimeRef = useRef(currentTime);

  const availableTransitions = useMemo(() => {
    const installed = new Set(downloadedTransitionIds);
    return TRANSITIONS_CATALOG.filter((t) => t.builtIn || installed.has(t.id));
  }, [downloadedTransitionIds]);

  const filteredSeamTransitions = useMemo(() => {
    const q = seamSearch.trim().toLowerCase();
    if (!q) return availableTransitions;
    return availableTransitions.filter(
      (t) =>
        t.id === seamPopover?.activeType ||
        t.label.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
    );
  }, [availableTransitions, seamSearch, seamPopover?.activeType]);

  const assetById = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const selectedSet = useMemo(() => new Set(selectedClipIds), [selectedClipIds]);
  const effectiveTrackSettings = trackSettings ?? DEFAULT_TRACK_SETTINGS;

  const orderedTracks = useMemo(
    () => getOrderedTracks(clips, extraTrackIds, effectiveTrackSettings, trackOrder),
    [clips, extraTrackIds, effectiveTrackSettings, trackOrder]
  );
  const renderableTracks = useMemo(
    () => orderedTracks.filter((t) => t.kind !== 'A'),
    [orderedTracks]
  );
  const audioTracks = useMemo(
    () => orderedTracks.filter((t) => t.kind === 'A'),
    [orderedTracks]
  );

  const timelineSpanSeconds = Math.max(
    Math.ceil(totalDuration + 15),
    Math.ceil(viewportWidth / Math.max(1, pixelsPerSecond))
  );
  const timelineWidthPx = Math.max(viewportWidth, timelineSpanSeconds * pixelsPerSecond);
  const maxScrollLeft = Math.max(0, timelineWidthPx - viewportWidth);

  useEffect(() => {
    const el = tracksScrollRef.current;
    if (!el) return;
    const updateWidth = () => setViewportWidth(Math.max(120, el.clientWidth));
    updateWidth();
    const obs = new ResizeObserver(updateWidth);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const syncPlayheadDom = (
    time: number,
    pps: number,
    vpW: number,
    maxScroll: number,
    autoFollow: boolean
  ) => {
    const playheadPx = time * pps;
    const transform = `translate3d(${playheadPx}px, 0, 0)`;
    if (rulerPlayheadRef.current) {
      rulerPlayheadRef.current.style.transform = transform;
    }
    if (tracksPlayheadRef.current) {
      tracksPlayheadRef.current.style.transform = transform;
    }
    if (autoFollow && !userHasScrolledRef.current && !isRulerDraggingRef.current) {
      const el = tracksScrollRef.current;
      if (el) {
        const anchorOffset = Math.max(60, Math.round(vpW * 0.45));
        if (playheadPx > el.scrollLeft + vpW - 28 || playheadPx < el.scrollLeft + 16) {
          const nextScroll = clamp(playheadPx - anchorOffset, 0, maxScroll);
          if (Math.abs(el.scrollLeft - nextScroll) > 0.5) {
            isProgrammaticScrollRef.current = true;
            el.scrollLeft = nextScroll;
            if (rulerScrollRef.current) {
              rulerScrollRef.current.scrollLeft = nextScroll;
            }
            requestAnimationFrame(() => {
              isProgrammaticScrollRef.current = false;
            });
          }
        }
      }
    }
  };

  // Re-enable timeline auto-follow whenever playback starts
  useEffect(() => {
    if (isPlaying) {
      userHasScrolledRef.current = false;
    }
  }, [isPlaying]);

  // Drive 60fps timeline playhead + horizontal auto-scroll directly during playback or seek/scrub
  useEffect(() => {
    if (!subscribePlaybackTime) return;
    return subscribePlaybackTime((t) => {
      const timeChanged = Math.abs(t - lastPlayheadTimeRef.current) > 0.0005;
      lastPlayheadTimeRef.current = t;
      if (timeChanged && !isRulerDraggingRef.current) {
        userHasScrolledRef.current = false;
      }
      syncPlayheadDom(t, pixelsPerSecond, viewportWidth, maxScrollLeft, true);
    });
  }, [subscribePlaybackTime, pixelsPerSecond, viewportWidth, maxScrollLeft]);

  // Keep playhead transform & scrub position aligned when paused, scrubbed or zoomed
  useEffect(() => {
    const timeChanged = Math.abs(currentTime - lastPlayheadTimeRef.current) > 0.0005;
    lastPlayheadTimeRef.current = currentTime;
    if (timeChanged && !isRulerDraggingRef.current) {
      userHasScrolledRef.current = false;
    }
    syncPlayheadDom(currentTime, pixelsPerSecond, viewportWidth, maxScrollLeft, true);
  }, [currentTime, pixelsPerSecond, viewportWidth, maxScrollLeft]);

  const handleTracksScroll = () => {
    if (!isProgrammaticScrollRef.current) {
      userHasScrolledRef.current = true;
    }
    const el = tracksScrollRef.current;
    if (!el) return;
    if (rulerScrollRef.current) {
      rulerScrollRef.current.scrollLeft = el.scrollLeft;
    }
    if (clips.length > 80 || Math.abs(el.scrollLeft - scrollLeft) > 80) {
      setScrollLeft(el.scrollLeft);
    }
    if (syncingScrollRef.current !== 'labels' && labelsScrollRef.current) {
      syncingScrollRef.current = 'tracks';
      labelsScrollRef.current.scrollTop = el.scrollTop;
      requestAnimationFrame(() => {
        if (syncingScrollRef.current === 'tracks') syncingScrollRef.current = null;
      });
    }
  };

  const handleLabelsScroll = () => {
    const el = labelsScrollRef.current;
    if (!el) return;
    if (syncingScrollRef.current !== 'tracks' && tracksScrollRef.current) {
      syncingScrollRef.current = 'labels';
      tracksScrollRef.current.scrollTop = el.scrollTop;
      requestAnimationFrame(() => {
        if (syncingScrollRef.current === 'labels') syncingScrollRef.current = null;
      });
    }
  };

  const autoScrollRafRef = useRef<number | null>(null);
  const autoScrollSpeedRef = useRef<number>(0);
  const autoScrollCallbackRef = useRef<(() => void) | null>(null);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
    autoScrollSpeedRef.current = 0;
    autoScrollCallbackRef.current = null;
  }, []);

  const triggerAutoScroll = useCallback(
    (clientX: number, onTick?: () => void) => {
      autoScrollCallbackRef.current = onTick ?? null;
      const el = tracksScrollRef.current;
      if (!el) {
        stopAutoScroll();
        return;
      }
      const rect = el.getBoundingClientRect();
      const EDGE_ZONE = 70; // 70px responsive boundary from left/right visible edges
      let speed = 0;

      if (clientX < rect.left + EDGE_ZONE) {
        const dist = (rect.left + EDGE_ZONE) - clientX;
        speed = -Math.min(38, Math.max(3, dist * 0.42));
      } else if (clientX > rect.right - EDGE_ZONE) {
        const dist = clientX - (rect.right - EDGE_ZONE);
        speed = Math.min(38, Math.max(3, dist * 0.42));
      }

      autoScrollSpeedRef.current = speed;

      if (speed === 0) {
        if (autoScrollRafRef.current !== null) {
          cancelAnimationFrame(autoScrollRafRef.current);
          autoScrollRafRef.current = null;
        }
        return;
      }

      if (autoScrollRafRef.current === null) {
        const loop = () => {
          const currentEl = tracksScrollRef.current;
          const currentSpeed = autoScrollSpeedRef.current;
          if (!currentEl || currentSpeed === 0) {
            autoScrollRafRef.current = null;
            return;
          }
          const maxScroll = Math.max(
            0,
            currentEl.scrollWidth - currentEl.clientWidth
          );
          const prev = currentEl.scrollLeft;
          const next = clamp(prev + currentSpeed, 0, maxScroll);
          if (Math.abs(next - prev) > 0.05) {
            currentEl.scrollLeft = next;
            if (rulerScrollRef.current) {
              rulerScrollRef.current.scrollLeft = next;
            }
            setScrollLeft(next);
            autoScrollCallbackRef.current?.();
          }
          autoScrollRafRef.current = requestAnimationFrame(loop);
        };
        autoScrollRafRef.current = requestAnimationFrame(loop);
      }
    },
    [stopAutoScroll]
  );

  useEffect(() => {
    return () => {
      stopAutoScroll();
    };
  }, [stopAutoScroll]);

  const canSplit = useMemo(() => {
    if (selectedClipIds.length === 0) return false;
    return clips.some(
      (c) =>
        selectedSet.has(c.id) &&
        !getTrackControl(effectiveTrackSettings, c.track).locked &&
        currentTime > c.startTime + 0.1 &&
        currentTime < c.startTime + c.duration - 0.1
    );
  }, [clips, selectedClipIds.length, selectedSet, currentTime, effectiveTrackSettings]);

  const canSplitAny = useMemo(
    () =>
      clips.some(
        (c) =>
          !getTrackControl(effectiveTrackSettings, c.track).locked &&
          currentTime > c.startTime + 0.1 &&
          currentTime < c.startTime + c.duration - 0.1
      ),
    [clips, currentTime, effectiveTrackSettings]
  );

  const canExtractAudio = useMemo(() => {
    if (selectedClipIds.length === 0) return false;
    return clips.some((c) => {
      if (!selectedSet.has(c.id)) return false;
      if (getTrackControl(effectiveTrackSettings, c.track).locked) return false;
      const asset = assets.find((a) => a.id === c.assetId);
      return asset?.type === 'video';
    });
  }, [clips, selectedClipIds.length, selectedSet, effectiveTrackSettings, assets]);

  const selectedCompoundClip = useMemo(
    () => (selectedClipIds.length === 1 ? clips.find((c) => c.id === selectedClipIds[0] && Boolean(c.isCompound)) : null),
    [selectedClipIds, clips]
  );

  const canCreateCompound = useMemo(
    () => selectedClipIds.length >= 1 && !selectedCompoundClip,
    [selectedClipIds.length, selectedCompoundClip]
  );

  useEffect(() => {
    if (!clipContextMenu) return;
    const closeMenu = () => setClipContextMenu(null);
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setClipContextMenu(null);
    };
    window.addEventListener('pointerdown', closeMenu);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', closeMenu);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [clipContextMenu]);

  const getSnapPoints = (excludeIds: Set<string>): number[] => {
    if (!snapEnabled) return [];
    const points = [0, currentTime];
    for (const c of clips) {
      if (excludeIds.has(c.id)) continue;
      points.push(c.startTime, c.startTime + c.duration);
    }
    return points;
  };

  const focusTimeline = () => {
    timelineRootRef.current?.focus({ preventScroll: true });
  };

  const handleTimelineKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      e.stopPropagation();
      onSelectAll();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) {
        onDecomposeCompound?.();
      } else {
        onCreateCompound?.();
      }
    }
  };

  const startPlayheadScrub = (clientX: number) => {
    focusTimeline();
    isRulerDraggingRef.current = true;
    let latestClientX = clientX;

    const updateFromClientX = (cx: number) => {
      const scrollEl = tracksScrollRef.current || rulerScrollRef.current;
      if (!scrollEl) return;
      const rect = scrollEl.getBoundingClientRect();
      const relX = cx - rect.left + scrollEl.scrollLeft;
      const x = clamp(relX, 0, timelineWidthPx);
      const nextTime = Math.max(0, Number((x / pixelsPerSecond).toFixed(3)));
      lastPlayheadTimeRef.current = nextTime;
      syncPlayheadDom(nextTime, pixelsPerSecond, viewportWidth, maxScrollLeft, false);
      onSeek(nextTime);
    };

    updateFromClientX(clientX);

    const onMove = (moveEv: PointerEvent) => {
      latestClientX = moveEv.clientX;
      updateFromClientX(moveEv.clientX);
      triggerAutoScroll(moveEv.clientX, () => {
        updateFromClientX(latestClientX);
      });
    };
    const onUp = () => {
      isRulerDraggingRef.current = false;
      stopAutoScroll();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    startPlayheadScrub(e.clientX);
  };

  const findHoveredTrackAtClientY = (clientY: number): TrackDescriptor | null => {
    for (const track of orderedTracks) {
      const row = trackRowRefs.current[track.id];
      if (!row) continue;
      const rect = row.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        return track;
      }
    }
    return null;
  };

  const startTrackHeaderReorderDrag = (e: React.PointerEvent, track: TrackDescriptor) => {
    if (!onReorderTrack || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    focusTimeline();

    const sectionTracks = track.kind === 'A' ? audioTracks : renderableTracks;
    if (sectionTracks.length <= 1) return;

    const startY = e.clientY;
    let dragged = false;
    let latestOver: { overId: TrackId; edge: 'before' | 'after' } | null = null;

    const resolveTarget = (clientY: number) => {
      let chosen: { overId: TrackId; edge: 'before' | 'after' } | null = null;
      for (let i = 0; i < sectionTracks.length; i++) {
        const cand = sectionTracks[i];
        const row = trackRowRefs.current[cand.id];
        if (!row) continue;
        const rect = row.getBoundingClientRect();
        if (i === 0 && clientY < rect.top) {
          chosen = { overId: cand.id, edge: 'before' };
          break;
        }
        if (clientY >= rect.top && clientY <= rect.bottom) {
          const mid = rect.top + rect.height / 2;
          chosen = { overId: cand.id, edge: clientY < mid ? 'before' : 'after' };
          break;
        }
        if (i === sectionTracks.length - 1 && clientY > rect.bottom) {
          chosen = { overId: cand.id, edge: 'after' };
          break;
        }
      }
      return chosen;
    };

    const onMove = (moveEv: PointerEvent) => {
      if (Math.abs(moveEv.clientY - startY) > 4) dragged = true;
      if (!dragged) return;
      const next = resolveTarget(moveEv.clientY);
      if (next) {
        latestOver = next;
        setTrackReorderDrag({ sourceId: track.id, ...next });
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setTrackReorderDrag(null);
      if (!dragged || !latestOver) return;

      const fromIdx = sectionTracks.findIndex((t) => t.id === track.id);
      const overIdx = sectionTracks.findIndex((t) => t.id === latestOver!.overId);
      if (fromIdx === -1 || overIdx === -1) return;
      let targetIdx = latestOver.edge === 'before' ? overIdx : overIdx + 1;
      if (fromIdx < targetIdx) targetIdx -= 1;
      targetIdx = Math.max(0, Math.min(sectionTracks.length - 1, targetIdx));
      if (targetIdx !== fromIdx) {
        onReorderTrack(track.id, targetIdx);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleTracksAreaPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    focusTimeline();
    const area = tracksAreaRef.current;
    if (!area) return;

    const areaRect = area.getBoundingClientRect();
    const startX = clamp(e.clientX - areaRect.left, 0, areaRect.width);
    const startY = clamp(e.clientY - areaRect.top, 0, areaRect.height);
    const additive = e.metaKey || e.ctrlKey || e.shiftKey;
    const baseSelection = additive ? [...selectedClipIds] : [];
    let dragged = false;
    let latestClientX = e.clientX;
    let latestClientY = e.clientY;

    const getTrackYBounds = (trackId: TrackId): { top: number; bottom: number } => {
      const rowEl = trackRowRefs.current[trackId];
      if (rowEl) {
        return { top: rowEl.offsetTop, bottom: rowEl.offsetTop + rowEl.offsetHeight };
      }
      return { top: 0, bottom: 0 };
    };

    const updateMarqueeFromClient = (clientX: number, clientY: number) => {
      const currentArea = tracksAreaRef.current;
      if (!currentArea) return;
      const currentRect = currentArea.getBoundingClientRect();
      const curX = clamp(clientX - currentRect.left, 0, currentArea.scrollWidth || currentRect.width);
      const curY = clamp(clientY - currentRect.top, 0, currentRect.height);
      if (Math.abs(curX - startX) > 4 || Math.abs(curY - startY) > 4) {
        dragged = true;
      }
      if (!dragged) return;

      const box: MarqueeBox = {
        left: Math.min(startX, curX),
        top: Math.min(startY, curY),
        width: Math.abs(curX - startX),
        height: Math.abs(curY - startY),
      };
      setMarqueeBox(box);

      const boxRight = box.left + box.width;
      const boxBottom = box.top + box.height;
      const hitIds: string[] = [];

      for (const clip of clips) {
        const clipLeft = clip.startTime * pixelsPerSecond;
        const clipRight =
          clipLeft +
          Math.max(
            pixelsPerSecond >= 30 ? 16 : pixelsPerSecond >= 10 ? 8 : 4,
            clip.duration * pixelsPerSecond
          );
        const { top, bottom } = getTrackYBounds(clip.track);

        const intersectsX = clipLeft <= boxRight && clipRight >= box.left;
        const intersectsY = top <= boxBottom && bottom >= box.top;
        if (intersectsX && intersectsY) {
          hitIds.push(clip.id);
        }
      }

      if (additive) {
        const merged = Array.from(new Set([...baseSelection, ...hitIds]));
        onChangeSelection(merged);
      } else {
        onChangeSelection(hitIds);
      }
    };

    const onMove = (moveEv: PointerEvent) => {
      latestClientX = moveEv.clientX;
      latestClientY = moveEv.clientY;
      updateMarqueeFromClient(moveEv.clientX, moveEv.clientY);
      triggerAutoScroll(moveEv.clientX, () => {
        updateMarqueeFromClient(latestClientX, latestClientY);
      });
    };

    const onUp = (upEv: PointerEvent) => {
      stopAutoScroll();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setMarqueeBox(null);
      if (!dragged && !additive) {
        onChangeSelection([]);
        const scrollEl = tracksScrollRef.current;
        const currentRect = area.getBoundingClientRect();
        const clickedX = clamp(startX, 0, timelineWidthPx);
        const clickedTime = Math.max(0, Number((clickedX / pixelsPerSecond).toFixed(3)));
        lastPlayheadTimeRef.current = clickedTime;
        syncPlayheadDom(clickedTime, pixelsPerSecond, viewportWidth, maxScrollLeft, false);
        onSeek(clickedTime);
        const clickedTrack = findHoveredTrackAtClientY(upEv.clientY);
        if (clickedTrack) {
          onSelectTrack?.(clickedTrack.id);
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startClipDrag = (e: React.PointerEvent, clip: TimelineClip) => {
    e.stopPropagation();
    focusTimeline();

    const isToggleMod = e.metaKey || e.ctrlKey;
    const isRangeMod = e.shiftKey;

    if (isToggleMod) {
      const exists = selectedSet.has(clip.id);
      const next = exists
        ? selectedClipIds.filter((id) => id !== clip.id)
        : [...selectedClipIds, clip.id];
      onChangeSelection(next);
      anchorClipIdRef.current = clip.id;
      return;
    }

    if (isRangeMod && anchorClipIdRef.current) {
      const sorted = [...clips].sort((a, b) => a.startTime - b.startTime);
      const idxA = sorted.findIndex((c) => c.id === anchorClipIdRef.current);
      const idxB = sorted.findIndex((c) => c.id === clip.id);
      if (idxA !== -1 && idxB !== -1) {
        const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        const rangeIds = sorted.slice(lo, hi + 1).map((c) => c.id);
        onChangeSelection(Array.from(new Set([...selectedClipIds, ...rangeIds])));
        return;
      }
    }

    const dragSelectionIds = selectedSet.has(clip.id) ? selectedClipIds : [clip.id];
    if (!selectedSet.has(clip.id)) {
      onChangeSelection([clip.id]);
    }
    anchorClipIdRef.current = clip.id;

    if (getTrackControl(effectiveTrackSettings, clip.track).locked) {
      return;
    }

    const dragSet = new Set(dragSelectionIds);
    const dragClips = clips.filter(
      (c) => dragSet.has(c.id) && !getTrackControl(effectiveTrackSettings, c.track).locked
    );
    if (dragClips.length === 0) return;

    const origStarts = new Map(dragClips.map((c) => [c.id, c.startTime]));
    const minOrigStart = Math.min(...dragClips.map((c) => c.startTime));
    const draggedExpectedKind = getExpectedTrackKindForClip(clip);
    const draggedIsAudio = draggedExpectedKind === 'A';
    const canSwitchTrack = dragClips.every(
      (c) => getExpectedTrackKindForClip(c) === draggedExpectedKind
    );
    const newOverlayKind: TrackKind = draggedExpectedKind;

    const startX = e.clientX;
    const startY = e.clientY;
    const startScrollLeft = tracksScrollRef.current?.scrollLeft ?? 0;
    let latestClientX = startX;
    let latestClientY = startY;
    const origDraggedStart = clip.startTime;
    const snapPoints = getSnapPoints(dragSet);
    const snapThreshold = 10 / pixelsPerSecond;
    let moved = false;

    const isDroppedAboveTopOverlay = (clientY: number): boolean => {
      if (!canSwitchTrack || draggedIsAudio || !onMoveClipsToNewTrack) return false;
      const topTrack = renderableTracks[0];
      const topRow = topTrack ? trackRowRefs.current[topTrack.id] : null;
      if (!topRow) return false;
      const topRect = topRow.getBoundingClientRect();
      return clientY < topRect.top - 6;
    };

    const isDroppedBelowBottomAudio = (clientY: number): boolean => {
      if (!canSwitchTrack || !draggedIsAudio || !onMoveClipsToNewTrack) return false;
      const bottomTrack = audioTracks[audioTracks.length - 1];
      const bottomRow = bottomTrack ? trackRowRefs.current[bottomTrack.id] : null;
      if (!bottomRow) return false;
      const bottomRect = bottomRow.getBoundingClientRect();
      return clientY > bottomRect.bottom + 6;
    };

    const computeGroupUpdates = (clientX: number, clientY: number) => {
      const currentScrollLeft = tracksScrollRef.current?.scrollLeft ?? 0;
      const scrollDiff = currentScrollLeft - startScrollLeft;
      const dx = (clientX - startX) + scrollDiff;
      let targetDraggedStart = Math.max(0, origDraggedStart + dx / pixelsPerSecond);

      if (snapEnabled) {
        const startSnap = snapTime(targetDraggedStart, snapPoints, snapThreshold);
        const endSnap = snapTime(targetDraggedStart + clip.duration, snapPoints, snapThreshold);
        if (startSnap.snappedTo !== null) {
          targetDraggedStart = startSnap.time;
          setActiveSnapLine(startSnap.snappedTo);
        } else if (endSnap.snappedTo !== null) {
          targetDraggedStart = Math.max(0, endSnap.time - clip.duration);
          setActiveSnapLine(endSnap.snappedTo);
        } else {
          setActiveSnapLine(null);
        }
      }

      const rawDelta = targetDraggedStart - origDraggedStart;
      const safeDelta = Math.max(-minOrigStart, rawDelta);

      const aboveTop = isDroppedAboveTopOverlay(clientY);
      const belowBottom = !aboveTop && isDroppedBelowBottomAudio(clientY);
      let nextTrackForGroup: TrackId | undefined;
      if (canSwitchTrack && !aboveTop && !belowBottom) {
        const hovered = findHoveredTrackAtClientY(clientY);
        if (
          hovered &&
          hovered.kind === draggedExpectedKind &&
          !getTrackControl(effectiveTrackSettings, hovered.id).locked
        ) {
          nextTrackForGroup = hovered.id;
        } else if (getTrackKind(clip.track) !== draggedExpectedKind) {
          // Auto-correct clip currently sitting on an incompatible track (e.g. image/video on T1 -> V1/V2)
          nextTrackForGroup = findOrExpandTrackForSpan(
            clips.filter((c) => !dragSet.has(c.id)),
            draggedExpectedKind,
            Math.max(0, origDraggedStart + safeDelta),
            clip.duration,
            effectiveTrackSettings,
            undefined,
            orderedTracks.map((t) => t.id)
          );
        }
      }

      setDragNewTrackBanner(
        aboveTop
          ? { kind: newOverlayKind, placement: 'top' }
          : belowBottom
          ? { kind: 'A', placement: 'bottom' }
          : null
      );
      setDragTargetTrackId(nextTrackForGroup ?? null);

      return {
        aboveTop,
        belowBottom,
        updates: dragClips.map((c) => ({
          id: c.id,
          startTime: Number(((origStarts.get(c.id) ?? c.startTime) + safeDelta).toFixed(3)),
          ...(nextTrackForGroup ? { track: nextTrackForGroup } : {}),
        })),
      };
    };

    const onMove = (moveEv: PointerEvent) => {
      latestClientX = moveEv.clientX;
      latestClientY = moveEv.clientY;
      const dx = moveEv.clientX - startX;
      const dy = moveEv.clientY - startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
      if (!moved) return;
      const res = computeGroupUpdates(moveEv.clientX, moveEv.clientY);
      onMoveClips(res.updates, false);

      triggerAutoScroll(moveEv.clientX, () => {
        const autoRes = computeGroupUpdates(latestClientX, latestClientY);
        onMoveClips(autoRes.updates, false);
      });
    };

    const onUp = (upEv: PointerEvent) => {
      stopAutoScroll();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setActiveSnapLine(null);
      setDragTargetTrackId(null);
      setDragNewTrackBanner(null);
      if (moved) {
        const res = computeGroupUpdates(upEv.clientX, upEv.clientY);
        setDragTargetTrackId(null);
        setDragNewTrackBanner(null);
        if (res.aboveTop && onMoveClipsToNewTrack) {
          onMoveClipsToNewTrack(
            res.updates.map((u) => ({ id: u.id, startTime: u.startTime })),
            newOverlayKind,
            'top'
          );
        } else if (res.belowBottom && onMoveClipsToNewTrack) {
          onMoveClipsToNewTrack(
            res.updates.map((u) => ({ id: u.id, startTime: u.startTime })),
            'A',
            'bottom'
          );
        } else {
          // Auto-generate / pick a free track if dropped overlapping another clip on the same track
          const workingPool = clips
            .filter((c) => !dragSet.has(c.id))
            .map((c) => ({ track: c.track, startTime: c.startTime, duration: c.duration }));
          const knownTrackIds = orderedTracks.map((t) => t.id);
          const resolvedUpdates = res.updates.map((u) => {
            const orig = dragClips.find((c) => c.id === u.id);
            if (!orig) return u;
            const expectedKind = getExpectedTrackKindForClip(orig);
            const preferredTrack = u.track ?? orig.track;
            const uEnd = u.startTime + Math.max(0.05, orig.duration);
            const hasCollision =
              getTrackKind(preferredTrack) !== expectedKind ||
              getTrackControl(effectiveTrackSettings, preferredTrack).locked ||
              workingPool.some((other) => {
                if (other.track !== preferredTrack) return false;
                const oEnd = other.startTime + other.duration;
                return u.startTime < oEnd - 0.02 && other.startTime < uEnd - 0.02;
              });
            const finalTrack = hasCollision
              ? findOrExpandTrackForSpan(
                  workingPool,
                  expectedKind,
                  u.startTime,
                  orig.duration,
                  effectiveTrackSettings,
                  preferredTrack,
                  knownTrackIds
                )
              : preferredTrack;
            if (!knownTrackIds.includes(finalTrack)) knownTrackIds.push(finalTrack);
            workingPool.push({
              track: finalTrack,
              startTime: u.startTime,
              duration: orig.duration,
            });
            return {
              ...u,
              track: finalTrack,
            };
          });
          onMoveClips(resolvedUpdates, true);
        }
      } else if (dragSelectionIds.length > 1) {
        onChangeSelection([clip.id]);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startClipTrim = (
    e: React.PointerEvent,
    clip: TimelineClip,
    edge: 'left' | 'right'
  ) => {
    e.stopPropagation();
    focusTimeline();
    onChangeSelection([clip.id]);
    anchorClipIdRef.current = clip.id;
    if (getTrackControl(effectiveTrackSettings, clip.track).locked) return;

    const startX = e.clientX;
    const startScrollLeft = tracksScrollRef.current?.scrollLeft ?? 0;
    let latestClientX = startX;
    const origStart = clip.startTime;
    const origDur = clip.duration;
    const origOffset = clip.sourceOffset;
    const asset = assetById.get(clip.assetId);
    const isBoundedMedia = asset?.type === 'video' || asset?.type === 'audio';
    const maxMediaDur = asset?.duration ?? 60;
    const snapPoints = getSnapPoints(new Set([clip.id]));
    const snapThreshold = 9 / pixelsPerSecond;

    const computeTrim = (clientX: number) => {
      const currentScrollLeft = tracksScrollRef.current?.scrollLeft ?? 0;
      const scrollDiff = currentScrollLeft - startScrollLeft;
      const dt = (clientX - startX + scrollDiff) / pixelsPerSecond;
      if (edge === 'left') {
        let nextStart = clamp(origStart + dt, 0, origStart + origDur - 0.25);
        if (snapEnabled) {
          const s = snapTime(nextStart, snapPoints, snapThreshold);
          if (s.snappedTo !== null) {
            nextStart = clamp(s.time, 0, origStart + origDur - 0.25);
            setActiveSnapLine(s.snappedTo);
          } else {
            setActiveSnapLine(null);
          }
        }
        const delta = nextStart - origStart;
        const nextOffset = isBoundedMedia
          ? clamp(origOffset + delta * clip.speed, 0, Math.max(0, maxMediaDur - 0.25))
          : origOffset;
        const actualDelta = isBoundedMedia ? (nextOffset - origOffset) / clip.speed : delta;
        const clampedStart = Math.max(0, origStart + actualDelta);
        const nextDur = Math.max(0.25, origDur - (clampedStart - origStart));
        return { start: clampedStart, duration: nextDur, offset: nextOffset };
      } else {
        let nextEnd = Math.max(origStart + 0.25, origStart + origDur + dt);
        if (snapEnabled) {
          const s = snapTime(nextEnd, snapPoints, snapThreshold);
          if (s.snappedTo !== null) {
            nextEnd = Math.max(origStart + 0.25, s.time);
            setActiveSnapLine(s.snappedTo);
          } else {
            setActiveSnapLine(null);
          }
        }
        let nextDur = nextEnd - origStart;
        if (isBoundedMedia) {
          const maxAvailDur = Math.max(0.25, (maxMediaDur - origOffset) / clip.speed);
          nextDur = Math.min(nextDur, maxAvailDur);
        }
        return { start: origStart, duration: nextDur, offset: origOffset };
      }
    };

    const onMove = (moveEv: PointerEvent) => {
      latestClientX = moveEv.clientX;
      const res = computeTrim(moveEv.clientX);
      onTrimClip(
        clip.id,
        Number(res.start.toFixed(3)),
        Number(res.duration.toFixed(3)),
        Number(res.offset.toFixed(3)),
        false
      );
      triggerAutoScroll(moveEv.clientX, () => {
        const autoRes = computeTrim(latestClientX);
        onTrimClip(
          clip.id,
          Number(autoRes.start.toFixed(3)),
          Number(autoRes.duration.toFixed(3)),
          Number(autoRes.offset.toFixed(3)),
          false
        );
      });
    };

    const onUp = (upEv: PointerEvent) => {
      stopAutoScroll();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setActiveSnapLine(null);
      const res = computeTrim(upEv.clientX);
      onTrimClip(
        clip.id,
        Number(res.start.toFixed(3)),
        Number(res.duration.toFixed(3)),
        Number(res.offset.toFixed(3)),
        true
      );
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startTransitionResize = (
    e: React.PointerEvent,
    clip: TimelineClip,
    edge: 'in' | 'out'
  ) => {
    e.stopPropagation();
    focusTimeline();
    if (!onResizeTransition || getTrackControl(effectiveTrackSettings, clip.track).locked) return;

    const startX = e.clientX;
    const origDur =
      edge === 'in'
        ? clip.transitionInDuration ?? 0.5
        : clip.transitionOutDuration ?? 0.5;
    const maxDur = clamp(Number((clip.duration * 0.85).toFixed(2)), 0.2, 3.0);

    const computeDur = (clientX: number) => {
      const dx = clientX - startX;
      const deltaSeconds = (edge === 'in' ? dx : -dx) / pixelsPerSecond;
      return Number(clamp(origDur + deltaSeconds, 0.15, maxDur).toFixed(2));
    };

    setResizingTransInfo({ clipId: clip.id, edge, duration: origDur });

    const onMove = (moveEv: PointerEvent) => {
      const nextDur = computeDur(moveEv.clientX);
      setResizingTransInfo({ clipId: clip.id, edge, duration: nextDur });
      onResizeTransition(clip.id, edge, nextDur, false);
    };

    const onUp = (upEv: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const nextDur = computeDur(upEv.clientX);
      setResizingTransInfo(null);
      onResizeTransition(clip.id, edge, nextDur, true);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startClipVolumeDrag = (e: React.PointerEvent, clip: TimelineClip) => {
    e.stopPropagation();
    e.preventDefault();
    focusTimeline();
    if (!onChangeClipVolume || getTrackControl(effectiveTrackSettings, clip.track).locked) return;

    const startY = e.clientY;
    const origVol = clip.muted ? 0 : Math.round(clamp(clip.volume ?? 100, 0, 200));

    const computeVol = (clientY: number) => {
      const dy = startY - clientY;
      return Math.round(clamp(origVol + (dy / 56) * 200, 0, 200));
    };

    setDraggingClipVolume({ clipId: clip.id, volume: origVol });

    const onMove = (moveEv: PointerEvent) => {
      const nextVol = computeVol(moveEv.clientY);
      setDraggingClipVolume({ clipId: clip.id, volume: nextVol });
      onChangeClipVolume(clip.id, nextVol, false);
    };

    const onUp = (upEv: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const nextVol = computeVol(upEv.clientY);
      setDraggingClipVolume(null);
      onChangeClipVolume(clip.id, nextVol, true);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startTrackVolumeDrag = (
    e: React.PointerEvent,
    trackId: TrackId,
    initialVol: number
  ) => {
    e.stopPropagation();
    e.preventDefault();
    focusTimeline();
    if (!onChangeTrackVolume || getTrackControl(effectiveTrackSettings, trackId).locked) return;

    const startY = e.clientY;
    const origVol = Math.round(clamp(initialVol, 0, 200));

    const computeVol = (clientY: number) => {
      const dy = startY - clientY;
      return Math.round(clamp(origVol + (dy / 56) * 200, 0, 200));
    };

    setDraggingTrackVolume({ trackId, volume: origVol });

    const onMove = (moveEv: PointerEvent) => {
      const nextVol = computeVol(moveEv.clientY);
      setDraggingTrackVolume({ trackId, volume: nextVol });
      onChangeTrackVolume(trackId, nextVol, false);
    };

    const onUp = (upEv: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const nextVol = computeVol(upEv.clientY);
      setDraggingTrackVolume(null);
      onChangeTrackVolume(trackId, nextVol, true);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const tickStep =
    pixelsPerSecond >= 90
      ? 1
      : pixelsPerSecond >= 45
      ? 2
      : pixelsPerSecond >= 20
      ? 5
      : pixelsPerSecond >= 10
      ? 10
      : pixelsPerSecond >= 5
      ? 30
      : pixelsPerSecond >= 2
      ? 60
      : 120;
  const ticks: number[] = [];
  for (let s = 0; s <= timelineSpanSeconds; s += tickStep) {
    ticks.push(s);
  }

  return (
    <section
      ref={timelineRootRef}
      tabIndex={0}
      onKeyDown={handleTimelineKeyDown}
      onMouseDown={focusTimeline}
      style={{ '--tl-h': `${height}px` } as React.CSSProperties}
      className="h-[38dvh] min-h-[144px] sm:min-h-[168px] max-h-[320px] lg:max-h-none lg:h-[var(--tl-h)] shrink-0 bg-[#0A0D13] border-t border-white/[0.1] flex flex-col select-none outline-none focus-visible:ring-1 focus-visible:ring-white/30"
    >
      {/* Timeline Toolbar — crisp, flat, studio-grade */}
      <div className="h-8 shrink-0 px-2 bg-[#10141C] border-b border-white/[0.08] flex flex-nowrap items-center gap-1.5 overflow-hidden">
        {/* Scrollable ordered tool lane — every item shrink-0 so buttons never overlap */}
        <div
          className="flex-1 min-w-0 flex flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar py-0.5 [&_button]:text-[10px]"
          onDragOver={(e) => {
            if (toolDragState) e.preventDefault();
          }}
        >
          {toolbarTools.map((toolId) => {
            const isOverBefore =
              toolDragState?.overId === toolId &&
              toolDragState.sourceId !== toolId &&
              toolDragState.edge === 'before';
            const isOverAfter =
              toolDragState?.overId === toolId &&
              toolDragState.sourceId !== toolId &&
              toolDragState.edge === 'after';

            const dragWrapProps = {
              draggable: true,
              onDragStart: (e: React.DragEvent<HTMLDivElement>) => {
                e.dataTransfer.setData('application/x-hbl-toolbar-tool', toolId);
                e.dataTransfer.effectAllowed = 'move';
                setToolDragState({ sourceId: toolId, overId: toolId, edge: 'before' });
              },
              onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
                if (!e.dataTransfer.types.includes('application/x-hbl-toolbar-tool') && !toolDragState) return;
                e.preventDefault();
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                const edge: 'before' | 'after' = e.clientX - rect.left < rect.width / 2 ? 'before' : 'after';
                const sourceId = toolDragState?.sourceId ?? toolId;
                if (toolDragState?.overId !== toolId || toolDragState?.edge !== edge) {
                  setToolDragState({ sourceId, overId: toolId, edge });
                }
              },
              onDrop: (e: React.DragEvent<HTMLDivElement>) => {
                const dragged = (e.dataTransfer.getData('application/x-hbl-toolbar-tool') || toolDragState?.sourceId) as TimelineToolId | '';
                if (!dragged) return;
                e.preventDefault();
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                const edge: 'before' | 'after' = e.clientX - rect.left < rect.width / 2 ? 'before' : 'after';
                moveToolbarTool(dragged, toolId, edge);
                setToolDragState(null);
              },
              onDragEnd: () => setToolDragState(null),
            };

            let node: React.ReactNode = null;

            switch (toolId) {
              case 'split':
                node = (
                  <button
                    type="button"
                    onClick={() => onSplitAtPlayhead(false)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'split',
                        title: 'Split Clip Tool',
                        description:
                          'Cut selected clips (or click the Scissors button on the playhead pointer) at the current time.',
                        shortcut: 'S',
                      });
                    }}
                    disabled={!canSplit}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white border border-transparent rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
                    title="Split selected clips at playhead (S) — Drag to reorder"
                  >
                    <Scissors className="w-3 h-3 shrink-0" />
                    <span className="hidden sm:inline">Split</span>
                  </button>
                );
                break;
              case 'extract-audio':
                if (!onExtractAudio) break;
                node = (
                  <button
                    type="button"
                    onClick={onExtractAudio}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'extract-audio',
                        title: 'Detach / Extract Audio Tool',
                        description:
                          'Separate audio from the selected video clip onto its own audio track and mute original video sound.',
                        shortcut: 'Ctrl+Shift+E',
                      });
                    }}
                    disabled={!canExtractAudio || isExtractingAudio}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-200 hover:text-white bg-emerald-500/15 border border-emerald-400/35 rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
                    title="Detach audio from selected video clip onto an audio track (Ctrl+Shift+E) — Drag to reorder"
                  >
                    {isExtractingAudio ? (
                      <Loader2 className="w-3 h-3 text-emerald-300 animate-spin shrink-0" />
                    ) : (
                      <AudioLines className="w-3 h-3 text-emerald-300 shrink-0" />
                    )}
                    <span className="hidden sm:inline">Detach Audio</span>
                  </button>
                );
                break;
              case 'compound':
                if (!onCreateCompound && !onDecomposeCompound) break;
                node = (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedCompoundClip) {
                        onDecomposeCompound?.();
                      } else {
                        onCreateCompound?.();
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'compound',
                        title: selectedCompoundClip ? 'Decompose Compound Clip' : 'Create Compound Clip Tool',
                        description: selectedCompoundClip
                          ? 'Uncompound nested sequence back to individual timeline clips.'
                          : 'Combine selected clips into a single compound clip.',
                        shortcut: 'Ctrl+G',
                      });
                    }}
                    disabled={!selectedCompoundClip && !canCreateCompound}
                    className={`glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium border rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0 ${
                      selectedCompoundClip
                        ? 'bg-amber-500/15 text-amber-200 border-amber-400/40 hover:text-white'
                        : canCreateCompound
                        ? 'bg-teal-500/15 text-teal-200 border-teal-400/40 hover:text-white'
                        : 'text-slate-300 hover:text-white border-transparent'
                    }`}
                    title={
                      selectedCompoundClip
                        ? 'Decompose Compound Clip back to original clips (Ctrl+Shift+G)'
                        : 'Group selected clips into a Compound Clip (Ctrl+G) — Drag to reorder'
                    }
                  >
                    <Layers className="w-3 h-3 text-amber-300 shrink-0" />
                    <span className="hidden sm:inline">
                      {selectedCompoundClip ? 'Decompose' : 'Compound'}
                    </span>
                  </button>
                );
                break;
              case 'duplicate':
                node = (
                  <button
                    type="button"
                    onClick={onDuplicateSelected}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'duplicate',
                        title: selectedTrackId ? 'Duplicate Selected Track' : 'Duplicate Clips Tool',
                        description: selectedTrackId
                          ? 'Create a new track and duplicate all clips from the selected track onto it.'
                          : 'Clone all currently selected timeline clips immediately after them.',
                      });
                    }}
                    disabled={selectedClipIds.length === 0 && !selectedTrackId}
                    className={`glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium border rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0 ${
                      selectedTrackId
                        ? 'text-teal-200 hover:text-white bg-teal-500/15 border-teal-400/40'
                        : 'text-slate-200 hover:text-white border-transparent'
                    }`}
                    title={
                      selectedTrackId
                        ? `Duplicate track ${selectedTrackId} to a new track (Ctrl+D)`
                        : 'Duplicate selected clips (Ctrl+D) — Drag to reorder'
                    }
                  >
                    <Copy className="w-3 h-3 shrink-0" />
                    <span className="hidden md:inline">
                      {selectedTrackId ? 'Dup Track' : 'Duplicate'}
                    </span>
                  </button>
                );
                break;
              case 'delete':
                node = (
                  <button
                    type="button"
                    onClick={onDeleteSelected}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'delete',
                        title: 'Delete Clips Tool',
                        description: 'Remove selected clips from the timeline (undoable with Ctrl+Z).',
                        shortcut: 'Delete',
                      });
                    }}
                    disabled={selectedClipIds.length === 0}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-rose-400 border border-transparent rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
                    title="Delete selected clips (Delete) — Drag to reorder"
                  >
                    <Trash2 className="w-3 h-3 shrink-0" />
                    <span className="hidden md:inline">Delete</span>
                  </button>
                );
                break;
              case 'undo':
                node = (
                  <button
                    type="button"
                    onClick={() => onUndo?.()}
                    disabled={!canUndo || !onUndo}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white border border-transparent rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
                    title="Undo (Ctrl+Z) — Drag to reorder"
                  >
                    <Undo2 className="w-3 h-3 shrink-0" />
                    <span className="hidden lg:inline">Undo</span>
                  </button>
                );
                break;
              case 'redo':
                node = (
                  <button
                    type="button"
                    onClick={() => onRedo?.()}
                    disabled={!canRedo || !onRedo}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white border border-transparent rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
                    title="Redo (Ctrl+Y) — Drag to reorder"
                  >
                    <Redo2 className="w-3 h-3 shrink-0" />
                    <span className="hidden lg:inline">Redo</span>
                  </button>
                );
                break;
              case 'select-all':
                node = (
                  <button
                    type="button"
                    onClick={onSelectAll}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'select-all',
                        title: 'Select All Timeline Clips',
                        description: 'Select every clip across all Title, Video, and Audio tracks.',
                        shortcut: 'Ctrl/Cmd+A',
                      });
                    }}
                    disabled={clips.length === 0}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-300 hover:text-white border border-transparent rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
                    title="Select all clips on timeline (Ctrl/Cmd+A) — Drag to reorder"
                  >
                    <CheckSquare className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="hidden lg:inline">All</span>
                  </button>
                );
                break;
              case 'clear-selection':
                node = (
                  <button
                    type="button"
                    onClick={() => {
                      onChangeSelection([]);
                      onSelectTrack?.(null);
                    }}
                    disabled={selectedClipIds.length === 0 && !selectedTrackId}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-300 hover:text-white border border-transparent rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
                    title="Clear clip & track selection — Drag to reorder"
                  >
                    <XCircle className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="hidden lg:inline">None</span>
                  </button>
                );
                break;
              case 'add-text':
                node = (
                  <button
                    type="button"
                    onClick={onAddQuickText}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'add-text',
                        title: 'Add Text Overlay Tool',
                        description:
                          'Insert a new title overlay at the playhead (auto-expands to T2+ if needed).',
                      });
                    }}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white border border-transparent rounded whitespace-nowrap shrink-0"
                    title="Open Advanced Text Overlay Studio — Drag to reorder"
                  >
                    <Type className="w-3 h-3 text-sky-400 shrink-0" />
                    <span className="hidden sm:inline">Text</span>
                  </button>
                );
                break;
              case 'captions':
                if (!onOpenCaptions) break;
                node = (
                  <button
                    type="button"
                    onClick={onOpenCaptions}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenCaptions();
                    }}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white border border-transparent rounded whitespace-nowrap shrink-0"
                    title="Open Advanced Captions Studio — Drag to reorder"
                  >
                    <Captions className="w-3 h-3 text-violet-300 shrink-0" />
                    <span className="hidden sm:inline">Captions</span>
                  </button>
                );
                break;
              case 'autosync-cmd':
                if (!onOpenAutoSyncCmd) break;
                node = (
                  <button
                    type="button"
                    onClick={onOpenAutoSyncCmd}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-teal-200 hover:text-white bg-teal-500/15 border border-teal-400/35 rounded whitespace-nowrap shrink-0"
                    title="Open Auto-Sync Command Console (Folder Voiceover + Images) — Drag to reorder"
                  >
                    <Terminal className="w-3 h-3 text-teal-300 shrink-0" />
                    <span className="hidden sm:inline">Auto-Sync</span>
                  </button>
                );
                break;
              case 'sync-voice':
                if (!onSyncImagesToVoice) break;
                node = (
                  <button
                    type="button"
                    onClick={onSyncImagesToVoice}
                    disabled={!clips.some((c) => assets.find((a) => a.id === c.assetId)?.type === 'image')}
                    className="glow-btn flex items-center gap-1 h-5 px-1.5 text-[10px] font-medium text-amber-200 hover:text-white bg-amber-500/15 border border-amber-400/35 rounded whitespace-nowrap shrink-0 disabled:opacity-40 disabled:hover:text-amber-200"
                    title="Auto-Sync Images to Voice — Drag to reorder"
                  >
                    <Wand2 className="w-2.5 h-2.5 text-amber-300 shrink-0" />
                    <span className="hidden sm:inline">Sync</span>
                  </button>
                );
                break;
              case 'auto-style-images':
                if (!onAutoProStyleImages) break;
                node = (
                  <button
                    type="button"
                    onClick={onAutoProStyleImages}
                    disabled={timelineImageCount === 0}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'auto-style-images',
                        title: 'All Images Pro Mix',
                        description:
                          'Apply distinct animations, Ken Burns motion, color + FX presets, and smooth transitions to every image clip. Click again for a fresh variation.',
                      });
                    }}
                    className="glow-btn flex items-center gap-1 h-5 px-1.5 text-[10px] font-medium text-sky-100 hover:text-white bg-sky-500/18 border border-sky-400/40 rounded whitespace-nowrap shrink-0 disabled:opacity-35 disabled:pointer-events-none"
                    title={`All Images (${timelineImageCount}): Apply varied Pro animations, effects & transitions (click again for fresh mix)`}
                  >
                    <ImageIcon className="w-2.5 h-2.5 text-sky-300 shrink-0" />
                    <span>All Img FX</span>
                    {timelineImageCount > 0 && (
                      <span className="font-mono text-[9px] text-sky-300/90 tabular-nums">
                        {timelineImageCount}
                      </span>
                    )}
                  </button>
                );
                break;
              case 'auto-style-videos':
                if (!onAutoProStyleVideos) break;
                node = (
                  <button
                    type="button"
                    onClick={onAutoProStyleVideos}
                    disabled={timelineVideoCount === 0}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'auto-style-videos',
                        title: 'All Videos Pro Mix',
                        description:
                          'Apply distinct pro animations, cinematic FX presets, and smooth seam transitions to every video clip. Click again for a fresh variation.',
                      });
                    }}
                    className="glow-btn flex items-center gap-1 h-5 px-1.5 text-[10px] font-medium text-violet-100 hover:text-white bg-violet-500/18 border border-violet-400/40 rounded whitespace-nowrap shrink-0 disabled:opacity-35 disabled:pointer-events-none"
                    title={`All Videos (${timelineVideoCount}): Apply varied Pro animations, effects & transitions (click again for fresh mix)`}
                  >
                    <Film className="w-2.5 h-2.5 text-violet-300 shrink-0" />
                    <span>All Vid FX</span>
                    {timelineVideoCount > 0 && (
                      <span className="font-mono text-[9px] text-violet-300/90 tabular-nums">
                        {timelineVideoCount}
                      </span>
                    )}
                  </button>
                );
                break;
              case 'fonts':
                if (!onOpenFonts) break;
                node = (
                  <button
                    type="button"
                    onClick={onOpenFonts}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Open Font Library — Drag to reorder"
                  >
                    <Type className="w-3 h-3 text-sky-300 shrink-0" />
                    <span className="hidden sm:inline">Fonts</span>
                  </button>
                );
                break;
              case 'export':
                if (!onOpenExport) break;
                node = (
                  <button
                    type="button"
                    onClick={onOpenExport}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-teal-200 hover:text-white bg-teal-500/15 border border-teal-400/35 rounded whitespace-nowrap shrink-0"
                    title="Open Export Dialog — Drag to reorder"
                  >
                    <Download className="w-3 h-3 text-teal-300 shrink-0" />
                    <span className="hidden sm:inline">Export</span>
                  </button>
                );
                break;
              case 'mask':
                node = (
                  <button
                    type="button"
                    onClick={() => {
                      if (onFocusInspectorTool && selectedClipIds.length > 0) {
                        onFocusInspectorTool('video mask');
                      } else if (onOpenMaskModal) {
                        onOpenMaskModal();
                      } else {
                        onFocusInspectorTool?.('video mask');
                      }
                    }}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Mask Tool & Custom Mask Designer — Drag to reorder"
                  >
                    <Shapes className="w-3 h-3 text-teal-300 shrink-0" />
                    <span className="hidden sm:inline">Mask</span>
                  </button>
                );
                break;
              case 'crop':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('crop')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Crop & Transform Framing Controls — Drag to reorder"
                  >
                    <Crop className="w-3 h-3 text-sky-300 shrink-0" />
                    <span className="hidden sm:inline">Crop</span>
                  </button>
                );
                break;
              case 'keyframes':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('keyframe animation')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Keyframe Animation Controls — Drag to reorder"
                  >
                    <Diamond className="w-3 h-3 text-amber-300 shrink-0" />
                    <span className="hidden sm:inline">Keys</span>
                  </button>
                );
                break;
              case 'animations':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('animations in out')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Clip In / Out / Loop Animations — Drag to reorder"
                  >
                    <Sparkles className="w-3 h-3 text-violet-300 shrink-0" />
                    <span className="hidden sm:inline">Anim</span>
                  </button>
                );
                break;
              case 'speed':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('playback speed')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Playback Speed & Fades — Drag to reorder"
                  >
                    <Gauge className="w-3 h-3 text-emerald-300 shrink-0" />
                    <span className="hidden sm:inline">Speed</span>
                  </button>
                );
                break;
              case 'blend':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('blending splice')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Blend Mode & Opacity — Drag to reorder"
                  >
                    <Layers className="w-3 h-3 text-sky-300 shrink-0" />
                    <span className="hidden sm:inline">Blend</span>
                  </button>
                );
                break;
              case 'transitions':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('transitions')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Transitions Controls — Drag to reorder"
                  >
                    <ArrowLeftRight className="w-3 h-3 text-teal-300 shrink-0" />
                    <span className="hidden sm:inline">Trans</span>
                  </button>
                );
                break;
              case 'effects':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('glow visual effects')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Glow & Visual Effects — Drag to reorder"
                  >
                    <Wand2 className="w-3 h-3 text-violet-300 shrink-0" />
                    <span className="hidden sm:inline">FX</span>
                  </button>
                );
                break;
              case 'bg-remove':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('chroma key cutout')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="AI Cutout & Background Removal — Drag to reorder"
                  >
                    <Eraser className="w-3 h-3 text-emerald-300 shrink-0" />
                    <span className="hidden sm:inline">Cutout</span>
                  </button>
                );
                break;
              case 'outline':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('border effect outline')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Border & Outline Effect — Drag to reorder"
                  >
                    <Square className="w-3 h-3 text-amber-300 shrink-0" />
                    <span className="hidden sm:inline">Outline</span>
                  </button>
                );
                break;
              case 'frames':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('frame overlay')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Frame Overlay Controls — Drag to reorder"
                  >
                    <Frame className="w-3 h-3 text-sky-300 shrink-0" />
                    <span className="hidden sm:inline">Frames</span>
                  </button>
                );
                break;
              case 'color':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('color grade filter')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Color Grading & Filters — Drag to reorder"
                  >
                    <Palette className="w-3 h-3 text-rose-300 shrink-0" />
                    <span className="hidden sm:inline">Color</span>
                  </button>
                );
                break;
              case 'audio-mix':
                if (!onFocusInspectorTool) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onFocusInspectorTool('audio level mute')}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 hover:text-white bg-[#141822] border border-white/[0.1] rounded whitespace-nowrap shrink-0"
                    title="Audio Level & Volume Controls — Drag to reorder"
                  >
                    <Volume2 className="w-3 h-3 text-emerald-300 shrink-0" />
                    <span className="hidden sm:inline">Audio</span>
                  </button>
                );
                break;
              case 'render':
                if (!onManualRender) break;
                node = (
                  <button
                    type="button"
                    onClick={onManualRender}
                    disabled={clips.length === 0}
                    className={`relative overflow-hidden glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium rounded border whitespace-nowrap shrink-0 disabled:opacity-40 ${
                      prerenderStatus?.state === 'ready'
                        ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/40 hover:text-white'
                        : prerenderStatus?.state === 'rendering'
                        ? 'bg-teal-500/15 text-teal-200 border-teal-400/40 hover:text-white'
                        : 'bg-[#141822] text-slate-200 hover:text-white border-white/[0.12]'
                    }`}
                    title={
                      prerenderStatus?.state === 'rendering'
                        ? `${prerenderStatus.label || 'Rendering timeline data...'} (Click to stop)`
                        : prerenderStatus?.state === 'ready'
                        ? 'Timeline rendered (100%) — Click to re-check/render'
                        : 'Render timeline clips & overlays now — Drag to reorder'
                    }
                  >
                    {prerenderStatus?.state === 'rendering' ? (
                      <Loader2 className="w-3 h-3 text-teal-300 animate-spin shrink-0" />
                    ) : prerenderStatus?.state === 'ready' ? (
                      <Check className="w-3 h-3 text-emerald-300 shrink-0" />
                    ) : (
                      <Cpu className="w-3 h-3 text-teal-400 shrink-0" />
                    )}
                    <span>
                      {prerenderStatus?.state === 'rendering'
                        ? `${prerenderStatus.percent}%`
                        : prerenderStatus?.state === 'ready'
                        ? 'Rendered'
                        : 'Render'}
                    </span>
                    {prerenderStatus && prerenderStatus.totalItems > 0 && prerenderStatus.state !== 'idle' && (
                      <span
                        className={`pointer-events-none absolute left-0 bottom-0 h-[2px] transition-[width] duration-200 ${
                          prerenderStatus.state === 'ready' ? 'bg-emerald-400' : 'bg-teal-400'
                        }`}
                        style={{ width: `${prerenderStatus.percent}%` }}
                      />
                    )}
                  </button>
                );
                break;
              case 'snap':
                node = (
                  <button
                    type="button"
                    onClick={() => onChangeSnapEnabled(!snapEnabled)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenProperties({
                        kind: 'tool',
                        toolId: 'snap',
                        title: 'Magnetic Snapping Settings',
                        description: 'Snap clip edges cleanly to playhead and adjacent clip boundaries.',
                      });
                    }}
                    className={`glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium rounded border whitespace-nowrap shrink-0 ${
                      snapEnabled
                        ? 'bg-teal-500/15 text-teal-200 border-teal-400/40'
                        : 'text-slate-400 hover:text-white border-transparent'
                    }`}
                    title="Toggle magnetic clip snapping — Drag to reorder"
                  >
                    <Magnet className="w-3 h-3 shrink-0" />
                    <span className="hidden sm:inline">Snap</span>
                  </button>
                );
                break;
              case 'jump-start':
                node = (
                  <button
                    type="button"
                    onClick={() => onSeek(0)}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-300 hover:text-white border border-transparent rounded whitespace-nowrap shrink-0"
                    title="Jump playhead to start (0:00) — Drag to reorder"
                  >
                    <SkipBack className="w-3 h-3 shrink-0" />
                    <span className="hidden lg:inline">Start</span>
                  </button>
                );
                break;
              case 'jump-end':
                node = (
                  <button
                    type="button"
                    onClick={() => onSeek(Math.max(0, totalDuration))}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-300 hover:text-white border border-transparent rounded whitespace-nowrap shrink-0"
                    title="Jump playhead to end — Drag to reorder"
                  >
                    <SkipForward className="w-3 h-3 shrink-0" />
                    <span className="hidden lg:inline">End</span>
                  </button>
                );
                break;
              case 'micro-zoom':
                node = (
                  <button
                    type="button"
                    onClick={() => onChangePixelsPerSecond(pixelsPerSecond <= 4 ? 68 : 2)}
                    className={`glow-btn px-1.5 py-0.5 rounded text-[10px] font-mono font-medium border whitespace-nowrap shrink-0 ${
                      pixelsPerSecond <= 4
                        ? 'bg-teal-500/20 border-teal-400/50 text-teal-200'
                        : 'bg-white/[0.04] border-white/[0.08] text-slate-300 hover:text-white'
                    }`}
                    title="Toggle ultra-compact micro zoom (2 px/s) — Drag to reorder"
                  >
                    Micro
                  </button>
                );
                break;
              case 'fit-zoom':
                node = (
                  <button
                    type="button"
                    onClick={() => {
                      const fitVal = Math.max(
                        1,
                        Math.min(160, Math.floor((viewportWidth - 40) / Math.max(1, totalDuration || 10)))
                      );
                      onChangePixelsPerSecond(fitVal);
                    }}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border bg-white/[0.04] border-white/[0.08] text-slate-300 hover:text-white whitespace-nowrap shrink-0"
                    title="Fit entire project onto screen — Drag to reorder"
                  >
                    <Maximize2 className="w-2.5 h-2.5 shrink-0" />
                    <span className="hidden sm:inline">Fit</span>
                  </button>
                );
                break;
              case 'add-track-v':
                if (!onAddTrack) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onAddTrack('V')}
                    className="glow-btn flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-sky-500/10 hover:bg-sky-500/20 border border-sky-400/30 text-sky-200 whitespace-nowrap shrink-0"
                    title="Add Video Track — Drag to reorder"
                  >
                    <Plus className="w-2.5 h-2.5 shrink-0" />
                    <span>V</span>
                  </button>
                );
                break;
              case 'add-track-a':
                if (!onAddTrack) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onAddTrack('A')}
                    className="glow-btn flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 whitespace-nowrap shrink-0"
                    title="Add Audio Track — Drag to reorder"
                  >
                    <Plus className="w-2.5 h-2.5 shrink-0" />
                    <span>A</span>
                  </button>
                );
                break;
              case 'add-track-t':
                if (!onAddTrack) break;
                node = (
                  <button
                    type="button"
                    onClick={() => onAddTrack('T')}
                    className="glow-btn flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-violet-500/10 hover:bg-violet-500/20 border border-violet-400/30 text-violet-200 whitespace-nowrap shrink-0"
                    title="Add Title Track — Drag to reorder"
                  >
                    <Plus className="w-2.5 h-2.5 shrink-0" />
                    <span>T</span>
                  </button>
                );
                break;
              case 'marker':
                if (!onAddMarker) break;
                node = (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onAddMarker()}
                      className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-cyan-200 hover:text-white bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-400/30 rounded whitespace-nowrap shrink-0"
                      title="Add Timeline Marker at Playhead (Shift+M) — Drag to reorder"
                    >
                      <Flag className="w-3 h-3 shrink-0" />
                      <span className="hidden sm:inline">Mark</span>
                    </button>
                    {onJumpMarker && markers.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => onJumpMarker('prev')}
                          className="p-0.5 rounded text-slate-400 hover:text-cyan-200 hover:bg-white/[0.06]"
                          title="Jump to Previous Marker (Alt+Shift+M)"
                        >
                          <ChevronLeft className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onJumpMarker('next')}
                          className="p-0.5 rounded text-slate-400 hover:text-cyan-200 hover:bg-white/[0.06]"
                          title="Jump to Next Marker (Alt+M)"
                        >
                          <ChevronRight className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>
                );
                break;
              case 'freeze-frame':
                if (!onFreezeFrame) break;
                node = (
                  <button
                    type="button"
                    onClick={onFreezeFrame}
                    disabled={clips.length === 0}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-sky-200 hover:text-white bg-sky-500/10 hover:bg-sky-500/20 border border-sky-400/30 rounded whitespace-nowrap shrink-0 disabled:opacity-40"
                    title="Freeze Frame at Playhead (capture 2.5s still image) — Drag to reorder"
                  >
                    <Snowflake className="w-3 h-3 shrink-0" />
                    <span className="hidden sm:inline">Freeze</span>
                  </button>
                );
                break;
              case 'auto-cut-silence':
                if (!onAutoCutSilence) break;
                node = (
                  <button
                    type="button"
                    onClick={onAutoCutSilence}
                    disabled={clips.length === 0 || isDetectingSilenceOrBeats}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-rose-200 hover:text-white bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/30 rounded whitespace-nowrap shrink-0 disabled:opacity-40"
                    title="Auto Cut Silence (remove long dead-air gaps) — Drag to reorder"
                  >
                    {isDetectingSilenceOrBeats ? (
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                    ) : (
                      <ScissorsLineDashed className="w-3 h-3 shrink-0" />
                    )}
                    <span className="hidden sm:inline">Cut Silence</span>
                  </button>
                );
                break;
              case 'beat-markers':
                if (!onDetectBeatMarkers) break;
                node = (
                  <button
                    type="button"
                    onClick={onDetectBeatMarkers}
                    disabled={clips.length === 0 || isDetectingSilenceOrBeats}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-200 hover:text-white bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/30 rounded whitespace-nowrap shrink-0 disabled:opacity-40"
                    title="Detect Audio Beats & place Beat Markers — Drag to reorder"
                  >
                    {isDetectingSilenceOrBeats ? (
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                    ) : (
                      <Music className="w-3 h-3 shrink-0" />
                    )}
                    <span className="hidden sm:inline">Beats</span>
                  </button>
                );
                break;
              case 'voiceover-record':
                if (!onToggleVoiceoverRecord) break;
                node = (
                  <button
                    type="button"
                    onClick={onToggleVoiceoverRecord}
                    className={`glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium rounded border whitespace-nowrap shrink-0 transition-all ${
                      isRecordingVoiceover
                        ? 'bg-rose-600/35 text-rose-100 border-rose-400 animate-pulse'
                        : 'text-rose-200 hover:text-white bg-rose-500/10 hover:bg-rose-500/20 border-rose-400/30'
                    }`}
                    title={
                      isRecordingVoiceover
                        ? 'Stop recording voiceover & add clip to timeline'
                        : 'Record live microphone voiceover onto timeline — Drag to reorder'
                    }
                  >
                    <Mic className="w-3 h-3 shrink-0" />
                    <span>
                      {isRecordingVoiceover
                        ? `REC ${Math.floor(voiceoverRecordSeconds / 60)}:${String(voiceoverRecordSeconds % 60).padStart(2, '0')}`
                        : 'Voice'}
                    </span>
                  </button>
                );
                break;
              case 'ripple-delete':
                if (!onRippleDeleteSelected) break;
                node = (
                  <button
                    type="button"
                    onClick={onRippleDeleteSelected}
                    disabled={selectedClipIds.length === 0}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-200 hover:text-white bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/30 rounded whitespace-nowrap shrink-0 disabled:opacity-40"
                    title="Ripple Delete selected clips and close gap (Shift+Delete) — Drag to reorder"
                  >
                    <Trash2 className="w-3 h-3 shrink-0" />
                    <span className="hidden md:inline">Ripple</span>
                  </button>
                );
                break;
              case 'close-gaps':
                if (!onCloseAllGaps) break;
                node = (
                  <button
                    type="button"
                    onClick={onCloseAllGaps}
                    disabled={clips.length < 2}
                    className="glow-btn flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-teal-200 hover:text-white bg-teal-500/10 hover:bg-teal-500/20 border border-teal-400/30 rounded whitespace-nowrap shrink-0 disabled:opacity-40"
                    title="Close All Empty Gaps between clips on unlocked tracks — Drag to reorder"
                  >
                    <ArrowLeftRight className="w-3 h-3 shrink-0" />
                    <span className="hidden md:inline">Close Gaps</span>
                  </button>
                );
                break;
            }

            if (!node) return null;

            return (
              <div
                key={toolId}
                {...dragWrapProps}
                className={`relative shrink-0 flex items-center rounded-md cursor-grab active:cursor-grabbing transition-opacity ${
                  toolDragState?.sourceId === toolId ? 'opacity-45' : 'opacity-100'
                }`}
              >
                {isOverBefore && (
                  <span
                    aria-hidden="true"
                    className="w-[2px] h-5 mr-0.5 rounded-full bg-teal-400 shrink-0"
                  />
                )}
                {node}
                {isOverAfter && (
                  <span
                    aria-hidden="true"
                    className="w-[2px] h-5 ml-0.5 rounded-full bg-teal-400 shrink-0"
                  />
                )}
              </div>
            );
          })}

          {selectedTrackId ? (
            <span className="ml-1 shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-500/15 border border-teal-400/40 text-[11px] font-mono text-teal-200 whitespace-nowrap">
              <span>Track {selectedTrackId}</span>
              <button
                type="button"
                onClick={() => onSelectTrack?.(null)}
                className="text-teal-300/80 hover:text-white"
                title="Clear track selection"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ) : (
            selectedClipIds.length > 1 && (
              <span className="ml-1 shrink-0 text-xs font-mono text-teal-300 whitespace-nowrap">
                {selectedClipIds.length} selected
              </span>
            )
          )}

          {selectedClipIds.length > 1 && onSetBatchDuration && (
            <div
              className="ml-1 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#0B101B] border border-teal-400/35 shrink-0"
              title="Set one manual duration for all selected clips/pictures in sequence"
            >
              <span className="text-[10.5px] text-slate-400 hidden md:inline">Dur</span>
              <input
                type="number"
                min={0.1}
                max={86400}
                step={0.1}
                value={batchDurDraft}
                onChange={(e) => setBatchDurDraft(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    const parsed = parseFloat(batchDurDraft);
                    if (Number.isFinite(parsed) && parsed >= 0.1) {
                      const next = Number(clamp(parsed, 0.1, 86400).toFixed(2));
                      setBatchDurDraft(String(next));
                      onSetBatchDuration(next, true);
                    }
                  }
                }}
                aria-label="Batch duration in seconds"
                className="w-12 px-1 py-0.5 text-[11px] font-mono text-right text-slate-100 bg-[#07090F] border border-white/[0.12] rounded focus:outline-none focus:border-teal-400"
              />
              <span className="text-[10px] font-mono text-slate-500">s</span>
              <button
                type="button"
                onClick={() => {
                  const parsed = parseFloat(batchDurDraft);
                  if (!Number.isFinite(parsed) || parsed < 0.1) return;
                  const next = Number(clamp(parsed, 0.1, 86400).toFixed(2));
                  setBatchDurDraft(String(next));
                  onSetBatchDuration(next, true);
                }}
                className="glow-btn-prism px-2 py-0.5 rounded text-[10.5px] font-semibold text-white whitespace-nowrap"
              >
                Apply All
              </button>
            </div>
          )}
        </div>

        {/* Pinned right controls — ultra-compact & strictly separated */}
        <div className="shrink-0 flex flex-nowrap items-center gap-1 pl-1.5 border-l border-white/[0.08] bg-[#070A11]">
          <div
            role="group"
            aria-label="Track height preset"
            className="flex items-center rounded bg-[#0C101A] border border-white/[0.08] p-0.5 gap-0.5 shrink-0"
          >
            {(
              [
                { id: 'xsmall', label: 'XS', desc: 'Extra Small' },
                { id: 'compact', label: 'S', desc: 'Small' },
                { id: 'normal', label: 'M', desc: 'Medium' },
                { id: 'tall', label: 'L', desc: 'Large' },
              ] as const
            ).map((opt) => {
              const active = trackDensity === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => selectTrackDensity(opt.id)}
                  title={`Track size: ${opt.desc} (${opt.label})`}
                  className={`px-1 py-0.5 rounded text-[9.5px] leading-none font-mono font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                      : 'text-slate-400 hover:text-white border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {onToggleTimelineExpand && (
            <button
              type="button"
              onClick={onToggleTimelineExpand}
              className={`hidden lg:flex glow-btn items-center justify-center p-0.5 rounded border whitespace-nowrap shrink-0 ${
                isTimelineExpanded
                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                  : 'bg-white/[0.04] text-slate-300 hover:text-white border-white/[0.08]'
              }`}
              title={isTimelineExpanded ? 'Compact timeline height (bigger preview)' : 'Expand timeline height (more tracks)'}
              aria-label={isTimelineExpanded ? 'Compact timeline height' : 'Expand timeline height'}
            >
              {isTimelineExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsToolbarEditorOpen(true)}
            className="glow-btn flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-teal-200 hover:text-white bg-teal-500/12 hover:bg-teal-500/22 border border-teal-400/35 whitespace-nowrap shrink-0"
            title="Add, remove, or reorder timeline toolbar tools"
          >
            <SlidersHorizontal className="w-3 h-3 shrink-0" />
            <span className="hidden sm:inline">Tools</span>
          </button>

          <div
            className="flex flex-nowrap items-center gap-0.5 sm:gap-1 shrink-0"
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenProperties({
                kind: 'tool',
                toolId: 'zoom',
                title: 'Timeline Zoom Settings',
                description: 'Adjust pixels-per-second horizontal zoom across all timeline tracks.',
              });
            }}
          >
            <button
              type="button"
              onClick={() => {
                const step = pixelsPerSecond <= 4 ? 1 : pixelsPerSecond <= 16 ? 2 : 10;
                onChangePixelsPerSecond(Math.max(1, pixelsPerSecond - step));
              }}
              className="glow-btn p-0.5 text-slate-400 hover:text-white rounded border border-transparent shrink-0"
              title="Zoom out timeline (-)"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <input
              type="range"
              min={1}
              max={200}
              step={1}
              value={pixelsPerSecond}
              onChange={(e) => onChangePixelsPerSecond(Math.max(1, Number(e.target.value)))}
              className="w-12 sm:w-16 md:w-20 studio-slider shrink-0"
              aria-label="Timeline zoom"
              title={`Timeline scale: ${pixelsPerSecond} px/s`}
            />
            <button
              type="button"
              onClick={() => {
                const step = pixelsPerSecond < 4 ? 1 : pixelsPerSecond < 16 ? 2 : 10;
                onChangePixelsPerSecond(Math.min(200, pixelsPerSecond + step));
              }}
              className="glow-btn p-0.5 text-slate-400 hover:text-white rounded border border-transparent shrink-0"
              title="Zoom in timeline (+)"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <span className="hidden xl:inline-block text-[9.5px] font-mono text-slate-400 w-7 text-right shrink-0">
              {pixelsPerSecond}p
            </span>
          </div>
        </div>
      </div>

      {/* Customize Timeline Toolbar Modal */}
      {isToolbarEditorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3"
          onClick={() => setIsToolbarEditorOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[85dvh] rounded-xl bg-[#0C101A] border border-white/[0.12] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-[#070A11]">
              <div>
                <h3 className="font-display text-sm font-semibold text-white">
                  Customize Timeline Toolbar
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Add, remove, or move tools in any order. Saved automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsToolbarEditorOpen(false)}
                className="glow-btn w-7 h-7 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white flex items-center justify-center shrink-0"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search & Category Filter Bar */}
            <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#0C0F16] space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={toolbarSearch}
                  onChange={(e) => setToolbarSearch(e.target.value)}
                  placeholder="Search tools (mask, crop, keyframe, speed, color, text)..."
                  className="w-full pl-8 pr-8 py-1.5 rounded-lg bg-[#07090F] border border-white/[0.12] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-teal-400/60"
                />
                {toolbarSearch && (
                  <button
                    type="button"
                    onClick={() => setToolbarSearch('')}
                    className="glow-btn absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white border border-transparent"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {TIMELINE_TOOL_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setToolbarCategory(cat)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                      toolbarCategory === cat
                        ? 'bg-teal-600 text-white'
                        : 'bg-[#141822] text-slate-400 hover:text-slate-100 border border-white/[0.06]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {(() => {
              const q = toolbarSearch.trim().toLowerCase();
              const matchesFilter = (meta: TimelineToolMeta) => {
                if (toolbarCategory !== 'All' && meta.category !== toolbarCategory) return false;
                if (!q) return true;
                return (
                  meta.label.toLowerCase().includes(q) ||
                  meta.description.toLowerCase().includes(q) ||
                  meta.category.toLowerCase().includes(q) ||
                  (meta.shortcut ?? '').toLowerCase().includes(q)
                );
              };
              const visibleActive = toolbarTools
                .map((id, idx) => ({ id, idx, meta: TIMELINE_TOOL_CATALOG.find((t) => t.id === id) }))
                .filter((x): x is { id: TimelineToolId; idx: number; meta: TimelineToolMeta } => Boolean(x.meta && matchesFilter(x.meta)));
              const visibleAvailable = TIMELINE_TOOL_CATALOG.filter(
                (t) => !toolbarTools.includes(t.id) && matchesFilter(t)
              );

              return (
                <div className="flex-1 overflow-y-auto studio-scroll p-4 space-y-4">
                  {/* Active ordered tools */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-teal-300">
                        Active Tools ({visibleActive.length}/{toolbarTools.length})
                      </span>
                      <span className="text-[10.5px] text-slate-500">
                        Drag or use arrows to move
                      </span>
                    </div>

                    {visibleActive.length === 0 ? (
                      <div className="px-3 py-3 rounded-lg bg-[#0A0C10] border border-white/[0.06] text-[11px] text-slate-500">
                        No active tools match your filter.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {visibleActive.map(({ id, idx, meta }) => (
                          <div
                            key={id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('application/x-hbl-modal-tool', id);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => {
                              const dragged = e.dataTransfer.getData('application/x-hbl-modal-tool') as TimelineToolId | '';
                              if (!dragged || dragged === id) return;
                              e.preventDefault();
                              moveToolbarTool(dragged, id, 'before');
                            }}
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#0A0C10] border border-white/[0.08] hover:border-teal-400/35"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <GripVertical className="w-3.5 h-3.5 text-slate-500 shrink-0 cursor-grab" />
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-slate-100 truncate">
                                  {meta.label}
                                  {meta.shortcut && (
                                    <span className="ml-1.5 text-[10px] font-mono text-slate-500">
                                      {meta.shortcut}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10.5px] text-slate-500 truncate">
                                  {meta.category} · {meta.description}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => stepToolbarTool(id, -1)}
                                className="glow-btn w-6 h-6 rounded bg-white/[0.05] text-slate-300 hover:text-white flex items-center justify-center disabled:opacity-30"
                                title="Move left"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === toolbarTools.length - 1}
                                onClick={() => stepToolbarTool(id, 1)}
                                className="glow-btn w-6 h-6 rounded bg-white/[0.05] text-slate-300 hover:text-white flex items-center justify-center disabled:opacity-30"
                                title="Move right"
                              >
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={toolbarTools.length <= 1}
                                onClick={() => removeToolbarTool(id)}
                                className="glow-btn w-6 h-6 rounded bg-white/[0.05] text-slate-400 hover:text-rose-400 flex items-center justify-center disabled:opacity-30"
                                title="Remove from toolbar"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Available tools to add */}
                  <div className="space-y-2 pt-2 border-t border-white/[0.08]">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Available Tools ({visibleAvailable.length})
                    </span>
                    {visibleAvailable.length === 0 ? (
                      <div className="px-3 py-3 rounded-lg bg-[#0A0C10] border border-white/[0.06] text-[11px] text-slate-500">
                        {q || toolbarCategory !== 'All'
                          ? 'No matching available tools found.'
                          : 'All tools are currently active on your toolbar.'}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {visibleAvailable.map((meta) => (
                          <button
                            key={meta.id}
                            type="button"
                            onClick={() => addToolbarTool(meta.id)}
                            className="glow-card flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#141822] hover:bg-[#1B212F] border border-white/[0.07] text-left"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-slate-200 truncate">
                                {meta.label}
                              </div>
                              <div className="text-[10px] text-slate-500 truncate">
                                {meta.category} · {meta.description}
                              </div>
                            </div>
                            <span className="w-6 h-6 rounded bg-teal-500/18 border border-teal-400/35 text-teal-200 flex items-center justify-center shrink-0">
                              <Plus className="w-3.5 h-3.5" />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            <div className="px-4 py-2 border-t border-white/[0.08] bg-[#0E1117] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => persistToolbarTools(DEFAULT_TIMELINE_TOOLS)}
                className="glow-btn flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-slate-300 hover:text-white border border-white/[0.1] whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Default</span>
              </button>
              <button
                type="button"
                onClick={() => setIsToolbarEditorOpen(false)}
                className="glow-btn-prism px-3 py-1 rounded text-[11px] font-semibold text-white whitespace-nowrap"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sticky Header Row: Tracks Controls + Time Ruler */}
      <div className="h-7 shrink-0 flex border-b border-white/[0.1] bg-[#0E121A]">
        <div className="w-[230px] sm:w-[252px] lg:w-[274px] shrink-0 border-r border-white/[0.1] px-2 flex items-center justify-between gap-1 text-[10px] font-mono text-slate-300 bg-[#0D1118]">
          <span className="truncate font-semibold tracking-wide text-slate-200 uppercase text-[9.5px]">
            Tracks · {orderedTracks.length}
          </span>
          {onAddTrack && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onAddTrack('T')}
                title="Add Title Track"
                className="px-1.5 py-0.5 leading-none rounded bg-[#5B21B6] hover:bg-[#6D28D9] text-white font-semibold flex items-center gap-0.5 transition-colors"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>T</span>
              </button>
              <button
                type="button"
                onClick={() => onAddTrack('V')}
                title="Add Video Track"
                className="px-1.5 py-0.5 leading-none rounded bg-[#0369A1] hover:bg-[#0284C7] text-white font-semibold flex items-center gap-0.5 transition-colors"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>V</span>
              </button>
              <button
                type="button"
                onClick={() => onAddTrack('A')}
                title="Add Audio Track"
                className="px-1.5 py-0.5 leading-none rounded bg-[#047857] hover:bg-[#059669] text-white font-semibold flex items-center gap-0.5 transition-colors"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>A</span>
              </button>
            </div>
          )}
        </div>

        <div ref={rulerScrollRef} className="flex-1 min-w-0 overflow-hidden relative bg-[#0C1017]">
          <div
            onPointerDown={handleRulerPointerDown}
            style={{ width: timelineWidthPx }}
            className="h-full relative cursor-pointer touch-none"
          >
            {prerenderStatus && prerenderStatus.totalItems > 0 && prerenderStatus.state !== 'idle' && (
              <div
                aria-hidden="true"
                className={`absolute left-0 bottom-0 h-[3px] pointer-events-none transition-[width] duration-200 z-10 ${
                  prerenderStatus.state === 'ready' ? 'bg-emerald-500' : 'bg-sky-500'
                }`}
                style={{ width: `${Math.round((timelineWidthPx * prerenderStatus.percent) / 100)}px` }}
              />
            )}
            {ticks.map((sec, idx) => {
              const nextSec = ticks[idx + 1];
              const subPx = nextSec !== undefined ? (nextSec - sec) * pixelsPerSecond : 0;
              return (
                <div
                  key={sec}
                  className="absolute top-0 bottom-0 border-l border-white/[0.16] pl-1.5 pt-0.5 flex items-start text-[9.5px] font-mono font-medium tabular-nums text-slate-400 pointer-events-none"
                  style={{ left: sec * pixelsPerSecond }}
                >
                  <span>{formatShortTime(sec)}</span>
                  {subPx >= 48 && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 w-px h-2 bg-white/[0.12]"
                      style={{ left: Math.round(subPx / 2) }}
                    />
                  )}
                  {subPx >= 96 && (
                    <>
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 w-px h-1.5 bg-white/[0.08]"
                        style={{ left: Math.round(subPx / 4) }}
                      />
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 w-px h-1.5 bg-white/[0.08]"
                        style={{ left: Math.round((subPx * 3) / 4) }}
                      />
                    </>
                  )}
                </div>
              );
            })}

            {/* Work Area In / Out Range Highlight */}
            {(workAreaIn !== null || workAreaOut !== null) && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 bg-amber-400/14 border-x-2 border-amber-300/80 z-[5]"
                style={{
                  left: Math.max(0, (workAreaIn ?? 0) * pixelsPerSecond),
                  width: Math.max(
                    4,
                    ((workAreaOut ?? totalDuration) - (workAreaIn ?? 0)) * pixelsPerSecond
                  ),
                }}
              />
            )}

            {/* Timeline Markers & Beat Flags */}
            {markers.map((m) => {
              const colorMap: Record<TimelineMarkerColor, string> = {
                cyan: 'bg-cyan-400 border-cyan-200 text-slate-950',
                amber: 'bg-amber-400 border-amber-200 text-slate-950',
                rose: 'bg-rose-400 border-rose-200 text-white',
                emerald: 'bg-emerald-400 border-emerald-200 text-slate-950',
                violet: 'bg-violet-400 border-violet-200 text-white',
              };
              const isBeat = m.kind === 'beat';
              const badgeCls = colorMap[m.color] ?? colorMap.cyan;
              return (
                <button
                  key={m.id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSeek(m.time);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onDeleteMarker?.(m.id);
                  }}
                  title={`${m.label} (${formatShortTime(m.time)}) — Click to jump, Right-click to remove`}
                  className={`pointer-events-auto absolute z-10 -translate-x-1/2 cursor-pointer transition-transform hover:scale-110 ${
                    isBeat
                      ? 'bottom-0 w-2 h-2.5 rounded-t-sm border-t border-x ' + badgeCls + ' opacity-85'
                      : 'top-0.5 px-1 h-[15px] rounded-sm border text-[8.5px] font-bold leading-none flex items-center gap-0.5 shadow ' + badgeCls
                  }`}
                  style={{ left: m.time * pixelsPerSecond }}
                >
                  {!isBeat && <span className="truncate max-w-[44px]">{m.label}</span>}
                </button>
              );
            })}

            {/* Top Playhead Split Handle & Ruler Indicator */}
            <div
              ref={rulerPlayheadRef}
              className="absolute top-0 bottom-0 left-0 w-0 z-20 will-change-transform"
              style={{ transform: `translate3d(${currentTime * pixelsPerSecond}px, 0, 0)` }}
            >
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  startPlayheadScrub(e.clientX);
                }}
                title="Drag playhead pointer with cursor to scrub time"
                className="pointer-events-auto cursor-ew-resize absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-4 flex items-center justify-center group"
              >
                <div className="w-[2px] h-full bg-[#F43F5E] group-hover:bg-[#FB7185]" />
              </div>
              <button
                type="button"
                disabled={!canSplitAny}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSplitAtPlayhead(true);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenProperties({
                    kind: 'tool',
                    toolId: 'split',
                    title: 'Playhead Pointer Split Tool',
                    description:
                      'Click directly on the scissors icon above the playhead needle to split clips at the current frame.',
                    shortcut: 'S',
                  });
                }}
                title={
                  canSplitAny
                    ? 'Split clip at playhead pointer'
                    : 'Move playhead inside a clip to split'
                }
                className={`pointer-events-auto absolute top-0.5 -translate-x-1/2 w-5 h-[19px] rounded-sm flex items-center justify-center border transition-colors ${
                  canSplitAny
                    ? 'bg-[#E11D48] hover:bg-[#F43F5E] text-white border-rose-200/80 cursor-pointer'
                    : 'bg-[#171B26] text-slate-500 border-white/[0.14] cursor-not-allowed'
                }`}
              >
                <Scissors className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Vertically & Horizontally Scrollable Tracks Area */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Track Labels Column (Synced vertical scroll — Single-Row Studio Controls) */}
        <div
          ref={labelsScrollRef}
          onScroll={handleLabelsScroll}
          className="w-[230px] sm:w-[252px] lg:w-[274px] shrink-0 bg-[#0B0E16] border-r border-white/[0.08] overflow-y-auto overflow-x-hidden studio-scroll-thin"
        >
          {(() => {
            const anyReorderable =
              Boolean(onReorderTrack) && (renderableTracks.length > 1 || audioTracks.length > 1);
            const hasAnyRemovableTrack =
              Boolean(onRemoveEmptyTrack) &&
              orderedTracks.some(
                (t) => t.index > 1 && !clips.some((c) => c.track === t.id)
              );
            const soloMask = resolveEffectiveTrackMasks(
              effectiveTrackSettings,
              orderedTracks.map((t) => t.id)
            );
            return orderedTracks.map((track) => {
            const { badgeClass, accentClass, headerTintClass, Icon: TrackIcon } =
              getTrackVisualMeta(track, trackDensity);
            const heightPx = getEffectiveTrackHeight(track);
            const state = getTrackControl(effectiveTrackSettings, track.id);
            const isSolo = Boolean(state.solo);
            const isSilencedByOtherSolo =
              soloMask.hasAnySolo &&
              !isSolo &&
              Boolean(soloMask.hiddenTracks[track.id] || soloMask.mutedTracks[track.id]);
            const isLocked = state.locked;
            const isHidden = state.hidden;
            const isAudio = track.kind === 'A';
            const isVideo = track.kind === 'V';
            const isTitle = track.kind === 'T';
            const trackClipList = clips.filter((c) => c.track === track.id);
            const trackClipCount = trackClipList.length;
            const canRemove = track.index > 1 && trackClipCount === 0 && Boolean(onRemoveEmptyTrack);
            const isTrackSelected = selectedTrackId === track.id;

            const audioCapableTrackClips = trackClipList.filter((c) => {
              if (isAudio) return true;
              if (!isVideo) return false;
              const a = assetById.get(c.assetId);
              return a?.type === 'video';
            });
            const isTrackMuted =
              Boolean(state.muted) ||
              (isAudio && isHidden) ||
              (audioCapableTrackClips.length > 0 &&
                audioCapableTrackClips.every((c) => c.muted));
            const computedTrackVol =
              audioCapableTrackClips.length > 0
                ? Math.round(
                    audioCapableTrackClips.reduce(
                      (sum, c) => sum + (c.muted ? 0 : clamp(c.volume ?? 100, 0, 200)),
                      0
                    ) / audioCapableTrackClips.length
                  )
                : 100;
            const rawTrackVol =
              draggingTrackVolume?.trackId === track.id
                ? draggingTrackVolume.volume
                : computedTrackVol;
            const displayTrackVol = isTrackMuted ? 0 : rawTrackVol;
            const sliderFillPct = clamp((displayTrackVol / 200) * 100, 0, 100);
            const showAudioStrip = isAudio || isVideo;

            const sectionTracks = isAudio ? audioTracks : renderableTracks;
            const sectionIdx = sectionTracks.findIndex((t) => t.id === track.id);
            const canMoveUp = Boolean(onReorderTrack) && sectionIdx > 0;
            const canMoveDown = Boolean(onReorderTrack) && sectionIdx !== -1 && sectionIdx < sectionTracks.length - 1;
            const isReorderTargetBefore =
              trackReorderDrag?.overId === track.id && trackReorderDrag.edge === 'before';
            const isReorderTargetAfter =
              trackReorderDrag?.overId === track.id && trackReorderDrag.edge === 'after';
            const isReorderSource = trackReorderDrag?.sourceId === track.id;
            const layerBadgeText =
              !isAudio && renderableTracks.length > 1
                ? sectionIdx === 0
                  ? 'Top Overlay'
                  : sectionIdx === renderableTracks.length - 1
                  ? 'Base Layer'
                  : `Layer ${renderableTracks.length - sectionIdx}`
                : isTitle
                ? 'Overlay'
                : isVideo
                ? 'Video'
                : 'Audio';

            const handleToggleMuteClick = (e: React.MouseEvent) => {
              e.stopPropagation();
              if (onToggleTrackMute) {
                if (isAudio && isHidden) {
                  onToggleTrackHide?.(track.id);
                  if (state.muted) onToggleTrackMute(track.id);
                } else {
                  onToggleTrackMute(track.id);
                }
              } else if (isAudio && onToggleTrackHide) {
                onToggleTrackHide(track.id);
              } else if (onChangeTrackVolume) {
                onChangeTrackVolume(track.id, isTrackMuted ? 100 : 0, true);
              }
            };

            return (
              <div
                key={track.id}
                style={{ height: heightPx }}
                onClick={() => onSelectTrack?.(track.id)}
                title={`${track.label}${layerBadgeText ? ` · ${layerBadgeText}` : ''}`}
                className={`relative border-b border-black/45 pl-2.5 pr-1.5 py-0.5 flex items-center overflow-hidden transition-colors cursor-pointer select-none ${
                  isTrackSelected
                    ? 'bg-[#1D2B44] ring-1 ring-inset ring-white/45'
                    : isReorderSource
                    ? 'bg-[#182338] opacity-75'
                    : isHidden && !isAudio
                    ? 'bg-[#11141B] opacity-60'
                    : headerTintClass
                }`}
              >
                {/* Muted top indicator line */}
                {showAudioStrip && isTrackMuted && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-0 right-0 h-[2px] bg-rose-500/90 z-20"
                  />
                )}
                {isReorderTargetBefore && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-0 right-0 h-[2px] bg-cyan-400 z-30"
                  />
                )}
                {isReorderTargetAfter && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 left-0 right-0 h-[2px] bg-cyan-400 z-30"
                  />
                )}
                {/* Left track color spine */}
                <span
                  aria-hidden="true"
                  className={`absolute left-0 top-1 bottom-1 w-[4px] rounded-r ${
                    isTrackSelected
                      ? 'bg-sky-400'
                      : isHidden && !isAudio
                      ? 'bg-slate-600/60'
                      : accentClass
                  }`}
                />

                {/* SINGLE LINE: Track Identity + Volume Slider + Duplicate / Lock / Hide / Remove */}
                <div className="flex items-center gap-1 min-w-0 w-full h-6">
                  {/* Track Identity */}
                  <div
                    className={`flex items-center gap-1 shrink-0 ${
                      isHidden && !isAudio ? 'opacity-45' : ''
                    }`}
                  >
                    {onReorderTrack && sectionTracks.length > 1 ? (
                      <div
                        className="flex items-center shrink-0 w-5"
                        onPointerDown={(e) => e.stopPropagation()}
                      >
                        <span
                          onPointerDown={(e) => startTrackHeaderReorderDrag(e, track)}
                          title={`Drag ${track.code} track up or down`}
                          className="w-2.5 h-4 flex items-center justify-center text-slate-500 hover:text-sky-300 cursor-ns-resize touch-none"
                        >
                          <GripVertical className="w-2.5 h-2.5" aria-hidden="true" />
                        </span>
                        <div className="flex flex-col leading-none">
                          <button
                            type="button"
                            disabled={!canMoveUp}
                            onClick={(e) => {
                              e.stopPropagation();
                              onReorderTrack(track.id, 'up');
                            }}
                            title={`Move ${track.code} track up`}
                            className="w-2.5 h-2 flex items-center justify-center text-slate-500 hover:text-sky-300 disabled:opacity-20 disabled:pointer-events-none"
                          >
                            <ChevronUp className="w-2.5 h-2.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={!canMoveDown}
                            onClick={(e) => {
                              e.stopPropagation();
                              onReorderTrack(track.id, 'down');
                            }}
                            title={`Move ${track.code} track down`}
                            className="w-2.5 h-2 flex items-center justify-center text-slate-500 hover:text-sky-300 disabled:opacity-20 disabled:pointer-events-none"
                          >
                            <ChevronDown className="w-2.5 h-2.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      anyReorderable && <span aria-hidden="true" className="w-5 shrink-0" />
                    )}
                    <span
                      className="w-4 h-4 rounded border flex items-center justify-center shrink-0"
                    >
                      <span className={`w-full h-full rounded flex items-center justify-center ${badgeClass}`}>
                        <TrackIcon className="w-2.5 h-2.5" aria-hidden="true" />
                      </span>
                    </span>
                    <span
                      className={`w-[22px] text-[10.5px] font-mono font-bold shrink-0 ${
                        isTrackSelected ? 'text-sky-200' : 'text-slate-100'
                      }`}
                    >
                      {track.code}
                    </span>
                  </div>

                  {/* Inline Volume Slider (Video & Audio Tracks) OR Info Strip (Title Tracks) */}
                  {showAudioStrip ? (
                    <div
                      className={`flex items-center gap-1 flex-1 min-w-0 h-[18px] px-1 rounded border transition-colors ${
                        isTrackMuted
                          ? 'bg-rose-950/35 border-rose-500/45'
                          : 'bg-[#070A11] border-white/[0.08]'
                      }`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={handleToggleMuteClick}
                        aria-pressed={isTrackMuted}
                        title={
                          isTrackMuted
                            ? `Unmute ${track.code} audio`
                            : `Mute ${track.code} audio`
                        }
                        className={`relative w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 overflow-hidden transition-colors ${
                          isTrackMuted
                            ? 'bg-rose-500/25 text-rose-400 border-rose-400/80 hover:bg-rose-500/35'
                            : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/45 hover:bg-emerald-500/25 hover:text-emerald-200'
                        }`}
                      >
                        {isTrackMuted ? (
                          <VolumeX className="w-2.5 h-2.5 text-rose-400" aria-hidden="true" />
                        ) : (
                          <Volume2 className="w-2.5 h-2.5" aria-hidden="true" />
                        )}
                      </button>

                      <input
                        type="range"
                        min={0}
                        max={200}
                        step={1}
                        disabled={isLocked}
                        value={displayTrackVol}
                        aria-label={`${track.code} volume slider`}
                        title={`Volume: ${isTrackMuted ? 'Muted (0%)' : `${displayTrackVol}%`} — Drag to adjust, double-click to reset 100%`}
                        onChange={(e) => {
                          const nextVal = Number(e.target.value);
                          setDraggingTrackVolume({ trackId: track.id, volume: nextVal });
                          onChangeTrackVolume?.(track.id, nextVal, false);
                        }}
                        onPointerUp={(e) => {
                          const nextVal = Number((e.currentTarget as HTMLInputElement).value);
                          setDraggingTrackVolume(null);
                          onChangeTrackVolume?.(track.id, nextVal, true);
                        }}
                        onKeyUp={(e) => {
                          const nextVal = Number((e.currentTarget as HTMLInputElement).value);
                          setDraggingTrackVolume(null);
                          onChangeTrackVolume?.(track.id, nextVal, true);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (!isLocked) {
                            setDraggingTrackVolume(null);
                            onChangeTrackVolume?.(track.id, 100, true);
                          }
                        }}
                        style={{
                          background: isTrackMuted
                            ? 'rgba(244, 63, 94, 0.25)'
                            : `linear-gradient(to right, ${
                                isAudio ? '#10b981' : '#38bdf8'
                              } ${sliderFillPct}%, rgba(255,255,255,0.12) ${sliderFillPct}%)`,
                        }}
                        className={`flex-1 min-w-[34px] h-1 rounded-full appearance-none cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          isTrackMuted
                            ? 'accent-rose-500'
                            : isAudio
                            ? 'accent-emerald-400'
                            : 'accent-sky-400'
                        }`}
                      />

                      <button
                        type="button"
                        disabled={isLocked}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (!isLocked) onChangeTrackVolume?.(track.id, 100, true);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isLocked) handleToggleMuteClick(e);
                        }}
                        title={
                          isTrackMuted
                            ? 'Muted — Click to unmute or slide right'
                            : 'Click to mute, double-click to reset 100%'
                        }
                        className={`hidden sm:inline-block w-[26px] text-right shrink-0 font-mono text-[8.5px] leading-none tabular-nums ${
                          isTrackMuted
                            ? 'font-bold text-rose-400'
                            : isAudio
                            ? 'text-emerald-300'
                            : 'text-sky-300'
                        }`}
                      >
                        {isTrackMuted ? 'MUTE' : `${displayTrackVol}%`}
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-1 flex-1 min-w-0 h-[18px] px-1.5 rounded bg-white/[0.025] border border-white/[0.05] text-[9px] font-mono text-slate-400">
                      <span className="truncate">
                        {trackClipCount} {trackClipCount === 1 ? 'clip' : 'clips'}
                      </span>
                      <span className="hidden sm:inline text-violet-300/80 shrink-0">
                        {layerBadgeText}
                      </span>
                    </div>
                  )}

                  {/* Action Buttons Group (Solo, Duplicate, Lock, Hide, Remove) on the SAME line */}
                  <div
                    className="flex items-center gap-0.5 shrink-0"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {onToggleTrackSolo && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleTrackSolo(track.id);
                        }}
                        aria-pressed={isSolo}
                        title={isSolo ? `Unsolo ${track.code} track` : `Solo ${track.code} track (isolate track)`}
                        className={`w-4.5 h-4.5 rounded border text-[9px] font-mono font-bold flex items-center justify-center transition-colors ${
                          isSolo
                            ? 'bg-[#D97706] text-white border-amber-200'
                            : isSilencedByOtherSolo
                            ? 'bg-white/[0.02] text-slate-600 border-white/[0.06] hover:text-amber-200'
                            : 'bg-white/[0.05] text-slate-400 border-white/[0.1] hover:text-amber-200 hover:bg-white/[0.1]'
                        }`}
                      >
                        S
                      </button>
                    )}
                    {onDuplicateTrack && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDuplicateTrack(track.id);
                        }}
                        title={`Duplicate ${track.code} track`}
                        className={`w-4.5 h-4.5 rounded border flex items-center justify-center transition-colors ${
                          isTrackSelected
                            ? 'bg-sky-500/20 text-sky-200 border-sky-400/50 hover:bg-sky-500/35'
                            : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-sky-200 hover:border-sky-400/40'
                        }`}
                      >
                        <Copy className="w-2.5 h-2.5" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleTrackLock?.(track.id);
                      }}
                      aria-pressed={isLocked}
                      title={isLocked ? `Unlock ${track.code} track` : `Lock ${track.code} track`}
                      className={`w-4.5 h-4.5 rounded border flex items-center justify-center transition-colors ${
                        isLocked
                          ? 'bg-[#B45309] text-amber-100 border-amber-300'
                          : 'bg-white/[0.05] text-slate-400 border-white/[0.1] hover:text-white hover:bg-white/[0.1]'
                      }`}
                    >
                      {isLocked ? (
                        <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                      ) : (
                        <Unlock className="w-2.5 h-2.5" aria-hidden="true" />
                      )}
                    </button>
                    {!isAudio ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleTrackHide?.(track.id);
                        }}
                        aria-pressed={isHidden}
                        title={isHidden ? `Show ${track.code} track` : `Hide ${track.code} track`}
                        className={`w-4.5 h-4.5 rounded border flex items-center justify-center transition-colors ${
                          isHidden
                            ? 'bg-[#9F1239] text-rose-100 border-rose-300'
                            : 'bg-white/[0.05] text-slate-400 border-white/[0.1] hover:text-white hover:bg-white/[0.1]'
                        }`}
                      >
                        {isHidden ? (
                          <EyeOff className="w-2.5 h-2.5" aria-hidden="true" />
                        ) : (
                          <Eye className="w-2.5 h-2.5" aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      <span aria-hidden="true" className="w-4.5 h-4.5 shrink-0" />
                    )}
                    {canRemove ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveEmptyTrack?.(track.id);
                        }}
                        title={`Remove empty ${track.code} track`}
                        className="w-4.5 h-4.5 rounded border border-white/[0.1] bg-white/[0.04] text-slate-400 hover:text-white hover:bg-[#9F1239] hover:border-rose-300 flex items-center justify-center transition-colors"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    ) : (
                      hasAnyRemovableTrack && <span aria-hidden="true" className="w-4.5 h-4.5 shrink-0" />
                    )}
                  </div>
                </div>

                {/* Per-track vertical resize & rescale handle (drag up/down, double-click to reset) */}
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label={`Resize ${track.code} track height`}
                  title={`Drag up/down to resize ${track.code} track height (double-click to reset)`}
                  onPointerDown={(e) => startTrackHeightResize(track, e)}
                  onDoubleClick={(e) => resetTrackHeight(track.id, e)}
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute bottom-0 left-0 right-0 h-1.5 cursor-ns-resize z-30 transition-colors ${
                    resizingTrackId === track.id
                      ? 'bg-white/75'
                      : 'bg-transparent hover:bg-white/30'
                  }`}
                />
              </div>
            );
          });
          })()}
        </div>

        {/* Scrollable Tracks Canvas (Horizontal + Vertical Scrollbars) */}
        <div
          ref={tracksScrollRef}
          onScroll={handleTracksScroll}
          className="flex-1 min-w-0 min-h-0 overflow-x-auto overflow-y-auto studio-scroll bg-[#07090F] relative"
        >
          <div
            ref={tracksAreaRef}
            onPointerDown={handleTracksAreaPointerDown}
            style={{ width: timelineWidthPx }}
            className="relative min-h-full flex flex-col"
            onDragOver={(e) => {
              const hasInternalPayload =
                e.dataTransfer.types.includes('application/x-framecut-assets') ||
                e.dataTransfer.types.includes('application/x-framecut-asset') ||
                e.dataTransfer.types.includes('application/x-framecut-title') ||
                e.dataTransfer.types.includes('application/x-framecut-sticker') ||
                e.dataTransfer.types.includes('application/x-framecut-sfx') ||
                e.dataTransfer.types.includes('application/x-framecut-music') ||
                e.dataTransfer.types.includes('application/x-framecut-fx') ||
                e.dataTransfer.types.includes('application/x-framecut-animation');
              const hasExternalFiles =
                Boolean(onDropFilesAtTime) && e.dataTransfer.types.includes('Files');
              if (!hasInternalPayload && !hasExternalFiles) return;

              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              triggerAutoScroll(e.clientX);

              const rect = e.currentTarget.getBoundingClientRect();
              const rawDropTime = Math.max(0, (e.clientX - rect.left) / pixelsPerSecond);
              let previewTime = rawDropTime;
              if (snapEnabled) {
                const pts: number[] = [0, currentTime];
                for (const c of clips) {
                  pts.push(c.startTime, c.startTime + c.duration);
                }
                const threshold = Math.max(0.08, 10 / Math.max(1, pixelsPerSecond));
                const snapped = snapTime(rawDropTime, pts, threshold);
                if (snapped.snappedTo !== null) {
                  previewTime = Math.max(0, snapped.time);
                }
              }
              const roundedPreview = Number(previewTime.toFixed(2));
              if (dropCursorTime !== roundedPreview) {
                setDropCursorTime(roundedPreview);
              }

              const hoveredTrack = findHoveredTrackAtClientY(e.clientY);
              let expectedKind: TrackKind = 'V';
              if (
                e.dataTransfer.types.includes('application/x-framecut-sfx') ||
                e.dataTransfer.types.includes('application/x-framecut-music') ||
                (e.dataTransfer.types.includes('application/x-framecut-kind-a') &&
                  !e.dataTransfer.types.includes('application/x-framecut-kind-v'))
              ) {
                expectedKind = 'A';
              } else if (
                e.dataTransfer.types.includes('application/x-framecut-sticker') ||
                e.dataTransfer.types.includes('application/x-framecut-title') ||
                e.dataTransfer.types.includes('application/x-framecut-kind-t')
              ) {
                expectedKind = 'T';
              }
              const topTrackRow = renderableTracks[0]
                ? trackRowRefs.current[renderableTracks[0].id]
                : null;
              const bottomAudioRow = audioTracks[audioTracks.length - 1]
                ? trackRowRefs.current[audioTracks[audioTracks.length - 1].id]
                : null;
              const isAboveTopBoundary =
                expectedKind !== 'A' &&
                Boolean(topTrackRow && e.clientY < topTrackRow.getBoundingClientRect().top + 4);
              const isBelowBottomBoundary =
                expectedKind === 'A' &&
                Boolean(
                  bottomAudioRow && e.clientY > bottomAudioRow.getBoundingClientRect().bottom + 4
                );
              if (isAboveTopBoundary) {
                setDragNewTrackBanner({ kind: expectedKind, placement: 'top' });
                setDragTargetTrackId(null);
                return;
              }
              if (isBelowBottomBoundary) {
                setDragNewTrackBanner({ kind: 'A', placement: 'bottom' });
                setDragTargetTrackId(null);
                return;
              }
              setDragNewTrackBanner(null);
              const previewTarget =
                hoveredTrack &&
                hoveredTrack.kind === expectedKind &&
                !getTrackControl(effectiveTrackSettings, hoveredTrack.id).locked
                  ? hoveredTrack.id
                  : orderedTracks.find(
                      (t) =>
                        t.kind === expectedKind &&
                        !getTrackControl(effectiveTrackSettings, t.id).locked
                    )?.id ?? null;
              if (dragTargetTrackId !== previewTarget) {
                setDragTargetTrackId(previewTarget);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragTargetTrackId(null);
                setDragNewTrackBanner(null);
                setDropCursorTime(null);
                setDragHoverClipId(null);
                stopAutoScroll();
              }
            }}
            onDrop={(e) => {
              stopAutoScroll();
              setDragTargetTrackId(null);
              setDragNewTrackBanner(null);
              setDragHoverClipId(null);
              const rect = e.currentTarget.getBoundingClientRect();
              const rawDropTime = Math.max(0, (e.clientX - rect.left) / pixelsPerSecond);
              let dropTime = rawDropTime;
              if (snapEnabled) {
                const pts: number[] = [0, currentTime];
                for (const c of clips) {
                  pts.push(c.startTime, c.startTime + c.duration);
                }
                const threshold = Math.max(0.08, 10 / Math.max(1, pixelsPerSecond));
                const snapped = snapTime(rawDropTime, pts, threshold);
                if (snapped.snappedTo !== null) {
                  dropTime = Math.max(0, snapped.time);
                }
              }
              const finalDropTime = Number(dropTime.toFixed(2));
              setDropCursorTime(null);
              const hoveredTrack = findHoveredTrackAtClientY(e.clientY);
              const topTrackRow = renderableTracks[0]
                ? trackRowRefs.current[renderableTracks[0].id]
                : null;
              const bottomAudioRow = audioTracks[audioTracks.length - 1]
                ? trackRowRefs.current[audioTracks[audioTracks.length - 1].id]
                : null;
              const droppedAboveTop = Boolean(
                topTrackRow && e.clientY < topTrackRow.getBoundingClientRect().top + 4
              );
              const droppedBelowAudio = Boolean(
                bottomAudioRow && e.clientY > bottomAudioRow.getBoundingClientRect().bottom + 4
              );
              const getNextNewTrackId = (kind: TrackKind): TrackId => {
                let maxIdx = 1;
                for (const t of orderedTracks) {
                  if (t.kind === kind && t.index > maxIdx) maxIdx = t.index;
                }
                return makeTrackId(kind, maxIdx + 1);
              };

              const musicRaw = e.dataTransfer.getData('application/x-framecut-music');
              if (musicRaw) {
                e.preventDefault();
                try {
                  const parsed = JSON.parse(musicRaw) as { id?: string; duration?: number };
                  if (parsed?.id) {
                    const preferredAudioTrack =
                      hoveredTrack?.kind === 'A'
                        ? hoveredTrack.id
                        : droppedBelowAudio
                        ? getNextNewTrackId('A')
                        : undefined;
                    onDropMusicAtTime?.(
                      parsed.id,
                      typeof parsed.duration === 'number' ? parsed.duration : undefined,
                      finalDropTime,
                      preferredAudioTrack
                    );
                  }
                } catch {
                  // ignore malformed music payload
                }
                return;
              }

              const droppedFx = e.dataTransfer.getData('application/x-framecut-fx') as VisualEffectPreset;
              if (droppedFx && onDropFxAsLayer) {
                e.preventDefault();
                const preferredTrack =
                  hoveredTrack && hoveredTrack.kind !== 'A'
                    ? hoveredTrack.id
                    : droppedAboveTop
                    ? getNextNewTrackId('V')
                    : undefined;
                onDropFxAsLayer(droppedFx, finalDropTime, preferredTrack);
                return;
              }

              const droppedAnim = e.dataTransfer.getData('application/x-framecut-animation') as ClipAnimationPreset;
              if (droppedAnim && onDropAnimationAsLayer) {
                e.preventDefault();
                const preferredTrack =
                  hoveredTrack && hoveredTrack.kind !== 'A'
                    ? hoveredTrack.id
                    : droppedAboveTop
                    ? getNextNewTrackId('V')
                    : undefined;
                onDropAnimationAsLayer(droppedAnim, finalDropTime, preferredTrack);
                return;
              }

              const sfxId = e.dataTransfer.getData('application/x-framecut-sfx');
              if (sfxId) {
                e.preventDefault();
                const preferredAudioTrack =
                  hoveredTrack?.kind === 'A'
                    ? hoveredTrack.id
                    : droppedBelowAudio
                    ? getNextNewTrackId('A')
                    : undefined;
                onDropSfxAtTime?.(sfxId, finalDropTime, preferredAudioTrack);
                return;
              }

              const titleRaw = e.dataTransfer.getData('application/x-framecut-title');
              if (titleRaw) {
                e.preventDefault();
                try {
                  const parsed = JSON.parse(titleRaw) as {
                    name?: string;
                    config?: TextConfig;
                    x?: number;
                    y?: number;
                    duration?: number;
                  };
                  if (parsed?.name && parsed?.config) {
                    const preferredTitleTrack =
                      hoveredTrack?.kind === 'T'
                        ? hoveredTrack.id
                        : droppedAboveTop
                        ? getNextNewTrackId('T')
                        : undefined;
                    onDropTitleAtTime?.(
                      {
                        name: parsed.name,
                        config: parsed.config,
                        x: parsed.x,
                        y: parsed.y,
                        duration: parsed.duration,
                      },
                      finalDropTime,
                      preferredTitleTrack
                    );
                  }
                } catch {
                  // ignore malformed title payload
                }
                return;
              }

              const stickerId = e.dataTransfer.getData('application/x-framecut-sticker');
              if (stickerId) {
                e.preventDefault();
                const preferredTitleTrack =
                  hoveredTrack?.kind === 'T'
                    ? hoveredTrack.id
                    : droppedAboveTop
                    ? getNextNewTrackId('T')
                    : undefined;
                onDropStickerAtTime?.(stickerId, finalDropTime, preferredTitleTrack);
                return;
              }

              const multiRaw = e.dataTransfer.getData('application/x-framecut-assets');
              const singleId = e.dataTransfer.getData('application/x-framecut-asset');
              let ids: string[] = [];
              if (multiRaw) {
                try {
                  const parsed = JSON.parse(multiRaw);
                  if (Array.isArray(parsed)) {
                    ids = parsed.filter((x): x is string => typeof x === 'string');
                  }
                } catch {
                  // fallback to singleId
                }
              }
              if (ids.length === 0 && singleId) {
                ids = [singleId];
              }
              if (ids.length > 0) {
                e.preventDefault();
                const resolvedTrack =
                  hoveredTrack?.id ??
                  (droppedBelowAudio
                    ? getNextNewTrackId('A')
                    : droppedAboveTop
                    ? getNextNewTrackId('V')
                    : undefined);
                onDropAssetsAtTime(
                  ids,
                  finalDropTime,
                  resolvedTrack
                );
                return;
              }

              if (onDropFilesAtTime && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                const resolvedTrack =
                  hoveredTrack?.id ??
                  (droppedBelowAudio
                    ? getNextNewTrackId('A')
                    : droppedAboveTop
                    ? getNextNewTrackId('V')
                    : undefined);
                onDropFilesAtTime(
                  e.dataTransfer.files,
                  finalDropTime,
                  resolvedTrack
                );
              }
            }}
          >
            {(() => {
              const laneSoloMask = resolveEffectiveTrackMasks(
                effectiveTrackSettings,
                orderedTracks.map((t) => t.id)
              );
              return orderedTracks.map((track) => {
              const heightPx = getEffectiveTrackHeight(track);
              const trackClips = clips.filter((c) => c.track === track.id);
              const visibleLeftPx = Math.max(0, scrollLeft - 240);
              const visibleRightPx = scrollLeft + viewportWidth + 240;
              const visibleTrackClips =
                trackClips.length <= 80
                  ? trackClips
                  : trackClips.filter((clip) => {
                      const cLeft = clip.startTime * pixelsPerSecond;
                      const cRight = (clip.startTime + clip.duration) * pixelsPerSecond;
                      return cRight >= visibleLeftPx && cLeft <= visibleRightPx;
                    });
              const trackState = getTrackControl(effectiveTrackSettings, track.id);
              const isTrackLocked = trackState.locked;
              const isTrackHidden = trackState.hidden;
              const isTrackMuted = Boolean(trackState.muted);
              const isTitle = track.kind === 'T';
              const isVisual = track.kind === 'V';
              const isAudio = track.kind === 'A';
              const isTrackSelected = selectedTrackId === track.id;
              const trackVisualMeta = getTrackVisualMeta(track, trackDensity);

              const isDragTarget = dragTargetTrackId === track.id;
              const isReorderTargetBefore =
                trackReorderDrag?.overId === track.id && trackReorderDrag.edge === 'before';
              const isReorderTargetAfter =
                trackReorderDrag?.overId === track.id && trackReorderDrag.edge === 'after';
              const isFirstRow = renderableTracks[0]?.id === track.id;
              const isLastAudioRow = audioTracks[audioTracks.length - 1]?.id === track.id;

              const isSilencedBySolo =
                laneSoloMask.hasAnySolo &&
                !trackState.solo &&
                Boolean(laneSoloMask.hiddenTracks[track.id] || laneSoloMask.mutedTracks[track.id]);

              return (
                <div
                  key={track.id}
                  ref={(el) => {
                    trackRowRefs.current[track.id] = el;
                  }}
                  style={{ height: heightPx }}
                  className={`shrink-0 border-b border-white/[0.08] relative transition-all ${
                    isDragTarget
                      ? 'bg-sky-500/15 ring-1 ring-inset ring-sky-400/70'
                      : isTrackSelected
                      ? 'bg-sky-500/[0.08] ring-1 ring-inset ring-sky-400/25'
                      : trackVisualMeta.laneTintClass
                  } ${
                    isTrackHidden || (isAudio && isTrackMuted) || isSilencedBySolo
                      ? 'opacity-40'
                      : ''
                  } ${
                    isTrackLocked ? 'bg-amber-950/[0.06]' : ''
                  }`}
                >
                  {(isAudio || isVisual) && isTrackMuted && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-0 left-0 right-0 h-[2px] bg-rose-500/60 z-20"
                    />
                  )}
                  {isFirstRow && dragNewTrackBanner?.placement === 'top' && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute top-0 left-0 right-0 h-5 bg-[#0E7490] border-t-2 border-cyan-200 flex items-center px-3 z-30"
                    >
                      <span className="text-[10px] font-mono font-semibold text-white">
                        + Release above to create New Top Overlay Track
                      </span>
                    </div>
                  )}
                  {isLastAudioRow && dragNewTrackBanner?.placement === 'bottom' && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 left-0 right-0 h-5 bg-[#047857] border-b-2 border-emerald-200 flex items-center px-3 z-30"
                    >
                      <span className="text-[10px] font-mono font-semibold text-white">
                        + Release below to create New Audio Track
                      </span>
                    </div>
                  )}
                  {isReorderTargetBefore && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-0 left-0 right-0 h-[2px] bg-cyan-400 z-30"
                    />
                  )}
                  {isReorderTargetAfter && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 left-0 right-0 h-[2px] bg-cyan-400 z-30"
                    />
                  )}
                  {isTrackLocked && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 opacity-20"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(135deg, transparent, transparent 10px, rgba(251,191,36,0.14) 10px, rgba(251,191,36,0.14) 11px)',
                      }}
                    />
                  )}
                  {visibleTrackClips.map((clip) => {
                    const leftPx = clip.startTime * pixelsPerSecond;
                    const widthPx = Math.max(
                      pixelsPerSecond >= 30 ? 16 : pixelsPerSecond >= 10 ? 8 : 4,
                      clip.duration * pixelsPerSecond
                    );
                    const isSelected = selectedSet.has(clip.id);
                    const asset = assetById.get(clip.assetId);

                    const hasGlowOrFx =
                      (clip.glowIntensity ?? 0) > 0 ||
                      (clip.fxPreset && clip.fxPreset !== 'none') ||
                      (clip.framePreset && clip.framePreset !== 'none') ||
                      (clip.maskShape && clip.maskShape !== 'none') ||
                      (clip.animationIn && clip.animationIn !== 'none') ||
                      (clip.animationOut && clip.animationOut !== 'none') ||
                      (clip.animationCombo && clip.animationCombo !== 'none');

                    // Solid flat color per clip type (no glow, no gradient):
                    // Image = Amber, Video = Sky Blue, Caption = Cyan, Text = Violet, Sticker = Fuchsia, Motion = Indigo, Audio = per-track solid color
                    const isImageClip = asset?.type === 'image';
                    const isCaptionClip = Boolean(clip.textConfig?.isCaption);
                    const baseColor = clip.overlayLayerConfig
                      ? clip.overlayLayerConfig.kind === 'animation'
                        ? 'bg-[#86198F] border-fuchsia-300'
                        : 'bg-[#9F1239] border-rose-300'
                      : isAudio
                      ? trackVisualMeta.clipClass
                      : clip.isCompound
                      ? 'bg-[#B45309] border-amber-300'
                      : isCaptionClip
                      ? 'bg-[#0E7490] border-cyan-300'
                      : clip.stickerConfig
                      ? 'bg-[#86198F] border-fuchsia-300'
                      : isTitle || clip.textConfig
                      ? 'bg-[#5B21B6] border-violet-300'
                      : isImageClip
                      ? 'bg-[#B45309] border-amber-300'
                      : asset?.type === 'motion'
                      ? 'bg-[#3730A3] border-indigo-300'
                      : 'bg-[#0369A1] border-sky-300';

                    return (
                      <div
                        key={clip.id}
                        title={`${clip.name} (${clip.duration.toFixed(2)}s)`}
                        onPointerDown={(e) => startClipDrag(e, clip)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!selectedClipIds.includes(clip.id)) {
                            onChangeSelection([clip.id]);
                          }
                          const maxX = typeof window !== 'undefined' ? window.innerWidth - 240 : e.clientX;
                          const maxY = typeof window !== 'undefined' ? window.innerHeight - 280 : e.clientY;
                          setClipContextMenu({
                            x: Math.max(8, Math.min(e.clientX, maxX)),
                            y: Math.max(8, Math.min(e.clientY, maxY)),
                            clip,
                          });
                        }}
                        onDragOver={(e) => {
                          if (isTrackLocked) return;
                          if (
                            !isAudio &&
                            (e.dataTransfer.types.includes('application/x-framecut-transition') ||
                              e.dataTransfer.types.includes('application/x-framecut-fx') ||
                              e.dataTransfer.types.includes('application/x-framecut-animation') ||
                              (isVisual &&
                                (e.dataTransfer.types.includes('application/x-framecut-frame') ||
                                  e.dataTransfer.types.includes('application/x-framecut-mask') ||
                                  e.dataTransfer.types.includes(
                                    'application/x-framecut-custom-mask'
                                  ))))
                          ) {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'copy';
                            if (dragHoverClipId !== clip.id) {
                              setDragHoverClipId(clip.id);
                            }
                          }
                        }}
                        onDragLeave={() => {
                          if (dragHoverClipId === clip.id) {
                            setDragHoverClipId(null);
                          }
                        }}
                        onDrop={(e) => {
                          setDragHoverClipId(null);
                          setDropCursorTime(null);
                          setDragTargetTrackId(null);
                          if (isAudio || isTrackLocked) return;
                          const trans = e.dataTransfer.getData(
                            'application/x-framecut-transition'
                          ) as TransitionType;
                          const fx = e.dataTransfer.getData(
                            'application/x-framecut-fx'
                          ) as VisualEffectPreset;
                          const animId = e.dataTransfer.getData(
                            'application/x-framecut-animation'
                          ) as ClipAnimationPreset;
                          const frame = e.dataTransfer.getData(
                            'application/x-framecut-frame'
                          ) as FramePreset;
                          const maskShape = e.dataTransfer.getData(
                            'application/x-framecut-mask'
                          ) as MaskShape;
                          const customMaskId = e.dataTransfer.getData(
                            'application/x-framecut-custom-mask'
                          );

                          if (trans) {
                            e.preventDefault();
                            e.stopPropagation();
                            onDropTransitionOnClip?.(clip.id, trans);
                          } else if (fx) {
                            e.preventDefault();
                            e.stopPropagation();
                            onDropEffectOnClip?.(clip.id, fx);
                          } else if (animId) {
                            e.preventDefault();
                            e.stopPropagation();
                            onDropAnimationOnClip?.(clip.id, animId);
                          } else if (frame && isVisual) {
                            e.preventDefault();
                            e.stopPropagation();
                            onDropFrameOnClip?.(clip.id, frame);
                          } else if (customMaskId && isVisual) {
                            e.preventDefault();
                            e.stopPropagation();
                            onDropMaskOnClip?.(clip.id, 'custom', customMaskId);
                          } else if (maskShape && isVisual) {
                            e.preventDefault();
                            e.stopPropagation();
                            onDropMaskOnClip?.(clip.id, maskShape);
                          }
                        }}
                        style={{ left: leftPx, width: widthPx }}
                        className={`group absolute top-[3px] bottom-[3px] rounded-[5px] border border-t-white/25 overflow-hidden touch-none ${
                          isTrackLocked
                            ? 'cursor-not-allowed opacity-75'
                            : 'cursor-grab active:cursor-grabbing'
                        } ${baseColor} ${
                          dragHoverClipId === clip.id
                            ? 'ring-2 ring-white border-white z-20'
                            : isSelected
                            ? 'ring-2 ring-white border-white z-10'
                            : 'hover:brightness-110'
                        }`}
                      >
                        {clip.transitionIn && clip.transitionIn !== 'none' && (() => {
                          const dur = clip.transitionInDuration ?? 0.5;
                          const transWidthPx = Math.min(
                            widthPx * 0.65,
                            Math.max(12, dur * pixelsPerSecond)
                          );
                          const isResizingThis =
                            resizingTransInfo?.clipId === clip.id &&
                            resizingTransInfo.edge === 'in';
                          return (
                            <div
                              className="absolute left-0 top-0 bottom-0 bg-sky-400/25 border-r-2 border-sky-400/80 z-20 pointer-events-none"
                              style={{ width: transWidthPx }}
                              title={`In: ${clip.transitionIn} (${dur.toFixed(2)}s)`}
                            >
                              {!isTrackLocked && onResizeTransition && (
                                <div
                                  onPointerDown={(e) => startTransitionResize(e, clip, 'in')}
                                  title="Drag horizontally to adjust Transition In duration"
                                  className="pointer-events-auto absolute -right-1.5 top-0 bottom-0 w-3 cursor-ew-resize flex items-center justify-center group/trans"
                                >
                                  <span className="w-1 h-4 rounded-full bg-sky-300/80 group-hover/trans:bg-white shadow" />
                                </div>
                              )}
                              {isResizingThis && (
                                <span className="absolute left-1 bottom-1 px-1 py-0.5 rounded bg-[#07090F]/90 text-[9px] font-mono text-sky-200 border border-sky-400/50">
                                  {resizingTransInfo.duration.toFixed(2)}s
                                </span>
                              )}
                            </div>
                          );
                        })()}
                        {clip.transitionOut && clip.transitionOut !== 'none' && (() => {
                          const dur = clip.transitionOutDuration ?? 0.5;
                          const transWidthPx = Math.min(
                            widthPx * 0.65,
                            Math.max(12, dur * pixelsPerSecond)
                          );
                          const isResizingThis =
                            resizingTransInfo?.clipId === clip.id &&
                            resizingTransInfo.edge === 'out';
                          return (
                            <div
                              className="absolute right-0 top-0 bottom-0 bg-amber-400/25 border-l-2 border-amber-400/80 z-20 pointer-events-none"
                              style={{ width: transWidthPx }}
                              title={`Out: ${clip.transitionOut} (${dur.toFixed(2)}s)`}
                            >
                              {!isTrackLocked && onResizeTransition && (
                                <div
                                  onPointerDown={(e) => startTransitionResize(e, clip, 'out')}
                                  title="Drag horizontally to adjust Transition Out duration"
                                  className="pointer-events-auto absolute -left-1.5 top-0 bottom-0 w-3 cursor-ew-resize flex items-center justify-center group/trans"
                                >
                                  <span className="w-1 h-4 rounded-full bg-amber-300/80 group-hover/trans:bg-white shadow" />
                                </div>
                              )}
                              {isResizingThis && (
                                <span className="absolute right-1 bottom-1 px-1 py-0.5 rounded bg-[#07090F]/90 text-[9px] font-mono text-amber-200 border border-amber-400/50">
                                  {resizingTransInfo.duration.toFixed(2)}s
                                </span>
                              )}
                            </div>
                          );
                        })()}

                        {((clip.animationIn && clip.animationIn !== 'none') ||
                          (clip.animationOut && clip.animationOut !== 'none') ||
                          (clip.animationCombo && clip.animationCombo !== 'none')) && (
                          <div
                            className="absolute top-0 inset-x-0 h-[2px] bg-white/80 pointer-events-none z-20"
                            title={`Anim: ${[
                              clip.animationIn && clip.animationIn !== 'none'
                                ? `In(${clip.animationIn})`
                                : '',
                              clip.animationCombo && clip.animationCombo !== 'none'
                                ? `Loop(${clip.animationCombo})`
                                : '',
                              clip.animationOut && clip.animationOut !== 'none'
                                ? `Out(${clip.animationOut})`
                                : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}`}
                          />
                        )}

                        {!isAudio && !clip.overlayLayerConfig && (
                          <MediaTimelinePreview
                            clip={clip}
                            asset={asset}
                            assets={assets}
                            widthPx={widthPx}
                          />
                        )}

                        {isAudio && asset?.waveform && (() => {
                          const effectiveVol = clip.muted
                            ? 0
                            : clamp(clip.volume ?? 100, 0, 200);
                          const gainScale = effectiveVol / 100;
                          return (
                            <div className="absolute inset-x-1 bottom-1 top-4 flex items-end gap-[2px] opacity-60 pointer-events-none overflow-hidden">
                              {asset.waveform.map((peak, idx) => (
                                <div
                                  key={idx}
                                  className={`flex-1 ${trackVisualMeta.waveformClass} rounded-t-[1px] transition-[height] duration-75`}
                                  style={{
                                    height: `${Math.min(100, Math.round(peak * gainScale * 100))}%`,
                                  }}
                                />
                              ))}
                            </div>
                          );
                        })()}

                        {(isAudio || (isVisual && asset?.type === 'video')) &&
                          onChangeClipVolume &&
                          (() => {
                            const effectiveVol =
                              draggingClipVolume?.clipId === clip.id
                                ? draggingClipVolume.volume
                                : clip.muted
                                ? 0
                                : Math.round(clamp(clip.volume ?? 100, 0, 200));
                            const lineBottomPct = clamp(
                              (effectiveVol / 200) * 84 + 8,
                              8,
                              92
                            );
                            const isDraggingThisVol =
                              draggingClipVolume?.clipId === clip.id;
                            return (
                              <>
                                <div
                                  aria-hidden="true"
                                  className={`absolute inset-x-0 bottom-0 pointer-events-none transition-all duration-75 ${
                                    isAudio ? 'bg-emerald-400/10' : 'bg-sky-400/10'
                                  }`}
                                  style={{ height: `${lineBottomPct}%` }}
                                />
                                {!isTrackLocked && (
                                  <div
                                    role="slider"
                                    aria-label={`${clip.name} volume`}
                                    aria-valuemin={0}
                                    aria-valuemax={200}
                                    aria-valuenow={effectiveVol}
                                    onPointerDown={(e) => startClipVolumeDrag(e, clip)}
                                    onDoubleClick={(e) => {
                                      e.stopPropagation();
                                      onChangeClipVolume(clip.id, 100, true);
                                    }}
                                    title={`Drag up/down to adjust volume (${effectiveVol}%). Double-click to reset 100%.`}
                                    style={{ bottom: `${lineBottomPct}%` }}
                                    className={`group/vol absolute left-2 right-2 h-3 translate-y-1/2 cursor-ns-resize z-20 flex items-center touch-none transition-opacity ${
                                      isDraggingThisVol ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                                    }`}
                                  >
                                    <div
                                      className={`w-full h-[2px] rounded-full transition-colors ${
                                        isDraggingThisVol
                                          ? isAudio
                                            ? 'bg-emerald-300'
                                            : 'bg-sky-300'
                                          : isAudio
                                          ? 'bg-emerald-300/65 group-hover/vol:bg-emerald-200'
                                          : 'bg-sky-300/55 group-hover/vol:bg-sky-200'
                                      }`}
                                    />
                                    <span
                                      className={`absolute left-1/2 -translate-x-1/2 ${
                                        lineBottomPct > 58 ? 'translate-y-3' : '-translate-y-3.5'
                                      } px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold border whitespace-nowrap pointer-events-none transition-opacity ${
                                        isDraggingThisVol
                                          ? 'opacity-100 bg-[#07090F]/95 text-emerald-200 border-emerald-400/70 shadow-md'
                                          : 'opacity-0 group-hover/vol:opacity-100 bg-[#07090F]/90 text-slate-100 border-white/20'
                                      }`}
                                    >
                                      {effectiveVol === 0 ? '0% Muted' : `${effectiveVol}%`}
                                    </span>
                                  </div>
                                )}
                              </>
                            );
                          })()}

                        {(() => {
                          const hasRealPreview = Boolean(
                            !isAudio &&
                              !clip.overlayLayerConfig &&
                              (clip.isCompound ||
                                clip.stickerConfig ||
                                clip.textConfig ||
                                asset?.type === 'image' ||
                                asset?.type === 'video' ||
                                asset?.type === 'motion')
                          );
                          const badgeBgClass = clip.isCompound
                            ? 'bg-[#B45309]'
                            : isCaptionClip
                            ? 'bg-[#0E7490]'
                            : clip.stickerConfig
                            ? 'bg-[#86198F]'
                            : clip.textConfig
                            ? 'bg-[#5B21B6]'
                            : asset?.type === 'image'
                            ? 'bg-[#B45309]'
                            : asset?.type === 'motion'
                            ? 'bg-[#3730A3]'
                            : 'bg-[#0369A1]';

                          if (widthPx <= 22 || (hasRealPreview && widthPx < 84)) {
                            return null;
                          }
                          return (
                            <div
                              className={`relative z-10 flex items-center justify-between gap-1 font-medium text-slate-100 pointer-events-none ${
                                hasRealPreview
                                  ? 'px-1 pt-[5px] text-[9px]'
                                  : 'px-2 py-1 text-[11px]'
                              }`}
                            >
                              <span
                                className={`truncate flex items-center gap-1 ${
                                  hasRealPreview
                                    ? `px-1.5 py-[1px] rounded-[3px] ${badgeBgClass} text-white max-w-[75%]`
                                    : 'gap-1.5'
                                }`}
                              >
                                {hasGlowOrFx && (
                                  <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={{
                                      backgroundColor: clip.glowColor || '#38BDF8',
                                    }}
                                  />
                                )}
                                {clip.isCompound ? (
                                  <Layers className="w-2.5 h-2.5 text-white shrink-0" />
                                ) : clip.stickerConfig ? (
                                  clip.stickerConfig.emoji ? (
                                    <span className="text-[10px] leading-none shrink-0">
                                      {clip.stickerConfig.emoji}
                                    </span>
                                  ) : (
                                    <Smile className="w-2.5 h-2.5 text-white shrink-0" />
                                  )
                                ) : clip.textConfig?.isCaption ? (
                                  <Captions className="w-2.5 h-2.5 text-white shrink-0" />
                                ) : isTitle || clip.textConfig ? (
                                  <Type className="w-2.5 h-2.5 text-white shrink-0" />
                                ) : asset?.type === 'image' ? (
                                  <ImageIcon className="w-2.5 h-2.5 text-white shrink-0" />
                                ) : isVisual ? (
                                  <Film className="w-2.5 h-2.5 text-white shrink-0" />
                                ) : isAudio ? (
                                  <Music className="w-3 h-3 text-emerald-300/90 shrink-0" />
                                ) : null}
                                {clip.groupId && (
                                  <span
                                    title="Linked group (Ctrl+Shift+G to ungroup)"
                                    className="shrink-0 text-amber-300/90"
                                  >
                                    <Link2 className="w-2.5 h-2.5" />
                                  </span>
                                )}
                                <span className="truncate">{clip.name}</span>
                              </span>
                              {clip.labelColor && clip.labelColor !== 'none' && (
                                <span
                                  aria-hidden="true"
                                  className={`pointer-events-none absolute top-0 left-0 right-0 h-[3px] rounded-t ${
                                    ({
                                      none: '',
                                      cyan: 'bg-cyan-400',
                                      amber: 'bg-amber-400',
                                      rose: 'bg-rose-400',
                                      emerald: 'bg-emerald-400',
                                      violet: 'bg-violet-400',
                                    } as Record<ClipLabelColor, string>)[clip.labelColor]
                                  }`}
                                />
                              )}
                              <span
                                className={`flex items-center gap-1 shrink-0 ${
                                  hasRealPreview && widthPx > 125
                                    ? 'px-1 py-[1px] rounded-[3px] bg-[#0B0D14]/85 text-white'
                                    : ''
                                }`}
                              >
                                {isTrackLocked && (
                                  <Lock className="w-2.5 h-2.5 text-amber-300/90" aria-hidden="true" />
                                )}
                                {widthPx > (hasRealPreview ? 125 : 85) && (
                                  <span
                                    className={`font-mono ${
                                      hasRealPreview
                                        ? 'text-[9px] text-white/90'
                                        : 'text-[10px] text-slate-300/80'
                                    }`}
                                  >
                                    {clip.duration.toFixed(1)}s
                                  </span>
                                )}
                              </span>
                            </div>
                          );
                        })()}

                        {clip.keyframes && clip.keyframes.length > 0 && widthPx > 20 && (
                          <div className="absolute inset-x-0 bottom-1 h-2.5 pointer-events-none z-20">
                            {clip.keyframes.map((kf) => {
                              const leftRatio = clamp(
                                kf.time / Math.max(0.01, clip.duration),
                                0.02,
                                0.98
                              );
                              return (
                                <button
                                  key={kf.id}
                                  type="button"
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    onChangeSelection([clip.id]);
                                    onSeek(clip.startTime + kf.time);
                                  }}
                                  style={{ left: `${leftRatio * 100}%` }}
                                  className="pointer-events-auto absolute top-0.5 -translate-x-1/2 w-2 h-2 rotate-45 bg-amber-400 border border-white hover:scale-125 transition-transform"
                                  title={`Keyframe @ ${kf.time.toFixed(2)}s`}
                                />
                              );
                            })}
                          </div>
                        )}

                        {!isTrackLocked && widthPx >= 14 && (
                          <>
                            <div
                              onPointerDown={(e) => startClipTrim(e, clip, 'left')}
                              className="absolute left-0 top-0 bottom-0 w-2.5 sm:w-2 cursor-ew-resize touch-none bg-white/0 hover:bg-white/90 group-hover:bg-white/15 flex items-center justify-center transition-colors z-20"
                              title="Drag to trim start"
                            >
                              <span className="w-[2px] h-3 rounded-full bg-white/60 opacity-0 group-hover:opacity-100 transition-opacity" />
                            </div>
                            <div
                              onPointerDown={(e) => startClipTrim(e, clip, 'right')}
                              className="absolute right-0 top-0 bottom-0 w-2.5 sm:w-2 cursor-ew-resize touch-none bg-white/0 hover:bg-white/90 group-hover:bg-white/15 flex items-center justify-center transition-colors z-20"
                              title="Drag to trim end"
                            >
                              <span className="w-[2px] h-3 rounded-full bg-white/60 opacity-0 group-hover:opacity-100 transition-opacity" />
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}

                  {/* Seam Transition Junctions between adjacent clips on visual/title tracks */}
                  {!isAudio &&
                    onApplySeamTransition &&
                    (() => {
                      const sorted = [...trackClips].sort((a, b) => a.startTime - b.startTime);
                      const seams: Array<{ prev: TimelineClip; next: TimelineClip }> = [];
                      for (let i = 0; i < sorted.length - 1; i++) {
                        const prev = sorted[i];
                        const next = sorted[i + 1];
                        if (Math.abs(prev.startTime + prev.duration - next.startTime) <= 0.14) {
                          seams.push({ prev, next });
                        }
                      }
                      return seams.map(({ prev, next }) => {
                        const leftPx = next.startTime * pixelsPerSecond;
                        if (
                          trackClips.length > 80 &&
                          (leftPx < visibleLeftPx || leftPx > visibleRightPx)
                        ) {
                          return null;
                        }
                        const activeType: TransitionType =
                          next.transitionIn && next.transitionIn !== 'none'
                            ? next.transitionIn
                            : prev.transitionOut && prev.transitionOut !== 'none'
                            ? prev.transitionOut
                            : 'none';
                        const activeDur =
                          next.transitionIn && next.transitionIn !== 'none'
                            ? next.transitionInDuration ?? 0.5
                            : prev.transitionOutDuration ?? 0.5;
                        const hasActive = activeType !== 'none';
                        return (
                          <button
                            key={`seam_${prev.id}_${next.id}`}
                            type="button"
                            disabled={isTrackLocked}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSeamSearch('');
                              setSeamPopover({
                                prevClipId: prev.id,
                                nextClipId: next.id,
                                prevName: prev.name,
                                nextName: next.name,
                                trackId: track.id,
                                activeType,
                                duration: activeDur,
                                leftPx,
                              });
                            }}
                            onDragOver={(e) => {
                              if (isTrackLocked) return;
                              if (e.dataTransfer.types.includes('application/x-framecut-transition')) {
                                e.preventDefault();
                                e.stopPropagation();
                              }
                            }}
                            onDrop={(e) => {
                              if (isTrackLocked) return;
                              const trans = e.dataTransfer.getData(
                                'application/x-framecut-transition'
                              ) as TransitionType;
                              if (trans) {
                                e.preventDefault();
                                e.stopPropagation();
                                const preset = TRANSITIONS_CATALOG.find((t) => t.id === trans);
                                onApplySeamTransition(
                                  prev.id,
                                  next.id,
                                  trans,
                                  preset?.defaultDuration ?? 0.5
                                );
                              }
                            }}
                            style={{ left: leftPx }}
                            title={
                              hasActive
                                ? `${activeType} (${activeDur.toFixed(2)}s) — Click to edit / Apply All`
                                : `Add transition between "${prev.name}" & "${next.name}"`
                            }
                            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-25 flex items-center justify-center rounded-full border shadow-md transition-transform hover:scale-110 disabled:opacity-40 ${
                              hasActive
                                ? 'h-5 px-1.5 bg-sky-500 text-slate-950 border-sky-200 text-[9px] font-bold gap-0.5'
                                : 'w-5 h-5 bg-[#111624] text-slate-300 hover:text-white border-sky-400/50 hover:border-sky-300'
                            }`}
                          >
                            {hasActive ? (
                              <>
                                <ArrowLeftRight className="w-2.5 h-2.5 shrink-0" />
                                <span className="font-mono leading-none">
                                  {activeDur.toFixed(1)}s
                                </span>
                              </>
                            ) : (
                              <Plus className="w-3 h-3" />
                            )}
                          </button>
                        );
                      });
                    })()}
                  {/* Full-width per-track vertical resize handle (video, image, title & audio rows) */}
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label={`Resize ${track.code} track height`}
                    title={`Drag up/down to resize ${track.code} track height (double-click to reset)`}
                    onPointerDown={(e) => startTrackHeightResize(track, e)}
                    onDoubleClick={(e) => resetTrackHeight(track.id, e)}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute bottom-0 left-0 right-0 h-1.5 cursor-ns-resize z-20 transition-colors ${
                      resizingTrackId === track.id
                        ? 'bg-white/75'
                        : 'bg-transparent hover:bg-white/30'
                    }`}
                  />
                </div>
              );
            });
          })()}

            {/* Marquee Selection Box */}
            {marqueeBox && (
              <div
                className="absolute border border-white/80 bg-white/10 pointer-events-none z-25 rounded-[2px]"
                style={{
                  left: marqueeBox.left,
                  top: marqueeBox.top,
                  width: marqueeBox.width,
                  height: marqueeBox.height,
                }}
              />
            )}

            {/* Magnetic Snap Indicator Line */}
            {activeSnapLine !== null && (
              <div
                className="absolute top-0 bottom-0 w-[1.5px] bg-amber-400 pointer-events-none z-20"
                style={{ left: activeSnapLine * pixelsPerSecond }}
              />
            )}

            {/* Live Drag-and-Drop Insertion Guide Line & Timecode Badge */}
            {dropCursorTime !== null && (
              <div
                className="absolute top-0 bottom-0 w-[2px] bg-amber-400 pointer-events-none z-35"
                style={{ left: dropCursorTime * pixelsPerSecond }}
              >
                <span className="absolute top-1 left-1.5 px-1.5 py-0.5 rounded bg-[#B45309] border border-amber-200 text-[9.5px] font-mono font-semibold text-white whitespace-nowrap">
                  Drop {formatShortTime(dropCursorTime)}
                </span>
              </div>
            )}

            {/* Vertical Playhead Needle Line (solid broadcast red, zero glow) */}
            <div
              ref={tracksPlayheadRef}
              className="absolute top-0 bottom-0 left-0 w-0 pointer-events-none z-30 will-change-transform"
              style={{ transform: `translate3d(${currentTime * pixelsPerSecond}px, 0, 0)` }}
            >
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  startPlayheadScrub(e.clientX);
                }}
                className="pointer-events-auto cursor-ew-resize absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-4 flex items-center justify-center group"
                title="Drag playhead needle to scrub time"
              >
                <div className="w-[2px] h-full bg-[#F43F5E] group-hover:w-[3px] transition-all" />
              </div>
            </div>
          </div>
        </div>

        {/* Inline Seam Transition Popover */}
        {seamPopover && onApplySeamTransition && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="fixed bottom-16 right-6 z-50 w-72 rounded-xl bg-[#0F131C] border border-sky-400/35 shadow-2xl p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                  <ArrowLeftRight className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span>Transition Between Clips</span>
                </div>
                <div className="text-[10px] text-slate-400 truncate mt-0.5">
                  {seamPopover.prevName} ↔ {seamPopover.nextName}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSeamPopover(null)}
                className="glow-btn p-1 rounded text-slate-400 hover:text-white border border-transparent"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={seamSearch}
                onChange={(e) => setSeamSearch(e.target.value)}
                placeholder="Search transitions..."
                className="w-full pl-7 pr-2 py-1 text-[11px] text-slate-100 bg-[#07090F] border border-white/[0.1] rounded-md focus:outline-none focus:border-sky-400 placeholder:text-slate-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-1 max-h-36 overflow-y-auto studio-scroll pr-0.5">
              {filteredSeamTransitions.map((t) => {
                const active = seamPopover.activeType === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSeamPopover((prev) =>
                        prev ? { ...prev, activeType: t.id } : prev
                      );
                      onApplySeamTransition(
                        seamPopover.prevClipId,
                        seamPopover.nextClipId,
                        t.id,
                        seamPopover.duration
                      );
                    }}
                    className={`glow-btn px-2 py-1.5 text-[11px] font-medium rounded border text-left truncate flex items-center justify-between gap-1 ${
                      active
                        ? 'bg-sky-500/20 border-sky-400 text-sky-100'
                        : 'bg-[#07090F] border-white/[0.08] text-slate-300 hover:text-white'
                    }`}
                  >
                    <span className="truncate">{t.label}</span>
                    {active && <Check className="w-3 h-3 text-sky-300 shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1 pt-1 border-t border-white/[0.08]">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">Duration</span>
                <span className="font-mono text-slate-200">{seamPopover.duration.toFixed(2)}s</span>
              </div>
              <input
                type="range"
                min={0.15}
                max={2.5}
                step={0.05}
                value={seamPopover.duration}
                onChange={(e) => {
                  const nextDur = parseFloat(e.target.value);
                  setSeamPopover((prev) => (prev ? { ...prev, duration: nextDur } : prev));
                  if (seamPopover.activeType !== 'none') {
                    onApplySeamTransition(
                      seamPopover.prevClipId,
                      seamPopover.nextClipId,
                      seamPopover.activeType,
                      nextDur
                    );
                  }
                }}
                className="w-full studio-slider"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  onApplySeamTransition(
                    seamPopover.prevClipId,
                    seamPopover.nextClipId,
                    'none',
                    0.5
                  );
                  setSeamPopover(null);
                }}
                className="glow-btn py-1.5 px-2 text-[11px] font-medium rounded-lg bg-[#07090F] text-slate-300 hover:text-white border border-white/[0.1]"
              >
                Cut (Remove)
              </button>
              {onApplyTransitionToAll && (
                <button
                  type="button"
                  onClick={() => {
                    const chosen =
                      seamPopover.activeType !== 'none' ? seamPopover.activeType : 'dissolve';
                    onApplyTransitionToAll(chosen, seamPopover.duration);
                    setSeamPopover(null);
                  }}
                  className="glow-btn py-1.5 px-2 text-[11px] font-semibold rounded-lg bg-sky-500/20 hover:bg-sky-500/35 text-sky-100 border border-sky-400/40"
                >
                  Apply All
                </button>
              )}
            </div>
          </div>
        )}

        {clipContextMenu && (() => {
          const activeSelIds = selectedClipIds.includes(clipContextMenu.clip.id)
            ? selectedClipIds
            : [clipContextMenu.clip.id];
          const isClickedCompound =
            activeSelIds.length === 1 && Boolean(clipContextMenu.clip.isCompound);
          return (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{ left: clipContextMenu.x, top: clipContextMenu.y }}
              className="fixed z-50 w-56 rounded-lg bg-[#0D111A] border border-white/[0.14] shadow-2xl p-1 text-xs text-slate-200"
            >
              {(onCreateCompound || onDecomposeCompound) && (
                <button
                  type="button"
                  onClick={() => {
                    if (isClickedCompound) {
                      onDecomposeCompound?.();
                    } else {
                      onCreateCompound?.();
                    }
                    setClipContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[#B45309] hover:bg-[#D97706] text-white font-semibold text-left transition-colors"
                >
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {isClickedCompound
                      ? 'Decompose Compound Clip'
                      : `Create Compound Clip${activeSelIds.length > 1 ? ` (${activeSelIds.length})` : ''}`}
                  </span>
                </button>
              )}
              {isClickedCompound && onSaveCompoundToBin && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveCompoundToBin();
                    setClipContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-white/[0.08] text-amber-200 text-left mt-0.5"
                >
                  <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="truncate">Save as Compound File in Media</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onSplitAtPlayhead(false);
                  setClipContextMenu(null);
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md hover:bg-white/[0.08] text-slate-200 text-left mt-0.5"
              >
                <span className="flex items-center gap-2">
                  <Scissors className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span>Split at Playhead</span>
                </span>
                <span className="text-[10px] font-mono text-slate-500">S</span>
              </button>
              {onExtendClipToPlayhead && (
                <button
                  type="button"
                  onClick={() => {
                    onExtendClipToPlayhead();
                    setClipContextMenu(null);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md hover:bg-white/[0.08] text-slate-200 text-left"
                >
                  <span className="flex items-center gap-2">
                    <ArrowRight className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                    <span>Extend End to Playhead</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">E</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onDuplicateSelected();
                  setClipContextMenu(null);
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md hover:bg-white/[0.08] text-slate-200 text-left"
              >
                <span className="flex items-center gap-2">
                  <Copy className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                  <span>Duplicate{activeSelIds.length > 1 ? ` (${activeSelIds.length})` : ''}</span>
                </span>
                <span className="text-[10px] font-mono text-slate-500">Ctrl+D</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenProperties({ kind: 'clip', clipId: clipContextMenu.clip.id });
                  setClipContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-white/[0.08] text-slate-200 text-left"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Clip Properties...</span>
              </button>
              <div className="my-1 border-t border-white/[0.08]" />
              {onRippleDeleteSelected && (
                <button
                  type="button"
                  onClick={() => {
                    onRippleDeleteSelected();
                    setClipContextMenu(null);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md hover:bg-rose-500/20 text-rose-300 hover:text-rose-200 text-left"
                >
                  <span className="flex items-center gap-2">
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Ripple Delete</span>
                  </span>
                  <span className="text-[10px] font-mono text-rose-300/70">Shift+Del</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onDeleteSelected();
                  setClipContextMenu(null);
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md hover:bg-rose-500/20 text-rose-300 hover:text-rose-200 text-left"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Delete{activeSelIds.length > 1 ? ` (${activeSelIds.length})` : ''}</span>
                </span>
                <span className="text-[10px] font-mono text-rose-300/70">Del</span>
              </button>
            </div>
          );
        })()}
      </div>

      {/* Bottom Horizontal Timeline Pan Slider Bar */}
      <div className="h-5 shrink-0 border-t border-white/[0.06] bg-[#0B0E16] flex items-center">
        <div className="w-[230px] sm:w-[252px] lg:w-[274px] shrink-0 border-r border-white/[0.08] px-2 flex items-center justify-between text-[9.5px] font-mono text-slate-500">
          <span>{formatShortTime(scrollLeft / pixelsPerSecond)}</span>
          <span>/ {formatShortTime(timelineSpanSeconds)}</span>
        </div>
        <div className="flex-1 px-3 flex items-center gap-2">
          <input
            type="range"
            min={0}
            max={Math.max(1, Math.round(maxScrollLeft))}
            value={Math.min(Math.round(scrollLeft), Math.max(1, Math.round(maxScrollLeft)))}
            disabled={maxScrollLeft <= 1}
            onChange={(e) => {
              const next = Number(e.target.value);
              if (tracksScrollRef.current) {
                tracksScrollRef.current.scrollLeft = next;
              }
            }}
            aria-label="Scroll timeline horizontally"
            className="w-full studio-slider disabled:opacity-35"
          />
        </div>
      </div>
    </section>
  );
}
