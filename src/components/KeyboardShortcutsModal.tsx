import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Search, X } from 'lucide-react';

interface ShortcutEntry {
  keys: string[];
  label: string;
  category: 'Playback' | 'Editing' | 'Navigation' | 'Tracks & Tools' | 'Canvas & File';
}

const SHORTCUT_ITEMS: ShortcutEntry[] = [
  { keys: ['Space'], label: 'Play / Pause', category: 'Playback' },
  { keys: ['J'], label: 'Shuttle Rewind (-1× to -4×)', category: 'Playback' },
  { keys: ['K'], label: 'Shuttle Stop / Pause', category: 'Playback' },
  { keys: ['L'], label: 'Shuttle Fast-Forward (1× to 4×)', category: 'Playback' },
  { keys: [',', '.'], label: 'Step 1 Frame Back / Forward (Shift = 1s)', category: 'Playback' },
  { keys: ['←', '→'], label: 'Nudge Playhead Frame-by-Frame', category: 'Playback' },
  { keys: ['I', 'O'], label: 'Set Work Area In / Out Point', category: 'Playback' },
  { keys: ['Alt', 'X'], label: 'Clear In / Out Work Area', category: 'Playback' },
  { keys: ['M'], label: 'Mute / Unmute Master Preview Audio', category: 'Playback' },

  { keys: ['S'], label: 'Split Selected Clip at Playhead (or Ctrl+B)', category: 'Editing' },
  { keys: ['Ctrl', 'Shift', 'B'], label: 'Split ALL Unlocked Tracks at Playhead', category: 'Editing' },
  { keys: ['Q', 'W'], label: 'Fast Ripple Trim Left / Right to Playhead', category: 'Editing' },
  { keys: ['E'], label: 'Extend Selected Clip End to Playhead', category: 'Editing' },
  { keys: ['Shift', 'Del'], label: 'Ripple Delete Selected Clips & Close Gap', category: 'Editing' },
  { keys: ['Del'], label: 'Delete Selected Clips', category: 'Editing' },
  { keys: ['Ctrl', 'D'], label: 'Duplicate Selected Clips', category: 'Editing' },
  { keys: ['Ctrl', 'C', 'V'], label: 'Copy / Paste Clips', category: 'Editing' },
  { keys: ['Ctrl', 'Shift', 'C', 'V'], label: 'Copy / Paste Clip Style & Effects', category: 'Editing' },
  { keys: ['Ctrl', 'G'], label: 'Group / Link Selected Clips', category: 'Editing' },
  { keys: ['Ctrl', 'Shift', 'G'], label: 'Ungroup Selected Clips', category: 'Editing' },
  { keys: ['[', ']'], label: 'Slip / Nudge Selected Clips ±0.1s (Shift = ±1s)', category: 'Editing' },

  { keys: ['PgUp', 'PgDn'], label: 'Jump to Previous / Next Cut Point', category: 'Navigation' },
  { keys: ['Shift', 'M'], label: 'Drop Timeline Marker at Playhead', category: 'Navigation' },
  { keys: ['Alt', 'M'], label: 'Jump to Next Marker (Alt+Shift+M = Prev)', category: 'Navigation' },
  { keys: ['A'], label: 'Select All Clips Right of Playhead', category: 'Navigation' },
  { keys: ['Shift', 'A'], label: 'Select All Clips Left of Playhead', category: 'Navigation' },
  { keys: ['Ctrl', 'Shift', 'A'], label: 'Select All Clips on Active Track', category: 'Navigation' },
  { keys: ['Ctrl', 'A'], label: 'Select All Timeline Clips', category: 'Navigation' },
  { keys: ['Home', 'End'], label: 'Jump Playhead to Timeline Start / End', category: 'Navigation' },
  { keys: ['+', '-'], label: 'Zoom Timeline In / Out', category: 'Navigation' },
  { keys: ['Shift', 'Z'], label: 'Zoom Timeline to Fit Entire Sequence', category: 'Navigation' },

  { keys: ['Ctrl', 'K'], label: 'Open Quick Command Palette (Search Any Tool)', category: 'Tracks & Tools' },
  { keys: ['Shift', 'S'], label: 'Solo / Unsolo Active Track', category: 'Tracks & Tools' },
  { keys: ['Alt', '↑↓←→'], label: 'Nudge Selected Object on Preview Canvas', category: 'Canvas & File' },
  { keys: ['Ctrl', 'Z'], label: 'Undo (Ctrl+Shift+Z / Ctrl+Y = Redo)', category: 'Canvas & File' },
  { keys: ['Ctrl', 'S'], label: 'Save Project', category: 'Canvas & File' },
  { keys: ['Ctrl', 'E'], label: 'Open Export Video Dialog', category: 'Canvas & File' },
  { keys: ['?'], label: 'Open Keyboard Shortcuts Guide', category: 'Canvas & File' },
];

interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  open,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SHORTCUT_ITEMS;
    return SHORTCUT_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.keys.join(' ').toLowerCase().includes(q)
    );
  }, [query]);

  const grouped = useMemo(() => {
    const map = new Map<ShortcutEntry['category'], ShortcutEntry[]>();
    for (const item of filtered) {
      const list = map.get(item.category) ?? [];
      list.push(item);
      map.set(item.category, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/70"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div
        className="w-full max-w-2xl max-h-[82vh] rounded-xl bg-[#0D111A] border border-white/15 shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard Shortcuts"
      >
        <div className="px-4 py-3 border-b border-white/[0.08] bg-[#090C14] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">Keyboard Shortcuts</h2>
          </div>
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter shortcuts (split, solo, ripple)..."
              className="w-full pl-8 pr-3 py-1 rounded-md bg-[#121723] border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
            />
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08]"
            aria-label="Close keyboard shortcuts"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 md:grid-cols-2 gap-4 studio-scroll">
          {grouped.length === 0 ? (
            <div className="col-span-full py-10 text-center text-xs text-slate-500">
              No shortcuts match &ldquo;{query}&rdquo;
            </div>
          ) : (
            grouped.map(([category, items]) => (
              <div
                key={category}
                className="rounded-lg bg-[#090C14] border border-white/[0.08] p-3 space-y-2"
              >
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-sky-300 border-b border-white/[0.06] pb-1.5">
                  {category}
                </h3>
                <div className="space-y-1.5">
                  {items.map((entry, idx) => (
                    <div
                      key={`${category}-${idx}`}
                      className="flex items-center justify-between gap-2 text-xs py-0.5"
                    >
                      <span className="text-slate-200 truncate">{entry.label}</span>
                      <span className="flex items-center gap-1 shrink-0">
                        {entry.keys.map((k, kIdx) => (
                          <kbd
                            key={kIdx}
                            className="px-1.5 py-0.5 rounded bg-[#141926] border border-white/15 text-[10px] font-mono text-slate-100"
                          >
                            {k}
                          </kbd>
                        ))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
