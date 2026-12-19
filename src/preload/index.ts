import { contextBridge, ipcRenderer } from 'electron';
import type { AudioChunk, ChatQuota, PublicAppEvent, RendererSegment, VoiceState, VoiceUiSettings } from '../shared/voiceProtocol';
import type { ShortcutBindings } from '../shared/settings';

export type OverlayState = {
  visible: boolean;
  clickThrough: boolean;
  opacity: number;
  protectionRequested: boolean;
  protectionStatus: string;
  phoneEnabled: boolean;
};

export type ApiKeyConfig = {
  name: string;
  label: string;
  value: string;
};

export type PhonePairing = { url: string; host: string };
export type RemoteAction = { type: 'scrollTo'; progress: number; view: 'transcript' | 'chat' } | { type: 'message'; text: string; forAi: boolean } | { type: 'toggleListening' } | { type: 'askAI' };

const overlayApi = {
  getState: (): Promise<OverlayState> => ipcRenderer.invoke('overlay:get-state'),
  getShortcuts: (): Promise<ShortcutBindings> => ipcRenderer.invoke('shortcuts:get'),
  setClickThrough: (enabled: boolean): Promise<OverlayState> =>
    ipcRenderer.invoke('overlay:set-click-through', enabled),
  setProtection: (enabled: boolean): Promise<OverlayState> =>
    ipcRenderer.invoke('overlay:set-protection', enabled),
  setOpacity: (opacity: number): Promise<OverlayState> => ipcRenderer.invoke('overlay:set-opacity', opacity),
  startPhone: (): Promise<PhonePairing> => ipcRenderer.invoke('phone:start'),
  stopPhone: (): Promise<void> => ipcRenderer.invoke('phone:stop'),
  hide: (): void => ipcRenderer.send('overlay:hide'),
  quit: (): void => ipcRenderer.send('overlay:quit'),
  toggleVoice: (): Promise<VoiceState> => ipcRenderer.invoke('voice:toggle'),
  getVoiceState: (): Promise<VoiceState> => ipcRenderer.invoke('voice:get-state'),
  getVoiceSettings: (): Promise<VoiceUiSettings> => ipcRenderer.invoke('voice:get-ui-settings'),
  askAboutRecentVoice: (): Promise<void> => ipcRenderer.invoke('voice:ask-recent'),
  captureOcr: (): Promise<void> => ipcRenderer.invoke('ocr:capture'),
  ocrReady: (): void => ipcRenderer.send('ocr:ready'),
  sendOcr: (id: string, text: string): Promise<boolean> => ipcRenderer.invoke('ocr:send', id, text),
  dismissConsentReminder: (): Promise<void> => ipcRenderer.invoke('voice:dismiss-consent'),
  sendAudioChunk: (chunk: AudioChunk): void => ipcRenderer.send('voice:audio-chunk', chunk),
  sendVoiceSegment: (segment: RendererSegment): void => ipcRenderer.send('voice:segment', segment),
  reportCaptureError: (name: string): void => ipcRenderer.send('voice:capture-error', name),
  reportCaptureNotice: (text: string): void => ipcRenderer.send('voice:capture-notice', text),
  reportSpeaking: (speaking: boolean): void => ipcRenderer.send('voice:speaking', speaking),
  reportFlushComplete: (): void => ipcRenderer.send('voice:flush-complete'),
  sendChat: (text: string): void => ipcRenderer.send('chat:send', text),
  getChatQuota: (): Promise<ChatQuota | null> => ipcRenderer.invoke('chat:get-quota'),
  getApiKeys: (): Promise<ApiKeyConfig[]> => ipcRenderer.invoke('settings:get-api-keys'),
  saveApiKey: (name: string, value: string): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('settings:save-api-key', name, value),
  verifyApiKey: (name: string, value: string): Promise<{ valid: boolean; error?: string }> => ipcRenderer.invoke('settings:verify-api-key', name, value),
  onAppEvent: (listener: (event: PublicAppEvent) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, appEvent: PublicAppEvent) => listener(appEvent);
    ipcRenderer.on('app:event', handler);
    return () => ipcRenderer.removeListener('app:event', handler);
  },
  onState: (listener: (state: OverlayState) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: OverlayState) => listener(state);
    ipcRenderer.on('overlay:state', handler);
    return () => ipcRenderer.removeListener('overlay:state', handler);
  },
  onRemoteAction: (listener: (action: RemoteAction) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, action: RemoteAction) => listener(action);
    ipcRenderer.on('overlay:remote-action', handler);
    return () => ipcRenderer.removeListener('overlay:remote-action', handler);
  },
};

contextBridge.exposeInMainWorld('overlay', overlayApi);
