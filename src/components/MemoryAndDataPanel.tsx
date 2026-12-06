'use client';

import {
  Brain,
  Database,
  Download,
  FileCode2,
  FileText,
  Film,
  Loader2,
  PlugZap,
  Plus,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type {
  AppSettings,
  ConnectionTestResult,
  HistoryExportFormat,
  MemorySummary,
} from '../../shared/types';
import { useUiStore } from '../store/useUiStore';

interface MemoryAndDataPanelProps {
  form: AppSettings;
  onChangeForm: (next: AppSettings) => void;
}

export function MemoryAndDataPanel({ form, onChangeForm }: MemoryAndDataPanelProps) {
  const addToast = useUiStore((s) => s.addToast);

  const [memories, setMemories] = useState<MemorySummary[]>([]);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryImportance, setNewMemoryImportance] = useState(3);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const [testingLipSync, setTestingLipSync] = useState(false);
  const [lipSyncTestResult, setLipSyncTestResult] = useState<ConnectionTestResult | null>(null);

  const loadMemories = useCallback(async () => {
    const api = window.desktopAPI;
    if (!api || !form.activeCharacterId) return;
    const list = await api.memory.list(form.activeCharacterId);
    setMemories(list);
  }, [form.activeCharacterId]);

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

  const handleAddMemory = async () => {
    const api = window.desktopAPI;
    const clean = newMemoryText.trim();
    if (!api || !clean) return;
    await api.memory.add(form.activeCharacterId, clean, newMemoryImportance);
    setNewMemoryText('');
    await loadMemories();
    addToast({ kind: 'success', title: '長期記憶を追加しました' });
  };

  const handleDeleteMemory = async (id: string) => {
    const api = window.desktopAPI;
    if (!api) return;
    await api.memory.delete(id);
    await loadMemories();
  };

  const handleExportHistory = async (format: HistoryExportFormat) => {
    const api = window.desktopAPI;
    if (!api) return;
    const res = await api.sessions.exportAllHistory(format);
    if (res.ok && res.outputPath) {
      const label =
        format === 'markdown' ? 'Markdown' : format === 'html' ? 'HTML レポート' : 'JSON';
      addToast({
        kind: 'success',
        title: `会話履歴を ${label} 形式でエクスポートしました`,
        description: res.outputPath,
      });
    } else if (!res.canceled) {
      addToast({
        kind: 'error',
        title: 'エクスポートに失敗しました',
        description: res.message,
      });
    }
  };

  const handleClearAllHistory = async () => {
    const api = window.desktopAPI;
    if (!api) return;
    if (!confirmClearAll) {
      setConfirmClearAll(true);
      return;
    }
    await api.sessions.clearAllHistory();
    setConfirmClearAll(false);
    setMemories([]);
    addToast({ kind: 'info', title: 'すべての会話履歴と長期記憶を削除しました' });
  };

  const handleTestLipSync = async () => {
    const api = window.desktopAPI;
    if (!api) return;
    setTestingLipSync(true);
    setLipSyncTestResult(null);
    try {
      const res = await api.lipsync.testConnection(form.avatar.realtimeLipSync.endpointUrl);
      setLipSyncTestResult(res);
    } finally {
      setTestingLipSync(false);
    }
  };

  const memoryCfg = form.llm.memory ?? {
    enabled: true,
    autoSummarizeEveryMessages: 8,
    maxInjectedSummaries: 8,
  };

  return (
    <>
      {/* Long-Term Memory (SQLite Auto-Summarization) */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Brain className="h-4 w-4 text-fuchsia-400" />
              SQLite 長期記憶（自動要約＆プロンプト注入）
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              会話から重要な事実や好みを自動要約して `memory_summaries` テーブルに保存し、次回以降の応答へ自動注入します。
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={memoryCfg.enabled}
              onChange={(e) =>
                onChangeForm({
                  ...form,
                  llm: {
                    ...form.llm,
                    memory: { ...memoryCfg, enabled: e.target.checked },
                  },
                })
              }
              className="rounded border-slate-700 bg-slate-950 text-fuchsia-500"
            />
            長期記憶を有効化
          </label>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">自動要約トリガー間隔（メッセージ数）</span>
            <input
              type="number"
              min={4}
              max={40}
              step={2}
              value={memoryCfg.autoSummarizeEveryMessages}
              onChange={(e) =>
                onChangeForm({
                  ...form,
                  llm: {
                    ...form.llm,
                    memory: {
                      ...memoryCfg,
                      autoSummarizeEveryMessages: Number(e.target.value) || 8,
                    },
                  },
                })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">プロンプト注入件数上限</span>
            <input
              type="number"
              min={1}
              max={30}
              value={memoryCfg.maxInjectedSummaries}
              onChange={(e) =>
                onChangeForm({
                  ...form,
                  llm: {
                    ...form.llm,
                    memory: {
                      ...memoryCfg,
                      maxInjectedSummaries: Number(e.target.value) || 8,
                    },
                  },
                })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
            />
          </label>
        </div>

        {/* Manual Memory Addition & List */}
        <div className="mt-4 space-y-2 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3.5">
          <p className="text-[11px] font-medium text-slate-300">
            現在のキャラクター ({form.activeCharacterId}) の長期記憶 ({memories.length} 件)
          </p>

          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={newMemoryText}
              onChange={(e) => setNewMemoryText(e.target.value)}
              placeholder="手動で記憶を追加（例: ユーザーは朝にコーヒーを飲むのが好き）"
              className="min-w-[200px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
            />
            <select
              value={newMemoryImportance}
              onChange={(e) => setNewMemoryImportance(Number(e.target.value))}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200"
            >
              <option value={5}>重要度 5</option>
              <option value={4}>重要度 4</option>
              <option value={3}>重要度 3</option>
              <option value={2}>重要度 2</option>
              <option value={1}>重要度 1</option>
            </select>
            <button
              type="button"
              disabled={!newMemoryText.trim()}
              onClick={() => void handleAddMemory()}
              className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-fuchsia-500 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              追加
            </button>
          </div>

          {memories.length === 0 ? (
            <p className="py-2 text-[11px] text-slate-500">
              まだ長期記憶は保存されていません。会話を進めると自動要約されます。
            </p>
          ) : (
            <div className="max-h-48 space-y-1.5 overflow-y-auto pt-1">
              {memories.map((mem) => (
                <div
                  key={mem.id}
                  className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="mr-2 rounded bg-fuchsia-500/20 px-1.5 py-0.5 text-[10px] text-fuchsia-200">
                      重要度 {mem.importance}
                    </span>
                    <span className="text-slate-200">{mem.summaryText}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteMemory(mem.id)}
                    className="shrink-0 rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                    title="この記憶を削除"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* External Real-Time Lip-Sync Hook (MuseTalk etc.) */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Film className="h-4 w-4 text-amber-400" />
              外部リアルタイムリップシンク API 連携（任意オプション・MuseTalk 等）
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              実写系アバター等で外部リップシンクサーバー（MuseTalk / Wav2Lip 互換 HTTP API）を接続する場合に有効化します。
            </p>
          </div>
          <button
            type="button"
            disabled={testingLipSync}
            onClick={() => void handleTestLipSync()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
          >
            {testingLipSync ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PlugZap className="h-3.5 w-3.5" />
            )}
            接続テスト
          </button>
        </div>

        {lipSyncTestResult && (
          <div
            className={`mt-3 rounded-xl border px-3.5 py-2 text-xs ${
              lipSyncTestResult.ok
                ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                : 'border-rose-500/40 bg-rose-950/60 text-rose-200'
            }`}
          >
            {lipSyncTestResult.message} ({lipSyncTestResult.latencyMs}ms)
          </div>
        )}

        <div className="mt-4 space-y-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={form.avatar.realtimeLipSync.enabled}
              onChange={(e) =>
                onChangeForm({
                  ...form,
                  avatar: {
                    ...form.avatar,
                    realtimeLipSync: {
                      ...form.avatar.realtimeLipSync,
                      enabled: e.target.checked,
                    },
                  },
                })
              }
              className="rounded border-slate-700 bg-slate-950 text-amber-500"
            />
            外部リアルタイムリップシンクを有効にする（接続失敗時は通常ループ動画へ自動フォールバック）
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-400">
              リップシンク API エンドポイント URL（multipart POST: `audio` + `source_video`/`source_image`）
            </span>
            <input
              type="text"
              value={form.avatar.realtimeLipSync.endpointUrl ?? ''}
              placeholder="例: http://127.0.0.1:8090/v1/lipsync"
              onChange={(e) =>
                onChangeForm({
                  ...form,
                  avatar: {
                    ...form.avatar,
                    realtimeLipSync: {
                      ...form.avatar.realtimeLipSync,
                      endpointUrl: e.target.value,
                    },
                  },
                })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
            />
          </label>
        </div>
      </section>

      {/* History Export / Clear All (Section 3.1.3) */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Database className="h-4 w-4 text-sky-400" />
          会話履歴のエクスポート・削除
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          SQLite に保存された全セッション・メッセージ・長期記憶を分かりやすくまとめて出力（Markdown / HTML レポート）または JSON バックアップ・初期化できます。
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleExportHistory('markdown')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-500/20 px-3.5 py-2 text-xs font-medium text-sky-100 transition hover:bg-sky-500/30"
          >
            <FileText className="h-3.5 w-3.5" />
            Markdown (.md) でまとめて出力
          </button>

          <button
            type="button"
            onClick={() => void handleExportHistory('html')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-100 transition hover:bg-emerald-500/25"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            HTML レポート (.html) で出力
          </button>

          <button
            type="button"
            onClick={() => void handleExportHistory('json')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            JSON バックアップ (.json)
          </button>

          <button
            type="button"
            onClick={() => void handleClearAllHistory()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition ${
              confirmClearAll
                ? 'border-rose-500 bg-rose-600 text-white hover:bg-rose-500'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {confirmClearAll ? '本当によろしいですか？（もう一度クリックで全削除）' : '全会話履歴を削除'}
          </button>
          {confirmClearAll && (
            <button
              type="button"
              onClick={() => setConfirmClearAll(false)}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              キャンセル
            </button>
          )}
        </div>
      </section>
    </>
  );
}
