import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ChatMessage, ChatQuota, LiveCaptionLine, OcrSnapshot, VoiceState, VoiceTranscript } from '../../../shared/voiceProtocol';
import type { RemoteAction } from '../phoneBridge';
import type { PhoneRemoteCallbacks } from './handlers';

export type PhoneBridgeCallbacks = Pick<
  PhoneRemoteCallbacks,
  'getProviderPresets' | 'addLlmProvider' | 'addSttProvider'
  | 'getLlmProviders' | 'getSttProviders' | 'switchLlmProvider' | 'switchSttProvider'
  | 'getVoiceSettings' | 'saveVoiceSettings' | 'getContext' | 'saveContext' | 'getInterviewQaInfo' | 'importInterviewQa'
> & {
  getClickThrough: () => boolean;
  getVoiceState: () => VoiceState;
  getTranscripts: () => VoiceTranscript[];
  getLiveCaptions: () => LiveCaptionLine[];
  getChatMessages: () => ChatMessage[];
  isChatConfigured: () => Promise<boolean>;
  getOcr: () => OcrSnapshot;
  getChatFocus: () => { id: string; revision: number } | null;
  getApiKeys: () => Promise<Array<{ name: string; label: string; value: string }>>;
  saveApiKey: (name: string, value: string) => Promise<{ success: boolean; error?: string }>;
  verifyApiKey: (name: string, value: string) => Promise<{ valid: boolean; error?: string }>;
  getQuota: () => ChatQuota | null;
  onAction: (action: RemoteAction) => void;
};

function respond(res: ServerResponse, status: number, body: string, contentType = 'text/plain; charset=utf-8'): void {
  if (res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

async function readJson(req: IncomingMessage, res: ServerResponse, maxBytes: number): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const raw of req) {
    const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    bytes += chunk.length;
    if (bytes > maxBytes) {
      respond(res, 413, 'Request too large');
      return null;
    }
    chunks.push(chunk);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid object');
    return value as Record<string, unknown>;
  } catch {
    respond(res, 400, 'Invalid JSON');
    return null;
  }
}

function sendJson(res: ServerResponse, value: unknown): void {
  respond(res, 200, JSON.stringify(value), 'application/json; charset=utf-8');
}

export async function handleCorePhoneApi(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  callbacks: PhoneBridgeCallbacks,
): Promise<boolean> {
  if (req.method === 'GET' && pathname === '/api/state') {
    try {
      const chatConfigured = await callbacks.isChatConfigured();
      sendJson(res, {
        clickThrough: callbacks.getClickThrough(),
        listening: callbacks.getVoiceState().state === 'listening',
        chatConfigured,
        chatFocus: callbacks.getChatFocus(),
        quota: callbacks.getQuota(),
      });
      return true;
    } catch {
      sendJson(res, {
        clickThrough: callbacks.getClickThrough(),
        listening: callbacks.getVoiceState().state === 'listening',
        chatConfigured: false,
        chatFocus: callbacks.getChatFocus(),
        quota: callbacks.getQuota(),
      });
      return true;
    }
  }
  if (req.method === 'GET' && pathname === '/api/transcripts') { sendJson(res, callbacks.getTranscripts()); return true; }
  if (req.method === 'GET' && pathname === '/api/live-captions') { sendJson(res, callbacks.getLiveCaptions()); return true; }
  if (req.method === 'GET' && pathname === '/api/chat') { sendJson(res, callbacks.getChatMessages()); return true; }
  if (req.method === 'GET' && pathname === '/api/ocr') { sendJson(res, callbacks.getOcr()); return true; }
  if (req.method === 'GET' && pathname === '/api/interview-qa') { sendJson(res, callbacks.getInterviewQaInfo()); return true; }
  if (req.method === 'POST' && pathname === '/api/interview-qa/import') {
    const payload = await readJson(req, res, 4_300_000);
    if (!payload) return true;
    if (typeof payload.fileName !== 'string' || payload.fileName.length > 200
      || typeof payload.jsonText !== 'string' || Buffer.byteLength(payload.jsonText, 'utf8') > 2 * 1024 * 1024) {
      respond(res, 400, 'Invalid interview Q&A upload');
      return true;
    }
    try { sendJson(res, await callbacks.importInterviewQa(payload.fileName, payload.jsonText)); }
    catch { respond(res, 500, 'Could not import interview Q&A'); }
    return true;
  }
  if (req.method === 'GET' && pathname === '/api/keys') {
    try { sendJson(res, await callbacks.getApiKeys()); } catch { respond(res, 500, 'Internal error'); }
    return true;
  }
  if (req.method === 'POST' && (pathname === '/api/verify-key' || pathname === '/api/save-key')) {
    const payload = await readJson(req, res, 10000);
    if (!payload) return true;
    if (typeof payload.name !== 'string' || payload.name.length > 100 || typeof payload.value !== 'string' || payload.value.length > 8000) {
      respond(res, 400, 'Invalid request');
      return true;
    }
    try {
      const result = pathname === '/api/verify-key'
        ? await callbacks.verifyApiKey(payload.name, payload.value)
        : await callbacks.saveApiKey(payload.name, payload.value);
      sendJson(res, result);
    } catch { respond(res, 500, 'Internal error'); }
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/action') {
    const payload = await readJson(req, res, 310000);
    if (!payload) return true;
    const action = payload.type;
    if (action === 'ocrCapture') callbacks.onAction({ type: 'ocrCapture' });
    else if (action === 'ocrSend' && typeof payload.id === 'string' && payload.id.length <= 80
      && typeof payload.text === 'string' && payload.text.trim().length > 0 && payload.text.length <= 50000) {
      callbacks.onAction({ type: 'ocrSend', id: payload.id, text: payload.text, includeTranscript: payload.includeTranscript === true });
    } else if (action === 'toggleListening' || action === 'askAI' || action === 'clearVoiceHistory') callbacks.onAction({ type: action });
    else if (action === 'clickThrough' && typeof payload.enabled === 'boolean') callbacks.onAction({ type: 'clickThrough', enabled: payload.enabled });
    else if (action === 'scrollTo' && typeof payload.progress === 'number' && Number.isFinite(payload.progress)
      && payload.progress >= 0 && payload.progress <= 1
      && (payload.view === undefined || payload.view === 'transcript' || payload.view === 'chat')) {
      callbacks.onAction({ type: 'scrollTo', progress: payload.progress, view: payload.view === 'chat' ? 'chat' : 'transcript' });
    } else if (action === 'message' && typeof payload.text === 'string' && payload.text.trim().length > 0
      && payload.text.length <= 5000 && (payload.forAi === undefined || typeof payload.forAi === 'boolean')) {
      callbacks.onAction({ type: 'message', text: payload.text.trim(), forAi: payload.forAi === true });
    } else {
      respond(res, 400, 'Invalid action');
      return true;
    }
    respond(res, 200, 'OK');
    return true;
  }
  return false;
}
