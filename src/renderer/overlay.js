import { DualAudioCapture } from './audio-capture.js';
import { renderMarkdown, renderMermaidDiagrams } from './markdown.js';
import { MicEchoGuard } from './echo-guard.js';
import { analyzeTriggerIntent } from './intent-detector.js';

const api = window.athenAPI;
const $ = (id) => document.getElementById(id);

const echoGuard = new MicEchoGuard({ windowMs: 5000, overlapThreshold: 0.62 });

const DEFAULT_FOLLOWUPS_BY_MODE = {
  interview: [
    'What is the biggest challenge your team is solving right now?',
    'What would success look like in the first 90 days?',
    'How does this role collaborate across other departments?',
  ],
  client: [
    'What is the biggest bottleneck in your current workflow?',
    'What would success look like in the next 30 days?',
    'Who else needs to sign off before we move forward?',
  ],
  sales: [
    'What is costing your team the most time right now?',
    'What timeline are you aiming for to roll this out?',
    'Who else is involved in evaluating this solution?',
  ],
  presentation: [
    'Which part of the roadmap would you like me to unpack further?',
    'Are there any key risks you want us to address first?',
    'What metric matters most to your team this quarter?',
  ],
  support: [
    'Would you like me to confirm the replacement tracking right away?',
    'Is there anything else affected on your account I can check?',
    'Would email or phone work best for your follow-up update?',
  ],
};

const state = {
  config: null,
  providers: {},
  modes: {},
  languages: [],
  defaultQuickSteerChips: [],
  overlayState: { overlayMode: 'full', privacyMode: true, ghostMode: false, collapsed: false },
  sessionStartedAt: Date.now(),
  sessionId: `ov_${Date.now()}`,
  isListening: false,
  isStreamingStt: false,
  isStreaming: false,
  activeRequestId: null,
  currentRawAnswer: '',
  currentAnswer: '',
  currentQuestion: '',
  currentQuestionTag: 'SPEAKER',
  currentFollowUps: [],
  requestStartedAt: 0,
  firstTokenShown: false,
  screenshotQueue: [],
  history: [],
  transcript: [],
  notesMarkdown: '',
  transcribeQueue: [],
  isTranscribing: false,
  echoBlockedCount: 0,
  lastAutoTriggerAt: 0,

  // Live Word-by-Word Speaker Accumulator + Speculative Pre-Warm
  acc: {
    finalSegments: [],
    interimText: '',
    translation: '',
    answered: false,
    lastAnsweredText: '',
    prewarmReadyFor: '',
  },
  youInterim: '',
  youLastFinal: '',
};

let toastTimer = null;
let prewarmTimer = null;

function showToast(msg, ms = 2400) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), ms);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function nowTimeStr() {
  return new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/**
 * Splits streamed text on <<<NEXT>>> so the delimiter NEVER flickers in the spoken answer,
 * and extracts clean Q1/Q2/Q3 follow-up chips once available.
 */
function parseAnswerAndFollowUps(rawText) {
  const str = String(rawText || '');
  const markerIdx = str.indexOf('<<<NEXT>>>');
  if (markerIdx >= 0) {
    const answer = str.slice(0, markerIdx).trim();
    const tail = str.slice(markerIdx + '<<<NEXT>>>'.length);
    const questions = tail
      .split(/\r?\n/)
      .map((line) =>
        line
          .replace(/^\s*(?:Q\d+[:.)\s-]+|\d+[.)]\s*|[-•*]\s*)/i, '')
          .replace(/^["']|["']$/g, '')
          .trim()
      )
      .filter((q) => q.length >= 8)
      .slice(0, 3);
    return { answer, questions };
  }
  // Hide any partial trailing marker prefix like "<<<", "<<<N", "<<<NEXT" while streaming
  const safeAnswer = str.replace(/\s*<{1,3}(?:N(?:E(?:X(?:T(?:>{0,3})?)?)?)?)?$/, '');
  return { answer: safeAnswer, questions: [] };
}

function shouldUseRealtimeStt() {
  const cfg = state.config || {};
  const p = cfg.sttProvider || 'auto';
  if (p === 'gemini-live-stream' || p === 'deepgram-stream' || p === 'openai-realtime') return true;
  if (p === 'auto') {
    return Boolean(
      (cfg.apiKeys?.gemini || '').trim() ||
        (cfg.apiKeys?.deepgram || '').trim() ||
        (cfg.apiKeys?.openai || '').trim()
    );
  }
  return false;
}

function getAccumulatedSpeakerText() {
  const parts = [...state.acc.finalSegments];
  if (state.acc.interimText.trim()) parts.push(state.acc.interimText.trim());
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function buildSpeakerAnswerPrompt(questionText) {
  return `The speaker just said:\n"${questionText}"\n\nWrite my immediate, natural spoken response directly addressing everything they asked.`;
}

function renderFollowUps(questions = null) {
  const list = Array.isArray(questions) && questions.length ? questions : state.currentFollowUps;
  const strip = $('followUpStrip');
  const container = $('followUpList');
  if (!list.length) {
    strip.classList.remove('visible');
    container.innerHTML = '';
    return;
  }
  strip.classList.add('visible');
  container.innerHTML = list
    .slice(0, 3)
    .map(
      (q, i) => `
      <button type="button" class="followup-chip" data-followup-idx="${i}" title="${escapeHtml(q)}">
        <span class="q-num">Q${i + 1}</span>
        <span class="q-text">${escapeHtml(q)}</span>
      </button>`
    )
    .join('');
}

function renderAccumulatorUI() {
  const finalJoined = state.acc.finalSegments.join(' ').trim();
  const interim = state.acc.interimText.trim();
  const fullText = getAccumulatedSpeakerText();
  const words = fullText ? fullText.split(/\s+/).filter(Boolean).length : 0;
  const hasAnswerVisible = $('answerWrap').style.display !== 'none';
  const compactMode = Boolean(state.acc.answered && hasAnswerVisible && !interim);

  $('accWordCount').textContent = compactMode
    ? 'Answered · waiting for next speaker turn'
    : `${words} word${words === 1 ? '' : 's'}`;

  $('liveSpeakerCard').classList.toggle('has-live', Boolean(fullText && !state.acc.answered));
  $('liveSpeakerCard').classList.toggle('is-compact', compactMode);
  $('simpleLiveCard').classList.toggle('has-live', Boolean(fullText && !state.acc.answered));

  const showPrewarmBadge = Boolean(
    !state.acc.answered && fullText && state.acc.prewarmReadyFor && state.acc.prewarmReadyFor === fullText
  );
  $('prewarmReadyTag').style.display = showPrewarmBadge ? 'inline-flex' : 'none';

  const renderBodyHtml = () => {
    if (!fullText) return '';
    const finalHtml = finalJoined ? escapeHtml(finalJoined) : '';
    const sep = finalJoined && interim ? ' ' : '';
    const interimHtml = interim
      ? `<span class="live-interim-span">${escapeHtml(interim)}</span><span class="live-cursor">▍</span>`
      : '';
    return `${finalHtml}${sep}${interimHtml}`;
  };

  for (const el of [$('liveSpeakerBody'), $('simpleHeardText')]) {
    if (!fullText) {
      el.classList.add('empty');
      el.textContent = 'Menunggu suara lawan bicara — setiap kata langsung tertulis real-time di sini...';
    } else {
      el.classList.remove('empty');
      el.innerHTML = renderBodyHtml();
      el.scrollTop = el.scrollHeight;
    }
  }

  for (const tEl of [$('liveSpeakerTrans'), $('simpleHeardTrans')]) {
    if (state.acc.translation) {
      tEl.textContent = `→ ${state.acc.translation}`;
      tEl.classList.add('visible');
    } else {
      tEl.classList.remove('visible');
      tEl.textContent = '';
    }
  }

  const label = state.acc.answered ? '✓ Ctrl+Q Answered' : '⚡ Jawab (Ctrl+Q)';
  for (const btn of [$('btnAnswerAcc'), $('btnSimpleAnswerAcc')]) {
    btn.textContent = label;
    btn.classList.toggle('answered', Boolean(state.acc.answered));
  }
}

function resetSpeakerAccumulator() {
  clearTimeout(prewarmTimer);
  api.cancelPrewarm();
  state.acc.finalSegments = [];
  state.acc.interimText = '';
  state.acc.translation = '';
  state.acc.answered = false;
  state.acc.prewarmReadyFor = '';
  renderAccumulatorUI();
}

function scheduleSpeculativePrewarm() {
  clearTimeout(prewarmTimer);
  if (state.config?.autoSuggest || state.isStreaming || state.config?.prewarmEnabled === false) return;
  if (state.acc.answered) return;

  const accText = getAccumulatedSpeakerText();
  const wordCount = accText.split(/\s+/).filter(Boolean).length;
  if (wordCount < 5) return;

  prewarmTimer = setTimeout(async () => {
    if (state.isStreaming || state.acc.answered || state.acc.interimText.trim()) return;
    const latestText = getAccumulatedSpeakerText();
    if (!latestText || latestText !== accText) return;
    try {
      const res = await api.prewarmAsk({
        questionText: latestText,
        prompt: buildSpeakerAnswerPrompt(latestText),
        transcript: state.transcript.slice(-8),
        history: state.history.slice(0, 2).reverse(),
        answerStyle: state.config?.answerStyle || 'natural',
      });
      if (res?.started || res?.reused) {
        state.acc.prewarmReadyFor = latestText;
        renderAccumulatorUI();
      }
    } catch (_) {}
  }, 480);
}

function renderYouLiveRow() {
  const txt = state.youInterim || state.youLastFinal || '—';
  $('youLiveText').textContent = `YOU: ${txt}`;
  $('micLiveIndicator').textContent = state.isListening
    ? state.isStreamingStt
      ? '● Live Word-by-Word'
      : '● Listening'
    : '● Standby';
  $('micLiveIndicator').style.color = state.isListening ? '#10b981' : '#71717a';
}

function switchTab(tab) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `ov-tab-${tab}`));
}

function syncOverlayChrome() {
  const ov = state.overlayState;
  const isSimple = ov.overlayMode === 'simple';
  $('ovShell').classList.toggle('mode-simple', isSimple);
  $('ovShell').classList.toggle('mode-full', !isSimple);
  $('ovShell').classList.toggle('is-collapsed', Boolean(ov.collapsed));
  $('ovShell').classList.toggle('is-ghost', Boolean(ov.ghostMode));
  $('btnPrivacy').classList.toggle('shield-on', Boolean(ov.privacyMode));
  $('btnGhost').classList.toggle('ghost-on', Boolean(ov.ghostMode));
  $('btnToggleMode').textContent = isSimple ? 'Full' : 'Light';
  $('collapseIcon').innerHTML = ov.collapsed
    ? '<path d="m6 9 6 6 6-6" />'
    : '<path d="m18 15-6-6-6 6" />';
}

function syncConfigUI() {
  if (!state.config) return;
  const cfg = state.config;
  const pId = cfg.provider || 'gemini';
  const pMeta = state.providers[pId] || { name: pId, defaultModel: '' };
  let model = cfg.models?.[pId] || pMeta.defaultModel || '';
  if (pId === 'gemini' && cfg.copilotFastMode !== false && model === 'gemini-helium') {
    model = 'gemini-3.1-flash-lite';
  }
  $('btnOpenSettingsDash').textContent = `⚡ ${pMeta.name} · ${model.slice(0, 22)}`;

  $('modeSelect').value = cfg.mode || 'interview';
  $('chkAutoSuggest').checked = Boolean(cfg.autoSuggest);
  $('chkSimpleAuto').checked = Boolean(cfg.autoSuggest);
  $('chkDrawDiagram').checked = Boolean(cfg.drawDiagramMode);
  $('chkTranslate').checked = Boolean(cfg.translateEnabled);
  $('chkQuickTranslate').checked = Boolean(cfg.translateEnabled);
  $('chkSimpleTrans').checked = Boolean(cfg.translateEnabled);
  $('translateTarget').value = cfg.translateTarget || 'Bahasa Indonesia';

  const style = cfg.answerStyle || 'natural';
  $('btnStyleNatural').classList.toggle('active', style !== 'bullets');
  $('btnStyleBullets').classList.toggle('active', style === 'bullets');

  if (!state.currentFollowUps.length) {
    state.currentFollowUps = DEFAULT_FOLLOWUPS_BY_MODE[cfg.mode] || DEFAULT_FOLLOWUPS_BY_MODE.interview;
    renderFollowUps();
  }

  updateEchoBadge();
  const fSize = Math.min(24, Math.max(12, Number(cfg.fontSize) || 14));
  document.documentElement.style.setProperty('--hud-font-size', `${fSize}px`);
  if ($('lblFontSizeChip')) $('lblFontSizeChip').textContent = String(fSize);
  syncAutoScrollButton();
  renderQuickSteerChips();
}

// ==================== DYNAMIC CUSTOM QUICK STEER CHIPS ====================
function getActiveSteerChips() {
  const list = state.config?.quickSteerChips;
  if (Array.isArray(list) && list.length) return list;
  return state.defaultQuickSteerChips || [];
}

function renderQuickSteerChips() {
  const wrap = $('steerChipsContainer');
  if (!wrap) return;
  const chips = getActiveSteerChips();
  wrap.innerHTML =
    chips
      .map(
        (c, i) =>
          `<button type="button" class="steer-chip" data-chip-idx="${i}" title="${escapeHtml(c.prompt)}">${escapeHtml(c.label)}</button>`
      )
      .join('') +
    `<button type="button" class="steer-chip edit-chips-btn" data-edit-chips="1" title="Tambah atau edit Quick Steer Chips di Settings">✎ Edit</button>`;
}

// ==================== TELEPROMPTER AUTO-SCROLL ====================
const teleprompterScroll = {
  raf: null,
  lastTs: 0,
  pausedByUser: false,
  pauseTimer: null,
  accumPx: 0,

  sync() {
    const enabled = Boolean(state.config?.teleprompterAutoScroll);
    if (!enabled) {
      this.stop();
      return;
    }
    if (!this.raf) {
      this.lastTs = performance.now();
      this.accumPx = 0;
      const tick = (ts) => {
        if (!state.config?.teleprompterAutoScroll) {
          this.stop();
          return;
        }
        const dt = Math.min(0.1, (ts - this.lastTs) / 1000);
        this.lastTs = ts;
        const stage = $('copilotStage');
        const answerVisible = $('answerWrap')?.style.display !== 'none';
        if (stage && answerVisible && !this.pausedByUser) {
          const maxScroll = stage.scrollHeight - stage.clientHeight;
          if (maxScroll > 2 && stage.scrollTop < maxScroll - 1) {
            const speedMult = Number(state.config?.teleprompterSpeed) || 1;
            const pxPerSec = speedMult >= 2 ? 42 : speedMult >= 1.5 ? 28 : 18;
            this.accumPx += pxPerSec * dt;
            if (this.accumPx >= 1) {
              const step = Math.floor(this.accumPx);
              stage.scrollTop += step;
              this.accumPx -= step;
            }
          }
        }
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    }
  },

  pauseTemporarily(ms = 2600) {
    this.pausedByUser = true;
    clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => {
      this.pausedByUser = false;
    }, ms);
  },

  resetTop() {
    const stage = $('copilotStage');
    if (stage) stage.scrollTop = 0;
    this.accumPx = 0;
    this.pausedByUser = false;
  },

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = null;
    clearTimeout(this.pauseTimer);
  },
};

function syncAutoScrollButton() {
  const btn = $('btnAutoScroll');
  if (!btn) return;
  const on = Boolean(state.config?.teleprompterAutoScroll);
  const spd = Number(state.config?.teleprompterSpeed) || 1;
  btn.classList.toggle('scroll-on', on);
  btn.textContent = on ? `Scroll ${spd}x` : 'Scroll: OFF';
  if (on) teleprompterScroll.sync();
  else teleprompterScroll.stop();
}

function updateEchoBadge() {
  const on = state.config?.echoGuardEnabled !== false;
  $('echoBlockedBadge').textContent = on
    ? `Echo Guard: ON${state.echoBlockedCount ? ` (${state.echoBlockedCount} blocked)` : ''}`
    : 'Echo Guard: OFF';
}

function setStreamingUI(streaming) {
  state.isStreaming = streaming;
  $('btnAskSend').style.display = streaming ? 'none' : 'inline-flex';
  $('btnAskStop').style.display = streaming ? 'inline-flex' : 'none';
  $('answerContent').classList.toggle('streaming', streaming);
  $('simpleAnswerContent').classList.toggle('streaming', streaming);
}

function formatLatencyPill(ms, fromPrewarm) {
  if (fromPrewarm && ms <= 80) return '⚡ Instant';
  const sec = (Math.max(10, ms) / 1000).toFixed(2);
  return `⚡ ${sec}s`;
}

// ==================== MULTI-SCREENSHOT QUEUE ====================
function renderScreenshotQueue() {
  const q = state.screenshotQueue;
  $('screenshotQueue').classList.toggle('visible', q.length > 0);
  $('btnAnalyzeQueue').textContent = `Analyze All (${q.length})`;
  $('queueThumbs').innerHTML = q
    .map(
      (item, idx) => `
      <div class="queue-item" title="${escapeHtml(item.screenName || `Screen ${idx + 1}`)}">
        <img src="${item.dataUrl}" alt="Snap ${idx + 1}" />
        <button type="button" class="queue-remove" data-remove-snap="${item.id}">×</button>
      </div>`
    )
    .join('');
}

function enqueueScreenshot(snap) {
  if (!snap?.base64) return;
  if (state.screenshotQueue.length >= 4) state.screenshotQueue.shift();
  state.screenshotQueue.push({
    id: `snap_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    ...snap,
  });
  renderScreenshotQueue();
}

function clearScreenshotQueue() {
  state.screenshotQueue = [];
  renderScreenshotQueue();
}

// ==================== COPILOT STREAMING ====================
async function runCopilotAsk({
  prompt,
  questionText = '',
  questionTag = 'ASK AI',
  imagesBase64 = null,
  drawDiagram = false,
  includeFollowUps = true,
  answerStyle = null,
}) {
  clearTimeout(prewarmTimer);
  if (state.overlayState.collapsed) await api.setCollapsed(false);
  if (state.overlayState.overlayMode === 'full') switchTab('copilot');

  if (state.currentAnswer.trim()) {
    state.history.unshift({ prompt: state.currentQuestion || 'Question', answer: state.currentAnswer });
    if (state.history.length > 6) state.history.pop();
  }

  const requestId = `ovreq_${Date.now()}`;
  state.activeRequestId = requestId;
  state.currentRawAnswer = '';
  state.currentAnswer = '';
  state.currentQuestion = questionText || prompt;
  state.currentQuestionTag = questionTag;
  state.requestStartedAt = performance.now();
  state.firstTokenShown = false;

  $('emptyHero').style.display = 'none';
  $('answerWrap').style.display = 'block';
  $('simpleQaCard').style.display = 'flex';
  $('qaSpeakerTag').textContent = questionTag;
  $('qaQuestionText').textContent = state.currentQuestion;
  $('qaLatencyBadge').style.display = 'none';
  $('simpleLatencyBadge').style.display = 'none';
  $('answerStatusLabel').textContent = 'Streaming...';
  $('simpleStateText').textContent = 'Streaming...';
  $('answerContent').innerHTML = '';
  $('simpleAnswerContent').innerHTML = '';
  teleprompterScroll.resetTop();
  setStreamingUI(true);
  renderAccumulatorUI();

  const queuedImages = imagesBase64 || state.screenshotQueue.map((s) => s.base64);
  if (!imagesBase64 && state.screenshotQueue.length) clearScreenshotQueue();

  await api.streamAsk({
    requestId,
    prompt,
    questionText: questionTag === 'SPEAKER' ? questionText : '',
    transcript: state.transcript.slice(-8),
    imagesBase64: queuedImages,
    history: state.history.slice(0, 2).reverse(),
    drawDiagram: Boolean(drawDiagram || state.config?.drawDiagramMode),
    answerStyle: answerStyle || state.config?.answerStyle || 'natural',
    includeFollowUps: Boolean(includeFollowUps && !drawDiagram && !queuedImages.length),
  });
}

async function answerAccumulatedQuestion(specificLine = null, intentReason = '') {
  const targetText = (specificLine || getAccumulatedSpeakerText() || state.acc.lastAnsweredText || '').trim();

  if (!targetText) {
    const lastSpk = [...state.transcript].reverse().find((t) => t.source !== 'mic');
    if (!lastSpk) {
      showToast('Belum ada ucapan lawan bicara — klik Listen atau mulai Voice Studio');
      return;
    }
    await runCopilotAsk({
      questionTag: 'SPEAKER',
      questionText: lastSpk.text,
      prompt: buildSpeakerAnswerPrompt(lastSpk.text),
      includeFollowUps: true,
    });
    return;
  }

  if (!specificLine) {
    state.acc.lastAnsweredText = targetText;
    state.acc.answered = true;
    state.acc.prewarmReadyFor = '';
    renderAccumulatorUI();
  }

  const tag = intentReason ? `SPEAKER · ${intentReason.toUpperCase()}` : 'SPEAKER';
  await runCopilotAsk({
    questionTag: tag,
    questionText: targetText,
    prompt: buildSpeakerAnswerPrompt(targetText),
    includeFollowUps: true,
  });
}

async function triggerScreenQA() {
  if (state.overlayState.overlayMode === 'simple') await api.setOverlayMode('full');
  showToast('Capturing screen...');
  try {
    const snap = await api.captureScreen();
    enqueueScreenshot(snap);
    const allImgs = state.screenshotQueue.map((s) => s.base64);
    clearScreenshotQueue();
    await runCopilotAsk({
      questionTag: 'SCREEN',
      questionText: `Screen Analysis (${allImgs.length} image${allImgs.length > 1 ? 's' : ''})`,
      prompt:
        'Analyze what is visible across the attached screenshot(s). Give a clear, direct explanation and exact speaking points.',
      imagesBase64: allImgs,
      includeFollowUps: false,
    });
  } catch (err) {
    showToast(`Screen capture error: ${err.message}`);
  }
}

// ==================== WORD-BY-WORD LIVE FEED + ECHO GUARD ====================
function handleLiveInterim(source, text) {
  const clean = (text || '').trim();
  if (source === 'mic') {
    state.youInterim = clean;
    renderYouLiveRow();
    return;
  }

  // Speaker is actively speaking -> cancel any stale prewarm timer
  if (clean) {
    clearTimeout(prewarmTimer);
    if (state.acc.prewarmReadyFor) {
      state.acc.prewarmReadyFor = '';
      api.cancelPrewarm();
    }
    if (state.acc.answered) {
      state.acc.finalSegments = [];
      state.acc.translation = '';
      state.acc.answered = false;
    }
  }
  state.acc.interimText = clean;
  renderAccumulatorUI();
}

function appendTranscriptEntry(entry) {
  const now = Date.now();

  // Mic Echo Guard
  if (entry.source === 'mic' && state.config?.echoGuardEnabled !== false) {
    const check = echoGuard.isMicEcho(entry.text, now);
    if (check.isEcho) {
      state.echoBlockedCount += 1;
      state.youInterim = '';
      updateEchoBadge();
      renderYouLiveRow();
      return;
    }
  } else if (entry.source !== 'mic') {
    echoGuard.recordSystemUtterance(entry.text, now);
  }

  state.transcript.push(entry);
  renderTranscript();

  if (entry.source === 'mic') {
    state.youInterim = '';
    state.youLastFinal = entry.text;
    renderYouLiveRow();
    return;
  }

  // Speaker finalized phrase -> append into live accumulating question card!
  if (state.acc.answered) {
    state.acc.finalSegments = [];
    state.acc.translation = '';
    state.acc.answered = false;
  }
  state.acc.interimText = '';
  state.acc.prewarmReadyFor = '';
  const prevSeg = state.acc.finalSegments[state.acc.finalSegments.length - 1];
  if (prevSeg !== entry.text) {
    state.acc.finalSegments.push(entry.text);
  }
  if (entry.translation) {
    state.acc.translation = state.acc.translation
      ? `${state.acc.translation} ${entry.translation}`
      : entry.translation;
  }
  renderAccumulatorUI();

  // Live translation of accumulated text when Translate is enabled
  if (state.config?.translateEnabled && !entry.translation) {
    const accSnapshot = getAccumulatedSpeakerText();
    api
      .translateText({
        text: accSnapshot,
        targetLanguage: state.config.translateTarget || 'Bahasa Indonesia',
      })
      .then((tr) => {
        if (tr) {
          entry.translation = tr;
          state.acc.translation = tr;
          renderAccumulatorUI();
          renderTranscript();
        }
      })
      .catch(() => {});
  }

  // Sharper Auto-Answer OR Speculative Pre-Warm Cache
  if (state.config?.autoSuggest && !state.isStreaming) {
    const fullAccum = getAccumulatedSpeakerText();
    if (state.config?.smartAutoAnswer !== false) {
      const intent = analyzeTriggerIntent(fullAccum, {
        lastTriggerAt: state.lastAutoTriggerAt,
        now,
        cooldownMs: 4500,
      });
      if (intent.shouldTrigger) {
        state.lastAutoTriggerAt = now;
        answerAccumulatedQuestion(null, intent.reason);
        return;
      }
    } else if (fullAccum.split(/\s+/).length >= 4) {
      state.lastAutoTriggerAt = now;
      answerAccumulatedQuestion();
      return;
    }
  }

  // Auto-OFF: silently pre-warm answer after 480ms pause so Ctrl+Q is instant!
  scheduleSpeculativePrewarm();
}

function renderTranscript() {
  const n = state.transcript.length;
  $('trBadge').textContent = String(n);
  $('trBadge').classList.toggle('hidden', n === 0);

  if (!n) {
    $('transcriptList').innerHTML = '<div class="empty-state">Full session transcript history will appear here.</div>';
    return;
  }

  const list = $('transcriptList');
  list.innerHTML = state.transcript
    .map(
      (t) => `
      <div class="tr-item ${t.source === 'mic' ? 'mic' : ''}">
        <div class="tr-head">
          <span><strong>${escapeHtml(t.speaker || (t.source === 'mic' ? 'You' : 'Speaker'))}</strong> · ${escapeHtml(t.time || '')}</span>
          <button type="button" class="chip-btn" data-ans-line="${escapeHtml(t.id)}">Jawab</button>
        </div>
        <div>${escapeHtml(t.text)}</div>
        ${t.translation ? `<div class="tr-trans">→ ${escapeHtml(t.translation)}</div>` : ''}
      </div>`
    )
    .join('');
  list.scrollTop = list.scrollHeight;
}

const audioCapture = new DualAudioCapture({
  isStreamingMode: () => state.isStreamingStt,
  getThreshold: () => Number(state.config?.vadThreshold ?? 0.014),
  getSilenceMs: () => Number(state.config?.vadSilenceMs ?? 1200),
  getMaxChunkMs: () => Number(state.config?.maxChunkMs ?? 6500),
  onLevel: (src, level) => {
    const h = Math.round(3 + Math.min(1, level) * 9);
    if (src === 'system') $('vuSys').style.height = `${h}px`;
    if (src === 'mic') $('vuMic').style.height = `${h}px`;
  },
  onPcmFrame: ({ source, pcm16Base64 }) => {
    if (state.isStreamingStt) {
      api.pushStreamingAudio({ source, pcm16Base64 });
    }
  },
  onChunk: (chunk) => {
    state.transcribeQueue.push(chunk);
    drainTranscribeQueue();
  },
  onTrackEnded: (_source, label) => {
    showToast(`Audio device disconnected: ${label}`, 3400);
  },
});

async function drainTranscribeQueue() {
  if (state.isTranscribing || !state.transcribeQueue.length) return;
  state.isTranscribing = true;
  while (state.transcribeQueue.length) {
    const chunk = state.transcribeQueue.shift();
    try {
      const res = await api.transcribeAudio({ wavBase64: chunk.wavBase64 });
      const text = (res?.text || '').trim();
      if (!text) continue;
      appendTranscriptEntry({
        id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        source: chunk.source,
        role: chunk.source === 'mic' ? 'user' : 'ai',
        speaker: chunk.source === 'mic' ? state.config?.userName || 'You' : 'Speaker',
        text,
        translation: '',
        time: nowTimeStr(),
      });
    } catch (err) {
      showToast(err.message || 'Audio STT error', 3200);
    }
  }
  state.isTranscribing = false;
}

async function toggleListen() {
  if (state.isListening) {
    audioCapture.stop();
    if (state.isStreamingStt) {
      await api.stopStreamingStt();
      state.isStreamingStt = false;
    }
    state.isListening = false;
    $('ovShell').classList.remove('is-listening');
    $('btnListen').classList.remove('recording');
    $('listenLabel').textContent = 'Listen';
    renderYouLiveRow();
    showToast('Live audio stopped');
    return;
  }

  $('listenLabel').textContent = '...';
  api.warmUpAi();
  const wantStream = shouldUseRealtimeStt();
  state.isStreamingStt = false;

  const res = await audioCapture.start({
    captureSystem: state.config?.captureSystemAudio !== false,
    captureMic: state.config?.captureMic !== false,
    micDeviceId: state.config?.selectedMicId || '',
  });
  if (!res.active) {
    $('listenLabel').textContent = 'Listen';
    showToast(res.errors[0] || 'Audio capture failed');
    return;
  }

  let activeStreamProvider = '';
  if (wantStream) {
    try {
      const st = await api.startStreamingStt({ sources: res.sources });
      state.isStreamingStt = true;
      activeStreamProvider = st?.provider || 'streaming';
    } catch (err) {
      showToast(`${err.message} — fallback ke chunked STT`, 3400);
      state.isStreamingStt = false;
    }
  }

  state.isListening = true;
  $('ovShell').classList.add('is-listening');
  $('btnListen').classList.add('recording');
  $('listenLabel').textContent = state.isStreamingStt ? 'Live WS' : 'Live';
  renderYouLiveRow();
  showToast(
    state.isStreamingStt
      ? `Real-time word-by-word aktif (${activeStreamProvider})`
      : state.config?.sttProvider === 'local-whisper'
        ? 'Listening offline (Local Whisper ONNX)'
        : 'Listening live (System + Mic)'
  );
}

async function generateSummaryNotes() {
  if (!state.transcript.length) {
    showToast('No transcript to summarize yet');
    return;
  }
  switchTab('notes');
  $('btnGenNotes').disabled = true;
  $('btnGenNotes').textContent = 'Summarizing...';
  try {
    const res = await api.generateNotes({ transcript: state.transcript, existingNotes: state.notesMarkdown });
    state.notesMarkdown = res.markdown || '';
    $('notesOutput').innerHTML = renderMarkdown(state.notesMarkdown);
    await renderMermaidDiagrams($('notesOutput'));
    showToast('Summary ready');
  } catch (err) {
    showToast(err.message || 'Summary failed', 3200);
  } finally {
    $('btnGenNotes').disabled = false;
    $('btnGenNotes').textContent = 'Generate Summary';
  }
}

async function saveAndCloseOverlay() {
  clearTimeout(prewarmTimer);
  api.cancelPrewarm();
  audioCapture.stop();
  if (state.isStreamingStt) await api.stopStreamingStt();
  api.abortStream();
  if (state.transcript.length >= 2) {
    const modeDef = state.modes[state.config?.mode] || state.modes.interview;
    await api.saveSession({
      id: state.sessionId,
      type: modeDef.id,
      categoryLabel: modeDef.name,
      title: `${modeDef.name} — Live Overlay`,
      createdAt: state.sessionStartedAt,
      durationSec: Math.round((Date.now() - state.sessionStartedAt) / 1000),
      messages: state.transcript,
      notes: state.notesMarkdown,
      scorecard: null,
    });
  }
  await api.closeOverlay();
}

function wireEvents() {
  $('btnListen').addEventListener('click', toggleListen);
  $('btnSuggest').addEventListener('click', () => answerAccumulatedQuestion());
  $('btnAnswerAcc').addEventListener('click', () => answerAccumulatedQuestion());
  $('btnSimpleAnswerAcc').addEventListener('click', () => answerAccumulatedQuestion());
  $('btnResetAcc').addEventListener('click', resetSpeakerAccumulator);
  $('btnSimpleResetAcc').addEventListener('click', resetSpeakerAccumulator);
  $('btnCopyAcc').addEventListener('click', async () => {
    const txt = getAccumulatedSpeakerText();
    if (txt) {
      await api.copyText(txt);
      showToast('Copied speaker text');
    }
  });

  $('btnScreenQA').addEventListener('click', triggerScreenQA);
  $('btnCropScreen').addEventListener('click', () => api.openScreenCropper());
  $('btnQuickNotes').addEventListener('click', generateSummaryNotes);

  $('modeSelect').addEventListener('change', () => {
    const nextMode = $('modeSelect').value;
    state.currentFollowUps = DEFAULT_FOLLOWUPS_BY_MODE[nextMode] || DEFAULT_FOLLOWUPS_BY_MODE.interview;
    renderFollowUps();
    api.saveConfig({ mode: nextMode });
  });
  $('btnToggleMode').addEventListener('click', () => {
    api.setOverlayMode(state.overlayState.overlayMode === 'simple' ? 'full' : 'simple');
  });
  $('btnPrivacy').addEventListener('click', async () => {
    const next = !state.overlayState.privacyMode;
    await api.setPrivacyMode(next);
    showToast(next ? 'Privacy Shield ON' : 'Privacy Shield OFF');
  });
  $('btnGhost').addEventListener('click', () => api.setGhostMode(!state.overlayState.ghostMode));
  $('btnCollapse').addEventListener('click', () => api.setCollapsed(!state.overlayState.collapsed));
  $('btnEndOverlay').addEventListener('click', saveAndCloseOverlay);
  $('btnOpenSettingsDash').addEventListener('click', () => api.focusDashboard('providers'));

  document.querySelectorAll('.tab-btn').forEach((b) =>
    b.addEventListener('click', () => switchTab(b.dataset.tab))
  );

  // Natural vs Bullets style switch
  const setAnswerStyle = async (style) => {
    api.cancelPrewarm();
    state.acc.prewarmReadyFor = '';
    await api.saveConfig({ answerStyle: style });
    showToast(style === 'natural' ? 'Mode: Natural Spoken Script' : 'Mode: Bullet Points');
    if (state.currentQuestion && $('answerWrap').style.display !== 'none' && !state.isStreaming) {
      runCopilotAsk({
        questionTag: state.currentQuestionTag,
        questionText: state.currentQuestion,
        prompt: buildSpeakerAnswerPrompt(state.currentQuestion),
        answerStyle: style,
        includeFollowUps: true,
      });
    }
  };
  $('btnStyleNatural').addEventListener('click', () => setAnswerStyle('natural'));
  $('btnStyleBullets').addEventListener('click', () => setAnswerStyle('bullets'));

  // Revision button inside Q&A card
  $('btnReviseAnswer').addEventListener('click', () => {
    if (!state.currentQuestion) return;
    runCopilotAsk({
      questionTag: state.currentQuestionTag,
      questionText: state.currentQuestion,
      prompt: `Rewrite a fresher, smoother, more natural spoken version of my answer to this question:\n"${state.currentQuestion}"\n\nPrevious draft to improve:\n${state.currentAnswer}`,
      includeFollowUps: true,
    });
  });

  $('btnCopyQuestion').addEventListener('click', async () => {
    if (state.currentQuestion) {
      await api.copyText(state.currentQuestion);
      showToast('Copied question');
    }
  });

  const copyCurrentAnswer = async () => {
    if (state.currentAnswer) {
      await api.copyText(state.currentAnswer);
      showToast('Copied suggested answer');
    }
  };
  $('btnCopyAnswer').addEventListener('click', copyCurrentAnswer);
  $('btnSimpleCopyAns').addEventListener('click', copyCurrentAnswer);

  // Follow-up chips Q1, Q2, Q3
  $('followUpList').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-followup-idx]');
    if (!chip) return;
    const idx = Number(chip.dataset.followupIdx);
    const q = state.currentFollowUps[idx];
    if (!q) return;
    runCopilotAsk({
      questionTag: `Q${idx + 1}`,
      questionText: q,
      prompt: `Give me a natural, directly speakable response or way to ask/handle this question in the conversation:\n"${q}"`,
      includeFollowUps: true,
    });
  });

  const setAuto = (val) => api.saveConfig({ autoSuggest: val });
  $('chkAutoSuggest').addEventListener('change', () => setAuto($('chkAutoSuggest').checked));
  $('chkSimpleAuto').addEventListener('change', () => setAuto($('chkSimpleAuto').checked));
  $('chkDrawDiagram').addEventListener('change', () => api.saveConfig({ drawDiagramMode: $('chkDrawDiagram').checked }));

  const setTrans = (val) => api.saveConfig({ translateEnabled: val });
  $('chkTranslate').addEventListener('change', () => setTrans($('chkTranslate').checked));
  $('chkQuickTranslate').addEventListener('change', () => setTrans($('chkQuickTranslate').checked));
  $('chkSimpleTrans').addEventListener('change', () => setTrans($('chkSimpleTrans').checked));
  $('translateTarget').addEventListener('change', () => api.saveConfig({ translateTarget: $('translateTarget').value }));

  // Font size controls (A- / A+) & Teleprompter Auto-Scroll
  const bumpFontSize = async (delta) => {
    const cur = Number(state.config?.fontSize) || 14;
    const next = Math.min(24, Math.max(12, cur + delta));
    if (next === cur) return;
    document.documentElement.style.setProperty('--hud-font-size', `${next}px`);
    if ($('lblFontSizeChip')) $('lblFontSizeChip').textContent = String(next);
    await api.saveConfig({ fontSize: next });
  };
  $('btnFontDec')?.addEventListener('click', () => bumpFontSize(-1));
  $('btnFontInc')?.addEventListener('click', () => bumpFontSize(1));

  // Cycle Auto-Scroll: OFF -> 1x -> 1.5x -> 2x -> OFF
  $('btnAutoScroll')?.addEventListener('click', async () => {
    const on = Boolean(state.config?.teleprompterAutoScroll);
    const spd = Number(state.config?.teleprompterSpeed) || 1;
    let nextOn = true;
    let nextSpd = 1;
    if (!on) {
      nextOn = true;
      nextSpd = 1;
    } else if (spd < 1.5) {
      nextOn = true;
      nextSpd = 1.5;
    } else if (spd < 2) {
      nextOn = true;
      nextSpd = 2;
    } else {
      nextOn = false;
      nextSpd = 1;
    }
    await api.saveConfig({ teleprompterAutoScroll: nextOn, teleprompterSpeed: nextSpd });
    showToast(nextOn ? `Teleprompter Auto-Scroll: ${nextSpd}x` : 'Teleprompter Auto-Scroll: OFF');
  });

  // Pause auto-scroll gracefully when user hovers or scrolls manually
  $('copilotStage')?.addEventListener('wheel', () => teleprompterScroll.pauseTemporarily(3200), { passive: true });
  $('copilotStage')?.addEventListener('mouseenter', () => {
    if (state.config?.teleprompterAutoScroll) teleprompterScroll.pausedByUser = true;
  });
  $('copilotStage')?.addEventListener('mouseleave', () => {
    teleprompterScroll.pausedByUser = false;
  });

  // Dynamic Custom Quick Steer Chips
  $('steerChipsContainer')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit-chips]');
    if (editBtn) {
      api.focusDashboard('settings');
      return;
    }
    const chipBtn = e.target.closest('[data-chip-idx]');
    if (!chipBtn) return;
    const chip = getActiveSteerChips()[Number(chipBtn.dataset.chipIdx)];
    if (!chip) return;
    const contextBlob = state.currentAnswer || getAccumulatedSpeakerText() || state.currentQuestion || '';
    const fullPrompt = contextBlob
      ? `${chip.prompt}\n\nContext / previous answer:\n${contextBlob}`
      : chip.prompt;
    runCopilotAsk({
      questionTag: 'STEER',
      questionText: chip.label,
      prompt: fullPrompt,
      drawDiagram: Boolean(chip.drawDiagram),
      includeFollowUps: !chip.drawDiagram,
    });
  });

  $('btnClearCopilot').addEventListener('click', () => {
    api.abortStream();
    state.currentRawAnswer = '';
    state.currentAnswer = '';
    state.currentQuestion = '';
    clearScreenshotQueue();
    $('answerWrap').style.display = 'none';
    $('simpleQaCard').style.display = 'none';
    $('emptyHero').style.display = 'flex';
    $('simpleAnswerContent').innerHTML = '';
    setStreamingUI(false);
    renderAccumulatorUI();
  });

  // Multi-screenshot queue
  $('queueThumbs').addEventListener('click', (e) => {
    const rm = e.target.closest('[data-remove-snap]');
    if (!rm) return;
    state.screenshotQueue = state.screenshotQueue.filter((s) => s.id !== rm.dataset.removeSnap);
    renderScreenshotQueue();
  });
  $('btnClearQueue').addEventListener('click', clearScreenshotQueue);
  $('btnAnalyzeQueue').addEventListener('click', () => {
    if (!state.screenshotQueue.length) return;
    runCopilotAsk({
      questionTag: 'SCREEN',
      questionText: `Analyze ${state.screenshotQueue.length} Screenshot(s)`,
      prompt: 'Synthesize and analyze all attached screenshots in order. Provide the exact solution and talking points.',
      includeFollowUps: false,
    });
  });

  $('btnAttachSnap').addEventListener('click', async () => {
    try {
      const snap = await api.captureScreen();
      enqueueScreenshot(snap);
      $('askInput').focus();
      showToast(`Queued screenshot (${state.screenshotQueue.length}/4)`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('askForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const txt = $('askInput').value.trim();
    if (!txt && !state.screenshotQueue.length) return;
    $('askInput').value = '';
    runCopilotAsk({
      questionTag: state.screenshotQueue.length ? 'SCREEN' : 'ASK AI',
      questionText: txt || `Analyze ${state.screenshotQueue.length} Screenshot(s)`,
      prompt: txt || 'Explain and answer what is visible in the attached screenshot(s).',
      includeFollowUps: !state.screenshotQueue.length,
    });
  });
  $('btnAskStop').addEventListener('click', () => api.abortStream());

  $('transcriptList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ans-line]');
    if (!btn) return;
    const item = state.transcript.find((t) => t.id === btn.dataset.ansLine);
    if (item) answerAccumulatedQuestion(item.text);
  });
  $('btnCopyTranscript').addEventListener('click', async () => {
    if (!state.transcript.length) return;
    const txt = state.transcript.map((t) => `[${t.time}] ${t.speaker}: ${t.text}`).join('\n');
    await api.copyText(txt);
    showToast('Copied transcript');
  });
  $('btnClearTranscript').addEventListener('click', () => {
    state.transcript = [];
    renderTranscript();
  });

  $('btnGenNotes').addEventListener('click', generateSummaryNotes);
  $('btnCopyNotes').addEventListener('click', async () => {
    if (state.notesMarkdown) {
      await api.copyText(state.notesMarkdown);
      showToast('Copied summary');
    }
  });
  $('btnExportNotes').addEventListener('click', async () => {
    if (!state.notesMarkdown) return;
    const res = await api.exportNotesMarkdown(state.notesMarkdown);
    if (res?.saved) showToast('Exported .md');
  });

  const onCopyBlock = async (e) => {
    const mmdBtn = e.target.closest('[data-copy-mermaid]');
    if (mmdBtn) {
      await api.copyText(decodeURIComponent(mmdBtn.dataset.copyMermaid || ''));
      mmdBtn.textContent = 'Copied!';
      setTimeout(() => (mmdBtn.textContent = 'Copy Diagram'), 1200);
      return;
    }
    const btn = e.target.closest('.md-copy-code');
    if (!btn) return;
    const code = btn.closest('.md-code-wrap')?.querySelector('pre code')?.textContent;
    if (code) {
      await api.copyText(code);
      btn.textContent = 'Copied!';
      setTimeout(() => (btn.textContent = 'Copy'), 1200);
    }
  };
  $('copilotStage').addEventListener('click', onCopyBlock);
  $('notesOutput').addEventListener('click', onCopyBlock);

  // Main Process Streaming AI Events
  api.onStreamDelta(({ requestId, delta, meta }) => {
    if (requestId !== state.activeRequestId) return;
    if (!state.firstTokenShown) {
      state.firstTokenShown = true;
      const elapsed = meta?.ttftMs ?? Math.round(performance.now() - state.requestStartedAt);
      const pill = formatLatencyPill(elapsed, Boolean(meta?.fromPrewarm));
      $('qaLatencyBadge').textContent = pill;
      $('qaLatencyBadge').style.display = 'inline-flex';
      $('simpleLatencyBadge').textContent = pill;
      $('simpleLatencyBadge').style.display = 'inline-flex';
    }
    state.currentRawAnswer += delta;
    const { answer, questions } = parseAnswerAndFollowUps(state.currentRawAnswer);
    state.currentAnswer = answer;
    const html = renderMarkdown(answer);
    $('answerContent').innerHTML = html;
    $('simpleAnswerContent').innerHTML = html;
    if (questions.length) {
      state.currentFollowUps = questions;
      renderFollowUps(questions);
    }
    $('answerStatusLabel').textContent = 'Streaming...';
    $('simpleStateText').textContent = 'Streaming...';
  });

  api.onStreamDone(async ({ requestId, fullText, aborted, meta }) => {
    if (requestId !== state.activeRequestId) return;
    if (fullText) {
      state.currentRawAnswer = fullText;
      const { answer, questions } = parseAnswerAndFollowUps(fullText);
      state.currentAnswer = answer;
      const html = renderMarkdown(answer);
      $('answerContent').innerHTML = html;
      $('simpleAnswerContent').innerHTML = html;
      await renderMermaidDiagrams($('answerContent'));
      await renderMermaidDiagrams($('simpleAnswerContent'));
      if (questions.length) {
        state.currentFollowUps = questions;
        renderFollowUps(questions);
      }
    }
    if (!state.firstTokenShown && meta) {
      const pill = formatLatencyPill(meta.ttftMs ?? 10, Boolean(meta.fromPrewarm));
      $('qaLatencyBadge').textContent = pill;
      $('qaLatencyBadge').style.display = 'inline-flex';
      $('simpleLatencyBadge').textContent = pill;
      $('simpleLatencyBadge').style.display = 'inline-flex';
    }
    const status = aborted ? 'Stopped' : `Done · ${nowTimeStr()}`;
    $('answerStatusLabel').textContent = status;
    $('simpleStateText').textContent = status;
    setStreamingUI(false);
  });

  api.onStreamError(({ requestId, error }) => {
    if (requestId !== state.activeRequestId) return;
    const errHtml = `<div class="error-box">${escapeHtml(error)}</div>`;
    $('answerContent').innerHTML = errHtml;
    $('simpleAnswerContent').innerHTML = errHtml;
    $('answerStatusLabel').textContent = 'Error';
    $('simpleStateText').textContent = 'Error';
    setStreamingUI(false);
  });

  api.onCroppedScreenshot(async (cropped) => {
    if (state.overlayState.overlayMode === 'simple') await api.setOverlayMode('full');
    if (state.overlayState.collapsed) await api.setCollapsed(false);
    switchTab('copilot');
    enqueueScreenshot(cropped);
    showToast(`Added cropped area (${state.screenshotQueue.length}/4)`, 2800);
  });

  // Real-Time Word-by-Word Streaming STT Events
  api.onSttInterim(({ source, text }) => handleLiveInterim(source, text));
  api.onSttFinal(({ source, text }) => {
    if (!text || !text.trim()) return;
    appendTranscriptEntry({
      id: `ws_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      source,
      role: source === 'mic' ? 'user' : 'ai',
      speaker: source === 'mic' ? state.config?.userName || 'You' : 'Speaker',
      text: text.trim(),
      translation: '',
      time: nowTimeStr(),
    });
  });

  api.onSttError(({ message }) => showToast(message || 'Streaming STT error', 3400));
  api.onLocalWhisperStatus((st) => st?.state === 'downloading' && showToast(st.message, 2500));

  // Voice Studio live word-by-word relay
  api.onLiveInterim(({ source, text }) => handleLiveInterim(source || 'system', text));
  api.onLiveUtterance((entry) => appendTranscriptEntry(entry));

  api.onShortcutAction((action) => {
    if (action === 'suggest-answer') answerAccumulatedQuestion();
    else if (action === 'screenshot-qa') triggerScreenQA();
    else if (action === 'toggle-listen') toggleListen();
  });

  api.onConfigUpdated((cfg) => {
    state.config = cfg;
    syncConfigUI();
  });
  api.onOverlayStateChanged((ov) => {
    state.overlayState = ov;
    syncOverlayChrome();
  });
}

async function init() {
  const initial = await api.getInitialState();
  state.config = initial.config;
  state.providers = initial.providers;
  state.modes = initial.modes;
  state.languages = initial.languages;
  state.defaultQuickSteerChips = initial.defaultQuickSteerChips || [];
  state.overlayState = initial.overlayState;

  $('modeSelect').innerHTML = Object.values(state.modes)
    .map((m) => `<option value="${m.id}">${escapeHtml(m.shortLabel)}</option>`)
    .join('');

  $('translateTarget').innerHTML = state.languages
    .filter((l) => l.id !== 'auto' && !l.id.startsWith('Bilingual'))
    .map((l) => `<option value="${l.id}">${escapeHtml(l.label)}</option>`)
    .join('');

  syncConfigUI();
  syncOverlayChrome();
  renderAccumulatorUI();
  renderYouLiveRow();
  renderFollowUps();
  wireEvents();
  api.warmUpAi();
}

init();
