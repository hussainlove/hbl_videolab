import { Check, Cpu, FolderOutput, Home, Keyboard, Loader2, Redo2, RotateCcw, Save, Search, Undo2 } from 'lucide-react';
import { AspectRatio, ContextPropertiesTarget } from '../types/editor';
import { DirectPrerenderStatus } from '../utils/directPrerender';
import { BrandWordmark } from './BrandWordmark';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  projectName?: string;
  onGoHome?: () => void;
  aspectRatio: AspectRatio;
  onChangeAspectRatio: (ratio: AspectRatio) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onResetSample: () => void;
  onSaveProject: () => void;
  onSaveProjectAs: () => void;
  isProjectSavedFlash?: boolean;
  savedFileName?: string | null;
  savedFolderPath?: string | null;
  lastAutoSavedAt?: number | null;
  hasSavedOnce?: boolean;
  onOpenExport: () => void;
  hasClips: boolean;
  hasContent?: boolean;
  prerenderStatus?: DirectPrerenderStatus;
  onManualRender?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenShortcuts?: () => void;
  onOpenProperties: (target: ContextPropertiesTarget) => void;
}

const ASPECT_OPTIONS: AspectRatio[] = ['16:9', '9:16', '1:1', '4:5'];

export function TopBar({
  projectName,
  onGoHome,
  aspectRatio,
  onChangeAspectRatio,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onResetSample,
  onSaveProject,
  onSaveProjectAs,
  isProjectSavedFlash = false,
  savedFileName = null,
  savedFolderPath = null,
  lastAutoSavedAt = null,
  hasSavedOnce = false,
  onOpenExport,
  hasClips,
  hasContent = hasClips,
  prerenderStatus,
  onManualRender,
  onOpenCommandPalette,
  onOpenShortcuts,
  onOpenProperties,
}: TopBarProps) {
  const autoSaveTimeLabel = lastAutoSavedAt
    ? new Date(lastAutoSavedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;
  const fullSavedLocation = savedFolderPath && savedFileName
    ? `${savedFolderPath}/${savedFileName}`
    : savedFileName || savedFolderPath || '';
  return (
    <header className="min-h-8 h-auto shrink-0 bg-[#0C101A] border-b border-white/[0.08] px-2 py-0.5 flex flex-nowrap items-center justify-between gap-1.5 overflow-x-auto no-scrollbar">
      {/* Zone 1: Home Return + Brand Identity */}
      <div className="flex items-center gap-1.5 shrink-0 min-w-0">
        {onGoHome && (
          <button
            type="button"
            onClick={onGoHome}
            className="glow-btn flex items-center gap-1 h-6 px-1.5 text-[10px] font-medium text-slate-200 hover:text-white bg-[#070A11] border border-white/[0.09] rounded whitespace-nowrap shrink-0"
            title="Save & return to Projects"
          >
            <Home className="w-3 h-3 text-teal-400" />
            <span className="hidden sm:inline">Projects</span>
          </button>
        )}
        <BrandWordmark size="md" />
        {projectName && (
          <span className="hidden xl:inline text-[10.5px] font-medium text-slate-300 truncate max-w-[140px] border-l border-white/[0.1] pl-2">
            {projectName}
          </span>
        )}
      </div>

      {/* Zone 2: Clean workspace actions & aspect ratio selector */}
      <div className="flex items-center gap-1 min-w-0 shrink-0">
        <div className="flex items-center gap-0.5 bg-[#070A11] p-0.5 rounded border border-white/[0.08] shrink-0">
          {ASPECT_OPTIONS.map((ratio) => {
            const active = aspectRatio === ratio;
            return (
              <button
                key={ratio}
                type="button"
                onClick={() => onChangeAspectRatio(ratio)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenProperties({
                    kind: 'tool',
                    toolId: 'aspect-ratio',
                    title: 'Canvas Aspect Ratio & Sequence',
                    description:
                      'Configure output aspect ratio, sequence name, and frame rate for preview & export.',
                  });
                }}
                className={`glow-btn h-5 px-1.5 text-[9.5px] font-mono font-semibold rounded border whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-teal-400 ${
                  active
                    ? 'bg-teal-500/18 text-teal-200 border-teal-400/40'
                    : 'text-slate-400 border-transparent hover:text-white'
                }`}
                title={`Switch canvas aspect ratio to ${ratio} (Right-click for settings)`}
              >
                {ratio}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-0.5 bg-[#070A11] p-0.5 rounded border border-white/[0.08] shrink-0">
          <button
            type="button"
            onClick={onUndo}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenProperties({
                kind: 'tool',
                toolId: 'undo',
                title: 'Undo Edit',
                description: 'Revert the previous timeline edit, clip movement, trim, or effect change.',
                shortcut: 'Ctrl/Cmd+Z',
              });
            }}
            disabled={!canUndo}
            className="glow-btn flex items-center gap-1 h-5 px-1.5 text-[10px] font-medium text-slate-300 hover:text-white border border-transparent rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
            title="Undo (Ctrl/Cmd+Z)"
          >
            <Undo2 className="w-2.5 h-2.5" />
            <span className="hidden lg:inline">Undo</span>
          </button>
          <button
            type="button"
            onClick={onRedo}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenProperties({
                kind: 'tool',
                toolId: 'redo',
                title: 'Redo Edit',
                description: 'Restore the next undone timeline edit or adjustment.',
                shortcut: 'Ctrl/Cmd+Shift+Z',
              });
            }}
            disabled={!canRedo}
            className="glow-btn flex items-center gap-1 h-5 px-1.5 text-[10px] font-medium text-slate-300 hover:text-white border border-transparent rounded disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0"
            title="Redo (Ctrl/Cmd+Shift+Z)"
          >
            <Redo2 className="w-2.5 h-2.5" />
            <span className="hidden lg:inline">Redo</span>
          </button>
          <button
            type="button"
            onClick={onResetSample}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenProperties({
                kind: 'tool',
                toolId: 'clear-project',
                title: hasContent ? 'Clear Timeline & Workspace' : 'Load Sample Project',
                description: hasContent
                  ? 'Clear current timeline clips and imported media to start fresh.'
                  : 'Load the built-in multi-track sample sequence with images, audio, and titles.',
              });
            }}
            className="glow-btn flex items-center gap-1 h-5 px-1.5 text-[10px] font-medium text-slate-400 hover:text-white border border-transparent rounded whitespace-nowrap shrink-0"
            title={hasContent ? 'Clear timeline and media' : 'Load sample sequence'}
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span className="hidden lg:inline">{hasContent ? 'Clear' : 'Sample'}</span>
          </button>
        </div>
      </div>

      {/* Zone 3: Command Palette, Install App, Save Project, Save As & Export Video */}
      <div className="flex items-center gap-1 shrink-0">
        {onOpenCommandPalette && (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            title="Quick Command Palette (Ctrl/Cmd+K)"
            className="glow-btn flex items-center gap-1 h-6 px-1.5 text-[10px] font-medium rounded border bg-[#070A11] border-white/[0.1] text-slate-300 hover:text-white hover:border-sky-400/45 whitespace-nowrap shrink-0"
          >
            <Search className="w-2.5 h-2.5 text-sky-400" />
            <span className="hidden xl:inline font-mono text-[9.5px] text-slate-400">Ctrl+K</span>
          </button>
        )}
        {onOpenShortcuts && (
          <button
            type="button"
            onClick={onOpenShortcuts}
            title="Keyboard Shortcuts Reference (? or F1)"
            aria-label="Keyboard Shortcuts"
            className="glow-btn flex items-center gap-1 h-6 px-1.5 text-[10px] font-medium rounded border bg-[#070A11] border-white/[0.1] text-slate-300 hover:text-white hover:border-amber-400/45 whitespace-nowrap shrink-0"
          >
            <Keyboard className="w-3 h-3 text-amber-300" />
            <span className="hidden 2xl:inline text-[9.5px] text-slate-400">?</span>
          </button>
        )}
        <PWAInstallButton compact />
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onSaveProject}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenProperties({
                kind: 'tool',
                toolId: 'save-project',
                title: 'Save Project & Auto-Save Settings',
                description:
                  'First save asks for a project file location; subsequent saves and every 30s auto-save automatically.',
                shortcut: 'Ctrl/Cmd+S',
              });
            }}
            className={`glow-btn flex items-center gap-1 h-6 px-1.5 text-[10px] font-medium rounded border whitespace-nowrap shrink-0 ${
              isProjectSavedFlash
                ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.22)]'
                : 'bg-[#070A11] border-white/[0.1] text-slate-200 hover:text-white'
            }`}
            title={
              hasSavedOnce
                ? `Save directly${fullSavedLocation ? ` to ${fullSavedLocation}` : ''} · Auto-Save every 30s active${autoSaveTimeLabel ? ` (Last saved ${autoSaveTimeLabel})` : ''} · Ctrl/Cmd+S`
                : `Choose folder & file location to save project · Auto-Save every 30s active${autoSaveTimeLabel ? ` (Last auto-saved ${autoSaveTimeLabel})` : ''} · Ctrl/Cmd+S`
            }
          >
            {isProjectSavedFlash ? (
              <>
                <Check className="w-2.5 h-2.5" />
                <span>Saved</span>
              </>
            ) : (
              <>
                <Save className="w-2.5 h-2.5 text-sky-400" />
                <span>Save</span>
                {autoSaveTimeLabel && (
                  <span className="hidden xl:inline text-[9px] font-mono text-emerald-300/85 border-l border-white/[0.12] pl-1">
                    {autoSaveTimeLabel}
                  </span>
                )}
              </>
            )}
          </button>

          {hasSavedOnce && (
            <button
              type="button"
              onClick={onSaveProjectAs}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onOpenProperties({
                  kind: 'tool',
                  toolId: 'save-project',
                  title: 'Linked Project Folder & Save As',
                  description:
                    'Change the linked project folder in Local Storage or save a new project file location.',
                });
              }}
              className="glow-btn flex items-center gap-1 h-6 px-1.5 text-slate-300 hover:text-white bg-[#070A11] border border-white/[0.1] rounded shrink-0"
              title={
                savedFolderPath
                  ? `Linked Folder: ${savedFolderPath} (Synced with Local Storage) · Click to change folder (Save As)`
                  : 'Choose a new save folder location (Save As)'
              }
            >
              <FolderOutput className="w-2.5 h-2.5 text-sky-400 shrink-0" />
              {savedFolderPath && (
                <span className="hidden xl:inline text-[9.5px] font-mono text-sky-200/90 max-w-[96px] truncate">
                  {savedFolderPath}
                </span>
              )}
            </button>
          )}
        </div>

        {onManualRender && (
          <button
            type="button"
            onClick={onManualRender}
            disabled={!hasClips}
            title={
              prerenderStatus?.state === 'rendering'
                ? `${prerenderStatus.label || 'Rendering timeline data...'} (Click to stop)`
                : prerenderStatus?.state === 'ready'
                ? 'Timeline data rendered & cached on screen (Click to verify/re-render)'
                : 'Render timeline data manually for fast preview & instant export'
            }
            className={`relative overflow-hidden glow-btn flex items-center gap-1 h-6 px-1.5 text-[10px] font-medium rounded border whitespace-nowrap shrink-0 disabled:opacity-40 disabled:pointer-events-none ${
              prerenderStatus?.state === 'ready'
                ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200 hover:text-white'
                : prerenderStatus?.state === 'rendering'
                ? 'bg-sky-500/15 border-sky-400/45 text-sky-200 hover:text-white'
                : 'bg-[#070A11] border-white/[0.1] text-slate-200 hover:text-white'
            }`}
          >
            {prerenderStatus?.state === 'rendering' ? (
              <Loader2 className="w-2.5 h-2.5 text-sky-300 animate-spin shrink-0" />
            ) : prerenderStatus?.state === 'ready' ? (
              <Check className="w-2.5 h-2.5 text-emerald-300 shrink-0" />
            ) : (
              <Cpu className="w-2.5 h-2.5 text-sky-400 shrink-0" />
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
                className={`absolute left-0 bottom-0 h-[2px] transition-[width] duration-200 ${
                  prerenderStatus.state === 'ready' ? 'bg-emerald-400' : 'bg-sky-400'
                }`}
                style={{ width: `${prerenderStatus.percent}%` }}
              />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenExport}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpenProperties({
              kind: 'tool',
              toolId: 'export-video',
              title: 'Direct Export Settings',
              description:
                'Choose FPS, resolution, and bitrate (Mbps), then launch direct MP4 export.',
            });
          }}
          disabled={!hasClips}
          title={
            prerenderStatus?.state === 'ready'
              ? 'Timeline pre-rendered & ready for fast export'
              : prerenderStatus?.state === 'rendering'
              ? `Auto pre-rendering timeline (${prerenderStatus.percent}%)`
              : 'Export Video'
          }
          className="relative overflow-hidden bg-teal-500 hover:bg-teal-400 text-slate-950 font-semibold h-6 px-2 text-[10px] disabled:opacity-40 disabled:pointer-events-none rounded whitespace-nowrap shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.4)] transition-colors flex items-center"
        >
          <span>
            Export
            {prerenderStatus?.state === 'rendering' && prerenderStatus.totalItems > 0 && (
              <span className="ml-1 font-mono text-[9px] text-slate-950/90 tabular-nums">
                {prerenderStatus.percent}%
              </span>
            )}
          </span>
          {prerenderStatus && prerenderStatus.totalItems > 0 && prerenderStatus.state !== 'idle' && (
            <span
              className="absolute left-0 bottom-0 h-[2px] bg-slate-950/75 transition-[width] duration-200"
              style={{ width: `${prerenderStatus.percent}%` }}
            />
          )}
        </button>
      </div>
    </header>
  );
}
