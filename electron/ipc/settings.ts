import { dialog, ipcMain } from 'electron';
import type { AppSettings, DeepPartial, SecretKeyName } from '../../shared/types';
import type { MainAppContext } from './context';

export function registerSettingsIpc(ctx: MainAppContext): void {
  ipcMain.handle('settings:get', (): AppSettings => {
    return ctx.settingsService.getSettings();
  });

  ipcMain.handle(
    'settings:update',
    (_event, patch: DeepPartial<AppSettings>): AppSettings => {
      const { settings, dataRootChanged } = ctx.settingsService.updateSettings(patch);
      if (dataRootChanged) {
        ctx.reloadDataRoot();
      }
      return settings;
    }
  );

  ipcMain.handle('settings:get-data-root', (): string => {
    return ctx.settingsService.getDataRootPath();
  });

  ipcMain.handle('settings:select-data-root', async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog({
      title: 'データ保存先フォルダを選択',
      defaultPath: ctx.settingsService.getDataRootPath(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle('secrets:get-status', () => {
    return ctx.secretStore.getStatus();
  });

  ipcMain.handle('secrets:set', (_event, key: SecretKeyName, value: string) => {
    return ctx.secretStore.setSecret(key, value);
  });

  ipcMain.handle('secrets:delete', (_event, key: SecretKeyName) => {
    return ctx.secretStore.deleteSecret(key);
  });

  ipcMain.handle('secrets:is-available', () => {
    return ctx.secretStore.isEncryptionAvailable();
  });
}
