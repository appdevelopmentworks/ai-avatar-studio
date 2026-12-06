import { ipcMain } from 'electron';
import { summarizeSessionMessages } from '../services/memory';
import type { MainAppContext } from './context';

export function registerMemoryIpc(ctx: MainAppContext): void {
  ipcMain.handle('memory:list', (_event, characterId: string) => {
    return ctx.getRepository().listMemorySummaries(characterId, 30);
  });

  ipcMain.handle(
    'memory:add',
    (_event, characterId: string, summaryText: string, importance?: number) => {
      return ctx.getRepository().addMemorySummary({
        characterId,
        summaryText,
        importance,
      });
    }
  );

  ipcMain.handle('memory:delete', (_event, memoryId: string) => {
    return ctx.getRepository().deleteMemorySummary(memoryId);
  });

  ipcMain.handle('memory:clear', (_event, characterId?: string) => {
    return ctx.getRepository().clearMemorySummaries(characterId);
  });

  ipcMain.handle(
    'memory:summarize-session',
    async (_event, sessionId: string, characterId: string) => {
      return summarizeSessionMessages(ctx, sessionId, characterId);
    }
  );
}
