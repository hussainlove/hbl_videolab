const TRANSFORMERS_CDN_URL =
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.web.min.js';

interface RawImageLike {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  channels: number;
  rgb?: () => RawImageLike;
  resize: (width: number, height: number) => Promise<RawImageLike>;
}

interface TensorLike {
  data: Float32Array | Uint8Array | Int32Array | number[];
  dims: number[];
  mul?: (v: number) => TensorLike;
  to?: (dtype: string) => TensorLike;
}

interface TransformersCutoutModule {
  env: {
    allowLocalModels: boolean;
    allowRemoteModels?: boolean;
    useBrowserCache: boolean;
    useWasmCache: boolean;
  };
  AutoModel: {
    from_pretrained: (
      modelId: string,
      options?: Record<string, unknown>
    ) => Promise<(inputs: Record<string, unknown>) => Promise<Record<string, TensorLike>>>;
  };
  AutoProcessor: {
    from_pretrained: (
      modelId: string,
      options?: Record<string, unknown>
    ) => Promise<(image: RawImageLike) => Promise<{ pixel_values: TensorLike }>>;
  };
  RawImage: {
    new (
      data: Uint8ClampedArray | Uint8Array,
      width: number,
      height: number,
      channels: 1 | 2 | 3 | 4
    ): RawImageLike;
    fromTensor: (tensor: TensorLike) => Promise<RawImageLike> | RawImageLike;
  };
}

export type CutoutWorkerEnginePref = 'auto' | 'ormbg' | 'birefnet';

export interface BgCutoutWorkerRequest {
  id: string;
  type: 'preload' | 'segment';
  preferredEngine?: CutoutWorkerEnginePref;
  rgba?: Uint8ClampedArray;
  width?: number;
  height?: number;
}

export type BgCutoutWorkerResponse =
  | {
      id: string;
      type: 'progress';
      status: string;
      file?: string;
      progress?: number;
      modelId?: string;
    }
  | {
      id: string;
      type: 'ready';
      modelId: string;
    }
  | {
      id: string;
      type: 'result';
      alpha: Uint8Array;
      width: number;
      height: number;
      modelId: string;
    }
  | {
      id: string;
      type: 'error';
      message: string;
    };

interface LoadedCutoutBundle {
  enginePref: CutoutWorkerEnginePref;
  modelId: string;
  model: (inputs: Record<string, unknown>) => Promise<Record<string, TensorLike>>;
  processor: (image: RawImageLike) => Promise<{ pixel_values: TensorLike }>;
  RawImage: TransformersCutoutModule['RawImage'];
}

let transformersPromise: Promise<TransformersCutoutModule> | null = null;
let loadedBundlePromise: Promise<LoadedCutoutBundle> | null = null;
let loadedBundlePref: CutoutWorkerEnginePref | null = null;
let fetchGuardInstalled = false;

async function hasWebGpuAdapter(): Promise<boolean> {
  try {
    const nav = self.navigator as unknown as {
      gpu?: { requestAdapter?: () => Promise<unknown | null> };
    };
    if (!nav?.gpu?.requestAdapter) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function purgeCorruptCachedUrl(url: string): Promise<void> {
  if (typeof caches === 'undefined' || !url) return;
  try {
    for (const cacheName of ['transformers-cache', 'whisper-model-cache', 'onnx-wasm-cache']) {
      const cache = await caches.open(cacheName);
      await cache.delete(url);
    }
  } catch {
    // ignore cache cleanup failures
  }
}

function installWorkerFetchGuard(): void {
  if (fetchGuardInstalled || typeof self.fetch !== 'function') return;
  fetchGuardInstalled = true;
  const origFetch = self.fetch.bind(self);

  self.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const reqUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.href
        : input.url;

    const res = await origFetch(input, init);
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const isJsonUrl = /\.json(?:$|\?)/i.test(reqUrl);
    const isModelHost =
      /huggingface\.co|hf\.co|cdn\.jsdelivr\.net/i.test(reqUrl) ||
      reqUrl.startsWith(self.location.origin);

    if (isJsonUrl || (isModelHost && contentType.includes('text/html'))) {
      if (!res.ok || contentType.includes('text/html')) {
        await purgeCorruptCachedUrl(reqUrl);
        const fileName = reqUrl.split('/').pop()?.split('?')[0] || 'model file';
        throw new Error(
          `Unable to load AI cutout model file (${fileName}): HTTP ${res.status}.`
        );
      }
      if (isJsonUrl) {
        const clone = res.clone();
        const text = await clone.text();
        const trimmed = text.trimStart();
        if (!trimmed || trimmed.startsWith('<')) {
          await purgeCorruptCachedUrl(reqUrl);
          throw new Error(`Cutout model config returned HTML instead of JSON.`);
        }
      }
    }
    return res;
  };
}

async function loadTransformers(): Promise<TransformersCutoutModule> {
  installWorkerFetchGuard();
  if (!transformersPromise) {
    transformersPromise = (
      import(/* @vite-ignore */ TRANSFORMERS_CDN_URL) as Promise<TransformersCutoutModule>
    )
      .then((mod) => {
        mod.env.allowLocalModels = false;
        mod.env.allowRemoteModels = true;
        mod.env.useBrowserCache = true;
        mod.env.useWasmCache = true;
        return mod;
      })
      .catch((err) => {
        transformersPromise = null;
        throw err;
      });
  }
  return transformersPromise;
}

interface CutoutModelCandidate {
  modelId: string;
  dtype: 'fp16' | 'q8' | 'fp32';
  device: 'webgpu' | 'wasm';
  useCustomConfig: boolean;
}

function buildCutoutModelCandidates(
  pref: CutoutWorkerEnginePref,
  webGpuReady: boolean
): CutoutModelCandidate[] {
  const birefnetGroup: CutoutModelCandidate[] = [
    ...(webGpuReady
      ? [{ modelId: 'onnx-community/BiRefNet_lite-ONNX', dtype: 'fp16' as const, device: 'webgpu' as const, useCustomConfig: true }]
      : []),
    { modelId: 'onnx-community/BiRefNet_lite-ONNX', dtype: 'fp16', device: 'wasm', useCustomConfig: true },
    { modelId: 'onnx-community/BiRefNet_lite-ONNX', dtype: 'fp32', device: 'wasm', useCustomConfig: true },
  ];

  const ormbgGroup: CutoutModelCandidate[] = [
    ...(webGpuReady
      ? [{ modelId: 'onnx-community/ormbg-ONNX', dtype: 'fp16' as const, device: 'webgpu' as const, useCustomConfig: false }]
      : []),
    { modelId: 'onnx-community/ormbg-ONNX', dtype: 'q8', device: 'wasm', useCustomConfig: false },
    { modelId: 'onnx-community/ormbg-ONNX', dtype: 'fp32', device: 'wasm', useCustomConfig: false },
  ];

  const modnetFallback: CutoutModelCandidate[] = [
    { modelId: 'Xenova/modnet', dtype: 'q8', device: 'wasm', useCustomConfig: false },
    { modelId: 'Xenova/modnet', dtype: 'fp32', device: 'wasm', useCustomConfig: false },
  ];

  if (pref === 'birefnet') {
    return [...birefnetGroup, ...ormbgGroup, ...modnetFallback];
  }
  // Default 'auto' and 'ormbg': ORMBG 1024px Studio HD primary + BiRefNet_lite + MODNet safety fallback
  return [...ormbgGroup, ...birefnetGroup, ...modnetFallback];
}

async function getCutoutModelBundle(
  jobId: string,
  preferredEngine: CutoutWorkerEnginePref = 'auto'
): Promise<LoadedCutoutBundle> {
  const needsSwitch =
    loadedBundlePromise &&
    preferredEngine !== 'auto' &&
    loadedBundlePref !== preferredEngine &&
    !(loadedBundlePref === 'auto' && preferredEngine === 'ormbg');

  if (needsSwitch) {
    loadedBundlePromise = null;
  }

  if (!loadedBundlePromise) {
    loadedBundlePref = preferredEngine;
    loadedBundlePromise = (async (): Promise<LoadedCutoutBundle> => {
      const [mod, webGpuReady] = await Promise.all([
        loadTransformers(),
        hasWebGpuAdapter(),
      ]);
      const { AutoModel, AutoProcessor, RawImage } = mod;

      const progressTracker = new Map<string, number>();
      let lastReportTime = 0;

      const makeProgressCb = (modelId: string) => (info: {
        status?: string;
        file?: string;
        progress?: number;
        loaded?: number;
        total?: number;
      }) => {
        const fileKey = info?.file || 'model';
        const pct =
          typeof info?.progress === 'number'
            ? info.progress
            : info?.total && info?.loaded
            ? (info.loaded / info.total) * 100
            : undefined;
        if (typeof pct === 'number' && Number.isFinite(pct)) {
          progressTracker.set(fileKey, Math.max(0, Math.min(100, pct)));
        }
        const now = Date.now();
        if (info?.status === 'ready' || now - lastReportTime >= 160) {
          lastReportTime = now;
          const values = Array.from(progressTracker.values());
          const avg = values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : pct;
          self.postMessage({
            id: jobId,
            type: 'progress',
            status: info?.status || 'loading',
            file: info?.file,
            progress: typeof avg === 'number' ? Math.round(avg) : undefined,
            modelId,
          } satisfies BgCutoutWorkerResponse);
        }
      };

      const candidates = buildCutoutModelCandidates(preferredEngine, webGpuReady);
      let lastErr: unknown = null;
      for (const candidate of candidates) {
        progressTracker.clear();
        try {
          self.postMessage({
            id: jobId,
            type: 'progress',
            status: 'loading',
            progress: 5,
            modelId: candidate.modelId,
          } satisfies BgCutoutWorkerResponse);

          const [processor, model] = await Promise.all([
            AutoProcessor.from_pretrained(candidate.modelId, {
              progress_callback: makeProgressCb(candidate.modelId),
            }),
            AutoModel.from_pretrained(candidate.modelId, {
              dtype: candidate.dtype,
              device: candidate.device,
              ...(candidate.useCustomConfig ? { config: { model_type: 'custom' } } : {}),
              progress_callback: makeProgressCb(candidate.modelId),
            }),
          ]);

          return {
            enginePref: preferredEngine,
            modelId: candidate.modelId,
            model,
            processor,
            RawImage,
          };
        } catch (err) {
          lastErr = err;
        }
      }

      throw lastErr instanceof Error
        ? lastErr
        : new Error('Failed to load background removal AI model.');
    })().catch((err) => {
      loadedBundlePromise = null;
      loadedBundlePref = null;
      throw err;
    });
  }
  return loadedBundlePromise;
}

function cubicHermite(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const a = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3;
  const b = p0 - 2.5 * p1 + 2 * p2 - 0.5 * p3;
  const c = -0.5 * p0 + 0.5 * p2;
  const d = p1;
  return a * t * t * t + b * t * t + c * t + d;
}

function resizeAlphaBicubic(
  srcAlpha: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8Array {
  const out = new Uint8Array(dstW * dstH);
  if (srcW === dstW && srcH === dstH) {
    for (let i = 0; i < out.length; i++) {
      out[i] = Math.round(Math.max(0, Math.min(1, srcAlpha[i])) * 255);
    }
    return out;
  }

  const xScale = srcW / dstW;
  const yScale = srcH / dstH;
  const sampleAt = (sx: number, sy: number): number => {
    const cx = sx < 0 ? 0 : sx >= srcW ? srcW - 1 : sx;
    const cy = sy < 0 ? 0 : sy >= srcH ? srcH - 1 : sy;
    return srcAlpha[cy * srcW + cx];
  };

  for (let y = 0; y < dstH; y++) {
    const sy = (y + 0.5) * yScale - 0.5;
    const yInt = Math.floor(sy);
    const fy = sy - yInt;

    for (let x = 0; x < dstW; x++) {
      const sx = (x + 0.5) * xScale - 0.5;
      const xInt = Math.floor(sx);
      const fx = sx - xInt;

      const row0 = cubicHermite(
        sampleAt(xInt - 1, yInt - 1),
        sampleAt(xInt, yInt - 1),
        sampleAt(xInt + 1, yInt - 1),
        sampleAt(xInt + 2, yInt - 1),
        fx
      );
      const row1 = cubicHermite(
        sampleAt(xInt - 1, yInt),
        sampleAt(xInt, yInt),
        sampleAt(xInt + 1, yInt),
        sampleAt(xInt + 2, yInt),
        fx
      );
      const row2 = cubicHermite(
        sampleAt(xInt - 1, yInt + 1),
        sampleAt(xInt, yInt + 1),
        sampleAt(xInt + 1, yInt + 1),
        sampleAt(xInt + 2, yInt + 1),
        fx
      );
      const row3 = cubicHermite(
        sampleAt(xInt - 1, yInt + 2),
        sampleAt(xInt, yInt + 2),
        sampleAt(xInt + 1, yInt + 2),
        sampleAt(xInt + 2, yInt + 2),
        fx
      );

      const val = cubicHermite(row0, row1, row2, row3, fy);
      out[y * dstW + x] = Math.round(Math.max(0, Math.min(1, val)) * 255);
    }
  }
  return out;
}

function extractAlphaFromOutputTensor(
  tensor: TensorLike,
  dstW: number,
  dstH: number
): Uint8Array {
  const dims = tensor.dims || [];
  const raw = tensor.data;
  const outH = dims.length >= 2 ? dims[dims.length - 2] : dstH;
  const outW = dims.length >= 1 ? dims[dims.length - 1] : dstW;
  const planeLen = outH * outW;

  const floatPlane = new Float32Array(planeLen);
  let minV = Infinity;
  let maxV = -Infinity;
  const limit = Math.min(planeLen, raw.length);
  for (let i = 0; i < limit; i++) {
    const v = Number(raw[i]) || 0;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  // Handle [0..1] probabilities (ORMBG/MODNet), [0..255] bytes, or raw logits (BiRefNet)
  const isAlreadyProb = minV >= -0.05 && maxV <= 1.05;
  const isByteRange = !isAlreadyProb && minV >= 0 && maxV > 1.5 && maxV <= 255;

  for (let i = 0; i < limit; i++) {
    const v = Number(raw[i]) || 0;
    if (isAlreadyProb) {
      floatPlane[i] = Math.max(0, Math.min(1, v));
    } else if (isByteRange) {
      floatPlane[i] = Math.max(0, Math.min(1, v / 255));
    } else {
      // Sigmoid for unnormalized logits (e.g. BiRefNet_lite)
      floatPlane[i] = 1 / (1 + Math.exp(-Math.max(-24, Math.min(24, v))));
    }
  }

  return resizeAlphaBicubic(floatPlane, outW, outH, dstW, dstH);
}

self.onmessage = async (event: MessageEvent<BgCutoutWorkerRequest>) => {
  const req = event.data;
  try {
    const bundle = await getCutoutModelBundle(req.id, req.preferredEngine ?? 'auto');
    if (req.type === 'preload') {
      self.postMessage({
        id: req.id,
        type: 'ready',
        modelId: bundle.modelId,
      } satisfies BgCutoutWorkerResponse);
      return;
    }

    if (req.type === 'segment' && req.rgba && req.width && req.height) {
      const { width, height, rgba } = req;
      let rawImg = new bundle.RawImage(rgba, width, height, 4);
      if (typeof rawImg.rgb === 'function') {
        rawImg = rawImg.rgb();
      }
      const { pixel_values } = await bundle.processor(rawImg);
      const modelMeta = bundle.model as unknown as {
        main_input_name?: string;
        sessions?: { model?: { inputNames?: string[] } };
      };
      const detectedInputKey =
        modelMeta.sessions?.model?.inputNames?.[0] ||
        (modelMeta.main_input_name && modelMeta.main_input_name !== 'input_ids'
          ? modelMeta.main_input_name
          : 'input');
      let outputs: Record<string, TensorLike>;
      try {
        outputs = await bundle.model({ [detectedInputKey]: pixel_values });
      } catch (inferErr) {
        const altKey = detectedInputKey === 'pixel_values' ? 'input_image' : 'pixel_values';
        const msg = inferErr instanceof Error ? inferErr.message : String(inferErr);
        if (!msg.includes('Missing the following inputs')) throw inferErr;
        try {
          outputs = await bundle.model({ [altKey]: pixel_values });
        } catch {
          outputs = await bundle.model({ input: pixel_values });
        }
      }
      const outTensor =
        outputs.output_image ??
        outputs.output ??
        outputs.alphas ??
        outputs.logits ??
        Object.values(outputs)[0];

      if (!outTensor) {
        throw new Error('Cutout AI model returned no output matte tensor.');
      }

      const alpha = extractAlphaFromOutputTensor(outTensor, width, height);
      const workerSelf = self as unknown as {
        postMessage: (message: BgCutoutWorkerResponse, transfer?: Transferable[]) => void;
      };
      workerSelf.postMessage(
        {
          id: req.id,
          type: 'result',
          alpha,
          width,
          height,
          modelId: bundle.modelId,
        },
        [alpha.buffer as ArrayBuffer]
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({
      id: req.id,
      type: 'error',
      message,
    } satisfies BgCutoutWorkerResponse);
  }
};
