import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatRepository } from '../electron/db/repository';
import { initializeDatabase } from '../electron/db/sqlite';

const tempDirs: string[] = [];

function createTempDbPath(subDirName = 'ai-avatar-test'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${subDirName}-`));
  tempDirs.push(dir);
  return path.join(dir, 'history.sqlite');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('ChatRepository (SQLite CRUD & FTS5)', () => {
  it('initializes WAL mode, foreign keys, schema tables, and persists sessions & messages across reopen', () => {
    // Also verifies Japanese multi-byte path handling
    const dbPath = createTempDbPath('テスト日本語パス');
    const db1 = initializeDatabase(dbPath);
    const repo1 = new ChatRepository(db1);

    const journalMode = db1.pragma('journal_mode', { simple: true });
    const foreignKeys = db1.pragma('foreign_keys', { simple: true });
    expect(String(journalMode).toLowerCase()).toBe('wal');
    expect(foreignKeys).toBe(1);

    const session = repo1.createSession('sample-hayato', '最初の相談');
    repo1.addMessage({
      sessionId: session.id,
      role: 'user',
      content: 'ハイブリッド推論の構成について教えて',
    });
    repo1.addMessage({
      sessionId: session.id,
      role: 'assistant',
      content: 'OllamaとGemini APIを設定画面から切り替えられます。',
      rawContent: '[action:explaining][emotion:smile]OllamaとGemini APIを設定画面から切り替えられます。',
      provider: 'ollama',
      model: 'qwen4:35b-a3b',
      metadata: {
        tags: ['action:explaining', 'emotion:smile'],
        latencyMs: 840,
      },
    });
    db1.close();

    // Reopen database (simulates app restart)
    const db2 = initializeDatabase(dbPath);
    const repo2 = new ChatRepository(db2);

    const restoredSessions = repo2.listSessions('sample-hayato');
    expect(restoredSessions).toHaveLength(1);
    expect(restoredSessions[0]?.title).toBe('最初の相談');

    const restoredMessages = repo2.getMessages(session.id);
    expect(restoredMessages).toHaveLength(2);
    expect(restoredMessages[1]?.content).toBe(
      'OllamaとGemini APIを設定画面から切り替えられます。'
    );
    expect(restoredMessages[1]?.rawContent).toContain('[action:explaining]');
    expect(restoredMessages[1]?.metadata?.tags).toEqual(['action:explaining', 'emotion:smile']);
    expect(restoredMessages[1]?.metadata?.latencyMs).toBe(840);

    db2.close();
  });

  it('supports session title update, recent messages slicing, and cascading deletes', () => {
    const db = initializeDatabase(createTempDbPath());
    const repo = new ChatRepository(db);

    const session = repo.createSession('sample-hayato');
    const updated = repo.updateSessionTitle(session.id, 'タイトル変更済み');
    expect(updated?.title).toBe('タイトル変更済み');

    for (let i = 1; i <= 5; i += 1) {
      repo.addMessage({
        sessionId: session.id,
        role: i % 2 === 1 ? 'user' : 'assistant',
        content: `メッセージ ${i}`,
        createdAt: 1000 + i,
      });
    }

    const recent = repo.getRecentMessages(session.id, 2);
    expect(recent.map((m) => m.content)).toEqual(['メッセージ 4', 'メッセージ 5']);

    expect(repo.deleteSession(session.id)).toBe(true);
    expect(repo.getSession(session.id)).toBeNull();
    expect(repo.getMessages(session.id)).toHaveLength(0);

    db.close();
  });

  it('searches messages via FTS5 index and Japanese substring fallback, respecting character filter and deletions', () => {
    const db = initializeDatabase(createTempDbPath());
    const repo = new ChatRepository(db);

    const s1 = repo.createSession('char-a', '技術メモ');
    const s2 = repo.createSession('char-b', '雑談');

    repo.addMessage({
      sessionId: s1.id,
      role: 'user',
      content: 'Electron safeStorage and SQLite FTS5 integration test',
    });
    repo.addMessage({
      sessionId: s1.id,
      role: 'assistant',
      content: '明日の天気は晴れの見込みです。外出日和ですね。',
    });
    repo.addMessage({
      sessionId: s2.id,
      role: 'user',
      content: 'Electron window configuration',
    });

    // FTS5 English token search (all characters)
    const allElectronHits = repo.searchMessages('Electron');
    expect(allElectronHits).toHaveLength(2);

    // FTS5 filtered by characterId
    const charAHits = repo.searchMessages('safeStorage', 'char-a');
    expect(charAHits).toHaveLength(1);
    expect(charAHits[0]?.sessionTitle).toBe('技術メモ');

    const charBHits = repo.searchMessages('safeStorage', 'char-b');
    expect(charBHits).toHaveLength(0);

    // Japanese substring search
    const jpHits = repo.searchMessages('天気', 'char-a');
    expect(jpHits).toHaveLength(1);
    expect(jpHits[0]?.message.content).toContain('天気');

    // Verify FTS5 delete trigger cleans up deleted sessions
    repo.deleteSession(s1.id);
    expect(repo.searchMessages('safeStorage')).toHaveLength(0);
    expect(repo.searchMessages('Electron')).toHaveLength(1);

    db.close();
  });

  it('clears messages for a single session and resets its title without affecting other sessions', () => {
    const db = initializeDatabase(createTempDbPath());
    const repo = new ChatRepository(db);

    const s1 = repo.createSession('char-a', '長い会話');
    const s2 = repo.createSession('char-a', '別の会話');

    repo.addMessage({ sessionId: s1.id, role: 'user', content: 'コンテキスト確認メッセージ' });
    repo.addMessage({ sessionId: s1.id, role: 'assistant', content: '応答メッセージ' });
    repo.addMessage({ sessionId: s2.id, role: 'user', content: '残すべきメッセージ' });

    expect(repo.clearSessionMessages(s1.id)).toBe(true);
    expect(repo.getMessages(s1.id)).toHaveLength(0);
    expect(repo.getSession(s1.id)?.title).toBe('新しい会話');
    expect(repo.searchMessages('コンテキスト確認')).toHaveLength(0);

    // Other session must remain untouched
    expect(repo.getMessages(s2.id)).toHaveLength(1);
    expect(repo.getSession(s2.id)?.title).toBe('別の会話');

    db.close();
  });
});
