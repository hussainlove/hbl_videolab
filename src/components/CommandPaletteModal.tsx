import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, CornerDownLeft, Search, X } from 'lucide-react';

export interface CommandPaletteAction {
  id: string;
  label: string;
  category: 'Edit' | 'Audio' | 'Color' | 'Timeline' | 'View' | 'AI / Pro' | 'Project';
  shortcut?: string;
  keywords?: string;
  disabled?: boolean;
  onRun: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  actions: CommandPaletteAction[];
}

const CATEGORY_COLORS: Record<CommandPaletteAction['category'], string> = {
  Edit: 'text-sky-300 bg-sky-500/15 border-sky-400/30',
  Audio: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
  Color: 'text-amber-300 bg-amber-500/15 border-amber-400/30',
  Timeline: 'text-teal-300 bg-teal-500/15 border-teal-400/30',
  View: 'text-violet-300 bg-violet-500/15 border-violet-400/30',
  'AI / Pro': 'text-rose-300 bg-rose-500/15 border-rose-400/30',
  Project: 'text-slate-200 bg-white/10 border-white/20',
};

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  onClose,
  actions,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    const tokens = q.split(/\s+/);
    return actions.filter((a) => {
      const hay = `${a.label} ${a.category} ${a.keywords ?? ''} ${a.shortcut ?? ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [actions, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLButtonElement>(
      `[data-cmd-idx="${activeIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  const runAction = (action: CommandPaletteAction | undefined) => {
    if (!action || action.disabled) return;
    onClose();
    action.onRun();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      runAction(filtered[activeIndex]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center pt-[12vh] px-4 bg-black/65 backdrop-blur-sm"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[#0D111A] border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.75)] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Quick Command Palette"
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08] bg-[#090C14]">
          <Search className="w-4 h-4 text-sky-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search any tool, effect, shortcut, or action..."
            className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/10 text-[10px] font-mono text-slate-400">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
            aria-label="Close command palette"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Action Results */}
        <div
          ref={listRef}
          className="max-h-[54vh] overflow-y-auto py-1.5 px-1.5 space-y-0.5"
        >
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No matching commands for &ldquo;{query}&rdquo;
            </div>
          ) : (
            filtered.map((action, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={action.id}
                  data-cmd-idx={idx}
                  type="button"
                  disabled={action.disabled}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => runAction(action)}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition-colors ${
                    action.disabled
                      ? 'opacity-40 cursor-not-allowed'
                      : isSelected
                      ? 'bg-sky-500/15 text-white border border-sky-400/35'
                      : 'text-slate-200 border border-transparent hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded border text-[9.5px] font-semibold tracking-wide ${CATEGORY_COLORS[action.category]}`}
                    >
                      {action.category}
                    </span>
                    <span className="truncate text-[13px] font-medium">{action.label}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {action.shortcut && (
                      <kbd className="px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-[10px] font-mono text-slate-300">
                        {action.shortcut}
                      </kbd>
                    )}
                    {isSelected && !action.disabled && (
                      <CornerDownLeft className="w-3.5 h-3.5 text-sky-400" />
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hint */}
        <div className="px-4 py-2 border-t border-white/[0.08] bg-[#090C14] flex items-center justify-between text-[10.5px] text-slate-500">
          <div className="flex items-center gap-1.5">
            <Command className="w-3 h-3 text-slate-400" />
            <span>Quick Command Palette</span>
          </div>
          <div className="flex items-center gap-3 font-mono text-[10px]">
            <span>↑↓ Navigate</span>
            <span>↵ Run</span>
            <span>Ctrl+K Toggle</span>
          </div>
        </div>
      </div>
    </div>
  );
};
