import {
  classifySTTError,
  STTProviderError,
  type STTProvider,
  type STTTranscribeInput,
  type STTTranscribeOutput,
} from './interface';

export interface GeminiAudioSTTConfig {
  apiKey: string;
  model: string;
}

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  error?: {
    message?: string;
  };
}

export class GeminiAudioSTTProvider implements STTProvider {
  readonly id = 'gemini_audio' as const;
  private readonly config: GeminiAudioSTTConfig;

  constructor(config: GeminiAudioSTTConfig) {
    this.config = config;
  }

  async transcribe(input: STTTranscribeInput): Promise<STTTranscribeOutput> {
    const modelName = this.config.model.trim() || 'gemini-3.5-flash-lite';
    const endpointUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent`;
    const startedAt = Date.now();

    if (!this.config.apiKey.trim()) {
      throw new STTProviderError(
        'AUTH_ERROR',
        'gemini_audio',
        'Gemini APIキーが未設定です。設定画面からAPIキーを登録してください。',
        endpointUrl
      );
    }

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
    }, Math.max(input.timeoutMs, 25000));

    try {
      const payload = {
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: '次の音声を正確に文字起こししてください。無音や雑音のみで発話がない場合は空文字だけを返してください。説明や記号の装飾は一切不要です。',
              },
              {
                inlineData: {
                  mimeType: input.mimeType || 'audio/wav',
                  data: input.audio.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
        },
      };

      const response = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.config.apiKey.trim(),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const bodyText = await response.text().catch(() => '');
      if (!response.ok) {
        let detail = response.statusText;
        try {
          const parsedErr = JSON.parse(bodyText) as GeminiGenerateResponse;
          if (parsedErr.error?.message) {
            detail = parsedErr.error.message;
          } else if (bodyText) {
            detail = bodyText.slice(0, 400);
          }
        } catch {
          if (bodyText) {
            detail = bodyText.slice(0, 400);
          }
        }
        const code = response.status === 401 || response.status === 403 ? 'AUTH_ERROR' : 'API_ERROR';
        throw new STTProviderError(
          code,
          'gemini_audio',
          `Gemini Audio STT エラー (HTTP ${response.status}): ${detail}`,
          endpointUrl
        );
      }

      const parsed = JSON.parse(bodyText) as GeminiGenerateResponse;
      const parts = parsed.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .map((p) => p.text ?? '')
        .join('')
        .trim();

      return {
        text,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      throw classifySTTError(error, 'gemini_audio', endpointUrl, didTimeout);
    } finally {
      clearTimeout(timeoutHandle);
      input.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
