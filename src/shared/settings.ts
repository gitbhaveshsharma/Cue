import { z } from "zod";

// LLM profile schema
const llmProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(100),
  kind: z.enum(["openai-compatible", "anthropic"]),
  baseUrl: z.string().url(),
  model: z.string().min(1),
  apiKeyName: z.string(),
  maxOutputTokens: z.number().int().min(32).max(32768).default(1200),
  temperature: z.number().min(0).max(2).nullable().default(null),
  reasoningEffort: z.enum(["low", "medium", "high"]).optional(),
  maxHistoryMessages: z.number().int().min(2).max(200).default(30),
  maxInputChars: z.number().int().min(100).max(500000).default(100000),
  supportsVision: z.boolean().default(false),
  trainsOnData: z.boolean().default(false),
  allowDocuments: z.boolean().default(true),
  allowTranscript: z.boolean().default(true),
  allowSessionContext: z.boolean().default(true),
  enabledForFailover: z.boolean().default(false),
  notes: z.string().default(""),
});

const defaultLlmProfile: z.infer<typeof llmProfileSchema> = {
  id: 'default-llm',
  name: 'Default LLM',
  kind: 'openai-compatible',
  baseUrl: 'https://api.groq.com/openai/v1',
  model: 'openai/gpt-oss-120b',
  apiKeyName: 'GROQ_API_KEY',
  maxOutputTokens: 1200,
  temperature: null,
  maxHistoryMessages: 30,
  maxInputChars: 100000,
  supportsVision: false,
  trainsOnData: false,
  allowDocuments: true,
  allowTranscript: true,
  allowSessionContext: true,
  enabledForFailover: false,
  notes: '',
};

const llmSettingsSchema = z.object({
  profiles: z.array(llmProfileSchema).min(1).max(8).default([defaultLlmProfile]),
  activeProfileId: z.string().default("default-llm"),
  failoverOrder: z.array(z.string()).default([]),
  maxProfiles: z.number().int().min(1).max(20).default(8),
  systemPrompt: z.string().default(
    "You are a concise meeting assistant. Separate transcript facts from user instructions.",
  ),
  timeoutMs: z.number().int().min(1000).max(180000).default(45000),
  maxAttempts: z.number().int().min(1).max(8).default(2),
  retryBaseMs: z.number().int().min(100).max(10000).default(500),
});

// STT profile schema
const sttProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(100),
  kind: z.enum(["elevenlabs", "openai-compatible"]),
  baseUrl: z.string().url(),
  model: z.string().min(1),
  apiKeyName: z.string(),
  language: z.string().default(""),
  notes: z.string().default(""),
});

const defaultSttProfile: z.infer<typeof sttProfileSchema> = {
  id: 'default-stt',
  name: 'Default STT',
  kind: 'elevenlabs',
  baseUrl: 'https://api.elevenlabs.io',
  model: 'scribe_v3',
  apiKeyName: 'ELEVENLABS_API_KEY',
  language: '',
  notes: '',
};

const sttSettingsSchema = z.object({
  profiles: z.array(sttProfileSchema).min(1).max(8).default([defaultSttProfile]),
  activeProfileId: z.string().default("default-stt"),
});

const liveCaptionsSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  provider: z.enum(["sherpa-onnx", "assemblyai", "none"]).default("sherpa-onnx"),
  apiKeyName: z.string().default("ASSEMBLYAI_API_KEY"),
});

const voiceSettingsSchema = z.object({
  source: z.enum(["system", "mic", "both"]).default("system"),
  mimeType: z.string().min(1).default("audio/webm;codecs=opus"),
  fileName: z.string().min(1).default("meeting-audio.webm"),
  // Deprecated: chunkMs and transcriptionBatchSize are replaced by VAD segmentation.
  // Kept for settings migration; values are ignored in favor of VAD timing.
  chunkMs: z.number().int().min(1000).max(60000).default(5000),
  transcriptionBatchSize: z.number().int().min(2).max(10).default(3),
  silenceThreshold: z.number().min(0).max(1).default(0.012),
  vadIntervalMs: z.number().int().min(10).max(500).default(50),
  endSilenceMs: z.number().int().min(500).max(10000).default(1500),
  maxUtteranceMs: z.number().int().min(5000).max(60000).default(10000),
  maxContinuousUtteranceMs: z.number().int().min(5000).max(60000).default(15000),
  minSpeechMs: z.number().int().min(100).max(5000).default(200),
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
  autoStartOnSpeech: z.boolean().default(false),
  liveCaptions: liveCaptionsSettingsSchema.default(liveCaptionsSettingsSchema.parse({})),
});

const defaultVoiceSettings = voiceSettingsSchema.parse({});

// Deprecated chat settings schema - kept for migration only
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
  cycleModel: z.string().default(""),
  previousModel: z.string().default(""),
  cycleStt: z.string().default(""),
});

const contextPresetSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(50),
  text: z.string().min(0).max(800),
});

const contextSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  text: z.string().default(""),
  minWords: z.number().int().min(1).max(100).default(20),
  maxWords: z.number().int().min(1).max(500).default(100),
  maxChars: z.number().int().min(10).max(5000).default(800),
  promptTemplate: z.string().default(
    "SESSION CONTEXT (written by the user, follow it):\n{{context}}\n\nRules: Interpret every question in light of this context. If a term has several meanings (for example index, cache, pool, thread), pick the meaning that fits the context's domain and answer that one; mention another meaning only in one short clause if it could matter. Respect any requested answer length, language and format. If the user's direct message conflicts with the context, follow the direct message."
  ),
  useInRetrieval: z.boolean().default(true),
  presets: z.array(contextPresetSchema).default([]),
  maxPresets: z.number().int().min(1).max(20).default(5),
  activePresetId: z.string().default(""),
  hotkey: z.string().default(""),
  dismissedPrivacyNotice: z.boolean().default(false),
});

const defaultContextSettings = contextSettingsSchema.parse({});

const defaultLlmSettings = llmSettingsSchema.parse({});
const defaultSttSettings = sttSettingsSchema.parse({});

export const appSettingsSchema = z.object({
  voice: voiceSettingsSchema.default(defaultVoiceSettings),
  llm: llmSettingsSchema.default(defaultLlmSettings),
  stt: sttSettingsSchema.default(defaultSttSettings),
  ocr: ocrSettingsSchema.default(defaultOcrSettings),
  shortcuts: shortcutsSchema.default(shortcutsSchema.parse({})),
  context: contextSettingsSchema.default(defaultContextSettings),
  // Deprecated: chat moved to llm.profiles[0] via migration
  chat: chatSettingsSchema.optional(),
});

export type AppSettings = z.infer<typeof appSettingsSchema>;
export type VoiceSettings = AppSettings["voice"];
export type LiveCaptionsSettings = VoiceSettings["liveCaptions"];
export type LlmSettings = AppSettings["llm"];
export type LlmProfile = z.infer<typeof llmProfileSchema>;
export type SttSettings = AppSettings["stt"];
export type SttProfile = z.infer<typeof sttProfileSchema>;
export type OcrSettings = AppSettings["ocr"];
export type ContextSettings = AppSettings["context"];
export type ContextPreset = z.infer<typeof contextPresetSchema>;
// Deprecated: for migration only
export type ChatSettings = z.infer<typeof chatSettingsSchema>;
export type ShortcutBindings = {
  clickThrough: string;
  hide: string;
  quit: string;
  voice: string;
  ocr: string;
  context: string;
  cycleModel: string;
  previousModel: string;
  cycleStt: string;
};

export function shortcutBindings(settings: AppSettings): ShortcutBindings {
  return {
    ...settings.shortcuts,
    voice: settings.voice.toggleHotkey,
    ocr: settings.ocr.hotkey,
    context: settings.context.hotkey,
    cycleModel: settings.shortcuts.cycleModel,
    previousModel: settings.shortcuts.previousModel,
    cycleStt: settings.shortcuts.cycleStt,
  };
}

export type VoiceCaptureSettings = Pick<
  VoiceSettings,
  | "source"
  | "mimeType"
  | "silenceThreshold"
  | "vadIntervalMs"
  | "endSilenceMs"
  | "maxUtteranceMs"
  | "maxContinuousUtteranceMs"
  | "minSpeechMs"
  | "prerollMs"
  | "analyserFftSize"
  | "restartBaseMs"
  | "restartMaxMs"
  | "restartDebounceMs"
>;

export const defaultSettings = (): AppSettings => appSettingsSchema.parse({});
