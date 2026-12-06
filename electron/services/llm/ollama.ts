import {
  classifyFetchError,
  LLMProviderError,
  type LLMProvider,
  type LLMStreamRequest,
  type LLMStreamResult,
} from './interface';

export interface OllamaConfig {
  baseUrl: string;
  model: string;
  numCtx: number;
}

interface OpenAIStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string;
    };
  }>;
}

export class OllamaLLMProvider implements LLMProvider {
  readonly id = 'ollama' as const;
  private readonly config: OllamaConfig;

  constructor(config: OllamaConfig) {
    this.config = config;
  }

  async streamChat(request: LLMStreamRequest): Promise<LLMStreamResult> {
    const base = this.config.baseUrl.replace(/\/+$/, '');
    const endpointUrl = `${base}/chat/completions`;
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
      const payload = {
        model: this.config.model,
        stream: true,
        temperature: request.temperature,
        options: {
          num_ctx: this.config.numCtx,
        },
        messages: [
          { role: 'system', content: request.systemPrompt },
          ...request.messages,
        ],
      };

      const response = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        throw new LLMProviderError(
          'API_ERROR',
          'ollama',
          `Ollama APIエラー (HTTP ${response.status}): ${errorBody.slice(0, 240) || response.statusText}`,
          endpointUrl
        );
      }

      if (!response.body) {
        throw new LLMProviderError(
          'API_ERROR',
          'ollama',
          'Ollama からストリーム応答を受信できませんでした。',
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
          if (dataStr === '[DONE]') {
            continue;
          }

          try {
            const parsed = JSON.parse(dataStr) as OpenAIStreamChunk;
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
          } catch {
            // Ignore malformed SSE keep-alive lines
          }
        }
      }

      return {
        rawContent,
        model: this.config.model,
        latencyMs: firstTokenLatencyMs || Date.now() - startedAt,
      };
    } catch (error) {
      throw classifyFetchError(error, 'ollama', endpointUrl, didTimeout);
    } finally {
      clearTimeout(timeoutHandle);
      request.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
