import type { ChatSettings } from '../../shared/settings';
import type { ChatQuota } from '../../shared/voiceProtocol';
import { ProviderHttpError } from './sttProvider';

export type ChatTurn = { role: 'system' | 'user' | 'assistant'; content: string };

export type ChatProviderHooks = {
  onDelta: (delta: string) => void;
  onQuota: (quota: ChatQuota) => void;
};

export interface ChatProvider {
  complete(
    turns: ChatTurn[],
    settings: ChatSettings,
    apiKey: string | null,
    signal: AbortSignal,
    hooks: ChatProviderHooks,
  ): Promise<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function endpoint(baseUrl: string): string {
  return new URL('chat/completions', `${baseUrl.replace(/\/+$/, '')}/`).toString();
}

function headerNumber(headers: Headers, name: string): number | null {
  const value = headers.get(name);
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function quotaFromHeaders(headers: Headers, settings: ChatSettings): ChatQuota {
  let provider = 'API';
  try {
    const host = new URL(settings.baseUrl).hostname;
    if (host === 'groq.com' || host.endsWith('.groq.com')) provider = 'Groq';
  } catch { /* settings validation handles invalid URLs */ }
  return {
    provider,
    model: settings.model,
    requestsLimit: headerNumber(headers, 'x-ratelimit-limit-requests'),
    requestsRemaining: headerNumber(headers, 'x-ratelimit-remaining-requests'),
    requestsReset: headers.get('x-ratelimit-reset-requests'),
    tokensLimit: headerNumber(headers, 'x-ratelimit-limit-tokens'),
    tokensRemaining: headerNumber(headers, 'x-ratelimit-remaining-tokens'),
    tokensReset: headers.get('x-ratelimit-reset-tokens'),
    updatedAt: new Date().toISOString(),
  };
}

export class OpenAiCompatibleChatProvider implements ChatProvider {
  async complete(
    turns: ChatTurn[],
    settings: ChatSettings,
    apiKey: string | null,
    parentSignal: AbortSignal,
    hooks: ChatProviderHooks,
  ): Promise<string> {
    const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(settings.timeoutMs)]);
    const response = await fetch(endpoint(settings.baseUrl), {
      method: 'POST',
      headers: { ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: settings.model,
        messages: turns,
        max_completion_tokens: settings.maxTokens,
        stream: true,
      }),
      signal,
    });
    hooks.onQuota(quotaFromHeaders(response.headers, settings));
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderHttpError(response.status, 'The chat provider rejected the request.');
    }
    if (!response.body) throw new Error('The chat provider did not return a response stream.');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let answer = '';
    let finished = false;

    const consumeLine = (rawLine: string): void => {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') {
        if (data === '[DONE]') finished = true;
        return;
      }
      let payload: unknown;
      try { payload = JSON.parse(data) as unknown; } catch { return; }
      if (!isRecord(payload) || !Array.isArray(payload.choices)) return;
      const first = payload.choices[0];
      if (!isRecord(first) || !isRecord(first.delta)) return;
      const content = first.delta.content;
      if (typeof content !== 'string' || content.length === 0) return;
      answer += content;
      hooks.onDelta(content);
    };

    try {
      while (!finished) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          consumeLine(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) consumeLine(buffer);
    } finally {
      reader.releaseLock();
    }

    const trimmed = answer.trim();
    if (!trimmed) throw new Error('The chat provider returned an empty response.');
    return trimmed;
  }
}
