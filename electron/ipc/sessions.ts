import fs from 'node:fs';
import { dialog, ipcMain } from 'electron';
import type { HistoryExportFormat, HistoryExportResult } from '../../shared/types';
import {
  formatHistoryAsHtml,
  formatHistoryAsMarkdown,
  sanitizeFilenameSegment,
  type HistoryExportBundle,
} from '../services/historyExport';
import type { MainAppContext } from './context';

function buildCharacterNameMap(ctx: MainAppContext): Record<string, string> {
  const map: Record<string, string> = {};
  for (const pack of ctx.settingsService.listCharacters()) {
    map[pack.profile.id] = pack.profile.name;
  }
  return map;
}

function resolveExportDialogConfig(
  format: HistoryExportFormat,
  baseName: string
): {
  title: string;
  defaultPath: string;
  filters: Array<{ name: string; extensions: string[] }>;
} {
  if (format === 'markdown') {
    return {
      title: '会話履歴を Markdown 形式でエクスポート',
      defaultPath: `${baseName}.md`,
      filters: [{ name: 'Markdown ファイル', extensions: ['md'] }],
    };
  }
  if (format === 'html') {
    return {
      title: '会話履歴を HTML レポート形式でエクスポート',
      defaultPath: `${baseName}.html`,
      filters: [{ name: 'HTML レポート', extensions: ['html'] }],
    };
  }
  return {
    title: '会話履歴を JSON 形式でエクスポート',
    defaultPath: `${baseName}.json`,
    filters: [{ name: 'JSON ファイル', extensions: ['json'] }],
  };
}

function serializeBundle(bundle: HistoryExportBundle, format: HistoryExportFormat): string {
  if (format === 'markdown') {
    return formatHistoryAsMarkdown(bundle);
  }
  if (format === 'html') {
    return formatHistoryAsHtml(bundle);
  }
  return JSON.stringify(
    {
      exportedAt: bundle.exportedAt,
      sessions: bundle.sessions,
      messages: bundle.messages,
      memorySummaries: bundle.memories,
    },
    null,
    2
  );
}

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

  ipcMain.handle(
    'sessions:export-history',
    async (_event, format: HistoryExportFormat = 'json'): Promise<HistoryExportResult> => {
      const dateStr = new Date().toISOString().slice(0, 10);
      const dialogConfig = resolveExportDialogConfig(format, `ai-avatar-history-${dateStr}`);
      const saveResult = await dialog.showSaveDialog(dialogConfig);

      if (saveResult.canceled || !saveResult.filePath) {
        return { ok: false, canceled: true };
      }

      try {
        const data = ctx.getRepository().exportAllHistory();
        const bundle: HistoryExportBundle = {
          exportedAt: data.exportedAt,
          scope: 'all',
          sessions: data.sessions,
          messages: data.messages,
          memories: data.memorySummaries,
          characterNames: buildCharacterNameMap(ctx),
        };
        fs.writeFileSync(saveResult.filePath, serializeBundle(bundle, format), 'utf-8');
        return { ok: true, outputPath: saveResult.filePath };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle(
    'sessions:export-session',
    async (
      _event,
      sessionId: string,
      format: HistoryExportFormat = 'markdown'
    ): Promise<HistoryExportResult> => {
      const repo = ctx.getRepository();
      const session = repo.getSession(sessionId);
      if (!session) {
        return { ok: false, message: '指定された会話セッションが見つかりません。' };
      }

      const dateStr = new Date().toISOString().slice(0, 10);
      const safeTitle = sanitizeFilenameSegment(session.title, 'chat');
      const dialogConfig = resolveExportDialogConfig(format, `chat-${dateStr}-${safeTitle}`);
      const saveResult = await dialog.showSaveDialog(dialogConfig);

      if (saveResult.canceled || !saveResult.filePath) {
        return { ok: false, canceled: true };
      }

      try {
        const messages = repo.getMessages(sessionId);
        const memories = repo
          .listMemorySummaries(session.characterId, 30)
          .filter((m) => m.sessionId === null || m.sessionId === sessionId);
        const bundle: HistoryExportBundle = {
          exportedAt: new Date().toISOString(),
          scope: 'session',
          sessions: [session],
          messages,
          memories,
          characterNames: buildCharacterNameMap(ctx),
        };
        fs.writeFileSync(saveResult.filePath, serializeBundle(bundle, format), 'utf-8');
        return { ok: true, outputPath: saveResult.filePath };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle('sessions:clear-all', (): boolean => {
    return ctx.getRepository().clearAllHistory();
  });
}
