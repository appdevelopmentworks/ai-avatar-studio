import type { VoicevoxSpeakerOption } from '../../../shared/types';
import {
  classifyTTSError,
  TTSProviderError,
  type TTSProvider,
  type TTSSynthesisInput,
  type TTSSynthesisOutput,
} from './interface';

export interface VoicevoxTTSConfig {
  baseUrl: string;
  speakerId: number;
  speedScale: number;
  pitchScale: number;
}

interface VoicevoxSpeakerApiEntry {
  name?: string;
  styles?: Array<{
    name?: string;
    id?: number;
  }>;
}

export async function fetchVoicevoxSpeakers(
  baseUrl: string,
  timeoutMs = 5000
): Promise<VoicevoxSpeakerOption[]> {
  const base = baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${base}/speakers`, { signal: controller.signal });
    if (!res.ok) return [];
    const raw = (await res.json()) as VoicevoxSpeakerApiEntry[];
    if (!Array.isArray(raw)) return [];

    const options: VoicevoxSpeakerOption[] = [];
    for (const speaker of raw) {
      const speakerName = speaker.name?.trim() || '不明な話者';
      for (const style of speaker.styles ?? []) {
        if (typeof style.id === 'number') {
          const styleName = style.name?.trim() || 'ノーマル';
          options.push({
            id: style.id,
            label: `${speakerName} (${styleName}) [ID:${style.id}]`,
          });
        }
      }
    }
    return options.sort((a, b) => a.id - b.id);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export class VoicevoxTTSProvider implements TTSProvider {
  readonly id = 'voicevox' as const;
  private readonly config: VoicevoxTTSConfig;

  constructor(config: VoicevoxTTSConfig) {
    this.config = config;
  }

  async synthesize(input: TTSSynthesisInput): Promise<TTSSynthesisOutput> {
    const base = this.config.baseUrl.replace(/\/+$/, '');
    const queryUrl = `${base}/audio_query?text=${encodeURIComponent(input.text)}&speaker=${encodeURIComponent(
      String(this.config.speakerId)
    )}`;
    const synthesisUrl = `${base}/synthesis?speaker=${encodeURIComponent(
      String(this.config.speakerId)
    )}`;
    const startedAt = Date.now();

    const controller = new AbortController();
    let didTimeout = false;

    const onExternalAbort = (): void => {
      controller.abort();
    };
    if (input.signal.aborted) {
      controller.abort();
    } else {
      input.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const timeoutHandle = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, input.timeoutMs);

    try {
      // Step 1: /audio_query
      const queryRes = await fetch(queryUrl, {
        method: 'POST',
        signal: controller.signal,
      });

      if (!queryRes.ok) {
        const errorBody = await queryRes.text().catch(() => '');
        throw new TTSProviderError(
          'API_ERROR',
          'voicevox',
          `VOICEVOX /audio_query エラー (HTTP ${queryRes.status}): ${errorBody.slice(0, 300) || queryRes.statusText}`,
          queryUrl
        );
      }

      const audioQuery = (await queryRes.json()) as Record<string, unknown>;
      audioQuery.speedScale = this.config.speedScale;
      audioQuery.pitchScale = this.config.pitchScale;

      // Step 2: /synthesis
      const synthRes = await fetch(synthesisUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'audio/wav',
        },
        body: JSON.stringify(audioQuery),
        signal: controller.signal,
      });

      if (!synthRes.ok) {
        const errorBody = await synthRes.text().catch(() => '');
        throw new TTSProviderError(
          'API_ERROR',
          'voicevox',
          `VOICEVOX /synthesis エラー (HTTP ${synthRes.status}): ${errorBody.slice(0, 300) || synthRes.statusText}`,
          synthesisUrl
        );
      }

      const arrayBuffer = await synthRes.arrayBuffer();
      const audio = Buffer.from(arrayBuffer);
      if (audio.byteLength === 0) {
        throw new TTSProviderError(
          'API_ERROR',
          'voicevox',
          'VOICEVOX ENGINE から空の音声データが返されました。',
          synthesisUrl
        );
      }

      return {
        audio,
        mimeType: 'audio/wav',
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      throw classifyTTSError(error, 'voicevox', base, didTimeout);
    } finally {
      clearTimeout(timeoutHandle);
      input.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
