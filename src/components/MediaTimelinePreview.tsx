import React, { useEffect, useMemo, useState } from 'react';
import { MediaAsset, TimelineClip } from '../types/editor';
import {
  renderMotionThumbnailDataUrl,
  renderTitleThumbnailDataUrl,
} from '../utils/compositor';
import {
  getCachedVideoFrame,
  requestVideoFilmstripFrames,
} from '../utils/timelinePreviews';
import { collectCompoundThumbnailUrls } from '../utils/compoundClips';
import { StickerTimelinePreview } from './StickerTimelinePreview';

interface MediaTimelinePreviewProps {
  clip: TimelineClip;
  asset?: MediaAsset;
  assets?: MediaAsset[];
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
  return 0.299 * r + 0.587 * g + 0.114 * b < 55;
}

function getFlipTransform(clip: TimelineClip): string | undefined {
  const sx = clip.flipH ? -1 : 1;
  const sy = clip.flipV ? -1 : 1;
  if (sx === 1 && sy === 1) return undefined;
  return `scale(${sx}, ${sy})`;
}

const VideoFilmstripPreview = React.memo(function VideoFilmstripPreview({
  clip,
  asset,
  widthPx,
}: {
  clip: TimelineClip;
  asset: MediaAsset;
  widthPx: number;
}) {
  const frameCount = useMemo(() => {
    if (widthPx < 78) return 1;
    // Roughly 64px per filmstrip frame tile, capped at 10 frames per clip for fast decode
    return Math.min(10, Math.max(2, Math.round(widthPx / 64)));
  }, [widthPx]);

  const sampleTimes = useMemo(() => {
    const start = Math.max(0, clip.sourceOffset ?? 0);
    const speed = Math.max(0.1, clip.speed ?? 1);
    const span = Math.max(0.1, clip.duration * speed);
    if (frameCount <= 1) {
      return [start + Math.min(0.25, span * 0.25)];
    }
    const out: number[] = [];
    for (let i = 0; i < frameCount; i++) {
      const frac = i / frameCount + 0.5 / frameCount;
      out.push(start + span * frac);
    }
    return out;
  }, [clip.sourceOffset, clip.duration, clip.speed, frameCount]);

  const [, setTick] = useState(0);

  useEffect(() => {
    if (!asset.url) return;
    const cancel = requestVideoFilmstripFrames(asset.id, asset.url, sampleTimes, () => {
      setTick((n) => n + 1);
    });
    return cancel;
  }, [asset.id, asset.url, sampleTimes]);

  const flipStyle = getFlipTransform(clip);
  const fallbackThumb = asset.thumbnailUrl || undefined;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-x-0 bottom-0 top-[4px] bg-[#07131E] flex items-stretch gap-[1px] overflow-hidden"
    >
      {sampleTimes.map((t, idx) => {
        const src = getCachedVideoFrame(asset.id, t) || fallbackThumb;
        return (
          <div key={idx} className="relative flex-1 min-w-0 h-full overflow-hidden bg-[#0B1928]">
            {src && (
              <img
                src={src}
                alt=""
                draggable={false}
                style={flipStyle ? { transform: flipStyle } : undefined}
                className="w-full h-full object-cover block"
              />
            )}
          </div>
        );
      })}
    </div>
  );
});

const TitleTimelinePreview = React.memo(function TitleTimelinePreview({
  clip,
  widthPx,
  fontRevision = 0,
}: {
  clip: TimelineClip;
  widthPx: number;
  fontRevision?: number;
}) {
  const tc = clip.textConfig;
  const dataUrl = useMemo(
    () => renderTitleThumbnailDataUrl(clip, fontRevision),
    [
      clip.textConfig?.text,
      clip.textConfig?.fontFamily,
      clip.textConfig?.fontWeight,
      clip.textConfig?.color,
      clip.textConfig?.hasScrim,
      clip.textConfig?.scrimOpacity,
      clip.textConfig?.animation,
      clip.textConfig?.lowerThirdVariant,
      clip.textConfig?.socialPlatform,
      clip.textConfig?.lowerThirdBadgeIcon,
      clip.textConfig?.lowerThirdPrimaryColor,
      clip.textConfig?.lowerThirdAccentColor,
      clip.glowColor,
      clip.glowIntensity,
      fontRevision,
    ]
  );

  if (!tc || !dataUrl) return null;

  const isSocialLt = Boolean(tc.lowerThirdVariant);
  const useLightStage = !isSocialLt && !tc.hasScrim && isDarkHex(tc.color);
  const stageBgClass = useLightStage ? 'bg-[#E2E8F0]' : 'bg-[#130D24]';
  const estTileWidth = isSocialLt ? 175 : 130;
  const repeatCount =
    widthPx >= estTileWidth * 2.15
      ? Math.min(8, Math.floor(widthPx / (estTileWidth + 20)))
      : 1;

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
          className="h-[82%] w-auto max-w-full object-contain shrink-0 block"
        />
      ))}
    </div>
  );
});

const MotionTimelinePreview = React.memo(function MotionTimelinePreview({
  clip,
  asset,
}: {
  clip: TimelineClip;
  asset: MediaAsset;
}) {
  const dataUrl = useMemo(
    () => renderMotionThumbnailDataUrl(asset, clip),
    [asset.id, asset.motionVariant, clip.filterPreset, clip.brightness, clip.contrast]
  );

  if (!dataUrl) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-x-0 bottom-0 top-[4px] bg-[#121036] bg-repeat-x bg-center overflow-hidden"
      style={{
        backgroundImage: `url(${dataUrl})`,
        backgroundSize: 'auto 100%',
      }}
    />
  );
});

/**
 * Renders the crisp real visual view of ANY clip type directly inside its timeline track bar:
 * Stickers, Images, Video filmstrips, Motion backdrops, Titles/Lower Thirds, and Captions.
 * Keeps solid flat colored framing (no glow, no gradient).
 */
export const MediaTimelinePreview = React.memo(function MediaTimelinePreview({
  clip,
  asset,
  assets,
  widthPx,
  fontRevision = 0,
}: MediaTimelinePreviewProps) {
  if (clip.isCompound && clip.compoundChildren && clip.compoundChildren.length > 0) {
    const thumbs = collectCompoundThumbnailUrls(clip.compoundChildren, assets ?? [], 6);
    if (thumbs.length === 0) return null;
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-x-0 bottom-0 top-[4px] bg-[#2D1804] flex items-stretch overflow-hidden gap-[1px]"
      >
        {thumbs.map((url, idx) => (
          <img
            key={`${idx}-${url.slice(0, 24)}`}
            src={url}
            alt=""
            className="h-full flex-1 min-w-0 object-cover opacity-85"
          />
        ))}
      </div>
    );
  }

  if (clip.stickerConfig) {
    return <StickerTimelinePreview clip={clip} widthPx={widthPx} fontRevision={fontRevision} />;
  }

  if (clip.textConfig?.isCaption) {
    const captionColor = clip.textConfig.captionHighlightColor || clip.textConfig.color || '#FFFFFF';
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-x-0 bottom-0 top-[4px] bg-[#071D26] flex items-center px-2 overflow-hidden"
      >
        <span
          className="text-[11px] font-semibold tracking-tight truncate w-full"
          style={{ color: captionColor }}
        >
          {clip.textConfig.text || clip.name}
        </span>
      </div>
    );
  }

  if (clip.textConfig) {
    return <TitleTimelinePreview clip={clip} widthPx={widthPx} fontRevision={fontRevision} />;
  }

  if (asset?.type === 'image') {
    const src = asset.thumbnailUrl || asset.url;
    if (!src) return null;
    const flipStyle = getFlipTransform(clip);
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-x-0 bottom-0 top-[4px] bg-[#1A1206] overflow-hidden"
      >
        <div
          className="w-full h-full bg-repeat-x bg-center"
          style={{
            backgroundImage: `url(${src})`,
            backgroundSize: 'auto 100%',
            transform: flipStyle,
          }}
        />
      </div>
    );
  }

  if (asset?.type === 'video') {
    return <VideoFilmstripPreview clip={clip} asset={asset} widthPx={widthPx} />;
  }

  if (asset?.type === 'motion') {
    return <MotionTimelinePreview clip={clip} asset={asset} />;
  }

  return null;
});
