import type { VoiceSettings } from '../../shared/settings';
import type { SttProvider, SttRequest } from './sttProvider';
import { ProviderHttpError } from './sttProvider';

const ASSEMBLYAI_API = 'https://api.assemblyai.com/v2';

type UploadResponse = { upload_url?: unknown };
type StartResponse = { id?: unknown };
type TranscriptResponse = { status?: unknown; text?: unknown; error?: unknown };

function waitForNextPoll(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', abort);
    const timer = setTimeout(() => { cleanup(); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); cleanup(); reject(signal.reason ?? new Error('Transcription cancelled.')); };
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

async function requestError(response: Response): Promise<ProviderHttpError> {
  let detail = '';
  try {
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') detail = body.error.slice(0, 300);
  } catch { /* Use the HTTP status when AssemblyAI has no JSON error body. */ }
  return new ProviderHttpError(response.status, detail || 'AssemblyAI rejected the transcription request.');
}

export class AssemblyAiSttProvider implements SttProvider {
  async transcribe(request: SttRequest, settings: VoiceSettings, apiKey: string | null): Promise<string> {
    if (!apiKey) throw new Error('AssemblyAI requires an API key.');
    const headers = { authorization: apiKey };
    const uploadResponse = await fetch(`${ASSEMBLYAI_API}/upload`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/octet-stream' },
      body: new Blob([Buffer.from(request.audio)], { type: request.mime || 'application/octet-stream' }),
      signal: request.signal,
    });
    if (!uploadResponse.ok) throw await requestError(uploadResponse);
    const upload = await uploadResponse.json() as UploadResponse;
    if (typeof upload.upload_url !== 'string') throw new Error('AssemblyAI did not return an uploaded audio URL.');

    const startResponse = await fetch(`${ASSEMBLYAI_API}/transcript`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ audio_url: upload.upload_url, ...(request.language ? { language_code: request.language } : {}), speaker_labels: true }),
      signal: request.signal,
    });
    if (!startResponse.ok) throw await requestError(startResponse);
    const started = await startResponse.json() as StartResponse;
    if (typeof started.id !== 'string') throw new Error('AssemblyAI did not return a transcript ID.');

    const deadline = Date.now() + settings.timeoutMs;
    while (Date.now() < deadline) {
      const response = await fetch(`${ASSEMBLYAI_API}/transcript/${encodeURIComponent(started.id)}`, { headers, signal: request.signal });
      if (!response.ok) throw await requestError(response);
      const transcript = await response.json() as TranscriptResponse;
      if (transcript.status === 'completed') return typeof transcript.text === 'string' ? transcript.text.trim() : '';
      if (transcript.status === 'error') throw new Error(typeof transcript.error === 'string' ? transcript.error : 'AssemblyAI transcription failed.');
      await waitForNextPoll(750, request.signal);
    }
    throw new Error('AssemblyAI transcription timed out.');
  }
}
