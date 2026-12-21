import type { LlmProfile, SttProfile } from '../../shared/settings';
import type { ChatProvider, LlmProviderSettings } from './chatProvider';
import type { SttProvider } from './sttProvider';
import { OpenAiCompatibleChatProvider, AnthropicProvider } from './chatProvider';
import { ElevenLabsSttProvider, OpenAiCompatibleSttProvider } from './sttProvider';
import { AssemblyAiSttProvider } from './assemblyAiSttProvider';

export class LlmProfileResolver {
  private readonly openAiProvider = new OpenAiCompatibleChatProvider();
  private readonly anthropicProvider = new AnthropicProvider();

  getProvider(profile: LlmProfile): ChatProvider {
    return profile.kind === 'anthropic' ? this.anthropicProvider : this.openAiProvider;
  }

  buildSettings(profile: LlmProfile, timeoutMs: number): LlmProviderSettings {
    return {
      baseUrl: profile.baseUrl,
      model: profile.model,
      maxOutputTokens: profile.maxOutputTokens,
      temperature: profile.temperature,
      reasoningEffort: profile.reasoningEffort,
      timeoutMs,
    };
  }
}

export class SttProfileResolver {
  private readonly elevenLabsProvider = new ElevenLabsSttProvider();
  private readonly openAiProvider = new OpenAiCompatibleSttProvider();
  private readonly assemblyAiProvider = new AssemblyAiSttProvider();

  getProvider(profile: SttProfile): SttProvider {
    if (profile.kind === 'elevenlabs') return this.elevenLabsProvider;
    if (profile.apiKeyName === 'ASSEMBLYAI_API_KEY' || /assemblyai\.com/i.test(profile.baseUrl)) return this.assemblyAiProvider;
    return this.openAiProvider;
  }
}
