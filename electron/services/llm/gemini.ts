import {
  classifyFetchError,
  LLMProviderError,
  type LLMProvider,
  type LLMStreamRequest,
  type LLMStreamResult,
} from './interface';

export interface GeminiConfig {
  apiKey: string;
  model: string;
}

interface GeminiStreamChunk {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

export class GeminiLLMProvider implements LLMProvider {
  readonly id = 'gemini' as const;
  private readonly config: GeminiConfig;

  constructor(config: GeminiConfig) {
    this.config = config;
  }

  async streamChat(request: LLMStreamRequest): Promise<LLMStreamResult> {
    const modelName = this.config.model.trim();
    const safeEndpointLabel = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:streamGenerateContent`;

    if (!this.config.apiKey.trim()) {
      throw new LLMProviderError(
        'AUTH_ERROR',
        'gemini',
        'Gemini APIキーが未設定です。設定画面からAPIキーを登録してください。',
        safeEndpointLabel
      );
    }

    const endpointUrl = `${safeEndpointLabel}?alt=sse`;
    const startedAt = Date.now();

    const controller = new AbortController();
    let didTimeout = false;
    let receivedFirstToken = false;

    const onExternalAbort = (): void => {
      controller.abort();
    };
    if (request.signal.aborted) {
      controller.abort();
    } else {
      request.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const timeoutHandle = setTimeout(() => {
      if (!receivedFirstToken) {
        didTimeout = true;
        controller.abort();
      }
    }, request.firstTokenTimeoutMs);

    try {
      const contents = request.messages
        .filter((msg) => msg.role !== 'system')
        .map((msg) => ({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }],
        }));

      const payload: Record<string, unknown> = {
        systemInstruction: {
          parts: [{ text: request.systemPrompt }],
        },
        contents,
        generationConfig: {
          temperature: request.temperature,
        },
      };

      if (request.enableGoogleSearch) {
        payload.tools = [{ google_search: {} }];
      }

      const response = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.config.apiKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        let detail = response.statusText;
        try {
          const parsedErr = JSON.parse(errorBody) as GeminiStreamChunk;
          if (parsedErr.error?.message) {
            detail = parsedErr.error.message;
          } else if (errorBody) {
            detail = errorBody.slice(0, 400);
          }
        } catch {
          if (errorBody) {
            detail = errorBody.slice(0, 400);
          }
        }
        const code = response.status === 401 || response.status === 403 ? 'AUTH_ERROR' : 'API_ERROR';
        throw new LLMProviderError(
          code,
          'gemini',
          `Gemini APIエラー (HTTP ${response.status}): ${detail}`,
          safeEndpointLabel
        );
      }

      if (!response.body) {
        throw new LLMProviderError(
          'API_ERROR',
          'gemini',
          'Gemini API からストリーム応答を受信できませんでした。',
          safeEndpointLabel
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let rawContent = '';
      let firstTokenLatencyMs = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || !line.startsWith('data:')) continue;

          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;

          try {
            const parsed = JSON.parse(dataStr) as GeminiStreamChunk;
            if (parsed.error?.message) {
              throw new LLMProviderError(
                'API_ERROR',
                'gemini',
                `Gemini APIエラー: ${parsed.error.message}`,
                safeEndpointLabel
              );
            }

            const parts = parsed.candidates?.[0]?.content?.parts ?? [];
            const delta = parts
              .map((part) => part.text ?? '')
              .join('');

            if (delta.length > 0) {
              if (!receivedFirstToken) {
                receivedFirstToken = true;
                clearTimeout(timeoutHandle);
                firstTokenLatencyMs = Date.now() - startedAt;
              }
              rawContent += delta;
              request.onDelta(delta);
            }
          } catch (parseErr) {
            if (parseErr instanceof LLMProviderError) {
              throw parseErr;
            }
          }
        }
      }

      return {
        rawContent,
        model: modelName,
        latencyMs: firstTokenLatencyMs || Date.now() - startedAt,
      };
    } catch (error) {
      throw classifyFetchError(error, 'gemini', safeEndpointLabel, didTimeout);
    } finally {
      clearTimeout(timeoutHandle);
      request.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
