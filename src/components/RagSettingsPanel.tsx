'use client';

import {
  BookOpen,
  Cloud,
  Cpu,
  Loader2,
  PlugZap,
  RefreshCw,
  Search,
  Server,
} from 'lucide-react';
import { useState } from 'react';
import type {
  AppSettings,
  ConnectionTestResult,
  EmbeddingProviderId,
} from '../../shared/types';
import { useUiStore } from '../store/useUiStore';

interface RagSettingsPanelProps {
  form: AppSettings;
  onChangeForm: (next: AppSettings) => void;
}

const EMBEDDING_PROVIDERS: ReadonlyArray<{
  id: EmbeddingProviderId;
  label: string;
  desc: string;
  badge: string;
}> = [
  {
    id: 'ollama',
    label: 'Ollama Embedding',
    desc: '完全ローカル・機密文書を社外送信せずベクトル化',
    badge: 'ローカル',
  },
  {
    id: 'gemini',
    label: 'Gemini Embedding',
    desc: 'GEMINI_API_KEY を利用・低スペックPCでも高速',
    badge: 'クラウド',
  },
  {
    id: 'openai_compatible',
    label: 'OpenAI 互換 API',
    desc: 'LM Studio / vLLM / OpenRouter 等の /embeddings',
    badge: 'カスタム',
  },
  {
    id: 'keyword_only',
    label: 'キーワード検索のみ',
    desc: 'SQLite FTS5 trigram のみ・Embedding モデル不要',
    badge: '超軽量',
  },
];

const OLLAMA_MODEL_SUGGESTIONS = ['bge-m3', 'nomic-embed-text', 'mxbai-embed-large'] as const;

export function RagSettingsPanel({ form, onChangeForm }: RagSettingsPanelProps) {
  const addToast = useUiStore((s) => s.addToast);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [reindexing, setReindexing] = useState(false);

  const rag = form.rag;

  const updateRag = (patch: Partial<AppSettings['rag']>) => {
    onChangeForm({
      ...form,
      rag: {
        ...rag,
        ...patch,
      },
    });
  };

  const handleTestEmbedding = async () => {
    const api = window.desktopAPI;
    if (!api) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.connection.testEmbedding(form);
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleReindexAll = async () => {
    const api = window.desktopAPI;
    if (!api) return;
    setReindexing(true);
    try {
      // Save current RAG settings first so reindex uses the newly configured model
      const updated = await api.settings.update({ rag: form.rag });
      onChangeForm(updated);
      const res = await api.rag.reindexAll();
      addToast({
        kind: res.ok ? 'success' : 'error',
        title:
          res.total === 0
            ? '再インデックス対象の資料がありません'
            : `全資料の再インデックス完了 (${res.succeeded}/${res.total}件)`,
        description:
          res.failed.length > 0
            ? res.failed.map((f) => `${f.title}: ${f.message}`).join(' / ')
            : undefined,
      });
    } finally {
      setReindexing(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <BookOpen className="h-4 w-4 text-emerald-400" />
            RAG（ドキュメント参照・ハイブリッド検索）
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            PDF / Markdown / テキストをローカル SQLite へ索引化し、ベクトル検索＋日本語キーワード検索で根拠付き回答を生成します。
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={rag.enabled}
            onChange={(e) => updateRag({ enabled: e.target.checked })}
            className="rounded border-slate-700 bg-slate-950 text-emerald-500"
          />
          RAG を有効化
        </label>
      </div>

      {/* Embedding Provider Selector */}
      <div className="mt-4">
        <p className="mb-2 text-[11px] font-medium text-slate-400">
          Embedding プロバイダー（ベクトル生成方式）
        </p>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {EMBEDDING_PROVIDERS.map((p) => {
            const active = rag.embeddingProvider === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  updateRag({ embeddingProvider: p.id });
                  setTestResult(null);
                }}
                className={`rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-emerald-500/70 bg-emerald-500/10'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                    {p.id === 'ollama' ? (
                      <Cpu className="h-3.5 w-3.5 text-emerald-400" />
                    ) : p.id === 'gemini' ? (
                      <Cloud className="h-3.5 w-3.5 text-sky-400" />
                    ) : p.id === 'openai_compatible' ? (
                      <Server className="h-3.5 w-3.5 text-violet-400" />
                    ) : (
                      <Search className="h-3.5 w-3.5 text-slate-400" />
                    )}
                    {p.label}
                  </span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-300">
                    {p.badge}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-400">{p.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Provider-specific Fields */}
      {rag.embeddingProvider === 'ollama' && (
        <div className="mt-4 grid gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Ollama ベース URL</span>
            <input
              type="text"
              value={rag.ollama.baseUrl}
              onChange={(e) =>
                updateRag({ ollama: { ...rag.ollama, baseUrl: e.target.value } })
              }
              placeholder="http://127.0.0.1:11434"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">
              Embedding モデル名（日本語推奨: bge-m3）
            </span>
            <input
              type="text"
              value={rag.ollama.model}
              onChange={(e) =>
                updateRag({ ollama: { ...rag.ollama, model: e.target.value } })
              }
              placeholder="bge-m3"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-1 pt-1">
              {OLLAMA_MODEL_SUGGESTIONS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => updateRag({ ollama: { ...rag.ollama, model: m } })}
                  className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 hover:border-emerald-500/60 hover:text-emerald-200"
                >
                  {m}
                </button>
              ))}
              <span className="text-[10px] text-slate-500">
                事前導入: <code className="text-slate-300">ollama pull {rag.ollama.model || 'bge-m3'}</code>
              </span>
            </div>
          </label>
        </div>
      )}

      {rag.embeddingProvider === 'gemini' && (
        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">
              Gemini Embedding モデル名（LLM設定の GEMINI_API_KEY を共通利用）
            </span>
            <input
              type="text"
              value={rag.gemini.model}
              onChange={(e) =>
                updateRag({ gemini: { ...rag.gemini, model: e.target.value } })
              }
              placeholder="gemini-embedding-001"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </label>
        </div>
      )}

      {rag.embeddingProvider === 'openai_compatible' && (
        <div className="mt-4 grid gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">エンドポイント Base URL</span>
            <input
              type="text"
              value={rag.openai_compatible.baseUrl}
              onChange={(e) =>
                updateRag({
                  openai_compatible: {
                    ...rag.openai_compatible,
                    baseUrl: e.target.value,
                  },
                })
              }
              placeholder="http://127.0.0.1:8000/v1"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">モデル名</span>
            <input
              type="text"
              value={rag.openai_compatible.model}
              onChange={(e) =>
                updateRag({
                  openai_compatible: {
                    ...rag.openai_compatible,
                    model: e.target.value,
                  },
                })
              }
              placeholder="text-embedding-3-small"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </label>
        </div>
      )}

      {/* Connection Test & Reindex Row */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={testing}
          onClick={() => void handleTestEmbedding()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
        >
          {testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <PlugZap className="h-3.5 w-3.5" />
          )}
          Embedding 接続テスト
        </button>

        <button
          type="button"
          disabled={reindexing}
          onClick={() => void handleReindexAll()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
          title="Embedding モデルやチャンク設定を変更したあと、登録済みの全資料を再計算します"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />
          現在の設定で全資料を再インデックス
        </button>
      </div>

      {testResult && (
        <div
          className={`mt-2.5 rounded-xl border px-3 py-2 text-xs ${
            testResult.ok
              ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950/35 text-rose-200'
          }`}
        >
          <p className="font-medium">
            {testResult.message} ({testResult.latencyMs}ms)
          </p>
          {testResult.details && (
            <p className="mt-0.5 text-[11px] opacity-80">{testResult.details}</p>
          )}
        </div>
      )}

      {/* Behavior Switches */}
      <div className="mt-4 space-y-2">
        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={rag.strictMode}
            onChange={(e) => updateRag({ strictMode: e.target.checked })}
            className="mt-0.5 rounded border-slate-700 bg-slate-950 text-amber-500"
          />
          <span>
            <strong className="block font-semibold text-slate-100">
              厳格モード（社内規則・法令リファレンス向け）
            </strong>
            <span className="text-[11px] text-slate-400">
              ON にすると、登録された資料に記載がない内容は推測で回答せず「登録資料には記載がありません」と答えるよう指示します。
            </span>
          </span>
        </label>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={rag.fallbackToCloudOnError}
            onChange={(e) => updateRag({ fallbackToCloudOnError: e.target.checked })}
            className="mt-0.5 rounded border-slate-700 bg-slate-950 text-sky-500"
          />
          <span>
            <strong className="block font-semibold text-slate-100">
              ローカル Embedding 失敗時にクラウド（Gemini Embedding）へ自動フォールバック
            </strong>
            <span className="text-[11px] text-slate-400">
              完全ローカル・社外秘文書のみを扱う場合は OFF 推奨（OFF 時はローカルのキーワード検索のみで継続します）。
            </span>
          </span>
        </label>
      </div>

      {/* Retrieval Tuning Parameters */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1">
          <span className="text-[11px] text-slate-400">参照チャンク上限 (Top-K)</span>
          <input
            type="number"
            min={1}
            max={15}
            value={rag.topK}
            onChange={(e) => updateRag({ topK: Number(e.target.value) || 5 })}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
          />
        </label>

        <label className="space-y-1">
          <span className="text-[11px] text-slate-400">チャンク文字数</span>
          <input
            type="number"
            min={200}
            max={2000}
            step={50}
            value={rag.chunkSize}
            onChange={(e) => updateRag({ chunkSize: Number(e.target.value) || 600 })}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
          />
        </label>

        <label className="space-y-1">
          <span className="text-[11px] text-slate-400">オーバーラップ文字数</span>
          <input
            type="number"
            min={0}
            max={500}
            step={20}
            value={rag.chunkOverlap}
            onChange={(e) => updateRag({ chunkOverlap: Number(e.target.value) || 100 })}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
          />
        </label>

        <label className="space-y-1">
          <span className="text-[11px] text-slate-400">小規模資料 全文参照上限</span>
          <input
            type="number"
            min={0}
            max={20000}
            step={500}
            value={rag.fullTextThresholdChars}
            onChange={(e) =>
              updateRag({ fullTextThresholdChars: Math.max(0, Number(e.target.value) || 0) })
            }
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
          />
        </label>
      </div>
    </section>
  );
}
