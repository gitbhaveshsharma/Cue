import type { OcrSettings, VoiceCaptureSettings, VoiceSettings } from './settings';

export type VoiceSource = VoiceSettings['source'];
export type Speaker = 'them' | 'me';
export type VoiceServiceState = 'idle' | 'listening' | 'finishing';

export type VoiceState = {
  state: VoiceServiceState;
  source: VoiceSource;
  speaking: boolean;
};

export type VoiceTranscript = {
  id: string;
  text: string;
  speaker: Speaker;
  speakerLabel?: string;
  at: string;
  reason: 'silence' | 'max-length' | 'stop' | 'device-change';
};

export type LiveCaptionLine = {
  id: string;
  text: string;
  speaker: Speaker;
  speakerLabel?: string;
  at: string;
  partial: boolean;
};

export type VoiceSegment = {
  id: string;
  speaker: Speaker;
  startedAt: string;
  endedAt: string;
  reason: VoiceTranscript['reason'];
  audio: Uint8Array;
  mime: string;
};

export type VoiceNotice = {
  id: string;
  text: string;
  kind: 'info' | 'warning' | 'error' | 'consent';
  dismissible: boolean;
};

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: string;
  source?: 'voice' | 'chat' | 'phone';
  meetingContext?: { lines: Array<{ text: string; speaker: string; at: string }> };
};

export type ChatQuota = {
  provider: string;
  model: string;
  requestsLimit: number | null;
  requestsRemaining: number | null;
  requestsReset: string | null;
  tokensLimit: number | null;
  tokensRemaining: number | null;
  tokensReset: string | null;
  updatedAt: string;
};

export type ChatDelta = { id: string; delta: string; at: string; source: ChatMessage['source'] };

export type AudioChunk = {
  data: Uint8Array | ArrayBuffer;
  mime: string;
  speaker: Speaker;
};

// Renderer sends complete segments with metadata to main for transcription.
export type RendererSegment = Omit<VoiceSegment, 'audio'> & { data: Uint8Array | ArrayBuffer };

export type OcrResult = {
  id: string;
  text: string;
  at: string;
  durationMs: number;
  provider: OcrSettings['provider'];
  truncated: boolean;
  autoSent: boolean;
};

export type OcrSnapshot = {
  busy: boolean;
  result: OcrResult | null;
  notice: string | null;
};

export type VoiceUiSettings = Pick<VoiceSettings,
  'source' | 'autoSend' | 'askLastLines' | 'toggleHotkey' | 'persistTranscripts' | 'maxTranscriptLines' | 'autoSendOnStop'> & {
    liveCaptions: Pick<VoiceSettings['liveCaptions'], 'enabled' | 'provider'>;
  };

export type AppEventMap = {
  'ocr:busy': boolean;
  'ocr:result': OcrResult;
  'ocr:sent': string;
  'voice:state': VoiceState;
  'voice:speaking': boolean;
  'voice:transcript': VoiceTranscript;
  'voice:history-cleared': undefined;
  'voice:live-caption': LiveCaptionLine;
  'voice:notice': VoiceNotice;
  'voice:capture-start': VoiceCaptureSettings;
  'voice:capture-stop': { flush: boolean };
  'chat:message': ChatMessage;
  'chat:delta': ChatDelta;
  'chat:quota': ChatQuota;
  'chat:reuse': string;
};

export type PublicAppEvent =
  | { type: 'ocr:busy'; payload: boolean }
  | { type: 'ocr:result'; payload: OcrResult }
  | { type: 'ocr:sent'; payload: string }
  | { type: 'voice:state'; payload: VoiceState }
  | { type: 'voice:speaking'; payload: boolean }
  | { type: 'voice:transcript'; payload: VoiceTranscript }
  | { type: 'voice:history-cleared'; payload: undefined }
  | { type: 'voice:live-caption'; payload: LiveCaptionLine }
  | { type: 'voice:notice'; payload: VoiceNotice }
  | { type: 'chat:message'; payload: ChatMessage }
  | { type: 'chat:delta'; payload: ChatDelta }
  | { type: 'chat:quota'; payload: ChatQuota }
  | { type: 'chat:reuse'; payload: string };
