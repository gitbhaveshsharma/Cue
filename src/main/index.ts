import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, safeStorage, screen, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PhoneBridge, type PhonePairing, type RemoteAction } from './services/phoneBridge';
import { EventBus } from './services/eventBus';
import { SettingsStore } from './services/settingsStore';
import { SecretStore } from './services/secretStore';
import { ChatService } from './services/chatService';
import { VoiceService } from './services/voiceService';
import { OcrService } from './services/ocrService';
import { DesktopScreenSource } from './ocr/screenSource';
import { createOcrProvider } from './ocr/ocrProvider';
import type { AppEventMap, AudioChunk, PublicAppEvent } from '../shared/voiceProtocol';
import { shortcutBindings, type AppSettings } from '../shared/settings';
import { matchesLocalShortcut, parseLocalShortcut } from './services/localShortcuts';

// Keep the installed app using the same settings and secret store as development.
app.setName('cue');
const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) app.quit();
app.on('second-instance', () => restoreOverlay());

type OverlayState = {
  visible: boolean;
  clickThrough: boolean;
  opacity: number;
  protectionRequested: boolean;
  protectionStatus: string;
  phoneEnabled: boolean;
};

let overlay: BrowserWindow | null = null;
let clickThrough = false;
let state: OverlayState = {
  visible: true,
  clickThrough: false,
  opacity: 0.9,
  protectionRequested: true,
  protectionStatus: 'Capture protection on',
  phoneEnabled: false,
};
let phoneBridge: PhoneBridge | null = null;
const eventBus = new EventBus<AppEventMap>();
let settingsStore: SettingsStore | null = null;
let secretStore: SecretStore | null = null;
let chatService: ChatService | null = null;
let voiceService: VoiceService | null = null;
let ocrService: OcrService | null = null;
let ocrShutdownComplete = false;
let rendererStartupTimer: ReturnType<typeof setTimeout> | null = null;
let shortcutWarnings: string[] = [];

function logStartupFailure(stage: string, code?: number): void {
  const entry = `${new Date().toISOString()} ${stage}${code === undefined ? '' : ' (' + code + ')'}\n`;
  void appendFile(path.join(app.getPath('userData'), 'startup.log'), entry, 'utf8').catch(() => undefined);
}

const actionMap = {
  toggleVoice: async (): Promise<void> => { await voiceService?.toggle(); },
  ocrCapture: async (): Promise<void> => { await ocrService?.captureAndRead(); },
};

function windowsBuild(): number | null {
  const match = os.release().match(/^10\.0\.(\d+)/);
  return match ? Number(match[1]) : null;
}

function publishState(): void {
  if (overlay && !overlay.isDestroyed()) {
    overlay.webContents.send('overlay:state', state);
  }
}

function setState(patch: Partial<OverlayState>): void {
  state = { ...state, ...patch };
  publishState();
}

function keepOverlayOffTaskbar(): void {
  if (overlay && !overlay.isDestroyed()) overlay.setSkipTaskbar(true);
}

function applyProtection(enabled = true): boolean {
  if (!overlay || overlay.isDestroyed()) return false;
  try {
    overlay.setContentProtection(enabled);
    const matchesRequest = overlay.isContentProtected() === enabled;
    setState({
      protectionRequested: matchesRequest && enabled,
      protectionStatus: !matchesRequest ? 'Protection change failed' : enabled ? 'Capture protection on' : 'Capture protection off',
    });
    return matchesRequest;
  } catch (error) {
    setState({
      protectionRequested: false,
      protectionStatus: `Protection error: ${error instanceof Error ? error.message : String(error)}`,
    });
    return false;
  }
}

function setClickThrough(enabled: boolean): void {
  if (!overlay || overlay.isDestroyed()) return;
  clickThrough = enabled;
  // Do not forward hover events into the overlay while clicks pass to the app below.
  overlay.setIgnoreMouseEvents(enabled);
  overlay.setFocusable(!enabled);
  keepOverlayOffTaskbar();
  setState({ clickThrough });
}

function setOpacity(value: number): void {
  if (!overlay || overlay.isDestroyed()) return;
  const opacity = Math.max(0.4, Math.min(1, value));
  overlay.setOpacity(opacity);
  setState({ opacity });
}

function deliverRemoteAction(action: RemoteAction): void {
  if (action.type === 'ocrCapture') {
    void actionMap.ocrCapture();
    return;
  }
  if (action.type === 'ocrSend') {
    ocrService?.sendCaptured(action.id, action.text);
    return;
  }
  if (action.type === 'clickThrough') {
    setClickThrough(action.enabled);
    return;
  }
  if ((action.type === 'toggleListening' || action.type === 'askAI') && voiceService) {
    if (action.type === 'toggleListening') void actionMap.toggleVoice();
    else void voiceService.askAboutRecentLines();
    return;
  }
  if (action.type === 'message' && chatService) {
    chatService.sendPhoneMessage(action.text, action.forAi);
    return;
  }
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('overlay:remote-action', action);
}

function showOverlay(): void {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.showInactive();
  keepOverlayOffTaskbar();
  setState({ visible: true });
}

function restoreOverlay(): void {
  if (!overlay || overlay.isDestroyed()) return;
  setClickThrough(false);
  showOverlay();
  overlay.focus();
}

function toggleVisibility(): void {
  if (!overlay || overlay.isDestroyed()) return;
  if (overlay.isVisible()) {
    overlay.hide();
    setState({ visible: false });
  } else {
    showOverlay();
  }
}

function createOverlay(): void {
  overlay = new BrowserWindow({
    width: 430,
    height: 520,
    minWidth: 360,
    minHeight: 400,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  
  // Set window level to stay above fullscreen applications
  overlay.setAlwaysOnTop(true, 'screen-saver');
  
  // Keep the overlay off the taskbar both at creation and after native handle setup.
  overlay.setSkipTaskbar(true);
  overlay.setMenu(null);
  overlay.setOpacity(state.opacity);

  // Set the OS capture-affinity request before the first visible frame.
  if (!applyProtection()) {
    dialog.showErrorBox(
      'Overlay protection unavailable',
      'Electron could not enable content protection for the overlay. The overlay will stay hidden.',
    );
    app.quit();
    return;
  }

  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (settingsStore) installLocalHotkeys(overlay, settingsStore.current);
  overlay.webContents.on('will-navigate', (event) => event.preventDefault());
  overlay.on('closed', () => {
    if (rendererStartupTimer) clearTimeout(rendererStartupTimer);
    rendererStartupTimer = null;
    overlay = null;
  });
  overlay.on('show', () => {
    keepOverlayOffTaskbar();
    overlay?.setAlwaysOnTop(true, 'screen-saver');
    setState({ visible: true });
  });
  overlay.on('hide', () => setState({ visible: false }));
  overlay.on('blur', () => {
    // Re-assert always on top when losing focus to stay above fullscreen apps
    if (overlay && !overlay.isDestroyed()) {
      overlay.setAlwaysOnTop(true, 'screen-saver');
    }
  });
  overlay.on('ready-to-show', () => showOverlay());

  const target = overlay;
  const showStartupFallback = (): void => {
    if (target.isDestroyed() || overlay !== target) return;
    logStartupFailure('Renderer initialization failed');
    const html = '<!doctype html><meta charset="utf-8"><body style="background:#18212c;color:#eef4f8;font:16px Segoe UI;padding:20px"><h2>Screen Helper could not load</h2><p>Click this window and press Ctrl+Shift+F10 to quit, then reinstall the latest build. Startup details are in the app data startup.log file.</p></body>';
    void target.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).then(() => {
      if (!target.isDestroyed() && overlay === target) showOverlay();
    }).catch(() => undefined);
  };
  rendererStartupTimer = setTimeout(showStartupFallback, 15000);
  target.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame) logStartupFailure('Main frame failed to load', code);
  });

  const devServer = app.isPackaged ? undefined : process.env.OVERLAY_DEV_SERVER;
  if (devServer) void overlay.loadURL(devServer);
  else void overlay.loadFile(path.join(__dirname, '../renderer/index.html'));
}

function sendAppEvent(event: PublicAppEvent): void {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('app:event', event);
}

function wireVoiceEvents(): void {
  eventBus.on('ocr:busy', (payload) => sendAppEvent({ type: 'ocr:busy', payload }));
  eventBus.on('ocr:result', (payload) => sendAppEvent({ type: 'ocr:result', payload }));
  eventBus.on('ocr:sent', (payload) => sendAppEvent({ type: 'ocr:sent', payload }));
  eventBus.on('voice:state', (payload) => sendAppEvent({ type: 'voice:state', payload }));
  eventBus.on('voice:speaking', (payload) => sendAppEvent({ type: 'voice:speaking', payload }));
  eventBus.on('voice:transcript', (payload) => sendAppEvent({ type: 'voice:transcript', payload }));
  eventBus.on('voice:notice', (payload) => sendAppEvent({ type: 'voice:notice', payload }));
  eventBus.on('chat:message', (payload) => sendAppEvent({ type: 'chat:message', payload }));
  eventBus.on('chat:delta', (payload) => sendAppEvent({ type: 'chat:delta', payload }));
  eventBus.on('chat:quota', (payload) => sendAppEvent({ type: 'chat:quota', payload }));
  eventBus.on('chat:reuse', (payload) => sendAppEvent({ type: 'chat:reuse', payload }));
  eventBus.on('voice:capture-start', (captureSettings) => {
    const target = overlay;
    if (!target || target.isDestroyed()) {
      voiceService?.captureFailed('CaptureError');
      return;
    }
    const serializedSettings = JSON.stringify(captureSettings);
    const script = `(() => { const start = window.__overlayVoiceStart; if (typeof start !== 'function') return false; start(${serializedSettings}); return true; })()`;
    void target.webContents.executeJavaScript(script, true).then((started) => {
      if (started !== true) voiceService?.captureFailed('CaptureError');
    }).catch(() => voiceService?.captureFailed('CaptureError'));
  });
  eventBus.on('voice:capture-stop', (payload) => {
    if (overlay && !overlay.isDestroyed()) {
      void overlay.webContents.executeJavaScript('window.__overlayVoiceStop?.()').catch(() => undefined);
    }
  });
}

function canCaptureSystemAudio(): boolean {
  const source = voiceService?.state.source;
  return Boolean(voiceService?.state.state === 'listening' && (source === 'system' || source === 'both'));
}

function canCaptureMicrophone(): boolean {
  const source = voiceService?.state.source;
  return Boolean(voiceService?.state.state === 'listening' && (source === 'mic' || source === 'both'));
}

function installMediaHandlers(): void {
  const appSession = session.defaultSession;
  appSession.setPermissionCheckHandler((contents, permission) => {
    if (!overlay || contents !== overlay.webContents) return false;
    if (permission === 'media') return canCaptureMicrophone();
    if (permission === 'display-capture') return canCaptureSystemAudio();
    return false;
  });
  appSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!overlay || contents !== overlay.webContents) {
      callback(false);
      return;
    }
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes ?? [] : [];
    if (permission === 'media') {
      // Microphone audio only; camera and every unrelated permission stay denied.
      callback(canCaptureMicrophone() && mediaTypes.includes('audio') && !mediaTypes.includes('video'));
      return;
    }
    if (permission === 'display-capture') {
      // This is the narrow screen-audio authorization used by the loopback handler below.
      callback(canCaptureSystemAudio() && mediaTypes.includes('audio') && mediaTypes.includes('video'));
      return;
    }
    callback(false);
  });
  appSession.setDisplayMediaRequestHandler((request, callback) => {
    if (!overlay || !voiceService || request.frame !== overlay.webContents.mainFrame || !canCaptureSystemAudio() || !request.audioRequested || !request.videoRequested) {
      callback(null);
      return;
    }
    void desktopCapturer.getSources({ types: ['screen'], fetchWindowIcons: false }).then((sources) => {
      const primaryId = String(screen.getPrimaryDisplay().id);
      const source = sources.find((candidate) => candidate.display_id === primaryId) ?? sources[0];
      if (!source) {
        callback(null);
        voiceService?.captureFailed('NotFoundError');
        return;
      }
      callback({ video: source, audio: 'loopback' });
    }).catch(() => {
      callback(null);
      voiceService?.captureFailed('NotFoundError');
    });
  });
}

function installLocalHotkeys(target: BrowserWindow, settings: AppSettings): void {
  const actions = {
    clickThrough: () => setClickThrough(!clickThrough),
    hide: toggleVisibility,
    quit: () => app.quit(),
    voice: () => { void actionMap.toggleVoice(); },
    ocr: () => { void actionMap.ocrCapture(); },
  };
  const configured = shortcutBindings(settings);
  shortcutWarnings = [];
  const used = new Set<string>();
  const bindings = (Object.keys(actions) as Array<keyof typeof actions>).flatMap((name) => {
    if (!configured[name].trim()) return [];
    const binding = parseLocalShortcut(configured[name]);
    if (!binding) { shortcutWarnings.push('Invalid focused shortcut: ' + name); return []; }
    const signature = JSON.stringify(binding);
    if (used.has(signature)) { shortcutWarnings.push('Duplicate focused shortcut: ' + name); return []; }
    used.add(signature);
    return [{ binding, action: actions[name] }];
  });
  target.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isComposing || !target.isFocused()) return;
    const match = bindings.find(({ binding }) => matchesLocalShortcut(binding, input));
    if (!match) return;
    event.preventDefault();
    if (!input.isAutoRepeat) match.action();
  });
}

function isTrustedOverlaySender(event: Electron.IpcMainInvokeEvent): boolean {
  return Boolean(overlay && event.sender === overlay.webContents);
}

function isTrustedOverlayEvent(event: Electron.IpcMainEvent): boolean {
  return Boolean(overlay && event.sender === overlay.webContents);
}

function isRendererSegment(value: unknown): value is import('../shared/voiceProtocol').RendererSegment {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.id === 'string'
    && typeof candidate.speaker === 'string' && (candidate.speaker === 'them' || candidate.speaker === 'me')
    && typeof candidate.startedAt === 'string'
    && typeof candidate.endedAt === 'string'
    && typeof candidate.reason === 'string'
    && (candidate.data instanceof Uint8Array || candidate.data instanceof ArrayBuffer)
    && typeof candidate.mime === 'string';
}

ipcMain.handle('overlay:get-state', (event) => {
  if (!isTrustedOverlaySender(event)) throw new Error('Untrusted IPC sender');
  return state;
});

ipcMain.handle('shortcuts:get', (event) => {
  if (!isTrustedOverlaySender(event) || !settingsStore) throw new Error('Untrusted IPC sender');
  return shortcutBindings(settingsStore.current);
});

ipcMain.handle('overlay:set-click-through', (event, enabled: unknown) => {
  if (!isTrustedOverlaySender(event) || typeof enabled !== 'boolean') {
    throw new Error('Invalid click-through request');
  }
  setClickThrough(enabled);
  return state;
});

ipcMain.handle('overlay:set-protection', (event, enabled: unknown) => {
  if (!isTrustedOverlaySender(event) || typeof enabled !== 'boolean') {
    throw new Error('Invalid capture-protection request');
  }
  applyProtection(enabled);
  return state;
});

ipcMain.handle('overlay:set-opacity', (event, value: unknown) => {
  if (!isTrustedOverlaySender(event) || typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('Invalid opacity request');
  }
  setOpacity(value);
  return state;
});

ipcMain.handle('phone:start', async (event): Promise<PhonePairing> => {
  if (!isTrustedOverlaySender(event)) throw new Error('Untrusted IPC sender');
  if (!phoneBridge && voiceService) phoneBridge = new PhoneBridge(
    deliverRemoteAction,
    () => clickThrough,
    () => voiceService?.state ?? { state: 'idle', source: 'system', speaking: false },
    () => voiceService?.transcriptSnapshot ?? [],
    () => chatService?.messageSnapshot ?? [],
    () => chatService?.isConfigured() ?? Promise.resolve(false),
    () => ocrService?.snapshot ?? { busy: false, result: null, notice: 'OCR is unavailable.' },
    () => chatService?.chatFocus ?? null,
    async () => {
      if (!settingsStore || !secretStore) return [];
      const settings = settingsStore.current;
      const keys = [
        { name: settings.voice.apiKeyName, label: 'Voice (ElevenLabs/STT)', value: '' },
        { name: settings.chat.apiKeyName, label: 'Chat (Groq/LLM)', value: '' },
      ];
      for (const key of keys) {
        try {
          const stored = await secretStore.get(key.name);
          if (stored) key.value = '••••••••';
        } catch { /* key not set */ }
      }
      return keys;
    },
    async (name: string, value: string) => {
      if (!secretStore) return { success: false, error: 'Secret store unavailable' };
      try {
        await secretStore.set(name, value);
        return { success: true };
      } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Save failed' };
      }
    },
    async (name: string, value: string) => {
      if (!settingsStore) return { valid: false, error: 'Settings unavailable' };
      try {
        const settings = settingsStore.current;
        if (name === settings.voice.apiKeyName) {
          const testAudio = new Uint8Array(100);
          const form = new FormData();
          form.append('file', new Blob([testAudio], { type: 'audio/webm' }), 'test.webm');
          form.append('model', settings.voice.model);
          const endpoint = settings.voice.provider === 'elevenlabs'
            ? new URL('v1/speech-to-text', settings.voice.baseUrl).toString()
            : new URL('audio/transcriptions', settings.voice.baseUrl).toString();
          const headers = settings.voice.provider === 'elevenlabs'
            ? { 'xi-api-key': value }
            : { 'Authorization': `Bearer ${value}` };
          const response = await fetch(endpoint, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(10000) });
          if (response.status === 401 || response.status === 403) return { valid: false, error: 'Invalid API key' };
          if (response.status === 402) return { valid: false, error: 'Insufficient credits' };
          return { valid: true };
        }
        if (name === settings.chat.apiKeyName) {
          const endpoint = new URL('chat/completions', settings.chat.baseUrl).toString();
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${value}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: settings.chat.model, messages: [{ role: 'user', content: 'test' }], max_completion_tokens: 1, stream: false }),
            signal: AbortSignal.timeout(10000),
          });
          if (response.status === 401 || response.status === 403) return { valid: false, error: 'Invalid API key' };
          if (response.status === 402) return { valid: false, error: 'Insufficient credits' };
          return { valid: true };
        }
        return { valid: false, error: 'Unknown key type' };
      } catch (error) {
        return { valid: false, error: error instanceof Error ? error.message : 'Verification failed' };
      }
    },
    () => chatService?.latestQuota ?? null,
  );
  if (!phoneBridge) throw new Error('Voice services are not ready for phone pairing.');
  try {
    const pairing = await phoneBridge.start();
    setState({ phoneEnabled: true });
    return pairing;
  } catch (error) {
    setState({ phoneEnabled: false });
    throw error;
  }
});

ipcMain.handle('phone:stop', async (event) => {
  if (!isTrustedOverlaySender(event)) throw new Error('Untrusted IPC sender');
  await phoneBridge?.stop();
  setState({ phoneEnabled: false });
});

ipcMain.on('overlay:hide', (event) => {
  if (!isTrustedOverlayEvent(event) || !overlay) return;
  overlay.hide();
});

ipcMain.on('overlay:quit', (event) => {
  if (isTrustedOverlayEvent(event)) app.quit();
});

ipcMain.handle('voice:toggle', async (event) => {
  if (!isTrustedOverlaySender(event)) throw new Error('Untrusted IPC sender');
  await actionMap.toggleVoice();
  return voiceService?.state ?? { listening: false, source: 'system' as const };
});

ipcMain.handle('voice:get-state', (event) => {
  if (!isTrustedOverlaySender(event)) throw new Error('Untrusted IPC sender');
  return voiceService?.state ?? { listening: false, source: 'system' as const };
});

ipcMain.handle('voice:get-ui-settings', (event) => {
  if (!isTrustedOverlaySender(event) || !settingsStore) throw new Error('Untrusted IPC sender');
  const { source, autoSend, askLastLines, toggleHotkey, persistTranscripts, maxTranscriptLines, autoSendOnStop } = settingsStore.current.voice;
  return { source, autoSend, askLastLines, toggleHotkey, persistTranscripts, maxTranscriptLines, autoSendOnStop };
});

ipcMain.handle('voice:ask-recent', async (event) => {
  if (!isTrustedOverlaySender(event) || !voiceService) throw new Error('Untrusted IPC sender');
  await voiceService.askAboutRecentLines();
});

ipcMain.handle('ocr:capture', async (event) => {
  if (!isTrustedOverlaySender(event)) throw new Error('Untrusted IPC sender');
  await actionMap.ocrCapture();
});

ipcMain.on('ocr:ready', (event) => {
  if (!isTrustedOverlayEvent(event)) return;
  if (rendererStartupTimer) clearTimeout(rendererStartupTimer);
  rendererStartupTimer = null;
  ocrService?.announceProvider();
  for (const text of shortcutWarnings.splice(0)) {
    eventBus.emit('voice:notice', { id: randomUUID(), text, kind: 'warning', dismissible: true });
  }
});

ipcMain.handle('ocr:send', (event, id: unknown, text: unknown) => {
  if (!isTrustedOverlaySender(event) || typeof id !== 'string' || typeof text !== 'string' || text.length > 50000) {
    throw new Error('Invalid OCR text');
  }
  return ocrService?.sendCaptured(id, text) ?? false;
});

ipcMain.handle('voice:dismiss-consent', async (event) => {
  if (!isTrustedOverlaySender(event) || !voiceService) throw new Error('Untrusted IPC sender');
  await voiceService.dismissConsentReminder();
});

ipcMain.on('voice:segment', (event, payload: unknown) => {
  if (!isTrustedOverlayEvent(event) || !voiceService || !isRendererSegment(payload)) return;
  const audio = payload.data instanceof ArrayBuffer ? new Uint8Array(payload.data) : payload.data;
  voiceService.enqueueSegment({ ...payload, audio });
});

ipcMain.on('voice:speaking', (event, speaking: unknown) => {
  if (!isTrustedOverlayEvent(event) || typeof speaking !== 'boolean') return;
  voiceService?.setSpeaking(speaking);
});

ipcMain.on('voice:flush-complete', (event) => {
  if (!isTrustedOverlayEvent(event)) return;
  voiceService?.flushComplete();
});

ipcMain.on('voice:audio-chunk', (event, payload: unknown) => {
  // Legacy chunk handler kept for compatibility; VAD segments use voice:segment.
  if (!isTrustedOverlayEvent(event)) return;
});

ipcMain.on('voice:capture-error', (event, name: unknown) => {
  if (!isTrustedOverlayEvent(event) || typeof name !== 'string' || name.length > 50) return;
  voiceService?.captureFailed(name);
});

ipcMain.on('voice:capture-notice', (event, text: unknown) => {
  if (!isTrustedOverlayEvent(event) || typeof text !== 'string' || text.length > 300) return;
  eventBus.emit('voice:notice', { id: randomUUID(), text, kind: 'warning', dismissible: true });
});

ipcMain.on('chat:send', (event, text: unknown) => {
  if (!isTrustedOverlayEvent(event) || typeof text !== 'string' || text.length > 5000) return;
  chatService?.sendUserMessage(text);
});

ipcMain.handle('chat:get-quota', (event) => {
  if (!isTrustedOverlaySender(event)) throw new Error('Untrusted IPC sender');
  return chatService?.latestQuota ?? null;
});

app.whenReady().then(async () => {
  if (!hasInstanceLock) return;
  if (process.platform !== 'win32') {
    dialog.showErrorBox('Windows required', 'This starter currently supports Windows only.');
    app.quit();
    return;
  }

  const build = windowsBuild();
  if (build === null || build < 19041) {
    dialog.showErrorBox(
      'Windows version not supported',
      'Capture exclusion requires Windows 10 version 2004 (build 19041) or later. The overlay was not opened.',
    );
    app.quit();
    return;
  }

  settingsStore = new SettingsStore();
  const settings = await settingsStore.load();
  secretStore = new SecretStore();

  // Register API key management handlers after stores are initialized
  ipcMain.handle('settings:get-api-keys', async (event) => {
    if (!isTrustedOverlaySender(event) || !secretStore || !settingsStore) throw new Error('Untrusted IPC sender');
    const settings = settingsStore.current;
    const keys = [
      { name: settings.voice.apiKeyName, label: 'Voice (ElevenLabs/STT)', value: '' },
      { name: settings.chat.apiKeyName, label: 'Chat (Groq/LLM)', value: '' },
    ];
    for (const key of keys) {
      try {
        const stored = await secretStore.get(key.name);
        if (stored) key.value = '••••••••';
      } catch { /* key not set */ }
    }
    return keys;
  });

  ipcMain.handle('settings:save-api-key', async (event, name: unknown, value: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof name !== 'string' || typeof value !== 'string') {
      throw new Error('Invalid API key data');
    }
    if (!secretStore) throw new Error('Secret store unavailable');
    try {
      await secretStore.set(name, value);
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Save failed' };
    }
  });

  ipcMain.handle('settings:verify-api-key', async (event, name: unknown, value: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof name !== 'string' || typeof value !== 'string') {
      throw new Error('Invalid API key data');
    }
    if (!settingsStore) throw new Error('Settings unavailable');
    
    try {
      const settings = settingsStore.current;
      
      // Verify based on key name
      if (name === settings.voice.apiKeyName) {
        // Test STT endpoint
        const testAudio = new Uint8Array(100); // Minimal audio data
        const form = new FormData();
        form.append('file', new Blob([testAudio], { type: 'audio/webm' }), 'test.webm');
        form.append('model', settings.voice.model);
        
        const endpoint = settings.voice.provider === 'elevenlabs'
          ? new URL('v1/speech-to-text', settings.voice.baseUrl).toString()
          : new URL('audio/transcriptions', settings.voice.baseUrl).toString();
        
        const headers = settings.voice.provider === 'elevenlabs'
          ? { 'xi-api-key': value }
          : { 'Authorization': `Bearer ${value}` };
        
        const response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: form,
          signal: AbortSignal.timeout(10000),
        });
        
        if (response.status === 401 || response.status === 403) {
          return { valid: false, error: 'Invalid API key' };
        }
        if (response.status === 402) {
          return { valid: false, error: 'Insufficient credits' };
        }
        // Any other error (like invalid audio) means the key itself is valid
        return { valid: true };
      }
      
      if (name === settings.chat.apiKeyName) {
        // Test chat endpoint
        const endpoint = new URL('chat/completions', settings.chat.baseUrl).toString();
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${value}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: settings.chat.model,
            messages: [{ role: 'user', content: 'test' }],
            max_completion_tokens: 1,
            stream: false,
          }),
          signal: AbortSignal.timeout(10000),
        });
        
        if (response.status === 401 || response.status === 403) {
          return { valid: false, error: 'Invalid API key' };
        }
        if (response.status === 402) {
          return { valid: false, error: 'Insufficient credits' };
        }
        return { valid: true };
      }
      
      return { valid: false, error: 'Unknown key type' };
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Verification failed' };
    }
  });

  if (process.argv.includes('--seed-groq-key')) {
    if (!process.env.GROQ_API_KEY || !await safeStorage.isAsyncEncryptionAvailable()) {
      app.exit(1);
      return;
    }
    try {
      await secretStore.get('GROQ_API_KEY');
      app.exit(0);
    } catch {
      app.exit(1);
    }
    return;
  }
  if (settings.chat.apiKeyName && process.env[settings.chat.apiKeyName]) {
    await secretStore.get(settings.chat.apiKeyName).catch(() => null);
  }
  chatService = new ChatService(settings.chat, secretStore, eventBus);
  voiceService = new VoiceService(settingsStore, secretStore, eventBus, chatService, app.getPath('userData'));
  ocrService = new OcrService(
    settings.ocr,
    new DesktopScreenSource(settings.ocr.display),
    createOcrProvider(settings, secretStore, path.join(app.getPath('userData'), 'tesseract-cache')),
    chatService,
    eventBus,
    () => Boolean(overlay && !overlay.isDestroyed() && state.protectionRequested && overlay.isContentProtected()),
  );
  wireVoiceEvents();
  installMediaHandlers();
  createOverlay();
  if (settingsStore.loadWarning) {
    overlay?.webContents.once('did-finish-load', () => {
      if (settingsStore?.loadWarning) eventBus.emit('voice:notice', { id: randomUUID(), text: settingsStore.loadWarning, kind: 'warning', dismissible: true });
    });
  }
});

app.on('will-quit', () => {
  voiceService?.stop();
  void phoneBridge?.stop();
});

app.on('before-quit', (event) => {
  if (ocrShutdownComplete || !ocrService) return;
  event.preventDefault();
  ocrShutdownComplete = true;
  // Bound shutdown even if the OCR worker is still initializing.
  void Promise.race([
    ocrService.dispose(),
    new Promise<void>((resolve) => setTimeout(resolve, 2000)),
  ]).finally(() => app.quit());
});
app.on('activate', () => {
  if (!overlay) createOverlay();
  else showOverlay();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
