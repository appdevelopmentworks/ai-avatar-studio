import {
  classifyFetchError,
  LLMProviderError,
  type LLMProvider,
  type LLMStreamRequest,
  type LLMStreamResult,
} from './interface';
import type { LLMProviderId } from '../../../shared/types';

export interface OpenAICompatibleConfig {
  providerId: Extract<LLMProviderId, 'openrouter' | 'openai_compatible'>;
  baseUrl: string;
  model: string;
  apiKey?: string;
  requireApiKey?: boolean;
  extraHeaders?: Record<string, string>;
}

interface OpenAIStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string;
    };
  }>;
  error?: {
    message?: string;
  };
}

export class OpenAICompatibleLLMProvider implements LLMProvider {
  readonly id: Extract<LLMProviderId, 'openrouter' | 'openai_compatible'>;
  private readonly config: OpenAICompatibleConfig;

  constructor(config: OpenAICompatibleConfig) {
    this.id = config.providerId;
    this.config = config;
  }

  async streamChat(request: LLMStreamRequest): Promise<LLMStreamResult> {
    const base = this.config.baseUrl.replace(/\/+$/, '');
    const endpointUrl = `${base}/chat/completions`;
    const startedAt = Date.now();

    if (this.config.requireApiKey && !this.config.apiKey?.trim()) {
      const label = this.id === 'openrouter' ? 'OpenRouter' : 'カスタムOpenAI互換';
      throw new LLMProviderError(
        'AUTH_ERROR',
        this.id,
        `${label} のAPIキーが未設定です。設定画面からAPIキーを登録してください。`,
        endpointUrl
      );
    }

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
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(this.config.extraHeaders ?? {}),
      };
      if (this.config.apiKey?.trim()) {
        headers.Authorization = `Bearer ${this.config.apiKey.trim()}`;
      }

      const payload = {
        model: this.config.model,
        stream: true,
        temperature: request.temperature,
        messages: [
          { role: 'system', content: request.systemPrompt },
          ...request.messages,
        ],
      };

      const response = await fetch(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        let detail = response.statusText;
        try {
          const parsedErr = JSON.parse(errorBody) as OpenAIStreamChunk;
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
          this.id,
          `${this.id} APIエラー (HTTP ${response.status}): ${detail}`,
          endpointUrl
        );
      }

      if (!response.body) {
        throw new LLMProviderError(
          'API_ERROR',
          this.id,
          `${this.id} からストリーム応答を受信できませんでした。`,
          endpointUrl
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
            const parsed = JSON.parse(dataStr) as OpenAIStreamChunk;
            if (parsed.error?.message) {
              throw new LLMProviderError(
                'API_ERROR',
                this.id,
                `${this.id} APIエラー: ${parsed.error.message}`,
                endpointUrl
              );
            }
            const delta = parsed.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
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
        model: this.config.model,
        latencyMs: firstTokenLatencyMs || Date.now() - startedAt,
      };
    } catch (error) {
      throw classifyFetchError(error, this.id, endpointUrl, didTimeout);
    } finally {
      clearTimeout(timeoutHandle);
      request.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
