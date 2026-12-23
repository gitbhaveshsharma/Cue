import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import type { ChatMessage, ChatQuota, LiveCaptionLine, OcrSnapshot, VoiceState, VoiceTranscript } from '../../shared/voiceProtocol';
import { routePhoneRemoteRequest, type PhoneRemoteCallbacks } from './phoneRemote/router';
import { getPhoneRemoteTemplate } from './phoneRemote/template';

export type RemoteAction =
  | { type: 'scrollTo'; progress: number; view: 'transcript' | 'chat' }
  | { type: 'message'; text: string; forAi: boolean }
  | { type: 'clickThrough'; enabled: boolean }
  | { type: 'toggleListening' }
  | { type: 'askAI' }
  | { type: 'clearVoiceHistory' }
  | { type: 'ocrCapture' }
  | { type: 'ocrSend'; id: string; text: string; includeTranscript: boolean };

export type PhonePairing = {
  url: string;
  host: string;
};

function privateIpv4Addresses(): string[] {
  const result: string[] = [];
  for (const records of Object.values(os.networkInterfaces())) {
    for (const record of records ?? []) {
      if (record.family !== 'IPv4' || record.internal) continue;
      const ip = record.address;
      if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) {
        result.push(ip);
      }
    }
  }
  return result;
}

function respond(res: ServerResponse, status: number, body: string, contentType = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  });
  res.end(body);
}

export class PhoneBridge {
  private server: Server | null = null;
  private token = randomBytes(32);
  private pairing: PhonePairing | null = null;

  constructor(
    private readonly onAction: (action: RemoteAction) => void,
    private readonly getClickThrough: () => boolean,
    private readonly getVoiceState: () => VoiceState,
    private readonly getTranscripts: () => VoiceTranscript[],
    private readonly getLiveCaptions: () => LiveCaptionLine[],
    private readonly getChatMessages: () => ChatMessage[],
    private readonly isChatConfigured: () => Promise<boolean>,
    private readonly getOcr: () => OcrSnapshot,
    private readonly getChatFocus: () => { id: string; revision: number } | null,
    private readonly getApiKeys: () => Promise<Array<{ name: string; label: string; value: string }>>,
    private readonly saveApiKey: (name: string, value: string) => Promise<{ success: boolean; error?: string }>,
    private readonly verifyApiKey: (name: string, value: string) => Promise<{ valid: boolean; error?: string }>,
    private readonly getQuota: () => ChatQuota | null,
    private readonly phoneRemoteCallbacks: PhoneRemoteCallbacks,
  ) {}

  async start(): Promise<PhonePairing> {
    if (this.server && this.pairing) return this.pairing;
    const hosts = privateIpv4Addresses();
    if (hosts.length === 0) throw new Error('No private IPv4 network address is available. Connect to a private Wi-Fi or LAN network.');

    this.token = randomBytes(32);
    const expectedHost = hosts[0];
    const server = createServer((req, res) => this.handleRequest(req, res, expectedHost));
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error);
      server.once('error', onError);
      server.listen(0, expectedHost, () => {
        server.off('error', onError);
        resolve();
      });
    });
    this.server = server;
    const address = server.address();
    if (!address || typeof address === 'string') {
      await this.stop();
      throw new Error('Could not determine the phone companion address.');
    }
    const origin = `http://${expectedHost}:${address.port}`;
    this.pairing = { url: `${origin}/?token=${this.token.toString('hex')}`, host: origin };
    return this.pairing;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.pairing = null;
    this.token.fill(0);
    if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private getCoreCallbacks(): import('./phoneRemote/coreHandlers').PhoneBridgeCallbacks {
    return {
      ...this.phoneRemoteCallbacks,
      getClickThrough: this.getClickThrough,
      getVoiceState: this.getVoiceState,
      getTranscripts: this.getTranscripts,
      getLiveCaptions: this.getLiveCaptions,
      getChatMessages: this.getChatMessages,
      isChatConfigured: this.isChatConfigured,
      getOcr: this.getOcr,
      getChatFocus: this.getChatFocus,
      getApiKeys: this.getApiKeys,
      saveApiKey: this.saveApiKey,
      verifyApiKey: this.verifyApiKey,
      getQuota: this.getQuota,
      onAction: this.onAction,
    };
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse, expectedHost: string): Promise<void> {
    const address = this.server?.address();
    const port = address && typeof address !== 'string' ? address.port : 0;
    const origin = `http://${expectedHost}:${port}`;
    const hostHeader = req.headers.host;
    if (hostHeader !== `${expectedHost}:${port}`) return respond(res, 403, 'Forbidden');

    const requestUrl = new URL(req.url ?? '/', origin);
    if (req.method === 'GET' && requestUrl.pathname === '/') {
      return respond(res, 200, getPhoneRemoteTemplate(), 'text/html; charset=utf-8');
    }
    try {
      const handled = await routePhoneRemoteRequest(
        req, res, requestUrl.pathname, this.token, this.phoneRemoteCallbacks, this.getCoreCallbacks(), origin,
      );
      if (!handled) respond(res, 404, 'Not found');
    } catch {
      respond(res, 500, 'Internal error');
    }
  }
}
