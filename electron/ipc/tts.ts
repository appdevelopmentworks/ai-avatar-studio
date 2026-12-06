import { dialog, ipcMain } from 'electron';
import type {
  AppSettings,
  CharacterPack,
  TTSProviderId,
  TTSSynthesizeRequest,
  TTSSynthesizeResponse,
} from '../../shared/types';
import { GeminiTTSProvider } from '../services/tts/gemini-tts';
import {
  getTTSProviderLabel,
  TTSProviderError,
  type TTSProvider,
} from '../services/tts/interface';
import {
  fetchIrodoriVoices,
  IrodoriTTSProvider,
  uploadIrodoriVoice,
} from '../services/tts/irodori';
import { fetchVoicevoxSpeakers, VoicevoxTTSProvider } from '../services/tts/voicevox';
import type { MainAppContext } from './context';

const activeTTSControllers = new Map<string, AbortController>();

export function createTTSProviderById(
  ctx: MainAppContext,
  settings: AppSettings,
  providerId: TTSProviderId,
  characterPack: CharacterPack | null,
  options?: { ignoreVoiceOverride?: boolean }
): TTSProvider {
  const voiceOverride = options?.ignoreVoiceOverride
    ? undefined
    : characterPack?.profile.voiceOverride;

  if (providerId === 'irodori') {
    const override = voiceOverride?.irodori;
    const relRef = override?.referenceAudio ?? 'voices/reference.wav';
    const charRefPath = characterPack
      ? ctx.settingsService.resolveCharacterAssetPath(characterPack.profile.id, relRef)
      : null;
    const globalRefPath = settings.tts.irodori.referenceAudioPath?.trim() || null;

    return new IrodoriTTSProvider({
      baseUrl: settings.tts.irodori.baseUrl,
      voice: override?.voice ?? settings.tts.irodori.voice,
      steps: override?.steps ?? settings.tts.irodori.steps,
      speed: override?.speed ?? settings.tts.irodori.speed,
      referenceAudioPath: charRefPath ?? globalRefPath,
    });
  }

  if (providerId === 'voicevox') {
    const override = voiceOverride?.voicevox;
    return new VoicevoxTTSProvider({
      baseUrl: settings.tts.voicevox.baseUrl,
      speakerId: override?.speakerId ?? settings.tts.voicevox.speakerId,
      speedScale: override?.speedScale ?? settings.tts.voicevox.speedScale,
      pitchScale: override?.pitchScale ?? settings.tts.voicevox.pitchScale,
    });
  }

  const override = voiceOverride?.gemini_tts;
  const apiKey = ctx.secretStore.getSecret('GEMINI_API_KEY') ?? '';
  return new GeminiTTSProvider({
    apiKey,
    model: settings.tts.gemini_tts.model,
    voiceName: override?.voiceName ?? settings.tts.gemini_tts.voiceName,
    styleInstruction: override?.styleInstruction ?? settings.tts.gemini_tts.styleInstruction,
  });
}

export function registerTtsIpc(ctx: MainAppContext): void {
  ipcMain.handle(
    'tts:synthesize',
    async (_event, request: TTSSynthesizeRequest): Promise<TTSSynthesizeResponse> => {
      const settings = ctx.settingsService.getSettings();
      const text = request.text.trim();
      if (!text) {
        return {
          ok: false,
          code: 'API_ERROR',
          provider: settings.tts.provider,
          message: '読み上げ対象テキストが空です。',
        };
      }

      const characterPack =
        ctx.settingsService.getCharacter(request.characterId) ??
        ctx.settingsService.listCharacters()[0] ??
        null;

      const controller = new AbortController();
      activeTTSControllers.set(request.requestId, controller);

      try {
        const primaryProviderId = settings.tts.provider;
        const primary = createTTSProviderById(ctx, settings, primaryProviderId, characterPack);

        try {
          const result = await primary.synthesize({
            text,
            timeoutMs: settings.tts.timeoutMs,
            signal: controller.signal,
          });
          return {
            ok: true,
            audioBase64: result.audio.toString('base64'),
            mimeType: result.mimeType,
            provider: primary.id,
            latencyMs: result.latencyMs,
          };
        } catch (primaryErr) {
          const ttsErr =
            primaryErr instanceof TTSProviderError
              ? primaryErr
              : new TTSProviderError(
                  'UNKNOWN',
                  primaryProviderId,
                  primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
                );

          const isLocalTTS = primaryProviderId === 'irodori' || primaryProviderId === 'voicevox';
          const canFallback =
            settings.llm.fallbackToCloudOnError &&
            isLocalTTS &&
            !controller.signal.aborted &&
            (ttsErr.code === 'CONNECTION_REFUSED' || ttsErr.code === 'TIMEOUT') &&
            Boolean(ctx.secretStore.getSecret('GEMINI_API_KEY'));

          if (!canFallback) {
            return {
              ok: false,
              code: ttsErr.code,
              provider: ttsErr.provider,
              message: ttsErr.message,
              endpointUrl: ttsErr.endpointUrl,
            };
          }

          const fallbackProvider = createTTSProviderById(
            ctx,
            settings,
            'gemini_tts',
            characterPack
          );
          const fallbackResult = await fallbackProvider.synthesize({
            text,
            timeoutMs: settings.tts.timeoutMs,
            signal: controller.signal,
          });

          return {
            ok: true,
            audioBase64: fallbackResult.audio.toString('base64'),
            mimeType: fallbackResult.mimeType,
            provider: 'gemini_tts',
            latencyMs: fallbackResult.latencyMs,
            fallbackUsed: true,
            fallbackNotice: `${getTTSProviderLabel(primaryProviderId)} に接続できないため Gemini TTS へフォールバックしました。`,
          };
        }
      } catch (fallbackErr) {
        const ttsErr =
          fallbackErr instanceof TTSProviderError
            ? fallbackErr
            : new TTSProviderError(
                'UNKNOWN',
                settings.tts.provider,
                fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
              );

        return {
          ok: false,
          code: ttsErr.code,
          provider: ttsErr.provider,
          message: ttsErr.message,
          endpointUrl: ttsErr.endpointUrl,
        };
      } finally {
        activeTTSControllers.delete(request.requestId);
      }
    }
  );

  ipcMain.handle('tts:abort', (_event, requestId: string): boolean => {
    const controller = activeTTSControllers.get(requestId);
    if (!controller) return false;
    controller.abort();
    activeTTSControllers.delete(requestId);
    return true;
  });

  ipcMain.handle('tts:abort-all', (): void => {
    abortAllTTSRequests();
  });

  ipcMain.handle('tts:list-irodori-voices', async (_event, baseUrl: string): Promise<string[]> => {
    return fetchIrodoriVoices(baseUrl);
  });

  ipcMain.handle('tts:pick-irodori-ref-audio', async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog({
      title: 'Irodori-TTS 参照サンプル音声を選択',
      properties: ['openFile'],
      filters: [
        { name: '音声ファイル', extensions: ['wav', 'm4a', 'mp3', 'flac', 'ogg', 'opus', 'aac'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle(
    'tts:upload-irodori-voice',
    async (_event, baseUrl: string, filePath: string, voiceId?: string) => {
      return uploadIrodoriVoice(baseUrl, filePath, voiceId);
    }
  );

  ipcMain.handle('tts:list-voicevox-speakers', async (_event, baseUrl: string) => {
    return fetchVoicevoxSpeakers(baseUrl);
  });
}

export function abortAllTTSRequests(): void {
  for (const controller of activeTTSControllers.values()) {
    controller.abort();
  }
  activeTTSControllers.clear();
}
