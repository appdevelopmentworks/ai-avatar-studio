import {
  classifySTTError,
  STTProviderError,
  type STTProvider,
  type STTTranscribeInput,
  type STTTranscribeOutput,
} from './interface';

export interface FasterWhisperConfig {
  baseUrl: string;
  model: string;
  language: string;
}

export class FasterWhisperSTTProvider implements STTProvider {
  readonly id = 'faster_whisper_local' as const;
  private readonly config: FasterWhisperConfig;

  constructor(config: FasterWhisperConfig) {
    this.config = config;
  }

  async transcribe(input: STTTranscribeInput): Promise<STTTranscribeOutput> {
    const base = this.config.baseUrl.replace(/\/+$/, '');
    const endpointUrl = `${base}/audio/transcriptions`;
    const startedAt = Date.now();

    const controller = new AbortController();
    let didTimeout = false;

    const onExternalAbort = (): void => controller.abort();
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
      const ext = input.mimeType.includes('webm') ? 'webm' : 'wav';
      const formData = new FormData();
      const uint8 = new Uint8Array(input.audio);
      const blob = new Blob([uint8], { type: input.mimeType || 'audio/wav' });
      formData.append('file', blob, `speech.${ext}`);
      formData.append('model', this.config.model || 'large-v3-turbo');
      const lang = (input.language ?? this.config.language).trim();
      if (lang) {
        formData.append('language', lang);
      }
      formData.append('response_format', 'json');

      const response = await fetch(endpointUrl, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });

      const bodyText = await response.text().catch(() => '');
      if (!response.ok) {
        throw new STTProviderError(
          'API_ERROR',
          'faster_whisper_local',
          `Faster-Whisper エラー (HTTP ${response.status}): ${bodyText.slice(0, 300) || response.statusText}`,
          endpointUrl
        );
      }

      let text = '';
      try {
        const parsed = JSON.parse(bodyText) as { text?: string };
        text = (parsed.text ?? '').trim();
      } catch {
        text = bodyText.trim();
      }

      return {
        text,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      throw classifySTTError(error, 'faster_whisper_local', endpointUrl, didTimeout);
    } finally {
      clearTimeout(timeoutHandle);
      input.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
