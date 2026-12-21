import { useLayoutEffect } from 'react';
import type { RendererSegment } from '../../shared/voiceProtocol';
import type { VoiceCaptureSettings } from '../../shared/settings';

type VadState = 'idle' | 'speaking' | 'trailing';

type Segmenter = {
  vadState: VadState;
  recorder: MediaRecorder | null;
  recorderStartTime: number | null;
  segmentId: string | null;
  segmentStartedAt: string | null;
  totalSpeechMs: number;
  trailingSinceMs: number | null;
  prerollBlobs: Blob[];
  segmentBlobs: Blob[];
  continuousSegmentCount: number;
};

type CaptureSession = {
  stream: MediaStream;
  context: AudioContext;
  analyser: AnalyserNode;
  speaker: 'them' | 'me';
  segmenter: Segmenter;
  vadTimer: number | null;
  restartOnStop: boolean;
};

export function useVoiceCapture(): void {
  useLayoutEffect(() => {
    let active = false;
    let flushRequested = false;
    let settings: VoiceCaptureSettings | null = null;
    let sessions: CaptureSession[] = [];
    let generation = 0;
    let restartCount = 0;
    let restartTimer: number | null = null;
    let deviceChangeHandler: (() => void) | null = null;
    let pendingFlushes = 0;
    let flushResolve: (() => void) | null = null;

    function notice(text: string): void {
      window.overlay.reportCaptureNotice(text);
    }

    function isSpeaking(): boolean {
      return sessions.some((s) => s.segmenter.vadState === 'speaking' || s.segmenter.vadState === 'trailing');
    }

    function notifySpeaking(): void {
      window.overlay.reportSpeaking(isSpeaking());
    }

    async function sendSegment(segment: Omit<RendererSegment, 'data'> & { blob: Blob }): Promise<void> {
      pendingFlushes += 1;
      try {
        const data = new Uint8Array(await segment.blob.arrayBuffer());
        const payload: RendererSegment = {
          id: segment.id,
          speaker: segment.speaker,
          startedAt: segment.startedAt,
          endedAt: segment.endedAt,
          reason: segment.reason,
          mime: segment.mime,
          data,
        };
        window.overlay.sendVoiceSegment(payload);
      } finally {
        pendingFlushes -= 1;
        if (flushRequested && pendingFlushes === 0 && flushResolve) {
          flushResolve();
          flushResolve = null;
        }
      }
    }

    function createSegmenter(): Segmenter {
      return {
        vadState: 'idle',
        recorder: null,
        recorderStartTime: null,
        segmentId: null,
        segmentStartedAt: null,
        totalSpeechMs: 0,
        trailingSinceMs: null,
        prerollBlobs: [],
        segmentBlobs: [],
        continuousSegmentCount: 0,
      };
    }

    function disposeSession(session: CaptureSession): void {
      if (session.vadTimer !== null) window.clearInterval(session.vadTimer);
      session.vadTimer = null;
      if (session.segmenter.recorder && session.segmenter.recorder.state !== 'inactive') {
        try { session.segmenter.recorder.stop(); } catch { /* recorder may be stopping */ }
      }
      session.segmenter.recorder = null;
      for (const track of session.stream.getTracks()) track.stop();
      if (session.context.state !== 'closed') void session.context.close().catch(() => undefined);
    }

    function disposeSessions(): void {
      const previous = sessions;
      sessions = [];
      previous.forEach(disposeSession);
    }

    async function closeSegment(session: CaptureSession, reason: 'silence' | 'max-length' | 'stop' | 'device-change', captureSettings: VoiceCaptureSettings): Promise<void> {
      const seg = session.segmenter;
      if (!seg.recorder || seg.recorder.state === 'inactive' || !seg.segmentId || !seg.segmentStartedAt) {
        seg.vadState = 'idle';
        seg.totalSpeechMs = 0;
        seg.trailingSinceMs = null;
        seg.segmentBlobs = [];
        notifySpeaking();
        return;
      }

      const endedAt = new Date().toISOString();
      const id = seg.segmentId;
      const startedAt = seg.segmentStartedAt;
      const { speaker } = session;
      const blobs = [...seg.segmentBlobs];
      const totalSpeech = seg.totalSpeechMs;

      seg.recorder.stop();
      await new Promise<void>((resolve) => {
        if (seg.recorder) seg.recorder.addEventListener('stop', () => resolve(), { once: true });
        else resolve();
      });

      const mime = seg.recorder.mimeType || captureSettings.mimeType;
      seg.recorder = null;
      seg.vadState = 'idle';
      seg.segmentId = null;
      seg.segmentStartedAt = null;
      seg.recorderStartTime = null;
      seg.totalSpeechMs = 0;
      seg.trailingSinceMs = null;
      seg.segmentBlobs = [];
      notifySpeaking();

      if (totalSpeech < captureSettings.minSpeechMs) return;

      const blob = new Blob(blobs, { type: mime });
      if (blob.size === 0) return;
      void sendSegment({ id, speaker, startedAt, endedAt, reason, mime, blob });
    }

    async function createSession(stream: MediaStream, speaker: 'them' | 'me', captureSettings: VoiceCaptureSettings): Promise<CaptureSession> {
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = captureSettings.analyserFftSize;
      source.connect(analyser);
      await context.resume();
      return {
        stream,
        context,
        analyser,
        speaker,
        segmenter: createSegmenter(),
        vadTimer: null,
        restartOnStop: false,
      };
    }

    async function runVad(session: CaptureSession, captureSettings: VoiceCaptureSettings, currentGeneration: number): Promise<void> {
      const samples = new Float32Array(session.analyser.fftSize);
      const seg = session.segmenter;

      session.vadTimer = window.setInterval(async () => {
        if (!active || currentGeneration !== generation || (flushRequested && !session.restartOnStop)) return;

        session.analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        const rms = Math.sqrt(sum / samples.length);
        const speech = rms >= captureSettings.silenceThreshold;

        // Send raw audio for streaming STT
        window.overlay.sendStreamingAudio(samples, session.context.sampleRate);

        const now = performance.now();
        const elapsed = seg.recorderStartTime !== null ? now - seg.recorderStartTime : 0;

        if (seg.vadState === 'idle') {
          if (speech) {
            const prerollMs = captureSettings.prerollMs;
            const prerollNeeded = Math.min(seg.prerollBlobs.length, Math.ceil(prerollMs / captureSettings.vadIntervalMs));
            const preroll = seg.prerollBlobs.slice(-prerollNeeded);
            seg.prerollBlobs = [];

            const id = crypto.randomUUID();
            const startedAt = new Date().toISOString();
            const recorderOptions: MediaRecorderOptions = MediaRecorder.isTypeSupported(captureSettings.mimeType)
              ? { mimeType: captureSettings.mimeType }
              : {};
            const recorder = new MediaRecorder(session.stream, recorderOptions);
            recorder.addEventListener('dataavailable', (event) => {
              if (event.data.size > 0) seg.segmentBlobs.push(event.data);
            });
            recorder.start(captureSettings.vadIntervalMs);
            seg.recorder = recorder;
            seg.recorderStartTime = now;
            seg.segmentId = id;
            seg.segmentStartedAt = startedAt;
            seg.vadState = 'speaking';
            seg.totalSpeechMs = captureSettings.vadIntervalMs;
            seg.trailingSinceMs = null;
            seg.segmentBlobs = [...preroll];
            notifySpeaking();
          } else {
            if (!seg.recorder) {
              const recorderOptions: MediaRecorderOptions = MediaRecorder.isTypeSupported(captureSettings.mimeType)
                ? { mimeType: captureSettings.mimeType }
                : {};
              const recorder = new MediaRecorder(session.stream, recorderOptions);
              recorder.addEventListener('dataavailable', (event) => {
                if (event.data.size > 0) {
                  seg.prerollBlobs.push(event.data);
                  const maxPrerollChunks = Math.ceil((captureSettings.prerollMs + captureSettings.vadIntervalMs) / captureSettings.vadIntervalMs);
                  if (seg.prerollBlobs.length > maxPrerollChunks) seg.prerollBlobs.shift();
                }
              });
              recorder.start(captureSettings.vadIntervalMs);
              seg.recorder = recorder;
              seg.recorderStartTime = now;
            }
          }
        } else if (seg.vadState === 'speaking') {
          if (speech) {
            seg.totalSpeechMs += captureSettings.vadIntervalMs;
            seg.trailingSinceMs = null;
          } else {
            seg.vadState = 'trailing';
            seg.trailingSinceMs = now;
            notifySpeaking();
          }

          // Use maxUtteranceMs for first segment, maxContinuousUtteranceMs for subsequent continuous segments
          const maxTime = seg.continuousSegmentCount === 0 ? captureSettings.maxUtteranceMs : captureSettings.maxContinuousUtteranceMs;
          if (elapsed >= maxTime) {
            await closeSegment(session, 'max-length', captureSettings);
            const recorderOptions: MediaRecorderOptions = MediaRecorder.isTypeSupported(captureSettings.mimeType)
              ? { mimeType: captureSettings.mimeType }
              : {};
            const newRecorder = new MediaRecorder(session.stream, recorderOptions);
            newRecorder.addEventListener('dataavailable', (event) => {
              if (event.data.size > 0) seg.segmentBlobs.push(event.data);
            });
            newRecorder.start(captureSettings.vadIntervalMs);
            seg.recorder = newRecorder;
            seg.recorderStartTime = now;
            seg.segmentId = crypto.randomUUID();
            seg.segmentStartedAt = new Date().toISOString();
            seg.vadState = 'speaking';
            seg.totalSpeechMs = captureSettings.vadIntervalMs;
            seg.trailingSinceMs = null;
            seg.segmentBlobs = [];
            seg.continuousSegmentCount += 1; // Increment for continuous speech
            notifySpeaking();
          }
        } else if (seg.vadState === 'trailing') {
          if (speech) {
            seg.vadState = 'speaking';
            seg.totalSpeechMs += captureSettings.vadIntervalMs;
            seg.trailingSinceMs = null;
            notifySpeaking();
          } else {
            const trailDuration = seg.trailingSinceMs !== null ? now - seg.trailingSinceMs : 0;
            if (trailDuration >= captureSettings.endSilenceMs) {
              await closeSegment(session, 'silence', captureSettings);
              const recorderOptions: MediaRecorderOptions = MediaRecorder.isTypeSupported(captureSettings.mimeType)
                ? { mimeType: captureSettings.mimeType }
                : {};
              const newRecorder = new MediaRecorder(session.stream, recorderOptions);
              newRecorder.addEventListener('dataavailable', (event) => {
                if (event.data.size > 0) {
                  seg.prerollBlobs.push(event.data);
                  const maxPrerollChunks = Math.ceil((captureSettings.prerollMs + captureSettings.vadIntervalMs) / captureSettings.vadIntervalMs);
                  if (seg.prerollBlobs.length > maxPrerollChunks) seg.prerollBlobs.shift();
                }
              });
              newRecorder.start(captureSettings.vadIntervalMs);
              seg.recorder = newRecorder;
              seg.recorderStartTime = now;
              seg.vadState = 'idle';
              seg.continuousSegmentCount = 0; // Reset counter when silence break occurs
              notifySpeaking();
            }
          }
        }
      }, captureSettings.vadIntervalMs);
    }

    async function openCaptureSources(captureSettings: VoiceCaptureSettings, currentGeneration: number): Promise<void> {
      const streams: Array<{ stream: MediaStream; speaker: 'them' | 'me' }> = [];
      try {
        if (captureSettings.source === 'system' || captureSettings.source === 'both') {
          const displayStream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
          for (const track of displayStream.getVideoTracks()) {
            displayStream.removeTrack(track);
            track.stop();
          }
          const audioTracks = displayStream.getAudioTracks();
          if (audioTracks.length === 0) throw new DOMException('No system loopback track was provided.', 'NotFoundError');
          streams.push({ stream: new MediaStream(audioTracks), speaker: 'them' });
        }
        if (captureSettings.source === 'mic' || captureSettings.source === 'both') {
          const microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          const audioTracks = microphoneStream.getAudioTracks();
          if (audioTracks.length === 0) throw new DOMException('No microphone track was provided.', 'NotFoundError');
          streams.push({ stream: new MediaStream(audioTracks), speaker: 'me' });
        }
        if (!active || currentGeneration !== generation) {
          streams.forEach(({ stream }) => stream.getTracks().forEach((track) => track.stop()));
          return;
        }
        const created = await Promise.all(streams.map(({ stream, speaker }) => createSession(stream, speaker, captureSettings)));
        sessions = created;
        for (const session of created) {
          for (const track of session.stream.getAudioTracks()) {
            track.addEventListener('ended', () => {
              session.restartOnStop = true;
              void flushSession(session, 'device-change', captureSettings);
              scheduleRestart('An audio track ended. Reconnecting to audio.');
            }, { once: true });
          }
          void runVad(session, captureSettings, currentGeneration);
        }
      } catch (error) {
        streams.forEach(({ stream }) => stream.getTracks().forEach((track) => track.stop()));
        throw error;
      }
    }

    async function flushSession(session: CaptureSession, reason: 'stop' | 'device-change', captureSettings: VoiceCaptureSettings): Promise<void> {
      if (session.vadTimer !== null) {
        window.clearInterval(session.vadTimer);
        session.vadTimer = null;
      }
      await closeSegment(session, reason, captureSettings);
    }

    async function flushAllSessions(captureSettings: VoiceCaptureSettings): Promise<void> {
      flushRequested = true;
      await Promise.all(sessions.filter((s) => !s.restartOnStop).map((s) => flushSession(s, 'stop', captureSettings)));
      return new Promise<void>((resolve) => {
        if (pendingFlushes === 0) {
          resolve();
          return;
        }
        flushResolve = resolve;
      });
    }

    function scheduleRestart(reason: string): void {
      if (!active || !settings || restartTimer !== null) return;
      notice(reason);
      const delay = Math.min(settings.restartBaseMs * (2 ** restartCount), settings.restartMaxMs) + settings.restartDebounceMs;
      restartCount += 1;
      restartTimer = window.setTimeout(() => {
        restartTimer = null;
        void restartSources();
      }, delay);
    }

    async function restartSources(): Promise<void> {
      if (!active || !settings) return;
      const currentGeneration = generation;
      disposeSessions();
      try {
        await openCaptureSources(settings, currentGeneration);
        if (active && currentGeneration === generation) {
          restartCount = 0;
          notice('Audio capture reconnected.');
        }
      } catch {
        scheduleRestart('Audio source is unavailable. Retrying automatically.');
      }
    }

    async function start(captureSettings: VoiceCaptureSettings): Promise<void> {
      if (active) return;
      active = true;
      flushRequested = false;
      settings = captureSettings;
      restartCount = 0;
      generation += 1;
      pendingFlushes = 0;
      const currentGeneration = generation;
      deviceChangeHandler = () => scheduleRestart('Audio device changed. Reconnecting.');
      navigator.mediaDevices.addEventListener('devicechange', deviceChangeHandler);
      try {
        await openCaptureSources(captureSettings, currentGeneration);
      } catch (error) {
        active = false;
        flushRequested = false;
        generation += 1;
        if (deviceChangeHandler) navigator.mediaDevices.removeEventListener('devicechange', deviceChangeHandler);
        deviceChangeHandler = null;
        disposeSessions();
        const name = error instanceof DOMException ? error.name : 'CaptureError';
        window.overlay.reportCaptureError(name);
      }
    }

    async function stop(): Promise<void> {
      if (!active) return;
      const captureSettings = settings;
      if (!captureSettings) return;

      active = false;
      generation += 1;
      if (restartTimer !== null) window.clearTimeout(restartTimer);
      restartTimer = null;
      if (deviceChangeHandler) navigator.mediaDevices.removeEventListener('devicechange', deviceChangeHandler);
      deviceChangeHandler = null;

      await flushAllSessions(captureSettings);
      disposeSessions();
      settings = null;
      flushRequested = false;
      window.overlay.reportFlushComplete();
    }

    window.__overlayVoiceStart = (captureSettings) => { void start(captureSettings); };
    window.__overlayVoiceStop = async () => { await stop(); };
    return () => {
      void stop();
      delete window.__overlayVoiceStart;
      delete window.__overlayVoiceStop;
    };
  }, []);
}