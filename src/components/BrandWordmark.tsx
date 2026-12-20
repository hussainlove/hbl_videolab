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
      aria-label="HBL videolab"
    >
      <span
        className={`relative inline-flex items-center justify-center rounded-lg bg-teal-500/15 border border-teal-400/35 shrink-0 ${
          isLarge ? 'w-8 h-8' : isSmall ? 'w-6 h-6' : 'w-7 h-7'
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          className={`${isLarge ? 'w-4 h-4' : 'w-3.5 h-3.5'}`}
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4.5 6.5V17.5M4.5 12H11.5M11.5 6.5V17.5"
            stroke="#2DD4BF"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M15.5 7.5L20.5 12L15.5 16.5V7.5Z"
            fill="#F8FAFC"
          />
        </svg>
      </span>

      <span className="inline-flex items-baseline gap-1.5 leading-none">
        <span
          className={`font-display font-bold tracking-tight text-slate-50 ${
            isLarge ? 'text-lg' : isSmall ? 'text-sm' : 'text-[15px]'
          }`}
        >
          HBL
        </span>
        <span
          className={`font-medium tracking-wide text-teal-400 ${
            isLarge ? 'text-base' : isSmall ? 'text-xs' : 'text-[13px]'
          }`}
        >
          videolab
        </span>
      </span>
    </span>
  );
};
