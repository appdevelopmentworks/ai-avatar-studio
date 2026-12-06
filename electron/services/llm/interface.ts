import type {
  CharacterProfile,
  ChatErrorCode,
  LLMProviderId,
} from '../../../shared/types';

export interface LLMChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMStreamRequest {
  systemPrompt: string;
  messages: LLMChatMessage[];
  temperature: number;
  firstTokenTimeoutMs: number;
  enableGoogleSearch?: boolean;
  signal: AbortSignal;
  onDelta: (delta: string) => void;
}

export interface LLMStreamResult {
  rawContent: string;
  model: string;
  latencyMs: number;
}

export interface LLMProvider {
  readonly id: LLMProviderId;
  streamChat(request: LLMStreamRequest): Promise<LLMStreamResult>;
}

export class LLMProviderError extends Error {
  readonly code: ChatErrorCode;
  readonly provider: LLMProviderId;
  readonly endpointUrl?: string;

  constructor(
    code: ChatErrorCode,
    provider: LLMProviderId,
    message: string,
    endpointUrl?: string
  ) {
    super(message);
    this.name = 'LLMProviderError';
    this.code = code;
    this.provider = provider;
    this.endpointUrl = endpointUrl;
  }
}

export function buildSystemPromptWithTagRules(
  baseSystemPrompt: string,
  profile: CharacterProfile,
  now = new Date()
): string {
  const tagEntries = Object.entries(profile.motions.tagMapping);
  const tagList =
    tagEntries.length > 0
      ? tagEntries.map(([tag, state]) => `- [${tag}] -> ${state}`).join('\n')
      : [
          '- [action:thinking] -> thinking',
          '- [action:explaining] -> explaining',
          '- [emotion:neutral] -> speaking_neutral',
          '- [emotion:serious] -> speaking_serious',
          '- [emotion:smile] -> speaking_smile',
        ].join('\n');

  const nowStr = now.toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  return `${baseSystemPrompt.trim()}

---
## 現在日時コンテキスト
現在日時: ${nowStr}

---
## アバター演技タグ規約（システム自動付与・厳守）
返答の先頭や感情・話題の転換点に、以下の許可されたタグを角括弧形式で挿入してください。
タグはアバターの動画モーション切替にのみ使用され、ユーザーへの字幕表示や読み上げ本文からは自動的に除去されます。

許可タグ一覧:
${tagList}

出力ルール:
1. 必ず発話の冒頭に1〜2個のタグを付けてください（例: [action:explaining][emotion:smile]こんにちは！今日はお手伝いしますね。）。
2. タグ一覧にない独自のタグ名は作らないでください。
3. タグの直後に自然な日本語の応答本文を続けてください。`;
}

export function classifyFetchError(
  error: unknown,
  provider: LLMProviderId,
  endpointUrl: string,
  didTimeout: boolean
): LLMProviderError {
  if (error instanceof LLMProviderError) {
    return error;
  }

  if (didTimeout) {
    return new LLMProviderError(
      'TIMEOUT',
      provider,
      `${provider} からの応答がタイムアウトしました (${endpointUrl})`,
      endpointUrl
    );
  }

  if (error instanceof Error && error.name === 'AbortError') {
    return new LLMProviderError('ABORTED', provider, '応答生成が中断されました', endpointUrl);
  }

  const errObj = error as { message?: string; cause?: { code?: string; message?: string } };
  const causeCode = errObj?.cause?.code ?? '';
  const combinedMessage = `${errObj?.message ?? ''} ${errObj?.cause?.message ?? ''}`;

  if (
    causeCode === 'ECONNREFUSED' ||
    causeCode === 'ENOTFOUND' ||
    combinedMessage.includes('ECONNREFUSED') ||
    combinedMessage.includes('fetch failed')
  ) {
    const label = provider === 'ollama' ? 'Ollama' : provider;
    return new LLMProviderError(
      'CONNECTION_REFUSED',
      provider,
      `${label} に接続できません (${endpointUrl})。サーバーが起動しているか確認してください。`,
      endpointUrl
    );
  }

  return new LLMProviderError(
    'UNKNOWN',
    provider,
    `${provider} で予期しないエラーが発生しました: ${errObj?.message ?? String(error)}`,
    endpointUrl
  );
}
