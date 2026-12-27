import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppSettings,
  EmbeddingProviderId,
  RagCitation,
  RagDocument,
  RagReindexResult,
  RagRetrievalMode,
  RagScope,
  RagSearchPreviewResult,
} from '../../../shared/types';
import type { ParsedTag } from '../../../src/lib/streamParser';
import {
  type InsertRagChunkInput,
  type RagChunkWithDoc,
  type RagDocumentRecord,
  toPublicRagDocument,
} from '../../db/ragRepository';
import type { MainAppContext } from '../../ipc/context';
import {
  cosineSimilarity,
  createEmbeddingProviderById,
  EmbeddingProviderError,
} from './embeddings';
import { detectSourceFormat, parseDocumentBuffer } from './parser';

export interface RagRetrievalOutput {
  mode: RagRetrievalMode;
  hits: RagCitation[];
  promptBlock: string;
  warning?: string;
}

const SINGLE_CHAR_STOP_KANJI = new Set([
  '何', '私', '僕', '俺', '君', '方', '事', '物', '人', '中', '上', '下',
  '前', '後', '今', '日', '年', '月', '時', '分', '秒', '間', '的', '等',
  '教', '知', '見', '聞', '思', '考', '言', '話', '書', '読', '行', '来',
]);

const ENGLISH_STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'her',
  'was', 'one', 'our', 'out', 'has', 'have', 'this', 'that', 'with', 'from',
  'what', 'when', 'where', 'which', 'how', 'why', 'about', 'please',
]);

export function extractQueryTerms(query: string): string[] {
  const normalized = query.normalize('NFKC').trim();
  if (!normalized) return [];

  const terms = new Set<string>();

  // 1. Extract alphanumeric/identifier tokens (e.g. "PDF", "36", "bge-m3", "OAuth2")
  for (const m of normalized.matchAll(/[A-Za-z0-9][A-Za-z0-9_.-]*/g)) {
    const token = m[0].toLowerCase();
    if (token.length >= 2 && !ENGLISH_STOP_WORDS.has(token)) {
      terms.add(token);
    }
  }

  // 2. Extract Katakana runs (2+ chars, e.g. "リモートワーク", "ベイズ")
  for (const m of normalized.matchAll(/[\u30A0-\u30FFー]{2,}/g)) {
    terms.add(m[0]);
  }

  // 3. Extract Kanji + legal/numeric sequences (e.g. "就業規則", "第36条", "有給休暇", "微分")
  for (const m of normalized.matchAll(/[\u4E00-\u9FFF\u3400-\u4DBF0-9第条項号章節款]+/g)) {
    const token = m[0];
    if (token.length >= 2) {
      terms.add(token);
      // If a long compound kanji token (5+ chars) appears, also add 2-char/3-char overlapping sub-tokens
      // for partial recall without drowning out the full phrase.
      if (token.length >= 5 && token.length <= 14) {
        for (let i = 0; i <= token.length - 3; i += 2) {
          terms.add(token.slice(i, i + 3));
        }
      }
    } else if (token.length === 1 && !SINGLE_CHAR_STOP_KANJI.has(token) && !/^\d$/.test(token)) {
      terms.add(token);
    }
  }

  // 4. Fallback: if no CJK/Katakana/alnum terms extracted, split on whitespace & punctuation
  if (terms.size === 0) {
    for (const part of normalized.split(/[\s、。！？,.!?「」『』（）()]+/)) {
      const clean = part.trim();
      if (clean.length >= 2) {
        terms.add(clean);
      }
    }
  }

  return Array.from(terms).slice(0, 18);
}

function buildFtsTrigramQuery(terms: string[]): string {
  const trigramReady = terms
    .filter((t) => t.length >= 3)
    .map((t) => `"${t.replace(/"/g, '""')}"`);
  if (trigramReady.length === 0) return '';
  return trigramReady.slice(0, 10).join(' OR ');
}

function computeKeywordScores(
  query: string,
  terms: string[],
  chunks: RagChunkWithDoc[],
  ftsChunkRankMap: Map<string, number>
): Map<string, number> {
  const scores = new Map<string, number>();
  const normalizedQuery = query.normalize('NFKC').toLowerCase();

  for (const chunk of chunks) {
    const hay = `${chunk.sectionTitle ?? ''}\n${chunk.content}`.normalize('NFKC').toLowerCase();
    let score = 0;

    // Bonus for FTS5 trigram BM25 match
    const ftsRank = ftsChunkRankMap.get(chunk.id);
    if (ftsRank !== undefined) {
      score += 4.0 / (1 + ftsRank * 0.25);
    }

    // Exact full query substring match
    if (normalizedQuery.length >= 3 && hay.includes(normalizedQuery)) {
      score += 6.0;
    }

    // Individual term matches (crucial for 2-char Japanese nouns like 微分, 残業, 休暇)
    let matchedTerms = 0;
    for (const term of terms) {
      const tLower = term.toLowerCase();
      if (!tLower) continue;
      let idx = hay.indexOf(tLower);
      if (idx !== -1) {
        matchedTerms += 1;
        let occurrences = 0;
        while (idx !== -1 && occurrences < 6) {
          occurrences += 1;
          idx = hay.indexOf(tLower, idx + tLower.length);
        }
        // Longer terms carry more specificity
        const lengthWeight = Math.min(2.5, 0.8 + tLower.length * 0.25);
        score += lengthWeight * (1 + Math.log2(occurrences));

        // Extra boost if term hits section heading
        if (chunk.sectionTitle && chunk.sectionTitle.normalize('NFKC').toLowerCase().includes(tLower)) {
          score += 1.5;
        }
      }
    }

    // Coverage bonus when multiple distinct query terms match in the same chunk
    if (terms.length > 1 && matchedTerms > 1) {
      score *= 1 + (matchedTerms / terms.length) * 0.6;
    }

    if (score > 0) {
      scores.set(chunk.id, score);
    }
  }

  return scores;
}

function createExcerpt(content: string, maxLen = 280): string {
  const compact = content.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1)}…`;
}

export function getActiveEmbeddingModelName(settings: AppSettings): string | null {
  const provider = settings.rag.embeddingProvider;
  if (provider === 'keyword_only') return null;
  if (provider === 'ollama') return settings.rag.ollama.model.trim() || 'bge-m3';
  if (provider === 'gemini') {
    return settings.rag.gemini.model.trim().replace(/^models\//, '') || 'gemini-embedding-001';
  }
  return settings.rag.openai_compatible.model.trim() || 'text-embedding-3-small';
}

export function isDocumentEmbeddingOutdated(doc: RagDocument, settings: AppSettings): boolean {
  if (settings.rag.embeddingProvider === 'keyword_only') {
    return false;
  }
  if (doc.chunkCount === 0) return false;
  const expectedProvider = settings.rag.embeddingProvider;
  const expectedModel = getActiveEmbeddingModelName(settings);
  return doc.embeddingProvider !== expectedProvider || doc.embeddingModel !== expectedModel;
}

async function computeEmbeddingsWithFallback(
  ctx: MainAppContext,
  settings: AppSettings,
  texts: string[],
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY',
  signal?: AbortSignal
): Promise<{
  vectors: Float32Array[] | null;
  providerUsed: EmbeddingProviderId;
  modelUsed: string | null;
  warning?: string;
}> {
  const primaryId = settings.rag.embeddingProvider;
  if (primaryId === 'keyword_only' || texts.length === 0) {
    return {
      vectors: null,
      providerUsed: 'keyword_only',
      modelUsed: null,
    };
  }

  const primary = createEmbeddingProviderById(ctx, settings, primaryId);
  if (!primary) {
    return {
      vectors: null,
      providerUsed: 'keyword_only',
      modelUsed: null,
    };
  }

  try {
    const vectors = await primary.embedTexts(texts, { taskType, signal });
    return {
      vectors,
      providerUsed: primary.id,
      modelUsed: primary.model,
    };
  } catch (err) {
    const primaryErr =
      err instanceof EmbeddingProviderError
        ? err
        : new EmbeddingProviderError(
            'UNKNOWN',
            primaryId,
            err instanceof Error ? err.message : String(err)
          );

    // Optional cloud fallback (Ollama/OpenAI-compatible -> Gemini)
    if (
      settings.rag.fallbackToCloudOnError &&
      primaryId !== 'gemini' &&
      !signal?.aborted &&
      Boolean(ctx.secretStore.getSecret('GEMINI_API_KEY'))
    ) {
      try {
        const gemini = createEmbeddingProviderById(ctx, settings, 'gemini');
        if (gemini) {
          const vectors = await gemini.embedTexts(texts, { taskType, signal });
          return {
            vectors,
            providerUsed: 'gemini',
            modelUsed: gemini.model,
            warning: `${primaryId} Embedding に接続できなかったため Gemini Embedding へ自動フォールバックしました。`,
          };
        }
      } catch {
        // Fall through to keyword degradation
      }
    }

    return {
      vectors: null,
      providerUsed: 'keyword_only',
      modelUsed: null,
      warning: `${primaryErr.message}（キーワード検索のみで処理を継続しました）`,
    };
  }
}

export async function ingestDocumentBuffer(
  ctx: MainAppContext,
  input: {
    fileName: string;
    buffer: Buffer;
    scope: RagScope;
    characterId?: string | null;
    sessionId?: string | null;
    title?: string;
  }
): Promise<RagDocument> {
  const format = detectSourceFormat(input.fileName);
  if (!format) {
    throw new Error(
      `未対応のファイル形式です (${input.fileName})。PDF (.pdf) / Markdown (.md) / テキスト (.txt) を選択してください。`
    );
  }

  const ragRepo = ctx.getRagRepository();
  const settings = ctx.settingsService.getSettings();
  const docId = crypto.randomUUID();
  const ext = path.extname(input.fileName).toLowerCase() || (format === 'pdf' ? '.pdf' : format === 'markdown' ? '.md' : '.txt');
  const knowledgeDir = ctx.settingsService.getKnowledgeRootPath();
  const storedPath = path.join(knowledgeDir, `${docId}${ext}`);
  fs.writeFileSync(storedPath, input.buffer);

  const fileHash = crypto.createHash('sha256').update(input.buffer).digest('hex');
  const title = input.title?.trim() || path.basename(input.fileName, path.extname(input.fileName));

  ragRepo.createDocument({
    id: docId,
    title,
    fileName: input.fileName,
    fileFormat: format,
    storedPath,
    fileSize: input.buffer.byteLength,
    fileHash,
    scope: input.scope,
    characterId: input.scope === 'character' ? (input.characterId ?? settings.activeCharacterId) : null,
    sessionId: input.scope === 'session' ? (input.sessionId ?? null) : null,
    status: 'indexing',
  });

  try {
    return await indexStoredDocument(ctx, docId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const updated = ragRepo.updateDocumentIndexResult(docId, {
      status: 'error',
      chunkCount: 0,
      totalChars: 0,
      errorMessage: message,
    });
    return updated ? toPublicRagDocument(updated) : toPublicRagDocument(ragRepo.getDocumentRecord(docId)!);
  }
}

export async function ingestDocumentFromPath(
  ctx: MainAppContext,
  input: {
    filePath: string;
    scope: RagScope;
    characterId?: string | null;
    sessionId?: string | null;
  }
): Promise<RagDocument> {
  const resolved = path.resolve(input.filePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error(`ファイルが見つかりません: ${resolved}`);
  }
  const buffer = fs.readFileSync(resolved);
  const fileName = path.basename(resolved);
  return ingestDocumentBuffer(ctx, {
    fileName,
    buffer,
    scope: input.scope,
    characterId: input.characterId,
    sessionId: input.sessionId,
  });
}

export async function indexStoredDocument(
  ctx: MainAppContext,
  documentId: string
): Promise<RagDocument> {
  const ragRepo = ctx.getRagRepository();
  const settings = ctx.settingsService.getSettings();
  const record = ragRepo.getDocumentRecord(documentId);
  if (!record) {
    throw new Error('指定されたドキュメントが見つかりません。');
  }
  if (!fs.existsSync(record.storedPath)) {
    throw new Error('保存済みの原本ファイルが見つかりません。再登録してください。');
  }

  ragRepo.updateDocumentIndexResult(documentId, {
    status: 'indexing',
    chunkCount: record.chunkCount,
    totalChars: record.totalChars,
    pageCount: record.pageCount,
    embeddingProvider: record.embeddingProvider,
    embeddingModel: record.embeddingModel,
    embeddingDim: record.embeddingDim,
    errorMessage: null,
    warningMessage: null,
  });

  const buffer = fs.readFileSync(record.storedPath);
  const parsed = await parseDocumentBuffer(record.fileName, buffer, {
    chunkSize: settings.rag.chunkSize,
    chunkOverlap: settings.rag.chunkOverlap,
  });

  const warnings: string[] = [];
  if (parsed.warningMessage) {
    warnings.push(parsed.warningMessage);
  }

  let vectors: Float32Array[] | null = null;
  let providerUsed: EmbeddingProviderId = 'keyword_only';
  let modelUsed: string | null = null;
  let dimUsed: number | null = null;

  if (parsed.chunks.length > 0) {
    const textsToEmbed = parsed.chunks.map((c) =>
      c.sectionTitle ? `${record.title} / ${c.sectionTitle}\n${c.content}` : `${record.title}\n${c.content}`
    );
    const embedResult = await computeEmbeddingsWithFallback(
      ctx,
      settings,
      textsToEmbed,
      'RETRIEVAL_DOCUMENT'
    );
    vectors = embedResult.vectors;
    providerUsed = embedResult.providerUsed;
    modelUsed = embedResult.modelUsed;
    dimUsed = vectors && vectors[0] ? vectors[0].length : null;
    if (embedResult.warning) {
      warnings.push(embedResult.warning);
    }
  }

  const chunkInputs: InsertRagChunkInput[] = parsed.chunks.map((c, idx) => ({
    chunkIndex: c.chunkIndex,
    content: c.content,
    locator: c.locator,
    pageNumber: c.pageNumber,
    sectionTitle: c.sectionTitle,
    embedding: vectors ? (vectors[idx] ?? null) : null,
  }));

  ragRepo.replaceDocumentChunks(documentId, chunkInputs);

  const updated = ragRepo.updateDocumentIndexResult(documentId, {
    status: 'ready',
    chunkCount: chunkInputs.length,
    totalChars: parsed.totalChars,
    pageCount: parsed.pageCount,
    embeddingProvider: providerUsed,
    embeddingModel: modelUsed,
    embeddingDim: dimUsed,
    errorMessage: null,
    warningMessage: warnings.length > 0 ? warnings.join(' / ') : null,
  });

  return toPublicRagDocument(updated!);
}

export async function reindexAllDocuments(ctx: MainAppContext): Promise<RagReindexResult> {
  const ragRepo = ctx.getRagRepository();
  const docs = ragRepo.listAllDocumentRecords();
  let succeeded = 0;
  const failed: Array<{ documentId: string; title: string; message: string }> = [];

  for (const doc of docs) {
    try {
      await indexStoredDocument(ctx, doc.id);
      succeeded += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      ragRepo.updateDocumentIndexResult(doc.id, {
        status: 'error',
        chunkCount: doc.chunkCount,
        totalChars: doc.totalChars,
        pageCount: doc.pageCount,
        errorMessage: message,
      });
      failed.push({ documentId: doc.id, title: doc.title, message });
    }
  }

  return {
    ok: failed.length === 0,
    total: docs.length,
    succeeded,
    failed,
  };
}

export function deleteStoredDocument(ctx: MainAppContext, documentId: string): boolean {
  const { deleted, storedPath } = ctx.getRagRepository().deleteDocument(documentId);
  if (deleted && storedPath && fs.existsSync(storedPath)) {
    try {
      fs.rmSync(storedPath, { force: true });
    } catch {
      // Ignore disk unlink errors
    }
  }
  return deleted;
}

export function buildRagPromptBlock(
  hits: Array<{ citation: RagCitation; fullContent: string }>,
  options: {
    strictMode: boolean;
    activeDocumentCount: number;
    activeDocumentNames: string[];
  }
): string {
  if (options.activeDocumentCount === 0) {
    return '';
  }

  if (hits.length === 0) {
    if (!options.strictMode) {
      return '';
    }
    return `

---
## 参照資料（RAG ナレッジベース・厳格モード）
有効な登録資料（${options.activeDocumentNames.join('、')}）を検索しましたが、今回の質問に該当する記述は見つかりませんでした。
厳格モードが有効なため、資料に書かれていない内容を推測して回答せず、「登録されている資料には該当する記載が見当たりません」と明確に伝えてください。`;
  }

  const ruleText = options.strictMode
    ? '厳格モードが有効です。必ず以下の参照資料に記載された事実のみを根拠に回答してください。資料に記載がない事項は推測で補わず、「登録されている資料には記載が見当たりません」と明確に伝えてください。'
    : '以下の参照資料を最優先の根拠として回答してください。一般知識で補足する場合は、資料の記載と区別できるように説明してください。';

  const sections = hits.map(({ citation, fullContent }) => {
    return `[ref:${citation.refIndex}] 資料: ${citation.documentTitle} (${citation.fileName}) | 箇所: ${citation.locator}\n${fullContent}`;
  });

  return `

---
## 参照資料（RAG ナレッジベース）
${ruleText}

引用出力ルール:
1. 資料の内容を根拠にした文の末尾に \`[ref:番号]\`（例: \`[ref:1]\`）を付けてください。このタグはチャット欄の出典表示に使われ、音声読み上げからは自動で除外されます。
2. 会話の中で「就業規則の12ページによると〜」「〇〇の資料では〜」のように出典を分かりやすく伝えてください。

${sections.join('\n\n')}`;
}

export async function retrieveRagContext(
  ctx: MainAppContext,
  params: {
    query: string;
    characterId: string;
    sessionId?: string | null;
    signal?: AbortSignal;
    overrideSettings?: AppSettings;
  }
): Promise<RagRetrievalOutput> {
  const settings = params.overrideSettings ?? ctx.settingsService.getSettings();
  if (!settings.rag?.enabled) {
    return { mode: 'none', hits: [], promptBlock: '' };
  }

  const ragRepo = ctx.getRagRepository();
  const activeDocs: RagDocumentRecord[] = ragRepo.listApplicableDocuments({
    characterId: params.characterId,
    sessionId: params.sessionId,
    includeDisabled: false,
  });

  if (activeDocs.length === 0) {
    return { mode: 'none', hits: [], promptBlock: '' };
  }

  const docIds = activeDocs.map((d) => d.id);
  const allChunks = ragRepo.getChunksForDocuments(docIds);
  if (allChunks.length === 0) {
    return {
      mode: 'none',
      hits: [],
      promptBlock: buildRagPromptBlock([], {
        strictMode: settings.rag.strictMode,
        activeDocumentCount: activeDocs.length,
        activeDocumentNames: activeDocs.map((d) => d.title),
      }),
    };
  }

  // Small corpus auto full-text injection (great for 1-2 page handouts, summaries, quiz creation)
  const totalChars = activeDocs.reduce((acc, doc) => acc + doc.totalChars, 0);
  const fullTextLimit = Math.max(0, settings.rag.fullTextThresholdChars || 0);
  if (fullTextLimit > 0 && totalChars > 0 && totalChars <= fullTextLimit && allChunks.length <= 24) {
    const selected = allChunks.map((chunk, idx) => {
      const citation: RagCitation = {
        refIndex: idx + 1,
        documentId: chunk.documentId,
        documentTitle: chunk.documentTitle,
        fileName: chunk.fileName,
        fileFormat: chunk.fileFormat,
        locator: chunk.locator,
        snippet: createExcerpt(chunk.content),
        score: 1,
        retrievalMode: 'fulltext',
        cited: false,
      };
      return { citation, fullContent: chunk.content };
    });

    return {
      mode: 'fulltext',
      hits: selected.map((s) => s.citation),
      promptBlock: buildRagPromptBlock(selected, {
        strictMode: settings.rag.strictMode,
        activeDocumentCount: activeDocs.length,
        activeDocumentNames: activeDocs.map((d) => d.title),
      }),
    };
  }

  const topK = Math.max(1, Math.min(20, settings.rag.topK || 5));
  const minScore = Math.max(0, Math.min(0.95, settings.rag.minScore ?? 0.15));
  const terms = extractQueryTerms(params.query);
  const ftsQuery = buildFtsTrigramQuery(terms);

  // 1. Keyword Search (FTS5 trigram BM25 + Japanese short-term/coverage scorer)
  const ftsHits = ftsQuery ? ragRepo.searchChunksFts(ftsQuery, docIds, topK * 6) : [];
  const ftsRankMap = new Map<string, number>();
  ftsHits.forEach((h, index) => {
    ftsRankMap.set(h.chunkId, index);
  });

  const kwScoreMap = computeKeywordScores(params.query, terms, allChunks, ftsRankMap);
  const kwRanked = Array.from(kwScoreMap.entries()).sort((a, b) => b[1] - a[1]);
  const kwRankIndex = new Map<string, number>();
  kwRanked.forEach(([chunkId], idx) => kwRankIndex.set(chunkId, idx));
  const maxKwScore = kwRanked[0]?.[1] ?? 0;

  // 2. Vector Search (only on chunks indexed with matching embedding provider & model)
  const warnings: string[] = [];
  const vectorScoreMap = new Map<string, number>();
  let vectorUsed = false;

  const chunksWithEmbeddings = allChunks.filter((c) => c.embedding && c.embedding.length > 0);
  if (settings.rag.embeddingProvider !== 'keyword_only' && chunksWithEmbeddings.length > 0) {
    const queryEmbed = await computeEmbeddingsWithFallback(
      ctx,
      settings,
      [params.query],
      'RETRIEVAL_QUERY',
      params.signal
    );

    if (queryEmbed.warning) {
      warnings.push(queryEmbed.warning);
    }

    const queryVec = queryEmbed.vectors?.[0] ?? null;
    if (queryVec && queryVec.length > 0) {
      let comparableCount = 0;
      for (const chunk of chunksWithEmbeddings) {
        if (
          chunk.embedding &&
          chunk.embedding.length === queryVec.length &&
          chunk.embeddingProvider === queryEmbed.providerUsed &&
          chunk.embeddingModel === queryEmbed.modelUsed
        ) {
          comparableCount += 1;
          const sim = cosineSimilarity(queryVec, chunk.embedding);
          if (sim > 0) {
            vectorScoreMap.set(chunk.id, sim);
          }
        }
      }

      if (comparableCount > 0) {
        vectorUsed = true;
      } else {
        warnings.push(
          '現在の Embedding モデルと異なるモデルで作成された資料があります。設定または資料画面から「再インデックス」を実行するとベクトル検索精度が向上します。'
        );
      }
    }
  }

  const vecRanked = Array.from(vectorScoreMap.entries()).sort((a, b) => b[1] - a[1]);
  const vecRankIndex = new Map<string, number>();
  vecRanked.forEach(([chunkId], idx) => vecRankIndex.set(chunkId, idx));

  // 3. Fuse via Reciprocal Rank Fusion (RRF) + intuitive normalized relevance score
  const mode: Exclude<RagRetrievalMode, 'none'> =
    vectorUsed && kwRanked.length > 0
      ? 'hybrid'
      : vectorUsed
        ? 'vector'
        : 'keyword';

  const chunkById = new Map(allChunks.map((c) => [c.id, c]));
  const candidateIds = new Set<string>();
  for (const [id] of vecRanked.slice(0, topK * 4)) candidateIds.add(id);
  for (const [id] of kwRanked.slice(0, topK * 4)) candidateIds.add(id);

  const scoredCandidates: Array<{ chunk: RagChunkWithDoc; rrf: number; displayScore: number }> = [];
  const RRF_K = 60;

  for (const id of candidateIds) {
    const chunk = chunkById.get(id);
    if (!chunk) continue;

    const vRank = vecRankIndex.get(id);
    const kRank = kwRankIndex.get(id);
    const vRaw = vectorScoreMap.get(id) ?? 0;
    const kNorm = maxKwScore > 0 ? (kwScoreMap.get(id) ?? 0) / maxKwScore : 0;

    let rrf = 0;
    if (mode === 'hybrid') {
      if (vRank !== undefined) rrf += 0.65 / (RRF_K + vRank + 1);
      if (kRank !== undefined) rrf += 0.35 / (RRF_K + kRank + 1);
    } else if (mode === 'vector') {
      rrf = vRaw;
    } else {
      rrf = kwScoreMap.get(id) ?? 0;
    }

    const displayScore =
      mode === 'hybrid'
        ? Math.min(1, Math.max(vRaw, kNorm * 0.85, vRaw * 0.65 + kNorm * 0.35))
        : mode === 'vector'
          ? Math.max(0, Math.min(1, vRaw))
          : Math.max(0, Math.min(1, kNorm));

    if (displayScore >= minScore || (mode === 'keyword' && kRank !== undefined && kRank < topK)) {
      scoredCandidates.push({ chunk, rrf, displayScore });
    }
  }

  scoredCandidates.sort((a, b) => b.rrf - a.rrf);
  const topHits = scoredCandidates.slice(0, topK);

  const selected = topHits.map((item, idx) => {
    const citation: RagCitation = {
      refIndex: idx + 1,
      documentId: item.chunk.documentId,
      documentTitle: item.chunk.documentTitle,
      fileName: item.chunk.fileName,
      fileFormat: item.chunk.fileFormat,
      locator: item.chunk.locator,
      snippet: createExcerpt(item.chunk.content),
      score: Math.round(item.displayScore * 100) / 100,
      retrievalMode: mode,
      cited: false,
    };
    return { citation, fullContent: item.chunk.content };
  });

  return {
    mode: selected.length > 0 ? mode : 'none',
    hits: selected.map((s) => s.citation),
    promptBlock: buildRagPromptBlock(selected, {
      strictMode: settings.rag.strictMode,
      activeDocumentCount: activeDocs.length,
      activeDocumentNames: activeDocs.map((d) => d.title),
    }),
    warning: warnings.length > 0 ? warnings.join(' ') : undefined,
  };
}

export async function previewRagSearch(
  ctx: MainAppContext,
  params: {
    query: string;
    characterId: string;
    sessionId?: string | null;
  }
): Promise<RagSearchPreviewResult> {
  const result = await retrieveRagContext(ctx, {
    query: params.query,
    characterId: params.characterId,
    sessionId: params.sessionId,
  });
  return {
    mode: result.mode,
    hits: result.hits,
    warning: result.warning,
  };
}

export function splitAvatarTagsAndFinalizeCitations(
  parsedTags: ParsedTag[],
  retrievedCitations: RagCitation[]
): {
  avatarTags: string[];
  citations: RagCitation[];
} {
  const citedIndices = new Set<number>();
  const avatarTags: string[] = [];

  for (const tag of parsedTags) {
    if (tag.key === 'ref') {
      const idx = Number.parseInt(tag.value, 10);
      if (Number.isFinite(idx) && idx > 0) {
        citedIndices.add(idx);
      }
    } else {
      avatarTags.push(tag.full);
    }
  }

  if (retrievedCitations.length === 0) {
    return { avatarTags, citations: [] };
  }

  const marked = retrievedCitations.map((c) => ({
    ...c,
    cited: citedIndices.has(c.refIndex),
  }));

  marked.sort((a, b) => {
    if (a.cited !== b.cited) return a.cited ? -1 : 1;
    return a.refIndex - b.refIndex;
  });

  return { avatarTags, citations: marked };
}
