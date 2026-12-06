import { describe, expect, it } from 'vitest';
import {
  formatHistoryAsHtml,
  formatHistoryAsMarkdown,
  sanitizeFilenameSegment,
  type HistoryExportBundle,
} from '../electron/services/historyExport';

function buildSampleBundle(): HistoryExportBundle {
  return {
    exportedAt: '2026-12-07T00:00:00.000Z',
    scope: 'all',
    characterNames: {
      'ai-kanna': 'AIカンナ',
      'ai-yamato': 'AIヤマト',
    },
    sessions: [
      {
        id: 's-1',
        characterId: 'ai-kanna',
        title: '朝の雑談と予定確認',
        createdAt: 1765065600000,
        updatedAt: 1765065900000,
      },
      {
        id: 's-2',
        characterId: 'ai-yamato',
        title: 'TypeScript 設計相談',
        createdAt: 1765069200000,
        updatedAt: 1765069500000,
      },
    ],
    messages: [
      {
        id: 'm-1',
        sessionId: 's-1',
        role: 'user',
        content: 'おはよう！今日の予定を整理したいな。',
        rawContent: null,
        provider: null,
        model: null,
        metadata: null,
        createdAt: 1765065610000,
      },
      {
        id: 'm-2',
        sessionId: 's-1',
        role: 'assistant',
        content: 'おはようございます！一緒に整理しましょうね。',
        rawContent: '[emotion:smile] おはようございます！一緒に整理しましょうね。',
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        metadata: {
          tags: ['emotion:smile', 'emotion:smile'],
          latencyMs: 520,
        },
        createdAt: 1765065620000,
      },
      {
        id: 'm-3',
        sessionId: 's-2',
        role: 'user',
        content: 'XSSテスト <script>alert("x")</script> & 確認',
        rawContent: null,
        provider: null,
        model: null,
        metadata: null,
        createdAt: 1765069210000,
      },
    ],
    memories: [
      {
        id: 'mem-1',
        characterId: 'ai-kanna',
        sessionId: 's-1',
        summaryText: 'ユーザーは朝に予定を整理する習慣がある',
        importance: 4,
        createdAt: 1765065900000,
      },
    ],
  };
}

describe('historyExport formatters (Markdown & HTML)', () => {
  it('formats multi-session history as readable Markdown with TOC, character names, memories, and deduplicated tags', () => {
    const md = formatHistoryAsMarkdown(buildSampleBundle());

    expect(md).toContain('# AI Avatar Studio 会話履歴まとめ');
    expect(md).toContain('## 目次');
    expect(md).toContain('## 長期記憶メモ');
    expect(md).toContain('**[AIカンナ] (★★★★)** ユーザーは朝に予定を整理する習慣がある');
    expect(md).toContain('## 1. 朝の雑談と予定確認');
    expect(md).toContain('## 2. TypeScript 設計相談');
    expect(md).toContain('AIカンナ');
    expect(md).toContain('AIヤマト');
    expect(md).toContain('gemini/gemini-3.5-flash-lite');
    // Duplicate tag should only appear once
    expect(md.match(/`emotion:smile`/g)?.length).toBe(1);
  });

  it('formats history as standalone printable HTML and escapes potentially dangerous markup', () => {
    const html = formatHistoryAsHtml(buildSampleBundle());

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('@media print');
    expect(html).toContain('href="#session-1"');
    expect(html).toContain('AIカンナ');
    expect(html).toContain('AIヤマト');
    expect(html).not.toContain('<script>alert("x")</script>');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; 確認');
  });

  it('sanitizes session titles into safe filename segments', () => {
    expect(sanitizeFilenameSegment('朝の相談: <テスト>/2026?')).toBe('朝の相談-テスト2026');
    expect(sanitizeFilenameSegment('   ', 'fallback')).toBe('fallback');
  });
});
