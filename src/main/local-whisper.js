const path = require('path');
const fs = require('fs');
const { app } = require('electron');

const LOCAL_WHISPER_MODELS = [
  { id: 'onnx-community/whisper-tiny', label: 'Whisper Tiny (~40 MB — Paling Cepat CPU)' },
  { id: 'onnx-community/whisper-base', label: 'Whisper Base (~75 MB — Seimbang ID/EN)' },
  { id: 'onnx-community/whisper-small', label: 'Whisper Small (~240 MB — Akurasi Tinggi)' },
];

const WHISPER_LANG_MAP = {
  id: 'indonesian',
  en: 'english',
  ja: 'japanese',
  zh: 'chinese',
  ko: 'korean',
  ms: 'malay',
  es: 'spanish',
  de: 'german',
  fr: 'french',
  ar: 'arabic',
};

/**
 * Decode 16kHz Mono 16-bit PCM WAV buffer -> Float32Array [-1, 1] without FFmpeg.
 */
function wavBufferToFloat32(wavBuffer) {
  // Locate "data" chunk cleanly in case extra WAV headers exist
  let dataOffset = 44;
  for (let i = 12; i < Math.min(wavBuffer.length - 8, 256); i++) {
    if (
      wavBuffer[i] === 0x64 &&
      wavBuffer[i + 1] === 0x61 &&
      wavBuffer[i + 2] === 0x74 &&
      wavBuffer[i + 3] === 0x61
    ) {
      dataOffset = i + 8;
      break;
    }
  }
  const sampleCount = Math.floor((wavBuffer.length - dataOffset) / 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = wavBuffer.readInt16LE(dataOffset + i * 2);
    float32[i] = int16 / 32768.0;
  }
  return float32;
}

class LocalWhisperEngine {
  constructor() {
    this.pipelinePromise = null;
    this.loadedModelId = null;
    this.status = { state: 'idle', model: '', progress: 0, message: 'Belum dimuat' };
  }

  getCacheDir() {
    const dir = path.join(app.getPath('userData'), 'whisper-models');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  getStatus() {
    return { ...this.status, cacheDir: this.getCacheDir() };
  }

  async ensureLoaded(modelId, onStatus) {
    const target = modelId || 'onnx-community/whisper-base';
    if (this.pipelinePromise && this.loadedModelId === target) {
      return this.pipelinePromise;
    }

    this.loadedModelId = target;
    const emit = (patch) => {
      this.status = { ...this.status, model: target, ...patch };
      onStatus?.(this.status);
    };

    emit({ state: 'loading', progress: 0, message: `Memuat model lokal ${target}...` });

    this.pipelinePromise = (async () => {
      try {
        const transformers = await import('@huggingface/transformers');
        transformers.env.cacheDir = this.getCacheDir();
        transformers.env.allowRemoteModels = true;
        transformers.env.allowLocalModels = true;

        const transcriber = await transformers.pipeline('automatic-speech-recognition', target, {
          dtype: {
            encoder_model: 'fp32',
            decoder_model_merged: 'q4',
          },
          device: 'cpu',
          progress_callback: (info) => {
            if (info?.status === 'progress' && typeof info.progress === 'number') {
              emit({
                state: 'downloading',
                progress: Math.round(info.progress),
                file: info.file || '',
                message: `Mengunduh ${info.file || target} (${Math.round(info.progress)}%)`,
              });
            } else if (info?.status === 'ready') {
              emit({ state: 'ready', progress: 100, message: `Model lokal ${target} siap (100% offline)` });
            }
          },
        });

        emit({ state: 'ready', progress: 100, message: `Model lokal ${target} siap (100% offline)` });
        return transcriber;
      } catch (err) {
        this.pipelinePromise = null;
        this.loadedModelId = null;
        emit({ state: 'error', progress: 0, message: `Gagal memuat Local Whisper: ${err.message}` });
        throw err;
      }
    })();

    return this.pipelinePromise;
  }

  async transcribeWav({ wavBase64, modelId, languageCode, onStatus }) {
    const transcriber = await this.ensureLoaded(modelId, onStatus);
    const wavBuf = Buffer.from(wavBase64, 'base64');
    const audioFloat32 = wavBufferToFloat32(wavBuf);

    const opts = {
      task: 'transcribe',
      return_timestamps: false,
    };

    const shortCode = (languageCode || '').split('-')[0].toLowerCase();
    if (shortCode && WHISPER_LANG_MAP[shortCode]) {
      opts.language = WHISPER_LANG_MAP[shortCode];
    }

    const result = await transcriber(audioFloat32, opts);
    const text = (result?.text || '').replace(/\s+/g, ' ').trim();
    return { text, provider: `local-whisper/${this.loadedModelId}` };
  }
}

module.exports = { LocalWhisperEngine, LOCAL_WHISPER_MODELS, wavBufferToFloat32 };
