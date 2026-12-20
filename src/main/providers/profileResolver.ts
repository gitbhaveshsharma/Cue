import type { LlmProfile, SttProfile } from '../../shared/settings';
import type { ChatProvider, LlmProviderSettings } from './chatProvider';
import type { SttProvider } from './sttProvider';
import { OpenAiCompatibleChatProvider, AnthropicProvider } from './chatProvider';
import { ElevenLabsSttProvider, OpenAiCompatibleSttProvider } from './sttProvider';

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

  getProvider(profile: SttProfile): SttProvider {
    return profile.kind === 'elevenlabs' ? this.elevenLabsProvider : this.openAiProvider;
  }
}
