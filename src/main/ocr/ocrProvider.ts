import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { nativeImage } from 'electron';
import { createWorker, PSM, type Worker } from 'tesseract.js';
import type { AppSettings, OcrSettings } from '../../shared/settings';
import type { SecretStore } from '../services/secretStore';

export interface OcrProvider {
  recognize(png: Buffer, opts?: { signal?: AbortSignal }): Promise<string>;
  dispose(): Promise<void>;
}

function preprocess(png: Buffer, settings: OcrSettings): Buffer {
  let image = nativeImage.createFromBuffer(png);
  if (image.isEmpty()) throw new Error('The captured image could not be decoded.');
  if (settings.upscale !== 1) {
    const size = image.getSize();
    image = image.resize({
      width: Math.round(size.width * settings.upscale),
      height: Math.round(size.height * settings.upscale),
      quality: 'best',
    });
  }
  if (!settings.grayscale && !settings.invert) return image.toPNG();
  const pixels = image.toBitmap();
  for (let i = 0; i < pixels.length; i += 4) {
    if (settings.grayscale) {
      const gray = Math.round(pixels[i] * 0.114 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.299);
      pixels[i] = pixels[i + 1] = pixels[i + 2] = gray;
    }
    if (settings.invert) {
      pixels[i] = 255 - pixels[i];
      pixels[i + 1] = 255 - pixels[i + 1];
      pixels[i + 2] = 255 - pixels[i + 2];
    }
  }
  return nativeImage.createFromBitmap(pixels, image.getSize()).toPNG();
}

export class TesseractOcr implements OcrProvider {
  private worker: Promise<Worker> | null = null;

  constructor(private readonly settings: OcrSettings, private readonly cachePath: string) {}

  async recognize(png: Buffer, opts?: { signal?: AbortSignal }): Promise<string> {
    const signal = opts?.signal;
    signal?.throwIfAborted();
    if (!this.worker) {
      const creation = (async () => {
        await mkdir(this.cachePath, { recursive: true });
        return createWorker(this.settings.languages.split('+'), 1, {
          cachePath: this.cachePath,
          // English ships with the app. Other languages use Tesseract's default data source.
          ...(this.settings.languages === 'eng' ? {
            langPath: path.join(path.dirname(require.resolve('@tesseract.js-data/eng')), '4.0.0_best_int'),
          } : {}),
          logger: () => undefined,
          errorHandler: () => undefined,
        });
      })();
      this.worker = creation;
      void creation.catch(() => { if (this.worker === creation) this.worker = null; });
    }
    const current = this.worker;
    const abort = (): void => { if (this.worker === current) void this.dispose(); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const worker = await current;
      signal?.throwIfAborted();
      await worker.setParameters({ tessedit_pageseg_mode: this.settings.psm as PSM });
      const result = await worker.recognize(preprocess(png, this.settings));
      signal?.throwIfAborted();
      return result.data.text;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }

  async dispose(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    if (worker) {
      try { await (await worker).terminate(); } catch { /* Worker initialization may have failed. */ }
    }
  }
}

export class VisionLlmOcr implements OcrProvider {
  constructor(
    private readonly settings: AppSettings,
    private readonly secrets: SecretStore,
  ) {}

  async recognize(png: Buffer, opts?: { signal?: AbortSignal }): Promise<string> {
    const { llm, ocr } = this.settings;
    const profile = llm.profiles.find((p) => p.id === llm.activeProfileId) ?? llm.profiles[0];
    if (!profile) throw new Error('No LLM profile configured for vision OCR.');
    
    const key = profile.apiKeyName ? await this.secrets.get(profile.apiKeyName) : null;
    if (profile.apiKeyName && !key) throw new Error('Vision API key is missing. Configure the LLM key on the desktop.');
    const response = await fetch(new URL('chat/completions', profile.baseUrl.replace(/\/+$/, '') + '/'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
      body: JSON.stringify({
        model: ocr.visionModel || profile.model,
        messages: [{ role: 'user', content: [
          { type: 'text', text: ocr.visionPrompt },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png.toString('base64') } },
        ] }],
        max_completion_tokens: profile.maxOutputTokens,
      }),
      signal: opts?.signal,
    }).catch((error: unknown) => {
      if (opts?.signal?.aborted) throw error;
      throw new Error('Vision API could not be reached. Check your network and endpoint.');
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error('Vision API rejected the request (HTTP ' + response.status + '). Check the key and vision model.');
    }
    const data: unknown = await response.json();
    const result = data as { choices?: { message?: { content?: unknown } }[] };
    const text = result.choices?.[0]?.message?.content;
    if (typeof text !== 'string') throw new Error('Vision API returned an invalid response.');
    return text;
  }

  async dispose(): Promise<void> {}
}

// Central provider registry for settings-selected implementations.
export function createOcrProvider(settings: AppSettings, secrets: SecretStore, cachePath: string): OcrProvider {
  const providers: Record<OcrSettings['provider'], () => OcrProvider> = {
    tesseract: () => new TesseractOcr(settings.ocr, cachePath),
    vision: () => new VisionLlmOcr(settings, secrets),
  };
  return providers[settings.ocr.provider]();
}
