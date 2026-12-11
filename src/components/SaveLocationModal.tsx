import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, FileText, FolderOpen, HardDrive, Save, X } from 'lucide-react';
import {
  getLastLinkedFolderPathFromLocalStorage,
  normalizeFolderPath,
  SaveDirectoryHandleLike,
  SaveFileHandleLike,
} from '../utils/projectStorage';

interface SaveLocationModalProps {
  isOpen: boolean;
  mode?: 'new-project' | 'save' | 'save-as';
  projectName?: string;
  defaultFileName: string;
  defaultFolderPath?: string;
  hasLinkedSystemFolder?: boolean;
  onClose: () => void;
  onConfirmSaveFile: (
    fileName: string,
    folderPath?: string,
    pickedHandles?: {
      fileHandle: SaveFileHandleLike;
      dirHandle?: SaveDirectoryHandleLike | null;
    }
  ) => void;
  onDownloadProjectJson?: (fileName: string) => void;
}

export function SaveLocationModal({
  isOpen,
  mode = 'save',
  projectName,
  defaultFileName,
  defaultFolderPath,
  hasLinkedSystemFolder = false,
  onClose,
  onConfirmSaveFile,
  onDownloadProjectJson,
}: SaveLocationModalProps) {
  const [fileName, setFileName] = useState(defaultFileName);
  const [folderPath, setFolderPath] = useState('');
  const [isPicking, setIsPicking] = useState(false);
  const [storagePermStatus, setStoragePermStatus] = useState<'idle' | 'granted' | 'linked'>('idle');
  const [pickerNotice, setPickerNotice] = useState<string | null>(null);
  const [pickedHandles, setPickedHandles] = useState<{
    fileHandle: SaveFileHandleLike;
    dirHandle?: SaveDirectoryHandleLike | null;
  } | null>(null);
  const storageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = storageInputRef.current;
    if (el) {
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setFileName(defaultFileName);
      const projectSlug =
        (projectName || 'Sequence')
          .trim()
          .replace(/[^a-zA-Z0-9._ -]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'Project';
      const lastRoot = getLastLinkedFolderPathFromLocalStorage();
      const baseRoot = lastRoot ? lastRoot.split('/')[0] || 'HBL-Projects' : 'HBL-Projects';
      const cleanFolder = defaultFolderPath?.trim() || `${baseRoot}/${projectSlug}`;
      setFolderPath(cleanFolder);
      setIsPicking(false);
      setStoragePermStatus('idle');
      setPickerNotice(null);
      setPickedHandles(null);
    }
  }, [isOpen, defaultFileName, defaultFolderPath, projectName]);

  if (!isOpen) return null;

  const trimmed = fileName.trim() || 'hbl-project';
  const normalized =
    trimmed.toLowerCase().endsWith('.framecut.json') || trimmed.toLowerCase().endsWith('.json')
      ? trimmed
      : `${trimmed}.framecut.json`;
  const normalizedFolder = normalizeFolderPath(folderPath, 'HBL-Projects');

  const requestLocalStoragePermission = async () => {
    try {
      if (navigator.storage && typeof navigator.storage.persist === 'function') {
        const persisted = await navigator.storage.persist();
        setStoragePermStatus(persisted ? 'granted' : 'linked');
        return;
      }
    } catch {
      // ignore if browser doesn't expose persist()
    }
    setStoragePermStatus('linked');
  };

  const handleFileIconClick = async () => {
    setIsPicking(true);
    setPickerNotice(null);
    try {
      await requestLocalStoragePermission();

      const win = window as unknown as {
        showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<SaveDirectoryHandleLike>;
        showSaveFilePicker?: (opts?: {
          suggestedName?: string;
          types?: Array<{
            description?: string;
            accept: Record<string, string[]>;
          }>;
        }) => Promise<SaveFileHandleLike>;
      };

      if (typeof win.showDirectoryPicker === 'function') {
        try {
          const dirHandle = await win.showDirectoryPicker({ mode: 'readwrite' });
          const fileHandle = await dirHandle.getFileHandle(normalized, { create: true });
          setFolderPath(dirHandle.name);
          setFileName(fileHandle.name);
          setPickedHandles({ fileHandle, dirHandle });
          onConfirmSaveFile(fileHandle.name, dirHandle.name, { fileHandle, dirHandle });
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          // Fall through when embedded iframe blocks showDirectoryPicker
        }
      }

      if (typeof win.showSaveFilePicker === 'function') {
        try {
          const fileHandle = await win.showSaveFilePicker({
            suggestedName: normalized,
            types: [
              {
                description: 'HBL videolab Project (.json)',
                accept: { 'application/json': ['.framecut.json', '.json'] },
              },
            ],
          });
          setFileName(fileHandle.name);
          setPickedHandles({ fileHandle, dirHandle: null });
          onConfirmSaveFile(fileHandle.name, normalizedFolder, { fileHandle, dirHandle: null });
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
        }
      }

      setPickerNotice(
        'Direct computer folder picker is blocked inside preview iframe. Click "Save & Download .json" below to save the real project JSON file onto your computer.'
      );
    } finally {
      setIsPicking(false);
    }
  };

  const handleStorageInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const first = files[0] as File & { webkitRelativePath?: string };
      const rel = first.webkitRelativePath || '';
      const pickedFolder = rel.split('/').filter(Boolean)[0];
      const resolvedFolder = pickedFolder
        ? normalizeFolderPath(pickedFolder, normalizedFolder)
        : normalizedFolder;
      setFolderPath(resolvedFolder);
      onConfirmSaveFile(normalized, resolvedFolder, pickedHandles ?? undefined);
      return;
    }
    onConfirmSaveFile(normalized, normalizedFolder, pickedHandles ?? undefined);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirmSaveFile(normalized, normalizedFolder, pickedHandles ?? undefined);
  };

  const heading =
    mode === 'save-as'
      ? 'Save Project File (.json)'
      : 'Save Project (.json)';

  const isDiskFolderReady = Boolean(pickedHandles?.dirHandle || pickedHandles?.fileHandle || hasLinkedSystemFolder);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md max-h-[92dvh] overflow-y-auto studio-scroll studio-panel border border-white/[0.12] rounded-xl shadow-2xl"
      >
        <input
          ref={storageInputRef}
          type="file"
          multiple
          onChange={handleStorageInputChange}
          className="hidden"
          aria-hidden="true"
        />

        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0">
              <FolderOpen className="w-3.5 h-3.5" />
            </div>
            <h2 className="font-display text-sm font-semibold text-white truncate">
              {heading}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="glow-btn p-1.5 text-slate-400 hover:text-white rounded-lg border border-transparent shrink-0"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col items-center text-center space-y-4">
          {/* Pick Computer Folder action */}
          <button
            type="button"
            disabled={isPicking}
            onClick={() => void handleFileIconClick()}
            title="Click to pick a folder on your computer & save the .json project file directly inside it"
            aria-label="Choose project folder in computer storage"
            className="group relative w-full py-4 px-4 rounded-xl bg-[#090C13] hover:bg-sky-500/10 border border-white/[0.14] hover:border-sky-400/60 flex items-center justify-center gap-3 transition-all shadow-[0_8px_24px_rgba(0,0,0,0.4)] cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-7 h-7 text-sky-300 group-hover:scale-105 transition-transform shrink-0" />
            <div className="text-left">
              <div className="text-xs font-semibold text-white group-hover:text-sky-200">
                {isPicking ? 'Opening Folder Picker...' : 'Pick Computer Folder'}
              </div>
              <div className="text-[10.5px] text-slate-400">
                Writes <span className="font-mono text-sky-300">{normalized}</span> directly inside your chosen folder
              </div>
            </div>
          </button>

          {/* Editable File Name & Backup Folder Name */}
          <div className="w-full space-y-2.5 text-left">
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-slate-300">
                Project JSON File Name
              </label>
              <input
                type="text"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="my-project.framecut.json"
                className="w-full px-3 py-1.5 text-xs font-mono text-slate-100 bg-[#07090F] border border-white/[0.12] rounded-lg focus:outline-none focus:border-sky-400"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-slate-300">
                Folder Name
              </label>
              <input
                type="text"
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                placeholder="HBL-Projects/MyProject"
                className="w-full px-3 py-1.5 text-xs font-mono text-slate-100 bg-[#07090F] border border-white/[0.12] rounded-lg focus:outline-none focus:border-sky-400"
              />
            </div>
          </div>

          {/* Readout */}
          <div className="w-full rounded-lg bg-[#090C13] border border-white/[0.08] px-3 py-2.5 text-left space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {storagePermStatus === 'granted'
                    ? 'Storage Permission Granted'
                    : 'Auto-Synced Backup + JSON File'}
                </span>
              </span>
              {isDiskFolderReady && (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono text-sky-300">
                  <HardDrive className="w-3 h-3" />
                  <span>Folder Linked</span>
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-300 font-mono break-all">
              {normalizedFolder}/{normalized}
            </p>
            <p className="text-[10px] text-slate-400">
              {isDiskFolderReady
                ? 'Saves directly to your linked folder AND keeps a protected copy in Backup Folder.'
                : 'Saves to Backup Folder AND downloads a portable .json file you can put in any folder & re-open anytime.'}
            </p>
            {pickerNotice && (
              <p className="text-[10.5px] text-amber-300 pt-1 leading-snug">{pickerNotice}</p>
            )}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-white/[0.08] bg-[#0D1017] flex items-center justify-between gap-2">
          <div>
            {onDownloadProjectJson && (
              <button
                type="button"
                onClick={() => onDownloadProjectJson(normalized)}
                className="glow-btn flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white bg-[#131823] border border-white/[0.1] rounded-lg"
                title="Download a standalone .json project file right now"
              >
                <Download className="w-3.5 h-3.5 text-sky-400" />
                <span>Download .json</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="glow-btn px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white rounded-lg border border-transparent"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="glow-btn-prism flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isDiskFolderReady ? 'Save to Folder' : 'Save & Download .json'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
