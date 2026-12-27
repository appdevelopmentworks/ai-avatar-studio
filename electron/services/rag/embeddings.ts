import type { AppSettings, ChatErrorCode, EmbeddingProviderId } from '../../../shared/types';
import type { MainAppContext } from '../../ipc/context';

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export interface EmbedRequestOptions {
  taskType?: EmbeddingTaskType;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface EmbeddingProvider {
  readonly id: Exclude<EmbeddingProviderId, 'keyword_only'>;
  readonly model: string;
  embedTexts(texts: string[], options?: EmbedRequestOptions): Promise<Float32Array[]>;
}

export class EmbeddingProviderError extends Error {
  readonly code: ChatErrorCode;
  readonly provider: EmbeddingProviderId;
  readonly endpointUrl?: string;

  constructor(
    code: ChatErrorCode,
    provider: EmbeddingProviderId,
    message: string,
    endpointUrl?: string
  ) {
    super(message);
    this.name = 'EmbeddingProviderError';
    this.code = code;
    this.provider = provider;
    this.endpointUrl = endpointUrl;
  }
}

export function normalizeOllamaHost(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '').replace(/\/v1$/i, '') || 'http://127.0.0.1:11434';
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function createTimedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void; isTimedOut: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();

  if (externalSignal?.aborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener('abort', onAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onAbort);
    },
  };
}

function classifyEmbeddingError(
  error: unknown,
  provider: EmbeddingProviderId,
  endpointUrl: string,
  didTimeout: boolean
): EmbeddingProviderError {
  if (error instanceof EmbeddingProviderError) {
    return error;
  }
  if (didTimeout) {
    return new EmbeddingProviderError(
      'TIMEOUT',
      provider,
      `Embedding リクエストがタイムアウトしました (${endpointUrl})`,
      endpointUrl
    );
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return new EmbeddingProviderError(
      'ABORTED',
      provider,
      'Embedding 処理が中断されました。',
      endpointUrl
    );
  }
  const errObj = error as { message?: string; cause?: { code?: string; message?: string } };
  const combined = `${errObj?.message ?? ''} ${errObj?.cause?.message ?? ''} ${errObj?.cause?.code ?? ''}`;
  if (
    combined.includes('ECONNREFUSED') ||
    combined.includes('ENOTFOUND') ||
    combined.includes('fetch failed')
  ) {
    return new EmbeddingProviderError(
      'CONNECTION_REFUSED',
      provider,
      `${provider === 'ollama' ? 'Ollama' : provider} Embedding サーバーに接続できません (${endpointUrl})。`,
      endpointUrl
    );
  }
  return new EmbeddingProviderError(
    'UNKNOWN',
    provider,
    `Embedding エラー: ${errObj?.message ?? String(error)}`,
    endpointUrl
  );
}

export class OllamaEmbeddingProvider implements EmbeddingProvider {
  readonly id = 'ollama' as const;
  readonly model: string;
  private readonly hostUrl: string;

  constructor(config: { baseUrl: string; model: string }) {
    this.hostUrl = normalizeOllamaHost(config.baseUrl);
    this.model = config.model.trim() || 'bge-m3';
  }

  async embedTexts(texts: string[], options?: EmbedRequestOptions): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const timeoutMs = options?.timeoutMs ?? 60000;
    const batchSize = 16;
    const results: Float32Array[] = [];

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const batchVecs = await this.embedBatch(batch, timeoutMs, options?.signal);
      results.push(...batchVecs);
    }
    return results;
  }

  private async embedBatch(
    batch: string[],
    timeoutMs: number,
    externalSignal?: AbortSignal
  ): Promise<Float32Array[]> {
    const endpointUrl = `${this.hostUrl}/api/embed`;
    const timed = createTimedSignal(timeoutMs, externalSignal);

    try {
      const res = await fetch(endpointUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          input: batch,
        }),
        signal: timed.signal,
      });

      // Fallback to legacy /api/embeddings if older Ollama lacks /api/embed
      if (res.status === 404) {
        timed.cleanup();
        return this.embedBatchLegacy(batch, timeoutMs, externalSignal);
      }

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const hint =
          body.toLowerCase().includes('not found') || res.status === 404
            ? `（モデル未導入の場合は "ollama pull ${this.model}" を実行してください）`
            : '';
        throw new EmbeddingProviderError(
          'API_ERROR',
          'ollama',
          `Ollama Embedding エラー (HTTP ${res.status}): ${body.slice(0, 260) || res.statusText}${hint}`,
          endpointUrl
        );
      }

      const parsed = (await res.json()) as {
        embeddings?: number[][];
        embedding?: number[];
      };

      if (Array.isArray(parsed.embeddings) && parsed.embeddings.length === batch.length) {
        return parsed.embeddings.map((vec) => Float32Array.from(vec));
      }
      if (Array.isArray(parsed.embedding) && batch.length === 1) {
        return [Float32Array.from(parsed.embedding)];
      }

      throw new EmbeddingProviderError(
        'API_ERROR',
        'ollama',
        'Ollama から有効な埋め込みベクトルを受信できませんでした。',
        endpointUrl
      );
    } catch (error) {
      throw classifyEmbeddingError(error, 'ollama', endpointUrl, timed.isTimedOut());
    } finally {
      timed.cleanup();
    }
  }

  private async embedBatchLegacy(
    batch: string[],
    timeoutMs: number,
    externalSignal?: AbortSignal
  ): Promise<Float32Array[]> {
    const endpointUrl = `${this.hostUrl}/api/embeddings`;
    const vectors: Float32Array[] = [];

    for (const text of batch) {
      const timed = createTimedSignal(timeoutMs, externalSignal);
      try {
        const res = await fetch(endpointUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: this.model,
            prompt: text,
          }),
          signal: timed.signal,
        });
        if (!res.ok) {
          const body = await res.text().catch(() => '');
          throw new EmbeddingProviderError(
            'API_ERROR',
            'ollama',
            `Ollama Embedding エラー (HTTP ${res.status}): ${body.slice(0, 260) || res.statusText}`,
            endpointUrl
          );
        }
        const parsed = (await res.json()) as { embedding?: number[] };
        if (!Array.isArray(parsed.embedding)) {
          throw new EmbeddingProviderError(
            'API_ERROR',
            'ollama',
            'Ollama (/api/embeddings) から有効なベクトルを取得できませんでした。',
            endpointUrl
          );
        }
        vectors.push(Float32Array.from(parsed.embedding));
      } catch (error) {
        throw classifyEmbeddingError(error, 'ollama', endpointUrl, timed.isTimedOut());
      } finally {
        timed.cleanup();
      }
    }

    return vectors;
  }
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly id = 'gemini' as const;
  readonly model: string;
  private readonly apiKey: string;

  constructor(config: { apiKey: string; model: string }) {
    this.apiKey = config.apiKey.trim();
    this.model = config.model.trim().replace(/^models\//, '') || 'gemini-embedding-001';
  }

  async embedTexts(texts: string[], options?: EmbedRequestOptions): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const safeModel = encodeURIComponent(this.model);
    const endpointUrl = `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:batchEmbedContents`;

    if (!this.apiKey) {
      throw new EmbeddingProviderError(
        'AUTH_ERROR',
        'gemini',
        'Gemini APIキーが未設定です。設定画面から GEMINI_API_KEY を登録してください。',
        endpointUrl
      );
    }

    const timeoutMs = options?.timeoutMs ?? 45000;
    const taskType = options?.taskType ?? 'RETRIEVAL_DOCUMENT';
    const batchSize = 32;
    const results: Float32Array[] = [];

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const timed = createTimedSignal(timeoutMs, options?.signal);
      try {
        const res = await fetch(endpointUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify({
            requests: batch.map((text) => ({
              model: `models/${this.model}`,
              content: {
                parts: [{ text }],
              },
              taskType,
            })),
          }),
          signal: timed.signal,
        });

        if (!res.ok) {
          const body = await res.text().catch(() => '');
          const code = res.status === 401 || res.status === 403 ? 'AUTH_ERROR' : 'API_ERROR';
          throw new EmbeddingProviderError(
            code,
            'gemini',
            `Gemini Embedding API エラー (HTTP ${res.status}): ${body.slice(0, 300) || res.statusText}`,
            endpointUrl
          );
        }

        const parsed = (await res.json()) as {
          embeddings?: Array<{ values?: number[] }>;
        };
        const list = parsed.embeddings ?? [];
        if (list.length !== batch.length) {
          throw new EmbeddingProviderError(
            'API_ERROR',
            'gemini',
            'Gemini Embedding API の返却ベクトル数がリクエスト数と一致しません。',
            endpointUrl
          );
        }
        for (const item of list) {
          if (!Array.isArray(item.values) || item.values.length === 0) {
            throw new EmbeddingProviderError(
              'API_ERROR',
              'gemini',
              'Gemini Embedding API から空のベクトルが返却されました。',
              endpointUrl
            );
          }
          results.push(Float32Array.from(item.values));
        }
      } catch (error) {
        throw classifyEmbeddingError(error, 'gemini', endpointUrl, timed.isTimedOut());
      } finally {
        timed.cleanup();
      }
    }

    return results;
  }
}

export class OpenAICompatibleEmbeddingProvider implements EmbeddingProvider {
  readonly id = 'openai_compatible' as const;
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(config: { baseUrl: string; model: string; apiKey?: string }) {
    this.baseUrl = config.baseUrl.trim().replace(/\/+$/, '');
    this.model = config.model.trim() || 'text-embedding-3-small';
    this.apiKey = (config.apiKey ?? '').trim();
  }

  async embedTexts(texts: string[], options?: EmbedRequestOptions): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const endpointUrl = `${this.baseUrl}/embeddings`;
    const timeoutMs = options?.timeoutMs ?? 45000;
    const batchSize = 32;
    const results: Float32Array[] = [];

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const timed = createTimedSignal(timeoutMs, options?.signal);
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (this.apiKey) {
          headers.Authorization = `Bearer ${this.apiKey}`;
        }

        const res = await fetch(endpointUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: this.model,
            input: batch,
          }),
          signal: timed.signal,
        });

        if (!res.ok) {
          const body = await res.text().catch(() => '');
          const code = res.status === 401 || res.status === 403 ? 'AUTH_ERROR' : 'API_ERROR';
          throw new EmbeddingProviderError(
            code,
            'openai_compatible',
            `OpenAI 互換 Embedding エラー (HTTP ${res.status}): ${body.slice(0, 300) || res.statusText}`,
            endpointUrl
          );
        }

        const parsed = (await res.json()) as {
          data?: Array<{ index?: number; embedding?: number[] }>;
        };
        const items = [...(parsed.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        if (items.length !== batch.length) {
          throw new EmbeddingProviderError(
            'API_ERROR',
            'openai_compatible',
            'Embedding レスポンスの件数が一致しません。',
            endpointUrl
          );
        }
        for (const item of items) {
          if (!Array.isArray(item.embedding) || item.embedding.length === 0) {
            throw new EmbeddingProviderError(
              'API_ERROR',
              'openai_compatible',
              '空の埋め込みベクトルが返却されました。',
              endpointUrl
            );
          }
          results.push(Float32Array.from(item.embedding));
        }
      } catch (error) {
        throw classifyEmbeddingError(error, 'openai_compatible', endpointUrl, timed.isTimedOut());
      } finally {
        timed.cleanup();
      }
    }

    return results;
  }
}

export function createEmbeddingProviderById(
  ctx: MainAppContext,
  settings: AppSettings,
  providerId: EmbeddingProviderId
): EmbeddingProvider | null {
  if (providerId === 'keyword_only') {
    return null;
  }

  if (providerId === 'ollama') {
    const baseUrl = settings.rag.ollama.baseUrl || settings.llm.ollama.baseUrl;
    return new OllamaEmbeddingProvider({
      baseUrl,
      model: settings.rag.ollama.model,
    });
  }

  if (providerId === 'gemini') {
    const apiKey = ctx.secretStore.getSecret('GEMINI_API_KEY') ?? '';
    return new GeminiEmbeddingProvider({
      apiKey,
      model: settings.rag.gemini.model,
    });
  }

  const baseUrl = settings.rag.openai_compatible.baseUrl;
  const apiKey =
    (baseUrl.includes('openrouter.ai')
      ? ctx.secretStore.getSecret('OPENROUTER_API_KEY')
      : ctx.secretStore.getSecret('OPENAI_COMPATIBLE_API_KEY')) ?? '';

  return new OpenAICompatibleEmbeddingProvider({
    baseUrl,
    model: settings.rag.openai_compatible.model,
    apiKey,
  });
}
