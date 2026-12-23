import type { OverlayState, PhonePairing, RemoteAction, ApiKeyConfig, ContextData, ContextSaveResult, ContextPresetResult, LlmProvidersData, SttProvidersData, ProviderSwitchResult } from '../preload';
import type { AudioChunk, ChatQuota, PublicAppEvent, RendererSegment, VoiceState, VoiceUiSettings } from '../shared/voiceProtocol';
import type { ShortcutBindings, VoiceCaptureSettings } from '../shared/settings';
import type { InterviewQaInfo, InterviewQaImportResult } from '../shared/interviewQa';

declare global {
  interface Window {
    overlay: {
      getState(): Promise<OverlayState>;
      getShortcuts(): Promise<ShortcutBindings>;
      setClickThrough(enabled: boolean): Promise<OverlayState>;
      setProtection(enabled: boolean): Promise<OverlayState>;
      setOpacity(opacity: number): Promise<OverlayState>;
      startPhone(): Promise<PhonePairing>;
      stopPhone(): Promise<void>;
      hide(): void;
      quit(): void;
      onState(listener: (state: OverlayState) => void): () => void;
      onRemoteAction(listener: (action: RemoteAction) => void): () => void;
      toggleVoice(): Promise<VoiceState>;
      getVoiceState(): Promise<VoiceState>;
      getVoiceSettings(): Promise<VoiceUiSettings>;
      saveLiveCaptionSettings(enabled: boolean, provider: 'sherpa-onnx' | 'assemblyai' | 'none'): Promise<{ success: boolean; error?: string }>;
      askAboutRecentVoice(): Promise<void>;
      clearVoiceHistory(): Promise<void>;
      captureOcr(): Promise<void>;
      ocrReady(): void;
      sendOcr(id: string, text: string, includeTranscript: boolean): Promise<boolean>;
      dismissConsentReminder(): Promise<void>;
      sendAudioChunk(chunk: AudioChunk): void;
      sendVoiceSegment(segment: RendererSegment): void;
      sendStreamingAudio(samples: Float32Array, sampleRate: number): void;
      reportCaptureError(name: string): void;
      reportCaptureNotice(text: string): void;
      reportSpeaking(speaking: boolean): void;
      reportFlushComplete(): void;
      sendChat(text: string): void;
      getChatQuota(): Promise<ChatQuota | null>;
      getApiKeys(): Promise<ApiKeyConfig[]>;
      saveApiKey(name: string, value: string): Promise<{ success: boolean; error?: string }>;
      verifyApiKey(name: string, value: string): Promise<{ valid: boolean; error?: string }>;
      getContext(): Promise<ContextData>;
      saveContext(text: string): Promise<ContextSaveResult>;
      setContextEnabled(enabled: boolean): Promise<{ success: boolean; error?: string }>;
      dismissContextPrivacyNotice(): Promise<{ success: boolean }>;
      saveContextPreset(name: string, text: string): Promise<ContextPresetResult>;
      loadContextPreset(id: string): Promise<ContextPresetResult>;
      deleteContextPreset(id: string): Promise<{ success: boolean; error?: string }>;
      getInterviewQaInfo(): Promise<InterviewQaInfo>;
      importInterviewQa(): Promise<InterviewQaImportResult>;
      getLlmProviders(): Promise<LlmProvidersData>;
      getSttProviders(): Promise<SttProvidersData>;
      switchLlmProvider(profileId: string): Promise<ProviderSwitchResult>;
      switchSttProvider(profileId: string): Promise<ProviderSwitchResult>;
      addLlmProvider(preset: string, apiKey: string): Promise<{ success: boolean; error?: string; profileId?: string }>;
      addSttProvider(preset: string, apiKey: string): Promise<{ success: boolean; error?: string; profileId?: string }>;
      deleteLlmProvider(profileId: string): Promise<{ success: boolean; error?: string }>;
      deleteSttProvider(profileId: string): Promise<{ success: boolean; error?: string }>;
      editLlmProvider(profileId: string, updates: Record<string, unknown>): Promise<{ success: boolean; error?: string }>;
      editSttProvider(profileId: string, updates: Record<string, unknown>): Promise<{ success: boolean; error?: string }>;
      onAppEvent(listener: (event: PublicAppEvent) => void): () => void;
    };
    __overlayVoiceStart?: (settings: VoiceCaptureSettings) => void;
    __overlayVoiceStop?: () => Promise<void>;
  }
}

export {};
