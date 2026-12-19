import type { VoiceSettings } from '../../shared/settings';

export type SttRequest = {
  audio: Uint8Array;
  mime: string;
  language?: string;
  prompt?: string;
  signal: AbortSignal;
};

export interface SttProvider {
  transcribe(request: SttRequest, settings: VoiceSettings, apiKey: string | null): Promise<string>;
}

export class ProviderHttpError extends Error {
  constructor(readonly status: number, message: string, readonly code: string | null = null) {
    super(message);
    this.name = 'ProviderHttpError';
  }
}

export class AudioFormatError extends Error {
  constructor() {
    super('The recording is missing its WebM header.');
    this.name = 'AudioFormatError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function endpoint(baseUrl: string, pathPart: string): string {
  return new URL(pathPart, `${baseUrl.replace(/\/+$/, '')}/`).toString();
}

function audioUpload(request: SttRequest, configuredName: string): { blob: Blob; name: string } {
  const mime = request.mime.split(';', 1)[0]?.trim().toLowerCase() || 'application/octet-stream';
  if (mime === 'audio/webm' && ![0x1a, 0x45, 0xdf, 0xa3].every((byte, index) => request.audio[index] === byte)) {
    throw new AudioFormatError();
  }
  const extensions: Record<string, string> = {
    'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg',
    'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mpeg': 'mp3',
  };
  const extension = extensions[mime];
  const name = extension ? `${configuredName.replace(/\.[^.]+$/, '')}.${extension}` : configuredName;
  return { blob: new Blob([Buffer.from(request.audio)], { type: mime }), name };
}

async function responseErrorCode(response: Response): Promise<string | null> {
  try {
    const payload: unknown = await response.json();
    if (!isRecord(payload)) return null;
    const detail = payload.detail;
    if (Array.isArray(detail)) return 'validation_error';
    const candidates = isRecord(detail)
      ? [detail.status, detail.code, detail.type]
      : [payload.status, payload.code, detail];
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && /^[a-z][a-z0-9_]{1,63}$/i.test(candidate)) return candidate.toLowerCase();
    }
  } catch { /* The provider may return a non-JSON error body. */ }
  return null;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('Request aborted'));
    };
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

export class OpenAiCompatibleSttProvider implements SttProvider {
  async transcribe(request: SttRequest, settings: VoiceSettings, apiKey: string | null): Promise<string> {
    for (let attempt = 1; attempt <= settings.maxAttempts; attempt += 1) {
      const form = new FormData();
      const upload = audioUpload(request, settings.fileName);
      form.append('file', upload.blob, upload.name);
      form.append('model', settings.model);
      if (request.language) form.append('language', request.language);
      if (request.prompt) form.append('prompt', request.prompt);
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(settings.timeoutMs)]);
      let response: Response;
      try {
        response = await fetch(endpoint(settings.baseUrl, 'audio/transcriptions'), {
          method: 'POST',
          headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
          body: form,
          signal,
        });
      } catch (error) {
        throw error;
      }

      if (response.ok) {
        const payload: unknown = await response.json();
        if (isRecord(payload) && typeof payload.text === 'string') return payload.text.trim();
        throw new Error('The transcription provider returned an invalid response.');
      }

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= settings.maxAttempts) {
        throw new ProviderHttpError(response.status, 'The transcription provider rejected the request.', await responseErrorCode(response));
      }
      await response.body?.cancel().catch(() => undefined);
      const delay = Math.min(settings.retryBaseMs * (2 ** (attempt - 1)), settings.retryMaxMs);
      await wait(delay, request.signal);
    }
    throw new Error('Transcription attempts were exhausted.');
  }
}

export class ElevenLabsSttProvider implements SttProvider {
  async transcribe(request: SttRequest, settings: VoiceSettings, apiKey: string | null): Promise<string> {
    if (!apiKey) throw new Error('ElevenLabs requires an API key.');
    for (let attempt = 1; attempt <= settings.maxAttempts; attempt += 1) {
      const form = new FormData();
      const upload = audioUpload(request, settings.fileName);
      form.append('file', upload.blob, upload.name);
      form.append('model_id', settings.model);
      if (request.language) form.append('language_code', request.language);
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(settings.timeoutMs)]);
      const response = await fetch(endpoint(settings.baseUrl, 'v1/speech-to-text'), {
        method: 'POST',
        headers: { 'xi-api-key': apiKey },
        body: form,
        signal,
      });

      if (response.ok) {
        const payload: unknown = await response.json();
        if (isRecord(payload) && typeof payload.text === 'string') return payload.text.trim();
        throw new Error('ElevenLabs returned an invalid transcription response.');
      }

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= settings.maxAttempts) {
        throw new ProviderHttpError(response.status, 'The transcription provider rejected the request.', await responseErrorCode(response));
      }
      await response.body?.cancel().catch(() => undefined);
      const delay = Math.min(settings.retryBaseMs * (2 ** (attempt - 1)), settings.retryMaxMs);
      await wait(delay, request.signal);
    }
    throw new Error('Transcription attempts were exhausted.');
  }
}

export class ConfiguredSttProvider implements SttProvider {
  private readonly elevenLabs = new ElevenLabsSttProvider();
  private readonly openAi = new OpenAiCompatibleSttProvider();

  transcribe(request: SttRequest, settings: VoiceSettings, apiKey: string | null): Promise<string> {
    return settings.provider === 'elevenlabs'
      ? this.elevenLabs.transcribe(request, settings, apiKey)
      : this.openAi.transcribe(request, settings, apiKey);
  }
}
