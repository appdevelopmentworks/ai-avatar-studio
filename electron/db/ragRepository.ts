import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  EmbeddingProviderId,
  RagChunkPreview,
  RagDocument,
  RagDocumentStatus,
  RagScope,
  RagSourceFormat,
} from '../../shared/types';

export interface RagDocumentRow {
  id: string;
  title: string;
  file_name: string;
  file_format: RagSourceFormat;
  stored_path: string;
  file_size: number;
  file_hash: string;
  scope: RagScope;
  character_id: string | null;
  session_id: string | null;
  enabled: number;
  status: RagDocumentStatus;
  chunk_count: number;
  total_chars: number;
  page_count: number | null;
  embedding_provider: EmbeddingProviderId | null;
  embedding_model: string | null;
  embedding_dim: number | null;
  error_message: string | null;
  warning_message: string | null;
  created_at: number;
  updated_at: number;
}

export interface RagDocumentRecord extends RagDocument {
  storedPath: string;
}

export interface RagChunkRow {
  id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  locator: string;
  page_number: number | null;
  section_title: string | null;
  char_count: number;
  embedding_blob: Buffer | null;
  embedding_dim: number | null;
  created_at: number;
}

export interface RagChunkWithDoc {
  id: string;
  documentId: string;
  documentTitle: string;
  fileName: string;
  fileFormat: RagSourceFormat;
  embeddingProvider: EmbeddingProviderId | null;
  embeddingModel: string | null;
  chunkIndex: number;
  content: string;
  locator: string;
  pageNumber: number | null;
  sectionTitle: string | null;
  charCount: number;
  embedding: Float32Array | null;
}

export interface RagFtsHit {
  chunkId: string;
  documentId: string;
  rank: number;
}

export interface CreateRagDocumentInput {
  id?: string;
  title: string;
  fileName: string;
  fileFormat: RagSourceFormat;
  storedPath: string;
  fileSize: number;
  fileHash: string;
  scope: RagScope;
  characterId?: string | null;
  sessionId?: string | null;
  enabled?: boolean;
  status?: RagDocumentStatus;
  pageCount?: number | null;
  warningMessage?: string | null;
}

export interface InsertRagChunkInput {
  chunkIndex: number;
  content: string;
  locator: string;
  pageNumber?: number | null;
  sectionTitle?: string | null;
  embedding?: Float32Array | null;
}

export function vectorToBlob(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function blobToVector(buf: Buffer): Float32Array {
  const count = Math.floor(buf.byteLength / 4);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    out[i] = buf.readFloatLE(i * 4);
  }
  return out;
}

function mapDocumentRow(row: RagDocumentRow): RagDocumentRecord {
  return {
    id: row.id,
    title: row.title,
    fileName: row.file_name,
    fileFormat: row.file_format,
    storedPath: row.stored_path,
    fileSize: row.file_size,
    fileHash: row.file_hash,
    scope: row.scope,
    characterId: row.character_id,
    sessionId: row.session_id,
    enabled: row.enabled === 1,
    status: row.status,
    chunkCount: row.chunk_count,
    totalChars: row.total_chars,
    pageCount: row.page_count,
    embeddingProvider: row.embedding_provider,
    embeddingModel: row.embedding_model,
    embeddingDim: row.embedding_dim,
    errorMessage: row.error_message,
    warningMessage: row.warning_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toPublicRagDocument(record: RagDocumentRecord): RagDocument {
  const { storedPath: _omit, ...pub } = record;
  return pub;
}

export class RagRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  createDocument(input: CreateRagDocumentInput): RagDocumentRecord {
    const now = Date.now();
    const id = input.id ?? crypto.randomUUID();
    const scope = input.scope;
    const characterId = scope === 'character' ? (input.characterId ?? null) : null;
    const sessionId = scope === 'session' ? (input.sessionId ?? null) : null;

    this.db
      .prepare(
        `INSERT INTO rag_documents (
          id, title, file_name, file_format, stored_path, file_size, file_hash,
          scope, character_id, session_id, enabled, status,
          chunk_count, total_chars, page_count,
          embedding_provider, embedding_model, embedding_dim,
          error_message, warning_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, NULL, NULL, NULL, NULL, ?, ?, ?)`
      )
      .run(
        id,
        input.title.trim() || input.fileName,
        input.fileName,
        input.fileFormat,
        input.storedPath,
        input.fileSize,
        input.fileHash,
        scope,
        characterId,
        sessionId,
        input.enabled === false ? 0 : 1,
        input.status ?? 'indexing',
        input.pageCount ?? null,
        input.warningMessage ?? null,
        now,
        now
      );

    return this.getDocumentRecord(id)!;
  }

  getDocumentRecord(documentId: string): RagDocumentRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM rag_documents WHERE id = ?`)
      .get(documentId) as RagDocumentRow | undefined;
    return row ? mapDocumentRow(row) : null;
  }

  listAllDocumentRecords(): RagDocumentRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM rag_documents ORDER BY updated_at DESC, created_at DESC`)
      .all() as RagDocumentRow[];
    return rows.map(mapDocumentRow);
  }

  listApplicableDocuments(filter?: {
    characterId?: string;
    sessionId?: string | null;
    includeDisabled?: boolean;
  }): RagDocumentRecord[] {
    if (!filter || (!filter.characterId && !filter.sessionId)) {
      const sql = filter?.includeDisabled === false
        ? `SELECT * FROM rag_documents WHERE enabled = 1 ORDER BY updated_at DESC, created_at DESC`
        : `SELECT * FROM rag_documents ORDER BY updated_at DESC, created_at DESC`;
      const rows = this.db.prepare(sql).all() as RagDocumentRow[];
      return rows.map(mapDocumentRow);
    }

    const conditions: string[] = [`scope = 'global'`];
    const params: unknown[] = [];

    if (filter.characterId) {
      conditions.push(`(scope = 'character' AND character_id = ?)`);
      params.push(filter.characterId);
    }

    if (filter.sessionId) {
      conditions.push(`(scope = 'session' AND session_id = ?)`);
      params.push(filter.sessionId);
    }

    const enabledClause = filter.includeDisabled === false ? `AND enabled = 1 AND status = 'ready'` : '';
    const sql = `
      SELECT * FROM rag_documents
      WHERE (${conditions.join(' OR ')}) ${enabledClause}
      ORDER BY
        CASE scope WHEN 'session' THEN 0 WHEN 'character' THEN 1 ELSE 2 END ASC,
        updated_at DESC
    `;

    const rows = this.db.prepare(sql).all(...params) as RagDocumentRow[];
    return rows.map(mapDocumentRow);
  }

  updateDocument(
    documentId: string,
    patch: {
      title?: string;
      enabled?: boolean;
      scope?: RagScope;
      characterId?: string | null;
      sessionId?: string | null;
    }
  ): RagDocumentRecord | null {
    const existing = this.getDocumentRecord(documentId);
    if (!existing) return null;

    const nextScope = patch.scope ?? existing.scope;
    const nextTitle = patch.title !== undefined ? (patch.title.trim() || existing.title) : existing.title;
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;

    let nextCharacterId: string | null = existing.characterId;
    let nextSessionId: string | null = existing.sessionId;
    if (nextScope === 'global') {
      nextCharacterId = null;
      nextSessionId = null;
    } else if (nextScope === 'character') {
      nextCharacterId = patch.characterId !== undefined ? patch.characterId : existing.characterId;
      nextSessionId = null;
    } else if (nextScope === 'session') {
      nextCharacterId = null;
      nextSessionId = patch.sessionId !== undefined ? patch.sessionId : existing.sessionId;
    }

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE rag_documents
         SET title = ?, enabled = ?, scope = ?, character_id = ?, session_id = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextTitle,
        nextEnabled ? 1 : 0,
        nextScope,
        nextCharacterId,
        nextSessionId,
        now,
        documentId
      );

    return this.getDocumentRecord(documentId);
  }

  updateDocumentIndexResult(
    documentId: string,
    input: {
      status: RagDocumentStatus;
      chunkCount: number;
      totalChars: number;
      pageCount?: number | null;
      embeddingProvider?: EmbeddingProviderId | null;
      embeddingModel?: string | null;
      embeddingDim?: number | null;
      errorMessage?: string | null;
      warningMessage?: string | null;
    }
  ): RagDocumentRecord | null {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE rag_documents
         SET status = ?,
             chunk_count = ?,
             total_chars = ?,
             page_count = ?,
             embedding_provider = ?,
             embedding_model = ?,
             embedding_dim = ?,
             error_message = ?,
             warning_message = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.status,
        input.chunkCount,
        input.totalChars,
        input.pageCount ?? null,
        input.embeddingProvider ?? null,
        input.embeddingModel ?? null,
        input.embeddingDim ?? null,
        input.errorMessage ?? null,
        input.warningMessage ?? null,
        now,
        documentId
      );
    return this.getDocumentRecord(documentId);
  }

  replaceDocumentChunks(documentId: string, chunks: InsertRagChunkInput[]): void {
    const now = Date.now();
    const tx = this.db.transaction(() => {
      this.db.prepare(`DELETE FROM rag_chunks WHERE document_id = ?`).run(documentId);
      const insertStmt = this.db.prepare(
        `INSERT INTO rag_chunks (
          id, document_id, chunk_index, content, locator, page_number, section_title,
          char_count, embedding_blob, embedding_dim, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const chunk of chunks) {
        const blob = chunk.embedding ? vectorToBlob(chunk.embedding) : null;
        const dim = chunk.embedding ? chunk.embedding.length : null;
        insertStmt.run(
          crypto.randomUUID(),
          documentId,
          chunk.chunkIndex,
          chunk.content,
          chunk.locator,
          chunk.pageNumber ?? null,
          chunk.sectionTitle ?? null,
          chunk.content.length,
          blob,
          dim,
          now
        );
      }
    });

    tx();
  }

  deleteDocument(documentId: string): { deleted: boolean; storedPath: string | null } {
    const existing = this.getDocumentRecord(documentId);
    if (!existing) {
      return { deleted: false, storedPath: null };
    }
    const result = this.db.prepare(`DELETE FROM rag_documents WHERE id = ?`).run(documentId);
    return {
      deleted: result.changes > 0,
      storedPath: existing.storedPath,
    };
  }

  getDocumentChunks(documentId: string, limit = 100): RagChunkPreview[] {
    const rows = this.db
      .prepare(
        `SELECT id, document_id, chunk_index, content, locator, page_number, section_title,
                char_count, embedding_dim
         FROM rag_chunks
         WHERE document_id = ?
         ORDER BY chunk_index ASC
         LIMIT ?`
      )
      .all(documentId, limit) as Array<Omit<RagChunkRow, 'embedding_blob' | 'created_at'>>;

    return rows.map((row) => ({
      id: row.id,
      documentId: row.document_id,
      chunkIndex: row.chunk_index,
      content: row.content,
      locator: row.locator,
      pageNumber: row.page_number,
      sectionTitle: row.section_title,
      charCount: row.char_count,
      hasEmbedding: typeof row.embedding_dim === 'number' && row.embedding_dim > 0,
    }));
  }

  getChunksForDocuments(documentIds: string[]): RagChunkWithDoc[] {
    if (documentIds.length === 0) return [];
    const placeholders = documentIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT
           c.id, c.document_id, c.chunk_index, c.content, c.locator,
           c.page_number, c.section_title, c.char_count, c.embedding_blob,
           d.title AS doc_title, d.file_name AS doc_file_name,
           d.file_format AS doc_file_format,
           d.embedding_provider AS doc_embedding_provider,
           d.embedding_model AS doc_embedding_model
         FROM rag_chunks c
         JOIN rag_documents d ON d.id = c.document_id
         WHERE c.document_id IN (${placeholders})
         ORDER BY d.updated_at DESC, c.chunk_index ASC`
      )
      .all(...documentIds) as Array<{
      id: string;
      document_id: string;
      chunk_index: number;
      content: string;
      locator: string;
      page_number: number | null;
      section_title: string | null;
      char_count: number;
      embedding_blob: Buffer | null;
      doc_title: string;
      doc_file_name: string;
      doc_file_format: RagSourceFormat;
      doc_embedding_provider: EmbeddingProviderId | null;
      doc_embedding_model: string | null;
    }>;

    return rows.map((row) => ({
      id: row.id,
      documentId: row.document_id,
      documentTitle: row.doc_title,
      fileName: row.doc_file_name,
      fileFormat: row.doc_file_format,
      embeddingProvider: row.doc_embedding_provider,
      embeddingModel: row.doc_embedding_model,
      chunkIndex: row.chunk_index,
      content: row.content,
      locator: row.locator,
      pageNumber: row.page_number,
      sectionTitle: row.section_title,
      charCount: row.char_count,
      embedding: row.embedding_blob ? blobToVector(row.embedding_blob) : null,
    }));
  }

  searchChunksFts(ftsMatchQuery: string, documentIds: string[], limit = 30): RagFtsHit[] {
    if (!ftsMatchQuery.trim() || documentIds.length === 0) {
      return [];
    }
    const placeholders = documentIds.map(() => '?').join(', ');
    try {
      const rows = this.db
        .prepare(
          `SELECT c.id AS chunk_id, c.document_id AS document_id, bm25(rag_chunks_fts) AS rank
           FROM rag_chunks_fts
           JOIN rag_chunks c ON c.rowid = rag_chunks_fts.rowid
           WHERE rag_chunks_fts MATCH ? AND c.document_id IN (${placeholders})
           ORDER BY rank ASC
           LIMIT ?`
        )
        .all(ftsMatchQuery, ...documentIds, limit) as Array<{
        chunk_id: string;
        document_id: string;
        rank: number;
      }>;

      return rows.map((r) => ({
        chunkId: r.chunk_id,
        documentId: r.document_id,
        rank: r.rank,
      }));
    } catch {
      return [];
    }
  }
}
