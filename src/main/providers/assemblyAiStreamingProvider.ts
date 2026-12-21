import type { VoiceSettings } from '../../shared/settings';
import type { StreamingSttProvider, StreamingSttSession, StreamingSttSessionEvent } from './streamingSttProvider';
import WebSocket from 'ws';

const ASSEMBLYAI_WS_URL = 'wss://streaming.assemblyai.com/v3/ws';

type AssemblyAiMessage =
  | { type: 'Begin'; id: string; expires_at: number }
  | { type: 'SpeechStarted'; turn_order: number }
  | { type: 'Turn'; turn_order: number; end_of_turn: boolean; transcript: string; speaker_label?: string }
  | { type: 'Error'; error: string };

export class AssemblyAiStreamingProvider implements StreamingSttProvider {
  async start(_settings: VoiceSettings, apiKey: string | null): Promise<StreamingSttSession> {
    if (!apiKey) throw new Error('AssemblyAI requires an API key.');
    const session = new AssemblyAiSession(apiKey);
    await session.waitUntilOpen();
    return session;
  }
}

class AssemblyAiSession implements StreamingSttSession {
  private ws: WebSocket;
  private listeners: Set<(event: StreamingSttSessionEvent) => void> = new Set();
  private closed = false;
  private reconnectAttempts = 0;
  private readonly maxReconnectAttempts = 3;
  private readonly reconnectBaseDelayMs = 1000;

  constructor(private apiKey: string) {
    this.ws = this.createWebSocket();
  }

  async waitUntilOpen(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    const socket = this.ws;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('AssemblyAI live connection timed out.')), 15000);
      const opened = () => finish();
      const failed = (error: Error) => finish(new Error(`AssemblyAI live connection failed: ${error.message}`));
      const closed = () => finish(new Error('AssemblyAI closed the live connection before it started.'));
      const finish = (error?: Error) => {
        clearTimeout(timer);
        socket.off('open', opened);
        socket.off('error', failed);
        socket.off('close', closed);
        if (error) reject(error);
        else resolve();
      };
      socket.once('open', opened);
      socket.once('error', failed);
      socket.once('close', closed);
    });
  }

  private createWebSocket(): WebSocket {
    const params = new URLSearchParams({
      sample_rate: '16000',
      encoding: 'pcm_s16le',
      speech_model: 'assemblyai-stt-3-7-realtime',
      speaker_labels: 'true',
    });

    const ws = new WebSocket(`${ASSEMBLYAI_WS_URL}?${params.toString()}`, {
      headers: {
        Authorization: this.apiKey,
      },
    });

    ws.on('open', () => {
      this.reconnectAttempts = 0;
    });

    ws.on('message', (data: Buffer) => {
      try {
        const message: AssemblyAiMessage = JSON.parse(data.toString());
        this.handleMessage(message);
      } catch (error) {
        this.emit({ type: 'error', error: error instanceof Error ? error : new Error(String(error)) });
      }
    });

    ws.on('error', (error) => {
      this.emit({ type: 'error', error });
    });

    ws.on('close', () => {
      if (!this.closed && this.reconnectAttempts < this.maxReconnectAttempts) {
        this.reconnect();
      } else {
        this.emit({ type: 'closed' });
      }
    });

    return ws;
  }

  private handleMessage(message: AssemblyAiMessage): void {
    switch (message.type) {
      case 'Begin':
        // Session started successfully
        break;
      case 'SpeechStarted':
        // Speech detection started
        break;
      case 'Turn':
        const event: StreamingSttSessionEvent = message.end_of_turn
          ? { type: 'final', text: message.transcript, timestamp: Date.now(), speakerLabel: message.speaker_label }
          : { type: 'partial', text: message.transcript, timestamp: Date.now(), speakerLabel: message.speaker_label };
        this.emit(event);
        break;
      case 'Error':
        this.emit({ type: 'error', error: new Error(message.error) });
        break;
    }
  }

  private reconnect(): void {
    this.reconnectAttempts += 1;
    const delay = this.reconnectBaseDelayMs * (2 ** (this.reconnectAttempts - 1));
    
    setTimeout(() => {
      if (!this.closed) {
        this.ws = this.createWebSocket();
      }
    }, delay);
  }

  acceptWaveform(samples: Float32Array, sampleRate: number): void {
    if (this.closed || this.ws.readyState !== WebSocket.OPEN) return;

    try {
      // Convert Float32Array to PCM s16le at 16kHz
      const targetRate = 16000;
      const resampled = sampleRate === targetRate 
        ? samples 
        : this.resample(samples, sampleRate, targetRate);
      
      const pcm = this.float32ToPcmS16le(resampled);
      this.ws.send(pcm);
    } catch (error) {
      this.emit({ type: 'error', error: error instanceof Error ? error : new Error(String(error)) });
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;

    if (this.ws.readyState === WebSocket.OPEN) {
      // Send end-of-stream message
      this.ws.send(JSON.stringify({ type: 'Terminate' }));
      this.ws.close();
    }

    this.emit({ type: 'closed' });
    this.listeners.clear();
  }

  on(event: 'event', listener: (event: StreamingSttSessionEvent) => void): void {
    this.listeners.add(listener);
  }

  off(event: 'event', listener: (event: StreamingSttSessionEvent) => void): void {
    this.listeners.delete(listener);
  }

  private emit(event: StreamingSttSessionEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private float32ToPcmS16le(samples: Float32Array): Buffer {
    const buffer = Buffer.allocUnsafe(samples.length * 2);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      buffer.writeInt16LE(s < 0 ? s * 0x8000 : s * 0x7fff, i * 2);
    }
    return buffer;
  }

  private resample(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
    if (fromRate === toRate) return samples;
    
    const ratio = fromRate / toRate;
    const outputLength = Math.floor(samples.length / ratio);
    const output = new Float32Array(outputLength);
    
    for (let i = 0; i < outputLength; i++) {
      const srcIndex = i * ratio;
      const srcIndexFloor = Math.floor(srcIndex);
      const srcIndexCeil = Math.min(srcIndexFloor + 1, samples.length - 1);
      const fraction = srcIndex - srcIndexFloor;
      
      output[i] = samples[srcIndexFloor] * (1 - fraction) + samples[srcIndexCeil] * fraction;
    }
    
    return output;
  }
}
