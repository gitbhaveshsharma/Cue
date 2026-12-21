import type { VoiceSettings } from '../../shared/settings';
import type { StreamingSttProvider, StreamingSttSession, StreamingSttSessionEvent } from './streamingSttProvider';
import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

type OnlineRecognizer = any;
type OnlineStream = any;

const MODEL_BASE_URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';
const MODEL_NAME = 'sherpa-onnx-streaming-zipformer-en-2023-06-26';
const MODEL_FILES = [
  'tokens.txt',
  'encoder-epoch-99-avg-1.onnx',
  'decoder-epoch-99-avg-1.onnx',
  'joiner-epoch-99-avg-1.onnx',
];

export class SherpaOnnxStreamingProvider implements StreamingSttProvider {
  private recognizer: OnlineRecognizer | null = null;
  private modelDir: string;

  constructor() {
    this.modelDir = path.join(app.getPath('userData'), 'models', MODEL_NAME);
  }

  async start(_settings: VoiceSettings, _apiKey: string | null): Promise<StreamingSttSession> {
    if (!this.recognizer) {
      await this.ensureModels();
      const sherpa = await import('sherpa-onnx-node');
      
      const config = {
        modelConfig: {
          transducer: {
            encoder: path.join(this.modelDir, 'encoder-epoch-99-avg-1.onnx'),
            decoder: path.join(this.modelDir, 'decoder-epoch-99-avg-1.onnx'),
            joiner: path.join(this.modelDir, 'joiner-epoch-99-avg-1.onnx'),
          },
          tokens: path.join(this.modelDir, 'tokens.txt'),
          numThreads: 2,
          provider: 'cpu',
          debug: false,
        },
      };

      this.recognizer = sherpa.createOnlineRecognizer(config);
    }

    return new SherpaOnnxSession(this.recognizer);
  }

  private async ensureModels(): Promise<void> {
    await fs.mkdir(this.modelDir, { recursive: true });
    
    for (const file of MODEL_FILES) {
      const filePath = path.join(this.modelDir, file);
      try {
        await fs.access(filePath);
      } catch {
        const url = `${MODEL_BASE_URL}/${MODEL_NAME}/${file}`;
        await this.downloadFile(url, filePath);
      }
    }
  }

  private async downloadFile(url: string, dest: string): Promise<void> {
    const response = await fetch(url);
    if (!response.ok || !response.body) {
      throw new Error(`Failed to download ${url}: ${response.status}`);
    }
    
    const webStream = response.body;
    const nodeStream = Readable.fromWeb(webStream as any);
    const writeStream = createWriteStream(dest);
    
    await pipeline(nodeStream, writeStream);
  }
}

class SherpaOnnxSession implements StreamingSttSession {
  private stream: OnlineStream;
  private listeners: Set<(event: StreamingSttSessionEvent) => void> = new Set();
  private closed = false;
  private lastText = '';

  constructor(private recognizer: OnlineRecognizer) {
    this.stream = this.recognizer.createStream();
  }

  acceptWaveform(samples: Float32Array, sampleRate: number): void {
    if (this.closed) return;

    try {
      // Resample if needed (sherpa-onnx expects 16kHz)
      const targetRate = 16000;
      const resampled = sampleRate === targetRate 
        ? samples 
        : this.resample(samples, sampleRate, targetRate);

      this.stream.acceptWaveform(resampled, targetRate);
      
      // Check for partial results
      while (this.recognizer.isReady(this.stream)) {
        this.recognizer.decode(this.stream);
      }

      const result = this.recognizer.getResult(this.stream);
      if (result && result.text && result.text !== this.lastText) {
        this.lastText = result.text;
        this.emit({ type: 'partial', text: result.text, timestamp: Date.now() });
      }
    } catch (error) {
      this.emit({ type: 'error', error: error instanceof Error ? error : new Error(String(error)) });
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;

    try {
      // Get final result
      this.stream.inputFinished();
      while (this.recognizer.isReady(this.stream)) {
        this.recognizer.decode(this.stream);
      }

      const result = this.recognizer.getResult(this.stream);
      if (result && result.text && result.text !== this.lastText) {
        this.emit({ type: 'final', text: result.text, timestamp: Date.now() });
      }

      this.emit({ type: 'closed' });
      this.listeners.clear();
    } catch (error) {
      this.emit({ type: 'error', error: error instanceof Error ? error : new Error(String(error)) });
    }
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
