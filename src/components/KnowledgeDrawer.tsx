'use client';

import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppSettings,
  RagChunkPreview,
  RagDocument,
  RagScope,
  RagSearchPreviewResult,
} from '../../shared/types';
import { useUiStore } from '../store/useUiStore';

interface KnowledgeDrawerProps {
  open: boolean;
  characterId: string;
  characterName: string;
  sessionId: string | null;
  settings: AppSettings | null;
  onSettingsUpdated: (next: AppSettings) => void;
  onDocumentsChanged: () => void;
  onClose: () => void;
}

const SCOPE_LABELS: Record<RagScope, string> = {
  global: '全キャラ共通',
  character: 'このキャラ専用',
  session: 'この会話のみ',
};

const FORMAT_BADGE: Record<string, string> = {
  pdf: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
  markdown: 'border-sky-500/40 bg-sky-500/15 text-sky-200',
  text: 'border-slate-600/60 bg-slate-800 text-slate-200',
};

const RETRIEVAL_MODE_LABELS: Record<string, string> = {
  hybrid: 'ハイブリッド検索',
  vector: 'ベクトル検索',
  keyword: 'キーワード検索',
  fulltext: '小規模資料・全文参照',
  none: '該当なし',
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getExpectedEmbeddingModel(settings: AppSettings | null): string | null {
  if (!settings || settings.rag.embeddingProvider === 'keyword_only') return null;
  if (settings.rag.embeddingProvider === 'ollama') {
    return settings.rag.ollama.model.trim() || 'bge-m3';
  }
  if (settings.rag.embeddingProvider === 'gemini') {
    return settings.rag.gemini.model.trim().replace(/^models\//, '') || 'gemini-embedding-001';
  }
  return settings.rag.openai_compatible.model.trim() || 'text-embedding-3-small';
}

function isDocOutdated(doc: RagDocument, settings: AppSettings | null): boolean {
  if (!settings || settings.rag.embeddingProvider === 'keyword_only') return false;
  if (doc.chunkCount === 0) return false;
  const expectedModel = getExpectedEmbeddingModel(settings);
  return (
    doc.embeddingProvider !== settings.rag.embeddingProvider ||
    doc.embeddingModel !== expectedModel
  );
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return window.btoa(binary);
}

export function KnowledgeDrawer({
  open,
  characterId,
  characterName,
  sessionId,
  settings,
  onSettingsUpdated,
  onDocumentsChanged,
  onClose,
}: KnowledgeDrawerProps) {
  const addToast = useUiStore((s) => s.addToast);

  const [documents, setDocuments] = useState<RagDocument[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [reindexingId, setReindexingId] = useState<string | null>(null);
  const [reindexingAll, setReindexingAll] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [uploadScope, setUploadScope] = useState<RagScope>('character');
  const [viewMode, setViewMode] = useState<'applicable' | 'all'>('applicable');

  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [chunksByDocId, setChunksByDocId] = useState<Record<string, RagChunkPreview[]>>({});
  const [loadingChunksId, setLoadingChunksId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<RagSearchPreviewResult | null>(null);

  const loadDocuments = useCallback(async () => {
    const api = window.desktopAPI;
    if (!api) return;
    setLoading(true);
    try {
      const list =
        viewMode === 'applicable'
          ? await api.rag.listDocuments({
              characterId,
              sessionId: sessionId ?? undefined,
              includeDisabled: true,
            })
          : await api.rag.listDocuments({ includeDisabled: true });
      setDocuments(list);
    } finally {
      setLoading(false);
    }
  }, [characterId, sessionId, viewMode]);

  useEffect(() => {
    if (open) {
      void loadDocuments();
    }
  }, [open, loadDocuments]);

  const outdatedCount = useMemo(
    () => documents.filter((doc) => isDocOutdated(doc, settings)).length,
    [documents, settings]
  );

  const enabledApplicableCount = useMemo(
    () => documents.filter((d) => d.enabled && d.status === 'ready').length,
    [documents]
  );

  if (!open) return null;

  const ragEnabled = settings?.rag?.enabled ?? true;
  const strictMode = settings?.rag?.strictMode ?? false;

  const handleToggleSetting = async (patch: { enabled?: boolean; strictMode?: boolean }) => {
    const api = window.desktopAPI;
    if (!api) return;
    const updated = await api.settings.update({ rag: patch });
    onSettingsUpdated(updated);
    onDocumentsChanged();
  };

  const reportAddResult = (added: RagDocument[], errors: Array<{ fileName: string; message: string }>) => {
    if (added.length > 0) {
      const totalChunks = added.reduce((sum, d) => sum + d.chunkCount, 0);
      const warnings = added.filter((d) => d.warningMessage);
      addToast({
        kind: warnings.length > 0 ? 'info' : 'success',
        title: `${added.length} 件の資料を取り込みました（計 ${totalChunks} チャンク）`,
        description:
          warnings.length > 0
            ? warnings[0]?.warningMessage ?? undefined
            : added.map((d) => d.fileName).join(', '),
      });
    }
    if (errors.length > 0) {
      addToast({
        kind: 'error',
        title: `${errors.length} 件の資料取り込みに失敗しました`,
        description: errors.map((e) => `${e.fileName}: ${e.message}`).join(' / '),
      });
    }
  };

  const handlePickAdd = async () => {
    const api = window.desktopAPI;
    if (!api) return;
    setUploading(true);
    try {
      const effectiveScope: RagScope =
        uploadScope === 'session' && !sessionId ? 'character' : uploadScope;
      const res = await api.rag.pickAndAddDocuments({
        scope: effectiveScope,
        characterId,
        sessionId,
      });
      if (!res.canceled) {
        reportAddResult(res.added, res.errors);
        await loadDocuments();
        onDocumentsChanged();
      }
    } finally {
      setUploading(false);
    }
  };

  const handleDropFiles = async (fileList: FileList) => {
    const api = window.desktopAPI;
    if (!api || fileList.length === 0) return;

    const files = Array.from(fileList);
    const effectiveScope: RagScope =
      uploadScope === 'session' && !sessionId ? 'character' : uploadScope;

    setUploading(true);
    try {
      const nativePaths: string[] = [];
      const fallbackFiles: File[] = [];

      for (const file of files) {
        const nativePath = api.rag.getPathForDroppedFile(file);
        if (nativePath) {
          nativePaths.push(nativePath);
        } else {
          fallbackFiles.push(file);
        }
      }

      const addedAll: RagDocument[] = [];
      const errorsAll: Array<{ fileName: string; message: string }> = [];

      if (nativePaths.length > 0) {
        const res = await api.rag.addDocumentsFromPaths({
          filePaths: nativePaths,
          scope: effectiveScope,
          characterId,
          sessionId,
        });
        addedAll.push(...res.added);
        errorsAll.push(...res.errors);
      }

      if (fallbackFiles.length > 0) {
        const encoded = await Promise.all(
          fallbackFiles.map(async (f) => ({
            fileName: f.name,
            base64: await fileToBase64(f),
          }))
        );
        const res = await api.rag.addDocumentsFromBuffers({
          files: encoded,
          scope: effectiveScope,
          characterId,
          sessionId,
        });
        addedAll.push(...res.added);
        errorsAll.push(...res.errors);
      }

      reportAddResult(addedAll, errorsAll);
      await loadDocuments();
      onDocumentsChanged();
    } finally {
      setUploading(false);
    }
  };

  const handleToggleEnabled = async (doc: RagDocument) => {
    const api = window.desktopAPI;
    if (!api) return;
    await api.rag.updateDocument(doc.id, { enabled: !doc.enabled });
    await loadDocuments();
    onDocumentsChanged();
  };

  const handleScopeChange = async (doc: RagDocument, nextScope: RagScope) => {
    const api = window.desktopAPI;
    if (!api) return;
    await api.rag.updateDocument(doc.id, {
      scope: nextScope,
      characterId: nextScope === 'character' ? characterId : null,
      sessionId: nextScope === 'session' ? sessionId : null,
    });
    await loadDocuments();
    onDocumentsChanged();
  };

  const handleDelete = async (doc: RagDocument) => {
    const api = window.desktopAPI;
    if (!api) return;
    await api.rag.deleteDocument(doc.id);
    if (expandedDocId === doc.id) setExpandedDocId(null);
    await loadDocuments();
    onDocumentsChanged();
    addToast({ kind: 'info', title: `「${doc.title}」を削除しました` });
  };

  const handleReindexOne = async (doc: RagDocument) => {
    const api = window.desktopAPI;
    if (!api) return;
    setReindexingId(doc.id);
    try {
      const updated = await api.rag.reindexDocument(doc.id);
      await loadDocuments();
      onDocumentsChanged();
      if (updated) {
        addToast({
          kind: updated.warningMessage ? 'info' : 'success',
          title: `「${updated.title}」を再インデックスしました`,
          description: updated.warningMessage ?? `${updated.chunkCount} チャンク作成`,
        });
      }
    } finally {
      setReindexingId(null);
    }
  };

  const handleReindexAll = async () => {
    const api = window.desktopAPI;
    if (!api) return;
    setReindexingAll(true);
    try {
      const res = await api.rag.reindexAll();
      await loadDocuments();
      onDocumentsChanged();
      addToast({
        kind: res.ok ? 'success' : 'error',
        title: `一括再インデックス完了 (${res.succeeded}/${res.total}件)`,
        description:
          res.failed.length > 0
            ? res.failed.map((f) => `${f.title}: ${f.message}`).join(' / ')
            : undefined,
      });
    } finally {
      setReindexingAll(false);
    }
  };

  const handleToggleChunksPreview = async (docId: string) => {
    if (expandedDocId === docId) {
      setExpandedDocId(null);
      return;
    }
    setExpandedDocId(docId);
    if (chunksByDocId[docId]) return;
    const api = window.desktopAPI;
    if (!api) return;
    setLoadingChunksId(docId);
    try {
      const list = await api.rag.getDocumentChunks(docId, 30);
      setChunksByDocId((prev) => ({ ...prev, [docId]: list }));
    } finally {
      setLoadingChunksId(null);
    }
  };

  const handleTestSearch = async () => {
    const api = window.desktopAPI;
    const trimmed = searchQuery.trim();
    if (!api || !trimmed) {
      setSearchResult(null);
      return;
    }
    setSearching(true);
    try {
      const res = await api.rag.testSearch({
        query: trimmed,
        characterId,
        sessionId,
      });
      setSearchResult(res);
    } finally {
      setSearching(false);
    }
  };

  const providerSummary = settings
    ? settings.rag.embeddingProvider === 'ollama'
      ? `Ollama (${settings.rag.ollama.model})`
      : settings.rag.embeddingProvider === 'gemini'
        ? `Gemini (${settings.rag.gemini.model})`
        : settings.rag.embeddingProvider === 'openai_compatible'
          ? `OpenAI互換 (${settings.rag.openai_compatible.model})`
          : 'キーワード検索のみ'
    : '読み込み中...';

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden
      />
      <div className="relative z-10 flex h-full w-[480px] max-w-[94vw] flex-col border-l border-slate-800 bg-slate-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-100">ナレッジ資料 (RAG)</h2>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
              有効 {enabledApplicableCount} 件
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Link
              href="/settings"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 transition hover:bg-slate-800"
              title="Embedding プロバイダーや検索パラメータを設定"
            >
              <Settings className="h-3 w-3" />
              RAG設定
            </Link>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* RAG Quick Controls */}
        <div className="space-y-2 border-b border-slate-800 bg-slate-900/40 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2 text-slate-200">
              <input
                type="checkbox"
                checked={ragEnabled}
                onChange={(e) => void handleToggleSetting({ enabled: e.target.checked })}
                className="rounded border-slate-700 bg-slate-950 text-emerald-500"
              />
              <span className="font-medium">資料参照 (RAG) を有効化</span>
            </label>
            <span className="font-mono text-[10px] text-slate-400">{providerSummary}</span>
          </div>

          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-800/90 bg-slate-950/70 px-2.5 py-2 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={strictMode}
              onChange={(e) => void handleToggleSetting({ strictMode: e.target.checked })}
              className="mt-0.5 rounded border-slate-700 bg-slate-950 text-amber-500"
            />
            <span>
              <strong className="text-slate-100">厳格モード（社内規則・法令向け）:</strong>{' '}
              資料に記載がない事項は推測せず「記載がありません」と回答する
            </span>
          </label>
        </div>

        {/* Upload / Drag-and-Drop Area */}
        <div className="space-y-2.5 border-b border-slate-800 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">追加先の範囲:</span>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'global', label: '全キャラ共通' },
                  { id: 'character', label: `${characterName}専用` },
                  { id: 'session', label: 'この会話のみ' },
                ] as Array<{ id: RagScope; label: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={item.id === 'session' && !sessionId}
                  onClick={() => setUploadScope(item.id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition disabled:opacity-40 ${
                    uploadScope === item.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                void handleDropFiles(e.dataTransfer.files);
              }
            }}
            className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-3 py-4 text-center transition ${
              isDragging
                ? 'border-emerald-400 bg-emerald-500/10'
                : 'border-slate-700/80 bg-slate-900/40 hover:border-slate-600'
            }`}
          >
            {uploading ? (
              <div className="flex items-center gap-2 text-xs text-emerald-300">
                <Loader2 className="h-4 w-4 animate-spin" />
                テキスト抽出・インデックス作成中...
              </div>
            ) : (
              <>
                <p className="text-xs text-slate-300">
                  PDF / Markdown (.md) / テキスト (.txt) をドラッグ＆ドロップ
                </p>
                <button
                  type="button"
                  onClick={() => void handlePickAdd()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
                >
                  <Upload className="h-3.5 w-3.5" />
                  ファイルを選択して追加
                </button>
              </>
            )}
          </div>
        </div>

        {/* Scrollable Content: Search Test + Document List */}
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {/* Search Preview Tester */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleTestSearch();
              }}
              className="flex items-center gap-1.5"
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="検索テスト（例: 第36条 / 有給休暇 / 微分の公式）"
                className="flex-1 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResult(null);
                  }}
                  className="text-slate-500 hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="submit"
                disabled={searching || !searchQuery.trim()}
                className="rounded-md bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
              >
                {searching ? '検索中...' : '確認'}
              </button>
            </form>

            {searchResult && (
              <div className="mt-2.5 space-y-1.5 border-t border-slate-800 pt-2">
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>
                    方式: <strong className="text-emerald-300">{RETRIEVAL_MODE_LABELS[searchResult.mode] ?? searchResult.mode}</strong>
                  </span>
                  <span>ヒット: {searchResult.hits.length} 件</span>
                </div>
                {searchResult.warning && (
                  <p className="rounded bg-amber-950/50 px-2 py-1 text-[10px] text-amber-200">
                    {searchResult.warning}
                  </p>
                )}
                {searchResult.hits.map((hit) => (
                  <div
                    key={`${hit.documentId}-${hit.refIndex}`}
                    className="rounded-lg border border-slate-800 bg-slate-950/70 p-2 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2 text-emerald-300">
                      <span className="truncate font-semibold">
                        [ref:{hit.refIndex}] {hit.documentTitle} · {hit.locator}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-slate-400">
                        {Math.round(hit.score * 100)}%
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-3 text-slate-300">{hit.snippet}</p>
                  </div>
                ))}
                {searchResult.hits.length === 0 && (
                  <p className="py-2 text-center text-[11px] text-slate-500">
                    該当するチャンクは見つかりませんでした。
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Outdated Embedding Banner */}
          {outdatedCount > 0 && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-[11px] text-amber-200">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  {outdatedCount} 件の資料が現在の Embedding 設定と異なる状態です。
                </span>
              </div>
              <button
                type="button"
                disabled={reindexingAll}
                onClick={() => void handleReindexAll()}
                className="shrink-0 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-amber-500 disabled:opacity-50"
              >
                {reindexingAll ? '処理中...' : '一括再インデックス'}
              </button>
            </div>
          )}

          {/* View Filter + Actions */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setViewMode('applicable')}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  viewMode === 'applicable'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                この会話の対象
              </button>
              <button
                type="button"
                onClick={() => setViewMode('all')}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  viewMode === 'all'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                すべての資料
              </button>
            </div>

            {documents.length > 0 && (
              <button
                type="button"
                disabled={reindexingAll}
                onClick={() => void handleReindexAll()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${reindexingAll ? 'animate-spin' : ''}`} />
                全再インデックス
              </button>
            )}
          </div>

          {/* Document Cards */}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-xs text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              読み込み中...
            </div>
          ) : documents.length === 0 ? (
            <div className="rounded-xl border border-slate-800/80 bg-slate-900/30 px-4 py-8 text-center">
              <FileText className="mx-auto h-7 w-7 text-slate-600" />
              <p className="mt-2 text-xs font-medium text-slate-300">
                まだナレッジ資料が登録されていません
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                社内規則・ノウハウ文書・教科書 PDF・学習ノート (.md / .txt) を追加すると、
                アバターが根拠箇所を参照しながら回答します。
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {documents.map((doc) => {
                const outdated = isDocOutdated(doc, settings);
                const isExpanded = expandedDocId === doc.id;
                const chunks = chunksByDocId[doc.id] ?? [];

                return (
                  <div
                    key={doc.id}
                    className={`rounded-xl border p-3 transition ${
                      doc.enabled
                        ? 'border-slate-800 bg-slate-900/70'
                        : 'border-slate-800/50 bg-slate-900/25 opacity-65'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2">
                        <input
                          type="checkbox"
                          checked={doc.enabled}
                          onChange={() => void handleToggleEnabled(doc)}
                          className="mt-1 rounded border-slate-700 bg-slate-950 text-emerald-500"
                          title="この資料を検索対象に含める"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                                FORMAT_BADGE[doc.fileFormat] ?? FORMAT_BADGE.text
                              }`}
                            >
                              {doc.fileFormat === 'markdown' ? 'MD' : doc.fileFormat.toUpperCase()}
                            </span>
                            <p className="truncate text-xs font-semibold text-slate-100" title={doc.fileName}>
                              {doc.title}
                            </p>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-400">
                            <span>{formatFileSize(doc.fileSize)}</span>
                            {doc.pageCount ? <span>{doc.pageCount} ページ</span> : null}
                            <span>{doc.chunkCount} チャンク</span>
                            <span>{doc.totalChars.toLocaleString()} 文字</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={reindexingId === doc.id}
                          onClick={() => void handleReindexOne(doc)}
                          title="現在の設定で再インデックス"
                          className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-sky-300 disabled:opacity-40"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${reindexingId === doc.id ? 'animate-spin' : ''}`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(doc)}
                          title="資料を削除"
                          className="rounded p-1 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Metadata & Scope Row */}
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 pl-5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          value={doc.scope}
                          onChange={(e) => void handleScopeChange(doc, e.target.value as RagScope)}
                          className="rounded border border-slate-700/80 bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-200 focus:border-emerald-500 focus:outline-none"
                        >
                          <option value="global">{SCOPE_LABELS.global}</option>
                          <option value="character">{SCOPE_LABELS.character}</option>
                          <option value="session" disabled={!sessionId}>
                            {SCOPE_LABELS.session}
                          </option>
                        </select>

                        {doc.embeddingProvider && doc.embeddingProvider !== 'keyword_only' ? (
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                              outdated
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            {outdated ? '要再インデックス: ' : ''}
                            {doc.embeddingProvider}
                            {doc.embeddingModel ? `/${doc.embeddingModel}` : ''}
                          </span>
                        ) : (
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                            キーワード索引
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleToggleChunksPreview(doc.id)}
                        className="inline-flex items-center gap-0.5 text-[10px] text-sky-400 hover:text-sky-300"
                      >
                        抜粋プレビュー
                        {isExpanded ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    </div>

                    {doc.warningMessage && (
                      <div className="mt-2 ml-5 flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-950/30 px-2 py-1.5 text-[10px] text-amber-200">
                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                        <span>{doc.warningMessage}</span>
                      </div>
                    )}

                    {doc.errorMessage && (
                      <div className="mt-2 ml-5 rounded-lg border border-rose-500/30 bg-rose-950/40 px-2 py-1.5 text-[10px] text-rose-200">
                        エラー: {doc.errorMessage}
                      </div>
                    )}

                    {isExpanded && (
                      <div className="mt-2 ml-5 max-h-52 space-y-1.5 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/80 p-2">
                        {loadingChunksId === doc.id ? (
                          <p className="text-center text-[10px] text-slate-400">読み込み中...</p>
                        ) : chunks.length === 0 ? (
                          <p className="text-center text-[10px] text-slate-500">
                            チャンクがありません。
                          </p>
                        ) : (
                          chunks.map((chunk) => (
                            <div
                              key={chunk.id}
                              className="rounded border border-slate-800/80 bg-slate-900/60 p-2 text-[10px]"
                            >
                              <div className="flex items-center justify-between text-slate-400">
                                <span className="font-mono text-emerald-300">
                                  #{chunk.chunkIndex + 1} · {chunk.locator}
                                </span>
                                <span>{chunk.charCount}文字</span>
                              </div>
                              <p className="mt-1 whitespace-pre-wrap text-slate-300">
                                {chunk.content.slice(0, 260)}
                                {chunk.content.length > 260 ? '…' : ''}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
