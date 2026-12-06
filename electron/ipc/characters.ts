import { dialog, ipcMain } from 'electron';
import type {
  CharacterAssetSlot,
  CharacterExportResult,
  CharacterImportResult,
  CharacterSaveInput,
} from '../../shared/types';
import type { MainAppContext } from './context';

export function registerCharactersIpc(ctx: MainAppContext): void {
  ipcMain.handle('characters:list', () => {
    return ctx.settingsService.listCharacters();
  });

  ipcMain.handle('characters:get', (_event, characterId: string) => {
    return ctx.settingsService.getCharacter(characterId);
  });

  ipcMain.handle('characters:set-active', (_event, characterId: string) => {
    const existing = ctx.settingsService.getCharacter(characterId);
    if (!existing) {
      throw new Error(`キャラクター '${characterId}' が見つかりません。`);
    }
    const { settings } = ctx.settingsService.updateSettings({
      activeCharacterId: characterId,
    });
    return settings;
  });

  ipcMain.handle('characters:save', (_event, input: CharacterSaveInput) => {
    return ctx.settingsService.saveCharacter(input);
  });

  ipcMain.handle('characters:delete', (_event, characterId: string) => {
    return ctx.settingsService.deleteCharacter(characterId);
  });

  ipcMain.handle(
    'characters:pick-asset',
    async (_event, characterId: string, slot: CharacterAssetSlot) => {
      const filters =
        slot.kind === 'sheet'
          ? [{ name: '画像ファイル', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
          : slot.kind === 'motion'
            ? [{ name: '動画ファイル', extensions: ['webm', 'mp4'] }]
            : [{ name: '音声ファイル', extensions: ['wav', 'm4a', 'mp3', 'flac', 'ogg', 'opus', 'aac'] }];

      const result = await dialog.showOpenDialog({
        title:
          slot.kind === 'sheet'
            ? `キャラクターシート (${slot.key}) を選択`
            : slot.kind === 'motion'
              ? `モーション動画 (${slot.state}) を選択`
              : '参照音声ファイルを選択',
        properties: ['openFile'],
        filters,
      });

      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }

      return ctx.settingsService.assignCharacterAsset(characterId, slot, result.filePaths[0]!);
    }
  );

  ipcMain.handle(
    'characters:remove-asset',
    (_event, characterId: string, slot: CharacterAssetSlot) => {
      return ctx.settingsService.removeCharacterAsset(characterId, slot);
    }
  );

  ipcMain.handle(
    'characters:import',
    async (_event, sourceType: 'folder' | 'zip'): Promise<CharacterImportResult> => {
      const dialogResult =
        sourceType === 'folder'
          ? await dialog.showOpenDialog({
              title: 'キャラクターパックのフォルダを選択',
              properties: ['openDirectory'],
            })
          : await dialog.showOpenDialog({
              title: 'キャラクターパック (ZIP) を選択',
              properties: ['openFile'],
              filters: [{ name: 'ZIPアーカイブ', extensions: ['zip'] }],
            });

      if (dialogResult.canceled || dialogResult.filePaths.length === 0) {
        return { ok: false, canceled: true };
      }

      try {
        const selectedPath = dialogResult.filePaths[0]!;
        const character =
          sourceType === 'folder'
            ? ctx.settingsService.importCharacterFromFolder(selectedPath)
            : ctx.settingsService.importCharacterFromZip(selectedPath);
        return { ok: true, character };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle(
    'characters:export',
    async (_event, characterId: string): Promise<CharacterExportResult> => {
      const pack = ctx.settingsService.getCharacter(characterId);
      if (!pack) {
        return { ok: false, message: 'キャラクターが見つかりません。' };
      }

      const saveResult = await dialog.showSaveDialog({
        title: 'キャラクターパックをエクスポート (ZIP)',
        defaultPath: `${pack.profile.id}.zip`,
        filters: [{ name: 'ZIPアーカイブ', extensions: ['zip'] }],
      });

      if (saveResult.canceled || !saveResult.filePath) {
        return { ok: false, canceled: true };
      }

      try {
        const outputPath = ctx.settingsService.exportCharacterToZip(
          characterId,
          saveResult.filePath
        );
        return { ok: true, outputPath };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );
}
