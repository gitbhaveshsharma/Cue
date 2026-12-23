import { randomUUID } from 'node:crypto';
import type { OcrSettings } from '../../shared/settings';
import type { AppEventMap, OcrResult, OcrSnapshot, VoiceTranscript } from '../../shared/voiceProtocol';
import type { OcrProvider } from '../ocr/ocrProvider';
import type { ScreenSource } from '../ocr/screenSource';
import type { ChatService } from './chatService';
import type { EventBus } from './eventBus';

export class OcrService {
  private busy = false;
  private announced = false;
  private result: OcrResult | null = null;
  private lastNotice: string | null = null;
  private controller: AbortController | null = null;

  constructor(
    private readonly settings: OcrSettings,
    private readonly screen: ScreenSource,
    private readonly provider: OcrProvider,
    private readonly chat: ChatService,
    private readonly bus: EventBus<AppEventMap>,
    private readonly isProtected: () => boolean,
    private readonly getMeetingLines: () => VoiceTranscript[] = () => [],
  ) {}

  get snapshot(): OcrSnapshot {
    return { busy: this.busy, result: this.result ? { ...this.result } : null, notice: this.lastNotice };
  }

  async captureAndRead(): Promise<void> {
    if (this.busy) { this.notice('OCR is already running.', 'info'); return; }
    this.result = null;
    this.lastNotice = null;
    if (!this.isProtected()) { this.notice('Enable capture protection before using OCR.', 'warning'); return; }
    this.busy = true;
    this.bus.emit('ocr:busy', true);
    const started = Date.now();
    const controller = new AbortController();
    this.controller = controller;
    const timeout = setTimeout(() => controller.abort(), this.settings.timeoutMs);
    let png: Buffer | null = null;
    let abortListener: (() => void) | undefined;
    try {
      const work = async (): Promise<string> => {
        png = await this.screen.grab();
        controller.signal.throwIfAborted();
        if (!this.isProtected()) throw new Error('Protection changed during capture.');
        return this.provider.recognize(png, { signal: controller.signal });
      };
      const aborted = new Promise<never>((_resolve, reject) => {
        abortListener = () => reject(new Error('OCR aborted.'));
        controller.signal.addEventListener('abort', abortListener, { once: true });
      });
      const raw = (await Promise.race([work(), aborted])).trim();
      if (!raw) { this.notice('No text found', 'info'); return; }
      const truncated = raw.length > this.settings.maxChars;
      const text = raw.slice(0, this.settings.maxChars);
      const result = {
        id: randomUUID(), text, at: new Date().toISOString(),
        durationMs: Date.now() - started, provider: this.settings.provider,
        truncated, autoSent: this.settings.autoSend,
      };
      this.lastNotice = null;
      this.result = result;
      this.bus.emit('ocr:result', result);
      if (this.settings.autoSend) {
        this.sendToChat(text);
        this.result = null;
        this.lastNotice = 'Sent to AI';
      }
      if (truncated) this.notice('OCR text was shortened to the configured character limit.', 'warning');
    } catch (error: unknown) {
      const message = controller.signal.aborted
        ? 'OCR timed out or was stopped.'
        : error instanceof Error && /^(Screen capture failed|No capture was available|The screen capture was empty|The requested capture region|Protection changed|Vision API|Vision API key)/.test(error.message)
          ? error.message : 'OCR failed. Check the provider settings and try again.';
      this.notice(message, 'error');
    } finally {
      png = null;
      clearTimeout(timeout);
      if (abortListener) controller.signal.removeEventListener('abort', abortListener);
      this.controller = null;
      this.busy = false;
      this.bus.emit('ocr:busy', false);
    }
  }

  sendToChat(input: string): void {
    if (input.trim().length > this.settings.maxChars) {
      this.notice('OCR text was shortened to the configured character limit.', 'warning');
    }
    const text = input.trim().slice(0, this.settings.maxChars);
    if (!text) return;
    this.chat.sendUserMessage(this.settings.promptTemplate.split('{{text}}').join(text));
  }

  sendCaptured(id: string, input: string, includeTranscript = false): boolean {
    if (!this.result || this.result.id !== id || this.result.autoSent || !input.trim()) {
      this.notice('This OCR preview is no longer available to send.', 'warning');
      return false;
    }
    this.result = null;
    if (includeTranscript) {
      const text = input.trim().slice(0, this.settings.maxChars);
      this.chat.sendOcrWithMeeting(this.settings.promptTemplate.split('{{text}}').join(text), this.getMeetingLines());
    } else this.sendToChat(input);
    this.lastNotice = 'Sent to AI';
    this.bus.emit('ocr:sent', id);
    return true;
  }

  announceProvider(): void {
    if (!this.announced && this.settings.provider === 'vision') {
      this.announced = true;
      this.notice('Vision OCR sends captured screenshots to your configured chat API.', 'warning');
    }
  }

  async dispose(): Promise<void> {
    this.controller?.abort();
    await this.provider.dispose();
  }

  private notice(text: string, kind: 'info' | 'warning' | 'error'): void {
    this.lastNotice = text;
    this.bus.emit('voice:notice', { id: randomUUID(), text, kind, dismissible: true });
  }
}
