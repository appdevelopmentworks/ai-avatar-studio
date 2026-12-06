import { ipcMain } from 'electron';
import type { LipSyncRequest, LipSyncResponse } from '../../shared/types';
import { generateLipSyncVideo, testLipSyncEndpoint } from '../services/lipsync/client';
import type { MainAppContext } from './context';

export function registerLipSyncIpc(ctx: MainAppContext): void {
  ipcMain.handle(
    'lipsync:generate',
    async (_event, request: LipSyncRequest): Promise<LipSyncResponse> => {
      const settings = ctx.settingsService.getSettings();
      if (!settings.avatar.realtimeLipSync.enabled || !settings.avatar.realtimeLipSync.endpointUrl) {
        return {
          ok: false,
          message: '外部リアルタイムリップシンクが無効または未設定です。',
        };
      }

      const charPack =
        ctx.settingsService.getCharacter(request.characterId) ??
        ctx.settingsService.listCharacters()[0] ??
        null;

      let sourceMediaPath: string | null = null;
      if (charPack) {
        const candidates = [
          charPack.profile.motions.states.speaking_neutral,
          charPack.profile.motions.states.idle,
          charPack.profile.sheets.front_bust,
        ];
        for (const rel of candidates) {
          if (!rel) continue;
          const resolved = ctx.settingsService.resolveCharacterAssetPath(charPack.profile.id, rel);
          if (resolved) {
            sourceMediaPath = resolved;
            break;
          }
        }
      }

      return generateLipSyncVideo({
        endpointUrl: settings.avatar.realtimeLipSync.endpointUrl,
        audioBuffer: Buffer.from(request.audioBase64, 'base64'),
        audioMimeType: request.mimeType,
        sourceMediaPath,
      });
    }
  );

  ipcMain.handle('lipsync:test', async (_event, endpointUrl: string) => {
    return testLipSyncEndpoint(endpointUrl);
  });
}
