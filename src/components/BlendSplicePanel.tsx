import { useMemo, useState } from 'react';
import { Blend, RotateCcw, Search } from 'lucide-react';
import {
  BLEND_MODE_CATEGORIES,
  BLEND_MODE_OPTIONS,
  BlendMode,
  BlendModeCategory,
} from '../types/editor';

interface BlendSplicePanelProps {
  blendMode?: BlendMode;
  blendIntensity?: number;
  opacity?: number;
  accent?: 'sky' | 'fuchsia' | 'violet';
  onChangeBlendMode: (mode: BlendMode) => void;
  onChangeBlendIntensity: (intensity: number) => void;
  onChangeOpacity?: (opacity: number) => void;
  onReset?: () => void;
  compact?: boolean;
}

const SWATCH_CLASS_MAP: Partial<Record<BlendMode, string>> = {
  normal: 'mix-blend-normal',
  darken: 'mix-blend-darken',
  multiply: 'mix-blend-multiply',
  'color-burn': 'mix-blend-color-burn',
  'linear-burn': 'mix-blend-multiply brightness-75 contrast-125',
  'darker-color': 'mix-blend-darken brightness-90',
  lighten: 'mix-blend-lighten',
  screen: 'mix-blend-screen',
  'color-dodge': 'mix-blend-color-dodge',
  lighter: 'mix-blend-plus-lighter',
  'lighter-color': 'mix-blend-lighten brightness-110',
  overlay: 'mix-blend-overlay',
  'soft-light': 'mix-blend-soft-light',
  'hard-light': 'mix-blend-hard-light',
  'vivid-light': 'mix-blend-hard-light contrast-150',
  'linear-light': 'mix-blend-hard-light brightness-110 contrast-125',
  'pin-light': 'mix-blend-overlay saturate-150',
  'hard-mix': 'mix-blend-hard-light contrast-200',
  difference: 'mix-blend-difference',
  exclusion: 'mix-blend-exclusion',
  subtract: 'mix-blend-difference brightness-75',
  divide: 'mix-blend-color-dodge brightness-125',
  hue: 'mix-blend-hue',
  saturation: 'mix-blend-saturation',
  color: 'mix-blend-color',
  luminosity: 'mix-blend-luminosity',
};

export function BlendSplicePanel({
  blendMode = 'normal',
  blendIntensity = 100,
  opacity = 100,
  accent = 'sky',
  onChangeBlendMode,
  onChangeBlendIntensity,
  onChangeOpacity,
  onReset,
  compact = false,
}: BlendSplicePanelProps) {
  const [category, setCategory] = useState<'all' | BlendModeCategory>('all');
  const [query, setQuery] = useState('');

  const activeInfo = useMemo(
    () => BLEND_MODE_OPTIONS.find((m) => m.id === blendMode) ?? BLEND_MODE_OPTIONS[0],
    [blendMode]
  );

  const visibleModes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return BLEND_MODE_OPTIONS.filter((opt) => {
      if (!q && category !== 'all' && opt.category !== category && opt.id !== 'normal') {
        return false;
      }
      if (!q) return true;
      return (
        opt.label.toLowerCase().includes(q) ||
        opt.id.toLowerCase().includes(q) ||
        opt.category.toLowerCase().includes(q) ||
        opt.description.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  const activeStyle =
    accent === 'fuchsia'
      ? 'bg-fuchsia-500/20 border-fuchsia-400 text-fuchsia-100 shadow-[0_0_12px_rgba(217,70,239,0.2)]'
      : accent === 'violet'
      ? 'bg-violet-500/20 border-violet-400 text-violet-100 shadow-[0_0_12px_rgba(139,92,246,0.2)]'
      : 'bg-sky-500/20 border-sky-400 text-sky-100 shadow-[0_0_12px_rgba(56,189,248,0.2)]';

  const badgeTone =
    accent === 'fuchsia'
      ? 'text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-500/25'
      : accent === 'violet'
      ? 'text-violet-300 bg-violet-500/10 border-violet-500/25'
      : 'text-sky-300 bg-sky-500/10 border-sky-500/25';

  const isModified = blendMode !== 'normal' || blendIntensity !== 100;

  return (
    <div className="space-y-2.5">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Blend className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="text-xs font-semibold text-slate-200 truncate">
            Splice / Blending Mode
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`px-1.5 py-0.5 text-[10px] font-mono rounded border truncate max-w-[125px] ${badgeTone}`}>
            {activeInfo.label}
          </span>
          {isModified && (
            <button
              type="button"
              onClick={() => {
                if (onReset) {
                  onReset();
                } else {
                  onChangeBlendMode('normal');
                  onChangeBlendIntensity(100);
                }
              }}
              className="glow-btn p-1 text-slate-400 hover:text-white rounded border border-white/[0.08]"
              title="Reset to Normal blend mode"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto studio-scroll-thin pb-0.5">
        {BLEND_MODE_CATEGORIES.map((cat) => {
          const active = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`px-2 py-1 text-[10px] font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? activeStyle
                  : 'bg-[#07090F] border-white/[0.08] text-slate-400 hover:text-slate-200'
              }`}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Search Input */}
      <div className="relative">
        <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search splice mode (overlay, dark, screen, lighten)..."
          className="w-full bg-[#07090F] border border-white/[0.09] focus:border-sky-400 rounded-md pl-7 pr-2.5 py-1 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none"
        />
      </div>

      {/* Visual Modes Grid */}
      <div
        className={`grid ${
          compact ? 'grid-cols-3 sm:grid-cols-4' : 'grid-cols-2 @[250px]:grid-cols-3'
        } gap-1.5 max-h-48 overflow-y-auto studio-scroll pr-0.5`}
      >
        {visibleModes.map((opt) => {
          const active = blendMode === opt.id;
          const swatchMixClass = SWATCH_CLASS_MAP[opt.id] ?? 'mix-blend-normal';
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeBlendMode(opt.id)}
              title={`${opt.label} — ${opt.description}`}
              className={`glow-btn group px-2 py-1.5 rounded-lg border text-left transition-all flex items-center gap-1.5 min-w-0 ${
                active
                  ? activeStyle
                  : 'bg-[#07090F] border-white/[0.08] text-slate-300 hover:border-white/[0.2] hover:text-white'
              }`}
            >
              <span
                aria-hidden="true"
                className="relative w-5 h-5 rounded bg-gradient-to-br from-sky-500 via-indigo-500 to-slate-900 overflow-hidden shrink-0 border border-white/10"
              >
                <span
                  className={`absolute inset-0.5 rounded-full bg-gradient-to-tr from-amber-300 via-pink-500 to-cyan-200 ${swatchMixClass}`}
                />
              </span>
              <span className="text-[10px] font-medium truncate">
                {opt.shortLabel ?? opt.label}
              </span>
            </button>
          );
        })}
        {visibleModes.length === 0 && (
          <div className="col-span-full py-3 text-center text-[11px] text-slate-500">
            No blend modes matched "{query}".
          </div>
        )}
      </div>

      {/* Active Description */}
      <p className="text-[10px] text-slate-400 leading-snug">
        {activeInfo.description}
      </p>

      {/* Blend Intensity & Layer Opacity Sliders */}
      <div className="space-y-2 pt-1 border-t border-white/[0.06]">
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Splice Strength</span>
            <span className="font-mono text-slate-300 tabular-nums">{Math.round(blendIntensity)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(blendIntensity)}
            onChange={(e) => onChangeBlendIntensity(Number(e.target.value))}
            disabled={blendMode === 'normal'}
            className="w-full accent-sky-400 h-1.5 bg-[#07090F] rounded-lg cursor-pointer disabled:opacity-40"
          />
        </div>

        {onChangeOpacity && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">Layer Opacity</span>
              <span className="font-mono text-slate-300 tabular-nums">{Math.round(opacity)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(opacity)}
              onChange={(e) => onChangeOpacity(Number(e.target.value))}
              className="w-full accent-sky-400 h-1.5 bg-[#07090F] rounded-lg cursor-pointer"
            />
          </div>
        )}
      </div>
    </div>
  );
}
