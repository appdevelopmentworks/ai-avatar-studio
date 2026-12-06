'use client';

import {
  CheckCircle2,
  Download,
  HardDrive,
  Loader2,
  Play,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  AppSettings,
  ManagedRuntimeAccelerator,
  ManagedRuntimeId,
  ManagedRuntimeLogEvent,
  ManagedRuntimeState,
} from '../../shared/types';
import { useUiStore } from '../store/useUiStore';

interface RuntimeManagerPanelProps {
  form: AppSettings;
  onChangeForm: (next: AppSettings) => void;
}

const RUNTIME_META: Record<
  ManagedRuntimeId,
  {
    title: string;
    subtitle: string;
    defaultAccHint: string;
    applyLabel: string;
  }
> = {
  faster_whisper: {
    title: 'Faster-Whisper (ローカル STT サーバー)',
    subtitle: '同梱の OpenAI互換 `/v1/audio/transcriptions` サーバーをユーザー環境へ任意インストールします。',
    defaultAccHint: 'CPU (int8) でも高速動作します',
    applyLabel: 'STTに適用',
  },
  irodori_tts: {
    title: 'Irodori-TTS-Server (ローカル TTS サーバー)',
    subtitle: 'Aratako/Irodori-TTS-Server を `uv` で隔離インストールし、アプリから起動・終了を一括管理します。',
    defaultAccHint: 'NVIDIA GPU (CUDA 12.8) 推奨',
    applyLabel: 'TTSに適用',
  },
};

function statusBadge(status: ManagedRuntimeState['status']) {
  switch (status) {
    case 'running':
      return { text: '起動中', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' };
    case 'starting':
      return { text: '起動中...', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' };
    case 'installing':
      return { text: 'インストール中...', cls: 'bg-amber-500/20 text-amber-200 border-amber-500/40' };
    case 'stopped':
      return { text: 'インストール済 (停止中)', cls: 'bg-slate-800 text-slate-300 border-slate-700' };
    case 'error':
      return { text: 'エラー', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' };
    default:
      return { text: '未インストール', cls: 'bg-slate-900 text-slate-500 border-slate-800' };
  }
}

export function RuntimeManagerPanel({ form, onChangeForm }: RuntimeManagerPanelProps) {
  const addToast = useUiStore((s) => s.addToast);

  const [states, setStates] = useState<Record<ManagedRuntimeId, ManagedRuntimeState> | null>(null);
  const [prereqs, setPrereqs] = useState<{ hasUv: boolean; hasGit: boolean; hasPython: boolean } | null>(
    null
  );
  const [logs, setLogs] = useState<Record<ManagedRuntimeId, string[]>>({
    faster_whisper: [],
    irodori_tts: [],
  });
  const [openLogs, setOpenLogs] = useState<Record<ManagedRuntimeId, boolean>>({
    faster_whisper: false,
    irodori_tts: false,
  });

  useEffect(() => {
    const api = window.desktopAPI;
    if (!api) return;

    void Promise.all([api.runtimes.getStates(), api.runtimes.checkPrerequisites()]).then(
      ([st, pr]) => {
        setStates(st);
        setPrereqs(pr);
      }
    );

    const unsubStatus = api.runtimes.onStatusChanged((nextState) => {
      setStates((prev) => (prev ? { ...prev, [nextState.id]: nextState } : prev));
    });

    const unsubLog = api.runtimes.onLog((ev: ManagedRuntimeLogEvent) => {
      setLogs((prev) => ({
        ...prev,
        [ev.id]: [...prev[ev.id].slice(-80), ev.line],
      }));
    });

    return () => {
      unsubStatus();
      unsubLog();
    };
  }, []);

  const handleInstall = async (id: ManagedRuntimeId) => {
    const api = window.desktopAPI;
    if (!api) return;

    setOpenLogs((prev) => ({ ...prev, [id]: true }));
    setLogs((prev) => ({ ...prev, [id]: [`[${id}] インストールを開始します...`] }));

    // Persist port/accelerator config first
    await api.settings.update({ runtimes: form.runtimes });
    const result = await api.runtimes.install(id, {
      accelerator: form.runtimes[id].accelerator,
    });
    setStates((prev) => (prev ? { ...prev, [id]: result } : prev));

    if (result.status === 'stopped') {
      addToast({
        kind: 'success',
        title: `${RUNTIME_META[id].title} のインストールが完了しました`,
        description: '「起動」ボタンでローカルサーバーを立ち上げられます。',
      });
    } else if (result.lastError) {
      addToast({
        kind: 'error',
        title: 'インストールに失敗しました',
        description: result.lastError,
      });
    }
  };

  const handleUninstall = async (id: ManagedRuntimeId) => {
    const api = window.desktopAPI;
    if (!api) return;
    const result = await api.runtimes.uninstall(id);
    setStates((prev) => (prev ? { ...prev, [id]: result } : prev));
    addToast({ kind: 'info', title: `${RUNTIME_META[id].title} をアンインストールしました` });
  };

  const handleStart = async (id: ManagedRuntimeId) => {
    const api = window.desktopAPI;
    if (!api) return;
    setOpenLogs((prev) => ({ ...prev, [id]: true }));
    await api.settings.update({ runtimes: form.runtimes });
    const result = await api.runtimes.start(id);
    setStates((prev) => (prev ? { ...prev, [id]: result } : prev));
  };

  const handleStop = async (id: ManagedRuntimeId) => {
    const api = window.desktopAPI;
    if (!api) return;
    const result = await api.runtimes.stop(id);
    setStates((prev) => (prev ? { ...prev, [id]: result } : prev));
  };

  const handleApplyToProvider = (id: ManagedRuntimeId) => {
    const port = form.runtimes[id].port;
    if (id === 'faster_whisper') {
      onChangeForm({
        ...form,
        stt: {
          ...form.stt,
          provider: 'faster_whisper_local',
          faster_whisper_local: {
            ...form.stt.faster_whisper_local,
            baseUrl: `http://127.0.0.1:${port}/v1`,
          },
        },
      });
      addToast({
        kind: 'info',
        title: 'Faster-Whisper の接続先を設定フォームへ反映しました',
        description: `URL: http://127.0.0.1:${port}/v1（「設定を保存」で確定）`,
      });
    } else {
      onChangeForm({
        ...form,
        tts: {
          ...form.tts,
          provider: 'irodori',
          irodori: {
            ...form.tts.irodori,
            baseUrl: `http://127.0.0.1:${port}/v1`,
          },
        },
      });
      addToast({
        kind: 'info',
        title: 'Irodori-TTS の接続先を設定フォームへ反映しました',
        description: `URL: http://127.0.0.1:${port}/v1（「設定を保存」で確定）`,
      });
    }
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <HardDrive className="h-4 w-4 text-indigo-400" />
            ローカル推論ランタイム管理（ユーザー任意インストール）
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Faster-Whisper (STT) と Irodori-TTS (TTS) を本アプリのデータフォルダ配下へ隔離インストールし、自動起動・終了を管理します。
          </p>
        </div>

        {prereqs && (
          <div className="flex items-center gap-1.5 text-[11px]">
            <span
              className={`rounded-full px-2 py-0.5 ${
                prereqs.hasUv ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              uv: {prereqs.hasUv ? 'OK' : '未検出'}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 ${
                prereqs.hasGit ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              git: {prereqs.hasGit ? 'OK' : '未検出'}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 ${
                prereqs.hasPython ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              Python: {prereqs.hasPython ? 'OK' : '未検出'}
            </span>
          </div>
        )}
      </div>

      <div className="mt-4 space-y-4">
        {(['faster_whisper', 'irodori_tts'] as ManagedRuntimeId[]).map((id) => {
          const meta = RUNTIME_META[id];
          const st = states?.[id];
          const cfg = form.runtimes[id];
          const badge = statusBadge(st?.status ?? 'not_installed');
          const isBusy = st?.status === 'installing' || st?.status === 'starting';
          const isRunning = st?.status === 'running';
          const isInstalled = Boolean(st?.installed);

          return (
            <div
              key={id}
              className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-semibold text-slate-100">{meta.title}</h3>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}
                    >
                      {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                      {isRunning && <CheckCircle2 className="h-3 w-3" />}
                      {badge.text}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">{meta.subtitle}</p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {!isInstalled ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleInstall(id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      インストール
                    </button>
                  ) : (
                    <>
                      {isRunning || st?.status === 'starting' ? (
                        <button
                          type="button"
                          onClick={() => void handleStop(id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-rose-500"
                        >
                          <Square className="h-3 w-3 fill-current" />
                          停止
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleStart(id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-500 disabled:opacity-50"
                        >
                          <Play className="h-3.5 w-3.5" />
                          起動
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleApplyToProvider(id)}
                        className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-xs text-sky-200 transition hover:bg-sky-500/20"
                      >
                        {meta.applyLabel}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleInstall(id)}
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
                      >
                        再インストール
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUninstall(id)}
                        title="アンインストール"
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">
                    実行バックエンド ({meta.defaultAccHint})
                  </span>
                  <select
                    value={cfg.accelerator}
                    onChange={(e) =>
                      onChangeForm({
                        ...form,
                        runtimes: {
                          ...form.runtimes,
                          [id]: {
                            ...cfg,
                            accelerator: e.target.value as ManagedRuntimeAccelerator,
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-100"
                  >
                    <option value="cpu">CPU</option>
                    <option value="cuda">NVIDIA GPU (CUDA)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">ローカルポート</span>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={cfg.port}
                    onChange={(e) =>
                      onChangeForm({
                        ...form,
                        runtimes: {
                          ...form.runtimes,
                          [id]: {
                            ...cfg,
                            port: Number(e.target.value) || cfg.port,
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-100"
                  />
                </label>

                <label className="flex cursor-pointer items-center gap-2 pt-5 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={cfg.autoStart}
                    onChange={(e) =>
                      onChangeForm({
                        ...form,
                        runtimes: {
                          ...form.runtimes,
                          [id]: {
                            ...cfg,
                            autoStart: e.target.checked,
                          },
                        },
                      })
                    }
                    className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                  />
                  アプリ起動時に自動起動
                </label>
              </div>

              {st?.lastError && (
                <p className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-1.5 text-[11px] text-rose-200">
                  {st.lastError}
                </p>
              )}

              <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
                <span className="truncate font-mono">保存先: {st?.installDir ?? '...'}</span>
                <button
                  type="button"
                  onClick={() => setOpenLogs((prev) => ({ ...prev, [id]: !prev[id] }))}
                  className="inline-flex shrink-0 items-center gap-1 text-slate-400 hover:text-slate-200"
                >
                  <Terminal className="h-3 w-3" />
                  {openLogs[id] ? 'ログを隠す' : `ログを表示 (${logs[id].length})`}
                </button>
              </div>

              {openLogs[id] && (
                <pre className="mt-2 max-h-44 overflow-auto rounded-lg border border-slate-800 bg-black/70 p-2.5 font-mono text-[10px] leading-relaxed text-slate-300">
                  {logs[id].length > 0 ? logs[id].join('\n') : 'ログはまだありません。'}
                </pre>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
