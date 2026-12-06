import type { ChatErrorCode, STTProviderId } from '../../../shared/types';

export interface STTTranscribeInput {
  audio: Buffer;
  mimeType: string;
  language?: string;
  timeoutMs: number;
  signal: AbortSignal;
}

export interface STTTranscribeOutput {
  text: string;
  latencyMs: number;
}

export interface STTProvider {
  readonly id: STTProviderId;
  transcribe(input: STTTranscribeInput): Promise<STTTranscribeOutput>;
}

export class STTProviderError extends Error {
  readonly code: ChatErrorCode;
  readonly provider: STTProviderId;
  readonly endpointUrl?: string;

  constructor(
    code: ChatErrorCode,
    provider: STTProviderId,
    message: string,
    endpointUrl?: string
  ) {
    super(message);
    this.name = 'STTProviderError';
    this.code = code;
    this.provider = provider;
    this.endpointUrl = endpointUrl;
  }
}

export function getSTTProviderLabel(provider: STTProviderId): string {
  switch (provider) {
    case 'faster_whisper_local':
      return 'Faster-Whisper (ローカル)';
    case 'gemini_audio':
      return 'Gemini Audio STT';
    case 'web_speech':
      return 'Web Speech API';
  }
}

export function classifySTTError(
  error: unknown,
  provider: STTProviderId,
  endpointUrl: string,
  didTimeout: boolean
): STTProviderError {
  if (error instanceof STTProviderError) {
    return error;
  }

  const label = getSTTProviderLabel(provider);

  if (didTimeout) {
    return new STTProviderError(
      'TIMEOUT',
      provider,
      `${label} の文字起こしがタイムアウトしました (${endpointUrl})`,
      endpointUrl
    );
  }

  if (error instanceof Error && error.name === 'AbortError') {
    return new STTProviderError('ABORTED', provider, '文字起こしが中断されました', endpointUrl);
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
    const hint =
      provider === 'faster_whisper_local'
        ? 'ローカルSTTサーバーを起動するか、設定画面の STT プロバイダーを「Gemini Audio (クラウド標準)」へ切り替えてください。'
        : 'STTサーバーが起動しているか確認してください。';
    return new STTProviderError(
      'CONNECTION_REFUSED',
      provider,
      `${label} に接続できません (${endpointUrl})。${hint}`,
      endpointUrl
    );
  }

  return new STTProviderError(
    'UNKNOWN',
    provider,
    `${label} で文字起こしエラーが発生しました: ${errObj?.message ?? String(error)}`,
    endpointUrl
  );
}
