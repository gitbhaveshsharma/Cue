import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import { appSettingsSchema, defaultSettings, type AppSettings, type VoiceSettings } from '../../shared/settings';

export class SettingsStore {
  private readonly filePath = path.join(app.getPath('userData'), 'settings.json');
  private value: AppSettings = defaultSettings();
  private warning: string | null = null;

  async load(): Promise<AppSettings> {
    try {
      const text = await readFile(this.filePath, 'utf8');
      const loaded: unknown = JSON.parse(text);
      const migratedVoice = this.migrateLegacyVoiceProvider(loaded);
      const migrated = this.migrateLegacyShortcuts(this.migrateLegacyChatProvider(migratedVoice));
      this.value = appSettingsSchema.parse(migrated);
      if (migrated !== loaded) await this.save();
    } catch (error) {
      this.value = defaultSettings();
      await this.save();
      if (this.isInvalidSettingsError(error)) this.warning = 'Settings were invalid. Defaults were restored.';
    }
    return this.value;
  }

  private migrateLegacyShortcuts(value: unknown): unknown {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
    const root = value as Record<string, unknown>;
    let result = root;
    if (typeof root.voice === 'object' && root.voice !== null && !Array.isArray(root.voice)) {
      const voice = root.voice as Record<string, unknown>;
      if (voice.toggleHotkey === 'Control+Alt+V' || voice.toggleHotkey === 'Control+Shift+F7') {
        result = { ...result, voice: { ...voice, toggleHotkey: 'Control+4' } };
      }
    }
    if (typeof root.ocr === 'object' && root.ocr !== null && !Array.isArray(root.ocr)) {
      const ocr = root.ocr as Record<string, unknown>;
      if (ocr.hotkey === 'Control+Alt+O' || ocr.hotkey === 'Control+Shift+F8') {
        result = { ...result, ocr: { ...ocr, hotkey: 'Control+5' } };
      }
    }
    if (typeof root.shortcuts === 'object' && root.shortcuts !== null && !Array.isArray(root.shortcuts)) {
      const shortcuts = root.shortcuts as Record<string, unknown>;
      const updated: Record<string, unknown> = { ...shortcuts };
      if (shortcuts.clickThrough === 'Control+Shift+F6') updated.clickThrough = 'Control+1';
      if (shortcuts.hide === 'Control+Shift+F9') updated.hide = 'Control+2';
      if (shortcuts.quit === 'Control+Shift+F10') updated.quit = 'Control+3';
      if (updated !== shortcuts) result = { ...result, shortcuts: updated };
    }
    return result;
  }

  private migrateLegacyVoiceProvider(value: unknown): unknown {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
    const root = value as Record<string, unknown>;
    if (typeof root.voice !== 'object' || root.voice === null || Array.isArray(root.voice)) return value;
    const voice = root.voice as Record<string, unknown>;
    if (voice.provider !== undefined) {
      if (voice.provider === 'elevenlabs' && typeof voice.apiKeyName === 'string' && voice.apiKeyName.startsWith('sk_')) {
        return {
          ...root,
          voice: {
            ...voice,
            apiKeyName: 'ELEVENLABS_API_KEY',
          },
        };
      }
      return value;
    }

    // Upgrade the former default configuration; preserve explicitly customized endpoints.
    const wasDefaultOpenAi = voice.baseUrl === 'https://api.openai.com/v1'
      && voice.model === 'whisper-1'
      && voice.apiKeyName === 'OPENAI_API_KEY';
    return {
      ...root,
      voice: {
        ...voice,
        provider: wasDefaultOpenAi ? 'elevenlabs' : 'openai-compatible',
        ...(wasDefaultOpenAi ? {
          baseUrl: 'https://api.elevenlabs.io',
          model: 'scribe_v3',
          apiKeyName: 'ELEVENLABS_API_KEY',
        } : {}),
      },
    };
  }

  private migrateLegacyChatProvider(value: unknown): unknown {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
    const root = value as Record<string, unknown>;
    if (typeof root.chat !== 'object' || root.chat === null || Array.isArray(root.chat)) return value;
    const chat = root.chat as Record<string, unknown>;
    const wasDefaultOpenAi = chat.baseUrl === 'https://api.openai.com/v1'
      && chat.model === 'gpt-4o-mini'
      && chat.apiKeyName === 'OPENAI_API_KEY';
    if (!wasDefaultOpenAi) return value;
    return {
      ...root,
      chat: {
        ...chat,
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'openai/gpt-oss-120b',
        apiKeyName: 'GROQ_API_KEY',
      },
    };
  }

  get current(): AppSettings {
    return this.value;
  }

  get loadWarning(): string | null {
    return this.warning;
  }

  async updateVoice(patch: Partial<VoiceSettings>): Promise<void> {
    this.value = appSettingsSchema.parse({ ...this.value, voice: { ...this.value.voice, ...patch } });
    await this.save();
  }

  private async save(): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, `${JSON.stringify(this.value, null, 2)}\n`, 'utf8');
  }

  private isInvalidSettingsError(error: unknown): boolean {
    return error instanceof SyntaxError || (error instanceof Error && error.name === 'ZodError');
  }
}
