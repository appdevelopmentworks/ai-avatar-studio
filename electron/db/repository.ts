import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  MemorySummary,
  Message,
  MessageMetadata,
  MessageRole,
  MessageSearchResult,
  Session,
} from '../../shared/types';

interface SessionRow {
  id: string;
  character_id: string;
  title: string;
  created_at: number;
  updated_at: number;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: MessageRole;
  content: string;
  raw_content: string | null;
  provider: string | null;
  model: string | null;
  metadata_json: string | null;
  created_at: number;
}

interface SearchRow extends MessageRow {
  session_title: string;
  character_id: string;
  snippet: string;
}

interface MemorySummaryRow {
  id: string;
  character_id: string;
  session_id: string | null;
  summary_text: string;
  importance: number;
  created_at: number;
}

function mapMemoryRow(row: MemorySummaryRow): MemorySummary {
  return {
    id: row.id,
    characterId: row.character_id,
    sessionId: row.session_id,
    summaryText: row.summary_text,
    importance: row.importance,
    createdAt: row.created_at,
  };
}

export interface AddMessageInput {
  sessionId: string;
  role: MessageRole;
  content: string;
  rawContent?: string | null;
  provider?: string | null;
  model?: string | null;
  metadata?: MessageMetadata | null;
  createdAt?: number;
}

function mapSessionRow(row: SessionRow): Session {
  return {
    id: row.id,
    characterId: row.character_id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseMetadata(raw: string | null): MessageMetadata | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as MessageMetadata;
  } catch {
    return null;
  }
}

function mapMessageRow(row: MessageRow): Message {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    rawContent: row.raw_content,
    provider: row.provider,
    model: row.model,
    metadata: parseMetadata(row.metadata_json),
    createdAt: row.created_at,
  };
}

function buildFtsMatchQuery(rawQuery: string): string {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map((token) => token.replace(/"/g, '').trim())
    .filter((token) => token.length > 0);

  if (tokens.length === 0) {
    return '';
  }

  return tokens.map((token) => `"${token}"*`).join(' AND ');
}

function createSnippet(content: string, query: string): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  if (normalized.length <= 120) {
    return normalized;
  }
  const lower = normalized.toLowerCase();
  const idx = lower.indexOf(query.trim().toLowerCase());
  if (idx === -1) {
    return `${normalized.slice(0, 117)}...`;
  }
  const start = Math.max(0, idx - 30);
  const end = Math.min(normalized.length, idx + query.length + 70);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < normalized.length ? '...' : '';
  return `${prefix}${normalized.slice(start, end)}${suffix}`;
}

export class ChatRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  createSession(characterId: string, title = '新しい会話'): Session {
    const now = Date.now();
    const id = crypto.randomUUID();
    const cleanTitle = title.trim() || '新しい会話';

    this.db
      .prepare(
        `INSERT INTO sessions (id, character_id, title, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, characterId, cleanTitle, now, now);

    return {
      id,
      characterId,
      title: cleanTitle,
      createdAt: now,
      updatedAt: now,
    };
  }

  getSession(sessionId: string): Session | null {
    const row = this.db
      .prepare(
        `SELECT id, character_id, title, created_at, updated_at
         FROM sessions
         WHERE id = ?`
      )
      .get(sessionId) as SessionRow | undefined;

    return row ? mapSessionRow(row) : null;
  }

  listSessions(characterId?: string): Session[] {
    const rows = characterId
      ? (this.db
          .prepare(
            `SELECT id, character_id, title, created_at, updated_at
             FROM sessions
             WHERE character_id = ?
             ORDER BY updated_at DESC, rowid DESC`
          )
          .all(characterId) as SessionRow[])
      : (this.db
          .prepare(
            `SELECT id, character_id, title, created_at, updated_at
             FROM sessions
             ORDER BY updated_at DESC, rowid DESC`
          )
          .all() as SessionRow[]);

    return rows.map(mapSessionRow);
  }

  updateSessionTitle(sessionId: string, title: string): Session | null {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      return this.getSession(sessionId);
    }
    const now = Date.now();
    const result = this.db
      .prepare(`UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?`)
      .run(cleanTitle, now, sessionId);

    if (result.changes === 0) {
      return null;
    }
    return this.getSession(sessionId);
  }

  deleteSession(sessionId: string): boolean {
    const result = this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId);
    return result.changes > 0;
  }

  clearSessionMessages(sessionId: string): boolean {
    const existing = this.getSession(sessionId);
    if (!existing) {
      return false;
    }

    const now = Date.now();
    const clearTx = this.db.transaction(() => {
      this.db.prepare(`DELETE FROM messages WHERE session_id = ?`).run(sessionId);
      this.db
        .prepare(`UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?`)
        .run('新しい会話', now, sessionId);
    });

    clearTx();
    return true;
  }

  addMessage(input: AddMessageInput): Message {
    const id = crypto.randomUUID();
    const createdAt = input.createdAt ?? Date.now();
    const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

    const insertTx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO messages (
            id, session_id, role, content, raw_content, provider, model, metadata_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.sessionId,
          input.role,
          input.content,
          input.rawContent ?? null,
          input.provider ?? null,
          input.model ?? null,
          metadataJson,
          createdAt
        );

      this.db
        .prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`)
        .run(createdAt, input.sessionId);
    });

    insertTx();

    return {
      id,
      sessionId: input.sessionId,
      role: input.role,
      content: input.content,
      rawContent: input.rawContent ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      metadata: input.metadata ?? null,
      createdAt,
    };
  }

  getMessages(sessionId: string, limit?: number): Message[] {
    const rows =
      typeof limit === 'number' && limit > 0
        ? (this.db
            .prepare(
              `SELECT id, session_id, role, content, raw_content, provider, model, metadata_json, created_at
               FROM messages
               WHERE session_id = ?
               ORDER BY created_at ASC, rowid ASC
               LIMIT ?`
            )
            .all(sessionId, limit) as MessageRow[])
        : (this.db
            .prepare(
              `SELECT id, session_id, role, content, raw_content, provider, model, metadata_json, created_at
               FROM messages
               WHERE session_id = ?
               ORDER BY created_at ASC, rowid ASC`
            )
            .all(sessionId) as MessageRow[]);

    return rows.map(mapMessageRow);
  }

  getRecentMessages(sessionId: string, maxMessages: number): Message[] {
    if (maxMessages <= 0) {
      return [];
    }
    const rows = this.db
      .prepare(
        `SELECT id, session_id, role, content, raw_content, provider, model, metadata_json, created_at
         FROM (
           SELECT id, session_id, role, content, raw_content, provider, model, metadata_json, created_at, rowid
           FROM messages
           WHERE session_id = ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?
         )
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(sessionId, maxMessages) as MessageRow[];

    return rows.map(mapMessageRow);
  }

  searchMessages(query: string, characterId?: string, limit = 30): MessageSearchResult[] {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }

    const ftsQuery = buildFtsMatchQuery(trimmed);
    let rows: SearchRow[] = [];

    if (ftsQuery) {
      try {
        if (characterId) {
          rows = this.db
            .prepare(
              `SELECT
                 m.id, m.session_id, m.role, m.content, m.raw_content,
                 m.provider, m.model, m.metadata_json, m.created_at,
                 s.title AS session_title,
                 s.character_id AS character_id,
                 snippet(messages_fts, 0, '[', ']', '...', 16) AS snippet
               FROM messages_fts
               JOIN messages m ON m.rowid = messages_fts.rowid
               JOIN sessions s ON s.id = m.session_id
               WHERE messages_fts MATCH ? AND s.character_id = ?
               ORDER BY bm25(messages_fts), m.created_at DESC
               LIMIT ?`
            )
            .all(ftsQuery, characterId, limit) as SearchRow[];
        } else {
          rows = this.db
            .prepare(
              `SELECT
                 m.id, m.session_id, m.role, m.content, m.raw_content,
                 m.provider, m.model, m.metadata_json, m.created_at,
                 s.title AS session_title,
                 s.character_id AS character_id,
                 snippet(messages_fts, 0, '[', ']', '...', 16) AS snippet
               FROM messages_fts
               JOIN messages m ON m.rowid = messages_fts.rowid
               JOIN sessions s ON s.id = m.session_id
               WHERE messages_fts MATCH ?
               ORDER BY bm25(messages_fts), m.created_at DESC
               LIMIT ?`
            )
            .all(ftsQuery, limit) as SearchRow[];
        }
      } catch {
        rows = [];
      }
    }

    // Fallback for CJK substring queries where unicode61 tokenizer splits only on whitespace/punctuation
    if (rows.length === 0) {
      const likePattern = `%${trimmed.replace(/[%_\\]/g, '\\$&')}%`;
      if (characterId) {
        rows = this.db
          .prepare(
            `SELECT
               m.id, m.session_id, m.role, m.content, m.raw_content,
               m.provider, m.model, m.metadata_json, m.created_at,
               s.title AS session_title,
               s.character_id AS character_id,
               m.content AS snippet
             FROM messages m
             JOIN sessions s ON s.id = m.session_id
             WHERE m.content LIKE ? ESCAPE '\\' AND s.character_id = ?
             ORDER BY m.created_at DESC
             LIMIT ?`
          )
          .all(likePattern, characterId, limit) as SearchRow[];
      } else {
        rows = this.db
          .prepare(
            `SELECT
               m.id, m.session_id, m.role, m.content, m.raw_content,
               m.provider, m.model, m.metadata_json, m.created_at,
               s.title AS session_title,
               s.character_id AS character_id,
               m.content AS snippet
             FROM messages m
             JOIN sessions s ON s.id = m.session_id
             WHERE m.content LIKE ? ESCAPE '\\'
             ORDER BY m.created_at DESC
             LIMIT ?`
          )
          .all(likePattern, limit) as SearchRow[];
      }

      return rows.map((row) => ({
        message: mapMessageRow(row),
        sessionTitle: row.session_title,
        characterId: row.character_id,
        snippet: createSnippet(row.content, trimmed),
      }));
    }

    return rows.map((row) => ({
      message: mapMessageRow(row),
      sessionTitle: row.session_title,
      characterId: row.character_id,
      snippet: row.snippet || createSnippet(row.content, trimmed),
    }));
  }

  getSessionMessageCount(sessionId: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM messages WHERE session_id = ?`)
      .get(sessionId) as { count: number };
    return row.count;
  }

  addMemorySummary(input: {
    characterId: string;
    sessionId?: string | null;
    summaryText: string;
    importance?: number;
    createdAt?: number;
  }): MemorySummary {
    const id = crypto.randomUUID();
    const createdAt = input.createdAt ?? Date.now();
    const importance = Math.max(1, Math.min(5, Math.round(input.importance ?? 3)));
    const summaryText = input.summaryText.trim();

    this.db
      .prepare(
        `INSERT INTO memory_summaries (id, character_id, session_id, summary_text, importance, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.characterId, input.sessionId ?? null, summaryText, importance, createdAt);

    return {
      id,
      characterId: input.characterId,
      sessionId: input.sessionId ?? null,
      summaryText,
      importance,
      createdAt,
    };
  }

  listMemorySummaries(characterId: string, limit = 20): MemorySummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, character_id, session_id, summary_text, importance, created_at
         FROM memory_summaries
         WHERE character_id = ?
         ORDER BY importance DESC, created_at DESC
         LIMIT ?`
      )
      .all(characterId, limit) as MemorySummaryRow[];

    return rows.map(mapMemoryRow);
  }

  getLatestSessionSummaryCreatedAt(sessionId: string): number | null {
    const row = this.db
      .prepare(
        `SELECT MAX(created_at) AS latest FROM memory_summaries WHERE session_id = ?`
      )
      .get(sessionId) as { latest: number | null };
    return row.latest ?? null;
  }

  deleteMemorySummary(memoryId: string): boolean {
    const result = this.db.prepare(`DELETE FROM memory_summaries WHERE id = ?`).run(memoryId);
    return result.changes > 0;
  }

  clearMemorySummaries(characterId?: string): boolean {
    if (characterId) {
      this.db.prepare(`DELETE FROM memory_summaries WHERE character_id = ?`).run(characterId);
    } else {
      this.db.prepare(`DELETE FROM memory_summaries`).run();
    }
    return true;
  }

  exportAllHistory(): {
    exportedAt: string;
    sessions: Session[];
    messages: Message[];
    memorySummaries: MemorySummary[];
  } {
    const sessions = this.listSessions();
    const messageRows = this.db
      .prepare(
        `SELECT id, session_id, role, content, raw_content, provider, model, metadata_json, created_at
         FROM messages
         ORDER BY created_at ASC, rowid ASC`
      )
      .all() as MessageRow[];
    const memoryRows = this.db
      .prepare(
        `SELECT id, character_id, session_id, summary_text, importance, created_at
         FROM memory_summaries
         ORDER BY created_at DESC`
      )
      .all() as MemorySummaryRow[];

    return {
      exportedAt: new Date().toISOString(),
      sessions,
      messages: messageRows.map(mapMessageRow),
      memorySummaries: memoryRows.map(mapMemoryRow),
    };
  }

  clearAllHistory(): boolean {
    const tx = this.db.transaction(() => {
      this.db.prepare(`DELETE FROM memory_summaries`).run();
      this.db.prepare(`DELETE FROM messages`).run();
      this.db.prepare(`DELETE FROM sessions`).run();
    });
    tx();
    return true;
  }
}
