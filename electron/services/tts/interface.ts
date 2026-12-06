import type { ChatErrorCode, TTSProviderId } from '../../../shared/types';

export interface TTSSynthesisInput {
  text: string;
  timeoutMs: number;
  signal: AbortSignal;
}

export interface TTSSynthesisOutput {
  audio: Buffer;
  mimeType: string;
  latencyMs: number;
}

export interface TTSProvider {
  readonly id: TTSProviderId;
  synthesize(input: TTSSynthesisInput): Promise<TTSSynthesisOutput>;
}

export class TTSProviderError extends Error {
  readonly code: ChatErrorCode;
  readonly provider: TTSProviderId;
  readonly endpointUrl?: string;

  constructor(
    code: ChatErrorCode,
    provider: TTSProviderId,
    message: string,
    endpointUrl?: string
  ) {
    super(message);
    this.name = 'TTSProviderError';
    this.code = code;
    this.provider = provider;
    this.endpointUrl = endpointUrl;
  }
}

export function getTTSProviderLabel(provider: TTSProviderId): string {
  switch (provider) {
    case 'irodori':
      return 'Irodori-TTS-Server';
    case 'voicevox':
      return 'VOICEVOX ENGINE';
    case 'gemini_tts':
      return 'Gemini TTS';
  }
}

export function classifyTTSError(
  error: unknown,
  provider: TTSProviderId,
  endpointUrl: string,
  didTimeout: boolean
): TTSProviderError {
  if (error instanceof TTSProviderError) {
    return error;
  }

  const label = getTTSProviderLabel(provider);

  if (didTimeout) {
    return new TTSProviderError(
      'TIMEOUT',
      provider,
      `${label} の音声合成がタイムアウトしました (${endpointUrl})`,
      endpointUrl
    );
  }

  if (error instanceof Error && error.name === 'AbortError') {
    return new TTSProviderError('ABORTED', provider, '音声合成が中断されました', endpointUrl);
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
    return new TTSProviderError(
      'CONNECTION_REFUSED',
      provider,
      `${label} に接続できません (${endpointUrl})。TTSサーバーが起動しているか確認してください。`,
      endpointUrl
    );
  }

  return new TTSProviderError(
    'UNKNOWN',
    provider,
    `${label} で音声合成エラーが発生しました: ${errObj?.message ?? String(error)}`,
    endpointUrl
  );
}

export function parsePcmRateFromMime(mimeType: string, fallbackRate = 24000): number {
  const match = /rate=(\d+)/i.exec(mimeType);
  if (!match?.[1]) return fallbackRate;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackRate;
}

export function wrapPcm16ToWav(
  pcmData: Buffer,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Buffer {
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmData.byteLength;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = PCM (1)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmData]);
}
