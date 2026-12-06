import { ipcMain } from 'electron';
import type {
  AppSettings,
  STTProviderId,
  STTTranscribeRequest,
  STTTranscribeResponse,
} from '../../shared/types';
import { FasterWhisperSTTProvider } from '../services/stt/faster-whisper';
import { GeminiAudioSTTProvider } from '../services/stt/gemini-audio';
import {
  getSTTProviderLabel,
  STTProviderError,
  type STTProvider,
} from '../services/stt/interface';
import type { MainAppContext } from './context';

export function createSTTProviderById(
  ctx: MainAppContext,
  settings: AppSettings,
  providerId: Exclude<STTProviderId, 'web_speech'>
): STTProvider {
  if (providerId === 'faster_whisper_local') {
    return new FasterWhisperSTTProvider({
      baseUrl: settings.stt.faster_whisper_local.baseUrl,
      model: settings.stt.faster_whisper_local.model,
      language: settings.stt.faster_whisper_local.language,
    });
  }

  const apiKey = ctx.secretStore.getSecret('GEMINI_API_KEY') ?? '';
  return new GeminiAudioSTTProvider({
    apiKey,
    model: settings.stt.gemini_audio.model,
  });
}

export function registerSttIpc(ctx: MainAppContext): void {
  ipcMain.handle(
    'stt:transcribe',
    async (_event, request: STTTranscribeRequest): Promise<STTTranscribeResponse> => {
      const settings = ctx.settingsService.getSettings();
      const providerId = settings.stt.provider;

      if (providerId === 'web_speech') {
        return {
          ok: false,
          code: 'UNSUPPORTED_PROVIDER',
          provider: 'web_speech',
          message: 'Web Speech API はレンダラー側で直接実行されます。',
        };
      }

      const audio = Buffer.from(request.audioBase64, 'base64');
      if (audio.byteLength === 0) {
        return {
          ok: false,
          code: 'API_ERROR',
          provider: providerId,
          message: '録音データが空です。',
        };
      }

      const controller = new AbortController();
      const primary = createSTTProviderById(ctx, settings, providerId);

      try {
        const result = await primary.transcribe({
          audio,
          mimeType: request.mimeType || 'audio/wav',
          language: request.language,
          timeoutMs: 25000,
          signal: controller.signal,
        });
        return {
          ok: true,
          text: result.text,
          provider: providerId,
          latencyMs: result.latencyMs,
        };
      } catch (primaryErr) {
        const sttErr =
          primaryErr instanceof STTProviderError
            ? primaryErr
            : new STTProviderError(
                'UNKNOWN',
                providerId,
                primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
              );

        const canFallback =
          settings.llm.fallbackToCloudOnError &&
          providerId === 'faster_whisper_local' &&
          (sttErr.code === 'CONNECTION_REFUSED' || sttErr.code === 'TIMEOUT') &&
          Boolean(ctx.secretStore.getSecret('GEMINI_API_KEY'));

        if (!canFallback) {
          return {
            ok: false,
            code: sttErr.code,
            provider: sttErr.provider,
            message: sttErr.message,
            endpointUrl: sttErr.endpointUrl,
          };
        }

        try {
          const fallback = createSTTProviderById(ctx, settings, 'gemini_audio');
          const result = await fallback.transcribe({
            audio,
            mimeType: request.mimeType || 'audio/wav',
            language: request.language,
            timeoutMs: 25000,
            signal: controller.signal,
          });
          return {
            ok: true,
            text: result.text,
            provider: 'gemini_audio',
            latencyMs: result.latencyMs,
            fallbackUsed: true,
            fallbackNotice: `${getSTTProviderLabel(providerId)} に接続できないため Gemini Audio STT へフォールバックしました。`,
          };
        } catch (fallbackErr) {
          const fbErr =
            fallbackErr instanceof STTProviderError
              ? fallbackErr
              : new STTProviderError(
                  'UNKNOWN',
                  'gemini_audio',
                  fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
                );
          return {
            ok: false,
            code: fbErr.code,
            provider: fbErr.provider,
            message: fbErr.message,
            endpointUrl: fbErr.endpointUrl,
          };
        }
      }
    }
  );
}
