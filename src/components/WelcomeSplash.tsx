import React, { useEffect, useRef, useState } from 'react';

interface WelcomeSplashProps {
  onFinish: () => void;
}

const WAVE_BARS = [0.32, 0.62, 0.95, 0.52, 0.88, 0.44, 1.0, 0.6, 0.4, 0.82, 0.5, 0.92, 0.42];
const TIMELINE_CLIPS = [
  { w: 'w-10', delay: '0.72s', tone: 'bg-teal-400/55 border-teal-300/50' },
  { w: 'w-16', delay: '0.84s', tone: 'bg-cyan-400/45 border-cyan-300/45' },
  { w: 'w-12', delay: '0.96s', tone: 'bg-emerald-400/50 border-emerald-300/45' },
  { w: 'w-20', delay: '1.08s', tone: 'bg-sky-400/40 border-sky-300/40' },
];

export const WelcomeSplash: React.FC<WelcomeSplashProps> = ({ onFinish }) => {
  const [isExiting, setIsExiting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phaseLabel, setPhaseLabel] = useState('Welcome to HBL VidEdit');
  const finishedRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);

  const triggerExit = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setProgress(100);
    setPhaseLabel('Studio Ready');
    setIsExiting(true);
    exitTimerRef.current = window.setTimeout(() => {
      onFinish();
    }, 480);
  };

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setProgress(100);
      setPhaseLabel('Studio Ready');
      const quickTimer = window.setTimeout(() => triggerExit(), 700);
      return () => {
        window.clearTimeout(quickTimer);
        if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
      };
    }

    const totalMs = 2700;
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const ratio = Math.min(1, elapsed / totalMs);
      const eased = 1 - Math.pow(1 - ratio, 2.3);
      const pct = Math.round(eased * 100);
      setProgress(pct);

      if (ratio < 0.34) {
        setPhaseLabel('Welcome to HBL VidEdit');
      } else if (ratio < 0.74) {
        setPhaseLabel('Loading Multi-Track Workspace');
      } else {
        setPhaseLabel('Studio Ready');
      }

      if (ratio < 1 && !finishedRef.current) {
        rafId = window.requestAnimationFrame(tick);
      } else if (!finishedRef.current) {
        triggerExit();
      }
    };

    rafId = window.requestAnimationFrame(tick);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
        e.preventDefault();
        triggerExit();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
    };
  }, []);

  return (
    <div
      role="status"
      aria-label="Welcome to HBL VidEdit"
      onClick={triggerExit}
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden bg-[#05070C] select-none cursor-pointer transition-all duration-500 ease-out ${
        isExiting ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      {/* Ambient studio spotlight & drifting precision grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(54% 50% at 50% 45%, rgba(20, 184, 166, 0.18) 0%, rgba(15, 118, 110, 0.065) 42%, rgba(5, 7, 12, 0) 76%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.16] hbl-welcome-grid"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(45, 212, 191, 0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(45, 212, 191, 0.18) 1px, transparent 1px)',
          backgroundSize: '56px 56px',
          maskImage: 'radial-gradient(circle at 50% 46%, black 14%, transparent 72%)',
          WebkitMaskImage: 'radial-gradient(circle at 50% 46%, black 14%, transparent 72%)',
        }}
      />

      {/* Precision cinema viewfinder corner brackets */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-6 sm:inset-10">
        <span className="hbl-corner absolute top-0 left-0 w-7 h-7 border-t border-l border-teal-400/40 rounded-tl-sm" />
        <span className="hbl-corner absolute top-0 right-0 w-7 h-7 border-t border-r border-teal-400/40 rounded-tr-sm" />
        <span className="hbl-corner absolute bottom-0 left-0 w-7 h-7 border-b border-l border-teal-400/40 rounded-bl-sm" />
        <span className="hbl-corner absolute bottom-0 right-0 w-7 h-7 border-b border-r border-teal-400/40 rounded-br-sm" />
      </div>

      {/* Main animated welcome brand centerpiece */}
      <div className="relative z-10 flex flex-col items-center px-6 text-center">
        {/* Stylish Welcome Greeting Eyebrow */}
        <div className="mb-4 text-[11px] sm:text-xs font-medium tracking-[0.34em] uppercase text-teal-300/90 hbl-welcome-greeting">
          Welcome to
        </div>

        {/* Animated logo emblem with dual rotating aperture rings */}
        <div className="relative flex items-center justify-center w-36 h-36 sm:w-40 sm:h-40 mb-6">
          {/* Soft teal studio aura */}
          <div
            aria-hidden="true"
            className="absolute inset-2 rounded-full bg-teal-400/20 blur-2xl hbl-welcome-aura"
          />

          {/* Outer dashed cinema shutter orbit */}
          <svg
            viewBox="0 0 160 160"
            className="absolute inset-0 w-full h-full hbl-welcome-orbit"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="80"
              cy="80"
              r="74"
              stroke="rgba(94, 234, 212, 0.22)"
              strokeWidth="1"
              strokeDasharray="6 10"
            />
          </svg>

          {/* Drawing SVG aperture ring */}
          <svg
            viewBox="0 0 140 140"
            className="absolute inset-2 w-[calc(100%-16px)] h-[calc(100%-16px)] -rotate-90"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="70"
              cy="70"
              r="62"
              stroke="rgba(45, 212, 191, 0.14)"
              strokeWidth="1.25"
            />
            <circle
              cx="70"
              cy="70"
              r="62"
              stroke="url(#hblRingGrad)"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeDasharray="390"
              className="hbl-welcome-ring"
            />
            <defs>
              <linearGradient id="hblRingGrad" x1="0" y1="0" x2="140" y2="140" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#5EEAD4" />
                <stop offset="50%" stopColor="#14B8A6" />
                <stop offset="100%" stopColor="#38BDF8" />
              </linearGradient>
            </defs>
          </svg>

          {/* Custom HBL VidEdit App Icon */}
          <div className="relative w-[88px] h-[88px] sm:w-[98px] sm:h-[98px] rounded-[24px] bg-[#070B12] border border-teal-400/45 shadow-[0_20px_50px_-12px_rgba(20,184,166,0.5),0_0_32px_rgba(56,189,248,0.2)] flex items-center justify-center overflow-hidden hbl-welcome-emblem">
            <img
              src="/app-icon.png"
              alt="HBL VidEdit Logo"
              className="w-full h-full object-cover block"
              draggable={false}
            />
            {/* Diagonal crystal glass sheen sweep */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 hbl-welcome-sheen"
              style={{
                background:
                  'linear-gradient(115deg, transparent 22%, rgba(94, 234, 212, 0.24) 48%, rgba(255, 255, 255, 0.3) 52%, transparent 74%)',
              }}
            />
          </div>
        </div>

        {/* Kinetic App Wordmark */}
        <h1 className="font-display text-4xl sm:text-5xl md:text-[56px] font-bold tracking-tight leading-none flex items-baseline justify-center gap-2.5 sm:gap-3 hbl-welcome-title">
          <span className="text-slate-50 drop-shadow-[0_2px_18px_rgba(255,255,255,0.14)]">
            HBL
          </span>
          <span className="bg-gradient-to-r from-teal-300 via-cyan-300 to-sky-400 bg-clip-text text-transparent drop-shadow-[0_2px_24px_rgba(20,184,166,0.36)]">
            VidEdit
          </span>
        </h1>

        {/* Sweeping laser hairline divider */}
        <div
          aria-hidden="true"
          className="h-[1.5px] w-48 sm:w-64 mt-4 rounded-full bg-gradient-to-r from-transparent via-teal-400/90 to-transparent hbl-welcome-divider"
        />

        {/* Subtitle */}
        <p className="mt-3.5 text-[11px] sm:text-xs font-medium tracking-[0.26em] uppercase text-slate-400 hbl-welcome-subtitle">
          Multi-Track Cinema &amp; Creator Studio
        </p>

        {/* Mini animated timeline strip preview */}
        <div
          aria-hidden="true"
          className="mt-5 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.06] hbl-welcome-bars"
        >
          {TIMELINE_CLIPS.map((clip, idx) => (
            <span
              key={idx}
              className={`h-2 rounded-sm border ${clip.w} ${clip.tone} hbl-welcome-clip`}
              style={{ animationDelay: clip.delay }}
            />
          ))}
        </div>

        {/* Subtle animated audio waveform cadence */}
        <div
          aria-hidden="true"
          className="mt-4 flex items-center justify-center gap-1 h-4 hbl-welcome-bars"
        >
          {WAVE_BARS.map((peak, i) => (
            <span
              key={i}
              className="w-[2.5px] rounded-full bg-gradient-to-t from-teal-600/80 via-teal-400 to-cyan-200 hbl-welcome-wave"
              style={{
                height: `${Math.round(peak * 16)}px`,
                animationDelay: `${i * 0.06}s`,
              }}
            />
          ))}
        </div>
      </div>

      {/* Bottom studio loading beam */}
      <div className="absolute inset-x-0 bottom-8 sm:bottom-11 flex flex-col items-center gap-2.5 px-6 z-10 hbl-welcome-footer">
        <div className="w-60 sm:w-72 h-1.5 rounded-full bg-white/[0.08] border border-white/[0.06] overflow-hidden shadow-inner">
          <div
            className="h-full rounded-full bg-gradient-to-r from-teal-400 via-cyan-400 to-sky-400 shadow-[0_0_16px_rgba(20,184,166,0.8),0_0_24px_rgba(56,189,248,0.35)] transition-[width] duration-100 ease-out"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="flex items-center justify-between w-60 sm:w-72 text-[11px] font-mono text-slate-400">
          <span>{phaseLabel}</span>
          <span className="tabular-nums font-semibold text-teal-300">
            {progress}%
          </span>
        </div>
      </div>

      {/* Discreet Skip button */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          triggerExit();
        }}
        className="absolute bottom-4 right-4 sm:bottom-6 sm:right-8 z-20 px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] transition-colors"
      >
        Skip Intro
      </button>
    </div>
  );
};
