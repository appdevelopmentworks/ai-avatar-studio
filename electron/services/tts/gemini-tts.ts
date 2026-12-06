import {
  classifyTTSError,
  parsePcmRateFromMime,
  TTSProviderError,
  wrapPcm16ToWav,
  type TTSProvider,
  type TTSSynthesisInput,
  type TTSSynthesisOutput,
} from './interface';

export interface GeminiTTSConfig {
  apiKey: string;
  model: string;
  voiceName: string;
  styleInstruction: string;
}

interface GeminiTTSResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        inlineData?: {
          mimeType?: string;
          data?: string;
        };
      }>;
    };
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

export class GeminiTTSProvider implements TTSProvider {
  readonly id = 'gemini_tts' as const;
  private readonly config: GeminiTTSConfig;

  constructor(config: GeminiTTSConfig) {
    this.config = config;
  }

  async synthesize(input: TTSSynthesisInput): Promise<TTSSynthesisOutput> {
    const modelName = this.config.model.trim();
    const endpointUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent`;
    const startedAt = Date.now();

    if (!this.config.apiKey.trim()) {
      throw new TTSProviderError(
        'AUTH_ERROR',
        'gemini_tts',
        'Gemini APIキーが未設定です。設定画面からAPIキーを登録してください。',
        endpointUrl
      );
    }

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

    // Cloud Gemini TTS preview models often take 15-35s on cold start / longer phrases
    const effectiveTimeoutMs = Math.max(input.timeoutMs, 45000);
    const timeoutHandle = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, effectiveTimeoutMs);

    try {
      const style = this.config.styleInstruction.trim();
      const promptText = style ? `${style}:\n${input.text}` : input.text;

      const payload = {
        contents: [
          {
            role: 'user',
            parts: [{ text: promptText }],
          },
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: this.config.voiceName.trim() || 'Kore',
              },
            },
          },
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
          const parsedErr = JSON.parse(bodyText) as GeminiTTSResponse;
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
        throw new TTSProviderError(
          code,
          'gemini_tts',
          `Gemini TTS エラー (HTTP ${response.status}): ${detail}`,
          endpointUrl
        );
      }

      const parsed = JSON.parse(bodyText) as GeminiTTSResponse;
      const parts = parsed.candidates?.[0]?.content?.parts ?? [];
      const audioPart = parts.find((p) => p.inlineData?.data);

      if (!audioPart?.inlineData?.data) {
        throw new TTSProviderError(
          'API_ERROR',
          'gemini_tts',
          'Gemini TTS から音声データ（inlineData）が返却されませんでした。モデルが音声出力に対応しているか確認してください。',
          endpointUrl
        );
      }

      const rawMime = audioPart.inlineData.mimeType ?? 'audio/L16;codec=pcm;rate=24000';
      const rawBuffer = Buffer.from(audioPart.inlineData.data, 'base64');

      // Wrap raw PCM (audio/L16 or audio/pcm) into RIFF/WAV so Web Audio decodeAudioData always succeeds
      const lowerMime = rawMime.toLowerCase();
      if (lowerMime.includes('l16') || lowerMime.includes('pcm')) {
        const sampleRate = parsePcmRateFromMime(rawMime, 24000);
        const wavBuffer = wrapPcm16ToWav(rawBuffer, sampleRate, 1, 16);
        return {
          audio: wavBuffer,
          mimeType: 'audio/wav',
          latencyMs: Date.now() - startedAt,
        };
      }

      return {
        audio: rawBuffer,
        mimeType: rawMime.split(';')[0]?.trim() || 'audio/wav',
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      throw classifyTTSError(error, 'gemini_tts', endpointUrl, didTimeout);
    } finally {
      clearTimeout(timeoutHandle);
      input.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
