export type SpeechGateDecision = 'accept' | 'barge_in' | 'suppress';

export interface EchoGateConfig {
  autoMuteWhileSpeaking: boolean;
  enableBargeIn: boolean;
  postSpeechCooldownMs?: number;
}

export class EchoSuppressionGate {
  private aiSpeaking = false;
  private cooldownUntilMs = 0;
  private config: Required<EchoGateConfig>;

  constructor(config: EchoGateConfig) {
    this.config = {
      autoMuteWhileSpeaking: config.autoMuteWhileSpeaking,
      enableBargeIn: config.enableBargeIn,
      postSpeechCooldownMs: config.postSpeechCooldownMs ?? 450,
    };
  }

  updateConfig(config: EchoGateConfig): void {
    this.config = {
      autoMuteWhileSpeaking: config.autoMuteWhileSpeaking,
      enableBargeIn: config.enableBargeIn,
      postSpeechCooldownMs: config.postSpeechCooldownMs ?? 450,
    };
  }

  setAiSpeaking(speaking: boolean, nowMs = Date.now()): void {
    if (this.aiSpeaking && !speaking) {
      this.cooldownUntilMs = nowMs + this.config.postSpeechCooldownMs;
    }
    this.aiSpeaking = speaking;
  }

  isAiSpeaking(): boolean {
    return this.aiSpeaking;
  }

  shouldSuppressHardwareMic(): boolean {
    return this.aiSpeaking && this.config.autoMuteWhileSpeaking && !this.config.enableBargeIn;
  }

  evaluateSpeechStart(nowMs = Date.now()): SpeechGateDecision {
    if (this.aiSpeaking) {
      if (this.config.enableBargeIn) {
        return 'barge_in';
      }
      if (this.config.autoMuteWhileSpeaking) {
        return 'suppress';
      }
    }

    if (
      !this.config.enableBargeIn &&
      this.config.autoMuteWhileSpeaking &&
      nowMs < this.cooldownUntilMs
    ) {
      return 'suppress';
    }

    return 'accept';
  }

  evaluateSpeechEnd(nowMs = Date.now()): boolean {
    if (this.aiSpeaking && !this.config.enableBargeIn && this.config.autoMuteWhileSpeaking) {
      return false;
    }
    if (
      !this.config.enableBargeIn &&
      this.config.autoMuteWhileSpeaking &&
      nowMs < this.cooldownUntilMs
    ) {
      return false;
    }
    return true;
  }
}

export function computeVadThresholds(sensitivity: number): {
  positiveSpeechThreshold: number;
  negativeSpeechThreshold: number;
} {
  const clamped = Math.min(0.95, Math.max(0.1, sensitivity));
  const positive = Number(Math.min(0.85, Math.max(0.25, 0.95 - clamped * 0.65)).toFixed(2));
  const negative = Number(Math.max(0.1, positive - 0.15).toFixed(2));
  return {
    positiveSpeechThreshold: positive,
    negativeSpeechThreshold: negative,
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function encodeFloat32ToWavBase64(samples: Float32Array, sampleRate = 16000): string {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = samples.length * 2;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return uint8ToBase64(new Uint8Array(buffer));
}

export interface SileroVadCallbacks {
  onListeningChange?: (listening: boolean) => void;
  onSpeechStart?: () => void;
  onBargeIn?: () => void;
  onSpeechSegment?: (wavBase64: string, durationMs: number) => void;
  onError?: (message: string) => void;
}

export interface SileroVadParams {
  sensitivity: number;
  silenceDelayMs: number;
  autoMuteWhileSpeaking: boolean;
  enableBargeIn: boolean;
}

interface MicVadHandle {
  start: () => Promise<void>;
  pause: () => Promise<void>;
  destroy: () => Promise<void>;
}

export class SileroVadManager {
  private vad: MicVadHandle | null = null;
  private gate: EchoSuppressionGate;
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private callbacks: SileroVadCallbacks;

  constructor(params: SileroVadParams, callbacks: SileroVadCallbacks) {
    this.gate = new EchoSuppressionGate({
      autoMuteWhileSpeaking: params.autoMuteWhileSpeaking,
      enableBargeIn: params.enableBargeIn,
      postSpeechCooldownMs: 450,
    });
    this.callbacks = callbacks;
  }

  async start(params: SileroVadParams): Promise<void> {
    await this.stop();
    this.gate.updateConfig({
      autoMuteWhileSpeaking: params.autoMuteWhileSpeaking,
      enableBargeIn: params.enableBargeIn,
      postSpeechCooldownMs: 450,
    });

    const { positiveSpeechThreshold, negativeSpeechThreshold } = computeVadThresholds(
      params.sensitivity
    );

    try {
      const { MicVAD } = await import('@ricky0123/vad-web');
      const vad = await MicVAD.new({
        model: 'v5',
        baseAssetPath: '/vad/',
        onnxWASMBasePath: '/vad/',
        positiveSpeechThreshold,
        negativeSpeechThreshold,
        redemptionMs: Math.max(300, params.silenceDelayMs),
        preSpeechPadMs: 300,
        minSpeechMs: 250,
        submitUserSpeechOnPause: false,
        startOnLoad: false,
        getStream: () =>
          navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1,
            },
          }),
        onSpeechStart: () => {
          const decision = this.gate.evaluateSpeechStart();
          if (decision === 'suppress') {
            return;
          }
          if (decision === 'barge_in') {
            this.callbacks.onBargeIn?.();
          }
          this.callbacks.onSpeechStart?.();
        },
        onSpeechEnd: (audio: Float32Array) => {
          if (!this.gate.evaluateSpeechEnd()) {
            return;
          }
          if (audio.length < 1600) {
            // < 100ms noise click
            return;
          }
          const durationMs = Math.round((audio.length / 16000) * 1000);
          const wavBase64 = encodeFloat32ToWavBase64(audio, 16000);
          this.callbacks.onSpeechSegment?.(wavBase64, durationMs);
        },
      });

      this.vad = vad;
      this.running = true;

      if (!this.gate.shouldSuppressHardwareMic()) {
        await vad.start();
        this.callbacks.onListeningChange?.(true);
      } else {
        this.callbacks.onListeningChange?.(false);
      }
    } catch (err) {
      this.running = false;
      this.callbacks.onListeningChange?.(false);
      this.callbacks.onError?.(
        `Silero VAD の初期化に失敗しました: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  setAiSpeaking(speaking: boolean): void {
    this.gate.setAiSpeaking(speaking);

    if (this.resumeTimer !== null) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
    }

    if (!this.running || !this.vad) {
      return;
    }

    if (this.gate.shouldSuppressHardwareMic()) {
      void this.vad.pause().catch(() => undefined);
      this.callbacks.onListeningChange?.(false);
    } else if (!speaking) {
      // Wait 450ms post-speech cooldown before reopening mic so speaker reverb is not captured
      this.resumeTimer = setTimeout(() => {
        this.resumeTimer = null;
        if (this.running && this.vad && !this.gate.shouldSuppressHardwareMic()) {
          void this.vad.start().catch(() => undefined);
          this.callbacks.onListeningChange?.(true);
        }
      }, 450);
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.resumeTimer !== null) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
    }
    if (this.vad) {
      const target = this.vad;
      this.vad = null;
      await target.destroy().catch(() => undefined);
    }
    this.callbacks.onListeningChange?.(false);
  }
}

export class PushToTalkRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private recording = false;

  isRecording(): boolean {
    return this.recording;
  }

  async start(): Promise<void> {
    if (this.recording) return;
    this.chunks = [];
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });

    const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';

    this.recorder = preferredMime
      ? new MediaRecorder(this.stream, { mimeType: preferredMime })
      : new MediaRecorder(this.stream);

    this.recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    this.recorder.start();
    this.recording = true;
  }

  async stopAndEncodeWav(): Promise<{ audioBase64: string; mimeType: string } | null> {
    if (!this.recording || !this.recorder) {
      return null;
    }

    const recorder = this.recorder;
    const stream = this.stream;
    this.recording = false;
    this.recorder = null;
    this.stream = null;

    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        resolve(new Blob(this.chunks, { type: recorder.mimeType || 'audio/webm' }));
      };
      recorder.stop();
    });

    for (const track of stream?.getTracks() ?? []) {
      track.stop();
    }
    this.chunks = [];

    if (blob.size === 0) {
      return null;
    }

    try {
      const arrayBuffer = await blob.arrayBuffer();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ sampleRate: 16000 });
      try {
        const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
        const channel = decoded.getChannelData(0);
        const wavBase64 = encodeFloat32ToWavBase64(channel, decoded.sampleRate);
        return { audioBase64: wavBase64, mimeType: 'audio/wav' };
      } finally {
        await ctx.close().catch(() => undefined);
      }
    } catch {
      // Fallback: send raw webm blob directly
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return {
        audioBase64: uint8ToBase64(bytes),
        mimeType: blob.type.split(';')[0] || 'audio/webm',
      };
    }
  }

  cancel(): void {
    this.recording = false;
    try {
      if (this.recorder && this.recorder.state !== 'inactive') {
        this.recorder.stop();
      }
    } catch {
      // Ignore
    }
    for (const track of this.stream?.getTracks() ?? []) {
      track.stop();
    }
    this.recorder = null;
    this.stream = null;
    this.chunks = [];
  }
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function isWebSpeechAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function startWebSpeechOnce(
  lang: string,
  onTranscript: (text: string) => void,
  onError: (msg: string) => void,
  onEnd: () => void
): () => void {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) {
    onError('この環境では Web Speech API が利用できません。Gemini Audio または Faster-Whisper を選択してください。');
    onEnd();
    return () => undefined;
  }

  const recognition = new Ctor();
  recognition.lang = lang || 'ja-JP';
  recognition.continuous = false;
  recognition.interimResults = false;

  recognition.onresult = (event) => {
    const parts: string[] = [];
    for (let i = 0; i < event.results.length; i += 1) {
      const item = event.results[i]?.[0]?.transcript;
      if (item) parts.push(item);
    }
    const text = parts.join('').trim();
    if (text) {
      onTranscript(text);
    }
  };

  recognition.onerror = (event) => {
    if (event.error !== 'no-speech' && event.error !== 'aborted') {
      onError(`Web Speech API エラー: ${event.error}`);
    }
  };

  recognition.onend = onEnd;
  recognition.start();

  return () => {
    try {
      recognition.stop();
    } catch {
      // Ignore
    }
  };
}
