const TRANSFORMERS_CDN_URL =
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.web.min.js';

interface TransformersTensor {
  data: Float32Array | Int32Array | BigInt64Array | number[];
  dims: number[];
}

interface AutomaticSpeechRecognitionPipeline {
  (
    audio: Float32Array,
    options?: Record<string, unknown>
  ): Promise<
    | { text?: string; chunks?: Array<{ text?: unknown; timestamp?: unknown }> }
    | Array<{ text?: string; chunks?: Array<{ text?: unknown; timestamp?: unknown }> }>
  >;
  model?: unknown;
  processor?: unknown;
}

interface TransformersModule {
  env: {
    allowLocalModels: boolean;
    allowRemoteModels?: boolean;
    useBrowserCache: boolean;
    useWasmCache: boolean;
  };
  pipeline: (
    task: 'automatic-speech-recognition',
    model: string,
    options?: Record<string, unknown>
  ) => Promise<AutomaticSpeechRecognitionPipeline>;
  Tensor: new (
    type: string,
    data: BigInt64Array | Float32Array | Int32Array,
    dims: number[]
  ) => TransformersTensor;
}

const WHISPER_MODEL_ID = 'onnx-community/whisper-base';

let transformersModulePromise: Promise<TransformersModule> | null = null;
let transcriberPromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
let fetchGuardInstalled = false;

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
          `Unable to load speech model file (${fileName}): server returned HTTP ${res.status} (${contentType || 'HTML'}).`
        );
      }
      if (isJsonUrl) {
        const clone = res.clone();
        const text = await clone.text();
        const trimmed = text.trimStart();
        if (!trimmed || trimmed.startsWith('<')) {
          await purgeCorruptCachedUrl(reqUrl);
          const fileName = reqUrl.split('/').pop()?.split('?')[0] || 'tokenizer.json';
          throw new Error(
            `Speech model file (${fileName}) returned HTML instead of valid JSON.`
          );
        }
        try {
          JSON.parse(trimmed);
        } catch {
          await purgeCorruptCachedUrl(reqUrl);
          const fileName = reqUrl.split('/').pop()?.split('?')[0] || 'tokenizer.json';
          throw new Error(`Speech model file (${fileName}) is incomplete or invalid JSON.`);
        }
      }
    }

    return res;
  };
}

async function loadTransformers(): Promise<TransformersModule> {
  installWorkerFetchGuard();
  if (!transformersModulePromise) {
    transformersModulePromise = (
      import(/* @vite-ignore */ TRANSFORMERS_CDN_URL) as Promise<TransformersModule>
    )
      .then((mod) => {
        mod.env.allowLocalModels = false;
        mod.env.allowRemoteModels = true;
        mod.env.useBrowserCache = true;
        mod.env.useWasmCache = true;
        return mod;
      })
      .catch((err) => {
        transformersModulePromise = null;
        throw err;
      });
  }
  return transformersModulePromise;
}

export interface WhisperWorkerRequest {
  id: string;
  type: 'preload' | 'detect-language' | 'transcribe';
  audio?: Float32Array;
  language?: string;
  task?: 'transcribe' | 'translate';
}

export interface WhisperChunk {
  text: string;
  timestamp: [number, number | null];
}

export type WhisperWorkerResponse =
  | {
      id: string;
      type: 'progress';
      status: string;
      file?: string;
      progress?: number;
    }
  | {
      id: string;
      type: 'ready';
    }
  | {
      id: string;
      type: 'language';
      detectedLanguageCode?: string;
    }
  | {
      id: string;
      type: 'result';
      text: string;
      chunks: WhisperChunk[];
      detectedLanguageCode?: string;
    }
  | {
      id: string;
      type: 'error';
      message: string;
    };

function pickLoudestSpeechWindow(audio: Float32Array, sampleRate = 16000): Float32Array {
  const maxSamples = sampleRate * 30;
  if (audio.length <= maxSamples) return audio;

  const step = sampleRate * 2;
  let bestOffset = 0;
  let bestEnergy = -1;
  for (let offset = 0; offset + maxSamples <= audio.length; offset += step) {
    let energy = 0;
    for (let i = offset; i < offset + maxSamples; i += 64) {
      const s = audio[i];
      energy += s * s;
    }
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestOffset = offset;
    }
  }
  return audio.subarray(bestOffset, bestOffset + maxSamples);
}

async function detectWhisperLanguageCode(
  transcriber: AutomaticSpeechRecognitionPipeline,
  audio: Float32Array
): Promise<string | undefined> {
  try {
    const { Tensor } = await loadTransformers();
    const model = transcriber.model as unknown as {
      generation_config?: {
        is_multilingual?: boolean;
        decoder_start_token_id?: number;
        lang_to_id?: Record<string, number>;
      };
      generate?: (options: Record<string, unknown>) => Promise<{
        sequences?: { tolist?: () => Array<Array<number | bigint>> };
        tolist?: () => Array<Array<number | bigint>>;
        [index: number]: { tolist?: () => Array<Array<number | bigint>> } | undefined;
      }>;
    };
    const processor = transcriber.processor as unknown as (
      audioInput: Float32Array
    ) => Promise<{ input_features?: unknown }>;

    const genCfg = model?.generation_config;
    if (!genCfg?.is_multilingual || !genCfg.lang_to_id || typeof model.generate !== 'function') {
      return undefined;
    }

    const startId = genCfg.decoder_start_token_id ?? 50258;
    const windowAudio = pickLoudestSpeechWindow(audio);
    const { input_features } = await processor(windowAudio);
    if (!input_features) return undefined;

    const decoderInputIds = new Tensor('int64', new BigInt64Array([BigInt(startId)]), [1, 1]);
    const generated = await model.generate({
      inputs: input_features,
      decoder_input_ids: decoderInputIds,
      max_new_tokens: 1,
    });

    const rawSeqs =
      generated?.sequences?.tolist?.() ??
      generated?.[0]?.tolist?.() ??
      generated?.tolist?.();
    const firstRow = Array.isArray(rawSeqs) ? rawSeqs[0] : undefined;
    if (!Array.isArray(firstRow) || firstRow.length < 2) return undefined;

    const detectedTokenId = Number(firstRow[1]);
    if (!Number.isFinite(detectedTokenId)) return undefined;

    for (const [token, tokenId] of Object.entries(genCfg.lang_to_id)) {
      if (Number(tokenId) === detectedTokenId) {
        return token.replace(/^<\|/, '').replace(/\|>$/, '');
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

async function getTranscriber(requestId: string): Promise<AutomaticSpeechRecognitionPipeline> {
  if (!transcriberPromise) {
    transcriberPromise = loadTransformers()
      .then(({ pipeline }) =>
        pipeline('automatic-speech-recognition', WHISPER_MODEL_ID, {
          device: 'wasm',
          dtype: {
            encoder_model: 'q8',
            decoder_model_merged: 'q8',
          },
          progress_callback: (info: {
            status?: string;
            file?: string;
            progress?: number;
          }) => {
            const msg: WhisperWorkerResponse = {
              id: requestId,
              type: 'progress',
              status: info.status || 'loading',
              file: info.file,
              progress: typeof info.progress === 'number' ? info.progress : undefined,
            };
            self.postMessage(msg);
          },
        })
      )
      .catch((err) => {
        transcriberPromise = null;
        throw err;
      });
  }
  return transcriberPromise;
}

self.addEventListener('message', async (event: MessageEvent<WhisperWorkerRequest>) => {
  const { id, type, audio, language, task } = event.data;

  try {
    const transcriber = await getTranscriber(id);

    if (type === 'preload') {
      self.postMessage({ id, type: 'ready' } satisfies WhisperWorkerResponse);
      return;
    }

    if (!audio || audio.length === 0) {
      throw new Error('No audio waveform provided for offline speech transcription.');
    }

    if (type === 'detect-language') {
      self.postMessage({
        id,
        type: 'progress',
        status: 'detecting-language',
        progress: 96,
      } satisfies WhisperWorkerResponse);
      const detectedCode = await detectWhisperLanguageCode(transcriber, audio);
      self.postMessage({
        id,
        type: 'language',
        detectedLanguageCode: detectedCode,
      } satisfies WhisperWorkerResponse);
      return;
    }

    let resolvedLanguage = language;
    if (!resolvedLanguage) {
      self.postMessage({
        id,
        type: 'progress',
        status: 'detecting-language',
        progress: 96,
      } satisfies WhisperWorkerResponse);
      resolvedLanguage = await detectWhisperLanguageCode(transcriber, audio);
    }

    const resolvedTask =
      task === 'translate' && (resolvedLanguage === 'en' || resolvedLanguage === 'english')
        ? 'transcribe'
        : task;

    self.postMessage({
      id,
      type: 'progress',
      status: 'transcribing',
      progress: 100,
    } satisfies WhisperWorkerResponse);

    const result = await transcriber(audio, {
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5,
      ...(resolvedLanguage ? { language: resolvedLanguage } : {}),
      ...(resolvedTask ? { task: resolvedTask } : {}),
    });

    const single = Array.isArray(result) ? result[0] : result;
    const chunks: WhisperChunk[] = Array.isArray(single?.chunks)
      ? single.chunks.map((c: { text?: unknown; timestamp?: unknown }) => ({
          text: typeof c.text === 'string' ? c.text : '',
          timestamp: Array.isArray(c.timestamp)
            ? [Number(c.timestamp[0]) || 0, c.timestamp[1] === null ? null : Number(c.timestamp[1]) || 0]
            : [0, null],
        }))
      : [];

    self.postMessage({
      id,
      type: 'result',
      text: typeof single?.text === 'string' ? single.text : '',
      chunks,
      detectedLanguageCode: resolvedLanguage,
    } satisfies WhisperWorkerResponse);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const sanitizedMsg =
      /unexpected token\s*['"]?</i.test(rawMsg) ||
      /not valid json/i.test(rawMsg) ||
      /^<(?:!doctype|html|head|body)/i.test(rawMsg.trimStart())
        ? 'Offline Whisper model files (tokenizer.json) could not be downloaded cleanly from CDN. Switching to offline speech timing sync.'
        : rawMsg;

    const offlineHint =
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'Offline Whisper Base model is not cached yet. Connect once and run Offline Whisper Base (~75MB) to cache it for offline use.'
        : sanitizedMsg;

    self.postMessage({
      id,
      type: 'error',
      message: offlineHint || 'Offline speech transcription failed.',
    } satisfies WhisperWorkerResponse);
  }
});
