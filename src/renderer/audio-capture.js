/**
 * Dual-channel audio capture for Electron on Windows:
 * - "system": Windows WASAPI loopback via getDisplayMedia
 * - "mic": Selected microphone (or system default) via getUserMedia
 *
 * Supports BOTH:
 * 1) VAD-chunked 16kHz Mono WAV Base64 (`onChunk`) for Gemini/Groq/OpenAI/Local Whisper
 * 2) Continuous 16kHz Mono Int16 PCM Base64 (`onPcmFrame`) for sub-second WebSocket Streaming STT
 * Plus hot-plug audio device change notifications (`onDeviceChange`).
 */

function downsampleBuffer(float32Array, inputRate, targetRate = 16000) {
  if (inputRate === targetRate) return float32Array;
  const ratio = inputRate / targetRate;
  const newLength = Math.max(1, Math.round(float32Array.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(float32Array.length, Math.round((offsetResult + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      sum += float32Array[i];
      count++;
    }
    result[offsetResult] = count > 0 ? sum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function uint8ToBase64(bytes) {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function float32ToPcm16Base64(float32Samples) {
  const buf = new ArrayBuffer(float32Samples.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < float32Samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32Samples[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return uint8ToBase64(new Uint8Array(buf));
}

function encodeWavBase64(float32Samples, sampleRate = 16000) {
  const numSamples = float32Samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, float32Samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return uint8ToBase64(new Uint8Array(buffer));
}

function concatFloat32(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

class ChannelRecorder {
  constructor(sourceName, stream, options) {
    this.sourceName = sourceName;
    this.stream = stream;
    this.options = options;
    this.audioCtx = null;
    this.sourceNode = null;
    this.processorNode = null;
    this.zeroGain = null;

    this.preRoll = [];
    this.speechChunks = [];
    this.isSpeaking = false;
    this.speechStartAt = 0;
    this.lastVoiceAt = 0;
    this.stopped = false;
  }

  start() {
    this.audioCtx = new AudioContext();
    const sampleRate = this.audioCtx.sampleRate;
    const preRollMaxChunks = Math.max(2, Math.ceil((0.38 * sampleRate) / 4096));

    this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);
    this.processorNode = this.audioCtx.createScriptProcessor(4096, 1, 1);
    this.zeroGain = this.audioCtx.createGain();
    this.zeroGain.gain.value = 0;

    // Track ended listener (e.g. Bluetooth headset unplugged mid-meeting)
    for (const track of this.stream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (!this.stopped) {
          this.options.onTrackEnded?.(this.sourceName, track.label || this.sourceName);
        }
      });
    }

    this.processorNode.onaudioprocess = (event) => {
      if (this.stopped) return;
      const input = event.inputBuffer.getChannelData(0);
      const frame = new Float32Array(input.length);
      frame.set(input);

      let sumSq = 0;
      for (let i = 0; i < frame.length; i++) sumSq += frame[i] * frame[i];
      const rms = Math.sqrt(sumSq / frame.length);
      this.options.onLevel?.(this.sourceName, Math.min(1, rms * 9));

      // Continuous streaming PCM mode (Deepgram / OpenAI Realtime)
      if (this.options.isStreamingMode?.()) {
        const down = downsampleBuffer(frame, sampleRate, 16000);
        const pcm16Base64 = float32ToPcm16Base64(down);
        this.options.onPcmFrame?.({ source: this.sourceName, pcm16Base64 });
        return;
      }

      // VAD-chunked WAV mode (Gemini / Groq / OpenAI / Local Whisper)
      const now = performance.now();
      const threshold = this.options.getThreshold?.() ?? 0.014;
      const silenceMs = this.options.getSilenceMs?.() ?? 1200;
      const maxChunkMs = this.options.getMaxChunkMs?.() ?? 6500;

      if (rms >= threshold) {
        if (!this.isSpeaking) {
          this.isSpeaking = true;
          this.speechStartAt = now;
          this.speechChunks = [...this.preRoll];
        }
        this.lastVoiceAt = now;
        this.speechChunks.push(frame);
      } else if (this.isSpeaking) {
        this.speechChunks.push(frame);
        if (now - this.lastVoiceAt >= silenceMs) {
          this.flush(sampleRate, now - this.speechStartAt);
        }
      } else {
        this.preRoll.push(frame);
        if (this.preRoll.length > preRollMaxChunks) this.preRoll.shift();
      }

      if (this.isSpeaking && now - this.speechStartAt >= maxChunkMs) {
        this.flush(sampleRate, now - this.speechStartAt);
      }
    };

    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(this.zeroGain);
    this.zeroGain.connect(this.audioCtx.destination);
  }

  flush(sampleRate, durationMs) {
    const chunks = this.speechChunks;
    this.speechChunks = [];
    this.isSpeaking = false;
    this.speechStartAt = 0;
    this.preRoll = [];

    if (!chunks.length || durationMs < 420) return;

    const merged = concatFloat32(chunks);
    const downsampled = downsampleBuffer(merged, sampleRate, 16000);
    const wavBase64 = encodeWavBase64(downsampled, 16000);

    this.options.onChunk?.({
      source: this.sourceName,
      wavBase64,
      durationMs: Math.round(durationMs),
    });
  }

  stop() {
    this.stopped = true;
    try {
      if (!this.options.isStreamingMode?.() && this.isSpeaking && this.audioCtx) {
        this.flush(this.audioCtx.sampleRate, performance.now() - this.speechStartAt);
      }
    } catch (_) {}

    try {
      this.processorNode?.disconnect();
      this.sourceNode?.disconnect();
      this.zeroGain?.disconnect();
    } catch (_) {}

    try {
      this.stream?.getTracks().forEach((t) => t.stop());
    } catch (_) {}

    try {
      this.audioCtx?.close();
    } catch (_) {}

    this.options.onLevel?.(this.sourceName, 0);
  }
}

export async function listAudioInputDevices() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Microphone ${idx + 1}`,
      }));
  } catch (_) {
    return [];
  }
}

export class DualAudioCapture {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.channels = new Map();
    this.active = false;
  }

  async start({ captureSystem = true, captureMic = true, micDeviceId = '' }) {
    this.stop();
    const status = { system: false, mic: false, sources: [], errors: [] };

    if (captureSystem) {
      try {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
        displayStream.getVideoTracks().forEach((track) => track.stop());
        const audioTracks = displayStream.getAudioTracks();
        if (audioTracks.length > 0) {
          const rec = new ChannelRecorder('system', new MediaStream(audioTracks), this.callbacks);
          rec.start();
          this.channels.set('system', rec);
          status.system = true;
          status.sources.push('system');
        } else {
          status.errors.push('Audio sistem tidak tersedia pada perangkat ini.');
        }
      } catch (err) {
        status.errors.push(`Audio sistem gagal: ${err.message}`);
      }
    }

    if (captureMic) {
      try {
        const audioConstraints = {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        };
        if (micDeviceId) {
          audioConstraints.deviceId = { ideal: micDeviceId };
        }
        const micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
        const rec = new ChannelRecorder('mic', micStream, this.callbacks);
        rec.start();
        this.channels.set('mic', rec);
        status.mic = true;
        status.sources.push('mic');
      } catch (err) {
        status.errors.push(`Mikrofon gagal: ${err.message}`);
      }
    }

    this.active = this.channels.size > 0;
    return { active: this.active, ...status };
  }

  stop() {
    for (const rec of this.channels.values()) rec.stop();
    this.channels.clear();
    this.active = false;
  }
}
