import type { VoiceSettings } from '../../shared/settings';

export type StreamingSttSessionEvent =
  | { type: 'partial'; text: string; timestamp: number; speakerLabel?: string }
  | { type: 'final'; text: string; timestamp: number; speakerLabel?: string }
  | { type: 'error'; error: Error }
  | { type: 'closed' };

export interface StreamingSttSession {
  acceptWaveform(samples: Float32Array, sampleRate: number): void;
  close(): void;
  on(event: 'event', listener: (event: StreamingSttSessionEvent) => void): void;
  off(event: 'event', listener: (event: StreamingSttSessionEvent) => void): void;
}

export interface StreamingSttProvider {
  start(settings: VoiceSettings, apiKey: string | null): Promise<StreamingSttSession>;
}
