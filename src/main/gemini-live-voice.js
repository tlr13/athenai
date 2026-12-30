const { MODES, DEFAULT_SAMPLE_PROFILE } = require('./presets');

let genaiModPromise = null;
async function getGenAI() {
  if (!genaiModPromise) {
    genaiModPromise = import('@google/genai');
  }
  return genaiModPromise;
}

function isTinyZeroPcm(base64) {
  if (!base64) return true;
  const buf = Buffer.from(base64, 'base64');
  if (buf.length <= 4) {
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] !== 0) return false;
    }
    return true;
  }
  return false;
}

/**
 * Native real-time audio-to-audio Voice Studio session powered by `gemini-live-1`
 * over BidiGenerateContent WebSocket (`v1beta`).
 * - Input: 16kHz 16-bit LE mono PCM (`audio/pcm;rate=16000`) + optional text turns
 * - Output: 24kHz 16-bit LE mono PCM audio stream + live input & output transcriptions + barge-in
 */
class GeminiLiveVoiceManager {
  constructor() {
    this.session = null;
    this.closed = true;
    this.keepAliveTimer = null;
    this.lastSendAt = 0;
    this.currentAiText = '';
    this.currentUserText = '';
  }

  async start({
    config,
    simType = 'interview',
    interviewLanguage = 'English (US)',
    userLanguage = 'English (US)',
    cvProfile = '',
    voice = 'Fola',
    callbacks = {},
  }) {
    this.stop();

    const apiKey = (config.apiKeys?.gemini || '').trim();
    if (!apiKey) {
      throw new Error('Gemini API key belum diisi untuk mode Live Native Audio (gemini-live-1).');
    }

    const modeDef = MODES[simType] || MODES.interview;
    const effectiveCv = (cvProfile || config.userProfile || DEFAULT_SAMPLE_PROFILE).trim();
    const candidateName = (config.userName || 'Candidate').trim();
    const jdPart = (config.jobDescription || '').trim()
      ? `\nJOB DESCRIPTION / AGENDA:\n"""\n${config.jobDescription.trim().slice(0, 3500)}\n"""`
      : '';
    const coPart = (config.companyBrief || '').trim()
      ? `\nCOMPANY / CLIENT CONTEXT:\n"""\n${config.companyBrief.trim().slice(0, 2500)}\n"""`
      : '';

    const systemInstruction = `${modeDef.simSystemPrompt}

LANGUAGE: Speak naturally and strictly in ${interviewLanguage}. The candidate may speak in ${userLanguage}.
CANDIDATE / USER NAME: ${candidateName}
CANDIDATE CV / CONTEXT:
"""
${effectiveCv.slice(0, 6000)}
"""${jdPart}${coPart}

VOICE CALL RULES:
- Keep every response crisp and conversational (1 to 3 short spoken sentences, no lists, no markdown).
- Ask one clear question at a time and listen carefully to the user's answer.
- React warmly and realistically before asking a smart follow-up question.`;

    const voiceName = voice && voice !== 'windows-local' ? voice : 'Fola';
    const { GoogleGenAI, Modality } = await getGenAI();
    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });

    this.closed = false;
    this.currentAiText = '';
    this.currentUserText = '';

    const session = await ai.live.connect({
      model: 'gemini-live-1',
      config: {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
        systemInstruction: { parts: [{ text: systemInstruction }] },
      },
      callbacks: {
        onopen: () => {
          if (!this.closed) {
            callbacks.onStatus?.({ state: 'connected', model: 'gemini-live-1', voice: voiceName });
          }
        },
        onmessage: (msg) => {
          if (this.closed) return;
          const sc = msg?.serverContent;
          if (!sc) return;

          // Barge-in / user interrupted AI mid-sentence
          if (sc.interrupted) {
            const partialAi = this.currentAiText.trim();
            this.currentAiText = '';
            callbacks.onInterrupted?.({ partialAi });
          }

          // Live user speech transcription (word-by-word)
          if (sc.inputTranscription?.text) {
            const delta = sc.inputTranscription.text;
            this.currentUserText += delta;
            callbacks.onInputTranscript?.({
              delta,
              text: this.currentUserText.replace(/\s+/g, ' ').trim(),
            });
          }

          // Live AI voice audio chunks (24kHz 16-bit LE mono PCM)
          if (sc.modelTurn?.parts?.length) {
            // Once AI starts replying, finalize any pending user speech turn cleanly
            if (this.currentUserText.trim()) {
              const finalizedUser = this.currentUserText.replace(/\s+/g, ' ').trim();
              this.currentUserText = '';
              callbacks.onUserTurnFinal?.({ text: finalizedUser });
            }

            for (const part of sc.modelTurn.parts) {
              if (part.inlineData?.data && !isTinyZeroPcm(part.inlineData.data)) {
                callbacks.onAudioChunk?.({ pcm24kBase64: part.inlineData.data });
              }
            }
          }

          // Live AI speech transcription (word-by-word)
          if (sc.outputTranscription?.text) {
            const delta = sc.outputTranscription.text;
            this.currentAiText += delta;
            callbacks.onOutputTranscript?.({
              delta,
              text: this.currentAiText.replace(/\s+/g, ' ').trim(),
            });
          }

          // Turn completion
          if (sc.turnComplete) {
            const finalizedAi = this.currentAiText.replace(/\s+/g, ' ').trim();
            this.currentAiText = '';
            callbacks.onTurnComplete?.({ aiText: finalizedAi });
          }
        },
        onerror: (err) => {
          if (!this.closed) {
            callbacks.onError?.({ message: err?.message || 'Gemini Live connection error' });
          }
        },
        onclose: (ev) => {
          clearInterval(this.keepAliveTimer);
          if (!this.closed) {
            this.closed = true;
            callbacks.onClose?.({ code: ev?.code, reason: ev?.reason || '' });
          }
        },
      },
    });

    if (this.closed) {
      try { session.close(); } catch (_) {}
      return { active: false };
    }

    this.session = session;
    this.lastSendAt = Date.now();

    // Send silent PCM keepalive every 25s when mic is muted to prevent 120s idle timeout
    const silentB64 = Buffer.alloc(640).toString('base64');
    this.keepAliveTimer = setInterval(() => {
      if (!this.closed && this.session && Date.now() - this.lastSendAt > 24000) {
        try {
          this.lastSendAt = Date.now();
          this.session.sendRealtimeInput({
            audio: { data: silentB64, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch (_) {}
      }
    }, 22000);

    // Trigger immediate natural opening greeting & first question
    session.sendClientContent({
      turns: [
        {
          role: 'user',
          parts: [
            {
              text: `Begin the ${modeDef.name} session now. Greet ${candidateName} warmly in ${interviewLanguage} and ask your opening question in 1–2 natural sentences.`,
            },
          ],
        },
      ],
      turnComplete: true,
    });

    return { active: true, model: 'gemini-live-1', voice: voiceName };
  }

  sendPcm16k(pcm16Base64) {
    if (this.closed || !this.session || !pcm16Base64) return;
    try {
      this.lastSendAt = Date.now();
      this.session.sendRealtimeInput({
        audio: { data: pcm16Base64, mimeType: 'audio/pcm;rate=16000' },
      });
    } catch (_) {}
  }

  sendTextTurn(text) {
    if (this.closed || !this.session || !text) return;
    try {
      this.lastSendAt = Date.now();
      this.session.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: String(text) }] }],
        turnComplete: true,
      });
    } catch (_) {}
  }

  stop() {
    this.closed = true;
    clearInterval(this.keepAliveTimer);
    this.keepAliveTimer = null;
    this.currentAiText = '';
    this.currentUserText = '';
    if (this.session) {
      try { this.session.close(); } catch (_) {}
      this.session = null;
    }
  }
}

module.exports = { GeminiLiveVoiceManager, isTinyZeroPcm };
