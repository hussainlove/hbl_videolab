import React from 'react';

interface BrandWordmarkProps {
  size?: 'sm' | 'md' | 'lg';
}

export const BrandWordmark: React.FC<BrandWordmarkProps> = ({ size = 'md' }) => {
  const isLarge = size === 'lg';
  const isSmall = size === 'sm';

  return (
    <span
      className="inline-flex items-center gap-2 select-none whitespace-nowrap shrink-0"
      aria-label="HBL VidEdit"
    >
      <span
        className={`relative inline-flex items-center justify-center rounded-lg overflow-hidden shrink-0 border border-teal-400/35 shadow-[0_0_14px_rgba(20,184,166,0.28)] ${
          isLarge ? 'w-8 h-8 rounded-[10px]' : isSmall ? 'w-6 h-6 rounded-md' : 'w-7 h-7 rounded-lg'
        }`}
      >
        <img
          src="/app-icon.png"
          alt="HBL VidEdit"
          className="w-full h-full object-cover block"
          draggable={false}
        />
      </span>

      <span className="inline-flex items-baseline gap-1 leading-none">
        <span
          className={`font-display font-bold tracking-tight text-slate-50 ${
            isLarge ? 'text-lg' : isSmall ? 'text-sm' : 'text-[15px]'
          }`}
        >
          HBL
        </span>
        <span
          className={`font-semibold tracking-tight bg-gradient-to-r from-teal-300 via-cyan-300 to-sky-400 bg-clip-text text-transparent ${
            isLarge ? 'text-lg' : isSmall ? 'text-sm' : 'text-[15px]'
          }`}
        >
          VidEdit
        </span>
      </span>
    </span>
  );
};
