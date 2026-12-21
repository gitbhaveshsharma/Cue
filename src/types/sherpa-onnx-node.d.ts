declare module 'sherpa-onnx-node' {
  export type OnlineRecognizerConfig = {
    modelConfig: {
      transducer?: {
        encoder: string;
        decoder: string;
        joiner: string;
      };
      tokens: string;
      numThreads?: number;
      provider?: string;
      debug?: boolean;
    };
  };

  export type OnlineRecognizerResult = {
    text: string;
  };

  export interface OnlineStream {
    acceptWaveform(samples: Float32Array, sampleRate: number): void;
    inputFinished(): void;
  }

  export interface OnlineRecognizer {
    createStream(): OnlineStream;
    isReady(stream: OnlineStream): boolean;
    decode(stream: OnlineStream): void;
    getResult(stream: OnlineStream): OnlineRecognizerResult | null;
  }

  export function createOnlineRecognizer(config: OnlineRecognizerConfig): OnlineRecognizer;
}
