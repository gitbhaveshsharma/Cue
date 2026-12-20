import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AppEventMap, Speaker, VoiceNotice, VoiceSegment, VoiceServiceState, VoiceState, VoiceTranscript } from '../../shared/voiceProtocol';
import type { VoiceCaptureSettings, SttSettings } from '../../shared/settings';
import { EventBus } from './eventBus';
import { SettingsStore } from './settingsStore';
import { SecretStore } from './secretStore';
import { AudioFormatError, ProviderHttpError, type SttProvider, type SttRequest } from '../providers/sttProvider';
import { ChatService } from './chatService';
import { SttProfileResolver } from '../providers/profileResolver';

type QueuedSegment = VoiceSegment & { retryable: boolean };

export class VoiceService {
  private readonly resolver = new SttProfileResolver();
  private readonly transcripts: VoiceTranscript[] = [];
  private readonly queue: QueuedSegment[] = [];
  private processing = false;
  private controller: AbortController | null = null;
  private serviceState: VoiceServiceState = 'idle';
  private source: VoiceState['source'];
  private speaking = false;
  private consentReminderShown = false;
  private lastTranscriptionError: string | null = null;
  private flushTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly settings: SettingsStore,
    private readonly secrets: SecretStore,
    private readonly bus: EventBus<AppEventMap>,
    private readonly chat: ChatService,
    private readonly userDataPath: string,
  ) {
    this.source = settings.current.voice.source;
  }

  get state(): VoiceState {
    return { state: this.serviceState, source: this.source, speaking: this.speaking };
  }

  setSpeaking(value: boolean): void {
    if (this.speaking === value) return;
    this.speaking = value;
    this.bus.emit('voice:speaking', value);
  }

  get transcriptSnapshot(): VoiceTranscript[] {
    return this.transcripts.map((line) => ({ ...line }));
  }

  get captureSettings(): VoiceCaptureSettings {
    const { source, mimeType, silenceThreshold, vadIntervalMs, endSilenceMs, maxUtteranceMs, minSpeechMs, prerollMs, analyserFftSize, restartBaseMs, restartMaxMs, restartDebounceMs } = this.settings.current.voice;
    return { source, mimeType, silenceThreshold, vadIntervalMs, endSilenceMs, maxUtteranceMs, minSpeechMs, prerollMs, analyserFftSize, restartBaseMs, restartMaxMs, restartDebounceMs };
  }

  async toggle(): Promise<void> {
    if (this.serviceState === 'listening') {
      await this.stop();
      return;
    }
    if (this.serviceState === 'idle') await this.start();
  }

  async start(): Promise<void> {
    if (this.serviceState !== 'idle') return;
    const voice = this.settings.current.voice;
    const stt = this.settings.current.stt;
    const profile = stt.profiles.find((p) => p.id === stt.activeProfileId) ?? stt.profiles[0];
    if (!profile) {
      this.notice('No STT profile is configured.', 'error');
      return;
    }

    let apiKey: string | null = null;
    try {
      apiKey = profile.apiKeyName ? await this.secrets.get(profile.apiKeyName) : null;
    } catch {
      this.notice('The encrypted API key store is unavailable.', 'error');
      return;
    }
    if (profile.apiKeyName && !apiKey) {
      this.notice('Transcription API key is missing. Set ' + profile.apiKeyName, 'error');
      return;
    }
    this.controller = new AbortController();
    this.lastTranscriptionError = null;
    this.serviceState = 'listening';
    this.source = voice.source;
    this.speaking = false;
    this.bus.emit('voice:state', this.state);
    if (!voice.consentReminderDismissed && !this.consentReminderShown) {
      this.consentReminderShown = true;
      this.notice(voice.consentReminderText, 'consent', true);
    }
    this.bus.emit('voice:capture-start', this.captureSettings);
  }

  async stop(): Promise<void> {
    if (this.serviceState === 'idle') return;
    if (this.serviceState === 'listening') {
      this.serviceState = 'finishing';
      this.bus.emit('voice:state', this.state);
      this.bus.emit('voice:capture-stop', { flush: true });
      const voice = this.settings.current.voice;
      this.flushTimeoutTimer = setTimeout(() => {
        this.flushTimeoutTimer = null;
        if (this.serviceState === 'finishing' && this.queue.length > 0) {
          this.notice('Finishing timed out. Some segments were not transcribed.', 'warning');
          this.completeStop();
        }
      }, voice.stopFlushTimeoutMs);
    }
  }

  flushComplete(): void {
    if (this.serviceState !== 'finishing') return;
    if (this.queue.length === 0 && !this.processing) this.completeStop();
  }

  private completeStop(): void {
    if (this.flushTimeoutTimer !== null) {
      clearTimeout(this.flushTimeoutTimer);
      this.flushTimeoutTimer = null;
    }
    this.serviceState = 'idle';
    this.controller?.abort();
    this.controller = null;
    this.queue.length = 0;
    this.speaking = false;
    this.bus.emit('voice:state', this.state);
  }

  captureFailed(errorName: string): void {
    if (this.serviceState === 'idle') return;
    const text = errorName === 'NotAllowedError'
      ? 'Audio permission was denied. Allow microphone access or check the Windows audio privacy settings.'
      : errorName === 'NotFoundError'
        ? 'No requested audio source was found. Check the selected playback or microphone device.'
        : 'Audio capture could not start. Check the selected source and device permissions.';
    void this.stop();
    this.notice(text, 'error');
  }

  enqueueSegment(segment: VoiceSegment): void {
    if (this.serviceState === 'idle') return;
    const audio = segment.audio;
    if (!(audio instanceof Uint8Array) || audio.byteLength === 0 || !segment.mime || (segment.speaker !== 'them' && segment.speaker !== 'me')) {
      this.notice('A voice segment was invalid and was skipped.', 'warning');
      return;
    }
    const voice = this.settings.current.voice;
    if (this.queue.length >= voice.maxQueuedChunks) {
      this.notice('The transcription queue is full; this segment was skipped.', 'warning');
      return;
    }
    this.queue.push({ ...segment, retryable: false });
    void this.drainQueue();
  }

  async askAboutRecentLines(): Promise<void> {
    const voice = this.settings.current.voice;
    const lines = this.transcripts.slice(-voice.askLastLines);
    if (lines.length === 0) {
      this.notice('There are no transcript lines to ask about yet.', 'info');
      return;
    }
    this.chat.askAboutTranscript(lines, voice.askPrompt);
  }

  async dismissConsentReminder(): Promise<void> {
    await this.settings.updateVoice({ consentReminderDismissed: true });
  }

  private async drainQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length > 0 && this.serviceState !== 'idle') {
        const segment = this.queue.shift();
        if (segment) await this.transcribe(segment);
      }
    } finally {
      this.processing = false;
      if (this.serviceState === 'finishing' && this.queue.length === 0) {
        this.completeStop();
      } else if (this.queue.length > 0 && this.serviceState !== 'idle') {
        void this.drainQueue();
      }
    }
  }

  private async transcribe(segment: QueuedSegment): Promise<void> {
    const voice = this.settings.current.voice;
    const stt = this.settings.current.stt;
    const profile = stt.profiles.find((p) => p.id === stt.activeProfileId) ?? stt.profiles[0];
    if (!profile) return;

    const controller = this.controller;
    if (!controller) return;
    try {
      const apiKey = profile.apiKeyName ? await this.secrets.get(profile.apiKeyName) : null;
      if (profile.apiKeyName && !apiKey) {
        this.notice('Transcription API key is unavailable.', 'error');
        return;
      }
      const provider = this.resolver.getProvider(profile);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(voice.timeoutMs)]);
      const text = await provider.transcribe({
        audio: segment.audio,
        mime: segment.mime,
        ...(profile.language ? { language: profile.language } : {}),
        signal,
      }, voice, apiKey);
      this.lastTranscriptionError = null;
      if (this.serviceState === 'idle' || !text) return;
      const normalized = this.normalize(text);
      if (voice.ignorePhrases.some((phrase) => normalized === this.normalize(phrase))) return;
      const transcript: VoiceTranscript = {
        id: segment.id,
        text,
        speaker: segment.speaker,
        at: segment.endedAt,
        reason: segment.reason,
      };
      this.transcripts.push(transcript);
      if (this.transcripts.length > voice.maxTranscriptLines) this.transcripts.shift();
      this.bus.emit('voice:transcript', transcript);
      if (voice.persistTranscripts) await this.persist(transcript, voice.transcriptFileName);

      const shouldAutoSend = voice.autoSend && (segment.reason !== 'stop' || voice.autoSendOnStop);
      if (shouldAutoSend) {
        const recentThemLines = this.getRecentJoinedLines(segment.speaker, segment.endedAt, voice.joinWindowMs, voice.askLastLines);
        if (recentThemLines.length > 0) {
          this.chat.sendTranscriptBatch(recentThemLines, voice.autoSendPrefix);
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = this.transcriptionErrorMessage(error);
      if (message !== this.lastTranscriptionError) {
        this.lastTranscriptionError = message;
        this.notice(message, segment.reason === 'stop' || segment.reason === 'device-change' ? 'error' : 'warning');
      }
    }
  }

  private getRecentJoinedLines(speaker: Speaker, referenceAt: string, joinWindowMs: number, maxLines: number): VoiceTranscript[] {
    const referenceTime = new Date(referenceAt).getTime();
    const result: VoiceTranscript[] = [];
    for (let i = this.transcripts.length - 1; i >= 0 && result.length < maxLines; i -= 1) {
      const line = this.transcripts[i];
      if (line.speaker !== speaker) continue;
      const lineTime = new Date(line.at).getTime();
      if (referenceTime - lineTime > joinWindowMs && result.length > 0) break;
      result.unshift(line);
    }
    return result;
  }

  private transcriptionErrorMessage(error: unknown): string {
    if (error instanceof AudioFormatError) return 'The recorded audio is incomplete. Restart listening to create a new recording.';
    if (!(error instanceof ProviderHttpError)) return 'Transcription failed. Check the network and provider settings.';
    const code = error.code ?? '';
    if (error.status === 401 || code === 'invalid_api_key') return 'The transcription provider rejected the API key.';
    if (error.status === 402 || /credit|quota|payment|billing/u.test(code)) return 'The transcription provider reports a credit or billing limit. Check the ElevenLabs workspace balance.';
    if (error.status === 403) return 'The transcription provider denied access. Check the key permissions and model access.';
    if (error.status === 429) return 'The transcription provider rate limit was reached. Try again shortly.';
    const detail = code ? `, ${code}` : '';
    return `Transcription failed (HTTP ${error.status}${detail}). Check the audio format and model settings.`;
  }

  private normalize(text: string): string {
    return text.trim().toLocaleLowerCase().replace(/[.!?]+$/u, '');
  }

  private async persist(transcript: VoiceTranscript, configuredFileName: string): Promise<void> {
    const fileName = path.basename(configuredFileName);
    const filePath = path.join(this.userDataPath, fileName);
    try {
      await mkdir(this.userDataPath, { recursive: true });
      await appendFile(filePath, `${JSON.stringify(transcript)}\n`, 'utf8');
    } catch {
      this.notice('Transcript could not be saved to the configured file.', 'warning');
    }
  }

  private notice(text: string, kind: VoiceNotice['kind'], dismissible = true): void {
    this.bus.emit('voice:notice', { id: randomUUID(), text, kind, dismissible });
  }
}
