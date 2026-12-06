import type { AvatarState, TTSSynthesizeResponse } from '../../shared/types';

export interface AudioQueueSentence {
  id: string;
  text: string;
  avatarState: AvatarState;
  audioBase64?: string;
  mimeType?: string;
}

export interface DecodedAudioHandle {
  durationSec: number;
  raw: unknown;
}

export interface ScheduledPlaybackHandle {
  startTimeSec: number;
  endTimeSec: number;
  stop: () => void;
  finished: Promise<void>;
}

export interface AudioPlaybackBackend {
  getCurrentTime(): number;
  ensureResumed(): Promise<void>;
  decodeBase64Audio(base64: string, mimeType: string): Promise<DecodedAudioHandle>;
  schedule(
    decoded: DecodedAudioHandle,
    startTimeSec: number
  ): ScheduledPlaybackHandle;
  stopAll(): void;
  close(): Promise<void>;
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  if (typeof window !== 'undefined' && typeof window.atob === 'function') {
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }
  const buf = Buffer.from(base64, 'base64');
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

export class WebAudioPlaybackBackend implements AudioPlaybackBackend {
  private ctx: AudioContext | null = null;
  private readonly activeSources = new Set<AudioBufferSourceNode>();

  private getContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  getCurrentTime(): number {
    return this.getContext().currentTime;
  }

  async ensureResumed(): Promise<void> {
    const ctx = this.getContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  }

  async decodeBase64Audio(base64: string, _mimeType: string): Promise<DecodedAudioHandle> {
    const ctx = this.getContext();
    const arrayBuffer = base64ToArrayBuffer(base64);
    // Copy slice because decodeAudioData detaches the buffer
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    return {
      durationSec: decoded.duration,
      raw: decoded,
    };
  }

  schedule(decoded: DecodedAudioHandle, startTimeSec: number): ScheduledPlaybackHandle {
    const ctx = this.getContext();
    const buffer = decoded.raw as AudioBuffer;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    this.activeSources.add(source);

    let resolveFinished!: () => void;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });

    let ended = false;
    const finalize = () => {
      if (ended) return;
      ended = true;
      this.activeSources.delete(source);
      source.disconnect();
      resolveFinished();
    };

    source.onended = finalize;
    source.start(startTimeSec);

    return {
      startTimeSec,
      endTimeSec: startTimeSec + buffer.duration,
      stop: () => {
        try {
          source.stop();
        } catch {
          // Ignore if already stopped
        }
        finalize();
      },
      finished,
    };
  }

  stopAll(): void {
    for (const source of Array.from(this.activeSources)) {
      try {
        source.stop();
      } catch {
        // Ignore already stopped sources
      }
      source.disconnect();
      this.activeSources.delete(source);
    }
  }

  async close(): Promise<void> {
    this.stopAll();
    if (this.ctx) {
      await this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}

export async function playBase64AudioOnce(
  base64: string,
  mimeType = 'audio/wav'
): Promise<void> {
  const backend = new WebAudioPlaybackBackend();
  try {
    await backend.ensureResumed();
    const decoded = await backend.decodeBase64Audio(base64, mimeType);
    const start = backend.getCurrentTime() + 0.02;
    const handle = backend.schedule(decoded, start);
    await handle.finished;
  } finally {
    await backend.close();
  }
}

interface InternalQueueEntry {
  sentence: AudioQueueSentence;
  generation: number;
  synthesisPromise: Promise<TTSSynthesizeResponse>;
}

export interface GaplessAudioQueueOptions {
  synthesize: (requestId: string, text: string) => Promise<TTSSynthesizeResponse>;
  onCancelAll?: () => void;
  onSentenceStart?: (sentence: AudioQueueSentence) => void;
  onFallbackNotice?: (notice: string) => void;
  onError?: (error: Extract<TTSSynthesizeResponse, { ok: false }>) => void;
  onDrain?: () => void;
  backend?: AudioPlaybackBackend;
}

export class GaplessAudioQueue {
  private readonly synthesizeFn: GaplessAudioQueueOptions['synthesize'];
  private readonly onCancelAll?: () => void;
  private readonly onSentenceStart?: (sentence: AudioQueueSentence) => void;
  private readonly onFallbackNotice?: (notice: string) => void;
  private readonly onError?: (error: Extract<TTSSynthesizeResponse, { ok: false }>) => void;
  private readonly onDrain?: () => void;
  private readonly backend: AudioPlaybackBackend;

  private generation = 0;
  private seqCounter = 0;
  private streamCompleted = false;
  private isProcessing = false;
  private inFlightPlaybacks = 0;
  private nextPlayTimeSec = 0;
  private reportedErrorInTurn = false;
  private reportedFallbackInTurn = false;

  private readonly entries: InternalQueueEntry[] = [];
  private readonly startTimers = new Set<ReturnType<typeof setTimeout>>();

  constructor(options: GaplessAudioQueueOptions) {
    this.synthesizeFn = options.synthesize;
    this.onCancelAll = options.onCancelAll;
    this.onSentenceStart = options.onSentenceStart;
    this.onFallbackNotice = options.onFallbackNotice;
    this.onError = options.onError;
    this.onDrain = options.onDrain;
    this.backend = options.backend ?? new WebAudioPlaybackBackend();
  }

  beginTurn(): void {
    this.cancel();
    this.streamCompleted = false;
    this.reportedErrorInTurn = false;
    this.reportedFallbackInTurn = false;
    this.nextPlayTimeSec = 0;
  }

  enqueue(text: string, avatarState: AvatarState): void {
    const clean = text.trim();
    if (!clean) return;

    const gen = this.generation;
    const id = `tts-${gen}-${++this.seqCounter}`;

    // Kick off synthesis immediately so sentence N+1 synthesizes while sentence N plays
    const synthesisPromise = this.synthesizeFn(id, clean).catch(
      (err): TTSSynthesizeResponse => ({
        ok: false,
        code: 'UNKNOWN',
        provider: 'voicevox',
        message: err instanceof Error ? err.message : String(err),
      })
    );

    this.entries.push({
      sentence: { id, text: clean, avatarState },
      generation: gen,
      synthesisPromise,
    });

    if (!this.isProcessing) {
      void this.processLoop(gen);
    }
  }

  markStreamComplete(): void {
    this.streamCompleted = true;
    this.checkDrain(this.generation);
  }

  isBusy(): boolean {
    return this.isProcessing || this.entries.length > 0 || this.inFlightPlaybacks > 0;
  }

  cancel(): void {
    this.generation += 1;
    this.entries.length = 0;
    this.streamCompleted = false;
    this.isProcessing = false;
    this.inFlightPlaybacks = 0;
    this.nextPlayTimeSec = 0;

    for (const timer of this.startTimers) {
      clearTimeout(timer);
    }
    this.startTimers.clear();

    this.backend.stopAll();
    this.onCancelAll?.();
  }

  async dispose(): Promise<void> {
    this.cancel();
    await this.backend.close();
  }

  private async processLoop(gen: number): Promise<void> {
    this.isProcessing = true;

    try {
      while (this.entries.length > 0 && this.generation === gen) {
        const entry = this.entries.shift()!;
        const response = await entry.synthesisPromise;

        if (this.generation !== gen) {
          return;
        }

        if (!response.ok) {
          if (response.code !== 'ABORTED' && !this.reportedErrorInTurn) {
            this.reportedErrorInTurn = true;
            this.onError?.(response);
          }
          continue;
        }

        if (response.fallbackUsed && response.fallbackNotice && !this.reportedFallbackInTurn) {
          this.reportedFallbackInTurn = true;
          this.onFallbackNotice?.(response.fallbackNotice);
        }

        try {
          await this.backend.ensureResumed();
          const decoded = await this.backend.decodeBase64Audio(
            response.audioBase64,
            response.mimeType
          );

          if (this.generation !== gen) {
            return;
          }

          const now = this.backend.getCurrentTime();
          const startTime = Math.max(now + 0.015, this.nextPlayTimeSec);
          const scheduled = this.backend.schedule(decoded, startTime);
          this.nextPlayTimeSec = scheduled.endTimeSec;
          this.inFlightPlaybacks += 1;

          const enrichedSentence: AudioQueueSentence = {
            ...entry.sentence,
            audioBase64: response.audioBase64,
            mimeType: response.mimeType,
          };

          const delayMs = Math.max(0, Math.round((startTime - now) * 1000));
          if (delayMs <= 20) {
            this.onSentenceStart?.(enrichedSentence);
          } else {
            const timer = setTimeout(() => {
              this.startTimers.delete(timer);
              if (this.generation === gen) {
                this.onSentenceStart?.(enrichedSentence);
              }
            }, delayMs);
            this.startTimers.add(timer);
          }

          void scheduled.finished.then(() => {
            if (this.generation !== gen) return;
            this.inFlightPlaybacks = Math.max(0, this.inFlightPlaybacks - 1);
            this.checkDrain(gen);
          });
        } catch (decodeErr) {
          if (!this.reportedErrorInTurn) {
            this.reportedErrorInTurn = true;
            this.onError?.({
              ok: false,
              code: 'API_ERROR',
              provider: response.provider,
              message: `音声データのデコードに失敗しました: ${
                decodeErr instanceof Error ? decodeErr.message : String(decodeErr)
              }`,
            });
          }
        }
      }
    } finally {
      if (this.generation === gen) {
        this.isProcessing = false;
        this.checkDrain(gen);
      }
    }
  }

  private checkDrain(gen: number): void {
    if (
      this.generation === gen &&
      this.streamCompleted &&
      !this.isProcessing &&
      this.entries.length === 0 &&
      this.inFlightPlaybacks === 0
    ) {
      this.streamCompleted = false;
      this.onDrain?.();
    }
  }
}
