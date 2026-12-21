import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { PhoneBridgeCallbacks } from './coreHandlers';
import { handleCorePhoneApi } from './coreHandlers';
import type { PhoneRemoteCallbacks } from './handlers';
export type { PhoneRemoteCallbacks } from './handlers';
import {
  handleProvidersLlmGet,
  handleProvidersSttGet,
  handleProviderPresetsGet,
  handleProviderAddPost,
  handleSwitchLlmPost,
  handleSwitchSttPost,
  handleVoiceSettingsGet,
  handleVoiceSettingsPost,
  handleContextGet,
  handleContextPost,
} from './handlers';

export async function routePhoneRemoteRequest(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  token: Buffer,
  callbacks: PhoneRemoteCallbacks,
  core: PhoneBridgeCallbacks,
  expectedOrigin: string
): Promise<boolean> {
  if (!pathname.startsWith('/api/')) return false;
  const suppliedOrigin = req.headers.origin;
  if ((req.method === 'POST' && suppliedOrigin !== expectedOrigin)
    || (suppliedOrigin !== undefined && suppliedOrigin !== expectedOrigin)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Origin rejected');
    return true;
  }
  const authorization = req.headers.authorization ?? '';
  const suppliedToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const tokenBytes = /^[0-9a-f]{64}$/i.test(suppliedToken) ? Buffer.from(suppliedToken, 'hex') : Buffer.alloc(0);
  if (tokenBytes.length !== token.length || !timingSafeEqual(tokenBytes, token)) {
    res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('Pairing token rejected');
    return true;
  }

  if (await handleCorePhoneApi(req, res, pathname, core)) return true;
  if (req.method === 'GET' && pathname === '/api/providers/presets') {
    handleProviderPresetsGet(callbacks, res);
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/providers/add-llm') {
    handleProviderAddPost('llm', req, res, callbacks);
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/providers/add-stt') {
    handleProviderAddPost('stt', req, res, callbacks);
    return true;
  }
  // GET /api/providers/llm
  if (req.method === 'GET' && pathname === '/api/providers/llm') {
    handleProvidersLlmGet(req, res, token, callbacks);
    return true;
  }

  // GET /api/providers/stt
  if (req.method === 'GET' && pathname === '/api/providers/stt') {
    handleProvidersSttGet(req, res, token, callbacks);
    return true;
  }

  // POST /api/providers/switch-llm
  if (req.method === 'POST' && pathname === '/api/providers/switch-llm') {
    handleSwitchLlmPost(req, res, token, callbacks);
    return true;
  }

  // POST /api/providers/switch-stt
  if (req.method === 'POST' && pathname === '/api/providers/switch-stt') {
    handleSwitchSttPost(req, res, token, callbacks);
    return true;
  }

  // GET /api/voice/settings
  if (req.method === 'GET' && pathname === '/api/voice/settings') {
    handleVoiceSettingsGet(req, res, token, callbacks);
    return true;
  }

  // POST /api/voice/settings
  if (req.method === 'POST' && pathname === '/api/voice/settings') {
    handleVoiceSettingsPost(req, res, token, callbacks);
    return true;
  }

  // GET /api/context
  if (req.method === 'GET' && pathname === '/api/context') {
    handleContextGet(req, res, token, callbacks);
    return true;
  }

  // POST /api/context
  if (req.method === 'POST' && pathname === '/api/context') {
    handleContextPost(req, res, token, callbacks);
    return true;
  }

  return false;
}
