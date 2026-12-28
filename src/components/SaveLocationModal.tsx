import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileJson,
  FileText,
  Film,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  Save,
  X,
} from 'lucide-react';
import {
  getSafeFolderSlug,
  ProjectFolderSaveProgress,
  SaveDirectoryHandleLike,
} from '../utils/projectStorage';

interface SaveLocationModalProps {
  isOpen: boolean;
  mode?: 'new-project' | 'save' | 'save-as';
  projectName?: string;
  defaultFileName: string;
  defaultFolderPath?: string;
  mediaCount?: number;
  hasLinkedSystemFolder?: boolean;
  onClose: () => void;
  onSaveProjectFolder: (
    parentDirHandle: SaveDirectoryHandleLike,
    folderName: string,
    includeMedia: boolean,
    onProgress: (p: ProjectFolderSaveProgress) => void
  ) => Promise<void>;
  onDownloadProjectJson?: (fileName: string) => void;
}

export function SaveLocationModal({
  isOpen,
  mode = 'save',
  projectName,
  defaultFileName,
  defaultFolderPath,
  mediaCount = 0,
  hasLinkedSystemFolder = false,
  onClose,
  onSaveProjectFolder,
  onDownloadProjectJson,
}: SaveLocationModalProps) {
  const [folderName, setFolderName] = useState('');
  const [includeMedia, setIncludeMedia] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [progress, setProgress] = useState<ProjectFolderSaveProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pickerBlockedNotice, setPickerBlockedNotice] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const rawFromPath = defaultFolderPath?.split('/').filter(Boolean).pop();
    const initialSlug = getSafeFolderSlug(
      rawFromPath || projectName || 'My-HBL-Project'
    );
    setFolderName(initialSlug);
    setIncludeMedia(true);
    setIsSaving(false);
    setProgress(null);
    setErrorMsg(null);
    setPickerBlockedNotice(false);
  }, [isOpen, defaultFolderPath, projectName]);

  if (!isOpen) return null;

  const cleanFolderName = getSafeFolderSlug(folderName || projectName || 'My-HBL-Project');
  const fallbackJsonName = defaultFileName.toLowerCase().endsWith('.json')
    ? defaultFileName
    : `${cleanFolderName}.hblproj.json`;

  const handlePickAndSaveFolder = async () => {
    if (isSaving) return;
    setErrorMsg(null);
    setPickerBlockedNotice(false);

    const win = window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<SaveDirectoryHandleLike>;
    };

    if (typeof win.showDirectoryPicker !== 'function') {
      setPickerBlockedNotice(true);
      return;
    }

    setIsSaving(true);
    try {
      const parentDir = await win.showDirectoryPicker({ mode: 'readwrite' });
      setProgress({
        current: 0,
        total: Math.max(1, includeMedia ? mediaCount + 1 : 1),
        label: 'Preparing project folder...',
      });
      await onSaveProjectFolder(parentDir, cleanFolderName, includeMedia, setProgress);
      setProgress(null);
      onClose();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (err instanceof DOMException && err.name === 'SecurityError') {
        setPickerBlockedNotice(true);
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save the project folder.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3">
      <div className="w-full max-w-lg rounded-xl bg-[#0C101A] border border-white/[0.12] shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]">
        {/* Header */}
        <div className="px-4 py-3 bg-[#070A11] border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-500/15 border border-teal-400/35 flex items-center justify-center text-teal-300 shrink-0">
              <FolderPlus className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-white truncate">
                {mode === 'save-as' ? 'Save Project Folder As' : 'Save Portable Project Folder'}
              </h2>
              <p className="text-[10.5px] text-slate-400 truncate">
                One self-contained folder you can backup, move & re-open anytime
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-40"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5 overflow-y-auto studio-scroll">
          {/* Folder Name Input */}
          <div className="space-y-1.5">
            <label className="flex items-center justify-between text-[11px] font-medium text-slate-300">
              <span>Project Folder Name</span>
              {hasLinkedSystemFolder && (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-300">
                  <HardDrive className="w-3 h-3" />
                  <span>Folder Linked</span>
                </span>
              )}
            </label>
            <input
              type="text"
              value={folderName}
              disabled={isSaving}
              onChange={(e) => setFolderName(e.target.value)}
              placeholder="My-HBL-Project"
              className="w-full px-3 py-2 text-xs font-mono text-slate-100 bg-[#070A11] border border-white/[0.12] rounded-lg focus:outline-none focus:border-teal-400 disabled:opacity-50"
            />
          </div>

          {/* Live Folder Structure Preview */}
          <div className="rounded-lg bg-[#070A11] border border-white/[0.08] p-3 space-y-2">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              <span>Folder Bundle Contents</span>
              <span className="font-mono text-teal-300 normal-case">Reusable Anytime</span>
            </div>
            <div className="space-y-1.5 font-mono text-[11px]">
              <div className="flex items-center gap-2 text-teal-200 font-semibold">
                <Folder className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span className="truncate">{cleanFolderName}/</span>
              </div>
              <div className="pl-5 flex items-center gap-2 text-slate-200">
                <FileJson className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="truncate">project.hblproj.json</span>
                <span className="ml-auto text-[9.5px] text-slate-500 font-sans shrink-0">
                  Timeline & FX
                </span>
              </div>
              <div
                className={`pl-5 flex items-center gap-2 ${
                  includeMedia ? 'text-slate-200' : 'text-slate-500 line-through'
                }`}
              >
                <Film className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                <span>media/</span>
                <span className="ml-auto text-[9.5px] text-slate-500 font-sans shrink-0">
                  {includeMedia ? `${mediaCount} media file${mediaCount === 1 ? '' : 's'}` : 'Excluded'}
                </span>
              </div>
              <div className="pl-5 flex items-center gap-2 text-slate-400">
                <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>README.txt</span>
                <span className="ml-auto text-[9.5px] text-slate-500 font-sans shrink-0">
                  Re-open guide
                </span>
              </div>
            </div>
          </div>

          {/* Include Media Toggle */}
          <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-[#070A11]/70 border border-white/[0.08] cursor-pointer hover:border-white/[0.16] transition-colors">
            <input
              type="checkbox"
              checked={includeMedia}
              disabled={isSaving}
              onChange={(e) => setIncludeMedia(e.target.checked)}
              className="mt-0.5 accent-teal-500 w-3.5 h-3.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-100">
                Copy all media files into <span className="font-mono text-teal-300">media/</span> folder
              </div>
              <div className="text-[10.5px] text-slate-400 mt-0.5">
                Recommended. Saves original images, videos & audio inside the folder so your project never loses files even on another PC.
              </div>
            </div>
          </label>

          {/* Progress Bar */}
          {isSaving && progress && (
            <div className="rounded-lg bg-teal-500/10 border border-teal-400/30 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 text-teal-200 font-medium truncate">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">{progress.label}</span>
                </span>
                <span className="font-mono text-teal-300 shrink-0 ml-2">{progressPct}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#05070C] overflow-hidden">
                <div
                  className="h-full bg-teal-400 transition-[width] duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {pickerBlockedNotice && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-400/35 p-3 text-[11px] text-amber-200 leading-relaxed">
              Direct folder saving requires the Windows <strong>.exe</strong> app or Chrome/Edge outside the preview window. Use <strong>Download Portable File</strong> below here, or save full folders directly inside HBL VidEdit Desktop.
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/35 p-2.5 text-[11px] text-rose-200">
              {errorMsg}
            </div>
          )}

          {!isSaving && !errorMsg && !pickerBlockedNotice && (
            <div className="flex items-center gap-1.5 text-[10.5px] text-emerald-300/90">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Re-open anytime from Home → <strong>Open Project Folder</strong>.</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2 bg-[#070A11] border-t border-white/[0.08] flex flex-nowrap items-center justify-between gap-1.5 overflow-x-auto no-scrollbar">
          {onDownloadProjectJson ? (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => onDownloadProjectJson(fallbackJsonName)}
              className="h-7 flex items-center gap-1 px-2 text-[10.5px] font-medium text-slate-300 hover:text-white bg-[#0C101A] border border-white/[0.1] rounded-md disabled:opacity-40 whitespace-nowrap shrink-0"
              title="Download single portable project file"
            >
              <Download className="w-3 h-3 text-sky-400" />
              <span>Portable File</span>
            </button>
          ) : (
            <span />
          )}
          <div className="flex flex-nowrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="h-7 px-2.5 text-[11px] font-medium text-slate-300 hover:text-white rounded-md disabled:opacity-40 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handlePickAndSaveFolder()}
              className="h-7 flex items-center gap-1 px-3 text-[11px] font-semibold text-slate-950 bg-teal-500 hover:bg-teal-400 rounded-md transition-colors disabled:opacity-50 shadow-sm whitespace-nowrap"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Save className="w-3 h-3" />
                  <span>Save Folder</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
