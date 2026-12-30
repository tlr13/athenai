const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  desktopCapturer,
  session,
  screen,
  Tray,
  Menu,
  nativeImage,
  dialog,
  clipboard,
  shell,
} = require('electron');

const {
  DEFAULT_QUICK_STEER_CHIPS,
  loadConfig,
  saveConfig,
  loadSessions,
  upsertSession,
  deleteSession,
  clearSessions,
  createBackupPayload,
  applyBackupPayload,
} = require('./config-store');
const {
  PROVIDERS,
  MODES,
  SIMULATION_TYPES,
  VOICE_LANGUAGES,
  LANGUAGES,
  STT_LANGUAGES,
  DEFAULT_SAMPLE_PROFILE,
  QUESTION_BANK,
} = require('./presets');
const { AIService, buildVocabularyList } = require('./ai-service');
const { StreamingSTTManager } = require('./streaming-stt');
const { LocalWhisperEngine, LOCAL_WHISPER_MODELS } = require('./local-whisper');
const { GeminiLiveVoiceManager } = require('./gemini-live-voice');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

const isSmokeTest = process.argv.includes('--smoke-test');

let dashboardWindow = null;
let overlayWindow = null;
let cropperWindow = null;
let tray = null;
let appConfig = null;
let isOverlayCollapsed = false;
let overlayExpandedHeight = 520;
let isGhostMode = false;
let overlayMode = 'full';
let activeSessionCv = '';

const localWhisper = new LocalWhisperEngine();
const aiService = new AIService(localWhisper);
const streamingStt = new StreamingSTTManager();
const geminiLiveVoice = new GeminiLiveVoiceManager();

function getAssetPath(filename) {
  return path.join(__dirname, '..', '..', 'assets', filename);
}

function extractDocxText(buffer) {
  let offset = 0;
  while (offset + 30 < buffer.length) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break;
    const compression = buffer.readUInt16LE(offset + 8);
    const compSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString('utf8', offset + 30, offset + 30 + nameLen);
    const dataStart = offset + 30 + nameLen + extraLen;

    if (name === 'word/document.xml') {
      let xmlBuf;
      if (compSize > 0) {
        const compressed = buffer.subarray(dataStart, dataStart + compSize);
        xmlBuf = compression === 8 ? zlib.inflateRawSync(compressed) : compressed;
      } else {
        const nextPk = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart);
        const endSig = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]), dataStart);
        const sliceEnd = endSig > dataStart && (nextPk < 0 || endSig < nextPk) ? endSig : nextPk;
        const compressed = buffer.subarray(dataStart, sliceEnd > dataStart ? sliceEnd : buffer.length);
        xmlBuf = compression === 8 ? zlib.inflateRawSync(compressed) : compressed;
      }
      return xmlBuf
        .toString('utf8')
        .replace(/<w:p[^>]*>/g, '\n')
        .replace(/<w:tab\/>/g, ' ')
        .replace(/<w:br[^>]*\/>/g, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }

    if (compSize > 0) offset = dataStart + compSize;
    else {
      const nextPk = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart);
      if (nextPk < 0) break;
      offset = nextPk;
    }
  }
  throw new Error('Tidak dapat membaca word/document.xml dari file DOCX.');
}

async function parseCvBuffer(fileName, buffer) {
  const ext = path.extname(fileName).toLowerCase();
  if (['.txt', '.md', '.json', '.csv'].includes(ext)) {
    return { fileName, content: buffer.toString('utf8').trim() };
  }
  if (ext === '.docx') {
    return { fileName, content: extractDocxText(buffer) };
  }
  const mimeMap = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
  };
  const mime = mimeMap[ext];
  if (mime) {
    const text = await aiService.extractTextFromMedia({
      config: appConfig,
      fileName,
      mimeType: mime,
      base64Data: buffer.toString('base64'),
    });
    return { fileName, content: text };
  }
  throw new Error(`Format file ${ext || '(unknown)'} belum didukung.`);
}

function getOverlayStatePayload() {
  return {
    open: Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()),
    overlayMode,
    privacyMode: Boolean(appConfig?.privacyMode),
    ghostMode: Boolean(isGhostMode),
    collapsed: Boolean(isOverlayCollapsed),
    alwaysOnTop: Boolean(appConfig?.alwaysOnTop),
    opacity: appConfig?.opacity ?? 0.94,
  };
}

function broadcastAll(channel, payload) {
  for (const win of [dashboardWindow, overlayWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

function broadcastOverlayState() {
  broadcastAll('overlay:state-changed', getOverlayStatePayload());
}

function setupDisplayMediaLoopback() {
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      callback(sources.length > 0 ? { video: sources[0], audio: 'loopback' } : {});
    } catch (err) {
      console.error('[Main] DisplayMediaRequestHandler error:', err);
      callback({});
    }
  });
}

function createDashboardWindow() {
  const { width: workW, height: workH } = screen.getPrimaryDisplay().workAreaSize;
  const saved = appConfig.dashboardBounds || {};
  const w = Math.min(Math.max(saved.width || 1240, 960), workW - 20);
  const h = Math.min(Math.max(saved.height || 780, 620), workH - 20);
  const iconPath = getAssetPath(process.platform === 'win32' ? 'icon.ico' : 'icon.png');

  dashboardWindow = new BrowserWindow({
    width: w,
    height: h,
    x: typeof saved.x === 'number' ? saved.x : Math.round((workW - w) / 2),
    y: typeof saved.y === 'number' ? saved.y : Math.round((workH - h) / 2),
    minWidth: 940,
    minHeight: 620,
    frame: false,
    backgroundColor: '#09090b',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  dashboardWindow.loadFile(path.join(__dirname, '..', 'renderer', 'dashboard.html'));

  if (process.argv.includes('--dev')) {
    dashboardWindow.webContents.openDevTools({ mode: 'detach' });
  }

  let saveTimer = null;
  const persistBounds = () => {
    if (!dashboardWindow || dashboardWindow.isDestroyed() || dashboardWindow.isMaximized()) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!dashboardWindow || dashboardWindow.isDestroyed() || dashboardWindow.isMaximized()) return;
      appConfig = saveConfig({ ...appConfig, dashboardBounds: dashboardWindow.getBounds() });
    }, 350);
  };

  dashboardWindow.on('move', persistBounds);
  dashboardWindow.on('resize', persistBounds);
  dashboardWindow.on('closed', () => {
    dashboardWindow = null;
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.close();
    if (cropperWindow && !cropperWindow.isDestroyed()) cropperWindow.close();
  });
}

function createOrShowOverlayWindow(opts = {}) {
  const requestedMode =
    opts.mode === 'simple' ? 'simple' : opts.mode === 'full' ? 'full' : appConfig.overlayMode || 'full';
  overlayMode = requestedMode;
  appConfig = saveConfig({ ...appConfig, overlayMode });

  if (overlayWindow && !overlayWindow.isDestroyed()) {
    applyOverlayModeBounds(overlayMode);
    overlayWindow.showInactive();
    if (appConfig.alwaysOnTop) overlayWindow.setAlwaysOnTop(true, 'screen-saver');
    aiService.warmUpConnection(appConfig);
    broadcastOverlayState();
    return;
  }

  const { width: workW, height: workH } = screen.getPrimaryDisplay().workAreaSize;
  const saved = appConfig.overlayBounds || {};
  const isSimple = overlayMode === 'simple';
  const winW = isSimple ? 540 : Math.min(Math.max(saved.width || 700, 480), workW - 40);
  const winH = isSimple ? 250 : Math.min(Math.max(saved.height || 520, 360), workH - 40);
  overlayExpandedHeight = Math.max(saved.height || 520, 460);
  isOverlayCollapsed = false;

  const x = typeof saved.x === 'number' ? saved.x : Math.round((workW - winW) / 2);
  const y = typeof saved.y === 'number' ? saved.y : 26;
  const iconPath = getAssetPath(process.platform === 'win32' ? 'icon.ico' : 'icon.png');

  overlayWindow = new BrowserWindow({
    width: winW,
    height: winH,
    x,
    y,
    minWidth: 420,
    minHeight: 54,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: true,
    alwaysOnTop: Boolean(appConfig.alwaysOnTop),
    skipTaskbar: Boolean(appConfig.privacyMode),
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  overlayWindow.setContentProtection(Boolean(appConfig.privacyMode));
  overlayWindow.setOpacity(Math.min(1, Math.max(0.35, Number(appConfig.opacity) || 0.94)));
  if (appConfig.alwaysOnTop) {
    overlayWindow.setAlwaysOnTop(true, 'screen-saver');
    overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  overlayWindow.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'));

  let boundsTimer = null;
  const persistBounds = () => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      if (!overlayWindow || overlayWindow.isDestroyed()) return;
      const b = overlayWindow.getBounds();
      if (!isOverlayCollapsed && overlayMode === 'full' && b.height >= 260) {
        overlayExpandedHeight = b.height;
      }
      appConfig = saveConfig({
        ...appConfig,
        overlayBounds: { x: b.x, y: b.y, width: b.width, height: overlayExpandedHeight },
      });
    }, 350);
  };

  overlayWindow.on('move', persistBounds);
  overlayWindow.on('resize', persistBounds);
  overlayWindow.on('show', () => syncOverlayAnswerShortcut(true));
  overlayWindow.on('hide', () => syncOverlayAnswerShortcut(false));
  overlayWindow.on('closed', () => {
    syncOverlayAnswerShortcut(false);
    overlayWindow = null;
    isGhostMode = false;
    isOverlayCollapsed = false;
    streamingStt.stopAll();
    updateTrayMenu();
    broadcastOverlayState();
  });

  syncOverlayAnswerShortcut(true);
  aiService.warmUpConnection(appConfig);
  updateTrayMenu();
  broadcastOverlayState();
}

function syncOverlayAnswerShortcut(enable) {
  try {
    if (enable) {
      if (!globalShortcut.isRegistered('CommandOrControl+Q')) {
        globalShortcut.register('CommandOrControl+Q', () => sendOverlayShortcut('suggest-answer'));
      }
    } else if (globalShortcut.isRegistered('CommandOrControl+Q')) {
      globalShortcut.unregister('CommandOrControl+Q');
    }
  } catch (_) {}
}

async function captureActiveDisplayDataUrl() {
  const needTempHide =
    overlayWindow && !overlayWindow.isDestroyed() && !appConfig.privacyMode && overlayWindow.isVisible();
  const prevOpacity = appConfig.opacity ?? 0.94;
  try {
    if (needTempHide) {
      overlayWindow.setOpacity(0);
      await new Promise((r) => setTimeout(r, 80));
    }
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const { width, height } = display.size;
    const scale = display.scaleFactor || 1;
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.min(2560, Math.round(width * scale)),
        height: Math.min(1440, Math.round(height * scale)),
      },
    });
    const match = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
    if (!match) throw new Error('Tidak dapat menangkap layar.');
    const jpegBuf = match.thumbnail.toJPEG(88);
    const b64 = jpegBuf.toString('base64');
    return {
      display,
      base64: b64,
      dataUrl: `data:image/jpeg;base64,${b64}`,
      screenName: match.name,
    };
  } finally {
    if (needTempHide && overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.setOpacity(prevOpacity);
    }
  }
}

async function openScreenCropper() {
  if (cropperWindow && !cropperWindow.isDestroyed()) {
    cropperWindow.focus();
    return;
  }

  const snap = await captureActiveDisplayDataUrl();
  const { x, y, width, height } = snap.display.bounds;

  cropperWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    fullscreenable: false,
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  cropperWindow.setAlwaysOnTop(true, 'screen-saver');
  cropperWindow.setContentProtection(Boolean(appConfig.privacyMode));
  cropperWindow.loadFile(path.join(__dirname, '..', 'renderer', 'cropper.html'));
  cropperWindow.webContents.once('did-finish-load', () => {
    if (cropperWindow && !cropperWindow.isDestroyed()) {
      cropperWindow.webContents.send('cropper:init', { dataUrl: snap.dataUrl });
      cropperWindow.focus();
    }
  });
  cropperWindow.on('closed', () => {
    cropperWindow = null;
  });
}

function applyOverlayModeBounds(nextMode) {
  overlayMode = nextMode === 'simple' ? 'simple' : 'full';
  appConfig = saveConfig({ ...appConfig, overlayMode });
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  isOverlayCollapsed = false;
  const b = overlayWindow.getBounds();
  if (overlayMode === 'simple') {
    overlayWindow.setBounds({ x: b.x, y: b.y, width: 540, height: 250 }, true);
  } else {
    overlayWindow.setBounds(
      { x: b.x, y: b.y, width: Math.max(b.width, 680), height: Math.max(overlayExpandedHeight, 500) },
      true
    );
  }
  broadcastOverlayState();
}

function setPrivacyMode(enabled) {
  appConfig = saveConfig({ ...appConfig, privacyMode: Boolean(enabled) });
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.setContentProtection(Boolean(enabled));
    overlayWindow.setSkipTaskbar(Boolean(enabled));
  }
  updateTrayMenu();
  broadcastOverlayState();
  broadcastAll('config:updated', appConfig);
}

function setGhostMode(enabled) {
  isGhostMode = Boolean(enabled);
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.setIgnoreMouseEvents(isGhostMode, isGhostMode ? { forward: true } : undefined);
  }
  updateTrayMenu();
  broadcastOverlayState();
}

function toggleOverlayVisibility() {
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    createOrShowOverlayWindow({ mode: appConfig.overlayMode || 'full' });
    return;
  }
  if (overlayWindow.isVisible()) overlayWindow.hide();
  else {
    overlayWindow.showInactive();
    if (appConfig.alwaysOnTop) overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  }
  updateTrayMenu();
  broadcastOverlayState();
}

function nudgeOverlay(dx, dy) {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const b = overlayWindow.getBounds();
  overlayWindow.setPosition(b.x + dx, b.y + dy);
}

function resetOverlayPosition() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const { width: workW } = screen.getPrimaryDisplay().workAreaSize;
  const b = overlayWindow.getBounds();
  overlayWindow.setPosition(Math.round((workW - b.width) / 2), 26);
  if (!overlayWindow.isVisible()) overlayWindow.showInactive();
  if (isGhostMode) setGhostMode(false);
}

function sendOverlayShortcut(action) {
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    createOrShowOverlayWindow({ mode: appConfig.overlayMode || 'full' });
    setTimeout(() => {
      if (overlayWindow && !overlayWindow.isDestroyed()) {
        overlayWindow.webContents.send('shortcut:action', action);
      }
    }, 450);
    return;
  }
  if (!overlayWindow.isVisible()) overlayWindow.showInactive();
  overlayWindow.webContents.send('shortcut:action', action);
}

function registerShortcuts() {
  const shortcuts = [
    ['CommandOrControl+Shift+H', () => toggleOverlayVisibility()],
    ['CommandOrControl+Shift+Space', () => sendOverlayShortcut('suggest-answer')],
    ['CommandOrControl+Shift+S', () => sendOverlayShortcut('screenshot-qa')],
    ['CommandOrControl+Shift+X', () => openScreenCropper().catch(() => {})],
    ['CommandOrControl+Shift+L', () => sendOverlayShortcut('toggle-listen')],
    ['CommandOrControl+Shift+G', () => setGhostMode(!isGhostMode)],
    ['CommandOrControl+Shift+P', () => setPrivacyMode(!appConfig.privacyMode)],
    ['CommandOrControl+Shift+Up', () => nudgeOverlay(0, -32)],
    ['CommandOrControl+Shift+Down', () => nudgeOverlay(0, 32)],
    ['CommandOrControl+Shift+Left', () => nudgeOverlay(-40, 0)],
    ['CommandOrControl+Shift+Right', () => nudgeOverlay(40, 0)],
  ];
  for (const [accel, handler] of shortcuts) {
    try {
      globalShortcut.register(accel, handler);
    } catch (err) {
      console.warn(`[Shortcuts] Failed ${accel}:`, err.message);
    }
  }
}

function updateTrayMenu() {
  if (!tray) return;
  const ovVisible = Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
  const menu = Menu.buildFromTemplate([
    { label: 'AthenAI — AI Work & Meeting Assistant', enabled: false },
    { type: 'separator' },
    {
      label: 'Buka Dashboard Workspace',
      click: () => {
        if (!dashboardWindow || dashboardWindow.isDestroyed()) createDashboardWindow();
        else {
          dashboardWindow.show();
          dashboardWindow.focus();
        }
      },
    },
    {
      label: ovVisible ? 'Sembunyikan Overlay HUD (Ctrl+Shift+H)' : 'Tampilkan Overlay HUD (Ctrl+Shift+H)',
      click: () => toggleOverlayVisibility(),
    },
    {
      label: 'Crop Area Layar (Ctrl+Shift+X)',
      click: () => openScreenCropper().catch(() => {}),
    },
    {
      label: 'Privacy Shield (Ctrl+Shift+P)',
      type: 'checkbox',
      checked: Boolean(appConfig?.privacyMode),
      click: (item) => setPrivacyMode(item.checked),
    },
    {
      label: 'Ghost / Click-Through Mode (Ctrl+Shift+G)',
      type: 'checkbox',
      checked: Boolean(isGhostMode),
      click: (item) => setGhostMode(item.checked),
    },
    { type: 'separator' },
    { label: 'Reset Posisi Overlay', click: () => resetOverlayPosition() },
    { type: 'separator' },
    { label: 'Keluar AthenAI', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const trayIconPath = getAssetPath('tray-icon.png');
  const fallbackPath = getAssetPath('icon.png');
  let img = nativeImage.createEmpty();
  if (fs.existsSync(trayIconPath)) img = nativeImage.createFromPath(trayIconPath);
  else if (fs.existsSync(fallbackPath)) img = nativeImage.createFromPath(fallbackPath).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('AthenAI — AI Work & Meeting Assistant');
  tray.on('click', () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.show();
      dashboardWindow.focus();
    }
  });
  updateTrayMenu();
}

function registerIpcHandlers() {
  ipcMain.handle('app:get-initial-state', () => ({
    appVersion: app.getVersion(),
    config: appConfig,
    providers: PROVIDERS,
    modes: MODES,
    simulationTypes: SIMULATION_TYPES,
    voiceLanguages: VOICE_LANGUAGES,
    languages: LANGUAGES,
    sttLanguages: STT_LANGUAGES,
    localWhisperModels: LOCAL_WHISPER_MODELS,
    localWhisperStatus: localWhisper.getStatus(),
    defaultSampleProfile: DEFAULT_SAMPLE_PROFILE,
    defaultQuickSteerChips: DEFAULT_QUICK_STEER_CHIPS,
    questionBank: QUESTION_BANK,
    sessions: loadSessions(),
    overlayState: getOverlayStatePayload(),
  }));

  ipcMain.handle('config:save', (_event, partialConfig) => {
    appConfig = saveConfig({ ...appConfig, ...partialConfig });
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      if (partialConfig.privacyMode !== undefined) {
        overlayWindow.setContentProtection(Boolean(appConfig.privacyMode));
        overlayWindow.setSkipTaskbar(Boolean(appConfig.privacyMode));
      }
      if (partialConfig.opacity !== undefined) {
        overlayWindow.setOpacity(Math.min(1, Math.max(0.35, Number(appConfig.opacity) || 0.94)));
      }
      if (partialConfig.alwaysOnTop !== undefined) {
        overlayWindow.setAlwaysOnTop(Boolean(appConfig.alwaysOnTop), 'screen-saver');
      }
    }
    updateTrayMenu();
    broadcastOverlayState();
    broadcastAll('config:updated', appConfig);
    return appConfig;
  });

  ipcMain.handle('dashboard:minimize', () => dashboardWindow && !dashboardWindow.isDestroyed() && dashboardWindow.minimize());
  ipcMain.handle('dashboard:toggle-maximize', () => {
    if (!dashboardWindow || dashboardWindow.isDestroyed()) return false;
    if (dashboardWindow.isMaximized()) dashboardWindow.unmaximize();
    else dashboardWindow.maximize();
    return dashboardWindow.isMaximized();
  });
  ipcMain.handle('dashboard:close', () => app.quit());
  ipcMain.handle('dashboard:focus', (_event, tab) => {
    if (!dashboardWindow || dashboardWindow.isDestroyed()) createDashboardWindow();
    else {
      dashboardWindow.show();
      dashboardWindow.focus();
    }
    if (tab && dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('dashboard:navigate', tab);
    }
  });

  // Overlay controls
  ipcMain.handle('overlay:open', (_event, opts) => {
    createOrShowOverlayWindow(opts || {});
    return getOverlayStatePayload();
  });
  ipcMain.handle('overlay:close', () => {
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.close();
    return getOverlayStatePayload();
  });
  ipcMain.handle('overlay:set-mode', (_event, mode) => {
    applyOverlayModeBounds(mode);
    return getOverlayStatePayload();
  });
  ipcMain.handle('overlay:set-collapsed', (_event, collapsed) => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return false;
    isOverlayCollapsed = Boolean(collapsed);
    const b = overlayWindow.getBounds();
    if (isOverlayCollapsed) {
      if (overlayMode === 'full' && b.height >= 260) overlayExpandedHeight = b.height;
      overlayWindow.setBounds({ x: b.x, y: b.y, width: b.width, height: 54 }, true);
    } else {
      const targetH = overlayMode === 'simple' ? 250 : Math.max(overlayExpandedHeight, 480);
      overlayWindow.setBounds({ x: b.x, y: b.y, width: b.width, height: targetH }, true);
    }
    broadcastOverlayState();
    return isOverlayCollapsed;
  });
  ipcMain.handle('overlay:set-privacy', (_event, enabled) => {
    setPrivacyMode(enabled);
    return appConfig.privacyMode;
  });
  ipcMain.handle('overlay:set-ghost', (_event, enabled) => {
    setGhostMode(enabled);
    return isGhostMode;
  });
  ipcMain.handle('overlay:set-opacity', (_event, opacity) => {
    const clamped = Math.min(1, Math.max(0.35, Number(opacity) || 0.94));
    appConfig = saveConfig({ ...appConfig, opacity: clamped });
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.setOpacity(clamped);
    broadcastOverlayState();
    return clamped;
  });
  ipcMain.handle('overlay:set-always-on-top', (_event, enabled) => {
    appConfig = saveConfig({ ...appConfig, alwaysOnTop: Boolean(enabled) });
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.setAlwaysOnTop(Boolean(enabled), 'screen-saver');
    broadcastOverlayState();
    return appConfig.alwaysOnTop;
  });
  ipcMain.handle('overlay:hide', () => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.hide();
      updateTrayMenu();
      broadcastOverlayState();
    }
  });
  ipcMain.handle('overlay:reset-position', () => resetOverlayPosition());
  ipcMain.handle('app:quit', () => app.quit());

  // Region Screen Cropper
  ipcMain.handle('capture:open-cropper', async () => {
    await openScreenCropper();
    return true;
  });
  ipcMain.handle('cropper:submit', (_event, cropped) => {
    if (cropperWindow && !cropperWindow.isDestroyed()) cropperWindow.close();
    if (!overlayWindow || overlayWindow.isDestroyed()) {
      createOrShowOverlayWindow({ mode: 'full' });
      setTimeout(() => {
        if (overlayWindow && !overlayWindow.isDestroyed()) {
          overlayWindow.webContents.send('capture:cropped-result', cropped);
        }
      }, 450);
    } else {
      if (!overlayWindow.isVisible()) overlayWindow.showInactive();
      overlayWindow.webContents.send('capture:cropped-result', cropped);
    }
    return true;
  });
  ipcMain.handle('cropper:cancel', () => {
    if (cropperWindow && !cropperWindow.isDestroyed()) cropperWindow.close();
    return true;
  });

  // Sessions
  ipcMain.handle('sessions:list', () => loadSessions());
  ipcMain.handle('sessions:save', (_event, sessionObj) => {
    const updated = upsertSession(sessionObj);
    broadcastAll('sessions:updated', updated);
    return updated;
  });
  ipcMain.handle('sessions:delete', (_event, id) => {
    const updated = deleteSession(id);
    broadcastAll('sessions:updated', updated);
    return updated;
  });
  ipcMain.handle('sessions:clear', () => {
    const updated = clearSessions();
    broadcastAll('sessions:updated', updated);
    return updated;
  });

  ipcMain.handle('live:push-utterance', (_event, entry) => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.webContents.send('live:utterance', entry);
    }
    return true;
  });

  ipcMain.handle('live:push-interim', (_event, payload) => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.webContents.send('live:interim', payload);
    }
    return true;
  });

  ipcMain.handle('capture:screen', async () => {
    const snap = await captureActiveDisplayDataUrl();
    return { base64: snap.base64, dataUrl: snap.dataUrl, screenName: snap.screenName };
  });

  // AI Endpoints
  ipcMain.handle('ai:set-active-cv', (_event, cvText) => {
    activeSessionCv = String(cvText || '').trim();
    return true;
  });

  ipcMain.handle('ai:warm-up', () => {
    aiService.warmUpConnection(appConfig);
    return true;
  });

  ipcMain.handle('ai:prewarm-ask', (_event, payload) => {
    const recentSessions = appConfig.sessionMemoryEnabled ? loadSessions().slice(0, 2) : [];
    return aiService.prewarmCopilot({
      config: appConfig,
      activeCv: activeSessionCv,
      questionText: payload.questionText || '',
      prompt: payload.prompt || '',
      transcript: payload.transcript || [],
      history: payload.history || [],
      answerStyle: payload.answerStyle || appConfig.answerStyle || 'natural',
      recentSessions,
    });
  });

  ipcMain.handle('ai:cancel-prewarm', () => {
    aiService.cancelPrewarm();
    return true;
  });

  ipcMain.handle('ai:stream-ask', async (event, payload) => {
    const requestId = payload.requestId || String(Date.now());
    const sender = event.sender;
    const recentSessions = appConfig.sessionMemoryEnabled ? loadSessions().slice(0, 2) : [];
    return aiService.streamResponse({
      config: appConfig,
      activeCv: activeSessionCv,
      prompt: payload.prompt,
      questionText: payload.questionText || '',
      transcript: payload.transcript || [],
      imageBase64: payload.imageBase64 || null,
      imagesBase64: payload.imagesBase64 || [],
      history: payload.history || [],
      drawDiagram: Boolean(payload.drawDiagram),
      answerStyle: payload.answerStyle || appConfig.answerStyle || 'natural',
      includeFollowUps: Boolean(payload.includeFollowUps),
      recentSessions,
      onDelta: (delta, meta) => {
        if (!sender.isDestroyed()) sender.send('ai:stream-delta', { requestId, delta, meta });
      },
      onDone: (fullText, aborted = false, meta = null) => {
        if (!sender.isDestroyed()) sender.send('ai:stream-done', { requestId, fullText, aborted, meta });
      },
      onError: (error) => {
        if (!sender.isDestroyed()) sender.send('ai:stream-error', { requestId, error });
      },
    });
  });

  ipcMain.handle('ai:abort', () => {
    aiService.abortActive();
    aiService.cancelPrewarm();
    return true;
  });

  ipcMain.handle('ai:transcribe', async (_event, payload) =>
    aiService.transcribeAudio({
      config: appConfig,
      wavBase64: payload.wavBase64,
      languageOverride: payload.languageOverride,
      onLocalStatus: (st) => broadcastAll('local-whisper:status', st),
    })
  );

  ipcMain.handle('ai:translate', async (_event, payload) =>
    aiService.translateText({
      config: appConfig,
      text: payload.text,
      targetLanguage: payload.targetLanguage || appConfig.translateTarget || 'Bahasa Indonesia',
    })
  );

  ipcMain.handle('ai:generate-notes', async (_event, payload) => ({
    markdown: await aiService.generateMeetingNotes({
      config: appConfig,
      transcript: payload.transcript || [],
      existingNotes: payload.existingNotes || '',
    }),
  }));

  ipcMain.handle('ai:sim-turn', async (_event, payload) =>
    aiService.generateSimulationTurn({ config: appConfig, ...payload })
  );

  ipcMain.handle('ai:tts', async (_event, payload) =>
    aiService.synthesizeSpeech({ config: appConfig, ...payload })
  );

  // Gemini Live Native Audio-to-Audio Voice Studio (gemini-live-1 <1s latency)
  ipcMain.handle('live-voice:start', async (event, payload) => {
    const sender = event.sender;
    if (payload?.cvProfile) {
      activeSessionCv = String(payload.cvProfile).trim();
    }
    return geminiLiveVoice.start({
      config: appConfig,
      ...payload,
      callbacks: {
        onStatus: (d) => !sender.isDestroyed() && sender.send('live-voice:status', d),
        onAudioChunk: (d) => !sender.isDestroyed() && sender.send('live-voice:audio', d),
        onOutputTranscript: (d) => !sender.isDestroyed() && sender.send('live-voice:out-transcript', d),
        onInputTranscript: (d) => !sender.isDestroyed() && sender.send('live-voice:in-transcript', d),
        onUserTurnFinal: (d) => !sender.isDestroyed() && sender.send('live-voice:user-final', d),
        onInterrupted: (d) => !sender.isDestroyed() && sender.send('live-voice:interrupted', d),
        onTurnComplete: (d) => !sender.isDestroyed() && sender.send('live-voice:turn-complete', d),
        onError: (d) => !sender.isDestroyed() && sender.send('live-voice:error', d),
        onClose: (d) => !sender.isDestroyed() && sender.send('live-voice:close', d),
      },
    });
  });

  ipcMain.on('live-voice:audio-in', (_event, { pcm16Base64 }) => {
    geminiLiveVoice.sendPcm16k(pcm16Base64);
  });

  ipcMain.handle('live-voice:text-in', (_event, { text }) => {
    geminiLiveVoice.sendTextTurn(text);
    return true;
  });

  ipcMain.handle('live-voice:stop', () => {
    geminiLiveVoice.stop();
    activeSessionCv = '';
    return true;
  });

  ipcMain.handle('ai:scorecard', async (_event, payload) =>
    aiService.generateScorecard({ config: appConfig, session: payload.session })
  );

  ipcMain.handle('ai:test-connection', async (_event, overrideConfig) => {
    const cfg = overrideConfig ? { ...appConfig, ...overrideConfig } : appConfig;
    return aiService.testConnection(cfg);
  });

  // Streaming WebSocket STT (Gemini Live Transcribe / Deepgram Nova-3 / OpenAI Realtime)
  ipcMain.handle('stt:stream-start', (event, { sources = ['system', 'mic'] }) => {
    let provider = appConfig.sttProvider || 'auto';
    if (provider === 'auto') {
      if ((appConfig.apiKeys?.gemini || '').trim()) provider = 'gemini-live-stream';
      else if ((appConfig.apiKeys?.deepgram || '').trim()) provider = 'deepgram-stream';
      else if ((appConfig.apiKeys?.openai || '').trim()) provider = 'openai-realtime';
    }

    const apiKey =
      provider === 'gemini-live-stream'
        ? (appConfig.apiKeys?.gemini || '').trim()
        : provider === 'deepgram-stream'
          ? (appConfig.apiKeys?.deepgram || '').trim()
          : (appConfig.apiKeys?.openai || '').trim();

    const sender = event.sender;
    return streamingStt.start({
      provider,
      sources,
      apiKey,
      language: appConfig.sttLanguage || '',
      keyterms: buildVocabularyList(appConfig),
      onInterim: (data) => !sender.isDestroyed() && sender.send('stt:interim', data),
      onFinal: (data) => !sender.isDestroyed() && sender.send('stt:final', data),
      onStatus: (data) => !sender.isDestroyed() && sender.send('stt:status', data),
      onError: (data) => !sender.isDestroyed() && sender.send('stt:error', data),
    });
  });

  ipcMain.on('stt:stream-chunk', (_event, { source, pcm16Base64 }) => {
    streamingStt.pushAudio(source, pcm16Base64);
  });

  ipcMain.handle('stt:stream-stop', () => {
    streamingStt.stopAll();
    return true;
  });

  // Local Offline Whisper
  ipcMain.handle('local-whisper:preload', async (_event, modelId) => {
    const target = modelId || appConfig.localWhisperModel || 'onnx-community/whisper-base';
    await localWhisper.ensureLoaded(target, (st) => broadcastAll('local-whisper:status', st));
    return localWhisper.getStatus();
  });

  ipcMain.handle('local-whisper:status', () => localWhisper.getStatus());

  // Files & clipboard
  ipcMain.handle('file:upload-cv', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) || dashboardWindow;
    const res = await dialog.showOpenDialog(owner, {
      title: 'Upload CV / Profile (PDF, DOCX, TXT, Image)',
      properties: ['openFile'],
      filters: [
        { name: 'CV & Documents', extensions: ['pdf', 'docx', 'txt', 'md', 'png', 'jpg', 'jpeg', 'webp'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths.length) return null;
    const filePath = res.filePaths[0];
    return parseCvBuffer(path.basename(filePath), fs.readFileSync(filePath));
  });

  ipcMain.handle('file:parse-dropped-cv', async (_event, { fileName, base64 }) =>
    parseCvBuffer(fileName, Buffer.from(base64, 'base64'))
  );

  ipcMain.handle('file:export-notes', async (event, content) => {
    const owner = BrowserWindow.fromWebContents(event.sender) || dashboardWindow;
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const res = await dialog.showSaveDialog(owner, {
      title: 'Export Meeting Notes',
      defaultPath: `AthenAI-Notes-${stamp}.md`,
      filters: [
        { name: 'Markdown', extensions: ['md'] },
        { name: 'Text', extensions: ['txt'] },
      ],
    });
    if (res.canceled || !res.filePath) return { saved: false };
    fs.writeFileSync(res.filePath, content || '', 'utf8');
    return { saved: true, filePath: res.filePath };
  });

  ipcMain.handle('clipboard:write', (_event, text) => {
    clipboard.writeText(String(text || ''));
    return true;
  });

  ipcMain.handle('shell:open-external', (_event, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  // Backup & Restore (.json — API keys stripped for safety)
  ipcMain.handle('backup:export', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) || dashboardWindow;
    const stamp = new Date().toISOString().slice(0, 10);
    const res = await dialog.showSaveDialog(owner, {
      title: 'Export AthenAI Backup (Settings, CV, Chips & Meeting History)',
      defaultPath: `AthenAI-Backup-${stamp}.json`,
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { saved: false };
    const payload = createBackupPayload(appConfig, loadSessions());
    fs.writeFileSync(res.filePath, JSON.stringify(payload, null, 2), 'utf8');
    return {
      saved: true,
      filePath: res.filePath,
      sessionsCount: payload.sessions.length,
    };
  });

  ipcMain.handle('backup:import', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) || dashboardWindow;
    const res = await dialog.showOpenDialog(owner, {
      title: 'Import AthenAI Backup (.json)',
      properties: ['openFile'],
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePaths.length) return { imported: false };
    const raw = fs.readFileSync(res.filePaths[0], 'utf8');
    const parsed = JSON.parse(raw);
    const applied = applyBackupPayload(appConfig, loadSessions(), parsed);
    appConfig = applied.config;
    broadcastAll('config:updated', appConfig);
    broadcastAll('sessions:updated', applied.sessions);
    return {
      imported: true,
      sessionsCount: applied.importedSessionsCount,
      profileRestored: applied.profileRestored,
      config: appConfig,
      sessions: applied.sessions,
    };
  });

  // Lightweight GitHub Version / Update Checker
  ipcMain.handle('app:check-updates', async () => {
    const currentVersion = app.getVersion();
    const parseSemver = (v) =>
      String(v || '0.0.0')
        .replace(/^v/i, '')
        .split('-')[0]
        .split('.')
        .map((n) => parseInt(n, 10) || 0);
    const isNewer = (latest, current) => {
      const a = parseSemver(latest);
      const b = parseSemver(current);
      for (let i = 0; i < 3; i++) {
        if ((a[i] || 0) > (b[i] || 0)) return true;
        if ((a[i] || 0) < (b[i] || 0)) return false;
      }
      return false;
    };

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      // 1. Check GitHub Releases API first
      const relResp = await fetch('https://api.github.com/repos/tlr13/athenai/releases/latest', {
        signal: ctrl.signal,
        headers: { 'User-Agent': `AthenAI/${currentVersion}`, Accept: 'application/vnd.github+json' },
      });
      if (relResp.ok) {
        const rel = await relResp.json();
        const latestVersion = String(rel.tag_name || '').replace(/^v/i, '').trim() || currentVersion;
        clearTimeout(timer);
        return {
          ok: true,
          currentVersion,
          latestVersion,
          hasUpdate: isNewer(latestVersion, currentVersion),
          releaseUrl: rel.html_url || 'https://github.com/tlr13/athenai/releases',
          releaseName: rel.name || `v${latestVersion}`,
        };
      }

      // 2. Fallback: check package.json on main branch (works before first GitHub Release tag)
      const pkgResp = await fetch('https://raw.githubusercontent.com/tlr13/athenai/main/package.json', {
        signal: ctrl.signal,
        headers: { 'User-Agent': `AthenAI/${currentVersion}` },
      });
      clearTimeout(timer);
      if (pkgResp.ok) {
        const pkg = await pkgResp.json();
        const latestVersion = String(pkg.version || currentVersion).trim();
        return {
          ok: true,
          currentVersion,
          latestVersion,
          hasUpdate: isNewer(latestVersion, currentVersion),
          releaseUrl: 'https://github.com/tlr13/athenai',
          releaseName: `v${latestVersion}`,
        };
      }
      return { ok: false, currentVersion, message: 'Tidak dapat menghubungi GitHub saat ini.' };
    } catch (_) {
      clearTimeout(timer);
      return { ok: false, currentVersion, message: 'Tidak dapat memeriksa update (periksa koneksi internet).' };
    }
  });
}

async function runSmokeTest() {
  const errors = [];
  const attachErr = (win, label) => {
    win.webContents.on('console-message', (_e, level, msg, line, src) => {
      if (level >= 2) errors.push(`${label}[L${level}] ${msg} (${src}:${line})`);
    });
  };

  attachErr(dashboardWindow, 'dashboard');
  await new Promise((r) => dashboardWindow.webContents.once('did-finish-load', r));
  await new Promise((r) => setTimeout(r, 850));

  const dashProbe = await dashboardWindow.webContents.executeJavaScript(`(() => ({
    title: document.title,
    hasAthenAPI: typeof window.athenAPI === 'object',
    hasMermaid: typeof window.mermaid === 'object',
    hasJdField: Boolean(document.getElementById('txtJobDesc')),
    hasVocabField: Boolean(document.getElementById('txtCustomVocab')),
    hasMicSelect: Boolean(document.getElementById('selMicDevice')),
    hasLocalWhisperBtn: Boolean(document.getElementById('btnPreloadWhisper')),
    hasSetupWizard: Boolean(document.getElementById('onbStep1') && document.getElementById('onbStep2') && document.getElementById('onbStep3')),
    hasMicTestBtn: Boolean(document.getElementById('btnTestMicSettings')),
    hasBackupBtns: Boolean(document.getElementById('btnExportBackup') && document.getElementById('btnImportBackup')),
    hasChipsEditor: Boolean(document.getElementById('steerChipsEditorList') && document.getElementById('btnAddSteerChip')),
    hasUpdateCheck: Boolean(document.getElementById('btnCheckUpdates')),
  }))()`);

  createOrShowOverlayWindow({ mode: 'full' });
  attachErr(overlayWindow, 'overlay');
  await new Promise((r) => overlayWindow.webContents.once('did-finish-load', r));
  await new Promise((r) => setTimeout(r, 750));

  const ovProbe = await overlayWindow.webContents.executeJavaScript(`(() => ({
    title: document.title,
    hasAthenAPI: typeof window.athenAPI === 'object',
    hasMermaid: typeof window.mermaid === 'object',
    hasCropBtn: Boolean(document.getElementById('btnCropScreen')),
    hasDiagramToggle: Boolean(document.getElementById('chkDrawDiagram')),
    hasInterimStrip: Boolean(document.getElementById('interimStrip')),
    hasFontControls: Boolean(document.getElementById('btnFontDec') && document.getElementById('btnFontInc')),
    hasAutoScroll: Boolean(document.getElementById('btnAutoScroll')),
    renderedSteerChips: document.querySelectorAll('#steerChipsContainer .steer-chip').length,
  }))()`);

  console.log('SMOKE_DASHBOARD:', JSON.stringify(dashProbe));
  console.log('SMOKE_OVERLAY:', JSON.stringify(ovProbe));

  if (
    errors.length ||
    !dashProbe.hasAthenAPI ||
    !dashProbe.hasMermaid ||
    !dashProbe.hasJdField ||
    !dashProbe.hasSetupWizard ||
    !dashProbe.hasMicTestBtn ||
    !dashProbe.hasBackupBtns ||
    !dashProbe.hasChipsEditor ||
    !dashProbe.hasUpdateCheck ||
    !ovProbe.hasAthenAPI ||
    !ovProbe.hasMermaid ||
    !ovProbe.hasCropBtn ||
    !ovProbe.hasFontControls ||
    !ovProbe.hasAutoScroll ||
    ovProbe.renderedSteerChips < 2
  ) {
    console.error('SMOKE_ERRORS:', JSON.stringify(errors));
    app.exit(1);
    return;
  }
  console.log('SMOKE_ALL_9_UPGRADES_OK');
  app.exit(0);
}

if (gotLock) {
  app.on('second-instance', () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      if (dashboardWindow.isMinimized()) dashboardWindow.restore();
      dashboardWindow.show();
      dashboardWindow.focus();
    }
  });

  app.whenReady().then(() => {
    appConfig = loadConfig();
    if (!appConfig.fastModelMigrated && appConfig.models?.gemini === 'gemini-helium') {
      appConfig = saveConfig({
        ...appConfig,
        fastModelMigrated: true,
        models: { ...appConfig.models, gemini: 'gemini-3.1-flash-lite' },
      });
    }
    aiService.warmUpConnection(appConfig);
    setupDisplayMediaLoopback();
    registerIpcHandlers();
    createDashboardWindow();
    createTray();
    registerShortcuts();
    if (isSmokeTest) {
      runSmokeTest().catch((err) => {
        console.error('SMOKE_EXCEPTION:', err);
        app.exit(1);
      });
    }
  });
}

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  aiService.abortActive();
  streamingStt.stopAll();
  geminiLiveVoice.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
