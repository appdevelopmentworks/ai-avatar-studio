'use client';

import { MessageSquarePlus, Search, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { MessageSearchResult, Session } from '../../shared/types';

interface SessionDrawerProps {
  open: boolean;
  sessions: Session[];
  activeSessionId: string | null;
  searchQuery: string;
  searchResults: MessageSearchResult[];
  isSearching: boolean;
  filterByCharacter: boolean;
  onToggleFilterByCharacter: () => void;
  onClose: () => void;
  onCreateSession: () => void;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onSearch: (query: string) => void;
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleString('ja-JP', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SessionDrawer({
  open,
  sessions,
  activeSessionId,
  searchQuery,
  searchResults,
  isSearching,
  filterByCharacter,
  onToggleFilterByCharacter,
  onClose,
  onCreateSession,
  onSelectSession,
  onDeleteSession,
  onSearch,
}: SessionDrawerProps) {
  const [localQuery, setLocalQuery] = useState(searchQuery);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-40 flex">
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden
      />
      <div className="relative z-10 flex h-full w-80 max-w-[85vw] flex-col border-r border-slate-800 bg-slate-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-100">会話履歴 (SQLite)</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* New Session & Filter */}
        <div className="space-y-2.5 border-b border-slate-800 p-3">
          <button
            type="button"
            onClick={onCreateSession}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-sky-500"
          >
            <MessageSquarePlus className="h-4 w-4" />
            新しい会話を作成
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSearch(localQuery);
            }}
            className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5"
          >
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={localQuery}
              onChange={(e) => {
                const value = e.target.value;
                setLocalQuery(value);
                onSearch(value);
              }}
              placeholder="過去の発言を全文検索..."
              className="flex-1 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            {localQuery && (
              <button
                type="button"
                onClick={() => {
                  setLocalQuery('');
                  onSearch('');
                }}
                className="text-slate-500 hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-400">
            <input
              type="checkbox"
              checked={filterByCharacter}
              onChange={onToggleFilterByCharacter}
              className="rounded border-slate-700 bg-slate-900 text-sky-500"
            />
            現在のキャラクターのみ表示
          </label>
        </div>

        {/* Search Results or Session List */}
        <div className="flex-1 overflow-y-auto p-2">
          {localQuery.trim() ? (
            <div className="space-y-1.5">
              <p className="px-2 py-1 text-[11px] font-medium text-slate-400">
                {isSearching ? '検索中...' : `検索結果: ${searchResults.length} 件`}
              </p>
              {searchResults.map((hit) => (
                <button
                  key={hit.message.id}
                  type="button"
                  onClick={() => {
                    onSelectSession(hit.message.sessionId);
                    onClose();
                  }}
                  className="w-full rounded-lg border border-slate-800/80 bg-slate-900/70 p-2.5 text-left transition hover:border-sky-500/50 hover:bg-slate-900"
                >
                  <div className="flex items-center justify-between text-[11px] text-sky-400">
                    <span className="truncate font-medium">{hit.sessionTitle}</span>
                    <span className="shrink-0 text-slate-500">
                      {formatDate(hit.message.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-300">{hit.snippet}</p>
                </button>
              ))}
              {!isSearching && searchResults.length === 0 && (
                <p className="px-2 py-6 text-center text-xs text-slate-500">
                  一致するメッセージはありません。
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              {sessions.map((session) => {
                const isActive = session.id === activeSessionId;
                return (
                  <div
                    key={session.id}
                    className={`group flex items-center justify-between rounded-lg px-2.5 py-2 transition ${
                      isActive
                        ? 'bg-sky-500/15 text-sky-100 ring-1 ring-sky-500/40'
                        : 'text-slate-300 hover:bg-slate-900'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSession(session.id);
                        onClose();
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-xs font-medium">{session.title}</p>
                      <p className="mt-0.5 text-[10px] text-slate-500">
                        {formatDate(session.updatedAt)}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSession(session.id)}
                      title="セッションを削除"
                      className="ml-2 rounded p-1 text-slate-500 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-400 group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}

              {sessions.length === 0 && (
                <p className="px-2 py-6 text-center text-xs text-slate-500">
                  まだ会話セッションがありません。
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
