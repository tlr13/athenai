const { contextBridge, ipcRenderer } = require('electron');

function onChannel(channel, callback) {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('athenAPI', {
  // Initial state & config
  getInitialState: () => ipcRenderer.invoke('app:get-initial-state'),
  saveConfig: (partialConfig) => ipcRenderer.invoke('config:save', partialConfig),
  testConnection: (config) => ipcRenderer.invoke('ai:test-connection', config),

  // Dashboard window controls
  winMinimize: () => ipcRenderer.invoke('dashboard:minimize'),
  winToggleMaximize: () => ipcRenderer.invoke('dashboard:toggle-maximize'),
  winClose: () => ipcRenderer.invoke('dashboard:close'),

  // Overlay lifecycle & window controls
  openOverlay: (opts) => ipcRenderer.invoke('overlay:open', opts),
  closeOverlay: () => ipcRenderer.invoke('overlay:close'),
  setOverlayMode: (mode) => ipcRenderer.invoke('overlay:set-mode', mode),
  setCollapsed: (collapsed) => ipcRenderer.invoke('overlay:set-collapsed', collapsed),
  setPrivacyMode: (enabled) => ipcRenderer.invoke('overlay:set-privacy', enabled),
  setGhostMode: (enabled) => ipcRenderer.invoke('overlay:set-ghost', enabled),
  setOpacity: (opacity) => ipcRenderer.invoke('overlay:set-opacity', opacity),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('overlay:set-always-on-top', enabled),
  hideOverlay: () => ipcRenderer.invoke('overlay:hide'),
  resetOverlayPosition: () => ipcRenderer.invoke('overlay:reset-position'),
  focusDashboard: (tab) => ipcRenderer.invoke('dashboard:focus', tab),
  quitApp: () => ipcRenderer.invoke('app:quit'),

  // Region Cropper
  openScreenCropper: () => ipcRenderer.invoke('capture:open-cropper'),
  submitCropperResult: (payload) => ipcRenderer.invoke('cropper:submit', payload),
  cancelCropper: () => ipcRenderer.invoke('cropper:cancel'),

  // Sessions & History
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  saveSession: (session) => ipcRenderer.invoke('sessions:save', session),
  deleteSession: (id) => ipcRenderer.invoke('sessions:delete', id),
  clearSessions: () => ipcRenderer.invoke('sessions:clear'),

  // Capture & AI
  captureScreen: () => ipcRenderer.invoke('capture:screen'),
  streamAsk: (payload) => ipcRenderer.invoke('ai:stream-ask', payload),
  prewarmAsk: (payload) => ipcRenderer.invoke('ai:prewarm-ask', payload),
  cancelPrewarm: () => ipcRenderer.invoke('ai:cancel-prewarm'),
  setActiveSessionCv: (cvText) => ipcRenderer.invoke('ai:set-active-cv', cvText),
  warmUpAi: () => ipcRenderer.invoke('ai:warm-up'),
  abortStream: () => ipcRenderer.invoke('ai:abort'),
  transcribeAudio: (payload) => ipcRenderer.invoke('ai:transcribe', payload),
  translateText: (payload) => ipcRenderer.invoke('ai:translate', payload),
  generateNotes: (payload) => ipcRenderer.invoke('ai:generate-notes', payload),
  simNextTurn: (payload) => ipcRenderer.invoke('ai:sim-turn', payload),
  synthesizeSpeech: (payload) => ipcRenderer.invoke('ai:tts', payload),
  generateScorecard: (payload) => ipcRenderer.invoke('ai:scorecard', payload),

  // Gemini Live Native Audio Voice Studio (gemini-live-1)
  startLiveVoice: (payload) => ipcRenderer.invoke('live-voice:start', payload),
  pushLiveVoiceAudio: (pcm16Base64) => ipcRenderer.send('live-voice:audio-in', { pcm16Base64 }),
  sendLiveVoiceText: (text) => ipcRenderer.invoke('live-voice:text-in', { text }),
  stopLiveVoice: () => ipcRenderer.invoke('live-voice:stop'),

  // Real-time Streaming STT (Deepgram / OpenAI Realtime)
  startStreamingStt: (payload) => ipcRenderer.invoke('stt:stream-start', payload),
  pushStreamingAudio: (payload) => ipcRenderer.send('stt:stream-chunk', payload),
  stopStreamingStt: () => ipcRenderer.invoke('stt:stream-stop'),

  // Local Offline Whisper
  preloadLocalWhisper: (modelId) => ipcRenderer.invoke('local-whisper:preload', modelId),
  getLocalWhisperStatus: () => ipcRenderer.invoke('local-whisper:status'),

  // Live relay between Dashboard simulation & Floating Overlay
  pushLiveUtterance: (entry) => ipcRenderer.invoke('live:push-utterance', entry),
  pushLiveInterim: (payload) => ipcRenderer.invoke('live:push-interim', payload),

  // Files, backup, updates & clipboard
  uploadCvFile: () => ipcRenderer.invoke('file:upload-cv'),
  parseDroppedCvFile: (payload) => ipcRenderer.invoke('file:parse-dropped-cv', payload),
  exportNotesMarkdown: (content) => ipcRenderer.invoke('file:export-notes', content),
  exportBackup: () => ipcRenderer.invoke('backup:export'),
  importBackup: () => ipcRenderer.invoke('backup:import'),
  checkForUpdates: () => ipcRenderer.invoke('app:check-updates'),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),

  // Push events from Main
  onStreamDelta: (cb) => onChannel('ai:stream-delta', cb),
  onStreamDone: (cb) => onChannel('ai:stream-done', cb),
  onStreamError: (cb) => onChannel('ai:stream-error', cb),
  onShortcutAction: (cb) => onChannel('shortcut:action', cb),
  onConfigUpdated: (cb) => onChannel('config:updated', cb),
  onSessionsUpdated: (cb) => onChannel('sessions:updated', cb),
  onOverlayStateChanged: (cb) => onChannel('overlay:state-changed', cb),
  onLiveUtterance: (cb) => onChannel('live:utterance', cb),
  onLiveInterim: (cb) => onChannel('live:interim', cb),
  onDashboardNavigate: (cb) => onChannel('dashboard:navigate', cb),
  onCropperInit: (cb) => onChannel('cropper:init', cb),
  onCroppedScreenshot: (cb) => onChannel('capture:cropped-result', cb),
  onSttInterim: (cb) => onChannel('stt:interim', cb),
  onSttFinal: (cb) => onChannel('stt:final', cb),
  onSttStatus: (cb) => onChannel('stt:status', cb),
  onSttError: (cb) => onChannel('stt:error', cb),
  onLocalWhisperStatus: (cb) => onChannel('local-whisper:status', cb),

  // Live Native Audio Voice Studio events
  onLiveVoiceStatus: (cb) => onChannel('live-voice:status', cb),
  onLiveVoiceAudio: (cb) => onChannel('live-voice:audio', cb),
  onLiveVoiceOutTranscript: (cb) => onChannel('live-voice:out-transcript', cb),
  onLiveVoiceInTranscript: (cb) => onChannel('live-voice:in-transcript', cb),
  onLiveVoiceUserFinal: (cb) => onChannel('live-voice:user-final', cb),
  onLiveVoiceInterrupted: (cb) => onChannel('live-voice:interrupted', cb),
  onLiveVoiceTurnComplete: (cb) => onChannel('live-voice:turn-complete', cb),
  onLiveVoiceError: (cb) => onChannel('live-voice:error', cb),
  onLiveVoiceClose: (cb) => onChannel('live-voice:close', cb),
});
