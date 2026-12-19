import type { OverlayState, PhonePairing, RemoteAction, ApiKeyConfig } from '../preload';
import type { AudioChunk, ChatQuota, PublicAppEvent, RendererSegment, VoiceState, VoiceUiSettings } from '../shared/voiceProtocol';
import type { ShortcutBindings, VoiceCaptureSettings } from '../shared/settings';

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
      askAboutRecentVoice(): Promise<void>;
      captureOcr(): Promise<void>;
      ocrReady(): void;
      sendOcr(id: string, text: string): Promise<boolean>;
      dismissConsentReminder(): Promise<void>;
      sendAudioChunk(chunk: AudioChunk): void;
      sendVoiceSegment(segment: RendererSegment): void;
      reportCaptureError(name: string): void;
      reportCaptureNotice(text: string): void;
      reportSpeaking(speaking: boolean): void;
      reportFlushComplete(): void;
      sendChat(text: string): void;
      getChatQuota(): Promise<ChatQuota | null>;
      getApiKeys(): Promise<ApiKeyConfig[]>;
      saveApiKey(name: string, value: string): Promise<{ success: boolean; error?: string }>;
      verifyApiKey(name: string, value: string): Promise<{ valid: boolean; error?: string }>;
      onAppEvent(listener: (event: PublicAppEvent) => void): () => void;
    };
    __overlayVoiceStart?: (settings: VoiceCaptureSettings) => void;
    __overlayVoiceStop?: () => Promise<void>;
  }
}

export {};