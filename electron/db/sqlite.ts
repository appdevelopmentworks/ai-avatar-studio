import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export const CURRENT_SCHEMA_VERSION = '2';

const SCHEMA_SQL = `
-- スキーマバージョン管理
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 会話セッション（スレッド）
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 会話メッセージ履歴
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  raw_content TEXT,
  provider TEXT,
  model TEXT,
  metadata_json TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

-- 長期記憶サマリー用テーブル（Phase 1で作成のみ行い、自動生成ロジックはPhase 4で実装）
CREATE TABLE IF NOT EXISTS memory_summaries (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL,
  session_id TEXT,
  summary_text TEXT NOT NULL,
  importance INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_session_created
  ON messages(session_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_sessions_character_updated
  ON sessions(character_id, updated_at DESC);

-- 過去会話のキーワード検索用 FTS5 仮想テーブル
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  content,
  content='messages',
  content_rowid='rowid',
  tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
END;

CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
END;

-- RAG ナレッジドキュメント管理テーブル
CREATE TABLE IF NOT EXISTS rag_documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_format TEXT NOT NULL CHECK (file_format IN ('pdf', 'markdown', 'text')),
  stored_path TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  file_hash TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'character', 'session')),
  character_id TEXT,
  session_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'indexing', 'error')),
  chunk_count INTEGER NOT NULL DEFAULT 0,
  total_chars INTEGER NOT NULL DEFAULT 0,
  page_count INTEGER,
  embedding_provider TEXT,
  embedding_model TEXT,
  embedding_dim INTEGER,
  error_message TEXT,
  warning_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

-- RAG チャンク＋埋め込みベクトル（Float32Array BLOB）テーブル
CREATE TABLE IF NOT EXISTS rag_chunks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  locator TEXT NOT NULL,
  page_number INTEGER,
  section_title TEXT,
  char_count INTEGER NOT NULL,
  embedding_blob BLOB,
  embedding_dim INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (document_id) REFERENCES rag_documents(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_rag_docs_scope
  ON rag_documents(scope, character_id, session_id, enabled);

CREATE INDEX IF NOT EXISTS idx_rag_chunks_doc_idx
  ON rag_chunks(document_id, chunk_index ASC);

-- 日本語部分一致・条文番号・固有名詞向け FTS5 trigram 仮想テーブル
CREATE VIRTUAL TABLE IF NOT EXISTS rag_chunks_fts USING fts5(
  content,
  section_title,
  content='rag_chunks',
  content_rowid='rowid',
  tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS rag_chunks_ai AFTER INSERT ON rag_chunks BEGIN
  INSERT INTO rag_chunks_fts(rowid, content, section_title)
  VALUES (new.rowid, new.content, COALESCE(new.section_title, ''));
END;

CREATE TRIGGER IF NOT EXISTS rag_chunks_ad AFTER DELETE ON rag_chunks BEGIN
  INSERT INTO rag_chunks_fts(rag_chunks_fts, rowid, content, section_title)
  VALUES ('delete', old.rowid, old.content, COALESCE(old.section_title, ''));
END;

CREATE TRIGGER IF NOT EXISTS rag_chunks_au AFTER UPDATE ON rag_chunks BEGIN
  INSERT INTO rag_chunks_fts(rag_chunks_fts, rowid, content, section_title)
  VALUES ('delete', old.rowid, old.content, COALESCE(old.section_title, ''));
  INSERT INTO rag_chunks_fts(rowid, content, section_title)
  VALUES (new.rowid, new.content, COALESCE(new.section_title, ''));
END;
`;

export function initializeDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(SCHEMA_SQL);

  db.prepare(
    `INSERT INTO app_meta (key, value) VALUES ('schema_version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(CURRENT_SCHEMA_VERSION);

  return db;
}
