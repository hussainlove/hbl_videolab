import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Mic,
  Play,
  Shuffle,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  AutoSyncFolderScan,
  AutoSyncMode,
  AutoSyncMotionOrder,
  AutoSyncSlot,
  VoiceoverAnalysisResult,
  analyzeVoiceoverForImageSync,
  buildAutoSyncSchedule,
  collectDroppedFolderFiles,
  formatSyncClock,
  scanFolderFiles,
} from '../utils/autoSyncEngine';

export interface AutoSyncExecutionPayload {
  audioFile: File;
  slots: AutoSyncSlot[];
  voiceDuration: number;
  clearExisting: boolean;
  startAtSec: number;
  onLog?: (message: string, tone?: LogTone) => void;
}

interface AutoSyncCommandModalProps {
  isOpen: boolean;
  onClose: () => void;
  playheadTime: number;
  existingClipCount: number;
  onExecuteAutoSync: (payload: AutoSyncExecutionPayload) => Promise<void>;
}

type LogTone = 'info' | 'cmd' | 'ok' | 'warn' | 'err' | 'accent';

interface ConsoleLogLine {
  id: number;
  time: string;
  tone: LogTone;
  text: string;
}

function nowStamp(): string {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

export const AutoSyncCommandModal: React.FC<AutoSyncCommandModalProps> = ({
  isOpen,
  onClose,
  playheadTime,
  existingClipCount,
  onExecuteAutoSync,
}) => {
  const folderInputRef = useRef<HTMLInputElement>(null);
  const logEndRef = useRef<HTMLDivElement>(null);
  const cmdInputRef = useRef<HTMLInputElement>(null);
  const logIdRef = useRef(1);

  const [scan, setScan] = useState<AutoSyncFolderScan | null>(null);
  const [selectedAudioIdx, setSelectedAudioIdx] = useState(0);
  const [analysis, setAnalysis] = useState<VoiceoverAnalysisResult | null>(null);
  const [mode, setMode] = useState<AutoSyncMode>('smart');
  const [motionOrder, setMotionOrder] = useState<AutoSyncMotionOrder>('cycle');
  const [useTransitions, setUseTransitions] = useState(true);
  const [clearExisting, setClearExisting] = useState(existingClipCount === 0);
  const [isDragging, setIsDragging] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [cmdText, setCmdText] = useState('');
  const [logs, setLogs] = useState<ConsoleLogLine[]>([]);
  const [missingAudioPopup, setMissingAudioPopup] = useState<string | null>(null);

  const pushLog = useCallback((text: string, tone: LogTone = 'info') => {
    setLogs((prev) => [
      ...prev.slice(-140),
      {
        id: logIdRef.current++,
        time: nowStamp(),
        tone,
        text,
      },
    ]);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setClearExisting(existingClipCount === 0);
    if (logs.length === 0) {
      pushLog('HBL VidEdit Auto-Sync Console v1.0 initialized.', 'accent');
      pushLog('Select a folder containing 1 voiceover audio file and images.', 'info');
      pushLog('Type "help" for commands, or click "Browse Folder" / drag a folder below.', 'info');
    }
    const timer = window.setTimeout(() => {
      cmdInputRef.current?.focus();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isOpen, existingClipCount, logs.length, pushLog]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [logs]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (missingAudioPopup) {
          setMissingAudioPopup(null);
          return;
        }
        if (!isRunning) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isRunning, missingAudioPopup, onClose]);

  const inspectSelectedAudio = useCallback(
    async (file: File) => {
      setIsAnalyzing(true);
      setAnalysis(null);
      pushLog(`Analyzing voiceover waveform: ${file.name} ...`, 'info');
      try {
        const result = await analyzeVoiceoverForImageSync(file);
        setAnalysis(result);
        pushLog(
          `Voiceover ready: ${formatSyncClock(result.durationSec)} | ${result.pauseMarkers.length} natural pause markers detected.`,
          'ok'
        );
      } catch (err) {
        pushLog(
          `Failed to analyze audio: ${err instanceof Error ? err.message : 'unknown error'}`,
          'err'
        );
      } finally {
        setIsAnalyzing(false);
      }
    },
    [pushLog]
  );

  const handleScanResult = useCallback(
    async (nextScan: AutoSyncFolderScan) => {
      setScan(nextScan);
      setSelectedAudioIdx(0);
      setAnalysis(null);

      pushLog(
        `Scanned folder "${nextScan.folderName}" → ${nextScan.audioFiles.length} audio, ${nextScan.imageFiles.length} images${
          nextScan.ignoredCount > 0 ? `, ${nextScan.ignoredCount} skipped` : ''
        }.`,
        'accent'
      );

      if (nextScan.audioFiles.length === 0) {
        pushLog('ERROR: Audio file missing — no voiceover found (.mp3, .wav, .m4a, .ogg, .aac, .flac).', 'err');
        setMissingAudioPopup(nextScan.folderName);
      } else {
        setMissingAudioPopup(null);
        pushLog(`Primary voiceover: ${nextScan.audioFiles[0].name}`, 'ok');
      }

      if (nextScan.imageFiles.length === 0) {
        pushLog('No image files found (.png, .jpg, .jpeg, .webp, .avif, .bmp).', 'warn');
      } else {
        const previewNames = nextScan.imageFiles
          .slice(0, 5)
          .map((f, i) => `${String(i + 1).padStart(2, '0')}.${f.name}`)
          .join(', ');
        pushLog(
          `Sorted images: ${previewNames}${nextScan.imageFiles.length > 5 ? ` ... (+${nextScan.imageFiles.length - 5} more)` : ''}`,
          'info'
        );
      }

      if (nextScan.audioFiles.length > 0) {
        await inspectSelectedAudio(nextScan.audioFiles[0]);
      }
    },
    [pushLog, inspectSelectedAudio]
  );

  const handleFolderPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    pushLog('> open folder', 'cmd');
    const scanned = scanFolderFiles(fileList);
    await handleScanResult(scanned);
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    pushLog('> drop folder', 'cmd');
    const { files, folderName } = await collectDroppedFolderFiles(e.dataTransfer);
    if (files.length === 0) {
      pushLog('No readable files found in dropped item.', 'warn');
      return;
    }
    const scanned = scanFolderFiles(files, folderName);
    await handleScanResult(scanned);
  };

  const handleRunSync = useCallback(async () => {
    if (isRunning) return;
    const audioFile = scan?.audioFiles[selectedAudioIdx];
    if (!scan || !audioFile) {
      pushLog('ERROR: Audio file missing — please select a folder with a voiceover audio file.', 'err');
      setMissingAudioPopup(scan?.folderName || 'Selected Folder');
      return;
    }
    if (scan.imageFiles.length === 0) {
      pushLog('Cannot sync: no images detected in the selected folder.', 'err');
      return;
    }

    setIsRunning(true);
    try {
      let activeAnalysis = analysis;
      if (!activeAnalysis) {
        activeAnalysis = await analyzeVoiceoverForImageSync(audioFile);
        setAnalysis(activeAnalysis);
      }

      const startAtSec = clearExisting ? 0 : Math.max(0, Number(playheadTime.toFixed(2)));
      const slots = buildAutoSyncSchedule({
        imageFiles: scan.imageFiles,
        analysis: activeAnalysis,
        mode,
        motionOrder,
        useTransitions,
        startAtSec,
      });

      pushLog(
        `> sync --mode=${mode} --motion=${motionOrder} --transitions=${useTransitions ? 'on' : 'off'}`,
        'cmd'
      );
      pushLog(
        `Generated ${slots.length} synced cues spanning ${formatSyncClock(activeAnalysis.durationSec)} (starting at ${formatSyncClock(startAtSec)}).`,
        'accent'
      );

      for (const slot of slots.slice(0, 12)) {
        pushLog(
          `  #${String(slot.index + 1).padStart(2, '0')} ${formatSyncClock(slot.startTime)}–${formatSyncClock(slot.endTime)} (${slot.duration.toFixed(1)}s) [${slot.motion.shortLabel}] ${slot.anchorType === 'pause' ? '· pause-cut' : ''} · ${slot.file.name}`,
          'info'
        );
      }
      if (slots.length > 12) {
        pushLog(`  ... +${slots.length - 12} more images queued with distinct animations.`, 'info');
      }

      pushLog('Importing media & adjusting timeline tracks...', 'info');
      await onExecuteAutoSync({
        audioFile,
        slots,
        voiceDuration: activeAnalysis.durationSec,
        clearExisting,
        startAtSec,
        onLog: pushLog,
      });

      pushLog(
        `DONE: ${slots.length} images synced to "${audioFile.name}" (${formatSyncClock(activeAnalysis.durationSec)}) with unique animations.`,
        'ok'
      );
    } catch (err) {
      pushLog(
        `Sync failed: ${err instanceof Error ? err.message : 'unexpected error'}`,
        'err'
      );
    } finally {
      setIsRunning(false);
    }
  }, [
    isRunning,
    scan,
    selectedAudioIdx,
    analysis,
    clearExisting,
    playheadTime,
    mode,
    motionOrder,
    useTransitions,
    pushLog,
    onExecuteAutoSync,
  ]);

  const handleSubmitCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = cmdText.trim();
    if (!raw) return;
    setCmdText('');
    pushLog(`> ${raw}`, 'cmd');

    const parts = raw.toLowerCase().split(/\s+/);
    const cmd = parts[0];
    const arg = parts[1];

    switch (cmd) {
      case 'help':
      case '?':
        pushLog('Commands:', 'accent');
        pushLog('  open | browse | folder   -> pick a folder with voiceover + images', 'info');
        pushLog('  scan | ls                -> list detected audio & sorted images', 'info');
        pushLog('  mode smart|even|energy   -> set image timing alignment mode', 'info');
        pushLog('  motion cycle|shuffle     -> set animation variety order', 'info');
        pushLog('  trans on|off             -> toggle smooth shot transitions', 'info');
        pushLog('  sync | run | start       -> execute auto-sync onto timeline', 'info');
        pushLog('  clear | cls              -> clear console output', 'info');
        break;
      case 'open':
      case 'browse':
      case 'folder':
        folderInputRef.current?.click();
        break;
      case 'scan':
      case 'ls':
        if (!scan) {
          pushLog('No folder loaded yet. Run "open" or click Browse Folder.', 'warn');
        } else {
          pushLog(
            `Folder "${scan.folderName}": ${scan.audioFiles.length} audio, ${scan.imageFiles.length} images`,
            'accent'
          );
          scan.audioFiles.forEach((f, i) =>
            pushLog(`  [AUDIO ${i + 1}] ${f.name} (${(f.size / 1024 / 1024).toFixed(2)} MB)`, i === selectedAudioIdx ? 'ok' : 'info')
          );
          scan.imageFiles.forEach((f, i) =>
            pushLog(`  [IMG ${String(i + 1).padStart(2, '0')}] ${f.name}`, 'info')
          );
        }
        break;
      case 'mode':
        if (arg === 'smart' || arg === 'even' || arg === 'energy') {
          setMode(arg);
          pushLog(`Sync mode set to "${arg}".`, 'ok');
        } else {
          pushLog('Usage: mode smart | even | energy', 'warn');
        }
        break;
      case 'motion':
        if (arg === 'cycle' || arg === 'shuffle') {
          setMotionOrder(arg);
          pushLog(`Animation variety order set to "${arg}".`, 'ok');
        } else {
          pushLog('Usage: motion cycle | shuffle', 'warn');
        }
        break;
      case 'trans':
      case 'transitions':
        if (arg === 'on' || arg === 'off') {
          setUseTransitions(arg === 'on');
          pushLog(`Shot transitions turned ${arg.toUpperCase()}.`, 'ok');
        } else {
          pushLog('Usage: trans on | off', 'warn');
        }
        break;
      case 'clear':
      case 'cls':
        setLogs([]);
        break;
      case 'sync':
      case 'run':
      case 'start':
        await handleRunSync();
        break;
      case 'exit':
      case 'close':
        if (!isRunning) onClose();
        break;
      default:
        pushLog(`Unknown command "${cmd}". Type "help" to see available commands.`, 'warn');
    }
  };

  if (!isOpen) return null;

  const activeAudio = scan?.audioFiles[selectedAudioIdx] ?? null;
  const canRun = Boolean(activeAudio && scan && scan.imageFiles.length > 0 && !isRunning && !isAnalyzing);

  const toneClass = (tone: LogTone): string => {
    switch (tone) {
      case 'cmd':
        return 'text-teal-300 font-semibold';
      case 'ok':
        return 'text-emerald-300';
      case 'warn':
        return 'text-amber-300';
      case 'err':
        return 'text-rose-300';
      case 'accent':
        return 'text-sky-300';
      default:
        return 'text-slate-300';
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5 animate-fc-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isRunning) onClose();
      }}
    >
      <div className="w-full max-w-4xl rounded-xl border border-teal-400/25 bg-[#0a0e14] shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-fc-modal-pop">
        {/* Console Title Bar */}
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[#101621] border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-md bg-teal-500/15 border border-teal-400/35 flex items-center justify-center shrink-0">
              <Terminal className="w-4 h-4 text-teal-300" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-100 truncate">
                HBL VidEdit — Auto-Sync Console
              </div>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                Voiceover + Images Folder Sync · 12 Cinematic Animations
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => !isRunning && onClose()}
            disabled={isRunning}
            className="glow-btn w-8 h-8 rounded-md bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:text-white flex items-center justify-center disabled:opacity-40"
            title="Close console"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Hidden native folder picker */}
        <input
          ref={folderInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={handleFolderPicked}
          {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        />

        {/* Dropzone + Controls Bar */}
        <div className="p-3 sm:p-4 border-b border-white/[0.08] bg-[#0c1119] space-y-3">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => folderInputRef.current?.click()}
            className={`glow-card cursor-pointer rounded-lg border border-dashed px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
              isDragging
                ? 'border-teal-400 bg-teal-500/10'
                : 'border-white/[0.16] bg-[#111722]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-teal-500/12 border border-teal-400/25 flex items-center justify-center shrink-0">
                <FolderOpen className="w-4 h-4 text-teal-300" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-medium text-slate-100 truncate">
                  {scan ? `Folder: ${scan.folderName}` : 'Click to pick folder or drop a folder here'}
                </div>
                <div className="text-[11px] font-mono text-slate-400 flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1">
                    <Mic className="w-3 h-3 text-emerald-300" />
                    {activeAudio
                      ? `${activeAudio.name}${analysis ? ` (${formatSyncClock(analysis.durationSec)})` : ''}`
                      : '1 voiceover audio'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <ImageIcon className="w-3 h-3 text-sky-300" />
                    {scan ? `${scan.imageFiles.length} images` : 'images sorted automatically'}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                folderInputRef.current?.click();
              }}
              className="glow-btn px-3 py-1.5 rounded-md bg-teal-500/15 border border-teal-400/35 text-xs font-medium text-teal-200 whitespace-nowrap shrink-0"
            >
              Browse Folder
            </button>
          </div>

          {/* Multiple audio selector if folder contains more than one audio file */}
          {scan && scan.audioFiles.length > 1 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-mono text-slate-400 mr-1">Voiceover:</span>
              {scan.audioFiles.map((audio, idx) => (
                <button
                  key={`${audio.name}-${idx}`}
                  type="button"
                  onClick={() => {
                    setSelectedAudioIdx(idx);
                    void inspectSelectedAudio(audio);
                  }}
                  className={`glow-btn px-2 py-1 rounded text-[11px] font-mono border truncate max-w-[200px] ${
                    idx === selectedAudioIdx
                      ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                      : 'bg-[#121824] border-white/[0.08] text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {audio.name}
                </button>
              ))}
            </div>
          )}

          {/* Sync options strip */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center gap-1 bg-[#121824] border border-white/[0.08] rounded-md p-0.5">
              {(['smart', 'even', 'energy'] as AutoSyncMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    mode === m
                      ? 'bg-teal-600 text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {m === 'smart' ? 'Smart Pauses' : m === 'even' ? 'Equal Split' : 'Energy Match'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setMotionOrder((p) => (p === 'cycle' ? 'shuffle' : 'cycle'))}
              className="glow-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#121824] border border-white/[0.08] text-[11px] text-slate-200 whitespace-nowrap"
              title="Toggle animation variety order across images"
            >
              <Shuffle className="w-3.5 h-3.5 text-teal-300" />
              {motionOrder === 'cycle' ? 'Cycle 12 Motions' : 'Shuffle 12 Motions'}
            </button>

            <button
              type="button"
              onClick={() => setUseTransitions((v) => !v)}
              className={`glow-btn px-2.5 py-1.5 rounded-md border text-[11px] whitespace-nowrap ${
                useTransitions
                  ? 'bg-sky-500/15 border-sky-400/35 text-sky-200'
                  : 'bg-[#121824] border-white/[0.08] text-slate-400'
              }`}
            >
              Transitions: {useTransitions ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={() => setClearExisting((v) => !v)}
              className={`glow-btn px-2.5 py-1.5 rounded-md border text-[11px] whitespace-nowrap ${
                clearExisting
                  ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                  : 'bg-[#121824] border-white/[0.08] text-slate-400'
              }`}
              title={
                clearExisting
                  ? 'Clears timeline and builds fresh from 00:00.0'
                  : `Appends synced voiceover + images at playhead (${formatSyncClock(playheadTime)})`
              }
            >
              {clearExisting ? 'Replace Timeline (0:00)' : `Add at Playhead (${formatSyncClock(playheadTime)})`}
            </button>
          </div>
        </div>

        {/* Terminal Output Window */}
        <div className="flex-1 min-h-[210px] overflow-y-auto studio-scroll bg-[#070a0f] px-4 py-3 font-mono text-[12px] leading-relaxed select-text">
          {logs.length === 0 ? (
            <div className="text-slate-500">Console cleared. Type "help" or select a folder.</div>
          ) : (
            logs.map((line) => (
              <div key={line.id} className="flex items-start gap-2.5">
                <span className="text-slate-600 shrink-0 tabular-nums">[{line.time}]</span>
                <span className={`${toneClass(line.tone)} break-words whitespace-pre-wrap`}>
                  {line.text}
                </span>
              </div>
            ))
          )}
          <div ref={logEndRef} />
        </div>

        {/* Interactive Command Input */}
        <form
          onSubmit={handleSubmitCommand}
          className="flex items-center gap-2 px-4 py-2 bg-[#0b1018] border-t border-white/[0.08] font-mono text-xs"
        >
          <span className="text-teal-400 shrink-0 select-none">hbl-videdit@autosync &gt;</span>
          <input
            ref={cmdInputRef}
            type="text"
            value={cmdText}
            onChange={(e) => setCmdText(e.target.value)}
            disabled={isRunning}
            placeholder='type "help", "open", "scan", or "sync"...'
            className="flex-1 bg-transparent border-0 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-0 py-1"
            spellCheck={false}
          />
          <button
            type="button"
            onClick={() => setLogs([])}
            disabled={isRunning}
            className="glow-btn p-1 rounded text-slate-400 hover:text-slate-100 border border-transparent"
            title="Clear console output"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </form>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#101621] border-t border-white/[0.08]">
          <div className="text-[11px] font-mono text-slate-400 truncate">
            {isAnalyzing
              ? 'Decoding audio waveform...'
              : isRunning
              ? 'Syncing images onto timeline...'
              : analysis && scan
              ? `${scan.imageFiles.length} shots · avg ${(analysis.durationSec / Math.max(1, scan.imageFiles.length)).toFixed(1)}s/image · ${analysis.pauseMarkers.length} pauses`
              : 'Waiting for folder'}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isRunning}
              className="glow-btn px-3 py-1.5 rounded-md bg-white/[0.04] border border-white/[0.1] text-xs font-medium text-slate-200 disabled:opacity-40"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => void handleRunSync()}
              disabled={!canRun}
              className="glow-btn-prism flex items-center gap-1.5 px-4 py-1.5 rounded-md text-xs whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {isRunning || isAnalyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {isRunning ? 'Syncing...' : isAnalyzing ? 'Analyzing...' : 'Run Auto-Sync'}
            </button>
          </div>
        </div>
      </div>

      {missingAudioPopup && (
        <div
          className="fixed inset-0 z-[140] flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4 animate-fc-fade-in"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="hbl-missing-audio-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMissingAudioPopup(null);
          }}
        >
          <div className="w-full max-w-sm rounded-xl border border-rose-400/35 bg-[#111621] shadow-2xl p-5 space-y-4 animate-fc-modal-pop">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-rose-500/15 border border-rose-400/35 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-300" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3
                  id="hbl-missing-audio-title"
                  className="text-sm font-semibold text-slate-100"
                >
                  Audio File Missing
                </h3>
                <p className="text-xs leading-relaxed text-slate-300">
                  No voiceover audio file was found in{' '}
                  <span className="font-medium text-white">"{missingAudioPopup}"</span>. Please
                  include an audio file (.mp3, .wav, .m4a, .aac, .ogg, .flac) and try again.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setMissingAudioPopup(null);
                  folderInputRef.current?.click();
                }}
                className="glow-btn px-3 py-1.5 rounded-md bg-teal-500/15 border border-teal-400/35 text-xs font-medium text-teal-200 whitespace-nowrap"
              >
                Pick Another Folder
              </button>
              <button
                type="button"
                onClick={() => setMissingAudioPopup(null)}
                className="glow-btn px-3.5 py-1.5 rounded-md bg-rose-500/20 border border-rose-400/40 text-xs font-semibold text-rose-100 whitespace-nowrap"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
