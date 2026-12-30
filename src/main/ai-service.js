const { execFile } = require('child_process');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { PROVIDERS, MODES, DEFAULT_SAMPLE_PROFILE } = require('./presets');

let genaiModulePromise = null;
async function getGoogleGenAI() {
  if (!genaiModulePromise) {
    genaiModulePromise = import('@google/genai');
  }
  const mod = await genaiModulePromise;
  return mod.GoogleGenAI;
}

const HALLUCINATION_PATTERNS = [
  /^\.+$/,
  /^\[blank_audio\]$/i,
  /^\(silence\)$/i,
  /^\(no speech\)$/i,
  /^\[music\]$/i,
  /^\(music\)$/i,
  /^thank you\.?$/i,
  /^thanks for watching\.?!*$/i,
  /^subscribe\.?!*$/i,
  /^you$/i,
  /^bye\.?$/i,
  /^mbc\s+뉴스/i,
  /^ご視聴ありがとうございました/,
];

function cleanTranscriptText(text) {
  if (!text) return '';
  const trimmed = String(text).replace(/\s+/g, ' ').trim();
  if (trimmed.length < 2) return '';
  for (const rx of HALLUCINATION_PATTERNS) {
    if (rx.test(trimmed)) return '';
  }
  return trimmed;
}

/**
 * Extracts explicit Custom Vocabulary terms + high-signal technical/proper terms
 * from CV, Job Description, and Company Brief to bias STT engines.
 */
function buildVocabularyList(config) {
  const seen = new Set();
  const terms = [];
  const add = (t) => {
    const clean = String(t || '').trim();
    if (clean.length < 2 || clean.length > 48) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(clean);
  };

  // Explicit user dictionary first (highest priority)
  const rawVocab = (config.customVocabulary || '').split(/[\n,;]+/);
  for (const item of rawVocab) add(item);

  // Auto-harvest uppercase acronyms & CamelCase tech terms from CV / JD / Company Brief
  const contextBlob = `${config.userProfile || ''}\n${config.jobDescription || ''}\n${config.companyBrief || ''}`;
  const techMatches = contextBlob.match(/\b([A-Z]{2,}[A-Za-z0-9+.#-]*|[A-Z][a-z]+[A-Z][A-Za-z0-9]*)\b/g) || [];
  for (const m of techMatches) {
    if (terms.length >= 120) break;
    add(m);
  }
  return terms;
}

function buildLongTermMemoryBlock(sessions = []) {
  if (!Array.isArray(sessions) || !sessions.length) return '';
  const recent = sessions.slice(0, 3);
  const snippets = recent
    .map((s) => {
      const dateStr = new Date(s.createdAt || Date.now()).toISOString().slice(0, 10);
      const summaryLine = s.notes
        ? s.notes.replace(/\s+/g, ' ').slice(0, 260)
        : (s.messages || [])
            .slice(-4)
            .map((m) => `${m.speaker || m.role}: ${m.text}`)
            .join(' | ')
            .slice(0, 260);
      return `- [${dateStr}] ${s.categoryLabel || s.type} — ${s.title}: ${summaryLine}`;
    })
    .filter(Boolean);
  return snippets.length
    ? `\nRECENT SESSION MEMORY (reference past rounds/decisions if relevant):\n${snippets.join('\n')}`
    : '';
}

function detectUtteranceLanguage(text) {
  const clean = String(text || '').toLowerCase();
  if (!clean.trim()) return '';
  if (/[\u3040-\u30ff]/.test(clean)) return 'Japanese';
  if (/[\uac00-\ud7af]/.test(clean)) return 'Korean';
  if (/[\u4e00-\u9fff]/.test(clean)) return 'Mandarin Chinese';

  const words = clean.replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (words.length < 3) return '';

  const idSet = new Set([
    'saya', 'anda', 'kamu', 'yang', 'untuk', 'dengan', 'bagaimana', 'bisa', 'dapat',
    'apa', 'tidak', 'dari', 'dalam', 'ini', 'itu', 'atau', 'pada', 'tolong', 'jelaskan',
    'ceritakan', 'pengalaman', 'kerja', 'perusahaan', 'posisi', 'mengapa', 'kenapa',
    'kapan', 'dimana', 'sudah', 'belum', 'akan', 'juga', 'karena', 'sebagai', 'tentang',
  ]);
  const enSet = new Set([
    'the', 'you', 'your', 'about', 'what', 'how', 'could', 'would', 'should', 'with',
    'this', 'that', 'from', 'for', 'are', 'have', 'can', 'tell', 'please', 'walk',
    'describe', 'experience', 'role', 'team', 'project', 'why', 'when', 'where',
    'been', 'will', 'also', 'because', 'background', 'introduce', 'yourself', 'great',
    'meet', 'today', 'started', 'specifically', 'drew', 'handle', 'handled', 'situation',
  ]);

  let idHits = 0;
  let enHits = 0;
  for (const w of words) {
    if (idSet.has(w)) idHits += 1;
    if (enSet.has(w)) enHits += 1;
  }
  if (enHits >= 2 && enHits > idHits) return 'English';
  if (idHits >= 2 && idHits > enHits) return 'Bahasa Indonesia';
  return '';
}

function buildSystemInstruction(
  config,
  {
    drawDiagram = false,
    recentSessions = [],
    activeCv = '',
    answerStyle = null,
    includeFollowUps = false,
    detectedLanguage = '',
  } = {}
) {
  const modeDef = MODES[config.mode] || MODES.interview;
  const basePrompt =
    config.mode === 'custom' && config.customSystemPrompt?.trim()
      ? config.customSystemPrompt.trim()
      : modeDef.systemPrompt;

  const style = answerStyle || config.answerStyle || 'natural';
  const useBullets = style === 'bullets' || drawDiagram || config.drawDiagramMode || config.mode === 'technical';

  const resolvedLang =
    config.outputLanguage && config.outputLanguage !== 'auto'
      ? config.outputLanguage
      : detectedLanguage || '';

  const openerExamples =
    resolvedLang === 'Bahasa Indonesia'
      ? '"Terima kasih sudah bertanya. Saya...", "Baik, jadi..."'
      : '"Thanks for asking. I\'m...", "Sure, so..."';

  const sections = [basePrompt];

  if (!useBullets) {
    sections.push(`
SPOKEN DELIVERY FORMAT (STRICT):
- Write ONE cohesive, natural, first-person spoken paragraph (about 85 to 135 words) the user can read straight aloud to the speaker.
- Open immediately with a natural human phrase (${openerExamples}).
- Use plain, warm, grounded everyday speech ("Most recently, I spent...", "In that role, I also...", "Before that...", "I'm comfortable working with...").
- STRICTLY FORBIDDEN: bullet points, numbered lists, bold section headers ("**My Foundation:**"), markdown headings, em-dashes ("—"), stage directions, or meta-commentary ("Here is what you can say:").
- STRICTLY AVOID robotic AI clichés such as "Great question!", "thrive in the space between", "turning complex moving parts into", "testament to", "delve into", "synergy", "spearheaded", or "natural next step".
- Ground every claim in concrete roles, companies, durations, education, and tools from the user's CV/profile below. Output ONLY the exact words to speak aloud.`);
  } else {
    sections.push(`
BULLET DELIVERY FORMAT:
- Open with 1 short, natural spoken sentence (no em-dashes or AI clichés).
- Follow with 3 crisp scannable bullet points using **bold lead-in keywords** grounded strictly in the user's CV/profile.`);
  }

  if (drawDiagram || config.drawDiagramMode || config.mode === 'technical') {
    sections.push(
      `\nVISUAL DIAGRAMS (Mermaid): When explaining a system architecture, data flow, sequence, or multi-step workflow (or whenever explicitly requested), include ONE clean fenced \`\`\`mermaid code block using \`flowchart LR\`, \`flowchart TD\`, or \`sequenceDiagram\`. Quote node labels containing parentheses or special characters (e.g., A["API Gateway (Auth)"]). Keep diagrams clean with 5–10 clear nodes.`
    );
  }

  const effectiveProfile = (
    activeCv ||
    config.userProfile ||
    (config.mode === 'interview' ? DEFAULT_SAMPLE_PROFILE : '')
  ).trim();

  if (effectiveProfile) {
    sections.push(`\nUSER CV / CANDIDATE PROFILE:\n"""\n${effectiveProfile.slice(0, 8000)}\n"""`);
  }
  if ((config.jobDescription || '').trim()) {
    sections.push(`\nJOB DESCRIPTION / MEETING AGENDA:\n"""\n${config.jobDescription.trim().slice(0, 4500)}\n"""`);
  }
  if ((config.companyBrief || '').trim()) {
    sections.push(`\nCOMPANY / CLIENT BRIEF:\n"""\n${config.companyBrief.trim().slice(0, 3500)}\n"""`);
  }
  if (config.sessionMemoryEnabled && recentSessions.length) {
    sections.push(buildLongTermMemoryBlock(recentSessions));
  }

  if (resolvedLang) {
    sections.push(
      `\nCRITICAL LANGUAGE RULE: Write your ENTIRE answer AND all 3 follow-up questions strictly in ${resolvedLang} (even if the CV/profile above is written in another language — translate any CV details naturally into ${resolvedLang}).`
    );
  } else {
    sections.push(
      `\nCRITICAL LANGUAGE RULE: Always write your entire response AND follow-up questions in the EXACT SAME LANGUAGE as the speaker's latest question, regardless of what language the CV/profile above is written in.`
    );
  }

  if (includeFollowUps) {
    sections.push(`
FOLLOW-UP FOOTER (REQUIRED):
Right after finishing your answer, add a newline and the exact marker:
<<<NEXT>>>
Then write exactly 3 short, practical questions (one per line, max 11 words each, NO numbering, NO bullets, strictly in ${resolvedLang || 'the same language as the answer'}) that the user could ask the speaker next or anticipate as the next question.`);
  }

  return sections.join('\n');
}

function normalizeQuestionKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isPrewarmKeyMatch(slotKey, targetKey) {
  if (!slotKey || !targetKey) return false;
  if (slotKey === targetKey) return true;
  const aWords = slotKey.split(' ').filter(Boolean);
  const bWords = targetKey.split(' ').filter(Boolean);
  if (!aWords.length || !bWords.length) return false;
  const setA = new Set(aWords);
  let overlap = 0;
  for (const w of bWords) {
    if (setA.has(w)) overlap += 1;
  }
  const ratio = overlap / Math.max(aWords.length, bWords.length);
  return ratio >= 0.85;
}

function getGeminiThinkingConfig(model) {
  if (model === 'gemini-3.1-flash-lite' || model === 'gemini-3.5-flash-lite') {
    return { thinking_level: 'minimal' };
  }
  if (model === 'gemini-helium' || model === 'gemini-4-neon' || model === 'gemini-4-hydrogen') {
    return { thinking_level: 'low' };
  }
  return null;
}

function resolveCopilotModel(config, providerId, needsVision = false) {
  const base = resolveModel(config, providerId, needsVision);
  if (providerId === 'gemini' && config.copilotFastMode !== false && !needsVision) {
    if (base === 'gemini-helium') {
      return 'gemini-3.1-flash-lite';
    }
  }
  return base;
}

function formatTranscriptBlock(transcriptItems = [], maxItems = 18) {
  const recent = transcriptItems.slice(-maxItems);
  if (!recent.length) return '';
  return recent
    .map((item) => {
      const who = item.speaker || (item.source === 'mic' ? 'You (Candidate)' : 'Speaker');
      return `[${item.time || ''}] ${who}: ${item.text}`;
    })
    .join('\n');
}

function resolveBaseUrl(config, providerId) {
  if (providerId === 'custom') {
    return (config.customBaseUrl || 'http://localhost:11434/v1').replace(/\/+$/, '');
  }
  return (PROVIDERS[providerId]?.baseUrl || '').replace(/\/+$/, '');
}

function getApiKey(config, providerId) {
  return (config.apiKeys?.[providerId] || '').trim();
}

function resolveModel(config, providerId, needsVision = false) {
  const configured = (config.models?.[providerId] || PROVIDERS[providerId]?.defaultModel || '').trim();
  if (needsVision && providerId === 'groq') {
    const meta = PROVIDERS.groq.models.find((m) => m.id === configured);
    if (meta && !meta.vision && PROVIDERS.groq.visionFallbackModel) {
      return PROVIDERS.groq.visionFallbackModel;
    }
  }
  return configured;
}

class AIService {
  constructor(localWhisperEngine = null) {
    this.activeAbortController = null;
    this.localWhisper = localWhisperEngine;
    this.geminiClients = new Map();
    this.prewarmSlot = null;
  }

  async getGeminiClient(apiKey, { apiVersion = null, timeout = 30000 } = {}) {
    const cacheKey = `${apiKey}:${apiVersion || 'v1'}:${timeout}`;
    if (this.geminiClients.has(cacheKey)) return this.geminiClients.get(cacheKey);
    const GoogleGenAI = await getGoogleGenAI();
    const httpOptions = { timeout };
    if (apiVersion) httpOptions.apiVersion = apiVersion;
    const client = new GoogleGenAI({ apiKey, httpOptions });
    if (this.geminiClients.size >= 8) {
      const oldest = this.geminiClients.keys().next().value;
      this.geminiClients.delete(oldest);
    }
    this.geminiClients.set(cacheKey, client);
    return client;
  }

  async warmUpConnection(config) {
    const providerId = config?.provider || 'gemini';
    const apiKey = getApiKey(config || {}, providerId);
    try {
      if (providerId === 'gemini' && apiKey) {
        await this.getGeminiClient(apiKey, { timeout: 30000 });
        fetch('https://generativelanguage.googleapis.com/', { method: 'HEAD' }).catch(() => {});
      } else if (providerId === 'groq' && apiKey) {
        fetch('https://api.groq.com/', { method: 'HEAD' }).catch(() => {});
      } else if (providerId === 'openai' && apiKey) {
        fetch('https://api.openai.com/', { method: 'HEAD' }).catch(() => {});
      }
    } catch (_) {}
  }

  cancelPrewarm() {
    if (this.prewarmSlot) {
      try {
        this.prewarmSlot.controller?.abort();
      } catch (_) {}
      this.prewarmSlot = null;
    }
  }

  abortActive() {
    if (this.activeAbortController) {
      try {
        this.activeAbortController.abort();
      } catch (_) {}
      this.activeAbortController = null;
    }
  }

  async callSingleTurn({
    config,
    systemInstruction,
    userText,
    imageBase64 = null,
    imageMime = 'image/jpeg',
    overrideModel = null,
    temperature = 0.4,
    fastMode = false,
  }) {
    const providerId = config.provider || 'gemini';
    const apiKey = getApiKey(config, providerId);
    if (!apiKey && providerId !== 'custom') {
      throw new Error(
        `API key untuk ${PROVIDERS[providerId]?.name || providerId} belum diisi. Buka AI Providers (BYOK) untuk mengisi API key Anda.`
      );
    }

    const model = overrideModel || resolveModel(config, providerId, Boolean(imageBase64));

    if (providerId === 'gemini') {
      const ai = await this.getGeminiClient(apiKey, { timeout: 25000 });
      const input = imageBase64
        ? [
            { type: 'text', text: userText },
            { type: 'image', data: imageBase64, mime_type: imageMime },
          ]
        : userText;

      const req = {
        model,
        system_instruction: systemInstruction,
        input,
        store: false,
      };
      if (fastMode) {
        const tc = getGeminiThinkingConfig(model);
        if (tc) req.generation_config = tc;
      }

      const resp = await ai.interactions.create(req);
      return (resp.output_text || '').trim();
    }

    const baseUrl = resolveBaseUrl(config, providerId);
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    if (providerId === 'openrouter') {
      headers['HTTP-Referer'] = 'https://athenai.local';
      headers['X-Title'] = 'AthenAI Personal AI Assistant';
    }

    const userContent = imageBase64
      ? [
          { type: 'text', text: userText },
          { type: 'image_url', image_url: { url: `data:${imageMime};base64,${imageBase64}` } },
        ]
      : userText;

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userContent },
        ],
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status}: ${errBody.slice(0, 280)}`);
    }
    const data = await resp.json();
    return (data.choices?.[0]?.message?.content || '').trim();
  }

  async _executeStreamInternal({
    config,
    providerId,
    apiKey,
    model,
    systemInstruction,
    fullUserText,
    allImages,
    controller,
    onDelta,
  }) {
    let fullText = '';

    if (providerId === 'gemini') {
      const ai = await this.getGeminiClient(apiKey, { timeout: 30000 });
      const inputContent =
        allImages.length > 0
          ? [
              { type: 'text', text: fullUserText },
              ...allImages.map((b64) => ({ type: 'image', data: b64, mime_type: 'image/jpeg' })),
            ]
          : fullUserText;

      const streamReq = {
        model,
        system_instruction: systemInstruction,
        input: inputContent,
        stream: true,
        store: false,
      };
      const tc = getGeminiThinkingConfig(model);
      if (tc) streamReq.generation_config = tc;

      const stream = await ai.interactions.create(streamReq);

      for await (const event of stream) {
        if (controller.signal.aborted) break;
        if (event.event_type === 'step.delta' && event.delta?.type === 'text') {
          const chunk = event.delta.text || '';
          if (chunk) {
            fullText += chunk;
            onDelta?.(chunk);
          }
        }
      }
      return fullText;
    }

    const baseUrl = resolveBaseUrl(config, providerId);
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    if (providerId === 'openrouter') {
      headers['HTTP-Referer'] = 'https://athenai.local';
      headers['X-Title'] = 'AthenAI Personal AI Assistant';
    }

    const userContent =
      allImages.length > 0
        ? [
            { type: 'text', text: fullUserText },
            ...allImages.map((b64) => ({
              type: 'image_url',
              image_url: { url: `data:image/jpeg;base64,${b64}` },
            })),
          ]
        : fullUserText;

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0.45,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userContent },
        ],
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status}: ${errBody.slice(0, 300) || resp.statusText}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done || controller.signal.aborted) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed.choices?.[0]?.delta?.content || '';
          if (delta) {
            fullText += delta;
            onDelta?.(delta);
          }
        } catch (_) {}
      }
    }
    return fullText;
  }

  _buildCopilotUserText({ prompt, transcript = [], history = [], allImages = [], detectedLanguage = '' }) {
    const transcriptBlock = formatTranscriptBlock(transcript, 8);
    const parts = [];
    if (transcriptBlock) {
      parts.push(`RECENT CONVERSATION:\n${transcriptBlock}`);
    }
    if (history.length) {
      const recentHistory = history
        .slice(-2)
        .map((h) => `Q: ${String(h.prompt || '').slice(0, 140)}\nA: ${String(h.answer || '').slice(0, 320)}`)
        .join('\n---\n');
      parts.push(`PREVIOUS TURNS:\n${recentHistory}`);
    }
    if (allImages.length > 1) {
      parts.push(`NOTE: ${allImages.length} screenshots are attached in order. Synthesize across all of them.`);
    }
    const langTag = detectedLanguage ? ` (Reply strictly in ${detectedLanguage})` : '';
    parts.push(`CURRENT QUESTION / TASK${langTag}:\n${prompt}`);
    return parts.join('\n\n');
  }

  /**
   * Silently pre-generates a Copilot draft right after the speaker pauses,
   * so pressing Ctrl+Q displays the answer in ~5-150ms (effectively instant!).
   */
  prewarmCopilot({
    config,
    activeCv = '',
    questionText = '',
    prompt = '',
    transcript = [],
    history = [],
    answerStyle = null,
    recentSessions = [],
  }) {
    if (config.prewarmEnabled === false) return { skipped: true };
    const key = normalizeQuestionKey(questionText);
    if (!key || key.split(' ').length < 4) return { skipped: true };

    const style = answerStyle || config.answerStyle || 'natural';
    if (
      this.prewarmSlot &&
      isPrewarmKeyMatch(this.prewarmSlot.key, key) &&
      this.prewarmSlot.style === style &&
      this.prewarmSlot.status !== 'error'
    ) {
      return { reused: true };
    }

    this.cancelPrewarm();

    const providerId = config.provider || 'gemini';
    const apiKey = getApiKey(config, providerId);
    if (!apiKey && providerId !== 'custom') return { skipped: true };

    const model = resolveCopilotModel(config, providerId, false);
    const detectedLanguage = detectUtteranceLanguage(questionText || prompt);
    const systemInstruction = buildSystemInstruction(config, {
      drawDiagram: false,
      recentSessions,
      activeCv,
      answerStyle: style,
      includeFollowUps: true,
      detectedLanguage,
    });
    const fullUserText = this._buildCopilotUserText({
      prompt: prompt || `The speaker just said:\n"${questionText}"\n\nWrite my immediate spoken reply.`,
      transcript,
      history,
      allImages: [],
      detectedLanguage,
    });

    const controller = new AbortController();
    const slot = {
      key,
      style,
      model,
      providerId,
      status: 'streaming',
      text: '',
      error: null,
      controller,
      startedAt: Date.now(),
      attachedCallbacks: null,
    };
    this.prewarmSlot = slot;

    this._executeStreamInternal({
      config,
      providerId,
      apiKey,
      model,
      systemInstruction,
      fullUserText,
      allImages: [],
      controller,
      onDelta: (chunk) => {
        slot.text += chunk;
        slot.attachedCallbacks?.onDelta?.(chunk);
      },
    })
      .then((finalText) => {
        slot.text = finalText || slot.text;
        slot.status = controller.signal.aborted ? 'aborted' : 'done';
        if (slot.attachedCallbacks) {
          slot.attachedCallbacks.onDone?.(slot.text, controller.signal.aborted, {
            model,
            fromPrewarm: true,
          });
          if (this.prewarmSlot === slot) this.prewarmSlot = null;
        }
      })
      .catch((err) => {
        if (err.name === 'AbortError') {
          slot.status = 'aborted';
          if (slot.attachedCallbacks) {
            slot.attachedCallbacks.onDone?.(slot.text, true, { model, fromPrewarm: true });
          }
        } else {
          slot.status = 'error';
          slot.error = this.formatFriendlyError(err, providerId);
          if (slot.attachedCallbacks) {
            slot.attachedCallbacks.onError?.(slot.error);
          }
        }
        if (this.prewarmSlot === slot) this.prewarmSlot = null;
      });

    return { started: true, model };
  }

  async streamResponse({
    config,
    activeCv = '',
    prompt,
    questionText = '',
    transcript = [],
    imageBase64 = null,
    imagesBase64 = [],
    history = [],
    drawDiagram = false,
    answerStyle = null,
    includeFollowUps = false,
    recentSessions = [],
    onDelta,
    onDone,
    onError,
  }) {
    this.abortActive();

    const providerId = config.provider || 'gemini';
    const apiKey = getApiKey(config, providerId);

    if (!apiKey && providerId !== 'custom') {
      const errMsg = `API key untuk ${PROVIDERS[providerId]?.name || providerId} belum diisi. Atur di menu AI Providers (BYOK).`;
      onError?.(errMsg);
      return { error: errMsg };
    }

    const allImages = [
      ...(Array.isArray(imagesBase64) ? imagesBase64.filter(Boolean) : []),
      ...(imageBase64 ? [imageBase64] : []),
    ].slice(0, 4);

    const style = answerStyle || config.answerStyle || 'natural';
    const targetKey = normalizeQuestionKey(questionText);

    // Check Speculative Pre-Warm Cache for instant (<50ms) Ctrl+Q response!
    if (
      !allImages.length &&
      !drawDiagram &&
      includeFollowUps &&
      targetKey &&
      this.prewarmSlot &&
      this.prewarmSlot.style === style &&
      this.prewarmSlot.status !== 'error' &&
      this.prewarmSlot.status !== 'aborted' &&
      Date.now() - this.prewarmSlot.startedAt < 60000 &&
      isPrewarmKeyMatch(this.prewarmSlot.key, targetKey)
    ) {
      const slot = this.prewarmSlot;
      if (slot.status === 'done' && slot.text) {
        this.prewarmSlot = null;
        const meta = { ttftMs: 4, totalMs: 6, fromPrewarm: true, model: slot.model };
        onDelta?.(slot.text, meta);
        onDone?.(slot.text, false, meta);
        return { text: slot.text, model: slot.model, provider: slot.providerId, fromPrewarm: true };
      }
      if (slot.status === 'streaming') {
        this.activeAbortController = slot.controller;
        const attachStart = Date.now();
        let emittedFirst = false;
        if (slot.text) {
          emittedFirst = true;
          onDelta?.(slot.text, { ttftMs: 5, fromPrewarm: true, model: slot.model });
        }
        return new Promise((resolve) => {
          slot.attachedCallbacks = {
            onDelta: (chunk) => {
              const ttft = emittedFirst ? undefined : Date.now() - attachStart;
              emittedFirst = true;
              onDelta?.(chunk, { ttftMs: ttft, fromPrewarm: true, model: slot.model });
            },
            onDone: (fullText, aborted) => {
              if (this.activeAbortController === slot.controller) this.activeAbortController = null;
              onDone?.(fullText, aborted, {
                ttftMs: emittedFirst ? 5 : Date.now() - attachStart,
                totalMs: Date.now() - attachStart,
                fromPrewarm: true,
                model: slot.model,
              });
              resolve({ text: fullText, aborted, model: slot.model, provider: slot.providerId, fromPrewarm: true });
            },
            onError: (errMsg) => {
              if (this.activeAbortController === slot.controller) this.activeAbortController = null;
              onError?.(errMsg);
              resolve({ error: errMsg });
            },
          };
        });
      }
    }

    // Cancel stale prewarm so live stream has full bandwidth
    this.cancelPrewarm();

    const controller = new AbortController();
    this.activeAbortController = controller;

    const detectedLanguage = detectUtteranceLanguage(questionText || prompt);
    const systemInstruction = buildSystemInstruction(config, {
      drawDiagram,
      recentSessions,
      activeCv,
      answerStyle: style,
      includeFollowUps: Boolean(includeFollowUps && !drawDiagram),
      detectedLanguage,
    });
    const model = resolveCopilotModel(config, providerId, allImages.length > 0);
    const fullUserText = this._buildCopilotUserText({
      prompt,
      transcript,
      history,
      allImages,
      detectedLanguage,
    });

    const t0 = Date.now();
    let ttftMs = null;
    let fullText = '';

    try {
      fullText = await this._executeStreamInternal({
        config,
        providerId,
        apiKey,
        model,
        systemInstruction,
        fullUserText,
        allImages,
        controller,
        onDelta: (chunk) => {
          if (ttftMs === null) ttftMs = Date.now() - t0;
          onDelta?.(chunk, { ttftMs, fromPrewarm: false, model });
        },
      });

      if (this.activeAbortController === controller) this.activeAbortController = null;
      const meta = {
        ttftMs: ttftMs ?? Date.now() - t0,
        totalMs: Date.now() - t0,
        fromPrewarm: false,
        model,
      };
      onDone?.(fullText, false, meta);
      return { text: fullText, model, provider: providerId, ...meta };
    } catch (err) {
      if (this.activeAbortController === controller) this.activeAbortController = null;
      if (err.name === 'AbortError') {
        onDone?.(fullText, true, { ttftMs: ttftMs ?? 0, totalMs: Date.now() - t0, fromPrewarm: false, model });
        return { text: fullText, aborted: true };
      }
      const message = this.formatFriendlyError(err, providerId);
      onError?.(message);
      return { error: message };
    }
  }

  async generateSimulationTurn({
    config,
    simType = 'interview',
    interviewLanguage = 'English (US)',
    userLanguage = 'English (US)',
    cvProfile = '',
    dialogue = [],
    isOpening = false,
  }) {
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

LANGUAGE: Speak strictly in ${interviewLanguage}. The user may respond in ${userLanguage}.
CANDIDATE / USER NAME: ${candidateName}
CANDIDATE CV / CONTEXT:
"""
${effectiveCv.slice(0, 6000)}
"""${jdPart}${coPart}
IMPORTANT: Output ONLY natural spoken dialogue (no quotes, no speaker prefix, no markdown formatting, 2–3 sentences max).`;

    const historyText = dialogue
      .slice(-14)
      .map((m) => `${m.role === 'ai' ? modeDef.personaName : candidateName}: ${m.text}`)
      .join('\n');

    const userText = isOpening
      ? `Start the ${modeDef.name} simulation now. Greet ${candidateName} warmly in 1–2 short spoken sentences (max 30 words) and ask your opening question.`
      : `CONVERSATION SO FAR:\n${historyText}\n\nRespond naturally to ${candidateName}'s latest answer in 1–2 concise spoken sentences (max 35 words) and ask one clear follow-up question.`;

    try {
      const isGemini = (config.provider || 'gemini') === 'gemini';
      const reply = await this.callSingleTurn({
        config,
        systemInstruction,
        userText,
        temperature: 0.65,
        fastMode: true,
        overrideModel: isGemini ? 'gemini-3.1-flash-lite' : null,
      });
      return { text: reply.replace(/^["']|["']$/g, '').trim() };
    } catch (err) {
      throw new Error(this.formatFriendlyError(err, config.provider || 'gemini'));
    }
  }

  /**
   * Windows offline SAPI TTS fallback -> generates a real WAV buffer cleanly.
   */
  synthesizeWindowsLocalWav(text) {
    return new Promise((resolve, reject) => {
      const tmpWav = path.join(os.tmpdir(), `athenai_tts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.wav`);
      const safeTextB64 = Buffer.from(String(text || '').slice(0, 1200), 'utf8').toString('base64');
      const psScript = [
        'Add-Type -AssemblyName System.Speech;',
        '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
        `$s.SetOutputToWaveFile('${tmpWav.replace(/'/g, "''")}');`,
        `$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${safeTextB64}'));`,
        '$s.Rate = 1;',
        '$s.Speak($txt);',
        '$s.Dispose();',
      ].join(' ');

      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { timeout: 15000 },
        (err) => {
          if (err) {
            try { fs.unlinkSync(tmpWav); } catch (_) {}
            return reject(err);
          }
          try {
            const buf = fs.readFileSync(tmpWav);
            try { fs.unlinkSync(tmpWav); } catch (_) {}
            resolve({
              audioBase64: buf.toString('base64'),
              mimeType: 'audio/wav',
              engine: 'windows-sapi',
            });
          } catch (readErr) {
            reject(readErr);
          }
        }
      );
    });
  }

  /**
   * Real audio Text-to-Speech:
   * 1) Google Gemini 3.8 Flash-Lite TTS (natural expressive studio WAV)
   * 2) OpenAI TTS (when OpenAI key is configured)
   * 3) Windows SAPI Local WAV fallback (100% offline guarantee)
   */
  async synthesizeSpeech({ config, text, voice = null, style = 'warm, natural, conversational interviewer' }) {
    const cleanText = String(text || '').trim();
    if (!cleanText) throw new Error('Teks TTS kosong.');

    const chosenVoice = voice || config.ttsVoice || 'Kore';

    // Explicit offline Windows voice
    if (chosenVoice === 'windows-local') {
      return this.synthesizeWindowsLocalWav(cleanText);
    }

    // 1. Google Gemini 3.8 Flash-Lite TTS (strict 7.5s ceiling so voice never lags 50s)
    const geminiKey = getApiKey(config, 'gemini');
    if (geminiKey) {
      try {
        const GoogleGenAI = await getGoogleGenAI();
        const aiBeta = new GoogleGenAI({
          apiKey: geminiKey,
          httpOptions: { apiVersion: 'v1beta', timeout: 7500 },
        });
        const ttsPromise = aiBeta.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text: cleanText,
                  annotations: [{ type: 'speech_metadata', style }],
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ voice: chosenVoice }],
          },
          store: false,
        });
        const timeoutPromise = new Promise((_, rej) =>
          setTimeout(() => rej(new Error('Gemini TTS timeout (7.5s) — switching to instant local voice')), 7500)
        );
        const resp = await Promise.race([ttsPromise, timeoutPromise]);
        if (resp.output_audio?.data) {
          return {
            audioBase64: resp.output_audio.data,
            mimeType: resp.output_audio.mime_type || 'audio/wav',
            engine: `gemini-3.8-flash-lite-tts (${chosenVoice})`,
          };
        }
      } catch (err) {
        console.warn('[AIService] Gemini TTS slow/failed, using fast fallback:', err.message);
      }
    }

    // 2. OpenAI TTS
    const openaiKey = getApiKey(config, 'openai');
    if (openaiKey) {
      try {
        const resp = await fetch('https://api.openai.com/v1/audio/speech', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openaiKey}`,
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini-tts',
            voice: 'nova',
            input: cleanText,
            response_format: 'mp3',
          }),
        });
        if (resp.ok) {
          const ab = await resp.arrayBuffer();
          return {
            audioBase64: Buffer.from(ab).toString('base64'),
            mimeType: 'audio/mpeg',
            engine: 'openai-tts',
          };
        }
      } catch (err) {
        console.warn('[AIService] OpenAI TTS failed, falling back:', err.message);
      }
    }

    // 3. Guaranteed local Windows SAPI WAV fallback
    return this.synthesizeWindowsLocalWav(cleanText);
  }

  async generateScorecard({ config, session }) {
    const transcriptBlock = formatTranscriptBlock(session.messages || [], 120);
    if (!transcriptBlock) throw new Error('Belum ada percakapan di sesi ini untuk dinilai.');

    const systemInstruction = `You are a senior interview & communication evaluator. Analyze the session transcript and return ONLY a valid raw JSON object (no markdown fences) with this exact schema:
{
  "overallScore": 82,
  "headline": "Short 1-sentence performance summary",
  "metrics": [
    { "label": "Clarity & Conciseness", "score": 84, "comment": "1 sentence feedback" },
    { "label": "Structure (STAR / Logic)", "score": 78, "comment": "1 sentence feedback" },
    { "label": "Relevance & Depth", "score": 85, "comment": "1 sentence feedback" },
    { "label": "Confidence & Tone", "score": 80, "comment": "1 sentence feedback" }
  ],
  "strengths": ["Concrete strength 1", "Concrete strength 2"],
  "improvements": ["Concrete improvement 1", "Concrete improvement 2"],
  "nextStep": "1 actionable practice tip for the next session"
}
Scores must be integers 0-100.`;

    const raw = await this.callSingleTurn({
      config,
      systemInstruction,
      userText: `SESSION TYPE: ${session.categoryLabel || session.type}\nTITLE: ${session.title}\n\nTRANSCRIPT:\n${transcriptBlock}`,
      temperature: 0.25,
    });

    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      return JSON.parse(cleaned);
    } catch (_) {
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (match) return JSON.parse(match[0]);
      throw new Error('Format scorecard tidak valid dari model. Coba ulangi.');
    }
  }

  async extractTextFromMedia({ config, fileName, mimeType, base64Data }) {
    const providerId = config.provider || 'gemini';
    const apiKey = getApiKey(config, providerId);
    if (!apiKey && providerId !== 'custom') {
      throw new Error(
        `Ekstraksi OCR untuk ${fileName} membutuhkan API key (${PROVIDERS[providerId]?.name}). Atau upload file .txt / .docx yang dibaca langsung secara lokal.`
      );
    }

    const prompt =
      'Extract all readable text from this CV/resume/profile document cleanly. Preserve section headings and bullet points as plain text. Output ONLY the extracted text.';

    if (providerId === 'gemini') {
      const GoogleGenAI = await getGoogleGenAI();
      const ai = new GoogleGenAI({ apiKey });
      const blockType = mimeType === 'application/pdf' ? 'document' : 'image';
      const resp = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: [
          { type: 'text', text: prompt },
          { type: blockType, data: base64Data, mime_type: mimeType },
        ],
        store: false,
      });
      return (resp.output_text || '').trim();
    }

    if (mimeType === 'application/pdf') {
      throw new Error(
        'Ekstraksi PDF langsung didukung native oleh Google Gemini. Untuk provider lain, konversi ke .docx/.txt atau upload foto CV (.png/.jpg).'
      );
    }

    return this.callSingleTurn({
      config,
      systemInstruction: 'You are a precise OCR assistant.',
      userText: prompt,
      imageBase64: base64Data,
      imageMime: mimeType,
      temperature: 0.1,
    });
  }

  resolveSttProvider(config) {
    const chosen = config.sttProvider || 'auto';
    if (chosen === 'local-whisper') return 'local-whisper';
    if (chosen === 'gemini-live-stream' || chosen === 'deepgram-stream' || chosen === 'openai-realtime') {
      if (getApiKey(config, 'gemini')) return 'gemini';
      if (getApiKey(config, 'groq')) return 'groq';
      if (getApiKey(config, 'openai')) return 'openai';
      return 'local-whisper';
    }
    if (chosen !== 'auto') return chosen;
    const active = config.provider || 'gemini';
    if (active === 'gemini' && getApiKey(config, 'gemini')) return 'gemini';
    if (active === 'groq' && getApiKey(config, 'groq')) return 'groq';
    if (active === 'openai' && getApiKey(config, 'openai')) return 'openai';
    if (getApiKey(config, 'gemini')) return 'gemini';
    if (getApiKey(config, 'groq')) return 'groq';
    if (getApiKey(config, 'openai')) return 'openai';
    return 'local-whisper';
  }

  async transcribeAudio({ config, wavBase64, languageOverride = null, onLocalStatus = null }) {
    const sttProvider = this.resolveSttProvider(config);
    const langCode = (languageOverride ?? config.sttLanguage ?? '').trim();
    const vocabTerms = buildVocabularyList(config);

    if (sttProvider === 'local-whisper') {
      if (!this.localWhisper) {
        throw new Error('Local Whisper engine tidak tersedia.');
      }
      const res = await this.localWhisper.transcribeWav({
        wavBase64,
        modelId: config.localWhisperModel || 'onnx-community/whisper-base',
        languageCode: langCode,
        onStatus: onLocalStatus,
      });
      return { text: cleanTranscriptText(res.text), provider: res.provider };
    }

    const apiKey = getApiKey(config, sttProvider);
    if (!apiKey) {
      throw new Error(
        `STT (${sttProvider}) membutuhkan API key, atau pilih "Local Whisper (100% Offline)" di AI Providers → Speech-to-Text.`
      );
    }

    if (sttProvider === 'gemini') {
      const GoogleGenAI = await getGoogleGenAI();
      try {
        const aiBeta = new GoogleGenAI({
          apiKey,
          httpOptions: { apiVersion: 'v1beta' },
        });
        const transcriptionConfig = { mode: 'smart' };
        if (langCode) transcriptionConfig.language_codes = [langCode];
        if (vocabTerms.length) transcriptionConfig.custom_vocabulary = vocabTerms.slice(0, 1000);

        const resp = await aiBeta.interactions.create({
          model: 'gemini-transcribe-1',
          input: [{ type: 'audio', data: wavBase64, mime_type: 'audio/wav' }],
          generation_config: { transcription_config: transcriptionConfig },
          store: false,
        });
        return { text: cleanTranscriptText(resp.output_text || ''), provider: 'gemini-transcribe-1' };
      } catch (primaryErr) {
        const ai = new GoogleGenAI({ apiKey });
        const langHint = langCode ? ` Hint language: ${langCode}.` : '';
        const vocabHint = vocabTerms.length ? ` Domain terms: ${vocabTerms.slice(0, 40).join(', ')}.` : '';
        const resp = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: [
            {
              type: 'text',
              text: `Transcribe the spoken speech in this audio clip accurately.${langHint}${vocabHint} Output ONLY the exact spoken words. If silence or noise, output empty string.`,
            },
            { type: 'audio', data: wavBase64, mime_type: 'audio/wav' },
          ],
          store: false,
        });
        return {
          text: cleanTranscriptText(resp.output_text || ''),
          provider: 'gemini-3.5-flash-lite',
          fallbackFrom: primaryErr.message,
        };
      }
    }

    if (sttProvider === 'groq' || sttProvider === 'openai') {
      const baseUrl = resolveBaseUrl(config, sttProvider);
      const sttModel = PROVIDERS[sttProvider].sttModel;
      const wavBuffer = Buffer.from(wavBase64, 'base64');
      const form = new FormData();
      form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'chunk.wav');
      form.append('model', sttModel);
      form.append('response_format', 'json');
      if (langCode) form.append('language', langCode.split('-')[0]);
      if (vocabTerms.length) form.append('prompt', vocabTerms.slice(0, 60).join(', '));

      const resp = await fetch(`${baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      });

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`STT HTTP ${resp.status}: ${errBody.slice(0, 240)}`);
      }
      const data = await resp.json();
      return { text: cleanTranscriptText(data.text || ''), provider: `${sttProvider}/${sttModel}` };
    }

    throw new Error(`Provider STT "${sttProvider}" tidak didukung.`);
  }

  async translateText({ config, text, targetLanguage }) {
    if (!text || !text.trim()) return '';
    try {
      const override = config.provider === 'gemini' ? 'gemini-3.1-flash-lite' : null;
      return await this.callSingleTurn({
        config,
        overrideModel: override,
        fastMode: true,
        temperature: 0.2,
        systemInstruction: `Translate the following spoken utterance naturally and concisely into ${targetLanguage}. Output ONLY the translated text without quotes or prefixes. If already in ${targetLanguage}, return cleanly as-is.`,
        userText: text,
      });
    } catch (err) {
      console.error('[AIService] Translate error:', err.message);
      return '';
    }
  }

  async generateMeetingNotes({ config, transcript = [], existingNotes = '' }) {
    const fullTranscript = formatTranscriptBlock(transcript, 250);
    if (!fullTranscript) throw new Error('Belum ada transkrip percakapan untuk dirangkum.');

    const langLine =
      config.outputLanguage && config.outputLanguage !== 'auto'
        ? `Write the meeting notes in ${config.outputLanguage}.`
        : 'Write the meeting notes in the main language of the conversation.';

    const systemInstruction = `You are an expert executive meeting secretary. Produce crisp Markdown meeting notes from the transcript. ${langLine}

Required sections:
## Executive Summary
- 3–5 concise bullet points.

## Key Discussion Points
- Grouped cleanly by topic.

## Fit Signals & Concerns
- Positive signals / alignment points and open risks or objections raised.

## Decisions Made
- Concrete decisions agreed upon.

## Action Items
- Format as checkboxes: \`- [ ] [Owner] Task\`

## Follow-up Email Draft
- Short polite 4-line follow-up ready to send.`;

    const userText = existingNotes?.trim()
      ? `EXISTING NOTES:\n${existingNotes.trim()}\n\nTRANSCRIPT:\n${fullTranscript}`
      : `TRANSCRIPT:\n${fullTranscript}`;

    return this.callSingleTurn({
      config,
      systemInstruction,
      userText,
      temperature: 0.3,
    });
  }

  async testConnection(config) {
    const providerId = config.provider || 'gemini';
    const model = resolveModel(config, providerId, false);
    const start = Date.now();
    try {
      const reply = await this.callSingleTurn({
        config,
        systemInstruction: 'Respond concisely.',
        userText: 'Reply with exactly: OK',
        temperature: 0,
      });
      const ms = Date.now() - start;
      return {
        ok: true,
        message: `Connected to ${PROVIDERS[providerId]?.name} / ${model} (${ms} ms) — "${reply.slice(0, 32)}"`,
      };
    } catch (err) {
      return { ok: false, message: this.formatFriendlyError(err, providerId) };
    }
  }

  formatFriendlyError(err, providerId) {
    const raw = String(err?.message || err || 'Unknown error');
    if (raw.includes('401') || /api[_ ]?key|unauthorized|invalid.*key/i.test(raw)) {
      return `Autentikasi gagal (${PROVIDERS[providerId]?.name || providerId}): periksa kembali API key Anda di AI Providers.`;
    }
    if (raw.includes('429') || /quota|rate.?limit/i.test(raw)) {
      return `Rate limit / kuota tercapai pada ${PROVIDERS[providerId]?.name || providerId}. Tunggu sebentar atau ganti model.`;
    }
    if (/ECONNREFUSED|fetch failed|ENOTFOUND/i.test(raw)) {
      return `Gagal terhubung ke server (${PROVIDERS[providerId]?.name || providerId}). Periksa koneksi internet atau Base URL.`;
    }
    return `Error (${providerId}): ${raw.slice(0, 280)}`;
  }
}

module.exports = { AIService, buildVocabularyList, normalizeQuestionKey, isPrewarmKeyMatch };
