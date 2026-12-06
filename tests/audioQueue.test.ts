import { describe, expect, it, vi } from 'vitest';
import type { TTSSynthesizeResponse } from '../shared/types';
import {
  GaplessAudioQueue,
  type AudioPlaybackBackend,
  type DecodedAudioHandle,
  type ScheduledPlaybackHandle,
} from '../src/lib/audioQueue';

class FakeAudioBackend implements AudioPlaybackBackend {
  currentTime = 1.0;
  scheduledLog: Array<{ label: string; startTimeSec: number; endTimeSec: number }> = [];
  stoppedCount = 0;
  private finishResolvers: Array<() => void> = [];

  getCurrentTime(): number {
    return this.currentTime;
  }

  async ensureResumed(): Promise<void> {
    return;
  }

  async decodeBase64Audio(base64: string): Promise<DecodedAudioHandle> {
    const label = Buffer.from(base64, 'base64').toString('utf-8');
    return { durationSec: 0.5, raw: label };
  }

  schedule(decoded: DecodedAudioHandle, startTimeSec: number): ScheduledPlaybackHandle {
    const endTimeSec = startTimeSec + decoded.durationSec;
    this.scheduledLog.push({
      label: String(decoded.raw),
      startTimeSec,
      endTimeSec,
    });

    let resolveFinished!: () => void;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
      this.finishResolvers.push(resolve);
    });

    return {
      startTimeSec,
      endTimeSec,
      stop: () => {
        resolveFinished();
      },
      finished,
    };
  }

  finishNext(): void {
    const fn = this.finishResolvers.shift();
    fn?.();
  }

  finishAll(): void {
    while (this.finishResolvers.length > 0) {
      this.finishNext();
    }
  }

  stopAll(): void {
    this.stoppedCount += 1;
    this.finishAll();
  }

  async close(): Promise<void> {
    this.stopAll();
  }
}

function makeAudioResponse(label: string, extra?: Partial<Extract<TTSSynthesizeResponse, { ok: true }>>): TTSSynthesizeResponse {
  return {
    ok: true,
    audioBase64: Buffer.from(label, 'utf-8').toString('base64'),
    mimeType: 'audio/wav',
    provider: 'voicevox',
    latencyMs: 50,
    ...extra,
  };
}

describe('GaplessAudioQueue', () => {
  it('starts playing sentence 1 immediately before stream finishes and schedules sentence 2 gaplessly in FIFO order even if sentence 2 synthesizes faster', async () => {
    const backend = new FakeAudioBackend();
    const startedTexts: string[] = [];
    const onDrain = vi.fn();

    let resolveFirst!: (res: TTSSynthesizeResponse) => void;
    const firstPromise = new Promise<TTSSynthesizeResponse>((resolve) => {
      resolveFirst = resolve;
    });

    const queue = new GaplessAudioQueue({
      backend,
      synthesize: async (_id, text) => {
        if (text === '第一文です。') {
          return firstPromise;
        }
        // Second sentence resolves immediately (faster than first!)
        return makeAudioResponse('S2');
      },
      onSentenceStart: (s) => startedTexts.push(s.text),
      onDrain,
    });

    queue.beginTurn();
    queue.enqueue('第一文です。', 'speaking_smile');
    queue.enqueue('第二文です。', 'speaking_serious');

    // Wait a tick: sentence 2 already resolved, but MUST wait for sentence 1 to preserve order
    await Promise.resolve();
    expect(backend.scheduledLog).toHaveLength(0);

    // Resolve sentence 1 while LLM stream is still ongoing (markStreamComplete NOT called yet)
    resolveFirst(makeAudioResponse('S1'));
    await new Promise((r) => setTimeout(r, 20));

    expect(backend.scheduledLog.map((x) => x.label)).toEqual(['S1', 'S2']);
    // Gapless check: S2 starts at exact endTime of S1
    expect(backend.scheduledLog[1]!.startTimeSec).toBeCloseTo(
      backend.scheduledLog[0]!.endTimeSec,
      5
    );
    expect(startedTexts[0]).toBe('第一文です。');
    expect(onDrain).not.toHaveBeenCalled();

    // Stream finishes, but audio is still playing -> onDrain must still wait
    queue.markStreamComplete();
    await Promise.resolve();
    expect(onDrain).not.toHaveBeenCalled();

    // Audio buffers finish playing -> now onDrain fires cleanly
    backend.finishAll();
    await new Promise((r) => setTimeout(r, 10));
    expect(onDrain).toHaveBeenCalledTimes(1);
  });

  it('reports TTS error once per turn without crashing and still drains to idle', async () => {
    const backend = new FakeAudioBackend();
    const onError = vi.fn();
    const onDrain = vi.fn();

    const queue = new GaplessAudioQueue({
      backend,
      synthesize: async () => ({
        ok: false,
        code: 'CONNECTION_REFUSED',
        provider: 'voicevox',
        message: 'VOICEVOX ENGINE に接続できません',
        endpointUrl: 'http://127.0.0.1:50021',
      }),
      onError,
      onDrain,
    });

    queue.beginTurn();
    queue.enqueue('一文目。', 'speaking_neutral');
    queue.enqueue('二文目。', 'speaking_neutral');
    queue.markStreamComplete();

    await new Promise((r) => setTimeout(r, 20));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onDrain).toHaveBeenCalledTimes(1);
  });

  it('cancels active playback and ignores stale synthesis responses', async () => {
    const backend = new FakeAudioBackend();
    const onCancelAll = vi.fn();
    let resolveSlow!: (res: TTSSynthesizeResponse) => void;

    const queue = new GaplessAudioQueue({
      backend,
      synthesize: () =>
        new Promise<TTSSynthesizeResponse>((resolve) => {
          resolveSlow = resolve;
        }),
      onCancelAll,
    });

    queue.beginTurn();
    queue.enqueue('中断される文。', 'speaking_neutral');
    queue.cancel();

    expect(onCancelAll).toHaveBeenCalled();
    resolveSlow(makeAudioResponse('STALE'));
    await new Promise((r) => setTimeout(r, 20));
    expect(backend.scheduledLog).toHaveLength(0);
  });
});
