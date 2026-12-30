const WebSocket = require('ws');

let genaiModulePromise = null;
async function getGenAIModule() {
  if (!genaiModulePromise) {
    genaiModulePromise = import('@google/genai');
  }
  return genaiModulePromise;
}

/**
 * Linearly resample 16kHz Int16 mono PCM -> 24kHz Int16 mono PCM
 * (required by OpenAI Realtime Transcription API).
 */
function resample16kTo24kInt16(buf16k) {
  const inSamples = new Int16Array(buf16k.buffer, buf16k.byteOffset, Math.floor(buf16k.byteLength / 2));
  const outLen = Math.round(inSamples.length * 1.5);
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcIdx = i / 1.5;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(inSamples.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    out[i] = Math.round(inSamples[i0] * (1 - frac) + inSamples[i1] * frac);
  }
  return Buffer.from(out.buffer);
}

/**
 * Real-time word-by-word streaming STT powered by Google Gemini (`gemini-transcribe-live-1`)
 * over BidiGenerateContent WebSocket (`v1beta`, 88 languages, up to 1,000 custom vocabulary terms).
 */
class GeminiLiveTranscribeChannel {
  constructor({ source, apiKey, language, keyterms, onInterim, onFinal, onStatus, onError }) {
    this.source = source;
    this.apiKey = apiKey;
    this.language = language;
    this.keyterms = keyterms || [];
    this.onInterim = onInterim;
    this.onFinal = onFinal;
    this.onStatus = onStatus;
    this.onError = onError;

    this.session = null;
    this.ready = false;
    this.closed = false;
    this.pendingQueue = [];
    this.lastSendAt = Date.now();
    this.keepAliveTimer = null;
    this.renewTimer = null;
    this.lastInterim = '';
  }

  async start() {
    if (this.closed) return;
    try {
      const { GoogleGenAI, Modality } = await getGenAIModule();
      const ai = new GoogleGenAI({
        apiKey: this.apiKey,
        httpOptions: { apiVersion: 'v1beta' },
      });

      const transcriptionCfg = {};
      if (this.language) {
        transcriptionCfg.languageCodes = [this.language];
      }
      if (this.keyterms.length) {
        transcriptionCfg.customVocabulary = this.keyterms.slice(0, 1000);
      }

      const session = await ai.live.connect({
        model: 'gemini-transcribe-live-1',
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: transcriptionCfg,
        },
        callbacks: {
          onopen: () => {
            if (this.closed) return;
            this.ready = true;
            this.onStatus?.({ source: this.source, state: 'connected', provider: 'gemini-transcribe-live-1' });
          },
          onmessage: (msg) => {
            if (this.closed) return;
            const sc = msg?.serverContent;
            if (!sc) return;

            if (sc.interimInputTranscription?.text !== undefined) {
              const interim = String(sc.interimInputTranscription.text || '').replace(/\s+/g, ' ').trim();
              if (interim && interim !== this.lastInterim) {
                this.lastInterim = interim;
                this.onInterim?.({ source: this.source, text: interim });
              }
            }

            if (sc.inputTranscription?.text !== undefined) {
              const finalText = String(sc.inputTranscription.text || '').replace(/\s+/g, ' ').trim();
              this.lastInterim = '';
              this.onInterim?.({ source: this.source, text: '' });
              if (finalText) {
                this.onFinal?.({ source: this.source, text: finalText, provider: 'gemini-transcribe-live-1' });
              }
            }
          },
          onerror: (err) => {
            if (!this.closed) {
              this.onError?.({
                source: this.source,
                message: `Gemini Live Transcribe error: ${err?.message || 'connection error'}`,
              });
            }
          },
          onclose: (ev) => {
            this.ready = false;
            clearInterval(this.keepAliveTimer);
            clearTimeout(this.renewTimer);
            if (!this.closed && ev?.code !== 1000) {
              // Transparently reconnect after brief pause if session dropped mid-meeting
              setTimeout(() => {
                if (!this.closed) this.start();
              }, 1200);
            }
          },
        },
      });

      if (this.closed) {
        try { session.close(); } catch (_) {}
        return;
      }

      this.session = session;
      this.ready = true;

      // Flush queued frames captured during handshake
      while (this.pendingQueue.length > 0 && this.ready) {
        const b64 = this.pendingQueue.shift();
        this.sendBase64(b64);
      }

      // Send tiny silent PCM keepalive every 25s if idle (prevents 120s inactivity timeout)
      const silentPcmB64 = Buffer.alloc(640).toString('base64');
      this.keepAliveTimer = setInterval(() => {
        if (this.ready && !this.closed && Date.now() - this.lastSendAt > 20000) {
          this.sendBase64(silentPcmB64);
        }
      }, 22000);

      // Proactively refresh before 10-minute session cap (at 9 min)
      this.renewTimer = setTimeout(() => {
        if (!this.closed) {
          this.reconnectClean();
        }
      }, 540000);
    } catch (err) {
      if (!this.closed) {
        this.onError?.({
          source: this.source,
          message: `Gagal menghubungkan Gemini Live Transcribe: ${err.message}`,
        });
      }
    }
  }

  reconnectClean() {
    clearInterval(this.keepAliveTimer);
    clearTimeout(this.renewTimer);
    this.ready = false;
    try { this.session?.close(); } catch (_) {}
    this.session = null;
    if (!this.closed) this.start();
  }

  sendBase64(pcm16Base64) {
    if (!this.session || !this.ready || this.closed) {
      if (this.pendingQueue.length < 25) this.pendingQueue.push(pcm16Base64);
      return;
    }
    try {
      this.lastSendAt = Date.now();
      this.session.sendRealtimeInput({
        audio: { data: pcm16Base64, mimeType: 'audio/pcm;rate=16000' },
      });
    } catch (_) {}
  }

  sendPcm16(buffer) {
    this.sendBase64(buffer.toString('base64'));
  }

  stop() {
    this.closed = true;
    this.ready = false;
    clearInterval(this.keepAliveTimer);
    clearTimeout(this.renewTimer);
    this.pendingQueue = [];
    if (this.session) {
      try {
        this.session.sendRealtimeInput({ audioStreamEnd: true });
      } catch (_) {}
      try {
        this.session.close();
      } catch (_) {}
      this.session = null;
    }
  }
}

class DeepgramStreamChannel {
  constructor({ source, apiKey, language, keyterms, onInterim, onFinal, onStatus, onError }) {
    this.source = source;
    this.apiKey = apiKey;
    this.language = language;
    this.keyterms = keyterms || [];
    this.onInterim = onInterim;
    this.onFinal = onFinal;
    this.onStatus = onStatus;
    this.onError = onError;
    this.ws = null;
    this.keepAliveTimer = null;
    this.finalBuffer = [];
    this.closed = false;
  }

  start() {
    const params = new URLSearchParams({
      model: 'nova-3',
      encoding: 'linear16',
      sample_rate: '16000',
      channels: '1',
      interim_results: 'true',
      smart_format: 'true',
      punctuate: 'true',
      endpointing: '380',
      utterance_end_ms: '1100',
      language: this.language ? this.language.split('-')[0] : 'multi',
    });

    for (const term of this.keyterms.slice(0, 25)) {
      if (term.trim()) params.append('keyterm', term.trim());
    }

    const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;
    this.ws = new WebSocket(url, { headers: { Authorization: `Token ${this.apiKey}` } });

    this.ws.on('open', () => {
      this.onStatus?.({ source: this.source, state: 'connected', provider: 'deepgram-nova-3' });
      this.keepAliveTimer = setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'KeepAlive' }));
        }
      }, 8000);
    });

    this.ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'Results') {
          const alt = msg.channel?.alternatives?.[0];
          const text = (alt?.transcript || '').trim();
          if (!text) {
            if (msg.speech_final && this.finalBuffer.length) this.flushFinal();
            return;
          }
          if (msg.is_final) {
            this.finalBuffer.push(text);
            if (msg.speech_final) this.flushFinal();
            else this.onInterim?.({ source: this.source, text: this.finalBuffer.join(' ') });
          } else {
            const combined = [...this.finalBuffer, text].join(' ').trim();
            this.onInterim?.({ source: this.source, text: combined });
          }
        } else if (msg.type === 'UtteranceEnd') {
          if (this.finalBuffer.length) this.flushFinal();
        }
      } catch (_) {}
    });

    this.ws.on('error', (err) => {
      if (!this.closed) this.onError?.({ source: this.source, message: `Deepgram WS error: ${err.message}` });
    });

    this.ws.on('close', (code) => {
      clearInterval(this.keepAliveTimer);
      if (!this.closed && code !== 1000) this.onStatus?.({ source: this.source, state: 'closed', code });
    });
  }

  flushFinal() {
    const merged = this.finalBuffer.join(' ').replace(/\s+/g, ' ').trim();
    this.finalBuffer = [];
    this.onInterim?.({ source: this.source, text: '' });
    if (merged) this.onFinal?.({ source: this.source, text: merged, provider: 'deepgram-nova-3' });
  }

  sendPcm16(buffer) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(buffer);
  }

  stop() {
    this.closed = true;
    clearInterval(this.keepAliveTimer);
    if (this.finalBuffer.length) this.flushFinal();
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'CloseStream' }));
        this.ws.close(1000);
      } catch (_) {}
      this.ws = null;
    }
  }
}

class OpenAIRealtimeStreamChannel {
  constructor({ source, apiKey, language, keyterms, onInterim, onFinal, onStatus, onError }) {
    this.source = source;
    this.apiKey = apiKey;
    this.language = language;
    this.keyterms = keyterms || [];
    this.onInterim = onInterim;
    this.onFinal = onFinal;
    this.onStatus = onStatus;
    this.onError = onError;
    this.ws = null;
    this.partial = '';
    this.closed = false;
  }

  start() {
    const url = 'wss://api.openai.com/v1/realtime?intent=transcription';
    this.ws = new WebSocket(url, {
      headers: { Authorization: `Bearer ${this.apiKey}`, 'OpenAI-Beta': 'realtime=v1' },
    });

    this.ws.on('open', () => {
      const cfg = { model: 'gpt-4o-mini-transcribe' };
      if (this.language) cfg.language = this.language.split('-')[0];
      if (this.keyterms.length) cfg.prompt = this.keyterms.slice(0, 60).join(', ');
      this.ws.send(
        JSON.stringify({
          type: 'transcription_session.update',
          session: {
            input_audio_format: 'pcm16',
            input_audio_transcription: cfg,
            turn_detection: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300, silence_duration_ms: 600 },
          },
        })
      );
      this.onStatus?.({ source: this.source, state: 'connected', provider: 'openai-realtime' });
    });

    this.ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'conversation.item.input_audio_transcription.delta') {
          this.partial += msg.delta || '';
          if (this.partial.trim()) this.onInterim?.({ source: this.source, text: this.partial.trim() });
        } else if (msg.type === 'conversation.item.input_audio_transcription.completed') {
          const finalText = (msg.transcript || this.partial || '').replace(/\s+/g, ' ').trim();
          this.partial = '';
          this.onInterim?.({ source: this.source, text: '' });
          if (finalText) this.onFinal?.({ source: this.source, text: finalText, provider: 'openai-realtime' });
        } else if (msg.type === 'error') {
          this.onError?.({ source: this.source, message: `OpenAI Realtime: ${msg.error?.message || 'error'}` });
        }
      } catch (_) {}
    });

    this.ws.on('error', (err) => {
      if (!this.closed) this.onError?.({ source: this.source, message: `OpenAI Realtime WS: ${err.message}` });
    });

    this.ws.on('close', () => {
      this.partial = '';
    });
  }

  sendPcm16(buffer16k) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const pcm24k = resample16kTo24kInt16(buffer16k);
      this.ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: pcm24k.toString('base64') }));
    }
  }

  stop() {
    this.closed = true;
    if (this.ws) {
      try { this.ws.close(1000); } catch (_) {}
      this.ws = null;
    }
  }
}

class StreamingSTTManager {
  constructor() {
    this.channels = new Map();
  }

  start({ provider, sources, apiKey, language, keyterms, onInterim, onFinal, onStatus, onError }) {
    this.stopAll();
    if (!apiKey) {
      const label =
        provider === 'gemini-live-stream'
          ? 'Google Gemini'
          : provider === 'deepgram-stream'
            ? 'Deepgram'
            : 'OpenAI';
      throw new Error(`API key ${label} belum diisi untuk live streaming STT.`);
    }

    const ChannelClass =
      provider === 'gemini-live-stream'
        ? GeminiLiveTranscribeChannel
        : provider === 'deepgram-stream'
          ? DeepgramStreamChannel
          : OpenAIRealtimeStreamChannel;

    for (const source of sources) {
      const ch = new ChannelClass({
        source,
        apiKey,
        language,
        keyterms,
        onInterim,
        onFinal,
        onStatus,
        onError,
      });
      ch.start();
      this.channels.set(source, ch);
    }
    return { active: true, provider, sources };
  }

  pushAudio(source, pcm16Base64) {
    const ch = this.channels.get(source);
    if (!ch || !pcm16Base64) return;
    if (typeof ch.sendBase64 === 'function') {
      ch.sendBase64(pcm16Base64);
    } else {
      ch.sendPcm16(Buffer.from(pcm16Base64, 'base64'));
    }
  }

  stopAll() {
    for (const ch of this.channels.values()) ch.stop();
    this.channels.clear();
  }
}

module.exports = { StreamingSTTManager, resample16kTo24kInt16 };
