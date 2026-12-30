import { DualAudioCapture, listAudioInputDevices } from './audio-capture.js';
import { renderMarkdown, renderMermaidDiagrams } from './markdown.js';

const GITHUB_REPO_URL = 'https://github.com/tlr13/athenai';
const GITHUB_API_GUIDE_URL = 'https://github.com/tlr13/athenai/blob/main/docs/API_KEY_GUIDE.md';

const api = window.athenAPI;
const $ = (id) => document.getElementById(id);

const state = {
  appVersion: '1.0.0',
  config: null,
  providers: {},
  modes: {},
  simulationTypes: [],
  voiceLanguages: [],
  languages: [],
  sttLanguages: [],
  localWhisperModels: [],
  defaultSampleProfile: '',
  defaultQuickSteerChips: [],
  questionBank: [],
  sessions: [],
  overlayState: { open: false, overlayMode: 'full' },

  activePage: 'home',
  selectedSimType: 'interview',
  overlayLaunchPurpose: 'standalone', // 'standalone' | 'simulation'
  historyFilter: 'All',
  historySearch: '',
  qbFilter: 'All',
  activeDetailSessionId: null,
  onbStep: 1,
  latestReleaseUrl: '',

  // Active Voice Simulation state
  sim: {
    active: false,
    id: null,
    type: 'interview',
    interviewLanguage: 'English (US)',
    userLanguage: 'English (US)',
    translate: false,
    cvProfile: '',
    startedAt: 0,
    timerInterval: null,
    clockInterval: null,
    messages: [], // [{ role:'ai'|'user', speaker, text, translation, time }]
    micActive: false,
    camActive: false,
    camStream: null,
    captionsOn: true,
    sideMode: 'people', // 'people' | 'chat' | null
    aiBusy: false,
    liveNative: false,
    orbState: 'listening', // 'listening' | 'speaking' | 'thinking'
  },
};

let toastTimer = null;
function showToast(msg, duration = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), duration);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function estimateTokens(text) {
  const len = (text || '').trim().length;
  return len ? Math.max(1, Math.round(len / 4)) : 0;
}

function debounce(fn, ms = 280) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function nowTimeStr() {
  return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function formatSessionDate(ts) {
  const d = new Date(ts || Date.now());
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) +
    ', ' +
    d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function hasActiveApiKey() {
  if (!state.config) return false;
  const p = state.config.provider || 'gemini';
  if (p === 'custom') return true;
  return Boolean((state.config.apiKeys?.[p] || '').trim());
}

async function patchConfig(partial) {
  state.config = await api.saveConfig(partial);
  syncGlobalUI();
}

function openModal(id) {
  $(id)?.classList.add('visible');
}

function closeModal(id) {
  $(id)?.classList.remove('visible');
}

function navigateTo(pageId) {
  if (state.activePage === 'settings' && pageId !== 'settings') {
    micTester.stop();
  }
  state.activePage = pageId;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.page === pageId);
  });
  document.querySelectorAll('.page-view').forEach((v) => {
    v.classList.toggle('active', v.id === `page-${pageId}`);
  });
  if (pageId === 'history') renderHistoryPage();
  if (pageId === 'scorecard') renderScorecardPage();
  if (pageId === 'questions') renderQuestionBank();
  if (pageId === 'settings') renderSteerChipsEditor();
}

// ==================== LIVE MIC TEST METER (SETTINGS & ONBOARDING) ====================
const micTester = {
  active: false,
  target: null,
  stream: null,
  ctx: null,
  raf: null,
  peakHit: false,

  async toggle(target) {
    if (this.active && this.target === target) {
      this.stop();
      return;
    }
    this.stop();
    await this.start(target);
  },

  async start(target) {
    const isOnb = target === 'onboarding';
    const btn = $(isOnb ? 'btnOnbTestMic' : 'btnTestMicSettings');
    const fill = $(isOnb ? 'onbMicVuFill' : 'settingsMicVuFill');
    const status = $(isOnb ? 'onbMicStatus' : 'settingsMicStatus');
    const deviceId = $(isOnb ? 'onbMicSelect' : 'selMicDevice')?.value || '';

    try {
      const constraints = deviceId ? { audio: { deviceId: { exact: deviceId } }, video: false } : { audio: true, video: false };
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.ctx = new AudioContext();
      const src = this.ctx.createMediaStreamSource(this.stream);
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);

      const data = new Float32Array(analyser.fftSize);
      this.active = true;
      this.target = target;
      this.peakHit = false;
      if (btn) btn.textContent = '⏹ Stop Tes Mic';
      if (status) {
        status.classList.remove('live-ok');
        status.textContent = 'Mendengarkan... coba ucapkan "Halo tes 1 2 3"';
      }

      const tick = () => {
        if (!this.active) return;
        analyser.getFloatTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        const rms = Math.sqrt(sum / data.length);
        const pct = Math.min(100, Math.round(rms * 460));
        if (fill) fill.style.width = `${pct}%`;

        if (rms > 0.018 && !this.peakHit) {
          this.peakHit = true;
          if (status) {
            status.classList.add('live-ok');
            status.textContent = '✓ Mikrofon aktif & suara terdeteksi jelas!';
          }
        }
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    } catch (err) {
      this.stop();
      if (status) {
        status.classList.remove('live-ok');
        status.textContent = `Gagal mengakses mikrofon: ${err.message}`;
      }
      showToast('Izin mikrofon ditolak atau perangkat tidak ditemukan', 3200);
    }
  },

  stop() {
    this.active = false;
    cancelAnimationFrame(this.raf);
    this.raf = null;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    for (const [btnId, fillId, statusId, defBtn] of [
      ['btnOnbTestMic', 'onbMicVuFill', 'onbMicStatus', '🎙 Mulai Tes Mic'],
      ['btnTestMicSettings', 'settingsMicVuFill', 'settingsMicStatus', '🎙 Test Mic Live'],
    ]) {
      if ($(btnId)) $(btnId).textContent = defBtn;
      if ($(fillId)) $(fillId).style.width = '0%';
      if ($(statusId) && !this.peakHit && this.target === (btnId === 'btnOnbTestMic' ? 'onboarding' : 'settings')) {
        $(statusId).classList.remove('live-ok');
        $(statusId).textContent = 'Tes dihentikan.';
      }
    }
    this.target = null;
  },
};

// ==================== 3-STEP ONBOARDING WIZARD ====================
function syncOnboardingProviderFields() {
  const pId = $('onbProvider')?.value || state.config?.provider || 'gemini';
  const pMeta = state.providers[pId] || state.providers.gemini;
  if (!pMeta) return;
  $('onbApiKey').value = state.config?.apiKeys?.[pId] || '';
  $('onbApiKey').placeholder = pMeta.keyPlaceholder || '';
  $('btnOnbGetKey').textContent =
    pId === 'custom' ? '⬇ Unduh Ollama ↗' : `🔑 Ambil API Key ${pMeta.name.split(' ')[0]} ↗`;
  $('onbTestResult').className = 'test-result';
  $('onbTestResult').textContent = '';
}

function setOnboardingStep(step) {
  const clamped = Math.min(3, Math.max(1, Number(step) || 1));
  if (state.onbStep === 2 && clamped !== 2) micTester.stop();
  state.onbStep = clamped;
  for (let i = 1; i <= 3; i++) {
    $(`onbStep${i}`)?.classList.toggle('active', i === clamped);
  }
  document.querySelectorAll('.onb-step-pill').forEach((pill) => {
    const n = Number(pill.dataset.onbStep);
    pill.classList.toggle('active', n === clamped);
    pill.classList.toggle('done', n < clamped);
  });
}

function openOnboardingWizard(step = 1) {
  const sel = $('onbProvider');
  if (sel && !sel.options.length) {
    for (const p of Object.values(state.providers)) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.name} — ${p.badge}`;
      sel.appendChild(opt);
    }
  }
  if (sel) sel.value = state.config?.provider || 'gemini';
  syncOnboardingProviderFields();
  if ($('chkOnbPrivacy')) $('chkOnbPrivacy').checked = state.config?.privacyMode !== false;
  if ($('txtOnbCv')) $('txtOnbCv').value = state.config?.userProfile || '';
  if ($('onbLangSelect')) $('onbLangSelect').value = state.config?.uiLanguage || 'id';
  setOnboardingStep(step);
  $('onboardingView').classList.add('visible');
}

// ==================== CUSTOM QUICK STEER CHIPS EDITOR ====================
function getActiveSteerChips() {
  const list = state.config?.quickSteerChips;
  if (Array.isArray(list) && list.length) return list;
  return state.defaultQuickSteerChips || [];
}

function renderSteerChipsEditor() {
  const el = $('steerChipsEditorList');
  if (!el) return;
  const chips = getActiveSteerChips();
  if (!chips.length) {
    el.innerHTML = '<div class="field-hint">Belum ada Quick Steer Chip. Tambahkan di bawah atau klik Reset Default.</div>';
    return;
  }
  el.innerHTML = chips
    .map(
      (c, idx) => `
      <div class="chip-editor-item">
        <div class="chip-editor-meta">
          <div class="chip-editor-label">
            <span>${escapeHtml(c.label)}</span>
            ${c.drawDiagram ? '<span class="badge-pill" style="font-size:10px">Mermaid Diagram</span>' : ''}
          </div>
          <div class="chip-editor-prompt">${escapeHtml(c.prompt)}</div>
        </div>
        <button type="button" class="btn-dark danger" style="height:28px;padding:0 9px;font-size:11px" data-del-chip="${idx}" title="Hapus chip">Hapus</button>
      </div>`
    )
    .join('');
}

// ==================== UPDATE CHECKER ====================
async function runUpdateCheck({ silent = false } = {}) {
  const btn = $('btnCheckUpdates');
  const statusEl = $('updateStatusText');
  const openBtn = $('btnOpenReleaseUrl');
  const pill = $('sidebarUpdatePill');

  if (!silent && btn) {
    btn.disabled = true;
    btn.textContent = 'Memeriksa...';
  }
  if (!silent && statusEl) {
    statusEl.textContent = 'Menghubungi GitHub...';
    statusEl.style.color = '';
  }

  try {
    const res = await api.checkForUpdates();
    if (!res?.ok) {
      if (!silent && statusEl) statusEl.textContent = res?.message || 'Tidak dapat memeriksa pembaruan.';
      return;
    }
    if (res.hasUpdate) {
      state.latestReleaseUrl = res.releaseUrl || GITHUB_REPO_URL;
      if (statusEl) {
        statusEl.textContent = `Versi baru tersedia: v${res.latestVersion} (saat ini v${res.currentVersion})`;
        statusEl.style.color = '#7dd3fc';
      }
      if (openBtn) openBtn.style.display = 'inline-flex';
      if (pill) {
        pill.textContent = `⬆ Update v${res.latestVersion} tersedia ↗`;
        pill.style.display = 'block';
      }
    } else {
      if (statusEl) {
        statusEl.textContent = `✓ AthenAI v${res.currentVersion} sudah versi terbaru.`;
        statusEl.style.color = '#6ee7b7';
      }
      if (openBtn) openBtn.style.display = 'none';
      if (pill) pill.style.display = 'none';
    }
  } finally {
    if (!silent && btn) {
      btn.disabled = false;
      btn.textContent = '🔄 Check for Updates';
    }
  }
}

// ==================== SYNC UI ====================
function syncGlobalUI() {
  if (!state.config) return;
  const cfg = state.config;
  const pId = cfg.provider || 'gemini';
  const pMeta = state.providers[pId] || { name: pId, defaultModel: '' };
  const model = cfg.models?.[pId] || pMeta.defaultModel || '';

  $('sidebarUserName').textContent = cfg.userName || 'Personal User';
  $('footerProviderName').textContent = pMeta.name;
  $('footerModelName').textContent = model;

  const ready = hasActiveApiKey();
  $('footerApiDot').classList.toggle('warn', !ready);
  $('homeApiBanner').style.display = ready ? 'none' : 'flex';

  $('homeDisplayName').value = cfg.userName || '';
  $('homeDefaultMode').value = cfg.mode || 'interview';
  $('homeOverlayStatus').textContent = state.overlayState.open
    ? `Overlay: Active (${state.overlayState.overlayMode === 'simple' ? 'Simple' : 'Full'})`
    : 'Overlay: Closed';

  // CV stats
  const cvText = cfg.userProfile || '';
  const tokens = estimateTokens(cvText);
  const fileLabel = cfg.profileFileName || 'Profil_Default.txt';
  const extTag = (fileLabel.split('.').pop() || 'TXT').toUpperCase();
  $('cvPageFileBadge').textContent = `${extTag} ${fileLabel}`;
  $('cvPageTokenCount').textContent = `~${tokens} tokens`;
  $('modalCvFileChip').textContent = `${extTag} ${fileLabel}`;
  $('modalCvTokens').textContent = `~${tokens} tokens`;

  const vocabItems = (cfg.customVocabulary || '')
    .split(/[\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if ($('vocabCountBadge')) {
    $('vocabCountBadge').textContent = `${vocabItems.length} custom term${vocabItems.length === 1 ? '' : 's'}`;
  }
}

function populateProviderForm() {
  const cfg = state.config;
  const pId = cfg.provider || 'gemini';
  const pMeta = state.providers[pId];
  if (!pMeta) return;

  $('selProvider').value = pId;
  $('lblProviderName').textContent = pMeta.name;
  $('inpApiKey').value = cfg.apiKeys?.[pId] || '';
  $('inpApiKey').placeholder = pMeta.keyPlaceholder || '';
  $('lblKeyHint').textContent = pMeta.keyHint || '';

  if ($('btnGetProviderKey')) {
    $('btnGetProviderKey').textContent =
      pId === 'custom' ? '⬇ Unduh Ollama ↗' : `🔑 Ambil API Key ${pMeta.name.split(' ')[0]} ↗`;
  }
  if ($('apiGuideTitle') && $('apiGuideSteps')) {
    $('apiGuideTitle').textContent =
      pId === 'custom'
        ? 'Panduan Cepat: Menjalankan Ollama Lokal (100% Offline Tanpa API Key)'
        : `Panduan Cepat: Mendapatkan API Key ${pMeta.name}`;
    const steps = Array.isArray(pMeta.setupSteps) ? pMeta.setupSteps : [];
    $('apiGuideSteps').innerHTML = steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('');
  }

  const selModel = $('selModel');
  selModel.innerHTML = '';
  for (const m of pMeta.models || []) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    selModel.appendChild(opt);
  }

  const savedModel = cfg.models?.[pId] || pMeta.defaultModel;
  const isPreset = (pMeta.models || []).some((m) => m.id === savedModel);
  selModel.value = isPreset ? savedModel : pMeta.defaultModel;
  $('inpCustomModel').value = isPreset ? '' : savedModel;
  $('customBaseUrlField').style.display = pId === 'custom' ? 'flex' : 'none';
  $('inpCustomBaseUrl').value = cfg.customBaseUrl || 'http://localhost:11434/v1';
  $('testResult').className = 'test-result';
}

function populateControls() {
  const cfg = state.config;

  // Providers dropdown
  const selProv = $('selProvider');
  selProv.innerHTML = '';
  for (const p of Object.values(state.providers)) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = `${p.name} — ${p.badge}`;
    selProv.appendChild(opt);
  }
  populateProviderForm();

  // Default modes
  const homeMode = $('homeDefaultMode');
  homeMode.innerHTML = '';
  for (const m of Object.values(state.modes)) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = `${m.name} — ${m.subtitle}`;
    homeMode.appendChild(opt);
  }

  // Output languages
  const selOutLang = $('selOutputLangPage');
  selOutLang.innerHTML = '';
  for (const l of state.languages) {
    const opt = document.createElement('option');
    opt.value = l.id;
    opt.textContent = l.label;
    selOutLang.appendChild(opt);
  }
  selOutLang.value = cfg.outputLanguage || 'auto';

  // STT languages
  const selSttLang = $('selSttLang');
  selSttLang.innerHTML = '';
  for (const l of state.sttLanguages) {
    const opt = document.createElement('option');
    opt.value = l.code;
    opt.textContent = l.label;
    selSttLang.appendChild(opt);
  }
  selSttLang.value = cfg.sttLanguage || '';
  $('selSttProvider').value = cfg.sttProvider || 'auto';
  $('inpDeepgramKey').value = cfg.apiKeys?.deepgram || '';

  const selLocal = $('selLocalWhisperModel');
  selLocal.innerHTML = '';
  for (const m of state.localWhisperModels || []) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    selLocal.appendChild(opt);
  }
  selLocal.value = cfg.localWhisperModel || 'onnx-community/whisper-base';

  // Voice simulation language selects
  for (const selId of ['selSimInterviewLang', 'selSimUserLang']) {
    const el = $(selId);
    el.innerHTML = '';
    for (const vl of state.voiceLanguages) {
      const opt = document.createElement('option');
      opt.value = vl.id;
      opt.textContent = vl.recommended ? `${vl.label}  (Recommended)` : vl.label;
      el.appendChild(opt);
    }
  }
  $('selSimInterviewLang').value = cfg.interviewLanguage || 'English (US)';
  $('selSimUserLang').value = cfg.userLanguage || 'English (US)';
  syncSimLangBadges();

  // CV, Rich Context & Settings controls
  $('txtCvPage').value = cfg.userProfile || '';
  $('txtJobDesc').value = cfg.jobDescription || '';
  $('txtCompanyBrief').value = cfg.companyBrief || '';
  $('txtCustomVocab').value = cfg.customVocabulary || '';
  $('chkSessionMemory').checked = cfg.sessionMemoryEnabled !== false;
  $('txtCustomSysPromptPage').value = cfg.customSystemPrompt || '';
  $('chkPrivacy').checked = Boolean(cfg.privacyMode);
  $('chkAlwaysOnTop').checked = Boolean(cfg.alwaysOnTop);
  $('chkEchoGuard').checked = cfg.echoGuardEnabled !== false;
  $('chkSmartAuto').checked = cfg.smartAutoAnswer !== false;
  $('chkDrawDiagramDefault').checked = Boolean(cfg.drawDiagramMode);
  $('chkCapSys').checked = cfg.captureSystemAudio !== false;
  $('chkCapMic').checked = cfg.captureMic !== false;

  $('rngOpacity').value = cfg.opacity ?? 0.94;
  $('valOpacity').textContent = `${Math.round(Number(cfg.opacity ?? 0.94) * 100)}%`;

  $('rngFontSize').value = cfg.fontSize ?? 14;
  $('valFontSize').textContent = `${cfg.fontSize ?? 14}px`;

  $('rngVad').value = cfg.vadThreshold ?? 0.014;
  $('valVad').textContent = Number(cfg.vadThreshold ?? 0.014).toFixed(3);

  $('rngSilence').value = cfg.vadSilenceMs ?? 1200;
  $('valSilence').textContent = `${(Number(cfg.vadSilenceMs ?? 1200) / 1000).toFixed(1)}s`;

  renderSimTypeCards();
  renderHistoryPage();
  renderQuestionBank();
  renderScorecardPage();
  renderSteerChipsEditor();
  if ($('lblAppVersion')) $('lblAppVersion').textContent = `v${state.appVersion}`;
  syncGlobalUI();

  if (!cfg.onboardingDone) {
    openOnboardingWizard(1);
  }
}

function getSimIconSvg(typeId) {
  const icons = {
    interview: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>',
    client: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/></svg>',
    sales: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>',
    presentation: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
    support: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>',
  };
  return icons[typeId] || icons.interview;
}

function renderSimTypeCards() {
  const html = state.simulationTypes
    .map((id) => {
      const m = state.modes[id];
      if (!m) return '';
      const selected = state.selectedSimType === id ? 'selected' : '';
      return `
        <button type="button" class="sim-type-card ${selected}" data-sim-type="${id}">
          <div class="sim-type-left">
            <div class="sim-type-icon">${getSimIconSvg(id)}</div>
            <div>
              <div class="sim-type-name">${escapeHtml(m.name)}</div>
              <div class="sim-type-sub">${escapeHtml(m.subtitle)}</div>
            </div>
          </div>
          <span style="opacity: 0.65; font-size: 16px">›</span>
        </button>`;
    })
    .join('');

  $('modalSimTypeList').innerHTML = html;
  $('simHubCards').innerHTML = html;
}

function syncSimLangBadges() {
  const intLang = state.voiceLanguages.find((l) => l.id === $('selSimInterviewLang').value);
  const usrLang = state.voiceLanguages.find((l) => l.id === $('selSimUserLang').value);
  $('badgeSimIntLang').textContent = intLang ? `${intLang.short} ${intLang.label}` : $('selSimInterviewLang').value;
  $('badgeSimUserLang').textContent = usrLang ? usrLang.label : $('selSimUserLang').value;
  const trOn = $('chkSimTranslate').checked;
  $('badgeSimTransState').textContent = trOn ? 'ON' : 'OFF';
}

// ==================== MEETING HISTORY (Screenshot 3) ====================
const HISTORY_CATEGORIES = ['All', 'Job Interview', 'Client Meeting', 'Sales Discussion', 'Customer Service', 'Casual Chat'];

function renderHistoryPage() {
  const total = state.sessions.length;
  $('historyCountPill').textContent = `${total} saved session${total === 1 ? '' : 's'}`;

  $('historyFilters').innerHTML = HISTORY_CATEGORIES.map(
    (cat) =>
      `<button type="button" class="filter-pill ${state.historyFilter === cat ? 'active' : ''}" data-hist-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`
  ).join('');

  const q = state.historySearch.trim().toLowerCase();
  const filtered = state.sessions.filter((s) => {
    const catMatch =
      state.historyFilter === 'All' ||
      (s.categoryLabel || '').toLowerCase() === state.historyFilter.toLowerCase();
    if (!catMatch) return false;
    if (!q) return true;
    const hay = `${s.title || ''} ${s.categoryLabel || ''} ${(s.messages || []).map((m) => m.text).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    $('historyGrid').innerHTML = `
      <div class="card" style="grid-column: 1 / -1; align-items: center; text-align: center; padding: 38px 20px">
        <div class="card-title">No saved sessions yet</div>
        <p class="field-hint" style="max-width: 400px">Complete a Voice Simulation or save a Floating Overlay session and it will appear right here with full transcript, AI notes, and scorecard.</p>
        <button id="btnEmptyStartSim" class="btn-white" style="margin-top: 6px">Start Voice Simulation</button>
      </div>`;
    $('btnEmptyStartSim')?.addEventListener('click', () => openModal('modalSimType'));
    return;
  }

  $('historyGrid').innerHTML = filtered
    .map((s) => {
      const firstMsg = (s.messages || []).find((m) => m.text)?.text || 'No messages recorded.';
      const msgCount = (s.messages || []).length;
      const scoreBadge = s.scorecard?.overallScore ? ` · Score ${s.scorecard.overallScore}/100` : '';
      return `
        <div class="session-card" data-open-session="${escapeHtml(s.id)}">
          <div class="session-card-top">
            <span class="cat-tag">${escapeHtml(s.categoryLabel || s.type || 'SESSION')}</span>
            <span class="session-date">${escapeHtml(formatSessionDate(s.createdAt))}</span>
          </div>
          <div class="session-title">${escapeHtml(s.title || 'Untitled Session')}</div>
          <div class="session-preview">${escapeHtml(firstMsg)}</div>
          <div class="session-card-foot">
            <span>💬 ${msgCount} messages${escapeHtml(scoreBadge)}</span>
            <span class="view-details-link">View Details ›</span>
          </div>
        </div>`;
    })
    .join('');
}

function openSessionDetail(sessionId) {
  const s = state.sessions.find((x) => x.id === sessionId);
  if (!s) return;
  state.activeDetailSessionId = s.id;
  $('detailTitle').textContent = s.title || 'Session Details';
  $('detailCatTag').textContent = (s.categoryLabel || s.type || 'SESSION').toUpperCase();
  $('detailMeta').textContent = `${formatSessionDate(s.createdAt)} · ${(s.messages || []).length} messages`;

  // Scorecard block
  const scoreBlock = $('detailScoreBlock');
  if (s.scorecard) {
    scoreBlock.style.display = 'block';
    scoreBlock.innerHTML = renderScorecardHtml(s.scorecard);
  } else {
    scoreBlock.style.display = 'none';
    scoreBlock.innerHTML = '';
  }

  // Notes block
  if (s.notes) {
    $('detailNotesCard').style.display = 'flex';
    $('detailNotesBody').innerHTML = renderMarkdown(s.notes);
    renderMermaidDiagrams($('detailNotesBody'));
  } else {
    $('detailNotesCard').style.display = 'none';
  }

  // Transcript
  const list = $('detailTranscriptList');
  if (!(s.messages || []).length) {
    list.innerHTML = '<div class="field-hint">No transcript lines stored.</div>';
  } else {
    list.innerHTML = s.messages
      .map(
        (m) => `
        <div class="sim-msg ${m.role === 'user' || m.source === 'mic' ? 'user' : ''}">
          <div class="sim-msg-meta">
            <span>${escapeHtml(m.speaker || (m.role === 'ai' ? 'AI' : 'You'))}</span>
            <span>${escapeHtml(m.time || '')}</span>
          </div>
          <div>${escapeHtml(m.text)}</div>
          ${m.translation ? `<div class="sim-captions-trans">→ ${escapeHtml(m.translation)}</div>` : ''}
        </div>`
      )
      .join('');
  }

  navigateTo('session-detail');
}

function renderScorecardHtml(sc) {
  const metricsHtml = (sc.metrics || [])
    .map(
      (m) => `
      <div class="card" style="padding: 14px">
        <div style="display: flex; justify-content: space-between; font-weight: 600">
          <span>${escapeHtml(m.label)}</span>
          <span>${m.score}/100</span>
        </div>
        <div class="metric-bar-bg"><div class="metric-bar-fill" style="width: ${Math.min(100, Math.max(0, m.score))}%"></div></div>
        <div class="field-hint">${escapeHtml(m.comment)}</div>
      </div>`
    )
    .join('');

  return `
    <div style="display: flex; flex-direction: column; gap: 14px">
      <div class="score-hero">
        <div class="score-circle">
          <div class="score-num">${sc.overallScore ?? '—'}</div>
          <div class="score-sub">/ 100</div>
        </div>
        <div>
          <div style="font-size: 16px; font-weight: 700; color: #fff">${escapeHtml(sc.headline || 'Session Evaluation')}</div>
          <div class="field-hint" style="margin-top: 6px"><strong>Next Step:</strong> ${escapeHtml(sc.nextStep || '')}</div>
        </div>
      </div>
      <div class="grid-2">${metricsHtml}</div>
      <div class="grid-2">
        <div class="card">
          <div class="card-title" style="color: #6ee7b7">Strengths</div>
          <ul style="margin-left: 18px; line-height: 1.6; color: var(--text-secondary)">
            ${(sc.strengths || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('')}
          </ul>
        </div>
        <div class="card">
          <div class="card-title" style="color: #fde68a">Areas to Improve</div>
          <ul style="margin-left: 18px; line-height: 1.6; color: var(--text-secondary)">
            ${(sc.improvements || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('')}
          </ul>
        </div>
      </div>
    </div>`;
}

function renderScorecardPage() {
  const container = $('scorecardContainer');
  const graded = state.sessions.filter((s) => s.scorecard);
  const ungraded = state.sessions.filter((s) => !s.scorecard && (s.messages || []).length >= 2);

  if (!graded.length && !ungraded.length) {
    container.innerHTML = `
      <div class="card" style="align-items: center; text-align: center; padding: 38px 20px">
        <div class="card-title">No Scorecards Yet</div>
        <p class="field-hint" style="max-width: 420px">Complete a Voice Simulation or Meeting Session first, then click "Generate Scorecard" to get a detailed AI breakdown.</p>
        <button id="btnScStartSim" class="btn-white" style="margin-top: 8px">Start Voice Simulation</button>
      </div>`;
    $('btnScStartSim')?.addEventListener('click', () => openModal('modalSimType'));
    return;
  }

  let html = '';
  if (ungraded.length) {
    html += `
      <div class="card">
        <div class="card-title">Ready to Grade (${ungraded.length})</div>
        ${ungraded
          .slice(0, 5)
          .map(
            (s) => `
          <div class="switch-row" style="padding: 8px 0; border-top: 1px solid #1e1e26">
            <div>
              <div style="font-weight: 600">${escapeHtml(s.title)}</div>
              <div class="field-hint">${escapeHtml(s.categoryLabel || '')} · ${s.messages.length} messages</div>
            </div>
            <button class="btn-white" style="height: 32px; font-size: 12px" data-grade-session="${escapeHtml(s.id)}">Generate Scorecard</button>
          </div>`
          )
          .join('')}
      </div>`;
  }

  for (const s of graded) {
    html += `
      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">${escapeHtml(s.title)}</div>
            <div class="field-hint">${escapeHtml(s.categoryLabel || '')} · ${escapeHtml(formatSessionDate(s.createdAt))}</div>
          </div>
          <button class="btn-dark" data-open-session="${escapeHtml(s.id)}">Open Session</button>
        </div>
        ${renderScorecardHtml(s.scorecard)}
      </div>`;
  }
  container.innerHTML = html;
}

// ==================== QUESTION BANK ====================
function renderQuestionBank() {
  const cats = ['All', ...new Set(state.questionBank.map((q) => q.category))];
  $('qbFilters').innerHTML = cats
    .map(
      (c) =>
        `<button type="button" class="filter-pill ${state.qbFilter === c ? 'active' : ''}" data-qb-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
    )
    .join('');

  const items = state.questionBank.filter((q) => state.qbFilter === 'All' || q.category === state.qbFilter);
  $('qbList').innerHTML = items
    .map(
      (q) => `
      <div class="qb-card" id="card-${q.id}">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
          <div style="display: flex; gap: 8px; align-items: center">
            <span class="cat-tag">${escapeHtml(q.category)}</span>
            <span class="badge-pill">${escapeHtml(q.difficulty)}</span>
          </div>
          <button class="btn-dark" style="height: 30px; font-size: 12px" data-qb-answer="${q.id}">✨ Generate Answer with My CV</button>
        </div>
        <div class="qb-q">${escapeHtml(q.question)}</div>
        <div class="field-hint">Tip: ${escapeHtml(q.hint)}</div>
        <div class="qb-answer md-body" id="ans-${q.id}" style="display: none"></div>
      </div>`
    )
    .join('');
}

// ==================== ATHENAI VOICE STUDIO ENGINE ====================
let studioAudioCtx = null;
let studioAnalyser = null;
let studioSourceNode = null;
let studioVizRaf = null;
let studioWordTimer = null;
let studioMicLevel = 0;

// Gapless 24kHz PCM streaming player for Gemini Live Native Audio (`gemini-live-1`)
const livePcmPlayer = {
  nextTime: 0,
  activeNodes: new Set(),
  turnChunks: [],
  turnCompleteReceived: false,

  ensureContext() {
    if (!studioAudioCtx || studioAudioCtx.state === 'closed') {
      studioAudioCtx = new AudioContext();
    }
    if (studioAudioCtx.state === 'suspended') {
      studioAudioCtx.resume().catch(() => {});
    }
    if (!studioAnalyser) {
      studioAnalyser = studioAudioCtx.createAnalyser();
      studioAnalyser.fftSize = 128;
      studioAnalyser.smoothingTimeConstant = 0.78;
      studioAnalyser.connect(studioAudioCtx.destination);
    }
    return studioAudioCtx;
  },

  enqueuePcm24kBase64(b64) {
    const ctx = this.ensureContext();
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);

    const view = new DataView(bytes.buffer);
    const sampleCount = Math.floor(len / 2);
    if (sampleCount <= 0) return;

    const f32 = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      f32[i] = view.getInt16(i * 2, true) / 32768.0;
    }
    this.turnChunks.push(f32);
    this.scheduleFloat32(ctx, f32);
  },

  scheduleFloat32(ctx, f32) {
    const buf = ctx.createBuffer(1, f32.length, 24000);
    buf.getChannelData(0).set(f32);

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(studioAnalyser);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.035, this.nextTime);
    this.nextTime = startAt + buf.duration;

    this.activeNodes.add(src);
    if (state.sim.active && state.sim.orbState !== 'speaking') {
      const persona = state.modes[state.sim.type]?.personaName || 'AthenAI';
      setStudioState('speaking', `${persona} is speaking (Live Native Audio)...`);
    }

    src.onended = () => {
      this.activeNodes.delete(src);
      if (this.activeNodes.size === 0 && this.turnCompleteReceived && state.sim.active) {
        this.turnCompleteReceived = false;
        setStudioState(
          'listening',
          state.sim.micActive
            ? 'Live mic active — just speak naturally (barge-in supported)'
            : 'Your turn — click Speak Answer or type below'
        );
      }
    };

    src.start(startAt);
  },

  playStoredFloat32Chunks(chunks) {
    if (!chunks?.length) return;
    this.flush();
    const ctx = this.ensureContext();
    this.turnCompleteReceived = true;
    for (const c of chunks) {
      this.scheduleFloat32(ctx, c);
    }
  },

  takeTurnChunks() {
    const copy = this.turnChunks;
    this.turnChunks = [];
    return copy;
  },

  markTurnComplete() {
    this.turnCompleteReceived = true;
    if (this.activeNodes.size === 0 && state.sim.active) {
      this.turnCompleteReceived = false;
      setStudioState(
        'listening',
        state.sim.micActive
          ? 'Live mic active — just speak naturally (barge-in supported)'
          : 'Your turn — click Speak Answer or type below'
      );
    }
  },

  flush() {
    for (const node of this.activeNodes) {
      try { node.stop(); } catch (_) {}
      try { node.disconnect(); } catch (_) {}
    }
    this.activeNodes.clear();
    this.nextTime = 0;
    this.turnCompleteReceived = false;
  },
};

function stopStudioAudio() {
  clearInterval(studioWordTimer);
  studioWordTimer = null;
  livePcmPlayer.flush();
  try {
    studioSourceNode?.stop();
  } catch (_) {}
  try {
    studioSourceNode?.disconnect();
  } catch (_) {}
  studioSourceNode = null;
  window.speechSynthesis?.cancel();
}

function startStudioVisualizer() {
  cancelAnimationFrame(studioVizRaf);
  const canvas = $('simSpectrumCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const cx = W / 2;
  const cy = H / 2;
  const bars = 48;
  const freqData = new Uint8Array(64);
  let phase = 0;

  const draw = () => {
    if (!state.sim.active) return;
    studioVizRaf = requestAnimationFrame(draw);
    phase += 0.032;
    ctx.clearRect(0, 0, W, H);

    const mode = state.sim.orbState;
    const accent =
      mode === 'speaking'
        ? '#818cf8'
        : mode === 'listening'
          ? '#10b981'
          : '#f59e0b';
    const accent2 =
      mode === 'speaking'
        ? '#38bdf8'
        : mode === 'listening'
          ? '#34d399'
          : '#fde68a';

    // Outer calibrated dashed orbit ring
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(phase * (mode === 'thinking' ? 0.9 : 0.2));
    ctx.beginPath();
    ctx.arc(0, 0, 212, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 10]);
    ctx.stroke();
    ctx.restore();

    if (studioAnalyser && mode === 'speaking') {
      studioAnalyser.getByteFrequencyData(freqData);
    }

    const innerR = 132;
    for (let i = 0; i < bars; i++) {
      const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
      let energy = 0.08;
      if (mode === 'speaking' && studioAnalyser) {
        const bin = freqData[Math.floor((i / bars) * 36)] || 0;
        energy = 0.1 + (bin / 255) * 0.95;
      } else if (mode === 'listening') {
        const wave = Math.sin(phase * 2.2 + i * 0.45) * 0.5 + 0.5;
        energy = 0.08 + studioMicLevel * 0.78 * (0.55 + 0.45 * wave) + wave * 0.06;
      } else {
        const sweep = Math.sin(phase * 3.4 - i * 0.35) * 0.5 + 0.5;
        energy = 0.1 + sweep * 0.32;
      }

      const barLen = 10 + energy * 62;
      const x1 = cx + Math.cos(angle) * innerR;
      const y1 = cy + Math.sin(angle) * innerR;
      const x2 = cx + Math.cos(angle) * (innerR + barLen);
      const y2 = cy + Math.sin(angle) * (innerR + barLen);

      const grad = ctx.createLinearGradient(x1, y1, x2, y2);
      grad.addColorStop(0, accent);
      grad.addColorStop(1, accent2);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  };
  draw();
}

function startWordByWordRelay(entry, durationMs) {
  clearInterval(studioWordTimer);
  if (!entry?.text) return;
  const words = entry.text.split(/\s+/).filter(Boolean);
  if (!words.length) return;

  const totalMs = Math.max(1200, Math.min(24000, durationMs || words.length * 340));
  const stepMs = Math.max(85, Math.floor((totalMs * 0.88) / words.length));
  let idx = 0;

  const emitNext = () => {
    if (!state.sim.active) {
      clearInterval(studioWordTimer);
      return;
    }
    idx++;
    const partial = words.slice(0, idx).join(' ');
    showSimCaption(entry.speaker, partial, idx >= words.length ? entry.translation : '');
    api.pushLiveInterim({
      source: 'system',
      speaker: entry.speaker,
      text: partial,
    });
    if (idx >= words.length) {
      clearInterval(studioWordTimer);
      studioWordTimer = null;
    }
  };

  emitNext();
  studioWordTimer = setInterval(emitNext, stepMs);
}

function playAudioBase64(audioBase64, mimeType = 'audio/wav', syncEntry = null) {
  return new Promise(async (resolve) => {
    stopStudioAudio();
    try {
      if (!studioAudioCtx || studioAudioCtx.state === 'closed') {
        studioAudioCtx = new AudioContext();
      }
      if (studioAudioCtx.state === 'suspended') {
        await studioAudioCtx.resume();
      }

      const binStr = atob(audioBase64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

      const audioBuffer = await studioAudioCtx.decodeAudioData(bytes.buffer.slice(0));
      const src = studioAudioCtx.createBufferSource();
      src.buffer = audioBuffer;

      studioAnalyser = studioAudioCtx.createAnalyser();
      studioAnalyser.fftSize = 128;
      studioAnalyser.smoothingTimeConstant = 0.78;

      src.connect(studioAnalyser);
      studioAnalyser.connect(studioAudioCtx.destination);
      studioSourceNode = src;

      const persona = state.modes[state.sim.type]?.personaName || 'AthenAI';
      setStudioState('speaking', `${persona} is speaking...`);

      if (syncEntry) {
        startWordByWordRelay(syncEntry, audioBuffer.duration * 1000);
      }

      src.onended = () => {
        clearInterval(studioWordTimer);
        studioWordTimer = null;
        if (studioSourceNode === src) studioSourceNode = null;
        if (syncEntry && state.sim.active) {
          showSimCaption(syncEntry.speaker, syncEntry.text, syncEntry.translation);
          api.pushLiveUtterance({
            id: syncEntry.id,
            role: syncEntry.role,
            source: syncEntry.source,
            speaker: syncEntry.speaker,
            text: syncEntry.text,
            translation: syncEntry.translation,
            time: syncEntry.time,
          });
        }
        if (state.sim.active) {
          setStudioState('listening', 'Your turn — click Speak Answer or type below');
        }
        resolve();
      };
      src.start(0);
    } catch (err) {
      console.error('[VoiceStudio] AudioContext playback error:', err);
      try {
        const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
        if (syncEntry) startWordByWordRelay(syncEntry, 4500);
        audio.onended = () => {
          clearInterval(studioWordTimer);
          if (syncEntry && state.sim.active) {
            api.pushLiveUtterance({
              id: syncEntry.id,
              role: syncEntry.role,
              source: syncEntry.source,
              speaker: syncEntry.speaker,
              text: syncEntry.text,
              translation: syncEntry.translation,
              time: syncEntry.time,
            });
          }
          setStudioState('listening', 'Your turn — click Speak Answer or type below');
          resolve();
        };
        audio.onerror = () => {
          clearInterval(studioWordTimer);
          setStudioState('listening', 'Audio playback error — read captions below');
          resolve();
        };
        await audio.play();
      } catch (_) {
        clearInterval(studioWordTimer);
        setStudioState('listening', 'Your turn — click Speak Answer or type below');
        resolve();
      }
    }
  });
}

const simAudioCapture = new DualAudioCapture({
  isStreamingMode: () => Boolean(state.sim.active && state.sim.liveNative),
  getThreshold: () => Number(state.config?.vadThreshold ?? 0.014),
  getSilenceMs: () => Number(state.config?.vadSilenceMs ?? 1300),
  getMaxChunkMs: () => 9000,
  onLevel: (_src, level) => {
    studioMicLevel = level;
    if ($('simMicVuFill')) $('simMicVuFill').style.width = `${Math.round(Math.min(1, level) * 100)}%`;
    if (state.sim.orbState === 'listening' && level > 0.14) {
      $('simStatusPill').textContent = state.sim.liveNative
        ? 'Streaming your voice live to Gemini...'
        : 'Listening to your voice...';
    }
  },
  onPcmFrame: ({ pcm16Base64 }) => {
    if (state.sim.active && state.sim.liveNative && state.sim.micActive) {
      api.pushLiveVoiceAudio(pcm16Base64);
    }
  },
  onChunk: async (chunk) => {
    if (!state.sim.active || state.sim.aiBusy || state.sim.liveNative) return;
    const usrLang = state.voiceLanguages.find((l) => l.id === state.sim.userLanguage);
    try {
      setStudioState('thinking', 'Transcribing your answer...');
      const res = await api.transcribeAudio({
        wavBase64: chunk.wavBase64,
        languageOverride: usrLang?.code || '',
      });
      const text = (res?.text || '').trim();
      if (text) {
        await submitUserSimTurn(text);
      } else {
        setStudioState('listening', 'Your turn — speak or type below');
      }
    } catch (err) {
      showToast(err.message || 'Voice transcription error', 3400);
      setStudioState('listening', 'Mic STT error — you can also type below');
    }
  },
});

function setStudioState(mode, statusText) {
  state.sim.orbState = mode;
  const stage = $('studioStage');
  stage?.classList.remove('state-speaking', 'state-listening', 'state-thinking');
  stage?.classList.add(`state-${mode}`);
  const tagMap = { speaking: 'SPEAKING', listening: 'YOUR TURN', thinking: 'THINKING' };
  if ($('simCoreTag')) $('simCoreTag').textContent = tagMap[mode] || mode.toUpperCase();
  if (statusText && $('simStatusPill')) $('simStatusPill').textContent = statusText;
}

async function speakEntryAudio(entry, isReplay = false) {
  if (!entry || !entry.text) return;
  if (entry.pcm24kChunks?.length) {
    livePcmPlayer.playStoredFloat32Chunks(entry.pcm24kChunks);
    return;
  }
  if (entry.audioBase64) {
    await playAudioBase64(entry.audioBase64, entry.audioMime || 'audio/wav', isReplay ? null : entry);
    return;
  }
  const persona = state.modes[state.sim.type]?.personaName || 'AthenAI';
  setStudioState('thinking', `Synthesizing ${persona}'s voice...`);
  try {
    const tts = await api.synthesizeSpeech({
      text: entry.text,
      voice: state.config?.ttsVoice || 'Kore',
      language: state.sim.interviewLanguage,
    });
    if (!state.sim.active) return;
    entry.audioBase64 = tts.audioBase64;
    entry.audioMime = tts.mimeType || 'audio/wav';
    if ($('simTtsEnginePill')) $('simTtsEnginePill').textContent = `Voice: ${tts.engine}`;
    await playAudioBase64(entry.audioBase64, entry.audioMime, isReplay ? null : entry);
  } catch (err) {
    showToast(`TTS error: ${err.message}`, 3600);
    // Still send text to overlay even if TTS failed
    if (!isReplay) {
      api.pushLiveUtterance({
        id: entry.id,
        role: entry.role,
        source: entry.source,
        speaker: entry.speaker,
        text: entry.text,
        translation: entry.translation,
        time: entry.time,
      });
    }
    setStudioState('listening', 'Voice unavailable — read question below');
  }
}

function renderSimChatLog() {
  const el = $('simChatLog');
  $('simTurnBadge').textContent = `Turn ${state.sim.messages.length}`;
  el.innerHTML = state.sim.messages
    .map(
      (m) => `
      <div class="sim-msg ${m.role === 'user' ? 'user' : 'ai'}">
        <div class="sim-msg-meta">
          <span>${escapeHtml(m.speaker)} · ${escapeHtml(m.time)}</span>
          ${
            m.role === 'ai'
              ? `<span class="sim-msg-actions">
                  <button type="button" class="micro-btn" data-sim-replay="${escapeHtml(m.id)}">🔊 Play</button>
                  <button type="button" class="micro-btn" data-sim-hint="${escapeHtml(m.id)}">✨ Hint</button>
                 </span>`
              : ''
          }
        </div>
        <div>${escapeHtml(m.text)}</div>
        ${m.translation ? `<div class="sim-captions-trans">→ ${escapeHtml(m.translation)}</div>` : ''}
        ${m.hintHtml ? `<div class="inline-hint-box md-body">${m.hintHtml}</div>` : ''}
      </div>`
    )
    .join('');
  el.scrollTop = el.scrollHeight;
}

function showSimCaption(speaker, text, translation = '') {
  if (!state.sim.captionsOn) {
    $('simCaptions').classList.remove('visible');
    return;
  }
  $('simCaptionText').textContent = `${speaker}: ${text}`;
  $('simCaptionTrans').textContent = translation ? `→ ${translation}` : '';
  $('simCaptions').classList.add('visible');
}

async function startSimulationSession(overlayModeChoice) {
  const modeDef = state.modes[state.selectedSimType] || state.modes.interview;
  const intLang = $('selSimInterviewLang').value || 'English (US)';
  const usrLang = $('selSimUserLang').value || 'English (US)';
  const translateOn = $('chkSimTranslate').checked;
  const cvText = ($('txtSimCv').value || state.config.userProfile || state.defaultSampleProfile).trim();
  const langMeta = state.voiceLanguages.find((l) => l.id === intLang);

  await api.setActiveSessionCv(cvText);
  await patchConfig({
    mode: modeDef.id,
    interviewLanguage: intLang,
    userLanguage: usrLang,
    translateEnabled: translateOn,
    translateTarget: usrLang,
  });

  const chosenVoice = state.config.ttsVoice || 'Fola';
  const canUseGeminiLive = Boolean((state.config.apiKeys?.gemini || '').trim()) && chosenVoice !== 'windows-local';

  state.sim = {
    ...state.sim,
    active: true,
    id: `sim_${Date.now()}`,
    type: modeDef.id,
    interviewLanguage: intLang,
    userLanguage: usrLang,
    translate: translateOn,
    cvProfile: cvText,
    startedAt: Date.now(),
    messages: [],
    micActive: false,
    camActive: false,
    captionsOn: true,
    aiBusy: false,
    liveNative: canUseGeminiLive,
    orbState: 'thinking',
  };

  const userName = state.config.userName || 'You';
  const initial = userName.trim().charAt(0).toUpperCase() || 'U';
  $('simRoomTitle').textContent = `${modeDef.name} Studio`;
  $('simLangBadge').textContent = langMeta ? `${langMeta.short} ${langMeta.label}` : intLang;
  $('simStageSpeaker').textContent = `${modeDef.personaName} · ${modeDef.personaRole}`;
  $('simCoreName').textContent = modeDef.personaName;
  $('simSelfName').textContent = userName;
  $('simSelfAvatar').textContent = initial;
  $('selSimVoice').value = chosenVoice;
  $('simTtsEnginePill').textContent = canUseGeminiLive
    ? `⚡ Gemini Live 1 (${chosenVoice} · <1s)`
    : `Voice: ${chosenVoice}`;
  $('simChatLog').innerHTML = '';
  $('simTurnBadge').textContent = 'Turn 0';
  $('simCaptions').classList.remove('visible');
  $('btnSimCaptions').classList.add('active');
  $('btnSimMic').classList.remove('mic-live');
  $('simMicBtnLabel').textContent = '🎙 Speak Answer';

  $('simRoom').classList.add('visible');
  startStudioVisualizer();

  const updateTimer = () => {
    const sec = Math.floor((Date.now() - state.sim.startedAt) / 1000);
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    $('simTimerText').textContent = `${mm}:${ss}`;
  };
  updateTimer();
  state.sim.timerInterval = setInterval(updateTimer, 1000);

  if (overlayModeChoice) {
    await api.openOverlay({ mode: overlayModeChoice });
  }

  if (canUseGeminiLive) {
    setStudioState('thinking', 'Connecting to Gemini Live Native Audio (<1s)...');
    livePcmPlayer.ensureContext();
    livePcmPlayer.takeTurnChunks();
    try {
      await api.startLiveVoice({
        simType: modeDef.id,
        interviewLanguage: intLang,
        userLanguage: usrLang,
        cvProfile: cvText,
        voice: chosenVoice,
      });
      toggleSimMic(true).catch(() => {});
    } catch (err) {
      showToast(`Gemini Live fallback: ${err.message}`, 3600);
      state.sim.liveNative = false;
      $('simTtsEnginePill').textContent = 'Fallback: Turn-Based TTS';
      await requestAiSimTurn(true);
    }
  } else {
    await requestAiSimTurn(true);
  }
}

async function requestAiSimTurn(isOpening = false) {
  if (!state.sim.active || state.sim.aiBusy) return;
  state.sim.aiBusy = true;
  stopStudioAudio();
  const modeDef = state.modes[state.sim.type] || state.modes.interview;
  setStudioState('thinking', `${modeDef.personaName} is thinking...`);

  try {
    const res = await api.simNextTurn({
      simType: state.sim.type,
      interviewLanguage: state.sim.interviewLanguage,
      userLanguage: state.sim.userLanguage,
      cvProfile: state.sim.cvProfile,
      dialogue: state.sim.messages.map(({ role, speaker, text }) => ({ role, speaker, text })),
      isOpening,
    });
    if (!state.sim.active) return;

    // Synthesize speech AND optional translation IN PARALLEL so audio starts in ~2-4s!
    setStudioState('thinking', `Preparing ${modeDef.personaName}'s voice...`);
    const needsTrans = state.sim.translate && state.sim.userLanguage !== state.sim.interviewLanguage;
    const [ttsRes, translation] = await Promise.all([
      api
        .synthesizeSpeech({
          text: res.text,
          voice: state.config?.ttsVoice || 'Kore',
          language: state.sim.interviewLanguage,
        })
        .catch((e) => ({ error: e.message })),
      needsTrans
        ? api.translateText({ text: res.text, targetLanguage: state.sim.userLanguage }).catch(() => '')
        : Promise.resolve(''),
    ]);
    if (!state.sim.active) return;

    const entry = {
      id: `m_${Date.now()}`,
      role: 'ai',
      source: 'system',
      speaker: modeDef.personaName,
      text: res.text,
      translation: translation || '',
      time: nowTimeStr(),
      audioBase64: ttsRes?.audioBase64 || null,
      audioMime: ttsRes?.mimeType || 'audio/wav',
      hintHtml: '',
    };
    state.sim.messages.push(entry);
    renderSimChatLog();

    state.sim.aiBusy = false;
    if (entry.audioBase64) {
      if ($('simTtsEnginePill')) $('simTtsEnginePill').textContent = `Voice: ${ttsRes.engine}`;
      await playAudioBase64(entry.audioBase64, entry.audioMime, entry);
    } else {
      showSimCaption(modeDef.personaName, entry.text, entry.translation);
      api.pushLiveUtterance({
        id: entry.id,
        role: entry.role,
        source: entry.source,
        speaker: entry.speaker,
        text: entry.text,
        translation: entry.translation,
        time: entry.time,
      });
      setStudioState('listening', 'Your turn — click Speak Answer or type below');
    }
  } catch (err) {
    state.sim.aiBusy = false;
    setStudioState('listening', 'AI error — check API key in AI Providers');
    showToast(err.message || 'Simulation turn failed', 4000);
  }
}

async function submitUserSimTurn(text) {
  if (!state.sim.active || !text.trim()) return;
  stopStudioAudio();
  const entry = {
    id: `m_${Date.now()}`,
    role: 'user',
    source: 'mic',
    speaker: state.config.userName || 'You',
    text: text.trim(),
    translation: '',
    time: nowTimeStr(),
  };
  state.sim.messages.push(entry);
  renderSimChatLog();
  showSimCaption(entry.speaker, entry.text);
  api.pushLiveUtterance(entry);

  if (state.sim.liveNative) {
    setStudioState('thinking', 'Responding...');
    await api.sendLiveVoiceText(text.trim());
  } else {
    await requestAiSimTurn(false);
  }
}

async function toggleSimMic(silentStart = false) {
  const isSilent = silentStart === true;
  if (state.sim.micActive) {
    simAudioCapture.stop();
    state.sim.micActive = false;
    studioMicLevel = 0;
    if ($('simMicVuFill')) $('simMicVuFill').style.width = '0%';
    $('btnSimMic').classList.remove('mic-live');
    $('simMicBtnLabel').textContent = '🎙 Speak Answer';
    $('simStatusPill').textContent = 'Mic muted — click Speak Answer or type below';
    return;
  }
  if (!isSilent && !state.sim.liveNative) {
    stopStudioAudio();
  }
  const res = await simAudioCapture.start({
    captureSystem: false,
    captureMic: true,
    micDeviceId: state.config?.selectedMicId || '',
  });
  if (!res.mic) {
    if (!isSilent) showToast(res.errors[0] || 'Microphone access failed');
    return;
  }
  state.sim.micActive = true;
  $('btnSimMic').classList.add('mic-live');
  $('simMicBtnLabel').textContent = state.sim.liveNative ? '🎙 Live Mic (Mute)' : '⏹ Listening...';
  if (!isSilent) {
    setStudioState(
      'listening',
      state.sim.liveNative
        ? 'Live mic active — speak naturally anytime (barge-in supported)'
        : 'Mic live — speak your answer naturally'
    );
  }
}

async function toggleSimCam() {
  if (state.sim.camActive) {
    state.sim.camStream?.getTracks().forEach((t) => t.stop());
    state.sim.camStream = null;
    state.sim.camActive = false;
    $('simSelfVideo').srcObject = null;
    $('simSelfTile').classList.remove('cam-on');
    $('btnSimCam').classList.remove('active');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 180 }, audio: false });
    state.sim.camStream = stream;
    state.sim.camActive = true;
    $('simSelfVideo').srcObject = stream;
    $('simSelfTile').classList.add('cam-on');
    $('btnSimCam').classList.add('active');
  } catch (err) {
    showToast(`Webcam unavailable: ${err.message}`);
  }
}

async function endSimulationSession() {
  if (!state.sim.active) return;
  state.sim.active = false;
  clearInterval(state.sim.timerInterval);
  cancelAnimationFrame(studioVizRaf);
  stopStudioAudio();
  if (state.sim.liveNative) {
    state.sim.liveNative = false;
    await api.stopLiveVoice();
  }
  await api.setActiveSessionCv('');
  simAudioCapture.stop();
  studioMicLevel = 0;
  state.sim.camStream?.getTracks().forEach((t) => t.stop());
  state.sim.camStream = null;
  $('simSelfTile').classList.remove('cam-on');
  $('btnSimMic').classList.remove('mic-live');
  $('btnSimCam').classList.remove('active');
  $('simRoom').classList.remove('visible');

  if (state.sim.messages.length > 0) {
    const modeDef = state.modes[state.sim.type] || state.modes.interview;
    const firstLine = (state.sim.cvProfile || '').split('\n').find((l) => /posisi|role|title/i.test(l));
    const title = firstLine
      ? firstLine.replace(/^[^:]+:\s*/, '').trim().slice(0, 50)
      : `${modeDef.name} Studio`;

    const cleanMessages = state.sim.messages.map(({ id, role, source, speaker, text, translation, time }) => ({
      id,
      role,
      source,
      speaker,
      text,
      translation,
      time,
    }));

    const sessionObj = {
      id: state.sim.id,
      type: modeDef.id,
      categoryLabel: modeDef.name,
      title,
      createdAt: state.sim.startedAt,
      durationSec: Math.round((Date.now() - state.sim.startedAt) / 1000),
      messages: cleanMessages,
      notes: '',
      scorecard: null,
    };
    state.sessions = await api.saveSession(sessionObj);
    showToast('Simulation saved to Meeting History');
    openSessionDetail(sessionObj.id);
  }
}

// ==================== CV UPLOAD MODAL HELPERS ====================
function openCvModal() {
  $('txtModalCv').value = state.config.userProfile || '';
  syncGlobalUI();
  openModal('modalUploadCv');
}

async function triggerNativeCvUpload() {
  showToast('Reading file...');
  try {
    const res = await api.uploadCvFile();
    if (!res) return;
    $('txtModalCv').value = res.content;
    $('txtCvPage').value = res.content;
    $('txtSimCv').value = res.content;
    await patchConfig({ userProfile: res.content, profileFileName: res.fileName });
    showToast(`Imported ${res.fileName}`);
  } catch (err) {
    showToast(err.message || 'Failed to read CV file', 3800);
  }
}

// ==================== EVENT WIRING ====================
function wireEvents() {
  // Titlebar window controls
  $('btnWinMin').addEventListener('click', () => api.winMinimize());
  $('btnWinMax').addEventListener('click', () => api.winToggleMaximize());
  $('btnWinClose').addEventListener('click', () => api.winClose());

  // 3-Step Onboarding Wizard
  document.querySelectorAll('.onb-step-pill').forEach((pill) => {
    pill.addEventListener('click', () => setOnboardingStep(Number(pill.dataset.onbStep)));
  });
  $('onbProvider')?.addEventListener('change', async () => {
    await patchConfig({ provider: $('onbProvider').value });
    populateProviderForm();
    syncOnboardingProviderFields();
  });
  $('onbApiKey')?.addEventListener(
    'input',
    debounce(async () => {
      const pId = $('onbProvider').value || state.config.provider;
      await patchConfig({ apiKeys: { ...state.config.apiKeys, [pId]: $('onbApiKey').value.trim() } });
      populateProviderForm();
    }, 250)
  );
  $('btnOnbToggleKey')?.addEventListener('click', () => {
    const isText = $('onbApiKey').type === 'text';
    $('onbApiKey').type = isText ? 'password' : 'text';
    $('btnOnbToggleKey').textContent = isText ? 'Show' : 'Hide';
  });
  $('btnOnbGetKey')?.addEventListener('click', () => {
    const pId = $('onbProvider').value || 'gemini';
    api.openExternal(state.providers[pId]?.keyUrl || 'https://aistudio.google.com/apikey');
  });
  $('btnOnbGuideGithub')?.addEventListener('click', () => {
    const pId = $('onbProvider').value || 'gemini';
    const anchor = state.providers[pId]?.guideAnchor || 'google-gemini';
    api.openExternal(`${GITHUB_API_GUIDE_URL}#${anchor}`);
  });
  $('btnOnbTestKey')?.addEventListener('click', async () => {
    const pId = $('onbProvider').value || 'gemini';
    await patchConfig({
      provider: pId,
      apiKeys: { ...state.config.apiKeys, [pId]: $('onbApiKey').value.trim() },
    });
    populateProviderForm();
    const btn = $('btnOnbTestKey');
    btn.disabled = true;
    btn.textContent = 'Testing...';
    const res = await api.testConnection(state.config);
    $('onbTestResult').className = `test-result ${res.ok ? 'ok' : 'fail'}`;
    $('onbTestResult').textContent = res.message;
    btn.disabled = false;
    btn.textContent = 'Test Connection';
  });
  $('btnOnbNext1')?.addEventListener('click', () => setOnboardingStep(2));
  $('btnOnbBack2')?.addEventListener('click', () => setOnboardingStep(1));
  $('btnOnbNext2')?.addEventListener('click', () => setOnboardingStep(3));
  $('btnOnbBack3')?.addEventListener('click', () => setOnboardingStep(2));
  $('onbMicSelect')?.addEventListener('change', async () => {
    await patchConfig({ selectedMicId: $('onbMicSelect').value });
    if ($('selMicDevice')) $('selMicDevice').value = $('onbMicSelect').value;
    if (micTester.active && micTester.target === 'onboarding') {
      micTester.stop();
      micTester.start('onboarding');
    }
  });
  $('btnOnbTestMic')?.addEventListener('click', () => micTester.toggle('onboarding'));
  $('chkOnbPrivacy')?.addEventListener('change', () => api.setPrivacyMode($('chkOnbPrivacy').checked));
  $('btnOnbUploadCv')?.addEventListener('click', async () => {
    await triggerNativeCvUpload();
    if ($('txtOnbCv')) $('txtOnbCv').value = state.config.userProfile || '';
  });
  $('btnOnbSampleCv')?.addEventListener('click', async () => {
    $('txtOnbCv').value = state.defaultSampleProfile;
    $('txtCvPage').value = state.defaultSampleProfile;
    await patchConfig({ userProfile: state.defaultSampleProfile, profileFileName: 'Profil_Default.txt' });
    showToast('Profil contoh dimuat');
  });
  const finishOnboarding = async () => {
    micTester.stop();
    const cvVal = ($('txtOnbCv')?.value || '').trim();
    const updates = { onboardingDone: true, uiLanguage: $('onbLangSelect')?.value || 'id' };
    if (cvVal) {
      updates.userProfile = cvVal;
      if ($('txtCvPage')) $('txtCvPage').value = cvVal;
    }
    await patchConfig(updates);
    $('onboardingView').classList.remove('visible');
    showToast('Selamat datang di AthenAI!');
  };
  $('btnOnbSkip')?.addEventListener('click', finishOnboarding);
  $('btnOnbFinish')?.addEventListener('click', finishOnboarding);
  $('btnRerunOnboarding')?.addEventListener('click', () => openOnboardingWizard(1));
  $('sidebarUpdatePill')?.addEventListener('click', () => api.openExternal(state.latestReleaseUrl || GITHUB_REPO_URL));

  // Guided CV modal
  $('btnGuidedUploadCv').addEventListener('click', () => {
    closeModal('modalGuidedCv');
    openCvModal();
  });
  $('btnGuidedSkip').addEventListener('click', () => closeModal('modalGuidedCv'));

  // Sidebar navigation
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.page) navigateTo(btn.dataset.page);
    });
  });
  $('btnSidebarGithubGuide')?.addEventListener('click', () => api.openExternal(GITHUB_REPO_URL));
  $('footerProviderBox').addEventListener('click', () => navigateTo('providers'));

  // Create Session CTA (opens Choose Overlay Mode directly)
  const openStandaloneOverlayPicker = () => {
    state.overlayLaunchPurpose = 'standalone';
    openModal('modalOverlayMode');
  };
  $('btnCreateSession').addEventListener('click', openStandaloneOverlayPicker);
  $('btnQuickOverlay').addEventListener('click', openStandaloneOverlayPicker);
  $('tileLaunchOverlay').addEventListener('click', openStandaloneOverlayPicker);

  // Start Simulation CTAs
  const openSimWizard = () => {
    renderSimTypeCards();
    openModal('modalSimType');
  };
  $('btnQuickSim').addEventListener('click', openSimWizard);
  $('tileStartSim').addEventListener('click', openSimWizard);
  $('btnOpenSimWizard').addEventListener('click', openSimWizard);

  $('tileUploadCv').addEventListener('click', openCvModal);
  $('btnOpenCvModal').addEventListener('click', openCvModal);
  $('btnBannerSetupApi').addEventListener('click', () => navigateTo('providers'));

  // Home quick prefs
  $('homeDisplayName').addEventListener(
    'input',
    debounce(() => patchConfig({ userName: $('homeDisplayName').value.trim() || 'Personal User' }), 280)
  );
  $('homeDefaultMode').addEventListener('change', () => patchConfig({ mode: $('homeDefaultMode').value }));

  // Close modals
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  // Simulation type card selection (both inside modal & on Simulation Hub page)
  const handleSimTypeClick = (e, autoNext = false) => {
    const card = e.target.closest('[data-sim-type]');
    if (!card) return;
    state.selectedSimType = card.dataset.simType;
    renderSimTypeCards();
    if (autoNext) {
      openSimSetupStep();
    }
  };
  $('modalSimTypeList').addEventListener('click', (e) => handleSimTypeClick(e, false));
  $('simHubCards').addEventListener('click', (e) => handleSimTypeClick(e, true));

  const openSimSetupStep = () => {
    closeModal('modalSimType');
    const modeDef = state.modes[state.selectedSimType] || state.modes.interview;
    $('simSetupHeading').textContent = `${modeDef.name} Simulation`;
    $('txtSimCv').value = state.config.userProfile || '';
    $('chkSimTranslate').checked = Boolean(state.config.translateEnabled);
    syncSimLangBadges();
    openModal('modalSimSetup');
  };
  $('btnSimTypeNext').addEventListener('click', openSimSetupStep);
  $('btnSimSetupBack').addEventListener('click', () => {
    closeModal('modalSimSetup');
    openModal('modalSimType');
  });
  $('btnSimUploadCvLink').addEventListener('click', () => openCvModal());
  $('selSimInterviewLang').addEventListener('change', syncSimLangBadges);
  $('selSimUserLang').addEventListener('change', syncSimLangBadges);
  $('chkSimTranslate').addEventListener('change', syncSimLangBadges);

  $('btnSimSetupStart').addEventListener('click', () => {
    closeModal('modalSimSetup');
    state.overlayLaunchPurpose = 'simulation';
    openModal('modalOverlayMode');
  });

  // Overlay Mode Picker (Full vs Simple)
  const handleOverlayPick = async (mode) => {
    closeModal('modalOverlayMode');
    if (state.overlayLaunchPurpose === 'simulation') {
      await startSimulationSession(mode);
    } else {
      await api.openOverlay({ mode });
      showToast(`Floating Overlay opened (${mode === 'simple' ? 'Simple Light' : 'Full Feature'} Mode)`);
    }
  };
  $('btnPickFullOverlay').addEventListener('click', () => handleOverlayPick('full'));
  $('btnPickSimpleOverlay').addEventListener('click', () => handleOverlayPick('simple'));

  // CV Upload Modal + Drag & Drop
  $('btnModalPickCvFile').addEventListener('click', triggerNativeCvUpload);
  $('txtModalCv').addEventListener('input', () => {
    $('modalCvTokens').textContent = `~${estimateTokens($('txtModalCv').value)} tokens`;
  });
  $('btnModalCvDone').addEventListener('click', async () => {
    const val = $('txtModalCv').value;
    $('txtCvPage').value = val;
    $('txtSimCv').value = val;
    await patchConfig({ userProfile: val });
    closeModal('modalUploadCv');
    showToast('CV / Profile saved');
  });

  const dropArea = $('cvDropArea');
  dropArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropArea.classList.add('drag-over');
  });
  dropArea.addEventListener('dragleave', () => dropArea.classList.remove('drag-over'));
  dropArea.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropArea.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    try {
      showToast(`Reading ${file.name}...`);
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      const res = await api.parseDroppedCvFile({ fileName: file.name, base64: btoa(bin) });
      $('txtModalCv').value = res.content;
      $('txtCvPage').value = res.content;
      $('txtSimCv').value = res.content;
      await patchConfig({ userProfile: res.content, profileFileName: res.fileName });
      showToast(`Extracted ${res.fileName}`);
    } catch (err) {
      showToast(err.message || 'Could not parse dropped file', 3800);
    }
  });

  // CV & Rich Context Page controls
  $('txtCvPage').addEventListener(
    'input',
    debounce(() => patchConfig({ userProfile: $('txtCvPage').value }), 300)
  );
  $('txtJobDesc').addEventListener(
    'input',
    debounce(() => patchConfig({ jobDescription: $('txtJobDesc').value }), 300)
  );
  $('txtCompanyBrief').addEventListener(
    'input',
    debounce(() => patchConfig({ companyBrief: $('txtCompanyBrief').value }), 300)
  );
  $('txtCustomVocab').addEventListener(
    'input',
    debounce(() => patchConfig({ customVocabulary: $('txtCustomVocab').value }), 300)
  );
  $('chkSessionMemory').addEventListener('change', () =>
    patchConfig({ sessionMemoryEnabled: $('chkSessionMemory').checked })
  );
  $('btnUseSampleCv').addEventListener('click', async () => {
    $('txtCvPage').value = state.defaultSampleProfile;
    await patchConfig({ userProfile: state.defaultSampleProfile, profileFileName: 'Profil_Default.txt' });
    showToast('Loaded default sample profile');
  });
  $('btnClearCv').addEventListener('click', async () => {
    $('txtCvPage').value = '';
    await patchConfig({ userProfile: '' });
    showToast('Profile cleared');
  });
  $('selOutputLangPage').addEventListener('change', () => patchConfig({ outputLanguage: $('selOutputLangPage').value }));
  $('txtCustomSysPromptPage').addEventListener(
    'input',
    debounce(() => patchConfig({ customSystemPrompt: $('txtCustomSysPromptPage').value }), 300)
  );

  // History search & filters
  $('inpHistorySearch').addEventListener('input', () => {
    state.historySearch = $('inpHistorySearch').value;
    renderHistoryPage();
  });
  $('historyFilters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hist-cat]');
    if (!btn) return;
    state.historyFilter = btn.dataset.histCat;
    renderHistoryPage();
  });
  $('historyGrid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-open-session]');
    if (card) openSessionDetail(card.dataset.openSession);
  });
  $('btnClearHistory').addEventListener('click', async () => {
    if (!state.sessions.length) return;
    state.sessions = await api.clearSessions();
    renderHistoryPage();
    showToast('All meeting history cleared');
  });

  // Session Detail actions
  $('btnBackToHistory').addEventListener('click', () => navigateTo('history'));
  $('btnDetailDelete').addEventListener('click', async () => {
    if (!state.activeDetailSessionId) return;
    state.sessions = await api.deleteSession(state.activeDetailSessionId);
    state.activeDetailSessionId = null;
    navigateTo('history');
    showToast('Session deleted');
  });
  $('btnDetailGenNotes').addEventListener('click', async () => {
    const s = state.sessions.find((x) => x.id === state.activeDetailSessionId);
    if (!s) return;
    const btn = $('btnDetailGenNotes');
    btn.disabled = true;
    btn.textContent = 'Generating...';
    try {
      const res = await api.generateNotes({ transcript: s.messages });
      s.notes = res.markdown;
      state.sessions = await api.saveSession(s);
      openSessionDetail(s.id);
      showToast('Meeting notes generated');
    } catch (err) {
      showToast(err.message || 'Failed to generate notes', 3600);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Generate Meeting Notes';
    }
  });
  $('btnDetailGenScore').addEventListener('click', async () => {
    const s = state.sessions.find((x) => x.id === state.activeDetailSessionId);
    if (!s) return;
    await gradeSession(s, $('btnDetailGenScore'));
  });
  $('btnDetailExportMd').addEventListener('click', async () => {
    const s = state.sessions.find((x) => x.id === state.activeDetailSessionId);
    if (!s) return;
    const lines = [
      `# ${s.title}`,
      `- Category: ${s.categoryLabel || s.type}`,
      `- Date: ${formatSessionDate(s.createdAt)}`,
      '',
      s.notes ? `${s.notes}\n\n---\n` : '',
      '## Transcript',
      ...(s.messages || []).map((m) => `- **[${m.time || ''}] ${m.speaker || m.role}:** ${m.text}`),
    ];
    const res = await api.exportNotesMarkdown(lines.join('\n'));
    if (res?.saved) showToast('Exported session to Markdown');
  });
  $('btnCopyDetailNotes').addEventListener('click', async () => {
    const s = state.sessions.find((x) => x.id === state.activeDetailSessionId);
    if (s?.notes) {
      await api.copyText(s.notes);
      showToast('Notes copied');
    }
  });
  $('btnCopyDetailTranscript').addEventListener('click', async () => {
    const s = state.sessions.find((x) => x.id === state.activeDetailSessionId);
    if (!s) return;
    const txt = (s.messages || []).map((m) => `[${m.time || ''}] ${m.speaker || m.role}: ${m.text}`).join('\n');
    await api.copyText(txt);
    showToast('Transcript copied');
  });

  // Scorecard page delegated clicks
  $('scorecardContainer').addEventListener('click', async (e) => {
    const openBtn = e.target.closest('[data-open-session]');
    if (openBtn) return openSessionDetail(openBtn.dataset.openSession);
    const gradeBtn = e.target.closest('[data-grade-session]');
    if (gradeBtn) {
      const s = state.sessions.find((x) => x.id === gradeBtn.dataset.gradeSession);
      if (s) await gradeSession(s, gradeBtn);
    }
  });

  // Question Bank interactions
  $('qbFilters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-qb-cat]');
    if (!btn) return;
    state.qbFilter = btn.dataset.qbCat;
    renderQuestionBank();
  });
  $('qbList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-qb-answer]');
    if (!btn) return;
    const q = state.questionBank.find((item) => item.id === btn.dataset.qbAnswer);
    if (!q) return;
    const box = $(`ans-${q.id}`);
    box.style.display = 'block';
    box.textContent = 'Generating personalized answer...';
    btn.disabled = true;
    const res = await api.streamAsk({
      requestId: `qb_${q.id}_${Date.now()}`,
      prompt: `Prepare a strong, natural spoken answer for this ${q.category} question:\n"${q.question}"`,
      transcript: [],
    });
    btn.disabled = false;
    if (res?.error) {
      box.innerHTML = `<span style="color:#fca5a5">${escapeHtml(res.error)}</span>`;
    } else {
      box.innerHTML = renderMarkdown(res?.text || '');
      renderMermaidDiagrams(box);
    }
  });

  // AthenAI Voice Studio controls
  $('btnSimEndCall').addEventListener('click', endSimulationSession);
  $('btnSimMic').addEventListener('click', toggleSimMic);
  $('btnSimCam').addEventListener('click', toggleSimCam);
  $('selSimVoice').addEventListener('change', async () => {
    await patchConfig({ ttsVoice: $('selSimVoice').value });
    $('simTtsEnginePill').textContent = `Voice: ${$('selSimVoice').value}`;
    showToast(`AI voice set to ${$('selSimVoice').value}`);
  });
  $('btnSimOverlayDock').addEventListener('click', () => {
    if (state.overlayState.open) api.hideOverlay();
    else api.openOverlay({ mode: state.config.overlayMode || 'full' });
  });
  $('btnSimReplay').addEventListener('click', () => {
    const lastAi = [...state.sim.messages].reverse().find((m) => m.role === 'ai');
    if (lastAi) speakEntryAudio(lastAi, true);
    else showToast('No AI question to replay yet');
  });
  $('btnSimCaptions').addEventListener('click', () => {
    state.sim.captionsOn = !state.sim.captionsOn;
    $('btnSimCaptions').classList.toggle('active', state.sim.captionsOn);
    if (!state.sim.captionsOn) $('simCaptions').classList.remove('visible');
    else if (state.sim.messages.length) {
      const last = state.sim.messages[state.sim.messages.length - 1];
      showSimCaption(last.speaker, last.text, last.translation);
    }
  });
  $('btnSimNextPrompt').addEventListener('click', () => {
    if (state.sim.liveNative) {
      stopStudioAudio();
      setStudioState('thinking', 'Moving to next question...');
      api.sendLiveVoiceText('Thank you. Please move on and ask me the next interview question.');
    } else {
      requestAiSimTurn(false);
    }
  });
  $('simChatLog').addEventListener('click', async (e) => {
    const replayBtn = e.target.closest('[data-sim-replay]');
    if (replayBtn) {
      const entry = state.sim.messages.find((m) => m.id === replayBtn.dataset.simReplay);
      if (entry) await speakEntryAudio(entry, true);
      return;
    }
    const hintBtn = e.target.closest('[data-sim-hint]');
    if (hintBtn) {
      const entry = state.sim.messages.find((m) => m.id === hintBtn.dataset.simHint);
      if (!entry) return;
      hintBtn.disabled = true;
      hintBtn.textContent = '...';
      const res = await api.streamAsk({
        requestId: `simhint_${entry.id}_${Date.now()}`,
        prompt: `Give 3 ultra-concise, natural spoken STAR talking points to answer this interviewer question:\n"${entry.text}"`,
        transcript: state.sim.messages.slice(-6).map(({ speaker, source, text, time }) => ({ speaker, source, text, time })),
      });
      entry.hintHtml = res?.error
        ? `<span style="color:#fca5a5">${escapeHtml(res.error)}</span>`
        : renderMarkdown(res?.text || '');
      renderSimChatLog();
    }
  });
  $('simChatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = $('simChatInput').value.trim();
    if (!val) return;
    $('simChatInput').value = '';
    await submitUserSimTurn(val);
  });

  // Providers & Settings form events
  $('selProvider').addEventListener('change', async () => {
    await patchConfig({ provider: $('selProvider').value });
    populateProviderForm();
  });
  $('selModel').addEventListener('change', async () => {
    const pId = state.config.provider;
    $('inpCustomModel').value = '';
    await patchConfig({ models: { ...state.config.models, [pId]: $('selModel').value } });
  });
  $('inpCustomModel').addEventListener(
    'input',
    debounce(async () => {
      const pId = state.config.provider;
      const val = $('inpCustomModel').value.trim() || $('selModel').value;
      await patchConfig({ models: { ...state.config.models, [pId]: val } });
    }, 280)
  );
  $('inpApiKey').addEventListener(
    'input',
    debounce(async () => {
      const pId = state.config.provider;
      await patchConfig({ apiKeys: { ...state.config.apiKeys, [pId]: $('inpApiKey').value.trim() } });
    }, 250)
  );
  $('btnToggleKeyVis').addEventListener('click', () => {
    const isText = $('inpApiKey').type === 'text';
    $('inpApiKey').type = isText ? 'password' : 'text';
    $('btnToggleKeyVis').textContent = isText ? 'Show' : 'Hide';
  });
  const openCurrentProviderGuide = () => {
    const pId = state.config?.provider || 'gemini';
    const anchor = state.providers[pId]?.guideAnchor || 'google-gemini';
    api.openExternal(`${GITHUB_API_GUIDE_URL}#${anchor}`);
  };
  $('btnGetProviderKey')?.addEventListener('click', () => {
    const pId = state.config?.provider || 'gemini';
    const url = state.providers[pId]?.keyUrl || 'https://aistudio.google.com/apikey';
    api.openExternal(url);
  });
  $('btnHelpApiKeyGithub')?.addEventListener('click', openCurrentProviderGuide);
  $('btnOpenGithubApiGuide')?.addEventListener('click', openCurrentProviderGuide);
  $('btnGuideApiGithub')?.addEventListener('click', openCurrentProviderGuide);
  $('btnGuideUsageGithub')?.addEventListener('click', () => api.openExternal(`${GITHUB_REPO_URL}#3-panduan-cara-penggunaan-lengkap`));
  $('btnBannerApiGuide')?.addEventListener('click', () => api.openExternal(GITHUB_API_GUIDE_URL));
  $('btnGetDeepgramKey')?.addEventListener('click', () => api.openExternal('https://console.deepgram.com/'));
  $('btnHelpDeepgramGithub')?.addEventListener('click', () => api.openExternal(`${GITHUB_API_GUIDE_URL}#deepgram`));
  $('inpCustomBaseUrl').addEventListener(
    'input',
    debounce(() => patchConfig({ customBaseUrl: $('inpCustomBaseUrl').value.trim() }), 280)
  );
  $('btnTestConn').addEventListener('click', async () => {
    const pId = state.config.provider;
    await patchConfig({
      apiKeys: { ...state.config.apiKeys, [pId]: $('inpApiKey').value.trim() },
      models: { ...state.config.models, [pId]: $('inpCustomModel').value.trim() || $('selModel').value },
      customBaseUrl: $('inpCustomBaseUrl').value.trim(),
    });
    const btn = $('btnTestConn');
    btn.disabled = true;
    btn.textContent = 'Testing...';
    const res = await api.testConnection(state.config);
    $('testResult').className = `test-result ${res.ok ? 'ok' : 'fail'}`;
    $('testResult').textContent = res.message;
    btn.disabled = false;
    btn.textContent = 'Test Connection';
  });

  $('selSttProvider').addEventListener('change', () => patchConfig({ sttProvider: $('selSttProvider').value }));
  $('selSttLang').addEventListener('change', () => patchConfig({ sttLanguage: $('selSttLang').value }));
  $('inpDeepgramKey').addEventListener(
    'input',
    debounce(async () => {
      await patchConfig({ apiKeys: { ...state.config.apiKeys, deepgram: $('inpDeepgramKey').value.trim() } });
    }, 260)
  );
  $('btnToggleDgVis').addEventListener('click', () => {
    const isText = $('inpDeepgramKey').type === 'text';
    $('inpDeepgramKey').type = isText ? 'password' : 'text';
    $('btnToggleDgVis').textContent = isText ? 'Show' : 'Hide';
  });
  $('selLocalWhisperModel').addEventListener('change', () =>
    patchConfig({ localWhisperModel: $('selLocalWhisperModel').value })
  );
  $('btnPreloadWhisper').addEventListener('click', async () => {
    const btn = $('btnPreloadWhisper');
    btn.disabled = true;
    btn.textContent = 'Downloading / Loading...';
    try {
      await api.preloadLocalWhisper($('selLocalWhisperModel').value);
      showToast('Local Whisper model ready (100% offline)');
    } catch (err) {
      showToast(err.message || 'Local Whisper load failed', 3800);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Download / Load Local Whisper';
    }
  });

  $('selMicDevice').addEventListener('change', async () => {
    await patchConfig({ selectedMicId: $('selMicDevice').value });
    if ($('onbMicSelect')) $('onbMicSelect').value = $('selMicDevice').value;
    if (micTester.active && micTester.target === 'settings') {
      micTester.stop();
      micTester.start('settings');
    }
  });
  $('btnTestMicSettings')?.addEventListener('click', () => micTester.toggle('settings'));
  $('btnRefreshMics').addEventListener('click', async () => {
    await refreshAudioDevices();
    showToast('Audio devices refreshed');
  });

  // Custom Quick Steer Chips Editor
  $('steerChipsEditorList')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-chip]');
    if (!btn) return;
    const idx = Number(btn.dataset.delChip);
    const next = getActiveSteerChips().filter((_, i) => i !== idx);
    await patchConfig({ quickSteerChips: next });
    renderSteerChipsEditor();
    showToast('Quick Steer chip dihapus');
  });
  $('btnAddSteerChip')?.addEventListener('click', async () => {
    const label = ($('inpNewChipLabel').value || '').trim();
    const prompt = ($('inpNewChipPrompt').value || '').trim();
    const drawDiagram = Boolean($('chkNewChipDiagram')?.checked);
    if (!label || !prompt) {
      showToast('Isi Label dan Instruksi AI terlebih dahulu');
      return;
    }
    const current = [...getActiveSteerChips()];
    if (current.length >= 12) {
      showToast('Maksimal 12 Quick Steer chips (hapus salah satu dulu)');
      return;
    }
    current.push({ id: `chip_${Date.now()}`, label, prompt, drawDiagram });
    await patchConfig({ quickSteerChips: current });
    $('inpNewChipLabel').value = '';
    $('inpNewChipPrompt').value = '';
    if ($('chkNewChipDiagram')) $('chkNewChipDiagram').checked = false;
    renderSteerChipsEditor();
    showToast(`Chip "${label}" ditambahkan ke Overlay!`);
  });
  $('btnResetSteerChips')?.addEventListener('click', async () => {
    await patchConfig({ quickSteerChips: structuredClone(state.defaultQuickSteerChips) });
    renderSteerChipsEditor();
    showToast('Quick Steer chips direset ke default');
  });

  // Backup & Restore (.json without API keys)
  $('btnExportBackup')?.addEventListener('click', async () => {
    try {
      const res = await api.exportBackup();
      if (!res?.saved) return;
      $('backupStatusText').textContent = `✓ Backup tersimpan (${res.sessionsCount} sesi, tanpa API key).`;
      $('backupStatusText').style.color = '#6ee7b7';
      showToast('Backup .json berhasil diekspor');
    } catch (err) {
      showToast(`Gagal ekspor: ${err.message}`, 3600);
    }
  });
  $('btnImportBackup')?.addEventListener('click', async () => {
    try {
      const res = await api.importBackup();
      if (!res?.imported) return;
      state.config = res.config;
      state.sessions = res.sessions || state.sessions;
      populateControls();
      $('backupStatusText').textContent = `✓ Backup dipulihkan (${res.sessionsCount} sesi; API key lokal tetap aman).`;
      $('backupStatusText').style.color = '#6ee7b7';
      showToast('Backup berhasil dipulihkan!');
    } catch (err) {
      showToast(`Gagal impor backup: ${err.message}`, 3800);
    }
  });

  // Check for Updates
  $('btnCheckUpdates')?.addEventListener('click', () => runUpdateCheck({ silent: false }));
  $('btnOpenReleaseUrl')?.addEventListener('click', () => api.openExternal(state.latestReleaseUrl || GITHUB_REPO_URL));
  $('chkEchoGuard').addEventListener('change', () => patchConfig({ echoGuardEnabled: $('chkEchoGuard').checked }));
  $('chkSmartAuto').addEventListener('change', () => patchConfig({ smartAutoAnswer: $('chkSmartAuto').checked }));
  $('chkDrawDiagramDefault').addEventListener('change', () =>
    patchConfig({ drawDiagramMode: $('chkDrawDiagramDefault').checked })
  );
  $('chkPrivacy').addEventListener('change', () => api.setPrivacyMode($('chkPrivacy').checked));
  $('chkAlwaysOnTop').addEventListener('change', () => api.setAlwaysOnTop($('chkAlwaysOnTop').checked));
  $('chkCapSys').addEventListener('change', () => patchConfig({ captureSystemAudio: $('chkCapSys').checked }));
  $('chkCapMic').addEventListener('change', () => patchConfig({ captureMic: $('chkCapMic').checked }));
  $('rngOpacity').addEventListener('input', () => {
    const v = Number($('rngOpacity').value);
    $('valOpacity').textContent = `${Math.round(v * 100)}%`;
    api.setOpacity(v);
  });
  $('rngFontSize').addEventListener('input', () => {
    $('valFontSize').textContent = `${$('rngFontSize').value}px`;
  });
  $('rngFontSize').addEventListener('change', () => patchConfig({ fontSize: Number($('rngFontSize').value) }));
  $('rngVad').addEventListener('input', () => ($('valVad').textContent = Number($('rngVad').value).toFixed(3)));
  $('rngVad').addEventListener('change', () => patchConfig({ vadThreshold: Number($('rngVad').value) }));
  $('rngSilence').addEventListener('input', () => ($('valSilence').textContent = `${(Number($('rngSilence').value) / 1000).toFixed(1)}s`));
  $('rngSilence').addEventListener('change', () => patchConfig({ vadSilenceMs: Number($('rngSilence').value) }));
  $('btnResetOverlayPos').addEventListener('click', () => {
    api.resetOverlayPosition();
    showToast('Overlay position reset');
  });

  // Main Process Broadcasts
  api.onConfigUpdated((cfg) => {
    state.config = cfg;
    syncGlobalUI();
  });
  api.onSessionsUpdated((sessions) => {
    state.sessions = sessions;
    if (state.activePage === 'history') renderHistoryPage();
    if (state.activePage === 'scorecard') renderScorecardPage();
  });
  api.onOverlayStateChanged((ov) => {
    state.overlayState = ov;
    syncGlobalUI();
  });
  api.onDashboardNavigate((page) => navigateTo(page));
  api.onLocalWhisperStatus((st) => renderLocalWhisperStatus(st));

  // Gemini Live Native Audio (`gemini-live-1`) Real-Time Event Handlers
  api.onLiveVoiceStatus(({ model, voice }) => {
    if (!state.sim.active) return;
    $('simTtsEnginePill').textContent = `⚡ ${model} (${voice} · Live)`;
  });

  api.onLiveVoiceAudio(({ pcm24kBase64 }) => {
    if (!state.sim.active || !state.sim.liveNative) return;
    livePcmPlayer.enqueuePcm24kBase64(pcm24kBase64);
  });

  api.onLiveVoiceOutTranscript(({ text }) => {
    if (!state.sim.active || !state.sim.liveNative || !text) return;
    const persona = state.modes[state.sim.type]?.personaName || 'AthenAI';
    showSimCaption(persona, text);
    api.pushLiveInterim({ source: 'system', speaker: persona, text });
  });

  api.onLiveVoiceInTranscript(({ text }) => {
    if (!state.sim.active || !state.sim.liveNative || !text) return;
    api.pushLiveInterim({ source: 'mic', speaker: state.config?.userName || 'You', text });
  });

  api.onLiveVoiceUserFinal(({ text }) => {
    if (!state.sim.active || !state.sim.liveNative || !text) return;
    const entry = {
      id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      role: 'user',
      source: 'mic',
      speaker: state.config?.userName || 'You',
      text,
      translation: '',
      time: nowTimeStr(),
    };
    state.sim.messages.push(entry);
    renderSimChatLog();
    api.pushLiveUtterance(entry);
  });

  api.onLiveVoiceInterrupted(({ partialAi }) => {
    if (!state.sim.active || !state.sim.liveNative) return;
    livePcmPlayer.flush();
    const chunks = livePcmPlayer.takeTurnChunks();
    if (partialAi) {
      const persona = state.modes[state.sim.type]?.personaName || 'AthenAI';
      const entry = {
        id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        role: 'ai',
        source: 'system',
        speaker: persona,
        text: `${partialAi}…`,
        translation: '',
        time: nowTimeStr(),
        pcm24kChunks: chunks,
        hintHtml: '',
      };
      state.sim.messages.push(entry);
      renderSimChatLog();
    }
    setStudioState('listening', 'Interrupted — listening to you...');
  });

  api.onLiveVoiceTurnComplete(async ({ aiText }) => {
    if (!state.sim.active || !state.sim.liveNative) return;
    const chunks = livePcmPlayer.takeTurnChunks();
    livePcmPlayer.markTurnComplete();
    if (!aiText) return;

    const persona = state.modes[state.sim.type]?.personaName || 'AthenAI';
    let translation = '';
    if (state.sim.translate && state.sim.userLanguage !== state.sim.interviewLanguage) {
      translation = await api
        .translateText({ text: aiText, targetLanguage: state.sim.userLanguage })
        .catch(() => '');
    }

    const entry = {
      id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      role: 'ai',
      source: 'system',
      speaker: persona,
      text: aiText,
      translation,
      time: nowTimeStr(),
      pcm24kChunks: chunks,
      hintHtml: '',
    };
    state.sim.messages.push(entry);
    renderSimChatLog();
    showSimCaption(persona, entry.text, translation);
    api.pushLiveUtterance({
      id: entry.id,
      role: entry.role,
      source: entry.source,
      speaker: entry.speaker,
      text: entry.text,
      translation: entry.translation,
      time: entry.time,
    });
  });

  api.onLiveVoiceError(({ message }) => {
    if (!state.sim.active) return;
    showToast(`Gemini Live: ${message}`, 3600);
  });

  api.onLiveVoiceClose(({ reason }) => {
    if (!state.sim.active || !state.sim.liveNative) return;
    if (reason) showToast(`Live session closed: ${reason}`, 3200);
  });

  if (navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => {
      refreshAudioDevices();
    });
  }
}

function renderLocalWhisperStatus(st) {
  if (!st) return;
  if ($('localWhisperBar')) $('localWhisperBar').style.width = `${Math.min(100, Math.max(0, st.progress || 0))}%`;
  if ($('localWhisperStatusText')) {
    $('localWhisperStatusText').textContent = `Local Whisper ONNX: ${st.message || st.state}`;
  }
}

async function refreshAudioDevices() {
  const selects = [$('selMicDevice'), $('onbMicSelect')].filter(Boolean);
  if (!selects.length) return;
  const devices = await listAudioInputDevices();
  const current = state.config?.selectedMicId || '';
  for (const sel of selects) {
    sel.innerHTML = '<option value="">System Default Microphone</option>';
    for (const d of devices) {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label;
      sel.appendChild(opt);
    }
    sel.value = devices.some((d) => d.deviceId === current) ? current : '';
  }
}

async function gradeSession(session, btn) {
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Grading...';
  }
  try {
    const scorecard = await api.generateScorecard({ session });
    session.scorecard = scorecard;
    state.sessions = await api.saveSession(session);
    showToast(`Scorecard ready: ${scorecard.overallScore}/100`);
    if (state.activePage === 'session-detail') openSessionDetail(session.id);
    else renderScorecardPage();
  } catch (err) {
    showToast(err.message || 'Scorecard generation failed', 3800);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Generate Scorecard';
    }
  }
}

async function init() {
  const initial = await api.getInitialState();
  state.appVersion = initial.appVersion || '1.0.0';
  state.config = initial.config;
  state.providers = initial.providers;
  state.modes = initial.modes;
  state.simulationTypes = initial.simulationTypes;
  state.voiceLanguages = initial.voiceLanguages;
  state.languages = initial.languages;
  state.sttLanguages = initial.sttLanguages;
  state.localWhisperModels = initial.localWhisperModels || [];
  state.defaultSampleProfile = initial.defaultSampleProfile;
  state.defaultQuickSteerChips = initial.defaultQuickSteerChips || [];
  state.questionBank = initial.questionBank;
  state.sessions = initial.sessions || [];
  state.overlayState = initial.overlayState || { open: false, overlayMode: 'full' };

  populateControls();
  renderLocalWhisperStatus(initial.localWhisperStatus);
  await refreshAudioDevices();
  wireEvents();

  // Non-intrusive background update check (only shows subtle sidebar pill if newer release exists)
  setTimeout(() => runUpdateCheck({ silent: true }), 2500);
}

init();
