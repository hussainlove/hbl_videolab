import React, { useMemo } from 'react';
import { TimelineClip } from '../types/editor';
import { renderStickerThumbnailDataUrl } from '../utils/compositor';

interface StickerTimelinePreviewProps {
  clip: TimelineClip;
  widthPx: number;
  fontRevision?: number;
}

function isDarkHex(hex?: string): boolean {
  if (!hex || typeof hex !== 'string') return false;
  const cleaned = hex.trim().replace(/^#/, '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  // Relative perceptual luminance (0..255)
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum < 52;
}

/**
 * Displays the real rendered sticker (pixel-accurate via compositor) directly
 * inside the timeline track clip bar with crisp solid-color framing (no glow/gradient).
 */
export const StickerTimelinePreview = React.memo(function StickerTimelinePreview({
  clip,
  widthPx,
  fontRevision = 0,
}: StickerTimelinePreviewProps) {
  const sc = clip.stickerConfig;

  const dataUrl = useMemo(
    () => renderStickerThumbnailDataUrl(clip, fontRevision),
    [
      clip.stickerConfig?.stickerId,
      clip.stickerConfig?.kind,
      clip.stickerConfig?.label,
      clip.stickerConfig?.emoji,
      clip.stickerConfig?.category,
      clip.stickerConfig?.waveStyle,
      clip.stickerConfig?.subscribeVariant,
      clip.stickerConfig?.socialPlatform,
      clip.stickerConfig?.lowerThirdVariant,
      clip.stickerConfig?.primaryColor,
      clip.stickerConfig?.accentColor,
      clip.stickerConfig?.textColor,
      clip.stickerConfig?.showBadgeBg,
      clip.stickerConfig?.size,
      clip.glowColor,
      clip.glowIntensity,
      clip.flipH,
      clip.flipV,
      fontRevision,
    ]
  );

  if (!sc || !dataUrl) return null;

  // Choose a high-contrast solid backdrop so dark transparent stickers stay legible too.
  const useLightStage =
    !sc.showBadgeBg &&
    sc.kind !== 'social-lower-third' &&
    sc.kind !== 'subscribe-btn' &&
    isDarkHex(sc.primaryColor) &&
    isDarkHex(sc.textColor);

  const stageBgClass = useLightStage ? 'bg-[#E2E8F0]' : 'bg-[#190D21]';

  // For wide clips, tile clean spaced copies of the real sticker along the track
  // just like video filmstrip frames; for normal/narrow clips, show one centered sharp view.
  const estTileWidth = sc.kind === 'social-lower-third' || sc.kind === 'subscribe-btn' ? 155 : sc.kind === 'audio-wave' ? 120 : 68;
  const repeatCount = widthPx >= estTileWidth * 2.1 ? Math.min(10, Math.floor(widthPx / (estTileWidth + 18))) : 1;

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none select-none absolute inset-x-0 bottom-0 top-[4px] ${stageBgClass} flex items-center ${
        repeatCount > 1 ? 'justify-evenly px-3 gap-3' : 'justify-center px-1.5'
      } overflow-hidden`}
    >
      {Array.from({ length: repeatCount }).map((_, idx) => (
        <img
          key={idx}
          src={dataUrl}
          alt=""
          draggable={false}
          className="h-[88%] w-auto max-w-full object-contain shrink-0 block"
        />
      ))}
    </div>
  );
});
