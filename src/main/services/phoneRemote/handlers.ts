import type { IncomingMessage, ServerResponse } from 'node:http';
import type { InterviewQaInfo, InterviewQaImportResult } from '../../../shared/interviewQa';

export type PhoneRemoteCallbacks = {
  getProviderPresets: () => Promise<{ llm: Array<{ name: string; model: string; notes: string; requiresApiKey: boolean }>; stt: Array<{ name: string; model: string; notes: string; requiresApiKey: boolean }> }>;
  addLlmProvider: (preset: string, apiKey: string) => Promise<{ success: boolean; error?: string }>;
  addSttProvider: (preset: string, apiKey: string) => Promise<{ success: boolean; error?: string }>;
  getLlmProviders: () => Promise<Array<{ id: string; name: string; model: string; active: boolean }>>;
  getSttProviders: () => Promise<Array<{ id: string; name: string; model: string; active: boolean }>>;
  switchLlmProvider: (profileId: string) => Promise<{ success: boolean; error?: string }>;
  switchSttProvider: (profileId: string) => Promise<{ success: boolean; error?: string }>;
  getVoiceSettings: () => Promise<{ enabled: boolean; provider: string }>;
  saveVoiceSettings: (enabled: boolean, provider: string) => Promise<{ success: boolean; error?: string }>;
  getContext: () => Promise<{ enabled: boolean; text: string }>;
  saveContext: (text: string) => Promise<{ success: boolean; error?: string }>;
  getInterviewQaInfo: () => InterviewQaInfo;
  importInterviewQa: (fileName: string, jsonText: string) => Promise<InterviewQaImportResult>;
};

export function handleProviderPresetsGet(callbacks: PhoneRemoteCallbacks, res: ServerResponse): void {
  void callbacks.getProviderPresets()
    .then((presets) => respond(res, 200, JSON.stringify(presets), 'application/json; charset=utf-8'))
    .catch(() => respond(res, 500, 'Could not load provider presets'));
}

export function handleProviderAddPost(
  kind: 'llm' | 'stt',
  req: IncomingMessage,
  res: ServerResponse,
  callbacks: PhoneRemoteCallbacks,
): void {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => {
    body += chunk;
    if (body.length > 10000) {
      respond(res, 413, 'Request too large');
      req.destroy();
    }
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    try {
      const payload = JSON.parse(body) as { preset?: unknown; apiKey?: unknown };
      if (typeof payload.preset !== 'string' || payload.preset.length > 100 || typeof payload.apiKey !== 'string' || payload.apiKey.length > 8000) {
        respond(res, 400, 'Invalid provider data');
        return;
      }
      const add = kind === 'llm' ? callbacks.addLlmProvider : callbacks.addSttProvider;
      void add(payload.preset, payload.apiKey)
        .then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8'))
        .catch(() => respond(res, 500, 'Could not add provider'));
    } catch {
      respond(res, 400, 'Invalid JSON');
    }
  });
}

function respond(res: ServerResponse, status: number, body: string, contentType = 'text/plain; charset=utf-8'): void {
  if (res.writableEnded) return;
  res.writeHead(status, { 'content-type': contentType });
  res.end(body);
}

export function handleProvidersLlmGet(
  req: IncomingMessage,
  res: ServerResponse,
  token: Buffer,
  callbacks: PhoneRemoteCallbacks
): void {
  const authorization = req.headers.authorization ?? '';
  const tokenStr = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const tokenBuf = Buffer.from(tokenStr, 'hex');
  if (tokenBuf.length !== token.length || !tokenBuf.equals(token)) {
    return respond(res, 401, 'Pairing token rejected');
  }
  void callbacks.getLlmProviders()
    .then((providers) => respond(res, 200, JSON.stringify(providers), 'application/json; charset=utf-8'))
    .catch(() => respond(res, 500, 'Internal error'));
}

export function handleProvidersSttGet(
  req: IncomingMessage,
  res: ServerResponse,
  token: Buffer,
  callbacks: PhoneRemoteCallbacks
): void {
  const authorization = req.headers.authorization ?? '';
  const tokenStr = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const tokenBuf = Buffer.from(tokenStr, 'hex');
  if (tokenBuf.length !== token.length || !tokenBuf.equals(token)) {
    return respond(res, 401, 'Pairing token rejected');
  }
  void callbacks.getSttProviders()
    .then((providers) => respond(res, 200, JSON.stringify(providers), 'application/json; charset=utf-8'))
    .catch(() => respond(res, 500, 'Internal error'));
}

export function handleSwitchLlmPost(
  req: IncomingMessage,
  res: ServerResponse,
  token: Buffer,
  callbacks: PhoneRemoteCallbacks
): void {
  const authorization = req.headers.authorization ?? '';
  const tokenStr = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const tokenBuf = Buffer.from(tokenStr, 'hex');
  if (tokenBuf.length !== token.length || !tokenBuf.equals(token)) {
    return respond(res, 401, 'Pairing token rejected');
  }
  
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => {
    body += chunk;
    if (body.length > 10000) req.destroy();
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    try {
      const payload = JSON.parse(body) as { profileId?: unknown };
      if (typeof payload.profileId === 'string') {
        void callbacks.switchLlmProvider(payload.profileId)
          .then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8'))
          .catch(() => respond(res, 500, 'Internal error'));
      } else {
        respond(res, 400, 'Invalid request');
      }
    } catch {
      respond(res, 400, 'Invalid JSON');
    }
  });
}

export function handleSwitchSttPost(
  req: IncomingMessage,
  res: ServerResponse,
  token: Buffer,
  callbacks: PhoneRemoteCallbacks
): void {
  const authorization = req.headers.authorization ?? '';
  const tokenStr = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const tokenBuf = Buffer.from(tokenStr, 'hex');
  if (tokenBuf.length !== token.length || !tokenBuf.equals(token)) {
    return respond(res, 401, 'Pairing token rejected');
  }
  
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => {
    body += chunk;
    if (body.length > 10000) req.destroy();
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    try {
      const payload = JSON.parse(body) as { profileId?: unknown };
      if (typeof payload.profileId === 'string') {
        void callbacks.switchSttProvider(payload.profileId)
          .then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8'))
          .catch(() => respond(res, 500, 'Internal error'));
      } else {
        respond(res, 400, 'Invalid request');
      }
    } catch {
      respond(res, 400, 'Invalid JSON');
    }
  });
}

export function handleVoiceSettingsGet(
  req: IncomingMessage,
  res: ServerResponse,
  token: Buffer,
  callbacks: PhoneRemoteCallbacks
): void {
  const authorization = req.headers.authorization ?? '';
  const tokenStr = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const tokenBuf = Buffer.from(tokenStr, 'hex');
  if (tokenBuf.length !== token.length || !tokenBuf.equals(token)) {
    return respond(res, 401, 'Pairing token rejected');
  }
  void callbacks.getVoiceSettings()
    .then((settings) => respond(res, 200, JSON.stringify(settings), 'application/json; charset=utf-8'))
    .catch(() => respond(res, 500, 'Internal error'));
}

export function handleVoiceSettingsPost(
  req: IncomingMessage,
  res: ServerResponse,
  token: Buffer,
  callbacks: PhoneRemoteCallbacks
): void {
  const authorization = req.headers.authorization ?? '';
  const tokenStr = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const tokenBuf = Buffer.from(tokenStr, 'hex');
  if (tokenBuf.length !== token.length || !tokenBuf.equals(token)) {
    return respond(res, 401, 'Pairing token rejected');
  }
  
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => {
    body += chunk;
    if (body.length > 10000) req.destroy();
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    try {
      const payload = JSON.parse(body) as { enabled?: unknown; provider?: unknown };
      if (typeof payload.enabled === 'boolean' && typeof payload.provider === 'string') {
        void callbacks.saveVoiceSettings(payload.enabled, payload.provider)
          .then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8'))
          .catch(() => respond(res, 500, 'Internal error'));
      } else {
        respond(res, 400, 'Invalid request');
      }
    } catch {
      respond(res, 400, 'Invalid JSON');
    }
  });
}

export function handleContextGet(
  req: IncomingMessage,
  res: ServerResponse,
  token: Buffer,
  callbacks: PhoneRemoteCallbacks
): void {
  const authorization = req.headers.authorization ?? '';
  const tokenStr = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const tokenBuf = Buffer.from(tokenStr, 'hex');
  if (tokenBuf.length !== token.length || !tokenBuf.equals(token)) {
    return respond(res, 401, 'Pairing token rejected');
  }
  void callbacks.getContext()
    .then((context) => respond(res, 200, JSON.stringify(context), 'application/json; charset=utf-8'))
    .catch(() => respond(res, 500, 'Internal error'));
}

export function handleContextPost(
  req: IncomingMessage,
  res: ServerResponse,
  token: Buffer,
  callbacks: PhoneRemoteCallbacks
): void {
  const authorization = req.headers.authorization ?? '';
  const tokenStr = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const tokenBuf = Buffer.from(tokenStr, 'hex');
  if (tokenBuf.length !== token.length || !tokenBuf.equals(token)) {
    return respond(res, 401, 'Pairing token rejected');
  }
  
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => {
    body += chunk;
    if (body.length > 50000) req.destroy();
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    try {
      const payload = JSON.parse(body) as { text?: unknown };
      if (typeof payload.text === 'string') {
        void callbacks.saveContext(payload.text)
          .then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8'))
          .catch(() => respond(res, 500, 'Internal error'));
      } else {
        respond(res, 400, 'Invalid request');
      }
    } catch {
      respond(res, 400, 'Invalid JSON');
    }
  });
}
