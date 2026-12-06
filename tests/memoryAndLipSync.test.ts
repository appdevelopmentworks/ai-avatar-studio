import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatRepository } from '../electron/db/repository';
import { initializeDatabase } from '../electron/db/sqlite';
import { testLipSyncEndpoint } from '../electron/services/lipsync/client';
import {
  buildLongTermMemoryPromptBlock,
  parseMemoryExtractionOutput,
} from '../electron/services/memory';

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-avatar-p4-test-'));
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

describe('Phase 4: Long-Term Memory, History Export, and Lip-Sync Hook', () => {
  it('stores, ranks, injects, exports, and clears SQLite long-term memory summaries', () => {
    const db = initializeDatabase(createTempDbPath());
    const repo = new ChatRepository(db);

    const session = repo.createSession('ai-kanna', '開発相談');
    repo.addMessage({ sessionId: session.id, role: 'user', content: 'AIカンナが好きです' });

    const m1 = repo.addMemorySummary({
      characterId: 'ai-kanna',
      sessionId: session.id,
      summaryText: 'ユーザーは朝のコーヒーを好む。',
      importance: 2,
      createdAt: 1000,
    });
    const m2 = repo.addMemorySummary({
      characterId: 'ai-kanna',
      sessionId: session.id,
      summaryText: 'ユーザーは Electron でハイブリッドAIアバターアプリを開発中。',
      importance: 5,
      createdAt: 2000,
    });

    const ranked = repo.listMemorySummaries('ai-kanna', 5);
    expect(ranked.map((m) => m.id)).toEqual([m2.id, m1.id]);

    const promptBlock = buildLongTermMemoryPromptBlock(ranked);
    expect(promptBlock).toContain('長期記憶');
    expect(promptBlock).toContain('重要度5');
    expect(promptBlock).toContain('ハイブリッドAIアバターアプリ');

    const exported = repo.exportAllHistory();
    expect(exported.sessions).toHaveLength(1);
    expect(exported.messages).toHaveLength(1);
    expect(exported.memorySummaries).toHaveLength(2);

    expect(repo.deleteMemorySummary(m1.id)).toBe(true);
    expect(repo.listMemorySummaries('ai-kanna')).toHaveLength(1);

    repo.clearAllHistory();
    expect(repo.listSessions()).toHaveLength(0);
    expect(repo.listMemorySummaries('ai-kanna')).toHaveLength(0);

    db.close();
  });

  it('parses structured JSON and fenced LLM memory extraction outputs safely', () => {
    const parsed = parseMemoryExtractionOutput(
      '```json\n{"summary": "ユーザーは週末に映画を見る予定。", "importance": 4}\n```'
    );
    expect(parsed).toEqual({
      summaryText: 'ユーザーは週末に映画を見る予定。',
      importance: 4,
    });

    expect(parseMemoryExtractionOutput('{"skip": true}')).toBeNull();
    expect(parseMemoryExtractionOutput('NONE')).toBeNull();
  });

  it('handles unreachable external lip-sync endpoints gracefully without crashing', async () => {
    const invalid = await testLipSyncEndpoint('not-a-valid-url');
    expect(invalid.ok).toBe(false);

    const closedPort = await testLipSyncEndpoint('http://127.0.0.1:19997/v1/lipsync');
    expect(closedPort.ok).toBe(false);
    expect(closedPort.message).toContain('接続できません');
  });
});
