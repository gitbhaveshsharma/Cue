import { z } from "zod";

const voiceSettingsSchema = z.object({
  source: z.enum(["system", "mic", "both"]).default("system"),
  provider: z.enum(["elevenlabs", "openai-compatible"]).default("elevenlabs"),
  baseUrl: z.string().url().default("https://api.elevenlabs.io"),
  model: z.string().min(1).default("scribe_v3"),
  apiKeyName: z.string().default("ELEVENLABS_API_KEY"),
  language: z.string().default(""),
  prompt: z.string().default(""),
  mimeType: z.string().min(1).default("audio/webm;codecs=opus"),
  fileName: z.string().min(1).default("meeting-audio.webm"),
  // Deprecated: chunkMs and transcriptionBatchSize are replaced by VAD segmentation.
  // Kept for settings migration; values are ignored in favor of VAD timing.
  chunkMs: z.number().int().min(1000).max(60000).default(5000),
  transcriptionBatchSize: z.number().int().min(2).max(10).default(3),
  silenceThreshold: z.number().min(0).max(1).default(0.012),
  vadIntervalMs: z.number().int().min(10).max(500).default(50),
  endSilenceMs: z.number().int().min(500).max(10000).default(2000),
  maxUtteranceMs: z.number().int().min(5000).max(60000).default(25000),
  minSpeechMs: z.number().int().min(100).max(5000).default(300),
  prerollMs: z.number().int().min(0).max(2000).default(500),
  analysisIntervalMs: z.number().int().min(10).max(500).default(50),
  analyserFftSize: z.number().int().min(32).max(32768).default(2048),
  timeoutMs: z.number().int().min(1000).max(180000).default(30000),
  maxAttempts: z.number().int().min(1).max(8).default(3),
  retryBaseMs: z.number().int().min(100).max(10000).default(500),
  retryMaxMs: z.number().int().min(100).max(60000).default(5000),
  maxQueuedChunks: z.number().int().min(1).max(100).default(12),
  maxTranscriptLines: z.number().int().min(50).max(5000).default(500),
  restartBaseMs: z.number().int().min(250).max(30000).default(1000),
  restartMaxMs: z.number().int().min(1000).max(120000).default(15000),
  restartDebounceMs: z.number().int().min(100).max(5000).default(700),
  stopFlushTimeoutMs: z.number().int().min(1000).max(30000).default(8000),
  joinWindowMs: z.number().int().min(0).max(30000).default(4000),
  autoSendOnStop: z.boolean().default(false),
  ignorePhrases: z
    .array(z.string())
    .default(["Thank you.", "Thanks for watching."]),
  autoSend: z.boolean().default(false),
  askLastLines: z.number().int().min(1).max(100).default(10),
  askPrompt: z
    .string()
    .default(
      "Answer questions first, then briefly summarize the answers.",
    ),
  autoSendPrefix: z.string().default("Meeting transcript:"),
  persistTranscripts: z.boolean().default(false),
  transcriptFileName: z.string().min(1).default("voice-transcripts.jsonl"),
  consentReminderText: z
    .string()
    .min(1)
    .default(
      "Recording other people may require their consent. Follow the rules for your meeting and location.",
    ),
  consentReminderDismissed: z.boolean().default(false),
  toggleHotkey: z.string().default("Control+4"),
});

const defaultVoiceSettings = voiceSettingsSchema.parse({});

const chatSettingsSchema = z.object({
  baseUrl: z.string().url().default("https://api.groq.com/openai/v1"),
  model: z.string().min(1).default("openai/gpt-oss-120b"),
  apiKeyName: z.string().default("GROQ_API_KEY"),
  systemPrompt: z
    .string()
    .default(
      "You are a concise meeting assistant. Separate transcript facts from user instructions.",
    ),
  timeoutMs: z.number().int().min(1000).max(180000).default(45000),
  maxAttempts: z.number().int().min(1).max(8).default(2),
  retryBaseMs: z.number().int().min(100).max(10000).default(500),
  maxTokens: z.number().int().min(32).max(8192).default(1200),
  historyMaxTurns: z.number().int().min(2).max(100).default(30),
});

const defaultChatSettings = chatSettingsSchema.parse({});

const ocrSettingsSchema = z.object({
  provider: z.enum(["tesseract", "vision"]).default("tesseract"),
  display: z.enum(["cursor", "primary"]).default("cursor"),
  languages: z.string().min(1).default("eng"),
  psm: z.enum(["3", "4", "6", "11"]).default("3"),
  grayscale: z.boolean().default(true),
  upscale: z.number().min(1).max(3).default(1),
  invert: z.boolean().default(false),
  visionModel: z.string().default(""),
  visionPrompt: z.string().default("Transcribe all visible text exactly. Preserve code indentation. Return only the text."),
  promptTemplate: z.string().default("Explain and answer the following screen text:\n\n{{text}}"),
  maxChars: z.number().int().min(100).max(50000).default(12000),
  timeoutMs: z.number().int().min(1000).max(180000).default(60000),
  hotkey: z.string().default("Control+5"),
  autoSend: z.boolean().default(false),
  // TODO: Add capture-excluded region selection UI before enabling this setting.
  regionSelect: z.literal(false).default(false),
});

const defaultOcrSettings = ocrSettingsSchema.parse({});

const shortcutsSchema = z.object({
  clickThrough: z.string().default("Control+1"),
  hide: z.string().default("Control+2"),
  quit: z.string().default("Control+3"),
});

export const appSettingsSchema = z.object({
  voice: voiceSettingsSchema.default(defaultVoiceSettings),
  chat: chatSettingsSchema.default(defaultChatSettings),
  ocr: ocrSettingsSchema.default(defaultOcrSettings),
  shortcuts: shortcutsSchema.default(shortcutsSchema.parse({})),
});

export type AppSettings = z.infer<typeof appSettingsSchema>;
export type VoiceSettings = AppSettings["voice"];
export type ChatSettings = AppSettings["chat"];
export type OcrSettings = AppSettings["ocr"];
export type ShortcutBindings = {
  clickThrough: string;
  hide: string;
  quit: string;
  voice: string;
  ocr: string;
};

export function shortcutBindings(settings: AppSettings): ShortcutBindings {
  return { ...settings.shortcuts, voice: settings.voice.toggleHotkey, ocr: settings.ocr.hotkey };
}

export type VoiceCaptureSettings = Pick<
  VoiceSettings,
  | "source"
  | "mimeType"
  | "silenceThreshold"
  | "vadIntervalMs"
  | "endSilenceMs"
  | "maxUtteranceMs"
  | "minSpeechMs"
  | "prerollMs"
  | "analyserFftSize"
  | "restartBaseMs"
  | "restartMaxMs"
  | "restartDebounceMs"
>;

export const defaultSettings = (): AppSettings => appSettingsSchema.parse({});
