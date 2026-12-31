import React, { useEffect, useMemo, useRef } from 'react';
import {
  ASPECT_RATIO_DIMENSIONS,
  AspectRatio,
  buildPanZoomClipPatch,
  buildVisualEffectClipPatch,
  FRAME_PRESETS,
  isVisualPayloadClip,
  MediaAsset,
  SourcePreviewItem,
  TimelineClip,
} from '../types/editor';
import {
  createDefaultClipProps,
  createStickerClip,
  createTitleClip,
} from '../data/sampleProject';
import { LoadedMediaMap, renderFrameToContext } from '../utils/compositor';

interface RealItemPreviewCanvasProps {
  item: SourcePreviewItem;
  aspectRatio: AspectRatio;
  timelineClips: TimelineClip[];
  timelineAssets: MediaAsset[];
  mediaMap: LoadedMediaMap;
  currentTime: number;
  fontRevision?: number;
}

const PREVIEW_MOTION_ASSET_A: MediaAsset = {
  id: '__preview_motion_a__',
  name: 'Preview Backdrop A',
  type: 'motion',
  url: 'motion://amber-horizon',
  motionVariant: 'amber-horizon',
  duration: 10,
  width: 1280,
  height: 720,
};

const PREVIEW_MOTION_ASSET_B: MediaAsset = {
  id: '__preview_motion_b__',
  name: 'Preview Backdrop B',
  type: 'motion',
  url: 'motion://slate-sweep',
  motionVariant: 'slate-sweep',
  duration: 10,
  width: 1280,
  height: 720,
};

const PREVIEW_MOTION_ASSET_C: MediaAsset = {
  id: '__preview_motion_c__',
  name: 'Preview Backdrop C',
  type: 'motion',
  url: 'motion://kinetic-grid',
  motionVariant: 'kinetic-grid',
  duration: 10,
  width: 1280,
  height: 720,
};

function findActiveVisualBase(
  timelineClips: TimelineClip[],
  timelineAssets: MediaAsset[],
  mediaMap: LoadedMediaMap,
  currentTime: number
): { asset: MediaAsset; sourceOffset: number } | null {
  const candidates = timelineClips
    .filter(
      (c) =>
        isVisualPayloadClip(c) &&
        currentTime >= c.startTime &&
        currentTime <= c.startTime + c.duration
    )
    .sort((a, b) => b.startTime - a.startTime);

  for (const clip of candidates) {
    const asset = timelineAssets.find((a) => a.id === clip.assetId);
    if (!asset) continue;
    if (asset.type === 'motion') {
      return { asset, sourceOffset: 0 };
    }
    const el = mediaMap.get(asset.id);
    if (!el) continue;
    if (el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0) {
      return { asset, sourceOffset: 0 };
    }
    if (el instanceof HTMLVideoElement && el.readyState >= 2) {
      const localT = Math.max(0, currentTime - clip.startTime);
      const offset = Math.max(0, (clip.sourceOffset ?? 0) + localT * (clip.speed ?? 1));
      return { asset, sourceOffset: offset };
    }
  }
  return null;
}

export function RealItemPreviewCanvas({
  item,
  aspectRatio,
  timelineClips,
  timelineAssets,
  mediaMap,
  currentTime,
  fontRevision = 0,
}: RealItemPreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dims = ASPECT_RATIO_DIMENSIONS[aspectRatio];

  const previewScale = useMemo(() => {
    const maxW = 960;
    const maxH = 540;
    return Math.min(1, maxW / Math.max(1, dims.width), maxH / Math.max(1, dims.height));
  }, [dims.width, dims.height]);

  const canvasW = Math.max(320, Math.round((dims.width * previewScale) / 2) * 2);
  const canvasH = Math.max(180, Math.round((dims.height * previewScale) / 2) * 2);

  const scene = useMemo(() => {
    const activeBase = findActiveVisualBase(timelineClips, timelineAssets, mediaMap, currentTime);
    const baseAsset = activeBase?.asset ?? PREVIEW_MOTION_ASSET_A;
    const baseOffset = activeBase?.sourceOffset ?? 0;

    if (item.kind === 'asset' && item.asset.type === 'motion') {
      const dur = Math.max(4, item.asset.duration || 6);
      const clip = createDefaultClipProps(item.asset, 'V1', 0, dur);
      return {
        clips: [clip],
        assets: [item.asset],
        loopDuration: dur,
        clearTransparent: false,
      };
    }

    if (item.kind === 'title') {
      const isSocialLt = Boolean(
        item.config.lowerThirdVariant &&
          (item.config.socialPlatform || item.config.lowerThirdBadgeIcon)
      );
      const dur = isSocialLt ? 4.5 : 4.6;
      const clip = createTitleClip(
        item.name,
        0,
        dur,
        { ...item.config },
        0,
        isSocialLt ? 22 : 0,
        'T1'
      );
      return {
        clips: [clip],
        assets: [] as MediaAsset[],
        loopDuration: dur,
        clearTransparent: false,
      };
    }

    if (item.kind === 'sticker') {
      const p = item.preset;
      const dur = p.kind === 'social-lower-third' ? 4.5 : 6;
      const omitLabel =
        p.id === 'wave-mp3-2' ||
        p.id === 'wave-pure-clean' ||
        p.id === 'wave-white-mic' ||
        p.kind === 'social-lower-third';
      const omitEmoji =
        p.id === 'wave-pure-clean' ||
        p.id === 'wave-white-mic' ||
        p.kind === 'social-lower-third';
      const clip = createStickerClip(
        p.label,
        0,
        dur,
        {
          stickerId: p.id,
          label: omitLabel ? '' : p.label,
          emoji: omitEmoji ? '' : p.emoji,
          kind: p.kind,
          waveStyle: p.waveStyle,
          subscribeVariant: p.subscribeVariant,
          socialPlatform: p.socialPlatform,
          lowerThirdVariant: p.lowerThirdVariant,
          category: p.category,
          primaryColor: p.primaryColor,
          accentColor: p.accentColor,
          textColor: p.textColor,
          showBadgeBg: p.showBadgeBg ?? true,
          size: p.defaultSize ?? 120,
        },
        0,
        p.kind === 'social-lower-third' ? 22 : 0,
        p.defaultCombo ?? 'none',
        'T1'
      );
      return {
        clips: [clip],
        assets: [] as MediaAsset[],
        loopDuration: dur,
        clearTransparent: false,
      };
    }

    if (item.kind === 'fx') {
      const dur = 6;
      const baseClip: TimelineClip = {
        ...createDefaultClipProps(baseAsset, 'V1', 0, dur),
        sourceOffset: baseOffset,
        fadeIn: 0,
        fadeOut: 0,
      };
      const patchedClip: TimelineClip = {
        ...baseClip,
        ...buildVisualEffectClipPatch(item.fx.id, baseClip),
      };
      return {
        clips: [patchedClip],
        assets: [baseAsset],
        loopDuration: dur,
        clearTransparent: false,
      };
    }

    if (item.kind === 'frame') {
      const dur = 6;
      const info = FRAME_PRESETS.find((f) => f.id === item.frame.id);
      const baseClip: TimelineClip = {
        ...createDefaultClipProps(baseAsset, 'V1', 0, dur),
        sourceOffset: baseOffset,
        fadeIn: 0,
        fadeOut: 0,
        framePreset: item.frame.id,
        frameColor: info?.defaultColor ?? '#38BDF8',
        frameThickness: 50,
      };
      return {
        clips: [baseClip],
        assets: [baseAsset],
        loopDuration: dur,
        clearTransparent: false,
      };
    }

    if (item.kind === 'mask') {
      const dur = 6;
      const maskAsset = activeBase?.asset ?? PREVIEW_MOTION_ASSET_C;
      const clip: TimelineClip = {
        ...createDefaultClipProps(maskAsset, 'V1', 0, dur),
        sourceOffset: activeBase ? baseOffset : 0,
        fadeIn: 0,
        fadeOut: 0,
        maskShape: item.mask.id,
        maskCenterX: 0,
        maskCenterY: 0,
        maskWidth: 68,
        maskHeight: 68,
        maskFeather: 4,
      };
      return {
        clips: [clip],
        assets: [maskAsset],
        loopDuration: dur,
        clearTransparent: true,
      };
    }

    if (item.kind === 'animation') {
      const anim = item.animation;
      const dur = anim.category === 'Combo' ? 3.2 : 2.2;
      const animDur = Math.max(0.35, Math.min(1.4, anim.defaultDuration || 0.65));
      const baseClip: TimelineClip = {
        ...createDefaultClipProps(baseAsset, 'V1', 0, dur),
        sourceOffset: baseOffset,
        fadeIn: 0,
        fadeOut: 0,
        scale: 78,
        animationIn: anim.category === 'In' ? anim.id : 'none',
        animationInDuration: animDur,
        animationOut: anim.category === 'Out' ? anim.id : 'none',
        animationOutDuration: animDur,
        animationCombo: anim.category === 'Combo' ? anim.id : 'none',
        animationIntensity: 75,
        ...(anim.category === 'Combo' && anim.id === 'pan-zoom'
          ? buildPanZoomClipPatch({
              ...createDefaultClipProps(baseAsset, 'V1', 0, dur),
              scale: 100,
            })
          : {}),
      };
      return {
        clips: [baseClip],
        assets: [baseAsset],
        loopDuration: dur,
        clearTransparent: false,
      };
    }

    if (item.kind === 'transition') {
      const transDur = Math.max(0.35, Math.min(1.8, item.transition.defaultDuration || 0.7));
      const segA = 1.6;
      const segB = 2.0;
      const assetA = activeBase?.asset ?? PREVIEW_MOTION_ASSET_B;
      const assetB =
        activeBase?.asset.id === PREVIEW_MOTION_ASSET_A.id
          ? PREVIEW_MOTION_ASSET_C
          : PREVIEW_MOTION_ASSET_A;
      const clipA: TimelineClip = {
        ...createDefaultClipProps(assetA, 'V1', 0, segA),
        sourceOffset: activeBase ? baseOffset : 0,
        fadeIn: 0,
        fadeOut: 0,
      };
      const clipB: TimelineClip = {
        ...createDefaultClipProps(assetB, 'V1', segA, segB),
        fadeIn: 0,
        fadeOut: 0,
        transitionIn: item.transition.id,
        transitionInDuration: transDur,
      };
      return {
        clips: [clipA, clipB],
        assets: [assetA, assetB],
        loopDuration: segA + segB,
        clearTransparent: false,
      };
    }

    return null;
  }, [item, timelineClips, timelineAssets, mediaMap, currentTime]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !scene) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const startedAt = performance.now();
    let lastPaintAt = -100;

    const paint = (now: number) => {
      if (now - lastPaintAt >= 32) {
        lastPaintAt = now;
        const elapsedSec = Math.max(0, (now - startedAt) / 1000);
        const loopTime = elapsedSec % Math.max(0.5, scene.loopDuration);

        if (scene.clearTransparent) {
          ctx.clearRect(0, 0, canvasW, canvasH);
        } else {
          ctx.fillStyle = '#05070C';
          ctx.fillRect(0, 0, canvasW, canvasH);
        }

        try {
          renderFrameToContext(ctx, canvasW, canvasH, loopTime, scene.clips, scene.assets, mediaMap, {
            hideSelectionOutline: true,
            livePlayback: true,
          });
        } catch {
          // keep canvas clean on any transient load race
        }
      }
      rafId = window.requestAnimationFrame(paint);
    };

    rafId = window.requestAnimationFrame(paint);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [scene, canvasW, canvasH, mediaMap, fontRevision]);

  if (!scene) return null;

  return (
    <div
      className={`w-full h-full flex items-center justify-center relative overflow-hidden ${
        scene.clearTransparent
          ? 'bg-[repeating-conic-gradient(#111827_0%_25%,#0b0f19_0%_50%)] bg-[length:20px_20px]'
          : 'bg-[#05070C]'
      }`}
    >
      <canvas
        ref={canvasRef}
        width={canvasW}
        height={canvasH}
        className="max-w-full max-h-full w-auto h-auto object-contain block"
      />
    </div>
  );
}
