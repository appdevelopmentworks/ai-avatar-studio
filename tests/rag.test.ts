import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blobToVector, RagRepository, vectorToBlob } from '../electron/db/ragRepository';
import { ChatRepository } from '../electron/db/repository';
import { initializeDatabase } from '../electron/db/sqlite';
import type { MainAppContext } from '../electron/ipc/context';
import { SecretStore } from '../electron/security/secrets';
import { formatHistoryAsHtml, formatHistoryAsMarkdown } from '../electron/services/historyExport';
import {
  cosineSimilarity,
  GeminiEmbeddingProvider,
  normalizeOllamaHost,
  OllamaEmbeddingProvider,
} from '../electron/services/rag/embeddings';
import {
  decodeTextBuffer,
  parseDocumentBuffer,
  parseMarkdownToChunks,
  parsePlainTextToChunks,
} from '../electron/services/rag/parser';
import {
  deleteStoredDocument,
  extractQueryTerms,
  ingestDocumentBuffer,
  reindexAllDocuments,
  retrieveRagContext,
  splitAvatarTagsAndFinalizeCitations,
} from '../electron/services/rag/service';
import type { RuntimeManager } from '../electron/services/runtimes';
import { SettingsService } from '../electron/services/settings';
import { parseCompleteText } from '../src/lib/streamParser';

const tempDirs: string[] = [];

function createTempDir(prefix = 'ai-avatar-rag-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function buildMinimalPdfBuffer(pageTexts: string[]): Buffer {
  // Build a minimal valid PDF 1.4 with N pages of Helvetica ASCII text
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  // Object 1: Catalog, Object 2: Pages (placeholder), Object 3: Font
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
  objects.push(''); // placeholder for object 2
  objects.push('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj');

  let nextObj = 4;
  for (const text of pageTexts) {
    const pageObj = nextObj;
    const contentObj = nextObj + 1;
    nextObj += 2;
    pageObjNums.push(pageObj);

    const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const streamBody = escaped ? `BT /F1 14 Tf 20 80 Td (${escaped}) Tj ET` : '';
    objects.push(
      `${pageObj} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents ${contentObj} 0 R /Resources << /Font << /F1 3 0 R >> >> >> endobj`
    );
    objects.push(
      `${contentObj} 0 obj << /Length ${Buffer.byteLength(streamBody, 'ascii')} >> stream\n${streamBody}\nendstream endobj`
    );
  }

  objects[1] = `2 0 obj << /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >> endobj`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'binary'));
    pdf += `${obj}\n`;
  }

  const xrefPos = Buffer.byteLength(pdf, 'binary');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(pdf, 'binary');
}

function createTestContext(overrides?: { geminiKey?: string }): {
  ctx: MainAppContext;
  close: () => void;
} {
  const dir = createTempDir();
  const settingsService = new SettingsService(dir, path.join(dir, 'no-bundled-sample'));
  const db = initializeDatabase(settingsService.getDatabasePath());
  const chatRepo = new ChatRepository(db);
  const ragRepo = new RagRepository(db);

  const secretMap = new Map<string, string>();
  if (overrides?.geminiKey) {
    secretMap.set('GEMINI_API_KEY', overrides.geminiKey);
  }
  const secretStore = {
    getSecret: (k: string) => secretMap.get(k) ?? null,
  } as unknown as SecretStore;

  const ctx: MainAppContext = {
    settingsService,
    secretStore,
    runtimeManager: {} as RuntimeManager,
    getDb: () => db,
    getRepository: () => chatRepo,
    getRagRepository: () => ragRepo,
    reloadDataRoot: () => undefined,
  };

  return {
    ctx,
    close: () => db.close(),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('RAG document parser & chunker', () => {
  it('parses Markdown with nested heading breadcrumbs and line locators', () => {
    const md = [
      '# 就業規則',
      '',
      '本規則は全社員に適用されます。',
      '',
      '## 第2章 勤務時間',
      '### 残業申請ルール',
      '残業を行う場合は事前に上長へ申請し、第36条の上限（月45時間）を厳守すること。',
      '',
      '## 第3章 休暇',
      '年次有給休暇は入社6ヶ月後に10日付与される。',
    ].join('\n');

    const res = parseMarkdownToChunks(md, { chunkSize: 300, chunkOverlap: 40 });
    expect(res.fileFormat).toBe('markdown');
    expect(res.warningMessage).toBeNull();
    expect(res.chunks.length).toBeGreaterThanOrEqual(3);

    const overtimeChunk = res.chunks.find((c) => c.content.includes('第36条'));
    expect(overtimeChunk?.sectionTitle).toBe('就業規則 > 第2章 勤務時間 > 残業申請ルール');
    expect(overtimeChunk?.locator).toContain('残業申請ルール');

    const leaveChunk = res.chunks.find((c) => c.content.includes('有給休暇'));
    expect(leaveChunk?.sectionTitle).toBe('就業規則 > 第3章 休暇');
  });

  it('parses plain text with UTF-8 BOM stripping and line range locators', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `行${i + 1}: 秘伝のタレ配合メモ 温度管理は${60 + i}度。`);
    const buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(lines.join('\n'), 'utf-8')]);
    const decoded = decodeTextBuffer(buf);
    expect(decoded.startsWith('行1:')).toBe(true);

    const res = parsePlainTextToChunks(decoded, { chunkSize: 220, chunkOverlap: 40 });
    expect(res.fileFormat).toBe('text');
    expect(res.chunks.length).toBeGreaterThan(2);
    expect(res.chunks[0]?.locator).toMatch(/^L1-L\d+$/);
  });

  it('extracts per-page text with page locators from real PDFs and warns on image-only PDFs', async () => {
    const multiPagePdf = buildMinimalPdfBuffer([
      'Chapter 1 Company Policy Article 36 Overtime limit is 45 hours per month.',
      'Chapter 2 Annual Paid Leave 10 days granted after 6 months.',
    ]);
    const parsed = await parseDocumentBuffer('policy.pdf', multiPagePdf, { chunkSize: 400 });
    expect(parsed.fileFormat).toBe('pdf');
    expect(parsed.pageCount).toBe(2);
    expect(parsed.warningMessage).toBeNull();
    expect(parsed.chunks).toHaveLength(2);
    expect(parsed.chunks[0]?.pageNumber).toBe(1);
    expect(parsed.chunks[0]?.locator).toBe('p.1');
    expect(parsed.chunks[0]?.content).toContain('Article 36');
    expect(parsed.chunks[1]?.pageNumber).toBe(2);
    expect(parsed.chunks[1]?.locator).toBe('p.2');

    // Empty / scanned PDF warning
    const scannedPdf = buildMinimalPdfBuffer(['']);
    const scannedParsed = await parseDocumentBuffer('scan.pdf', scannedPdf);
    expect(scannedParsed.pageCount).toBe(1);
    expect(scannedParsed.chunks).toHaveLength(0);
    expect(scannedParsed.warningMessage).toContain('スキャン画像');
  });

  it('rejects unsupported file extensions cleanly', async () => {
    await expect(
      parseDocumentBuffer('sheet.xlsx', Buffer.from('binary'))
    ).rejects.toThrow('未対応のファイル形式');
  });
});

describe('RAG SQLite repository, vector serialization, and scope isolation', () => {
  it('round-trips Float32Array vectors via SQLite BLOB and computes cosine similarity', () => {
    const v1 = new Float32Array([0.6, 0.8, 0.0, -0.25]);
    const restored = blobToVector(vectorToBlob(v1));
    expect(restored.length).toBe(4);
    expect(cosineSimilarity(v1, restored)).toBeCloseTo(1.0, 5);
    expect(cosineSimilarity(new Float32Array([1, 0]), new Float32Array([0, 1]))).toBeCloseTo(0, 5);
  });

  it('filters global/character/session scopes and preserves global/character docs when chat history is cleared', async () => {
    const { ctx, close } = createTestContext();
    try {
      ctx.settingsService.updateSettings({ rag: { embeddingProvider: 'keyword_only' } });
      const repo = ctx.getRepository();
      const s1 = repo.createSession('char-a', '学習セッション1');
      const s2 = repo.createSession('char-b', '別キャラ');

      const docGlobal = await ingestDocumentBuffer(ctx, {
        fileName: 'company_rules.md',
        buffer: Buffer.from('# 全社規程\n残業上限は第36条により月45時間。', 'utf-8'),
        scope: 'global',
      });
      const docCharA = await ingestDocumentBuffer(ctx, {
        fileName: 'secret_sauce.txt',
        buffer: Buffer.from('秘伝のタレは醤油とみりんを2対1で熟成する。', 'utf-8'),
        scope: 'character',
        characterId: 'char-a',
      });
      const docSession1 = await ingestDocumentBuffer(ctx, {
        fileName: 'calculus_ch3.md',
        buffer: Buffer.from('# 第3章 微分\n連鎖律 d/dx f(g(x)) = f\'(g(x))g\'(x)', 'utf-8'),
        scope: 'session',
        sessionId: s1.id,
      });

      const ragRepo = ctx.getRagRepository();
      const visibleForCharAS1 = ragRepo.listApplicableDocuments({
        characterId: 'char-a',
        sessionId: s1.id,
        includeDisabled: false,
      });
      expect(visibleForCharAS1.map((d) => d.id).sort()).toEqual(
        [docGlobal.id, docCharA.id, docSession1.id].sort()
      );

      const visibleForCharBS2 = ragRepo.listApplicableDocuments({
        characterId: 'char-b',
        sessionId: s2.id,
        includeDisabled: false,
      });
      expect(visibleForCharBS2.map((d) => d.id)).toEqual([docGlobal.id]);

      // Clearing all chat history removes session-scoped docs via FK cascade,
      // but keeps global & character knowledge intact!
      repo.clearAllHistory();
      const remaining = ragRepo.listAllDocumentRecords();
      expect(remaining.map((d) => d.id).sort()).toEqual([docGlobal.id, docCharA.id].sort());

      // Deleting a document also removes stored original file from disk
      const storedPath = ragRepo.getDocumentRecord(docCharA.id)!.storedPath;
      expect(fs.existsSync(storedPath)).toBe(true);
      expect(deleteStoredDocument(ctx, docCharA.id)).toBe(true);
      expect(fs.existsSync(storedPath)).toBe(false);
    } finally {
      close();
    }
  });
});

describe('RAG hybrid search, embeddings (local Ollama / cloud Gemini), fallback, and citations', () => {
  it('extracts meaningful Japanese legal & academic query terms', () => {
    const smeTerms = extractQueryTerms('残業時間の上限は第36条でどうなっていますか？');
    expect(smeTerms).toContain('第36条');
    expect(smeTerms).toContain('残業時間');
    expect(smeTerms).toContain('上限');

    const studyTerms = extractQueryTerms('微分の連鎖律とベイズの定理を教えて');
    expect(studyTerms).toContain('微分');
    expect(studyTerms).toContain('連鎖律');
    expect(studyTerms).toContain('ベイズ');
  });

  it('auto-injects full text for small documents and switches to hybrid search for larger corpora', async () => {
    const { ctx, close } = createTestContext();
    try {
      ctx.settingsService.updateSettings({
        rag: {
          enabled: true,
          embeddingProvider: 'keyword_only',
          fullTextThresholdChars: 500,
        },
      });

      // Small handout (<= 500 chars) -> fulltext mode
      await ingestDocumentBuffer(ctx, {
        fileName: 'handout.md',
        buffer: Buffer.from('# 今日のプリント\n光合成は葉緑体で行われ、二酸化炭素と水からグルコースを作る。', 'utf-8'),
        scope: 'global',
      });

      const fullRes = await retrieveRagContext(ctx, {
        query: 'プリント全体を要約して確認問題を3問作って',
        characterId: 'sample-kanna',
      });
      expect(fullRes.mode).toBe('fulltext');
      expect(fullRes.hits).toHaveLength(1);
      expect(fullRes.promptBlock).toContain('[ref:1]');
      expect(fullRes.promptBlock).toContain('光合成');

      // Add larger manual so totalChars > 500 -> keyword search mode
      const padding = '一般的な案内事項です。詳細は各部署の担当者まで確認してください。\n'.repeat(20);
      await ingestDocumentBuffer(ctx, {
        fileName: 'work_rules.md',
        buffer: Buffer.from(
          `# 総則\n${padding}\n## 残業と第36条\n時間外労働は原則として月45時間・年360時間を上限とします。\n\n## 慶弔休暇\n結婚休暇は5日間付与されます。\n${padding}`,
          'utf-8'
        ),
        scope: 'global',
      });

      const kwRes = await retrieveRagContext(ctx, {
        query: '残業の上限は第36条で何時間ですか？',
        characterId: 'sample-kanna',
      });
      expect(kwRes.mode).toBe('keyword');
      expect(kwRes.hits.length).toBeGreaterThan(0);
      expect(kwRes.hits[0]?.documentTitle).toBe('work_rules');
      expect(kwRes.hits[0]?.locator).toContain('残業と第36条');
      expect(kwRes.hits[0]?.snippet).toContain('月45時間');
    } finally {
      close();
    }
  });

  it('runs hybrid vector + keyword retrieval with Ollama local embedding and supports Gemini cloud fallback', async () => {
    const { ctx, close } = createTestContext({ geminiKey: 'test-gemini-key' });
    try {
      ctx.settingsService.updateSettings({
        rag: {
          enabled: true,
          embeddingProvider: 'ollama',
          fallbackToCloudOnError: false,
          fullTextThresholdChars: 0, // force search
          ollama: {
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: 'bge-m3',
          },
        },
      });

      expect(normalizeOllamaHost('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434');

      // Mock Ollama /api/embed returning semantic vectors
      const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(String(init.body)) : {};

        if (url.endsWith('/api/embed')) {
          const texts: string[] = Array.isArray(body.input) ? body.input : [body.input];
          const embeddings = texts.map((t) => {
            if (t.includes('秘伝') || t.includes('調味料') || t.includes('タレ')) {
              return [0.95, 0.05, 0.0];
            }
            if (t.includes('休暇') || t.includes('休み')) {
              return [0.05, 0.95, 0.0];
            }
            return [0.0, 0.05, 0.95];
          });
          return new Response(JSON.stringify({ embeddings }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (url.includes(':batchEmbedContents')) {
          const reqs = body.requests as Array<{ content: { parts: Array<{ text: string }> } }>;
          const embeddings = reqs.map(() => ({ values: [0.5, 0.5, 0.0] }));
          return new Response(JSON.stringify({ embeddings }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        return new Response('Not Found', { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const doc = await ingestDocumentBuffer(ctx, {
        fileName: 'knowhow.md',
        buffer: Buffer.from(
          '# 秘伝のタレ\n特製ダレは熟成醤油と本みりんを低温でじっくり煮詰めます。\n\n# 休暇制度\n年次有給休暇は申請システムから提出します。',
          'utf-8'
        ),
        scope: 'global',
      });

      expect(doc.embeddingProvider).toBe('ollama');
      expect(doc.embeddingModel).toBe('bge-m3');
      expect(doc.embeddingDim).toBe(3);

      // Semantic paraphrase query ("調味料の作り方") has no exact keyword overlap with "秘伝のタレ" except via vector similarity
      const vecHit = await retrieveRagContext(ctx, {
        query: '調味料の作り方を教えて',
        characterId: 'sample-kanna',
      });
      expect(vecHit.mode).toBe('vector');
      expect(vecHit.hits[0]?.locator).toContain('秘伝のタレ');

      // Direct query matching both vector & keyword -> hybrid mode!
      const hybridHit = await retrieveRagContext(ctx, {
        query: '秘伝のタレの煮詰め方',
        characterId: 'sample-kanna',
      });
      expect(hybridHit.mode).toBe('hybrid');
      expect(hybridHit.hits[0]?.locator).toContain('秘伝のタレ');

      // Test cloud fallback (Ollama fails -> Gemini Embedding succeeds during reindexAll)
      ctx.settingsService.updateSettings({
        rag: {
          embeddingProvider: 'ollama',
          fallbackToCloudOnError: true,
        },
      });
      fetchMock.mockImplementation(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('127.0.0.1:11434')) {
          throw new Error('fetch failed: ECONNREFUSED');
        }
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const reqs = body.requests as unknown[];
        return new Response(
          JSON.stringify({ embeddings: reqs.map(() => ({ values: [0.3, 0.4, 0.5] })) }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const reindexRes = await reindexAllDocuments(ctx);
      expect(reindexRes.ok).toBe(true);
      expect(reindexRes.succeeded).toBe(1);
      const updatedDoc = ctx.getRagRepository().getDocumentRecord(doc.id);
      expect(updatedDoc?.embeddingProvider).toBe('gemini');
      expect(updatedDoc?.warningMessage).toContain('Gemini Embedding');
    } finally {
      close();
    }
  });

  it('enforces strict mode prompt guidance when no matching chunks exist', async () => {
    const { ctx, close } = createTestContext();
    try {
      ctx.settingsService.updateSettings({
        rag: {
          enabled: true,
          embeddingProvider: 'keyword_only',
          strictMode: true,
          fullTextThresholdChars: 0,
        },
      });

      await ingestDocumentBuffer(ctx, {
        fileName: 'rules.txt',
        buffer: Buffer.from('就業時間は午前9時から午後6時までとする。', 'utf-8'),
        scope: 'global',
      });

      const res = await retrieveRagContext(ctx, {
        query: '宇宙ロケットの軌道計算式を教えて',
        characterId: 'sample-kanna',
      });
      expect(res.hits).toHaveLength(0);
      expect(res.promptBlock).toContain('厳格モード');
      expect(res.promptBlock).toContain('該当する記載が見当たりません');
    } finally {
      close();
    }
  });

  it('strips [ref:N] from display/TTS text while separating avatar tags and marking cited references', () => {
    const raw =
      '[action:explaining][emotion:smile]残業時間の上限は原則月45時間です[ref:1]。詳細は就業規則を確認してください[ref:2]。';
    const parsed = parseCompleteText(raw);

    // TTS sentences & clean display text must NOT contain [ref:1] or [action:...]
    expect(parsed.cleanText).toBe(
      '残業時間の上限は原則月45時間です。詳細は就業規則を確認してください。'
    );
    expect(parsed.sentences).toEqual([
      '残業時間の上限は原則月45時間です。',
      '詳細は就業規則を確認してください。',
    ]);

    const retrieved = [
      {
        refIndex: 1,
        documentId: 'd1',
        documentTitle: '就業規則',
        fileName: 'rules.pdf',
        fileFormat: 'pdf' as const,
        locator: 'p.12',
        snippet: '第36条 時間外労働は月45時間を上限とする。',
        score: 0.92,
        retrievalMode: 'hybrid' as const,
        cited: false,
      },
      {
        refIndex: 2,
        documentId: 'd2',
        documentTitle: '労務FAQ',
        fileName: 'faq.md',
        fileFormat: 'markdown' as const,
        locator: '残業申請',
        snippet: '事前承認が必要です。',
        score: 0.78,
        retrievalMode: 'hybrid' as const,
        cited: false,
      },
      {
        refIndex: 3,
        documentId: 'd3',
        documentTitle: '別資料',
        fileName: 'other.txt',
        fileFormat: 'text' as const,
        locator: 'L1-L5',
        snippet: '関連薄',
        score: 0.31,
        retrievalMode: 'hybrid' as const,
        cited: false,
      },
    ];

    const { avatarTags, citations } = splitAvatarTagsAndFinalizeCitations(parsed.tags, retrieved);
    expect(avatarTags).toEqual(['action:explaining', 'emotion:smile']);
    expect(citations.map((c) => [c.refIndex, c.cited])).toEqual([
      [1, true],
      [2, true],
      [3, false],
    ]);

    // Verify Markdown & HTML exports include citations cleanly
    const md = formatHistoryAsMarkdown({
      exportedAt: '2026-12-28T00:00:00.000Z',
      scope: 'session',
      sessions: [
        { id: 's1', characterId: 'c1', title: '規程相談', createdAt: 1000, updatedAt: 2000 },
      ],
      messages: [
        {
          id: 'm1',
          sessionId: 's1',
          role: 'assistant',
          content: parsed.cleanText,
          rawContent: raw,
          provider: 'ollama',
          model: 'qwen4:35b-a3b',
          metadata: { tags: avatarTags, citations },
          createdAt: 2000,
        },
      ],
      memories: [],
      characterNames: { c1: 'AIカンナ' },
    });
    expect(md).toContain('**参照資料:**');
    expect(md).toContain('就業規則');
    expect(md).toContain('p.12');

    const html = formatHistoryAsHtml({
      exportedAt: '2026-12-28T00:00:00.000Z',
      scope: 'session',
      sessions: [
        { id: 's1', characterId: 'c1', title: '規程相談', createdAt: 1000, updatedAt: 2000 },
      ],
      messages: [
        {
          id: 'm1',
          sessionId: 's1',
          role: 'assistant',
          content: parsed.cleanText,
          rawContent: raw,
          provider: 'ollama',
          model: 'qwen4:35b-a3b',
          metadata: { tags: avatarTags, citations },
          createdAt: 2000,
        },
      ],
      memories: [],
      characterNames: { c1: 'AIカンナ' },
    });
    expect(html).toContain('msg-citations');
    expect(html).toContain('就業規則');
  });

  it('handles Ollama legacy /api/embeddings fallback and Gemini API key validation', async () => {
    const ollama = new OllamaEmbeddingProvider({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'bge-m3',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/api/embed')) {
          return new Response('not found', { status: 404 });
        }
        if (url.endsWith('/api/embeddings')) {
          return new Response(JSON.stringify({ embedding: [0.1, 0.2, 0.3] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('err', { status: 500 });
      })
    );

    const vecs = await ollama.embedTexts(['テスト']);
    expect(vecs).toHaveLength(1);
    expect(vecs[0]?.length).toBe(3);

    const gemini = new GeminiEmbeddingProvider({ apiKey: '', model: 'gemini-embedding-001' });
    await expect(gemini.embedTexts(['test'])).rejects.toThrow('Gemini APIキーが未設定');
  });
});
