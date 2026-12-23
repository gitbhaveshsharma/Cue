import { contextBridge, ipcRenderer } from 'electron';
import type { AudioChunk, ChatQuota, PublicAppEvent, RendererSegment, VoiceState, VoiceUiSettings } from '../shared/voiceProtocol';
import type { ShortcutBindings } from '../shared/settings';
import type { InterviewQaInfo, InterviewQaImportResult } from '../shared/interviewQa';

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

export type ContextData = {
  enabled: boolean;
  text: string;
  activePresetId: string;
  presets: Array<{ id: string; name: string; text: string }>;
  minWords: number;
  maxWords: number;
  maxChars: number;
  dismissedPrivacyNotice: boolean;
};

export type ContextSaveResult = { success: boolean; error?: string; wordCount?: number };
export type ContextPresetResult = { success: boolean; error?: string; id?: string; text?: string };

export type ProviderProfile = { id: string; name: string; model: string; active: boolean };
export type LlmProvidersData = { profiles: ProviderProfile[]; activeProfileId: string };
export type SttProvidersData = { profiles: ProviderProfile[]; activeProfileId: string };
export type ProviderSwitchResult = { success: boolean; error?: string };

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
  saveLiveCaptionSettings: (enabled: boolean, provider: 'sherpa-onnx' | 'assemblyai' | 'none'): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('voice:save-live-captions', enabled, provider),
  askAboutRecentVoice: (): Promise<void> => ipcRenderer.invoke('voice:ask-recent'),
  clearVoiceHistory: (): Promise<void> => ipcRenderer.invoke('voice:clear-history'),
  captureOcr: (): Promise<void> => ipcRenderer.invoke('ocr:capture'),
  ocrReady: (): void => ipcRenderer.send('ocr:ready'),
  sendOcr: (id: string, text: string, includeTranscript: boolean): Promise<boolean> => ipcRenderer.invoke('ocr:send', id, text, includeTranscript),
  dismissConsentReminder: (): Promise<void> => ipcRenderer.invoke('voice:dismiss-consent'),
  sendAudioChunk: (chunk: AudioChunk): void => ipcRenderer.send('voice:audio-chunk', chunk),
  sendVoiceSegment: (segment: RendererSegment): void => ipcRenderer.send('voice:segment', segment),
  sendStreamingAudio: (samples: Float32Array, sampleRate: number): void => 
    ipcRenderer.send('voice:streaming-audio', { samples, sampleRate }),
  reportCaptureError: (name: string): void => ipcRenderer.send('voice:capture-error', name),
  reportCaptureNotice: (text: string): void => ipcRenderer.send('voice:capture-notice', text),
  reportSpeaking: (speaking: boolean): void => ipcRenderer.send('voice:speaking', speaking),
  reportFlushComplete: (): void => ipcRenderer.send('voice:flush-complete'),
  sendChat: (text: string): void => ipcRenderer.send('chat:send', text),
  getChatQuota: (): Promise<ChatQuota | null> => ipcRenderer.invoke('chat:get-quota'),
  getApiKeys: (): Promise<ApiKeyConfig[]> => ipcRenderer.invoke('settings:get-api-keys'),
  saveApiKey: (name: string, value: string): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('settings:save-api-key', name, value),
  verifyApiKey: (name: string, value: string): Promise<{ valid: boolean; error?: string }> => ipcRenderer.invoke('settings:verify-api-key', name, value),
  getContext: (): Promise<ContextData> => ipcRenderer.invoke('context:get'),
  saveContext: (text: string): Promise<ContextSaveResult> => ipcRenderer.invoke('context:save', text),
  setContextEnabled: (enabled: boolean): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('context:set-enabled', enabled),
  dismissContextPrivacyNotice: (): Promise<{ success: boolean }> => ipcRenderer.invoke('context:dismiss-privacy-notice'),
  saveContextPreset: (name: string, text: string): Promise<ContextPresetResult> => ipcRenderer.invoke('context:preset-save', name, text),
  loadContextPreset: (id: string): Promise<ContextPresetResult> => ipcRenderer.invoke('context:preset-load', id),
  deleteContextPreset: (id: string): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('context:preset-delete', id),
  getInterviewQaInfo: (): Promise<InterviewQaInfo> => ipcRenderer.invoke('interview-qa:get'),
  importInterviewQa: (): Promise<InterviewQaImportResult> => ipcRenderer.invoke('interview-qa:import'),
  getLlmProviders: (): Promise<LlmProvidersData> => ipcRenderer.invoke('providers:get-llm'),
  getSttProviders: (): Promise<SttProvidersData> => ipcRenderer.invoke('providers:get-stt'),
  switchLlmProvider: (profileId: string): Promise<ProviderSwitchResult> => ipcRenderer.invoke('providers:switch-llm', profileId),
  switchSttProvider: (profileId: string): Promise<ProviderSwitchResult> => ipcRenderer.invoke('providers:switch-stt', profileId),
  addLlmProvider: (preset: string, apiKey: string): Promise<ProviderSwitchResult & { profileId?: string }> => ipcRenderer.invoke('providers:add-llm', preset, apiKey),
  addSttProvider: (preset: string, apiKey: string): Promise<ProviderSwitchResult & { profileId?: string }> => ipcRenderer.invoke('providers:add-stt', preset, apiKey),
  deleteLlmProvider: (profileId: string): Promise<ProviderSwitchResult> => ipcRenderer.invoke('providers:delete-llm', profileId),
  deleteSttProvider: (profileId: string): Promise<ProviderSwitchResult> => ipcRenderer.invoke('providers:delete-stt', profileId),
  editLlmProvider: (profileId: string, updates: Record<string, unknown>): Promise<ProviderSwitchResult> => ipcRenderer.invoke('providers:edit-llm', profileId, updates),
  editSttProvider: (profileId: string, updates: Record<string, unknown>): Promise<ProviderSwitchResult> => ipcRenderer.invoke('providers:edit-stt', profileId, updates),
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
