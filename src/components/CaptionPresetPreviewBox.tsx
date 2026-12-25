import React from 'react';
import { CaptionStyleInfo } from '../types/editor';

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '').trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(9, 11, 16, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface CaptionPresetPreviewBoxProps {
  preset: CaptionStyleInfo;
  compact?: boolean;
}

export const CaptionPresetPreviewBox: React.FC<CaptionPresetPreviewBoxProps> = React.memo(
  ({ preset, compact = false }) => {
    const words =
      preset.lineMode === 'word-by-word'
        ? ['POWER']
        : preset.id.includes('urdu')
        ? ['آج', 'کی', 'بات']
        : ['Speak', 'LIVE', 'Bold'];

    const isRtl = preset.id.includes('urdu');
    const outlineBlur =
      preset.outlineWidth > 0
        ? `0 0 ${Math.max(1, Math.min(3, preset.outlineWidth * 0.45))}px ${preset.outlineColor}, 1px 1px 0 ${preset.outlineColor}, -1px -1px 0 ${preset.outlineColor}, 1px -1px 0 ${preset.outlineColor}, -1px 1px 0 ${preset.outlineColor}`
        : '0 1px 3px rgba(0, 0, 0, 0.75)';

    const scrimBg = preset.hasScrim
      ? hexToRgba(preset.bgColor || '#090B10', Math.max(0.28, Math.min(0.95, preset.scrimOpacity / 100)))
      : 'transparent';

    return (
      <div
        className={`relative w-full ${
          compact ? 'h-9' : 'h-11'
        } rounded-md overflow-hidden border border-white/[0.08] flex items-center justify-center px-1.5 select-none`}
        style={{
          background:
            'radial-gradient(circle at 50% 30%, rgba(56, 189, 248, 0.14), rgba(7, 9, 15, 0.96) 78%)',
        }}
      >
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          className="inline-flex items-center justify-center gap-1 max-w-full whitespace-nowrap rounded px-2 py-0.5 leading-none"
          style={{
            fontFamily: `"${preset.fontFamily}", "Plus Jakarta Sans", sans-serif`,
            fontWeight: preset.fontWeight,
            fontSize: compact ? '10.5px' : '11.5px',
            backgroundColor: scrimBg,
            textTransform: preset.uppercase ? 'uppercase' : 'none',
            letterSpacing: preset.uppercase ? '0.03em' : 'normal',
          }}
        >
          {words.map((word, idx) => {
            const isMiddleOrSingle = words.length === 1 || idx === 1;
            const isSpokenProgressive = idx <= 1;

            let wordColor = preset.color;
            let wordBg = 'transparent';
            let wordBorderBottom = 'none';
            let wordShadow = outlineBlur;
            let wordScale = 'scale(1)';
            let wordPad = '0';

            if (preset.activeMode === 'word-color' && isMiddleOrSingle) {
              wordColor = preset.highlightColor;
            } else if (preset.activeMode === 'progressive-fill') {
              wordColor = isSpokenProgressive ? preset.highlightColor : preset.color;
            } else if (preset.activeMode === 'underline-bar' && isMiddleOrSingle) {
              wordColor = preset.highlightColor;
              wordBorderBottom = `2px solid ${preset.highlightColor}`;
            } else if (
              (preset.activeMode === 'active-box' || preset.activeMode === 'active-box-scale') &&
              isMiddleOrSingle
            ) {
              wordColor = preset.highlightColor || '#FFFFFF';
              wordBg = preset.activeBoxColor || preset.highlightColor || '#0EA5E9';
              wordPad = compact ? '1px 4px' : '1.5px 5px';
              wordShadow =
                preset.id === 'neon-karaoke'
                  ? `0 0 8px ${wordBg}`
                  : '0 1px 2px rgba(0,0,0,0.45)';
              if (preset.activeMode === 'active-box-scale') {
                wordScale = 'scale(1.09)';
              }
            }

            return (
              <span
                key={`${word}-${idx}`}
                className="inline-block leading-tight transition-transform"
                style={{
                  color: wordColor,
                  backgroundColor: wordBg,
                  borderBottom: wordBorderBottom,
                  borderRadius:
                    wordBg !== 'transparent'
                      ? `${Math.min(8, Math.max(2, Math.round(preset.activeBoxRadius * 0.45)))}px`
                      : undefined,
                  padding: wordPad,
                  textShadow: wordBg !== 'transparent' ? 'none' : wordShadow,
                  boxShadow: wordBg !== 'transparent' ? wordShadow : undefined,
                  transform: wordScale,
                }}
              >
                {word}
              </span>
            );
          })}
        </div>
      </div>
    );
  }
);
CaptionPresetPreviewBox.displayName = 'CaptionPresetPreviewBox';
