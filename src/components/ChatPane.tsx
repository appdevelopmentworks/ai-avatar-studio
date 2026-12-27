'use client';

import {
  BookOpen,
  Download,
  FileCode2,
  FileText,
  Loader2,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { HistoryExportFormat, Message, RagCitation } from '../../shared/types';

export type VoiceInputMode = 'text' | 'ptt' | 'vad';

interface ChatPaneProps {
  messages: Message[];
  streamingText: string;
  isStreaming: boolean;
  isAiSpeaking: boolean;
  canRetry: boolean;
  characterName: string;
  providerLabel: string;
  inputMode: VoiceInputMode;
  isMicActive: boolean;
  isUserSpeaking: boolean;
  isTranscribing: boolean;
  isMicAutoMuted: boolean;
  onInputModeChange: (mode: VoiceInputMode) => void;
  onPttStart: () => void;
  onPttEnd: () => void;
  onSend: (text: string) => void;
  onAbort: () => void;
  onRetry: () => void;
  onClearHistory?: () => void;
  onExportHistory?: (format: HistoryExportFormat) => void;
  activeRagDocCount?: number;
  ragEnabled?: boolean;
  onOpenKnowledge?: () => void;
}

const CITATION_MODE_LABELS: Record<RagCitation['retrievalMode'], string> = {
  hybrid: 'ハイブリッド',
  vector: 'ベクトル',
  keyword: 'キーワード',
  fulltext: '全文参照',
};

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ChatPane({
  messages,
  streamingText,
  isStreaming,
  isAiSpeaking,
  canRetry,
  characterName,
  providerLabel,
  inputMode,
  isMicActive,
  isUserSpeaking,
  isTranscribing,
  isMicAutoMuted,
  onInputModeChange,
  onPttStart,
  onPttEnd,
  onSend,
  onAbort,
  onRetry,
  onClearHistory,
  onExportHistory,
  activeRagDocCount = 0,
  ragEnabled = false,
  onOpenKnowledge,
}: ChatPaneProps) {
  const [draft, setDraft] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [expandedCitationKey, setExpandedCitationKey] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingText, isStreaming]);

  useEffect(() => {
    if (messages.length === 0 || isStreaming) {
      setConfirmClear(false);
      setExportMenuOpen(false);
    }
  }, [messages.length, isStreaming]);

  const handleSubmit = () => {
    const trimmed = draft.trim();
    if (!trimmed || isStreaming) return;
    onSend(trimmed);
    setDraft('');
  };

  const micStatusText = isTranscribing
    ? '文字起こし中...'
    : inputMode === 'vad'
      ? isMicAutoMuted
        ? 'AI発話中（自動ミュート）'
        : isUserSpeaking
          ? '発話を検知中...'
          : isMicActive
            ? 'ハンズフリー待機中 (VAD)'
            : 'VAD 起動中...'
      : inputMode === 'ptt'
        ? isUserSpeaking
          ? '録音中（離すと送信）'
          : 'ボタン長押しで録音 (PTT)'
        : 'テキスト入力モード';

  return (
    <aside className="flex h-full w-full flex-col border-l border-slate-800 bg-slate-950/95">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-100">チャット履歴</h2>
          <p className="truncate text-[11px] text-slate-400">
            {characterName} ・ {providerLabel}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {isAiSpeaking && (
            <button
              type="button"
              onClick={onAbort}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/50 bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-200 transition hover:bg-rose-500/25"
              title="発話・生成を割り込み停止"
            >
              <Square className="h-3 w-3 fill-current" />
              停止
            </button>
          )}
          {canRetry && !isStreaming && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              再試行
            </button>
          )}
          {onExportHistory && messages.length > 0 && !isStreaming && !confirmClear && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setExportMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/50 hover:bg-sky-500/10 hover:text-sky-200"
                title="この会話を分かりやすい形式（Markdown / HTML）で保存"
              >
                <Download className="h-3.5 w-3.5" />
                出力
              </button>
              {exportMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setExportMenuOpen(false)}
                    aria-hidden
                  />
                  <div className="absolute right-0 z-30 mt-1.5 w-48 rounded-xl border border-slate-700 bg-slate-900 p-1 shadow-2xl">
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        onExportHistory('markdown');
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-200 transition hover:bg-slate-800"
                    >
                      <FileText className="h-3.5 w-3.5 text-sky-400" />
                      Markdown (.md) で保存
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        onExportHistory('html');
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-200 transition hover:bg-slate-800"
                    >
                      <FileCode2 className="h-3.5 w-3.5 text-emerald-400" />
                      HTML レポート (.html)
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {onClearHistory && messages.length > 0 && !isStreaming && (
            confirmClear ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    onClearHistory();
                  }}
                  className="rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-rose-500"
                  title="この会話のメッセージをすべて削除します"
                >
                  削除確定
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 transition hover:bg-slate-800"
                >
                  中止
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-rose-500/50 hover:bg-rose-500/10 hover:text-rose-200"
                title="現在のチャット履歴をクリア（コンテキストをリセット）"
              >
                <Trash2 className="h-3.5 w-3.5" />
                履歴削除
              </button>
            )
          )}
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {messages.length === 0 && !isStreaming && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-slate-500">
            <Sparkles className="h-7 w-7 text-sky-500/70" />
            <p className="text-sm font-medium text-slate-300">話しかけてみましょう</p>
            <p className="max-w-[260px] text-xs leading-relaxed text-slate-500">
              テキスト入力・PTT録音・ハンズフリー(Silero VAD)のいずれでも対話できます。
            </p>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const tags = Array.from(new Set(msg.metadata?.tags ?? []));
          const citations = !isUser ? (msg.metadata?.citations ?? []) : [];
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                  isUser
                    ? 'rounded-br-sm bg-sky-600 text-white'
                    : 'rounded-bl-sm border border-slate-800 bg-slate-900 text-slate-100'
                }`}
              >
                <p className="whitespace-pre-wrap break-words">{msg.content}</p>

                {citations.length > 0 && (
                  <div className="mt-2.5 border-t border-slate-800/90 pt-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-300/90">
                        <BookOpen className="h-3 w-3" />
                        参照元:
                      </span>
                      {citations.map((c) => {
                        const key = `${msg.id}-${c.documentId}-${c.refIndex}`;
                        const isOpen = expandedCitationKey === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() =>
                              setExpandedCitationKey(isOpen ? null : key)
                            }
                            className={`inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] transition ${
                              c.cited
                                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                                : 'border-slate-700/80 bg-slate-950/70 text-slate-300 hover:border-slate-600'
                            }`}
                            title={`${c.documentTitle} (${c.locator}) — クリックで抜粋を表示`}
                          >
                            <FileText className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate max-w-[140px]">
                              {c.documentTitle}
                            </span>
                            <span className="shrink-0 font-mono opacity-80">
                              {c.locator}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {citations.map((c) => {
                      const key = `${msg.id}-${c.documentId}-${c.refIndex}`;
                      if (expandedCitationKey !== key) return null;
                      return (
                        <div
                          key={`${key}-detail`}
                          className="mt-2 rounded-lg border border-emerald-500/30 bg-slate-950/90 p-2.5 text-[11px]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-emerald-300">
                            <span className="font-semibold">
                              [ref:{c.refIndex}] {c.documentTitle} · {c.locator}
                            </span>
                            <span className="font-mono text-slate-400">
                              {CITATION_MODE_LABELS[c.retrievalMode]}
                              {c.retrievalMode !== 'fulltext'
                                ? ` · ${Math.round(c.score * 100)}%`
                                : ''}
                            </span>
                          </div>
                          <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-slate-300">
                            {c.snippet}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 px-1 text-[10px] text-slate-500">
                <span>{formatTime(msg.createdAt)}</span>
                {!isUser && msg.provider && (
                  <span>
                    {msg.provider}
                    {msg.model ? `/${msg.model}` : ''}
                  </span>
                )}
                {!isUser && typeof msg.metadata?.latencyMs === 'number' && (
                  <span>{msg.metadata.latencyMs}ms</span>
                )}
                {!isUser && msg.metadata?.aborted && (
                  <span className="text-amber-400">中断</span>
                )}
                {!isUser &&
                  tags.map((tag, index) => (
                    <span
                      key={`${msg.id}-${index}-${tag}`}
                      className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300"
                    >
                      {tag}
                    </span>
                  ))}
              </div>
            </div>
          );
        })}

        {isStreaming && (
          <div className="flex flex-col items-start">
            <div className="max-w-[88%] rounded-2xl rounded-bl-sm border border-sky-500/40 bg-slate-900 px-3.5 py-2.5 text-sm leading-relaxed text-slate-100">
              {streamingText ? (
                <p className="whitespace-pre-wrap break-words">
                  {streamingText}
                  <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse bg-sky-400 align-middle" />
                </p>
              ) : (
                <p className="flex items-center gap-2 text-xs text-slate-400">
                  <span className="h-2 w-2 animate-ping rounded-full bg-violet-400" />
                  思考中...
                </p>
              )}
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Voice Mode & Mic Status Bar */}
      <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 bg-slate-900/50 px-3 py-2">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'text', label: 'テキスト' },
              { id: 'ptt', label: 'PTT' },
              { id: 'vad', label: 'ハンズフリー' },
            ] as Array<{ id: VoiceInputMode; label: string }>
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => onInputModeChange(mode.id)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                inputMode === mode.id
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>

        <div className="flex min-w-0 items-center gap-2 text-[11px] text-slate-400">
          {onOpenKnowledge && (
            <button
              type="button"
              onClick={onOpenKnowledge}
              className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                ragEnabled && activeRagDocCount > 0
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                  : 'border-slate-700/80 bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
              title="参照資料 (RAG) を管理"
            >
              <BookOpen className="h-3 w-3" />
              資料 {activeRagDocCount}
            </button>
          )}
          <div className="flex min-w-0 items-center gap-1.5">
            {isTranscribing ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
            ) : inputMode === 'vad' ? (
              isMicAutoMuted ? (
                <MicOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              ) : (
                <Radio
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isUserSpeaking
                      ? 'animate-pulse text-rose-400'
                      : isMicActive
                        ? 'text-emerald-400'
                        : 'text-slate-500'
                  }`}
                />
              )
            ) : null}
            <span className="truncate">{micStatusText}</span>
          </div>
        </div>
      </div>

      {/* Input Area */}
      <div className="border-t border-slate-800 p-3">
        <div className="flex items-end gap-2 rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-2 focus-within:border-sky-500/80">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            rows={2}
            placeholder="メッセージを入力... (Enterで送信 / Shift+Enterで改行)"
            className="max-h-32 flex-1 resize-none bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />

          {inputMode === 'ptt' && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                onPttStart();
              }}
              onPointerUp={(e) => {
                e.preventDefault();
                onPttEnd();
              }}
              onPointerLeave={() => {
                if (isUserSpeaking) onPttEnd();
              }}
              disabled={isTranscribing}
              title="長押しして話す (Push-to-Talk)"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition ${
                isUserSpeaking
                  ? 'animate-pulse bg-rose-600 text-white'
                  : 'bg-emerald-600 text-white hover:bg-emerald-500'
              } disabled:opacity-40`}
            >
              <Mic className="h-4 w-4" />
            </button>
          )}

          {isStreaming || isAiSpeaking ? (
            <button
              type="button"
              onClick={onAbort}
              title="応答・発話を停止"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-600 text-white transition hover:bg-rose-500"
            >
              <Square className="h-4 w-4 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!draft.trim()}
              title="送信"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-600 text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
