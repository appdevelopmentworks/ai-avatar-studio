import fs from 'node:fs';
import { dialog, ipcMain } from 'electron';
import type { HistoryExportResult } from '../../shared/types';
import type { MainAppContext } from './context';

export function registerSessionsIpc(ctx: MainAppContext): void {
  ipcMain.handle('sessions:list', (_event, characterId?: string) => {
    return ctx.getRepository().listSessions(characterId);
  });

  ipcMain.handle('sessions:create', (_event, characterId: string, title?: string) => {
    return ctx.getRepository().createSession(characterId, title);
  });

  ipcMain.handle('sessions:delete', (_event, sessionId: string) => {
    return ctx.getRepository().deleteSession(sessionId);
  });

  ipcMain.handle('sessions:clear-messages', (_event, sessionId: string) => {
    return ctx.getRepository().clearSessionMessages(sessionId);
  });

  ipcMain.handle('sessions:update-title', (_event, sessionId: string, title: string) => {
    return ctx.getRepository().updateSessionTitle(sessionId, title);
  });

  ipcMain.handle('sessions:get-messages', (_event, sessionId: string) => {
    return ctx.getRepository().getMessages(sessionId);
  });

  ipcMain.handle(
    'sessions:search-messages',
    (_event, query: string, characterId?: string) => {
      return ctx.getRepository().searchMessages(query, characterId);
    }
  );

  ipcMain.handle('sessions:export-history', async (): Promise<HistoryExportResult> => {
    const saveResult = await dialog.showSaveDialog({
      title: '会話履歴を JSON 形式でエクスポート',
      defaultPath: `ai-avatar-history-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSONファイル', extensions: ['json'] }],
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return { ok: false, canceled: true };
    }

    try {
      const data = ctx.getRepository().exportAllHistory();
      fs.writeFileSync(saveResult.filePath, JSON.stringify(data, null, 2), 'utf-8');
      return { ok: true, outputPath: saveResult.filePath };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.handle('sessions:clear-all', (): boolean => {
    return ctx.getRepository().clearAllHistory();
  });
}
