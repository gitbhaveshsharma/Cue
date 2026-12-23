import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, safeStorage, screen, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PhoneBridge, type PhonePairing, type RemoteAction } from './services/phoneBridge';
import { EventBus } from './services/eventBus';
import { SettingsStore } from './services/settingsStore';
import { SecretStore } from './services/secretStore';
import { ChatService } from './services/chatService';
import { InterviewQaStore } from './services/interviewQaStore';
import { VoiceService } from './services/voiceService';
import { OcrService } from './services/ocrService';
import { DesktopScreenSource } from './ocr/screenSource';
import { createOcrProvider } from './ocr/ocrProvider';
import type { AppEventMap, AudioChunk, PublicAppEvent } from '../shared/voiceProtocol';
import { shortcutBindings, type AppSettings } from '../shared/settings';
import { llmPresets, sttPresets } from '../shared/providerPresets';
import { matchesLocalShortcut, parseLocalShortcut } from './services/localShortcuts';
import { SessionContextProvider } from './context/sessionContextProvider';
import { validateContextText, normalizeWhitespace, countWords } from './context/wordCounter';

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
let interviewQaStore: InterviewQaStore | null = null;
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
    ocrService?.sendCaptured(action.id, action.text, action.includeTranscript);
    return;
  }
  if (action.type === 'clearVoiceHistory') { voiceService?.clearHistory(); return; }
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
    focusable: false,  // Never takes OS focus - overlay stays non-activating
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
  eventBus.on('voice:history-cleared', (payload) => sendAppEvent({ type: 'voice:history-cleared', payload }));
  eventBus.on('voice:live-caption', (payload) => sendAppEvent({ type: 'voice:live-caption', payload }));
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
    () => voiceService?.liveCaptionSnapshot ?? [],
    () => chatService?.messageSnapshot ?? [],
    () => chatService?.isConfigured() ?? Promise.resolve(false),
    () => ocrService?.snapshot ?? { busy: false, result: null, notice: 'OCR is unavailable.' },
    () => chatService?.chatFocus ?? null,
    async () => {
      if (!settingsStore || !secretStore) return [];
      const settings = settingsStore.current;
      const sttProfile = settings.stt.profiles.find((p) => p.id === settings.stt.activeProfileId) ?? settings.stt.profiles[0];
      const llmProfile = settings.llm.profiles.find((p) => p.id === settings.llm.activeProfileId) ?? settings.llm.profiles[0];
      const keys = [];
      if (sttProfile) keys.push({ name: sttProfile.apiKeyName, label: `STT (${sttProfile.name})`, value: '' });
      if (llmProfile) keys.push({ name: llmProfile.apiKeyName, label: `LLM (${llmProfile.name})`, value: '' });
      const assemblyAiKey = keys.find((key) => key.name === 'ASSEMBLYAI_API_KEY');
      if (assemblyAiKey) assemblyAiKey.label = `${assemblyAiKey.label} / Live captions`;
      else keys.push({ name: 'ASSEMBLYAI_API_KEY', label: 'AssemblyAI (Live captions)', value: '' });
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
        const sttProfile = settings.stt.profiles.find((p) => p.apiKeyName === name);
        const llmProfile = settings.llm.profiles.find((p) => p.apiKeyName === name);

        if (name === 'ASSEMBLYAI_API_KEY') {
          const response = await fetch('https://api.assemblyai.com/v2/transcript?limit=1', {
            headers: { Authorization: value },
            signal: AbortSignal.timeout(10000),
          });
          if (response.status === 401 || response.status === 403) return { valid: false, error: 'Invalid API key' };
          return { valid: response.ok, ...(response.ok ? {} : { error: `AssemblyAI verification failed (HTTP ${response.status})` }) };
        }

        if (sttProfile) {
          const testAudio = new Uint8Array(100);
          const form = new FormData();
          form.append('file', new Blob([testAudio], { type: 'audio/webm' }), 'test.webm');
          form.append('model', sttProfile.model);
          const endpoint = sttProfile.kind === 'elevenlabs'
            ? new URL('v1/speech-to-text', sttProfile.baseUrl).toString()
            : new URL('audio/transcriptions', sttProfile.baseUrl).toString();
          const headers = sttProfile.kind === 'elevenlabs'
            ? { 'xi-api-key': value }
            : { 'Authorization': `Bearer ${value}` };
          const response = await fetch(endpoint, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(10000) });
          if (response.status === 401 || response.status === 403) return { valid: false, error: 'Invalid API key' };
          if (response.status === 402) return { valid: false, error: 'Insufficient credits' };
          return { valid: true };
        }
        if (llmProfile) {
          const endpoint = new URL('chat/completions', llmProfile.baseUrl).toString();
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${value}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: llmProfile.model, messages: [{ role: 'user', content: 'test' }], max_completion_tokens: 1, stream: false }),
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
    {
      getProviderPresets: async () => ({
        llm: llmPresets.map((preset) => ({
          name: preset.name, model: preset.model, notes: preset.notes,
          requiresApiKey: Boolean(preset.suggestedApiKeyName),
        })),
        stt: sttPresets.map((preset) => ({
          name: preset.name, model: preset.model, notes: preset.notes,
          requiresApiKey: Boolean(preset.suggestedApiKeyName),
        })),
      }),
      addLlmProvider: async (presetName, apiKey) => {
        if (!settingsStore || !secretStore) return { success: false, error: 'Stores unavailable' };
        const preset = llmPresets.find((candidate) => candidate.name === presetName);
        if (!preset) return { success: false, error: 'Provider preset not found' };
        const llm = settingsStore.current.llm;
        if (llm.profiles.length >= llm.maxProfiles) return { success: false, error: `Maximum ${llm.maxProfiles} providers allowed` };
        if (preset.suggestedApiKeyName && !apiKey.trim()) return { success: false, error: 'API key is required for this provider' };
        const apiKeyName = preset.suggestedApiKeyName || `${presetName.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`;
        try {
          if (apiKey.trim()) await secretStore.set(apiKeyName, apiKey.trim());
          const profileId = `profile-${randomUUID()}`;
          llm.profiles.push({
            id: profileId, name: preset.name, kind: preset.kind, baseUrl: preset.baseUrl, model: preset.model,
            apiKeyName, maxOutputTokens: preset.maxOutputTokens, temperature: preset.temperature,
            ...(preset.reasoningEffort ? { reasoningEffort: preset.reasoningEffort } : {}),
            maxHistoryMessages: preset.maxHistoryMessages, maxInputChars: preset.maxInputChars,
            supportsVision: preset.supportsVision, trainsOnData: preset.trainsOnData,
            allowDocuments: preset.allowDocuments, allowTranscript: preset.allowTranscript,
            allowSessionContext: preset.allowSessionContext, enabledForFailover: preset.enabledForFailover,
            notes: preset.notes,
          });
          await settingsStore.persist();
          return { success: true };
        } catch (error) {
          return { success: false, error: error instanceof Error ? error.message : 'Could not add provider' };
        }
      },
      addSttProvider: async (presetName, apiKey) => {
        if (!settingsStore || !secretStore) return { success: false, error: 'Stores unavailable' };
        const preset = sttPresets.find((candidate) => candidate.name === presetName);
        if (!preset) return { success: false, error: 'Provider preset not found' };
        const stt = settingsStore.current.stt;
        if (stt.profiles.length >= 8) return { success: false, error: 'Maximum 8 transcription providers allowed' };
        if (preset.suggestedApiKeyName && !apiKey.trim()) return { success: false, error: 'API key is required for this provider' };
        const apiKeyName = preset.suggestedApiKeyName || `${presetName.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`;
        try {
          if (apiKey.trim()) await secretStore.set(apiKeyName, apiKey.trim());
          stt.profiles.push({
            id: `stt-profile-${randomUUID()}`, name: preset.name, kind: preset.kind,
            baseUrl: preset.baseUrl, model: preset.model, apiKeyName,
            language: preset.language, notes: preset.notes,
          });
          await settingsStore.persist();
          return { success: true };
        } catch (error) {
          return { success: false, error: error instanceof Error ? error.message : 'Could not add provider' };
        }
      },
      getLlmProviders: async () => {
        const llm = settingsStore?.current.llm;
        return llm?.profiles.map((profile) => ({
          id: profile.id, name: profile.name, model: profile.model, active: profile.id === llm.activeProfileId,
        })) ?? [];
      },
      getSttProviders: async () => {
        const stt = settingsStore?.current.stt;
        return stt?.profiles.map((profile) => ({
          id: profile.id, name: profile.name, model: profile.model, active: profile.id === stt.activeProfileId,
        })) ?? [];
      },
      switchLlmProvider: async (profileId) => {
        const llm = settingsStore?.current.llm;
        if (!llm || !llm.profiles.some((profile) => profile.id === profileId)) return { success: false, error: 'Profile not found' };
        llm.activeProfileId = profileId;
        await settingsStore?.persist();
        chatService?.switchProfile(profileId);
        return { success: true };
      },
      switchSttProvider: async (profileId) => {
        const stt = settingsStore?.current.stt;
        if (!stt || !stt.profiles.some((profile) => profile.id === profileId)) return { success: false, error: 'Profile not found' };
        stt.activeProfileId = profileId;
        await settingsStore?.persist();
        return { success: true };
      },
      getVoiceSettings: async () => {
        const live = settingsStore?.current.voice.liveCaptions;
        return { enabled: live?.enabled ?? false, provider: live?.provider ?? 'none' };
      },
      saveVoiceSettings: async (enabled, provider) => {
        if (!settingsStore || !['sherpa-onnx', 'assemblyai', 'none'].includes(provider)) return { success: false, error: 'Invalid streaming provider' };
        settingsStore.current.voice.liveCaptions.enabled = enabled;
        settingsStore.current.voice.liveCaptions.provider = provider as 'sherpa-onnx' | 'assemblyai' | 'none';
        await settingsStore.persist();
        await voiceService?.applyLiveCaptionSettings();
        return { success: true };
      },
      getContext: async () => ({
        enabled: settingsStore?.current.context.enabled ?? false,
        text: settingsStore?.current.context.text ?? '',
      }),
      getInterviewQaInfo: () => interviewQaStore?.getInfo() ?? { count: 0, reviewCount: 0, categories: [], sourceFiles: [], updatedAt: null },
      importInterviewQa: (fileName, jsonText) => interviewQaStore
        ? interviewQaStore.importJson(fileName, jsonText)
        : Promise.resolve({ success: false, error: 'Interview Q&A storage is unavailable.' }),
      saveContext: async (text) => {
        if (!settingsStore) return { success: false, error: 'Settings unavailable' };
        const context = settingsStore.current.context;
        const normalized = normalizeWhitespace(text);
        const error = validateContextText(normalized, context.minWords, context.maxWords, context.maxChars);
        if (error) return { success: false, error };
        context.text = normalized;
        await settingsStore.persist();
        chatService?.refreshSystemPrompt();
        return { success: true };
      },
    },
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
  const { enabled, provider } = settingsStore.current.voice.liveCaptions;
  return { source, autoSend, askLastLines, toggleHotkey, persistTranscripts, maxTranscriptLines, autoSendOnStop, liveCaptions: { enabled, provider } };
});

ipcMain.handle('voice:save-live-captions', async (event, enabled: unknown, provider: unknown) => {
  if (!isTrustedOverlaySender(event) || !settingsStore || typeof enabled !== 'boolean'
    || typeof provider !== 'string' || !['sherpa-onnx', 'assemblyai', 'none'].includes(provider)) {
    return { success: false, error: 'Invalid live caption settings' };
  }
  await settingsStore.updateVoice({
    liveCaptions: { ...settingsStore.current.voice.liveCaptions, enabled, provider: provider as 'sherpa-onnx' | 'assemblyai' | 'none' },
  });
  await voiceService?.applyLiveCaptionSettings();
  return { success: true };
});

ipcMain.handle('voice:ask-recent', async (event) => {
  if (!isTrustedOverlaySender(event) || !voiceService) throw new Error('Untrusted IPC sender');
  await voiceService.askAboutRecentLines();
});

ipcMain.handle('voice:clear-history', (event) => {
  if (!isTrustedOverlaySender(event) || !voiceService) throw new Error('Untrusted IPC sender');
  voiceService.clearHistory();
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

ipcMain.handle('ocr:send', (event, id: unknown, text: unknown, includeTranscript: unknown) => {
  if (!isTrustedOverlaySender(event) || typeof id !== 'string' || typeof text !== 'string' || text.length > 50000) {
    throw new Error('Invalid OCR text');
  }
  return ocrService?.sendCaptured(id, text, includeTranscript === true) ?? false;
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

ipcMain.on('voice:streaming-audio', (event, payload: unknown) => {
  if (!isTrustedOverlayEvent(event) || !voiceService) return;
  if (typeof payload === 'object' && payload !== null && 'samples' in payload && 'sampleRate' in payload) {
    const { samples, sampleRate } = payload as { samples: unknown; sampleRate: unknown };
    if (samples instanceof Float32Array && typeof sampleRate === 'number') {
      voiceService.feedStreamingAudio(samples, sampleRate);
    }
  }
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

ipcMain.handle('interview-qa:get', (event) => {
  if (!isTrustedOverlaySender(event)) throw new Error('Untrusted IPC sender');
  return interviewQaStore?.getInfo() ?? { count: 0, reviewCount: 0, categories: [], sourceFiles: [], updatedAt: null };
});

ipcMain.handle('interview-qa:import', async (event) => {
  if (!isTrustedOverlaySender(event) || !interviewQaStore) throw new Error('Untrusted IPC sender');
  const selected = await dialog.showOpenDialog({
    title: 'Import interview Q&A JSON',
    properties: ['openFile'],
    filters: [{ name: 'JSON files', extensions: ['json'] }],
  });
  if (selected.canceled || selected.filePaths.length === 0) return { success: false, error: 'Import canceled.' };
  const filePath = selected.filePaths[0];
  try {
    const jsonText = await readFile(filePath, 'utf8');
    return await interviewQaStore.importJson(path.basename(filePath), jsonText);
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Could not read the selected file.' };
  }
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
    const sttProfile = settings.stt.profiles.find((p) => p.id === settings.stt.activeProfileId) ?? settings.stt.profiles[0];
    const llmProfile = settings.llm.profiles.find((p) => p.id === settings.llm.activeProfileId) ?? settings.llm.profiles[0];
    const keys = [];
    if (sttProfile) keys.push({ name: sttProfile.apiKeyName, label: `STT (${sttProfile.name})`, value: '' });
    if (llmProfile) keys.push({ name: llmProfile.apiKeyName, label: `LLM (${llmProfile.name})`, value: '' });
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
      const sttProfile = settings.stt.profiles.find((p) => p.apiKeyName === name);
      const llmProfile = settings.llm.profiles.find((p) => p.apiKeyName === name);
      
      if (sttProfile) {
        // Test STT endpoint
        const testAudio = new Uint8Array(100); // Minimal audio data
        const form = new FormData();
        form.append('file', new Blob([testAudio], { type: 'audio/webm' }), 'test.webm');
        form.append('model', sttProfile.model);
        
        const endpoint = sttProfile.kind === 'elevenlabs'
          ? new URL('v1/speech-to-text', sttProfile.baseUrl).toString()
          : new URL('audio/transcriptions', sttProfile.baseUrl).toString();
        
        const headers = sttProfile.kind === 'elevenlabs'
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
      
      if (llmProfile) {
        // Test chat endpoint
        const endpoint = new URL('chat/completions', llmProfile.baseUrl).toString();
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${value}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: llmProfile.model,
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

  // Context IPC handlers
  ipcMain.handle('context:get', async (event) => {
    if (!isTrustedOverlaySender(event) || !settingsStore) throw new Error('Untrusted IPC sender');
    const context = settingsStore.current.context;
    return {
      enabled: context.enabled,
      text: context.text,
      activePresetId: context.activePresetId,
      presets: context.presets,
      minWords: context.minWords,
      maxWords: context.maxWords,
      maxChars: context.maxChars,
      dismissedPrivacyNotice: context.dismissedPrivacyNotice,
    };
  });

  ipcMain.handle('context:save', async (event, text: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof text !== 'string') {
      throw new Error('Invalid context data');
    }
    if (!settingsStore) throw new Error('Settings unavailable');
    
    const normalized = normalizeWhitespace(text);
    const context = settingsStore.current.context;
    const error = validateContextText(normalized, context.minWords, context.maxWords, context.maxChars);
    
    if (error) {
      return { success: false, error };
    }
    
    try {
      settingsStore.current.context.text = normalized;
      await settingsStore.persist();
      chatService?.refreshSystemPrompt();
      return { success: true, wordCount: countWords(normalized) };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : 'Save failed' };
    }
  });

  ipcMain.handle('context:set-enabled', async (event, enabled: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof enabled !== 'boolean') {
      throw new Error('Invalid enabled value');
    }
    if (!settingsStore) throw new Error('Settings unavailable');
    
    try {
      settingsStore.current.context.enabled = enabled;
      await settingsStore.persist();
      chatService?.refreshSystemPrompt();
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Save failed' };
    }
  });

  ipcMain.handle('context:dismiss-privacy-notice', async (event) => {
    if (!isTrustedOverlaySender(event) || !settingsStore) throw new Error('Untrusted IPC sender');
    settingsStore.current.context.dismissedPrivacyNotice = true;
    await settingsStore.persist();
    return { success: true };
  });

  ipcMain.handle('context:preset-save', async (event, name: unknown, text: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof name !== 'string' || typeof text !== 'string') {
      throw new Error('Invalid preset data');
    }
    if (!settingsStore) throw new Error('Settings unavailable');
    
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 50) {
      return { success: false, error: 'Preset name must be 1-50 characters.' };
    }
    
    const context = settingsStore.current.context;
    const normalized = normalizeWhitespace(text);
    const error = validateContextText(normalized, context.minWords, context.maxWords, context.maxChars);
    
    if (error) {
      return { success: false, error };
    }
    
    try {
      if (context.presets.length >= context.maxPresets) {
        return { success: false, error: `Maximum ${context.maxPresets} presets allowed.` };
      }
      
      const id = randomUUID();
      context.presets.push({ id, name: trimmedName, text: normalized });
      await settingsStore.persist();
      return { success: true, id };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : 'Save failed' };
    }
  });

  ipcMain.handle('context:preset-load', async (event, id: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof id !== 'string') {
      throw new Error('Invalid preset ID');
    }
    if (!settingsStore) throw new Error('Settings unavailable');
    
    try {
      const context = settingsStore.current.context;
      const preset = context.presets.find((p) => p.id === id);
      if (!preset) {
        return { success: false, error: 'Preset not found' };
      }
      
      context.text = preset.text;
      context.activePresetId = id;
      await settingsStore.persist();
      chatService?.refreshSystemPrompt();
      return { success: true, text: preset.text };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Load failed' };
    }
  });

  ipcMain.handle('context:preset-delete', async (event, id: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof id !== 'string') {
      throw new Error('Invalid preset ID');
    }
    if (!settingsStore) throw new Error('Settings unavailable');
    
    try {
      const context = settingsStore.current.context;
      const index = context.presets.findIndex((p) => p.id === id);
      if (index < 0) {
        return { success: false, error: 'Preset not found' };
      }
      
      context.presets.splice(index, 1);
      if (context.activePresetId === id) {
        context.activePresetId = '';
      }
      await settingsStore.persist();
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Delete failed' };
    }
  });

  // Provider management IPC handlers
  ipcMain.handle('providers:get-llm', async (event) => {
    if (!isTrustedOverlaySender(event) || !settingsStore) throw new Error('Untrusted IPC sender');
    const llm = settingsStore.current.llm;
    return {
      profiles: llm.profiles.map((p) => ({ id: p.id, name: p.name, model: p.model, active: p.id === llm.activeProfileId })),
      activeProfileId: llm.activeProfileId,
    };
  });

  ipcMain.handle('providers:get-stt', async (event) => {
    if (!isTrustedOverlaySender(event) || !settingsStore) throw new Error('Untrusted IPC sender');
    const stt = settingsStore.current.stt;
    return {
      profiles: stt.profiles.map((p) => ({ id: p.id, name: p.name, model: p.model, active: p.id === stt.activeProfileId })),
      activeProfileId: stt.activeProfileId,
    };
  });

  ipcMain.handle('providers:switch-llm', async (event, profileId: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof profileId !== 'string') {
      throw new Error('Invalid profile ID');
    }
    if (!settingsStore) throw new Error('Settings unavailable');
    
    try {
      const llm = settingsStore.current.llm;
      const profile = llm.profiles.find((p) => p.id === profileId);
      if (!profile) {
        return { success: false, error: 'Profile not found' };
      }
      
      llm.activeProfileId = profileId;
      await settingsStore.persist();
      chatService?.switchProfile(profileId);
      
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Switch failed' };
    }
  });

  ipcMain.handle('providers:switch-stt', async (event, profileId: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof profileId !== 'string') {
      throw new Error('Invalid profile ID');
    }
    if (!settingsStore) throw new Error('Settings unavailable');
    
    try {
      const stt = settingsStore.current.stt;
      const profile = stt.profiles.find((p) => p.id === profileId);
      if (!profile) {
        return { success: false, error: 'Profile not found' };
      }
      
      stt.activeProfileId = profileId;
      await settingsStore.persist();
      
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Switch failed' };
    }
  });

  ipcMain.handle('providers:add-llm', async (event, preset: unknown, apiKey: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof preset !== 'string' || typeof apiKey !== 'string') {
      throw new Error('Invalid provider data');
    }
    if (!settingsStore || !secretStore) throw new Error('Stores unavailable');
    
    try {
      const { llmPresets } = await import('../shared/providerPresets');
      const presetData = llmPresets.find((p: { name: string }) => p.name.toLowerCase().includes(preset.toLowerCase()));
      if (!presetData) {
        return { success: false, error: 'Preset not found' };
      }
      
      const llm = settingsStore.current.llm;
      if (llm.profiles.length >= llm.maxProfiles) {
        return { success: false, error: `Maximum ${llm.maxProfiles} profiles allowed` };
      }
      
      const profileId = `profile-${Date.now()}`;
      const apiKeyName = presetData.suggestedApiKeyName || `${preset.toUpperCase()}_API_KEY`;
      
      // Save API key to secret store
      if (apiKey.trim()) {
        await secretStore.set(apiKeyName, apiKey.trim());
      }
      
      // Add profile to settings
      llm.profiles.push({
        id: profileId,
        name: presetData.name,
        kind: presetData.kind,
        baseUrl: presetData.baseUrl,
        model: presetData.model,
        apiKeyName,
        maxOutputTokens: presetData.maxOutputTokens,
        temperature: presetData.temperature,
        reasoningEffort: presetData.reasoningEffort,
        maxHistoryMessages: presetData.maxHistoryMessages,
        maxInputChars: presetData.maxInputChars,
        supportsVision: presetData.supportsVision,
        trainsOnData: presetData.trainsOnData,
        allowDocuments: presetData.allowDocuments,
        allowTranscript: presetData.allowTranscript,
        allowSessionContext: presetData.allowSessionContext,
        enabledForFailover: presetData.enabledForFailover,
        notes: presetData.notes,
      });
      
      await settingsStore.persist();
      
      return { success: true, profileId };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Add failed' };
    }
  });

  ipcMain.handle('providers:add-stt', async (event, preset: unknown, apiKey: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof preset !== 'string' || typeof apiKey !== 'string') {
      throw new Error('Invalid provider data');
    }
    if (!settingsStore || !secretStore) throw new Error('Stores unavailable');
    
    try {
      const { sttPresets } = await import('../shared/providerPresets');
      const presetData = sttPresets.find((p: { name: string }) => p.name.toLowerCase().includes(preset.toLowerCase()));
      if (!presetData) {
        return { success: false, error: 'Preset not found' };
      }
      
      const stt = settingsStore.current.stt;
      const profileId = `stt-profile-${Date.now()}`;
      const apiKeyName = presetData.suggestedApiKeyName || `${preset.toUpperCase()}_API_KEY`;
      
      // Save API key to secret store
      if (apiKey.trim()) {
        await secretStore.set(apiKeyName, apiKey.trim());
      }
      
      // Add profile to settings
      stt.profiles.push({
        id: profileId,
        name: presetData.name,
        kind: presetData.kind,
        baseUrl: presetData.baseUrl,
        model: presetData.model,
        apiKeyName,
        language: presetData.language,
        notes: presetData.notes,
      });
      
      await settingsStore.persist();
      
      return { success: true, profileId };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Add failed' };
    }
  });

  ipcMain.handle('providers:delete-llm', async (event, profileId: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof profileId !== 'string') {
      return { success: false, error: 'Invalid profile ID' };
    }
    if (!settingsStore) return { success: false, error: 'Store unavailable' };
    
    try {
      const llm = settingsStore.current.llm;
      const profileIndex = llm.profiles.findIndex((p) => p.id === profileId);
      
      if (profileIndex < 0) {
        return { success: false, error: 'Profile not found' };
      }
      
      // Don't allow deleting the active profile
      if (llm.activeProfileId === profileId) {
        return { success: false, error: 'Cannot delete active profile. Switch to another profile first.' };
      }
      
      // Don't allow deleting the last profile
      if (llm.profiles.length <= 1) {
        return { success: false, error: 'Cannot delete the last profile' };
      }
      
      llm.profiles.splice(profileIndex, 1);
      await settingsStore.persist();
      
      return { success: true };
    } catch (error) {
      console.error('Delete LLM provider error:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Delete failed' };
    }
  });

  ipcMain.handle('providers:delete-stt', async (event, profileId: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof profileId !== 'string') {
      return { success: false, error: 'Invalid profile ID' };
    }
    if (!settingsStore) return { success: false, error: 'Store unavailable' };
    
    try {
      const stt = settingsStore.current.stt;
      const profileIndex = stt.profiles.findIndex((p) => p.id === profileId);
      
      if (profileIndex < 0) {
        return { success: false, error: 'Profile not found' };
      }
      
      // Don't allow deleting the active profile
      if (stt.activeProfileId === profileId) {
        return { success: false, error: 'Cannot delete active profile. Switch to another profile first.' };
      }
      
      // Don't allow deleting the last profile
      if (stt.profiles.length <= 1) {
        return { success: false, error: 'Cannot delete the last profile' };
      }
      
      stt.profiles.splice(profileIndex, 1);
      await settingsStore.persist();
      
      return { success: true };
    } catch (error) {
      console.error('Delete STT provider error:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Delete failed' };
    }
  });

  ipcMain.handle('providers:edit-llm', async (event, profileId: unknown, updates: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof profileId !== 'string' || !updates || typeof updates !== 'object') {
      throw new Error('Invalid edit data');
    }
    if (!settingsStore || !secretStore) throw new Error('Stores unavailable');
    
    try {
      const llm = settingsStore.current.llm;
      const profile = llm.profiles.find((p) => p.id === profileId);
      
      if (!profile) {
        return { success: false, error: 'Profile not found' };
      }
      
      const data = updates as Record<string, unknown>;
      
      // Update allowed fields
      if (typeof data.name === 'string') profile.name = data.name;
      if (typeof data.model === 'string') profile.model = data.model;
      if (typeof data.baseUrl === 'string') profile.baseUrl = data.baseUrl;
      if (typeof data.maxOutputTokens === 'number') profile.maxOutputTokens = data.maxOutputTokens;
      if (data.temperature === null || typeof data.temperature === 'number') profile.temperature = data.temperature;
      if (typeof data.maxHistoryMessages === 'number') profile.maxHistoryMessages = data.maxHistoryMessages;
      if (typeof data.maxInputChars === 'number') profile.maxInputChars = data.maxInputChars;
      if (typeof data.notes === 'string') profile.notes = data.notes;
      if (typeof data.allowDocuments === 'boolean') profile.allowDocuments = data.allowDocuments;
      if (typeof data.allowTranscript === 'boolean') profile.allowTranscript = data.allowTranscript;
      if (typeof data.allowSessionContext === 'boolean') profile.allowSessionContext = data.allowSessionContext;
      
      // Update API key if provided
      if (typeof data.apiKey === 'string' && data.apiKey.trim()) {
        await secretStore.set(profile.apiKeyName, data.apiKey.trim());
      }
      
      await settingsStore.persist();
      
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Edit failed' };
    }
  });

  ipcMain.handle('providers:edit-stt', async (event, profileId: unknown, updates: unknown) => {
    if (!isTrustedOverlaySender(event) || typeof profileId !== 'string' || !updates || typeof updates !== 'object') {
      throw new Error('Invalid edit data');
    }
    if (!settingsStore || !secretStore) throw new Error('Stores unavailable');
    
    try {
      const stt = settingsStore.current.stt;
      const profile = stt.profiles.find((p) => p.id === profileId);
      
      if (!profile) {
        return { success: false, error: 'Profile not found' };
      }
      
      const data = updates as Record<string, unknown>;
      
      // Update allowed fields
      if (typeof data.name === 'string') profile.name = data.name;
      if (typeof data.model === 'string') profile.model = data.model;
      if (typeof data.baseUrl === 'string') profile.baseUrl = data.baseUrl;
      if (typeof data.language === 'string') profile.language = data.language;
      if (typeof data.notes === 'string') profile.notes = data.notes;
      
      // Update API key if provided
      if (typeof data.apiKey === 'string' && data.apiKey.trim()) {
        await secretStore.set(profile.apiKeyName, data.apiKey.trim());
      }
      
      await settingsStore.persist();
      
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Edit failed' };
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

  // Seed keys from environment
  const llmProfile = settings.llm.profiles[0];
  if (llmProfile?.apiKeyName && process.env[llmProfile.apiKeyName]) {
    await secretStore.get(llmProfile.apiKeyName).catch(() => null);
  }
  
  const sttProfile = settings.stt.profiles[0];
  if (sttProfile?.apiKeyName && process.env[sttProfile.apiKeyName]) {
    await secretStore.get(sttProfile.apiKeyName).catch(() => null);
  }
  
  // Create context providers
  const sessionContextProvider = new SessionContextProvider(() => settingsStore?.current.context ?? settings.context);
  const contextProviders = [sessionContextProvider];

  interviewQaStore = new InterviewQaStore(path.join(app.getPath('userData'), 'knowledge', 'interview-qa.json'));
  await interviewQaStore.load();
  chatService = new ChatService(settings.llm, secretStore, eventBus, contextProviders, interviewQaStore);
  voiceService = new VoiceService(settingsStore, secretStore, eventBus, chatService, app.getPath('userData'));
  ocrService = new OcrService(
    settings.ocr,
    new DesktopScreenSource(settings.ocr.display),
    createOcrProvider(settings, secretStore, path.join(app.getPath('userData'), 'tesseract-cache')),
    chatService,
    eventBus,
    () => Boolean(overlay && !overlay.isDestroyed() && state.protectionRequested && overlay.isContentProtected()),
    () => voiceService?.recentMeetingLines() ?? [],
  );
  wireVoiceEvents();
  installMediaHandlers();
  createOverlay();
  if (settingsStore.loadWarning) {
    overlay?.webContents.once('did-finish-load', () => {
      if (settingsStore?.loadWarning) eventBus.emit('voice:notice', { id: randomUUID(), text: settingsStore.loadWarning, kind: 'warning', dismissible: true });
    });
  }
}).catch((error: unknown) => {
  const detail = error instanceof Error ? error.stack || error.message : String(error);
  void appendFile(path.join(app.getPath('userData'), 'startup.log'), `${new Date().toISOString()} Startup failed: ${detail}\n`, 'utf8').catch(() => undefined);
  dialog.showErrorBox('Cue startup failed', error instanceof Error ? error.message : String(error));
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
