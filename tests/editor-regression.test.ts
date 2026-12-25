import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLEND_MODE_OPTIONS,
  buildVisualEffectClipPatch,
  FAMOUS_STICKERS,
  findOrExpandTrackForSpan,
  getExpectedTrackKindForAsset,
  getExpectedTrackKindForClip,
  getOrderedTracks,
  getTrackLayerRank,
  MediaAsset,
  moveTrackInOrder,
  OUTLINE_EFFECT_PRESETS,
  resolveCompatiblePreferredTrack,
  TimelineClip,
  toCanvasBlendOperation,
  VISUAL_EFFECT_PRESETS,
} from '../src/types/editor';
import {
  createDefaultClipProps,
  createStickerClip,
  createTitleClip,
} from '../src/data/sampleProject';
import {
  computeClockStep,
  isVideoElementBufferingOrSeeking,
  resolveVideoSyncAction,
  shouldTriggerVideoLoad,
  shouldUnlockIdleVideo,
} from '../src/utils/playbackSync';
import {
  clearLastVideoFrameCache,
  drawUnifiedFrameBorder,
  getWeightedActiveWordIndex,
  measureStickerSelectionBox,
  measureTextSelectionBox,
  measureVisualSelectionBox,
  renderFrameToContext,
  resolveVideoVisualSource,
} from '../src/utils/compositor';
import {
  exportClipsToSrt,
  parseSrtOrVtt,
  splitScriptIntoCaptionCues,
} from '../src/utils/captions';
import {
  formatFriendlyNetworkError,
  safeParseJsonText,
  safeReadResponseJson,
} from '../src/utils/safeJson';
import {
  extractMediaAudioViaFfmpeg,
  planMediaUploadChunks,
  UPLOAD_CHUNK_BYTES,
} from '../src/utils/audioExtract';

function createMock2dContext() {
  const ops: Array<{ type: string; args: unknown[]; gco?: string; font?: string }> = [];
  let _gco: GlobalCompositeOperation = 'source-over';
  let _font = '16px sans-serif';
  let _fillStyle: unknown = '#000';
  let _strokeStyle: unknown = '#000';

  const ctx = {
    canvas: { width: 1280, height: 720 },
    get globalCompositeOperation() {
      return _gco;
    },
    set globalCompositeOperation(v: GlobalCompositeOperation) {
      _gco = v;
      ops.push({ type: 'set-gco', args: [v], gco: v });
    },
    get font() {
      return _font;
    },
    set font(v: string) {
      _font = v;
    },
    get fillStyle() {
      return _fillStyle;
    },
    set fillStyle(v: unknown) {
      _fillStyle = v;
    },
    get strokeStyle() {
      return _strokeStyle;
    },
    set strokeStyle(v: unknown) {
      _strokeStyle = v;
    },
    globalAlpha: 1,
    filter: 'none',
    lineWidth: 1,
    lineJoin: 'miter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    direction: 'inherit',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save: () => ops.push({ type: 'save', args: [] }),
    restore: () => ops.push({ type: 'restore', args: [] }),
    translate: (...args: unknown[]) => ops.push({ type: 'translate', args }),
    rotate: (...args: unknown[]) => ops.push({ type: 'rotate', args }),
    scale: (...args: unknown[]) => ops.push({ type: 'scale', args }),
    beginPath: () => {},
    closePath: () => {},
    rect: () => {},
    roundRect: () => {},
    arc: () => {},
    ellipse: () => {},
    moveTo: () => {},
    lineTo: () => {},
    bezierCurveTo: () => {},
    quadraticCurveTo: () => {},
    setLineDash: () => {},
    getLineDash: () => [],
    createPattern: () => ({}),
    clip: () => {},
    clearRect: (...args: unknown[]) => ops.push({ type: 'clearRect', args }),
    fillRect: (...args: unknown[]) => ops.push({ type: 'fillRect', args, gco: _gco }),
    strokeRect: (...args: unknown[]) => ops.push({ type: 'strokeRect', args }),
    fill: () => ops.push({ type: 'fill', args: [] }),
    stroke: () => ops.push({ type: 'stroke', args: [] }),
    fillText: (text: string, x: number, y: number) =>
      ops.push({ type: 'fillText', args: [text, x, y], gco: _gco, font: _font }),
    strokeText: (text: string, x: number, y: number) =>
      ops.push({ type: 'strokeText', args: [text, x, y], gco: _gco }),
    drawImage: (...args: unknown[]) => ops.push({ type: 'drawImage', args, gco: _gco }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    measureText: (txt: string) => ({ width: txt.length * 14 }),
    __ops: ops,
  };
  return ctx as unknown as CanvasRenderingContext2D & {
    __ops: typeof ops;
  };
}

function createMockCanvasFactory() {
  const created: HTMLCanvasElement[] = [];
  const make = (w: number, h: number) => {
    const ctx = createMock2dContext();
    const canvas = {
      width: w,
      height: h,
      getContext: () => ctx,
      __ctx: ctx,
    } as unknown as HTMLCanvasElement;
    created.push(canvas);
    return canvas;
  };
  return Object.assign(make, { created });
}

class MockHTMLVideoElement {
  readyState = 4;
  seeking = false;
  ended = false;
  paused = false;
  videoWidth = 1280;
  videoHeight = 720;
  currentTime = 0;
}

class MockHTMLImageElement {
  complete = true;
  naturalWidth = 1000;
  naturalHeight = 1000;
}

test('playbackSync guards seeking, buffering hold, load thrashing, and idle unlock races', () => {
  assert.equal(isVideoElementBufferingOrSeeking({ readyState: 1, seeking: false, ended: false }), true);
  assert.equal(isVideoElementBufferingOrSeeking({ readyState: 4, seeking: true, ended: false }), true);
  assert.equal(isVideoElementBufferingOrSeeking({ readyState: 4, seeking: false, ended: false }), false);
  assert.equal(isVideoElementBufferingOrSeeking({ readyState: 1, seeking: true, ended: true }), false);

  assert.equal(shouldTriggerVideoLoad(0, 1), true);
  assert.equal(shouldTriggerVideoLoad(0, 2), false, 'must not call el.load() while NETWORK_LOADING');
  assert.equal(shouldTriggerVideoLoad(2, 1), false);

  assert.equal(
    shouldUnlockIdleVideo({ isAlreadyUnlocked: false, paused: true, isCurrentlyActive: true }),
    false,
    'active videos must not go through idle-unlock pause race'
  );
  assert.equal(
    shouldUnlockIdleVideo({ isAlreadyUnlocked: false, paused: true, isCurrentlyActive: false }),
    true
  );

  // Deadband inside 180ms preserves exact clip speed with zero audio warble
  const deadband = resolveVideoSyncAction({
    targetVideoTime: 5.12,
    currentVideoTime: 5.0,
    baseSpeed: 1,
    paused: false,
    seeking: false,
    nowPerf: 2000,
    lastCorrectiveSeekPerf: 0,
  });
  assert.deepEqual(deadband, { kind: 'set-rate', rate: 1 });

  // Gentle rate nudge between 180ms and 1.25s
  const nudge = resolveVideoSyncAction({
    targetVideoTime: 5.5,
    currentVideoTime: 5.0,
    baseSpeed: 1,
    paused: false,
    seeking: false,
    nowPerf: 2000,
    lastCorrectiveSeekPerf: 0,
  });
  assert.equal(nudge.kind, 'set-rate');
  if (nudge.kind === 'set-rate') {
    assert.ok(nudge.rate > 1 && nudge.rate <= 1.03);
  }

  // Only triggers corrective seek past 1.25s AND >2200ms cooldown
  const throttled = resolveVideoSyncAction({
    targetVideoTime: 6.5,
    currentVideoTime: 5.0,
    baseSpeed: 1,
    paused: false,
    seeking: false,
    nowPerf: 2500,
    lastCorrectiveSeekPerf: 1000,
  });
  assert.notEqual(throttled.kind, 'seek-and-lock');

  const seek = resolveVideoSyncAction({
    targetVideoTime: 6.5,
    currentVideoTime: 5.0,
    baseSpeed: 1.5,
    paused: false,
    seeking: false,
    nowPerf: 3500,
    lastCorrectiveSeekPerf: 1000,
  });
  assert.deepEqual(seek, { kind: 'seek-and-lock', targetTime: 6.5, rate: 1.5 });

  // Clock step briefly holds while an active video is buffering/seeking (up to maxHoldMs),
  // then releases smoothly so playback never deadlocks.
  const holdStep = computeClockStep({
    playhead: 2.0,
    dt: 0.016,
    nowPerf: 1000,
    bufferWaitSince: 0,
    isAnyActiveVideoStalled: true,
    maxHoldMs: 380,
  });
  assert.equal(holdStep.heldForBuffer, true);
  assert.equal(holdStep.nextPlayhead, 2.0);

  const releaseStep = computeClockStep({
    playhead: 2.0,
    dt: 0.016,
    nowPerf: 1450,
    bufferWaitSince: holdStep.nextBufferWaitSince,
    isAnyActiveVideoStalled: true,
    maxHoldMs: 380,
  });
  assert.equal(releaseStep.heldForBuffer, false);
  assert.ok(releaseStep.nextPlayhead > 2.0);

  // Monotonic phase-lock never jumps backward
  const phaseLock = computeClockStep({
    playhead: 3.0,
    dt: 0.016,
    nowPerf: 2000,
    bufferWaitSince: 0,
    isAnyActiveVideoStalled: false,
    primaryVideoSample: {
      clipStartTime: 0,
      clipDuration: 10,
      sourceOffset: 0,
      speed: 1,
      videoCurrentTime: 3.04,
      readyState: 4,
      paused: false,
      seeking: false,
    },
  });
  assert.ok(phaseLock.nextPlayhead >= 3.016);
});

test('compositor video frame cache eliminates black frames while seeking or buffering', () => {
  clearLastVideoFrameCache();
  const makeCanvas = createMockCanvasFactory();
  const video = new MockHTMLVideoElement();
  video.currentTime = 1.25;

  const first = resolveVideoVisualSource(
    'clip_1:asset_v1',
    'asset_v1',
    video as unknown as HTMLVideoElement,
    true,
    makeCanvas
  );
  assert.ok(first);
  assert.equal(first.fromCache, false);
  assert.equal(first.source, video as unknown as CanvasImageSource);
  assert.equal(makeCanvas.created.length, 1);

  // Simulate <video> entering seek / buffer starvation (readyState drops to 1 & seeking=true)
  video.seeking = true;
  video.readyState = 1;
  const duringSeek = resolveVideoVisualSource(
    'clip_1:asset_v1',
    'asset_v1',
    video as unknown as HTMLVideoElement,
    true,
    makeCanvas
  );
  assert.ok(duringSeek, 'must fall back to cached frame instead of returning null/black');
  assert.equal(duringSeek.fromCache, true);
  assert.equal(duringSeek.srcW, 1280);
  assert.equal(duringSeek.srcH, 720);
  assert.equal(duringSeek.source, makeCanvas.created[0]);

  // Bounded LRU check (> 24 entries)
  video.seeking = false;
  video.readyState = 4;
  for (let i = 0; i < 30; i++) {
    resolveVideoVisualSource(
      `clip_${i}:asset_${i}`,
      `asset_${i}`,
      video as unknown as HTMLVideoElement,
      true,
      makeCanvas
    );
  }
  clearLastVideoFrameCache();
});

test('live playback skips redundant per-frame snapshot blits within 0.18s and caps snapshot size at 640px', () => {
  clearLastVideoFrameCache();
  const makeCanvas = createMockCanvasFactory();
  const video = new MockHTMLVideoElement();
  video.videoWidth = 1920;
  video.videoHeight = 1080;
  video.currentTime = 2.0;

  // Frame 1 at live playback: creates a 640x360 snapshot canvas
  const f1 = resolveVideoVisualSource(
    'live_clip:asset_hd',
    'asset_hd',
    video as unknown as HTMLVideoElement,
    true,
    makeCanvas,
    true
  );
  assert.ok(f1);
  assert.equal(makeCanvas.created.length, 1);
  assert.equal(makeCanvas.created[0].width, 640);
  assert.equal(makeCanvas.created[0].height, 360);
  const snapCtx = (makeCanvas.created[0] as unknown as { __ctx: ReturnType<typeof createMock2dContext> }).__ctx;
  const drawsAfterF1 = snapCtx.__ops.filter((o) => o.type === 'drawImage').length;
  assert.equal(drawsAfterF1, 1);

  // Subsequent 60fps frames (+16ms, +33ms, +100ms) must NOT re-blit to snapshot canvas
  for (const t of [2.016, 2.033, 2.083, 2.15]) {
    video.currentTime = t;
    const fn = resolveVideoVisualSource(
      'live_clip:asset_hd',
      'asset_hd',
      video as unknown as HTMLVideoElement,
      true,
      makeCanvas,
      true
    );
    assert.ok(fn && !fn.fromCache);
  }
  const drawsWithinWindow = snapCtx.__ops.filter((o) => o.type === 'drawImage').length;
  assert.equal(drawsWithinWindow, 1, 'live playback must avoid per-frame double-blit inside 0.18s');

  // Advancing past 0.18s updates the snapshot fallback in place (no extra canvas allocation)
  video.currentTime = 2.2;
  resolveVideoVisualSource(
    'live_clip:asset_hd',
    'asset_hd',
    video as unknown as HTMLVideoElement,
    true,
    makeCanvas,
    true
  );
  assert.equal(makeCanvas.created.length, 1);
  const drawsAfterRefresh = snapCtx.__ops.filter((o) => o.type === 'drawImage').length;
  assert.equal(drawsAfterRefresh, 2);

  // Mid-playback stall still falls back cleanly to the updated snapshot canvas
  video.seeking = true;
  video.readyState = 1;
  const fallback = resolveVideoVisualSource(
    'live_clip:asset_hd',
    'asset_hd',
    video as unknown as HTMLVideoElement,
    true,
    makeCanvas,
    true
  );
  assert.ok(fallback && fallback.fromCache && fallback.source === makeCanvas.created[0]);

  // Verify clock step stays strictly monotonic across mixed 120Hz / 60Hz / slow dt frames
  let clock = 0;
  let waitSince = 0;
  for (const dt of [0.0083, 0.0083, 0.0167, 0.033, 0.0083, 0.045]) {
    const res = computeClockStep({
      playhead: clock,
      dt,
      nowPerf: 1000 + clock * 1000,
      bufferWaitSince: waitSince,
      isAnyActiveVideoStalled: false,
    });
    assert.ok(res.nextPlayhead > clock, 'playhead must advance monotonically across varied frame intervals');
    clock = res.nextPlayhead;
    waitSince = res.nextBufferWaitSince;
  }
  clearLastVideoFrameCache();
});

test('blend modes map cleanly and compositor renders blended layers + captions + selection boxes', () => {
  assert.equal(BLEND_MODE_OPTIONS.length, 26);
  assert.equal(toCanvasBlendOperation(undefined), 'source-over');
  assert.equal(toCanvasBlendOperation('normal'), 'source-over');
  assert.equal(toCanvasBlendOperation('screen'), 'screen');
  assert.equal(toCanvasBlendOperation('multiply'), 'multiply');
  assert.equal(toCanvasBlendOperation('lighter'), 'lighter');
  assert.equal(toCanvasBlendOperation('overlay'), 'overlay');

  const g = globalThis as unknown as Record<string, unknown>;
  const prevDoc = g.document;
  const prevVid = g.HTMLVideoElement;
  const prevImg = g.HTMLImageElement;

  const factory = createMockCanvasFactory();
  g.HTMLVideoElement = MockHTMLVideoElement;
  g.HTMLImageElement = MockHTMLImageElement;
  g.document = {
    createElement: (tag: string) =>
      tag === 'canvas' ? factory(1280, 720) : { setAttribute: () => {} },
    querySelector: () => null,
    head: { appendChild: () => {} },
  };

  try {
    clearLastVideoFrameCache();
    const assets: MediaAsset[] = [
      {
        id: 'asset_vid',
        name: 'Sample Video',
        type: 'video',
        url: 'blob:vid',
        duration: 10,
        width: 1280,
        height: 720,
      },
      {
        id: 'asset_img',
        name: 'Overlay Image',
        type: 'image',
        url: 'blob:img',
        duration: 5,
        width: 1000,
        height: 1000,
      },
      {
        id: 'asset_motion',
        name: 'Kinetic Grid Canvas',
        type: 'motion',
        url: 'motion:kinetic-grid',
        duration: 5,
        width: 1280,
        height: 720,
        motionVariant: 'kinetic-grid',
      },
    ];

    const v1Clip: TimelineClip = {
      ...createDefaultClipProps(assets[0], 'V1', 0, 8),
      id: 'clip_v1',
      scale: 80,
      x: 10,
      y: -5,
    };
    const v2Clip: TimelineClip = {
      ...createDefaultClipProps(assets[1], 'V2', 0, 8),
      id: 'clip_v2',
      kenBurns: 'none',
      blendMode: 'screen',
      scale: 60,
      x: -15,
      y: 12,
    };
    const v3Motion: TimelineClip = {
      ...createDefaultClipProps(assets[2], 'V3', 0, 8),
      id: 'clip_motion',
      blendMode: 'overlay',
      scale: 50,
    };
    const textClip: TimelineClip = {
      ...createTitleClip('Caption', 0, 8, {
        text: 'ہیلو دنیا ٹیسٹ',
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 54,
        fontWeight: 600,
        color: '#FFFFFF',
        align: 'center',
        animation: 'none',
        hasScrim: true,
        scrimOpacity: 70,
        isCaption: true,
        textDirection: 'rtl',
        captionActiveMode: 'active-box',
        captionHighlightColor: '#FACC15',
      }),
      id: 'clip_txt',
      blendMode: 'lighter',
    };
    const stickerClip: TimelineClip = {
      ...createStickerClip('MP3 Player', 0, 8, {
        stickerId: 'wave_mp3_player',
        category: 'Audio Wave',
        kind: 'audio-wave',
        waveStyle: 'mp3-player',
        emoji: '🎵',
        label: 'Track 01',
        primaryColor: '#38BDF8',
        accentColor: '#A855F7',
        textColor: '#FFFFFF',
        showBadgeBg: true,
        size: 140,
      }),
      id: 'clip_stk',
      blendMode: 'multiply',
      x: 20,
      y: 25,
      scale: 120,
    };

    const mockVid = new MockHTMLVideoElement();
    const mockImg = new MockHTMLImageElement();
    const mediaMap = new Map<string, HTMLVideoElement | HTMLImageElement>([
      ['asset_vid', mockVid as unknown as HTMLVideoElement],
      ['asset_img', mockImg as unknown as HTMLImageElement],
    ]);

    const ctx = createMock2dContext();
    renderFrameToContext(
      ctx,
      1280,
      720,
      2.0,
      [v1Clip, v2Clip, v3Motion, textClip, stickerClip],
      assets,
      mediaMap as never,
      { selectedVisualClipId: 'clip_v1' }
    );

    const gcos = ctx.__ops.filter((o) => o.type === 'set-gco').map((o) => o.args[0]);
    assert.ok(gcos.includes('screen'), 'V2 screen blend mode must apply');
    assert.ok(gcos.includes('overlay'), 'V3 overlay blend mode must apply');
    assert.ok(gcos.includes('lighter'), 'Title lighter blend mode must apply');
    assert.ok(gcos.includes('multiply'), 'Sticker multiply blend mode must apply');

    const allOps = [
      ...ctx.__ops,
      ...factory.created.flatMap((c) => {
        const sub = (c as unknown as { __ctx?: typeof ctx }).__ctx;
        return sub ? sub.__ops : [];
      }),
    ];
    const drawnTexts = allOps.filter((o) => o.type === 'fillText').map((o) => String(o.args[0]));
    assert.ok(drawnTexts.some((t) => t.includes('ہیلو')), 'RTL caption words must render to Canvas2D');

    // Verify all 5 element types produce accurate preview selection boxes & corner coords
    const vBox = measureVisualSelectionBox(1280, 720, 2.0, v1Clip, assets, mediaMap as never);
    const iBox = measureVisualSelectionBox(1280, 720, 2.0, v2Clip, assets, mediaMap as never);
    const mBox = measureVisualSelectionBox(1280, 720, 2.0, v3Motion, assets, mediaMap as never);
    const tBox = measureTextSelectionBox(ctx, 1280, 720, 2.0, textClip);
    const sBox = measureStickerSelectionBox(ctx, 1280, 720, 2.0, stickerClip);

    assert.ok(vBox && Math.abs(vBox.boxW - 1280 * 0.8) < 2 && Math.abs(vBox.boxH - 720 * 0.8) < 2);
    assert.ok(iBox && Math.abs(iBox.boxW - 1280 * 0.6) < 2);
    assert.ok(mBox && Math.abs(mBox.boxW - 640) < 2 && Math.abs(mBox.boxH - 360) < 2);
    assert.ok(tBox && tBox.boxW > 20 && tBox.boxH > 20);
    assert.ok(sBox && sBox.boxW > 80 && sBox.boxH > 40);

    // Ensure paused selected visual clip also drew 4 corner handle strokeRects
    const strokes = ctx.__ops.filter((o) => o.type === 'strokeRect');
    assert.ok(strokes.length >= 5, 'selection box + 4 corner handles must be drawn on preview');
  } finally {
    g.document = prevDoc;
    g.HTMLVideoElement = prevVid;
    g.HTMLImageElement = prevImg;
    clearLastVideoFrameCache();
  }
});

test('captions parser, RTL script splitter, and SRT round-trip work cleanly', () => {
  const cues = splitScriptIntoCaptionCues('سلام دوستو یہ ایک ٹیسٹ ہے شکریہ', 0, 2.0, 3);
  assert.ok(cues.length >= 2);
  assert.equal(cues[0].startTime, 0);
  assert.ok(cues[1].startTime > 0);

  const srt = exportClipsToSrt([
    createTitleClip('Cap 1', 0, 2.0, {
      text: 'Hello world',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 48,
      fontWeight: 600,
      color: '#FFFFFF',
      align: 'center',
      animation: 'none',
      hasScrim: true,
      scrimOpacity: 70,
      isCaption: true,
    }),
    createTitleClip('Cap 2', 2.0, 2.0, {
      text: 'دوسری لائن',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 48,
      fontWeight: 600,
      color: '#FFFFFF',
      align: 'center',
      animation: 'none',
      hasScrim: true,
      scrimOpacity: 70,
      isCaption: true,
    }),
  ]);
  const parsed = parseSrtOrVtt(srt);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].text, 'Hello world');
  assert.equal(parsed[1].text, 'دوسری لائن');
});

test('mp3-2 audio wave media player sticker renders without border and without mp3-2 / MEDIA PLAYER name text', () => {
  const preset = FAMOUS_STICKERS.find((s) => s.id === 'wave-mp3-2');
  assert.ok(preset, 'wave-mp3-2 preset must exist in FAMOUS_STICKERS');
  assert.equal(preset.label, 'mp3-2');
  assert.equal(preset.kind, 'audio-wave');
  assert.equal(preset.waveStyle, 'mp3-player-borderless');
  assert.equal(preset.showBadgeBg, false);

  const g = globalThis as unknown as Record<string, unknown>;
  const prevDoc = g.document;
  const factory = createMockCanvasFactory();
  g.document = {
    createElement: (tag: string) =>
      tag === 'canvas' ? factory(1280, 720) : { setAttribute: () => {} },
    querySelector: () => null,
    head: { appendChild: () => {} },
  };

  try {
    const clip = createStickerClip(preset.label, 0, 5, {
      stickerId: preset.id,
      category: preset.category,
      kind: preset.kind,
      waveStyle: preset.waveStyle,
      emoji: preset.emoji,
      label: preset.label,
      primaryColor: preset.primaryColor,
      accentColor: preset.accentColor,
      textColor: preset.textColor,
      showBadgeBg: Boolean(preset.showBadgeBg),
      size: preset.defaultSize ?? 215,
    });

    const ctx = createMock2dContext();
    renderFrameToContext(ctx, 1280, 720, 1.5, [clip], [], new Map(), {
      hideSelectionOutline: true,
    });

    const strokeCount = ctx.__ops.filter((o) => o.type === 'stroke').length;
    assert.equal(strokeCount, 0, 'mp3-2 must render without any container/card border stroke');

    const drawnTexts = ctx.__ops.filter((o) => o.type === 'fillText').map((o) => String(o.args[0]));
    assert.equal(drawnTexts.includes('mp3-2'), false, 'mp3-2 sticker must NOT render "mp3-2" text name');
    assert.equal(drawnTexts.includes('MEDIA PLAYER'), false, 'mp3-2 sticker must NOT render "MEDIA PLAYER" text name');
    assert.ok(drawnTexts.some((t) => /\d+:\d{2}\s*\/\s*\d+:\d{2}/.test(t)), 'mp3-2 timer must still render');

    const box = measureStickerSelectionBox(ctx, 1280, 720, 1.5, clip);
    assert.ok(box && box.boxW > 200 && box.boxH > 100);
  } finally {
    g.document = prevDoc;
  }
});

test('bw-dust-noise black and white dust & noise effect renders cleanly in preview/export pipeline', () => {
  const fxPreset = VISUAL_EFFECT_PRESETS.find((e) => e.id === 'bw-dust-noise');
  assert.ok(fxPreset, 'bw-dust-noise must be registered in VISUAL_EFFECT_PRESETS');
  assert.equal(fxPreset.builtIn, true);

  const g = globalThis as unknown as Record<string, unknown>;
  const prevDoc = g.document;
  const factory = createMockCanvasFactory();
  g.document = {
    createElement: (tag: string) =>
      tag === 'canvas' ? factory(1280, 720) : { setAttribute: () => {} },
    querySelector: () => null,
    head: { appendChild: () => {} },
  };

  try {
    const motionAsset: MediaAsset = {
      id: 'm-bw',
      name: 'Motion BG',
      type: 'motion',
      url: 'motion://neon-sunset',
      duration: 6,
      width: 1280,
      height: 720,
    };
    const clip: TimelineClip = {
      ...createDefaultClipProps(motionAsset, 'V1', 0, 5),
      fxPreset: 'bw-dust-noise',
      fxIntensity: 85,
    };
    const ctx = createMock2dContext();
    renderFrameToContext(ctx, 1280, 720, 1.2, [clip], [motionAsset], new Map(), {
      hideSelectionOutline: true,
    });
    const fillOps = ctx.__ops.filter((o) => o.type === 'fill').length;
    const strokeOps = ctx.__ops.filter((o) => o.type === 'stroke').length;
    assert.ok(fillOps >= 3, 'bw-dust-noise must render monochrome noise and dust flecks');
    assert.ok(strokeOps >= 5, 'bw-dust-noise must render hairline dust scratches');
  } finally {
    g.document = prevDoc;
  }
});

test('safeJson guards HTML error pages, empty bodies, and Unexpected token < parse errors', async () => {
  const html413 = ' <html><head><title>413 Request Entity Too Large</title></head><body><h1>413</h1></body></html>';
  const r1 = safeParseJsonText(html413, { status: 413 });
  assert.equal(r1.ok, false);
  if (!r1.ok) {
    assert.equal(r1.isHtml, true);
    assert.match(r1.error, /413 Request Entity Too Large/);
  }

  const r2 = safeParseJsonText('<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head></html>', {
    status: 502,
  });
  assert.equal(r2.ok, false);
  if (!r2.ok) {
    assert.equal(r2.isHtml, true);
    assert.match(r2.error, /502 Bad Gateway/);
  }

  const r3 = safeParseJsonText('', { status: 500, fallbackMessage: 'Empty reply' });
  assert.equal(r3.ok, false);
  if (!r3.ok) assert.equal(r3.error, 'Empty reply');

  const r4 = safeParseJsonText<{ ok: boolean }>('{"ok":true}');
  assert.equal(r4.ok, true);
  if (r4.ok) assert.equal(r4.data.ok, true);

  const mockHtmlResp = new Response(html413, {
    status: 413,
    headers: { 'Content-Type': 'text/html' },
  });
  const respResult = await safeReadResponseJson(mockHtmlResp, 'Caption upload');
  assert.equal(respResult.ok, false);
  assert.equal(respResult.isHtml, true);
  assert.match(respResult.error ?? '', /413 Request Entity Too Large/);

  const friendly = formatFriendlyNetworkError(
    new SyntaxError(`Unexpected token '<', " <html><hea"... is not valid JSON`),
    'Caption service temporarily unavailable.'
  );
  assert.equal(friendly, 'Caption service temporarily unavailable.');
});

test('track reordering and cross-track clip moves control overlay draw order in preview and export', () => {
  const defaultOrder = getOrderedTracks(
    [{ track: 'V1' }, { track: 'V2' }, { track: 'T1' }, { track: 'A1' }],
    [],
    undefined
  ).map((t) => t.id);
  assert.deepEqual(defaultOrder, ['T1', 'V2', 'V1', 'A1']);

  // Move V1 up past V2 and T1 to become the top overlay track
  const step1 = moveTrackInOrder(defaultOrder, 'V1', 'up');
  assert.deepEqual(step1, ['T1', 'V1', 'V2', 'A1']);
  const step2 = moveTrackInOrder(step1, 'V1', 'up');
  assert.deepEqual(step2, ['V1', 'T1', 'V2', 'A1']);

  // Direct numeric reorder moves T1 back to index 0 (top overlay)
  const reorderedByDrag = moveTrackInOrder(step2, 'T1', 0);
  assert.deepEqual(reorderedByDrag, ['T1', 'V1', 'V2', 'A1']);

  // Audio tracks never mix above renderable tracks
  const audioMoveAttempt = moveTrackInOrder(step2, 'A1', 'up');
  assert.deepEqual(audioMoveAttempt, step2);

  assert.ok(
    getTrackLayerRank('V1', step2) > getTrackLayerRank('T1', step2),
    'V1 moved above T1 must have higher layer rank'
  );
  assert.ok(
    getTrackLayerRank('T1', defaultOrder) > getTrackLayerRank('V1', defaultOrder),
    'T1 above V1 must have higher layer rank by default'
  );

  const g = globalThis as unknown as Record<string, unknown>;
  const prevDoc = g.document;
  const prevVid = g.HTMLVideoElement;
  const prevImg = g.HTMLImageElement;
  const factory = createMockCanvasFactory();
  g.HTMLVideoElement = MockHTMLVideoElement;
  g.HTMLImageElement = MockHTMLImageElement;
  g.document = {
    createElement: (tag: string) =>
      tag === 'canvas' ? factory(1280, 720) : { setAttribute: () => {} },
    querySelector: () => null,
    head: { appendChild: () => {} },
  };

  try {
    clearLastVideoFrameCache();
    const assets: MediaAsset[] = [
      {
        id: 'asset_vid_layer',
        name: 'Layer Video',
        type: 'video',
        url: 'blob:vid-layer',
        duration: 8,
        width: 1280,
        height: 720,
      },
    ];
    const vidEl = new MockHTMLVideoElement();
    const mediaMap = new Map<string, HTMLVideoElement | HTMLImageElement>([
      ['asset_vid_layer', vidEl as unknown as HTMLVideoElement],
    ]);

    const videoOnV1: TimelineClip = {
      ...createDefaultClipProps(assets[0], 'V1', 0, 6),
      id: 'vid_v1',
      scale: 80,
    };
    const titleOnT1: TimelineClip = {
      ...createTitleClip('Title Layer', 0, 6, {
        text: 'LAYER_TEXT',
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 64,
        fontWeight: 700,
        color: '#FFFFFF',
        align: 'center',
        animation: 'none',
        hasScrim: false,
        scrimOpacity: 0,
      }),
      id: 'txt_t1',
      track: 'T1',
    };

    // 1. Default stacking: T1 above V1 -> drawImage happens BEFORE fillText
    const ctxDefault = createMock2dContext();
    renderFrameToContext(ctxDefault, 1280, 720, 1.0, [videoOnV1, titleOnT1], assets, mediaMap as never, {
      hideSelectionOutline: true,
      trackOrder: ['T1', 'V1', 'A1'],
    });
    const firstDrawDefault = ctxDefault.__ops.findIndex((o) => o.type === 'drawImage');
    const firstTextDefault = ctxDefault.__ops.findIndex(
      (o) => o.type === 'fillText' && o.args[0] === 'LAYER_TEXT'
    );
    assert.ok(firstDrawDefault !== -1 && firstTextDefault !== -1);
    assert.ok(firstDrawDefault < firstTextDefault, 'Default order draws V1 under T1');

    // 2. Dragged track stacking: V1 moved above T1 -> fillText happens BEFORE drawImage (V1 overlays T1)
    const ctxFlipped = createMock2dContext();
    renderFrameToContext(ctxFlipped, 1280, 720, 1.0, [videoOnV1, titleOnT1], assets, mediaMap as never, {
      hideSelectionOutline: true,
      trackOrder: ['V1', 'T1', 'A1'],
    });
    const firstDrawFlipped = ctxFlipped.__ops.findIndex((o) => o.type === 'drawImage');
    const firstTextFlipped = ctxFlipped.__ops.findIndex(
      (o) => o.type === 'fillText' && o.args[0] === 'LAYER_TEXT'
    );
    assert.ok(firstDrawFlipped !== -1 && firstTextFlipped !== -1);
    assert.ok(firstTextFlipped < firstDrawFlipped, 'Moved V1 above T1 must composite V1 on top of T1');

    // 3. Cross-track clip move: video moved directly onto T1 while title moved onto V1 still renders properly
    const videoMovedToT1: TimelineClip = { ...videoOnV1, track: 'T1' };
    const titleMovedToV1: TimelineClip = { ...titleOnT1, track: 'V1' };
    const ctxCross = createMock2dContext();
    renderFrameToContext(
      ctxCross,
      1280,
      720,
      1.0,
      [videoMovedToT1, titleMovedToV1],
      assets,
      mediaMap as never,
      { hideSelectionOutline: true, trackOrder: ['T1', 'V1', 'A1'] }
    );
    const crossDraw = ctxCross.__ops.findIndex((o) => o.type === 'drawImage');
    const crossText = ctxCross.__ops.findIndex(
      (o) => o.type === 'fillText' && o.args[0] === 'LAYER_TEXT'
    );
    assert.ok(crossDraw !== -1 && crossText !== -1);
    assert.ok(crossText < crossDraw, 'Video moved onto T1 must render on top of title moved to V1');
  } finally {
    g.document = prevDoc;
    g.HTMLVideoElement = prevVid;
    g.HTMLImageElement = prevImg;
    clearLastVideoFrameCache();
  }
});

test('limitless media upload chunks 83.3 MB+ files cleanly without artificial 26 MB caps', async () => {
  const bytes83Mb = Math.round(83.3 * 1024 * 1024);
  const plan83 = planMediaUploadChunks(bytes83Mb, UPLOAD_CHUNK_BYTES);
  assert.equal(plan83.length, Math.ceil(bytes83Mb / UPLOAD_CHUNK_BYTES));
  assert.equal(plan83[0].start, 0);
  assert.equal(plan83[plan83.length - 1].end, bytes83Mb);
  for (let i = 1; i < plan83.length; i++) {
    assert.equal(plan83[i].index, i);
    assert.equal(plan83[i].start, plan83[i - 1].end, 'chunks must be strictly contiguous');
    assert.ok(plan83[i].end - plan83[i].start <= UPLOAD_CHUNK_BYTES);
  }

  // Verify 1.5 GB project media plans cleanly into sequential chunks
  const bytes1500Mb = 1500 * 1024 * 1024;
  const planLarge = planMediaUploadChunks(bytes1500Mb, UPLOAD_CHUNK_BYTES);
  assert.equal(planLarge[planLarge.length - 1].end, bytes1500Mb);

  // Verify extractMediaAudioViaFfmpeg uploads chunked when size > threshold instead of throwing 26 MB error
  const prevFetch = globalThis.fetch;
  const calls: Array<{ url: string; method: string; chunkIndex?: string | null }> = [];
  const fake83MbBlob = new Blob([new Uint8Array(83_300_000)], { type: 'video/mp4' });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    if (url === 'blob:huge-83mb-video') {
      return new Response(fake83MbBlob, { status: 200 });
    }
    const headers = new Headers(init?.headers);
    calls.push({ url, method, chunkIndex: headers.get('x-chunk-index') });
    if (url === '/api/captions/extract-audio/chunk') {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/api/captions/extract-audio/finalize') {
      return new Response(
        JSON.stringify({ audioBase64: 'UklGRg==', mimeType: 'audio/mpeg', duration: 240 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: 'unexpected endpoint' }), { status: 404 });
  }) as typeof fetch;

  try {
    const hugeAsset: MediaAsset = {
      id: 'asset_huge_83',
      name: 'long-project.mp4',
      type: 'video',
      url: 'blob:huge-83mb-video',
      duration: 240,
      width: 1920,
      height: 1080,
    };
    const extracted = await extractMediaAudioViaFfmpeg(hugeAsset, 0, 240);
    assert.equal(extracted.audioBase64, 'UklGRg==');
    assert.equal(extracted.mimeType, 'audio/mpeg');
    const chunkCalls = calls.filter((c) => c.url === '/api/captions/extract-audio/chunk');
    assert.equal(chunkCalls.length, Math.ceil(83_300_000 / UPLOAD_CHUNK_BYTES));
    assert.ok(calls.some((c) => c.url === '/api/captions/extract-audio/finalize'));
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('long audio voice captioning segments crisp 16kHz windows cleanly and isolates user speech from sample music', async () => {
  const { slicePcm16kIntoWavSegments, extractTimelineAudioForCaptioning } = await import('../src/utils/audioExtract');

  // 1. 190 seconds of 16kHz mono PCM with middle window intentionally silent
  const totalSec = 190;
  const pcm = new Float32Array(totalSec * 16000);
  for (let i = 0; i < 75 * 16000; i++) {
    pcm[i] = Math.sin((2 * Math.PI * 220 * i) / 16000) * 0.25;
  }
  // 75s..150s stays 0 (silent pause)
  for (let i = 150 * 16000; i < totalSec * 16000; i++) {
    pcm[i] = Math.sin((2 * Math.PI * 330 * i) / 16000) * 0.25;
  }

  const segments = slicePcm16kIntoWavSegments(pcm, 75);
  assert.equal(segments.length, 2, 'must preserve first & third audible windows and skip middle silence');
  assert.equal(segments[0].offsetSec, 0);
  assert.equal(segments[0].duration, 75);
  assert.equal(segments[0].mimeType, 'audio/wav');
  assert.equal(segments[1].offsetSec, 150);
  assert.equal(segments[1].duration, 40);

  // Verify every WAV chunk stays strictly 16kHz (sampleRate at byte offset 24 in WAV header)
  const rawWav = Buffer.from(segments[1].audioBase64, 'base64');
  assert.equal(rawWav.readUInt32LE(24), 16000, 'segmented WAV must retain full 16kHz speech clarity');

  // 2. When a real user video clip and sample ambient audio are both unmuted, isolate the real user clip
  const prevFetch = globalThis.fetch;
  const requestedUrls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    requestedUrls.push(url);
    if (url === 'blob:user-speech-video') {
      return new Response(new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/mp4' }), { status: 200 });
    }
    if (url === '/api/captions/extract-audio') {
      return new Response(
        JSON.stringify({ audioBase64: 'UklGRg==', mimeType: 'audio/mpeg', duration: 12.5 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 });
  }) as typeof fetch;

  try {
    const sampleMusic: MediaAsset = {
      id: 'sample_ambient_audio',
      name: 'Horizon Pad.wav',
      type: 'audio',
      url: 'blob:sample-pad',
      duration: 12,
      isSample: true,
    };
    const userVideo: MediaAsset = {
      id: 'user_vid',
      name: 'speech.mp4',
      type: 'video',
      url: 'blob:user-speech-video',
      duration: 12.5,
      isSample: false,
    };
    const clips: TimelineClip[] = [
      createDefaultClipProps(sampleMusic, 'A1', 0, 12),
      createDefaultClipProps(userVideo, 'V1', 5.5, 12.5),
    ];
    const extracted = await extractTimelineAudioForCaptioning(
      clips,
      [sampleMusic, userVideo],
      new Map()
    );
    assert.equal(extracted.startOffset, 5.5, 'must start captions at the user video start time');
    assert.ok(requestedUrls.includes('blob:user-speech-video'), 'must extract user speech clip');
    assert.equal(requestedUrls.includes('blob:sample-pad'), false, 'must NOT drown voice with sample ambient audio');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('30-minute (1800s) voice audio segments completely across all windows from 0:00 to 30:00 without stopping at 2 minutes', async () => {
  const { prepareCloudCaptionAudioSegments } = await import('../src/utils/audioExtract');

  // 30 minutes = 1800s at 16kHz with continuous spoken energy
  const totalSec = 1800;
  const pcm16k = new Float32Array(totalSec * 16000);
  // Populate audible tone samples inside every 25s window from 0:00 to 29:55
  for (let sec = 0; sec < totalSec; sec += 25) {
    const startIdx = sec * 16000;
    for (let i = 0; i < 4000; i++) {
      pcm16k[startIdx + i] = Math.sin((2 * Math.PI * 260 * i) / 16000) * 0.25;
    }
  }

  const segments = await prepareCloudCaptionAudioSegments({
    audioBase64: '',
    mimeType: 'audio/wav',
    duration: totalSec,
    startOffset: 0,
    method: 'browser',
    pcm16k,
  });

  assert.equal(segments.length, 72, '30-minute audio must produce all 72 x 25s segments');
  assert.equal(segments[0].offsetSec, 0);
  assert.equal(segments[71].offsetSec, 1775, 'final segment must start at 29:35 covering up to 30:00');
  assert.equal(segments[71].duration, 25);
  assert.ok(segments.every((s) => s.pcmSlice && s.pcmSlice.length > 0), 'every segment must retain PCM slice for fallback recovery');
});

test('AI cutout engine preserves interior character pixels without destructive RGB color thresholds', async () => {
  const { buildRefinedCutoutMask, resolveCutoutMaskCanvas } = await import('../src/utils/aiCutoutEngine');

  // Verify resolveCutoutMaskCanvas cleanly returns null in headless env without wiping or corrupting character frames
  const headlessMask = resolveCutoutMaskCanvas({
    clipKey: 'clip-cutout-1:asset-1',
    assetId: 'asset-1',
    assetType: 'image',
    source: {} as CanvasImageSource,
    srcW: 128,
    srcH: 128,
    mediaTime: 0,
    cutoutModel: 'auto',
    isLivePlayback: false,
  });
  assert.equal(headlessMask, null);

  // Verify alpha matte refinement leaves solid foreground pixels (alpha 255) 100% intact while smoothing semi-transparent fringe
  const fakeMaskData = new Uint8ClampedArray(4 * 4 * 4);
  // Pixel 0: background (0 alpha)
  fakeMaskData[3] = 0;
  // Pixel 1: semi-transparent fringe (60 alpha)
  fakeMaskData[7] = 60;
  // Pixel 2: solid character interior e.g. dark hair or white shirt (255 alpha)
  fakeMaskData[11] = 255;
  // Pixel 3: solid character edge (252 alpha)
  fakeMaskData[15] = 252;

  const mockRawMask = { width: 4, height: 4 } as unknown as HTMLCanvasElement;
  const mockScratchCtx = {
    filter: 'none',
    save: () => {},
    restore: () => {},
    clearRect: () => {},
    drawImage: () => {},
    getImageData: () => ({ data: fakeMaskData, width: 4, height: 4 }),
    putImageData: (img: { data: Uint8ClampedArray }) => {
      assert.equal(img.data[3], 0, 'background must remain 0 alpha');
      assert.ok(img.data[7] < 60, 'positive shrink must trim semi-transparent halo fringe');
      assert.equal(img.data[11], 255, 'solid character interior must stay 100% undamaged');
      assert.equal(img.data[15], 252, 'near-solid character edge must remain intact');
    },
  };
  const mockScratchCanvas = {
    width: 4,
    height: 4,
    getContext: () => mockScratchCtx,
  } as unknown as HTMLCanvasElement;

  const refined = buildRefinedCutoutMask(mockRawMask, 4, 4, 1.2, 10, mockScratchCanvas);
  assert.equal(refined, mockScratchCanvas);

  const birefnetHeadless = resolveCutoutMaskCanvas({
    clipKey: 'clip-cutout-birefnet:asset-2',
    assetId: 'asset-2',
    assetType: 'image',
    source: {} as CanvasImageSource,
    srcW: 256,
    srcH: 256,
    mediaTime: 0,
    cutoutModel: 'birefnet',
    isLivePlayback: false,
  });
  assert.equal(birefnetHeadless, null);
});

test('track auto-correction routes dragged video/image files away from Title and Audio tracks to Visual tracks', () => {
  assert.equal(getExpectedTrackKindForAsset('image'), 'V');
  assert.equal(getExpectedTrackKindForAsset('video'), 'V');
  assert.equal(getExpectedTrackKindForAsset('motion'), 'V');
  assert.equal(getExpectedTrackKindForAsset('audio'), 'A');

  // Dropping an image or video over T1 or A1 must reject incompatible preferredTrackId and resolve to V1/V2
  const imgKind = getExpectedTrackKindForAsset('image');
  assert.equal(resolveCompatiblePreferredTrack(imgKind, 'T1'), undefined);
  assert.equal(resolveCompatiblePreferredTrack(imgKind, 'A1'), undefined);
  assert.equal(resolveCompatiblePreferredTrack(imgKind, 'V2'), 'V2');

  const autoResolvedForImageDroppedOnT1 = findOrExpandTrackForSpan(
    [],
    imgKind,
    0,
    4,
    undefined,
    resolveCompatiblePreferredTrack(imgKind, 'T1')
  );
  assert.equal(autoResolvedForImageDroppedOnT1, 'V1');

  // Audio dropped on T1 or V1 must auto-correct to A1
  const audKind = getExpectedTrackKindForAsset('audio');
  assert.equal(resolveCompatiblePreferredTrack(audKind, 'T1'), undefined);
  assert.equal(resolveCompatiblePreferredTrack(audKind, 'V1'), undefined);
  assert.equal(
    findOrExpandTrackForSpan([], audKind, 0, 5, undefined, resolveCompatiblePreferredTrack(audKind, 'T1')),
    'A1'
  );

  // Clip kind classifier correctly detects mis-placed image clip on T1 as expecting 'V'
  const imgAsset: MediaAsset = {
    id: 'img_auto_1',
    name: 'Portrait.png',
    type: 'image',
    url: 'blob:img',
    duration: 4,
    width: 1080,
    height: 1920,
  };
  const misplacedImageClip = createDefaultClipProps(imgAsset, 'T1', 0, 4);
  assert.equal(getExpectedTrackKindForClip(misplacedImageClip), 'V');

  const titleClip = createTitleClip('Title', 0, 3, {
    text: 'Hello',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 48,
    fontWeight: 700,
    color: '#ffffff',
    align: 'center',
    animation: 'none',
    hasScrim: false,
    scrimOpacity: 0,
  });
  assert.equal(getExpectedTrackKindForClip(titleClip), 'T');
});

test('smooth video cutout, unified silhouette/frame outline effects, and audio-caption sync hold invariants', async () => {
  const { applySilhouetteBorderToCanvas, refinePortraitConfidenceAlpha } = await import(
    '../src/utils/aiCutoutEngine'
  );

  // 1. Portrait video smoothstep eliminates faint haze while protecting solid interior and smoothing edges temporally
  assert.equal(refinePortraitConfidenceAlpha(0.1), 0, 'low-confidence background haze must clamp cleanly to 0');
  assert.equal(refinePortraitConfidenceAlpha(0.82), 255, 'solid interior portrait pixels must reach full 255');
  const midRaw = refinePortraitConfidenceAlpha(0.45);
  const smoothedMid = refinePortraitConfidenceAlpha(0.45, 220, 0.26);
  assert.ok(smoothedMid > midRaw, 'temporal smoothing must dampen frame-to-frame edge jitter');

  // 2. Unified outline effects cover both full frame borders and cutout silhouettes
  assert.equal(OUTLINE_EFFECT_PRESETS.length, 7);
  const frameCtx = createMock2dContext();
  for (const preset of OUTLINE_EFFECT_PRESETS) {
    drawUnifiedFrameBorder(frameCtx, 1280, 720, {
      effect: preset.id,
      color: preset.defaultColor,
      secondaryColor: preset.defaultSecondaryColor,
      widthPx: 8,
      roundedPx: 16,
      opacity: 1,
      timeSec: 1.25,
    });
  }
  const strokeCount = frameCtx.__ops.filter((o) => o.type === 'stroke').length;
  assert.ok(strokeCount >= OUTLINE_EFFECT_PRESETS.length, 'every outline preset must render cleanly onto frame borders');

  const silCtx = createMock2dContext();
  const mockCutoutSource = { width: 128, height: 128 } as unknown as HTMLCanvasElement;
  const mockTempCtx = createMock2dContext();
  const mockTempCanvas = {
    width: 128,
    height: 128,
    getContext: () => mockTempCtx,
  } as unknown as HTMLCanvasElement;
  const mockAuxCtx = createMock2dContext();
  const mockAuxCanvas = {
    width: 128,
    height: 128,
    getContext: () => mockAuxCtx,
  } as unknown as HTMLCanvasElement;

  for (const preset of OUTLINE_EFFECT_PRESETS) {
    applySilhouetteBorderToCanvas(
      silCtx,
      mockCutoutSource,
      128,
      128,
      preset.defaultColor,
      10,
      100,
      mockTempCanvas,
      {
        effect: preset.id,
        secondaryColor: preset.defaultSecondaryColor,
        timeSec: 0.8,
        auxCanvas: mockAuxCanvas,
      }
    );
  }
  assert.ok(
    silCtx.__ops.some((o) => o.type === 'drawImage' && o.gco === 'destination-over'),
    'every unified outline preset must draw behind transparent/cutout silhouette via destination-over'
  );

  // 3. Hardware WebAudio phase-locking + cadence-weighted word highlighting keep captions synced
  const audioLock = computeClockStep({
    playhead: 4.0,
    dt: 0.016,
    nowPerf: 4000,
    bufferWaitSince: 0,
    isAnyActiveVideoStalled: false,
    primaryAudioSample: {
      startedAtCtxTime: 10.0,
      startedAtTimelineTime: 3.5,
      currentCtxTime: 10.7, // audio hardware clock at 4.2s timeline time
      clipStartTime: 0,
      clipDuration: 15,
    },
  });
  assert.ok(audioLock.nextPlayhead > 4.05, 'playhead must pull gently toward active WebAudio hardware clock so captions stay synced');

  const words = ['Hi', 'everybody', 'welcome'];
  assert.equal(getWeightedActiveWordIndex(words, 0.1, 3.0), 0);
  assert.equal(getWeightedActiveWordIndex(words, 1.5, 3.0), 1);
  assert.equal(getWeightedActiveWordIndex(words, 2.7, 3.0), 2);
});

test('Border and Outline effects are registered by name in Effects library and render cleanly on clips', () => {
  const borderFx = VISUAL_EFFECT_PRESETS.find((e) => e.id === 'border');
  const outlineFx = VISUAL_EFFECT_PRESETS.find((e) => e.id === 'outline');
  assert.ok(borderFx && borderFx.builtIn, 'Border effect must exist and be builtIn');
  assert.equal(borderFx.label, 'Border');
  assert.ok(outlineFx && outlineFx.builtIn, 'Outline effect must exist and be builtIn');
  assert.equal(outlineFx.label, 'Outline');

  const borderPatch = buildVisualEffectClipPatch('border');
  assert.equal(borderPatch.fxPreset, 'border');
  assert.equal(borderPatch.borderEnabled, true);
  assert.equal(borderPatch.borderStyle, 'frame');

  const outlinePatch = buildVisualEffectClipPatch('outline');
  assert.equal(outlinePatch.fxPreset, 'outline');
  assert.equal(outlinePatch.borderEnabled, true);
  assert.equal(outlinePatch.borderStyle, 'auto');

  const resetPatch = buildVisualEffectClipPatch('none', outlinePatch);
  assert.equal(resetPatch.fxPreset, 'none');
  assert.equal(resetPatch.borderEnabled, false);

  const g = globalThis as unknown as Record<string, unknown>;
  const prevDoc = g.document;
  const prevImg = g.HTMLImageElement;
  const factory = createMockCanvasFactory();
  g.HTMLImageElement = MockHTMLImageElement;
  g.document = {
    createElement: (tag: string) =>
      tag === 'canvas' ? factory(1280, 720) : { setAttribute: () => {} },
    querySelector: () => null,
    head: { appendChild: () => {} },
  };

  try {
    const imgAsset: MediaAsset = {
      id: 'fx_border_img',
      name: 'photo.png',
      type: 'image',
      url: 'blob:fx-img',
      duration: 5,
      width: 1000,
      height: 1000,
    };
    const mediaMap = new Map<string, HTMLImageElement>([
      ['fx_border_img', new MockHTMLImageElement() as unknown as HTMLImageElement],
    ]);

    const borderClip: TimelineClip = {
      ...createDefaultClipProps(imgAsset, 'V1', 0, 5),
      fxPreset: 'border',
      fxIntensity: 80,
    };
    const ctxBorder = createMock2dContext();
    renderFrameToContext(ctxBorder, 1280, 720, 1.0, [borderClip], [imgAsset], mediaMap as never, {
      hideSelectionOutline: true,
    });
    const procStrokes = factory.created.flatMap((c) => {
      const sub = (c as unknown as { __ctx?: ReturnType<typeof createMock2dContext> }).__ctx;
      return sub ? sub.__ops.filter((o) => o.type === 'stroke') : [];
    });
    assert.ok(procStrokes.length >= 1, 'Border effect must draw border stroke on visual clip');

    const titleOutlineClip: TimelineClip = {
      ...createTitleClip('Outlined Text', 0, 5, {
        text: 'OUTLINE TEST',
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 54,
        fontWeight: 700,
        color: '#FFFFFF',
        align: 'center',
        animation: 'none',
        hasScrim: false,
        scrimOpacity: 0,
      }),
      fxPreset: 'outline',
      fxIntensity: 80,
    };
    const ctxTitle = createMock2dContext();
    renderFrameToContext(ctxTitle, 1280, 720, 1.0, [titleOutlineClip], [], new Map(), {
      hideSelectionOutline: true,
    });
    assert.ok(
      ctxTitle.__ops.some((o) => o.type === 'strokeText'),
      'Outline effect on text clip must render text strokeText outline'
    );
  } finally {
    g.document = prevDoc;
    g.HTMLImageElement = prevImg;
  }
});



