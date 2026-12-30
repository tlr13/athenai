const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULT_QUICK_STEER_CHIPS = [
  {
    id: 'opening',
    label: 'Opening greeting',
    prompt: 'Give me a warm, confident, natural 2-sentence opening greeting and brief intro tailored to my CV for this session.',
    drawDiagram: false,
  },
  {
    id: 'shorten',
    label: 'Be more concise',
    prompt: 'Shorten this answer to half the length (about 50 words) while keeping it warm, natural, and directly speakable.',
    drawDiagram: false,
  },
  {
    id: 'example',
    label: 'Give example',
    prompt: 'Add one natural, concrete real-world example grounded in my CV to strengthen this answer.',
    drawDiagram: false,
  },
  {
    id: 'think',
    label: 'Ask for time to think',
    prompt: 'Give me one natural, calm spoken line to politely buy 5–10 seconds to think before answering a tough question.',
    drawDiagram: false,
  },
  {
    id: 'diagram',
    label: 'Draw diagram',
    prompt: 'Draw a clean visual Mermaid architecture/flowchart diagram (```mermaid) plus 3 speaking points for the current topic.',
    drawDiagram: true,
  },
  {
    id: 'close',
    label: 'Close politely',
    prompt: 'Give me a warm, polite 2-sentence closing statement and one thoughtful closing question to end the call well.',
    drawDiagram: false,
  },
];

const DEFAULT_CONFIG = {
  userName: 'Personal User',
  onboardingDone: false,
  uiLanguage: 'en',
  provider: 'gemini',
  apiKeys: {
    gemini: '',
    groq: '',
    openai: '',
    openrouter: '',
    custom: '',
    deepgram: '',
  },
  models: {
    gemini: 'gemini-3.1-flash-lite',
    groq: 'llama-3.3-70b-versatile',
    openai: 'gpt-4.1-mini',
    openrouter: 'openai/gpt-4.1-mini',
    custom: 'llama3.2',
  },
  answerStyle: 'natural', // 'natural' (direct spoken paragraph) | 'bullets' (structured bullets)
  copilotFastMode: true, // Prefer sub-second model routing for live overlay Q&A
  prewarmEnabled: true, // Silently pre-generate answer after speaker pauses so Ctrl+Q is instant
  customBaseUrl: 'http://localhost:11434/v1',
  sttProvider: 'auto', // 'auto' | 'gemini' | 'groq' | 'openai' | 'deepgram-stream' | 'openai-realtime' | 'local-whisper'
  sttLanguage: '',
  localWhisperModel: 'onnx-community/whisper-base',
  ttsVoice: 'Fola',
  mode: 'interview',
  overlayMode: 'full',
  interviewLanguage: 'English (US)',
  userLanguage: 'English (US)',
  outputLanguage: 'auto',
  translateEnabled: false,
  translateTarget: 'Bahasa Indonesia',
  autoSuggest: false,
  smartAutoAnswer: true, // Sharper question/intent detector
  echoGuardEnabled: true, // Suppress speaker leaking into mic
  sessionMemoryEnabled: true, // Cross-session memory from recent Meeting History
  drawDiagramMode: false, // Ask AI to include Mermaid diagrams for architecture/workflows
  captureSystemAudio: true,
  captureMic: true,
  selectedMicId: '', // Specific audio input deviceId ('' = system default)
  vadThreshold: 0.014,
  vadSilenceMs: 1200,
  maxChunkMs: 6500,
  privacyMode: true,
  alwaysOnTop: true,
  opacity: 0.94,
  fontSize: 14,
  teleprompterAutoScroll: false,
  teleprompterSpeed: 1, // 1 = gentle (18px/s), 1.5 = medium (28px/s), 2 = brisk (42px/s)
  quickSteerChips: structuredClone(DEFAULT_QUICK_STEER_CHIPS),
  userProfile: '',
  jobDescription: '',
  companyBrief: '',
  customVocabulary: '',
  profileFileName: 'Profil_Default.txt',
  customSystemPrompt: '',
  dashboardBounds: {
    width: 1240,
    height: 780,
    x: null,
    y: null,
  },
  overlayBounds: {
    width: 700,
    height: 520,
    x: null,
    y: null,
  },
};

function getConfigPath() {
  return path.join(app.getPath('userData'), 'athenai-config.json');
}

function getSessionsPath() {
  return path.join(app.getPath('userData'), 'athenai-sessions.json');
}

function getLegacyUserDataPath(fileName) {
  return path.join(app.getPath('appData'), 'aurahud', fileName);
}

function migrateLegacyFileIfNeeded(targetPath, legacyFileName) {
  try {
    if (fs.existsSync(targetPath)) return;
    const legacyPath = getLegacyUserDataPath(legacyFileName);
    if (!fs.existsSync(legacyPath)) return;
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(legacyPath, targetPath);
  } catch (err) {
    console.warn('[ConfigStore] Legacy migration skipped:', err.message);
  }
}

function deepMerge(defaults, overrides) {
  const result = { ...defaults };
  if (!overrides || typeof overrides !== 'object') return result;
  for (const key of Object.keys(overrides)) {
    const val = overrides[key];
    if (
      val &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      defaults[key] &&
      typeof defaults[key] === 'object' &&
      !Array.isArray(defaults[key])
    ) {
      result[key] = deepMerge(defaults[key], val);
    } else if (val !== undefined) {
      result[key] = val;
    }
  }
  return result;
}

function loadConfig() {
  try {
    const configPath = getConfigPath();
    migrateLegacyFileIfNeeded(configPath, 'aurahud-config.json');
    if (!fs.existsSync(configPath)) return structuredClone(DEFAULT_CONFIG);
    return deepMerge(DEFAULT_CONFIG, JSON.parse(fs.readFileSync(configPath, 'utf8')));
  } catch (err) {
    console.error('[ConfigStore] Load error:', err);
    return structuredClone(DEFAULT_CONFIG);
  }
}

function saveConfig(nextConfig) {
  const merged = deepMerge(DEFAULT_CONFIG, nextConfig);
  try {
    const configPath = getConfigPath();
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(merged, null, 2), 'utf8');
  } catch (err) {
    console.error('[ConfigStore] Save error:', err);
  }
  return merged;
}

function loadSessions() {
  try {
    const p = getSessionsPath();
    migrateLegacyFileIfNeeded(p, 'aurahud-sessions.json');
    if (!fs.existsSync(p)) return [];
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('[SessionStore] Load error:', err);
    return [];
  }
}

function writeSessions(sessions) {
  try {
    const p = getSessionsPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(sessions, null, 2), 'utf8');
  } catch (err) {
    console.error('[SessionStore] Save error:', err);
  }
  return sessions;
}

function upsertSession(sessionObj) {
  const list = loadSessions();
  const idx = list.findIndex((s) => s.id === sessionObj.id);
  if (idx >= 0) list[idx] = { ...list[idx], ...sessionObj };
  else list.unshift(sessionObj);
  return writeSessions(list.slice(0, 100));
}

function deleteSession(id) {
  return writeSessions(loadSessions().filter((s) => s.id !== id));
}

function clearSessions() {
  return writeSessions([]);
}

/**
 * Creates a sanitized portable backup object.
 * API keys are NEVER exported for security.
 */
function createBackupPayload(config, sessions = []) {
  const safeConfig = structuredClone(config || DEFAULT_CONFIG);
  delete safeConfig.apiKeys;
  delete safeConfig.dashboardBounds;
  delete safeConfig.overlayBounds;
  return {
    app: 'AthenAI',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    config: safeConfig,
    sessions: Array.isArray(sessions) ? sessions : [],
  };
}

/**
 * Validates and merges a backup JSON while preserving local API keys untouched.
 */
function applyBackupPayload(currentConfig, currentSessions = [], payload = null) {
  if (!payload || typeof payload !== 'object' || !payload.config || typeof payload.config !== 'object') {
    throw new Error('Format file backup tidak valid (harus JSON backup AthenAI).');
  }

  const incomingConfig = structuredClone(payload.config);
  // Security: never overwrite local API keys from a backup file
  delete incomingConfig.apiKeys;
  delete incomingConfig.dashboardBounds;
  delete incomingConfig.overlayBounds;

  const nextConfig = saveConfig({
    ...currentConfig,
    ...incomingConfig,
    apiKeys: currentConfig.apiKeys,
  });

  let nextSessions = Array.isArray(currentSessions) ? [...currentSessions] : [];
  if (Array.isArray(payload.sessions) && payload.sessions.length) {
    const byId = new Map();
    for (const s of payload.sessions) {
      if (s && s.id) byId.set(s.id, s);
    }
    for (const s of nextSessions) {
      if (s && s.id && !byId.has(s.id)) byId.set(s.id, s);
    }
    nextSessions = [...byId.values()]
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, 100);
    writeSessions(nextSessions);
  }

  return {
    config: nextConfig,
    sessions: nextSessions,
    importedSessionsCount: Array.isArray(payload.sessions) ? payload.sessions.length : 0,
    profileRestored: Boolean((incomingConfig.userProfile || '').trim()),
  };
}

module.exports = {
  DEFAULT_CONFIG,
  DEFAULT_QUICK_STEER_CHIPS,
  loadConfig,
  saveConfig,
  loadSessions,
  upsertSession,
  deleteSession,
  clearSessions,
  createBackupPayload,
  applyBackupPayload,
};
