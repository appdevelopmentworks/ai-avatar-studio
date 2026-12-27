import { dialog, ipcMain } from 'electron';
import type {
  RagAddFilesResult,
  RagChunkPreview,
  RagDocument,
  RagReindexResult,
  RagScope,
  RagSearchPreviewResult,
} from '../../shared/types';
import { toPublicRagDocument } from '../db/ragRepository';
import {
  deleteStoredDocument,
  indexStoredDocument,
  ingestDocumentBuffer,
  ingestDocumentFromPath,
  previewRagSearch,
  reindexAllDocuments,
} from '../services/rag/service';
import type { MainAppContext } from './context';

export function registerRagIpc(ctx: MainAppContext): void {
  ipcMain.handle(
    'rag:list',
    (
      _event,
      filter?: {
        characterId?: string;
        sessionId?: string;
        includeDisabled?: boolean;
      }
    ): RagDocument[] => {
      return ctx
        .getRagRepository()
        .listApplicableDocuments(filter)
        .map(toPublicRagDocument);
    }
  );

  ipcMain.handle(
    'rag:pick-add',
    async (
      _event,
      options: {
        scope: RagScope;
        characterId?: string | null;
        sessionId?: string | null;
      }
    ): Promise<RagAddFilesResult> => {
      const picked = await dialog.showOpenDialog({
        title: 'ナレッジ資料 (PDF / Markdown / テキスト) を選択',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: 'RAG 対応ドキュメント', extensions: ['pdf', 'md', 'markdown', 'txt'] },
          { name: 'PDF ファイル', extensions: ['pdf'] },
          { name: 'Markdown / テキスト', extensions: ['md', 'markdown', 'txt'] },
        ],
      });

      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: false, canceled: true, added: [], errors: [] };
      }

      const added: RagDocument[] = [];
      const errors: Array<{ fileName: string; message: string }> = [];

      for (const filePath of picked.filePaths) {
        try {
          const doc = await ingestDocumentFromPath(ctx, {
            filePath,
            scope: options.scope,
            characterId: options.characterId,
            sessionId: options.sessionId,
          });
          added.push(doc);
        } catch (err) {
          const fileName = filePath.split(/[\\/]/).pop() || filePath;
          errors.push({
            fileName,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      return {
        ok: added.length > 0 && errors.length === 0,
        added,
        errors,
      };
    }
  );

  ipcMain.handle(
    'rag:add-paths',
    async (
      _event,
      options: {
        filePaths: string[];
        scope: RagScope;
        characterId?: string | null;
        sessionId?: string | null;
      }
    ): Promise<RagAddFilesResult> => {
      const added: RagDocument[] = [];
      const errors: Array<{ fileName: string; message: string }> = [];

      for (const filePath of options.filePaths ?? []) {
        try {
          const doc = await ingestDocumentFromPath(ctx, {
            filePath,
            scope: options.scope,
            characterId: options.characterId,
            sessionId: options.sessionId,
          });
          added.push(doc);
        } catch (err) {
          const fileName = filePath.split(/[\\/]/).pop() || filePath;
          errors.push({
            fileName,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      return {
        ok: added.length > 0 && errors.length === 0,
        added,
        errors,
      };
    }
  );

  ipcMain.handle(
    'rag:add-buffers',
    async (
      _event,
      options: {
        files: Array<{ fileName: string; base64: string }>;
        scope: RagScope;
        characterId?: string | null;
        sessionId?: string | null;
      }
    ): Promise<RagAddFilesResult> => {
      const added: RagDocument[] = [];
      const errors: Array<{ fileName: string; message: string }> = [];

      for (const file of options.files ?? []) {
        try {
          const buffer = Buffer.from(file.base64, 'base64');
          const doc = await ingestDocumentBuffer(ctx, {
            fileName: file.fileName,
            buffer,
            scope: options.scope,
            characterId: options.characterId,
            sessionId: options.sessionId,
          });
          added.push(doc);
        } catch (err) {
          errors.push({
            fileName: file.fileName,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      return {
        ok: added.length > 0 && errors.length === 0,
        added,
        errors,
      };
    }
  );

  ipcMain.handle(
    'rag:update',
    (
      _event,
      documentId: string,
      patch: {
        title?: string;
        enabled?: boolean;
        scope?: RagScope;
        characterId?: string | null;
        sessionId?: string | null;
      }
    ): RagDocument | null => {
      const updated = ctx.getRagRepository().updateDocument(documentId, patch);
      return updated ? toPublicRagDocument(updated) : null;
    }
  );

  ipcMain.handle('rag:delete', (_event, documentId: string): boolean => {
    return deleteStoredDocument(ctx, documentId);
  });

  ipcMain.handle(
    'rag:get-chunks',
    (_event, documentId: string, limit?: number): RagChunkPreview[] => {
      return ctx.getRagRepository().getDocumentChunks(documentId, limit ?? 100);
    }
  );

  ipcMain.handle('rag:reindex', async (_event, documentId: string): Promise<RagDocument | null> => {
    const existing = ctx.getRagRepository().getDocumentRecord(documentId);
    if (!existing) return null;
    return indexStoredDocument(ctx, documentId);
  });

  ipcMain.handle('rag:reindex-all', async (): Promise<RagReindexResult> => {
    return reindexAllDocuments(ctx);
  });

  ipcMain.handle(
    'rag:test-search',
    async (
      _event,
      params: {
        query: string;
        characterId: string;
        sessionId?: string | null;
      }
    ): Promise<RagSearchPreviewResult> => {
      return previewRagSearch(ctx, params);
    }
  );
}
