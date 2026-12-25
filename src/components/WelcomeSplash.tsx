import React, { useEffect, useRef, useState } from 'react';

interface WelcomeSplashProps {
  onFinish: () => void;
}

const WAVE_BARS = [0.35, 0.65, 1.0, 0.55, 0.85, 0.45, 0.92, 0.6, 0.38, 0.78, 0.5, 0.95, 0.42];

export const WelcomeSplash: React.FC<WelcomeSplashProps> = ({ onFinish }) => {
  const [isExiting, setIsExiting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phaseLabel, setPhaseLabel] = useState('Initializing Studio');
  const finishedRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);

  const triggerExit = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setProgress(100);
    setPhaseLabel('Ready');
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
      setPhaseLabel('Ready');
      const quickTimer = window.setTimeout(() => triggerExit(), 700);
      return () => {
        window.clearTimeout(quickTimer);
        if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
      };
    }

    const totalMs = 2450;
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const ratio = Math.min(1, elapsed / totalMs);
      // Smooth ease-out cubic feel for progress beam
      const eased = 1 - Math.pow(1 - ratio, 2.2);
      const pct = Math.round(eased * 100);
      setProgress(pct);

      if (ratio < 0.38) {
        setPhaseLabel('Initializing Studio');
      } else if (ratio < 0.78) {
        setPhaseLabel('Preparing Render Engine');
      } else {
        setPhaseLabel('Ready');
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
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden bg-[#07090E] select-none cursor-pointer transition-all duration-500 ease-out ${
        isExiting ? 'opacity-0 scale-[1.035] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      {/* Ambient studio spotlight & drifting film grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(52% 48% at 50% 46%, rgba(20, 184, 166, 0.16) 0%, rgba(15, 118, 110, 0.06) 42%, rgba(7, 9, 14, 0) 76%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.18] hbl-welcome-grid"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(45, 212, 191, 0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(45, 212, 191, 0.18) 1px, transparent 1px)',
          backgroundSize: '56px 56px',
          maskImage: 'radial-gradient(circle at 50% 48%, black 12%, transparent 72%)',
          WebkitMaskImage: 'radial-gradient(circle at 50% 48%, black 12%, transparent 72%)',
        }}
      />

      {/* Precision cinema viewfinder corner ticks */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-6 sm:inset-10">
        <span className="hbl-corner absolute top-0 left-0 w-7 h-7 border-t border-l border-teal-400/35 rounded-tl-sm" />
        <span className="hbl-corner absolute top-0 right-0 w-7 h-7 border-t border-r border-teal-400/35 rounded-tr-sm" />
        <span className="hbl-corner absolute bottom-0 left-0 w-7 h-7 border-b border-l border-teal-400/35 rounded-bl-sm" />
        <span className="hbl-corner absolute bottom-0 right-0 w-7 h-7 border-b border-r border-teal-400/35 rounded-br-sm" />
      </div>

      {/* Main animated brand lockup */}
      <div className="relative z-10 flex flex-col items-center px-6">
        {/* Animated emblem with precision aperture ring */}
        <div className="relative flex items-center justify-center w-32 h-32 sm:w-36 sm:h-36 mb-7">
          {/* Soft outer aura */}
          <div
            aria-hidden="true"
            className="absolute inset-1 rounded-full bg-teal-400/15 blur-2xl hbl-welcome-aura"
          />

          {/* Drawing SVG aperture ring */}
          <svg
            viewBox="0 0 140 140"
            className="absolute inset-0 w-full h-full -rotate-90"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="70"
              cy="70"
              r="62"
              stroke="rgba(45, 212, 191, 0.14)"
              strokeWidth="1.2"
            />
            <circle
              cx="70"
              cy="70"
              r="62"
              stroke="url(#hblRingGrad)"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeDasharray="390"
              className="hbl-welcome-ring"
            />
            <defs>
              <linearGradient id="hblRingGrad" x1="0" y1="0" x2="140" y2="140" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#5EEAD4" />
                <stop offset="55%" stopColor="#14B8A6" />
                <stop offset="100%" stopColor="#0F766E" />
              </linearGradient>
            </defs>
          </svg>

          {/* Emblem squircle */}
          <div className="relative w-20 h-20 sm:w-[88px] sm:h-[88px] rounded-[24px] bg-gradient-to-br from-[#12262A] via-[#0E1820] to-[#0A1016] border border-teal-400/45 shadow-[0_18px_48px_-12px_rgba(20,184,166,0.5),inset_0_1px_0_rgba(255,255,255,0.18)] flex items-center justify-center overflow-hidden hbl-welcome-emblem">
            {/* Diagonal glass sheen sweep */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 hbl-welcome-sheen"
              style={{
                background:
                  'linear-gradient(115deg, transparent 22%, rgba(94, 234, 212, 0.28) 48%, rgba(255, 255, 255, 0.24) 52%, transparent 74%)',
              }}
            />
            <svg viewBox="0 0 24 24" className="relative w-11 h-11 sm:w-12 sm:h-12" fill="none" aria-hidden="true">
              <path
                d="M4.2 6.2V17.8M4.2 12H11.6M11.6 6.2V17.8"
                stroke="#2DD4BF"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="hbl-welcome-mark-h"
              />
              <path
                d="M15.4 7.3L20.8 12L15.4 16.7V7.3Z"
                fill="#F8FAFC"
                className="hbl-welcome-mark-play"
              />
            </svg>
          </div>
        </div>

        {/* Kinetic App Wordmark */}
        <h1 className="font-display text-4xl sm:text-5xl md:text-[54px] font-bold tracking-tight leading-none flex items-baseline gap-2.5 sm:gap-3 hbl-welcome-title">
          <span className="text-slate-50 drop-shadow-[0_2px_18px_rgba(255,255,255,0.14)]">
            HBL
          </span>
          <span className="bg-gradient-to-r from-teal-300 via-teal-400 to-cyan-300 bg-clip-text text-transparent drop-shadow-[0_2px_24px_rgba(20,184,166,0.35)]">
            VidEdit
          </span>
        </h1>

        {/* Sweeping laser hairline divider */}
        <div
          aria-hidden="true"
          className="h-[1.5px] w-44 sm:w-56 mt-4 rounded-full bg-gradient-to-r from-transparent via-teal-400/80 to-transparent hbl-welcome-divider"
        />

        {/* Subtitle */}
        <p className="mt-3.5 text-[11px] sm:text-xs font-medium tracking-[0.28em] uppercase text-slate-400 hbl-welcome-subtitle">
          Professional Video Studio
        </p>

        {/* Subtle animated timeline audio-wave bars */}
        <div
          aria-hidden="true"
          className="mt-6 flex items-center justify-center gap-1 h-5 hbl-welcome-bars"
        >
          {WAVE_BARS.map((peak, i) => (
            <span
              key={i}
              className="w-[3px] rounded-full bg-gradient-to-t from-teal-600/50 via-teal-400 to-teal-200 hbl-welcome-wave"
              style={{
                height: `${Math.round(peak * 18)}px`,
                animationDelay: `${i * 0.065}s`,
              }}
            />
          ))}
        </div>
      </div>

      {/* Bottom studio loading beam */}
      <div className="absolute inset-x-0 bottom-8 sm:bottom-12 flex flex-col items-center gap-2.5 px-6 z-10 hbl-welcome-footer">
        <div className="w-52 sm:w-64 h-[3px] rounded-full bg-white/[0.08] overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-teal-600 via-teal-400 to-cyan-300 shadow-[0_0_12px_rgba(45,212,191,0.75)] transition-[width] duration-100 ease-out"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="flex items-center justify-between w-52 sm:w-64 text-[10.5px] font-mono text-slate-500">
          <span>{phaseLabel}</span>
          <span className="tabular-nums text-teal-400/90">{progress}%</span>
        </div>
      </div>

      {/* Discreet Skip button */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          triggerExit();
        }}
        className="absolute bottom-4 right-4 sm:bottom-6 sm:right-8 z-20 px-3 py-1 rounded-full text-[11px] font-medium text-slate-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] transition-colors"
      >
        Skip
      </button>
    </div>
  );
};
