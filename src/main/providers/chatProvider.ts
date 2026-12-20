import type { LlmProfile } from '../../shared/settings';
import type { ChatQuota } from '../../shared/voiceProtocol';
import { ProviderHttpError } from './sttProvider';

export type ChatTurn = { role: 'system' | 'user' | 'assistant'; content: string };

// Minimal settings interface for providers
export type LlmProviderSettings = Pick<LlmProfile, 'baseUrl' | 'model' | 'maxOutputTokens' | 'temperature' | 'reasoningEffort'> & {
  timeoutMs: number;
};

export type ChatProviderHooks = {
  onDelta: (delta: string) => void;
  onQuota: (quota: ChatQuota) => void;
};

export interface ChatProvider {
  complete(
    turns: ChatTurn[],
    settings: LlmProviderSettings,
    apiKey: string | null,
    signal: AbortSignal,
    hooks: ChatProviderHooks,
  ): Promise<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function endpoint(baseUrl: string, apiKey?: string | null): string {
  const url = new URL('chat/completions', `${baseUrl.replace(/\/+$/, '')}/`);
  return url.toString();
}

function headerNumber(headers: Headers, name: string): number | null {
  const value = headers.get(name);
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function quotaFromHeaders(headers: Headers, model: string, baseUrl: string): ChatQuota {
  let provider = 'API';
  try {
    const host = new URL(baseUrl).hostname;
    if (host === 'groq.com' || host.endsWith('.groq.com')) provider = 'Groq';
    else if (host.includes('anthropic')) provider = 'Anthropic';
    else if (host.includes('openrouter')) provider = 'OpenRouter';
    else if (host.includes('cerebras')) provider = 'Cerebras';
  } catch { /* settings validation handles invalid URLs */ }
  return {
    provider,
    model,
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
    settings: LlmProviderSettings,
    apiKey: string | null,
    parentSignal: AbortSignal,
    hooks: ChatProviderHooks,
  ): Promise<string> {
    const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(settings.timeoutMs)]);
    const body: Record<string, unknown> = {
      model: settings.model,
      messages: turns,
      max_completion_tokens: settings.maxOutputTokens,
      stream: true,
    };
    if (settings.temperature !== null) body.temperature = settings.temperature;
    if (settings.reasoningEffort) body.reasoning_effort = settings.reasoningEffort;

    const response = await fetch(endpoint(settings.baseUrl, apiKey), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });
    hooks.onQuota(quotaFromHeaders(response.headers, settings.model, settings.baseUrl));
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

export class AnthropicProvider implements ChatProvider {
  async complete(
    turns: ChatTurn[],
    settings: LlmProviderSettings,
    apiKey: string | null,
    parentSignal: AbortSignal,
    hooks: ChatProviderHooks,
  ): Promise<string> {
    if (!apiKey) throw new Error('Anthropic requires an API key.');

    const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(settings.timeoutMs)]);
    
    // Convert OpenAI-style turns to Anthropic Messages API format
    const system = turns.find((t) => t.role === 'system')?.content ?? '';
    const messages = turns
      .filter((t) => t.role !== 'system')
      .map((t) => ({ role: t.role === 'assistant' ? 'assistant' : 'user', content: t.content }));

    const body: Record<string, unknown> = {
      model: settings.model,
      messages,
      max_tokens: settings.maxOutputTokens,
      stream: true,
    };
    if (system) body.system = system;
    if (settings.temperature !== null) body.temperature = settings.temperature;

    const response = await fetch(new URL('/v1/messages', settings.baseUrl).toString(), {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal,
    });

    hooks.onQuota(quotaFromHeaders(response.headers, settings.model, settings.baseUrl));

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderHttpError(response.status, 'Anthropic rejected the request.');
    }
    if (!response.body) throw new Error('Anthropic did not return a response stream.');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let answer = '';
    let finished = false;

    const consumeLine = (rawLine: string): void => {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data) return;
      
      let payload: unknown;
      try { payload = JSON.parse(data) as unknown; } catch { return; }
      if (!isRecord(payload)) return;

      // Anthropic streaming format: { type: "content_block_delta", delta: { type: "text_delta", text: "..." } }
      if (payload.type === 'content_block_delta' && isRecord(payload.delta) && payload.delta.type === 'text_delta') {
        const text = payload.delta.text;
        if (typeof text === 'string' && text.length > 0) {
          answer += text;
          hooks.onDelta(text);
        }
      } else if (payload.type === 'message_stop') {
        finished = true;
      }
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
    if (!trimmed) throw new Error('Anthropic returned an empty response.');
    return trimmed;
  }
}

