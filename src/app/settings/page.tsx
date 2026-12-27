'use client';

import {
  ArrowLeft,
  Check,
  Cloud,
  Cpu,
  FolderOpen,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Mic,
  Play,
  PlugZap,
  Save,
  ShieldCheck,
  Trash2,
  Volume2,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type {
  AppSettings,
  ConnectionTestResult,
  LLMProviderId,
  ProfilePresetId,
  SecretKeyName,
  SecretStatusMap,
  STTProviderId,
  TTSProviderId,
  VoicevoxSpeakerOption,
  WebSearchProviderId,
} from '../../../shared/types';
import { MemoryAndDataPanel } from '../../components/MemoryAndDataPanel';
import { RagSettingsPanel } from '../../components/RagSettingsPanel';
import { RuntimeManagerPanel } from '../../components/RuntimeManagerPanel';
import { ToastBanner } from '../../components/ToastBanner';
import { playBase64AudioOnce } from '../../lib/audioQueue';
import { useUiStore } from '../../store/useUiStore';

interface PresetDefinition {
  id: Exclude<ProfilePresetId, 'custom'>;
  title: string;
  subtitle: string;
  apply: (current: AppSettings) => AppSettings;
}

const PRESETS: readonly PresetDefinition[] = [
  {
    id: 'local',
    title: '完全ローカル',
    subtitle: 'Ollama + VOICEVOX / Irodori（オフライン・高プライバシー）',
    apply: (current) => ({
      ...current,
      activeProfilePreset: 'local',
      llm: {
        ...current.llm,
        provider: 'ollama',
        fallbackToCloudOnError: false,
      },
      tts: {
        ...current.tts,
        provider: current.tts.provider === 'irodori' ? 'irodori' : 'voicevox',
      },
      stt: {
        ...current.stt,
        provider: 'faster_whisper_local',
      },
      rag: {
        ...current.rag,
        embeddingProvider: 'ollama',
        fallbackToCloudOnError: false,
      },
    }),
  },
  {
    id: 'cloud',
    title: '完全クラウド',
    subtitle: 'Gemini API + Gemini TTS（低スペックPCでも軽快動作）',
    apply: (current) => ({
      ...current,
      activeProfilePreset: 'cloud',
      llm: {
        ...current.llm,
        provider: 'gemini',
        fallbackToCloudOnError: false,
      },
      tts: {
        ...current.tts,
        provider: 'gemini_tts',
      },
      stt: {
        ...current.stt,
        provider: 'gemini_audio',
      },
      rag: {
        ...current.rag,
        embeddingProvider: 'gemini',
        fallbackToCloudOnError: false,
      },
    }),
  },
  {
    id: 'hybrid',
    title: 'ハイブリッド',
    subtitle: 'Ollama優先＋エラー時クラウド自動フォールバック / Gemini TTS',
    apply: (current) => ({
      ...current,
      activeProfilePreset: 'hybrid',
      llm: {
        ...current.llm,
        provider: 'ollama',
        fallbackToCloudOnError: true,
      },
      tts: {
        ...current.tts,
        provider: 'gemini_tts',
      },
      stt: {
        ...current.stt,
        provider: 'gemini_audio',
      },
      rag: {
        ...current.rag,
        embeddingProvider: 'ollama',
        fallbackToCloudOnError: true,
      },
    }),
  },
] as const;

export default function SettingsPage() {
  const addToast = useUiStore((s) => s.addToast);
  const setGlobalSettings = useUiStore((s) => s.setSettings);
  const setGlobalSecretStatus = useUiStore((s) => s.setSecretStatus);

  const [form, setForm] = useState<AppSettings | null>(null);
  const [resolvedDataRoot, setResolvedDataRoot] = useState('');
  const [secretStatus, setSecretStatus] = useState<SecretStatusMap>({
    GEMINI_API_KEY: false,
    OPENROUTER_API_KEY: false,
    OPENAI_COMPATIBLE_API_KEY: false,
    TAVILY_API_KEY: false,
  });
  const [encryptionAvailable, setEncryptionAvailable] = useState(true);
  const [secretInputs, setSecretInputs] = useState<Record<SecretKeyName, string>>({
    GEMINI_API_KEY: '',
    OPENROUTER_API_KEY: '',
    OPENAI_COMPATIBLE_API_KEY: '',
    TAVILY_API_KEY: '',
  });
  const [saving, setSaving] = useState(false);

  const [testingLLM, setTestingLLM] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<ConnectionTestResult | null>(null);

  const [testingTTS, setTestingTTS] = useState(false);
  const [ttsTestResult, setTtsTestResult] = useState<ConnectionTestResult | null>(null);
  const [testingSTT, setTestingSTT] = useState(false);
  const [sttTestResult, setSttTestResult] = useState<ConnectionTestResult | null>(null);
  const [irodoriVoices, setIrodoriVoices] = useState<string[]>([]);
  const [loadingIrodoriVoices, setLoadingIrodoriVoices] = useState(false);
  const [uploadingIrodoriVoice, setUploadingIrodoriVoice] = useState(false);
  const [voicevoxSpeakers, setVoicevoxSpeakers] = useState<VoicevoxSpeakerOption[]>([]);
  const [loadingVoicevoxSpeakers, setLoadingVoicevoxSpeakers] = useState(false);

  useEffect(() => {
    const api = window.desktopAPI;
    if (!api) return;

    void (async () => {
      const [settings, dataRoot, secrets, encAvailable] = await Promise.all([
        api.settings.get(),
        api.settings.getResolvedDataRoot(),
        api.secrets.getStatus(),
        api.secrets.isEncryptionAvailable(),
      ]);
      setForm(settings);
      setResolvedDataRoot(dataRoot);
      setSecretStatus(secrets);
      setEncryptionAvailable(encAvailable);
    })();
  }, []);

  const handleApplyPreset = (preset: PresetDefinition) => {
    if (!form) return;
    const next = preset.apply(form);
    setForm(next);
    setLlmTestResult(null);
    setTtsTestResult(null);
    addToast({
      kind: 'info',
      title: `プリセット「${preset.title}」を適用しました`,
      description: '「設定を保存」を押すと確定します。',
    });
  };

  const handleSaveSettings = async () => {
    const api = window.desktopAPI;
    if (!api || !form) return;

    setSaving(true);
    try {
      const updated = await api.settings.update(form);
      const nextRoot = await api.settings.getResolvedDataRoot();
      setForm(updated);
      setResolvedDataRoot(nextRoot);
      setGlobalSettings(updated);
      addToast({
        kind: 'success',
        title: '設定を保存しました',
        description: `LLM: ${updated.llm.provider} / TTS: ${updated.tts.provider}`,
      });
    } catch (err) {
      addToast({
        kind: 'error',
        title: '設定の保存に失敗しました',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSecret = async (key: SecretKeyName, label: string) => {
    const api = window.desktopAPI;
    const raw = secretInputs[key].trim();
    if (!api || !raw) return;

    try {
      const nextStatus = await api.secrets.set(key, raw);
      setSecretStatus(nextStatus);
      setGlobalSecretStatus(nextStatus);
      setSecretInputs((prev) => ({ ...prev, [key]: '' }));
      addToast({
        kind: 'success',
        title: `${label} を暗号化保存しました`,
        description: 'OSネイティブ暗号化（safeStorage）で secrets.enc に保存されました。',
      });
    } catch (err) {
      addToast({
        kind: 'error',
        title: `${label} の保存に失敗しました`,
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleDeleteSecret = async (key: SecretKeyName, label: string) => {
    const api = window.desktopAPI;
    if (!api) return;
    const nextStatus = await api.secrets.delete(key);
    setSecretStatus(nextStatus);
    setGlobalSecretStatus(nextStatus);
    addToast({
      kind: 'info',
      title: `${label} を削除しました`,
    });
  };

  const handleTestLLM = async () => {
    const api = window.desktopAPI;
    if (!api || !form) return;
    setTestingLLM(true);
    setLlmTestResult(null);
    try {
      const result = await api.connection.testLLM(form);
      setLlmTestResult(result);
    } catch (err) {
      setLlmTestResult({
        ok: false,
        provider: form.llm.provider,
        latencyMs: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingLLM(false);
    }
  };

  const handleTestTTS = async () => {
    const api = window.desktopAPI;
    if (!api || !form) return;
    setTestingTTS(true);
    setTtsTestResult(null);
    try {
      const result = await api.connection.testTTS(form, form.activeCharacterId);
      setTtsTestResult(result);
      if (result.ok && result.sampleAudioBase64) {
        void playBase64AudioOnce(result.sampleAudioBase64, result.sampleMimeType || 'audio/wav').catch(
          (playErr) => {
            addToast({
              kind: 'error',
              title: 'テスト音声の再生に失敗しました',
              description: playErr instanceof Error ? playErr.message : String(playErr),
            });
          }
        );
      }
    } catch (err) {
      setTtsTestResult({
        ok: false,
        provider: form.tts.provider,
        latencyMs: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingTTS(false);
    }
  };

  const handleTestSTT = async () => {
    const api = window.desktopAPI;
    if (!api || !form) return;
    setTestingSTT(true);
    setSttTestResult(null);
    try {
      const result = await api.connection.testSTT(form);
      setSttTestResult(result);
    } catch (err) {
      setSttTestResult({
        ok: false,
        provider: form.stt.provider,
        latencyMs: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingSTT(false);
    }
  };

  const handleFetchIrodoriVoices = async () => {
    const api = window.desktopAPI;
    if (!api || !form) return;
    setLoadingIrodoriVoices(true);
    try {
      const voices = await api.tts.listIrodoriVoices(form.tts.irodori.baseUrl);
      setIrodoriVoices(voices);
      if (voices.length > 0) {
        if (!form.tts.irodori.voice.trim()) {
          setForm({
            ...form,
            tts: {
              ...form.tts,
              irodori: { ...form.tts.irodori, voice: voices[0]! },
            },
          });
        }
        addToast({
          kind: 'success',
          title: `Irodori ボイスを ${voices.length} 件取得しました`,
          description: voices.slice(0, 8).join(', '),
        });
      } else {
        addToast({
          kind: 'info',
          title: 'ボイス一覧を取得できませんでした',
          description: 'サーバーに登録済みのボイス名を直接入力してください。',
        });
      }
    } finally {
      setLoadingIrodoriVoices(false);
    }
  };

  const handlePickIrodoriReferenceAudio = async () => {
    const api = window.desktopAPI;
    if (!api || !form) return;
    const picked = await api.tts.pickIrodoriReferenceAudio();
    if (!picked) return;

    const nextForm: AppSettings = {
      ...form,
      tts: {
        ...form.tts,
        irodori: {
          ...form.tts.irodori,
          referenceAudioPath: picked,
        },
      },
    };
    setForm(nextForm);

    // Also try registering it immediately on the running Irodori-TTS-Server
    setUploadingIrodoriVoice(true);
    try {
      const uploadRes = await api.tts.uploadIrodoriVoice(
        nextForm.tts.irodori.baseUrl,
        picked,
        nextForm.tts.irodori.voice || 'kanna'
      );
      if (uploadRes.ok && uploadRes.voiceId) {
        setForm({
          ...nextForm,
          tts: {
            ...nextForm.tts,
            irodori: {
              ...nextForm.tts.irodori,
              voice: uploadRes.voiceId,
            },
          },
        });
        const voices = await api.tts.listIrodoriVoices(nextForm.tts.irodori.baseUrl);
        setIrodoriVoices(voices);
        addToast({
          kind: 'success',
          title: 'サンプル音声を Irodori-TTS へ登録しました',
          description: `ボイス名 '${uploadRes.voiceId}' が自動設定されました。「TTS テスト＆試聴」をお試しください。`,
        });
      } else {
        addToast({
          kind: 'info',
          title: 'サンプル音声ファイルを設定しました',
          description:
            'Irodori-TTS サーバー起動後に「サーバーへ登録」または「TTS テスト＆試聴」を押すと自動登録されます。',
        });
      }
    } finally {
      setUploadingIrodoriVoice(false);
    }
  };

  const handleUploadIrodoriReferenceAudio = async () => {
    const api = window.desktopAPI;
    if (!api || !form || !form.tts.irodori.referenceAudioPath.trim()) return;
    setUploadingIrodoriVoice(true);
    try {
      const res = await api.tts.uploadIrodoriVoice(
        form.tts.irodori.baseUrl,
        form.tts.irodori.referenceAudioPath.trim(),
        form.tts.irodori.voice || 'kanna'
      );
      if (res.ok && res.voiceId) {
        setForm({
          ...form,
          tts: {
            ...form.tts,
            irodori: { ...form.tts.irodori, voice: res.voiceId },
          },
        });
        const voices = await api.tts.listIrodoriVoices(form.tts.irodori.baseUrl);
        setIrodoriVoices(voices);
        addToast({
          kind: 'success',
          title: `ボイス '${res.voiceId}' を登録しました`,
          description: res.message,
        });
      } else {
        addToast({
          kind: 'error',
          title: 'サンプル音声の登録に失敗しました',
          description: res.message,
        });
      }
    } finally {
      setUploadingIrodoriVoice(false);
    }
  };

  const handleFetchVoicevoxSpeakers = async () => {
    const api = window.desktopAPI;
    if (!api || !form) return;
    setLoadingVoicevoxSpeakers(true);
    try {
      const speakers = await api.tts.listVoicevoxSpeakers(form.tts.voicevox.baseUrl);
      setVoicevoxSpeakers(speakers);
      if (speakers.length > 0) {
        addToast({
          kind: 'success',
          title: `VOICEVOX 話者を ${speakers.length} 件取得しました`,
          description: 'ドロップダウンから話者とスタイルを選択できます。',
        });
      } else {
        addToast({
          kind: 'error',
          title: 'VOICEVOX 話者一覧を取得できませんでした',
          description: `VOICEVOX ENGINE (${form.tts.voicevox.baseUrl}) が起動しているか確認してください。`,
        });
      }
    } finally {
      setLoadingVoicevoxSpeakers(false);
    }
  };

  const handleSelectDataRoot = async () => {
    const api = window.desktopAPI;
    if (!api || !form) return;
    const selected = await api.settings.selectDataRootDirectory();
    if (selected) {
      setForm({ ...form, dataRootPath: selected });
    }
  };

  if (!form) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        設定を読み込み中...
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-slate-800 px-4">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            対話画面へ戻る
          </Link>
          <h1 className="text-sm font-semibold">設定（プリセット・LLM・マルチTTS・セキュリティ）</h1>
        </div>

        <button
          type="button"
          onClick={() => void handleSaveSettings()}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? '保存中...' : '設定を保存'}
        </button>
      </header>

      <ToastBanner />

      <main className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-4xl space-y-6">
          {/* 1. One-Click Presets */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <h2 className="text-sm font-semibold text-slate-100">ワンクリック プリセット切替</h2>
            <p className="mt-1 text-xs text-slate-400">
              PCスペックや用途に合わせて LLM / TTS / フォールバック構成を一括切り替えできます。
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {PRESETS.map((preset) => {
                const active = form.activeProfilePreset === preset.id;
                const Icon =
                  preset.id === 'local' ? Cpu : preset.id === 'cloud' ? Cloud : Layers;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleApplyPreset(preset)}
                    className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                      active
                        ? 'border-sky-500 bg-sky-500/15 text-sky-100'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <Icon className="h-4 w-4 text-sky-400" />
                      {preset.title}
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                      {preset.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. LLM Provider Section */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">LLM プロバイダー設定</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Ollama / Gemini API / OpenRouter / カスタム OpenAI 互換エンドポイントに対応。
                </p>
              </div>
              <button
                type="button"
                disabled={testingLLM}
                onClick={() => void handleTestLLM()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
              >
                {testingLLM ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <PlugZap className="h-3.5 w-3.5" />
                )}
                LLM 接続テスト
              </button>
            </div>

            {llmTestResult && (
              <div
                className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs ${
                  llmTestResult.ok
                    ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-950/60 text-rose-200'
                }`}
              >
                <div className="flex items-center justify-between font-medium">
                  <span>{llmTestResult.message}</span>
                  <span className="font-mono text-[11px] opacity-80">
                    {llmTestResult.latencyMs}ms
                  </span>
                </div>
                {llmTestResult.details && (
                  <p className="mt-1 text-[11px] opacity-85">{llmTestResult.details}</p>
                )}
                {llmTestResult.endpointUrl && (
                  <p className="mt-0.5 font-mono text-[10px] opacity-70">
                    URL: {llmTestResult.endpointUrl}
                  </p>
                )}
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(
                [
                  { id: 'ollama', label: 'Ollama (ローカル)' },
                  { id: 'gemini', label: 'Gemini API (クラウド)' },
                  { id: 'openrouter', label: 'OpenRouter (クラウド)' },
                  { id: 'openai_compatible', label: 'カスタム OpenAI 互換' },
                ] as Array<{ id: LLMProviderId; label: string }>
              ).map((item) => {
                const selected = form.llm.provider === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setLlmTestResult(null);
                      setForm({
                        ...form,
                        activeProfilePreset: 'custom',
                        llm: { ...form.llm, provider: item.id },
                      });
                    }}
                    className={`rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition ${
                      selected
                        ? 'border-sky-500 bg-sky-500/15 text-sky-100'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {/* Ollama Config */}
            <div className="mt-4 space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-4">
              <h3 className="text-xs font-semibold text-sky-300">Ollama 設定（ローカル）</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">ベースURL (OpenAI互換)</span>
                  <input
                    type="text"
                    value={form.llm.ollama.baseUrl}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          ollama: { ...form.llm.ollama, baseUrl: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">モデル名</span>
                  <input
                    type="text"
                    value={form.llm.ollama.model}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          ollama: { ...form.llm.ollama, model: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">コンテキスト長 (numCtx)</span>
                  <input
                    type="number"
                    min={1024}
                    max={131072}
                    step={1024}
                    value={form.llm.ollama.numCtx}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          ollama: {
                            ...form.llm.ollama,
                            numCtx: Number(e.target.value) || 8192,
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">Temperature</span>
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={form.llm.ollama.temperature}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          ollama: {
                            ...form.llm.ollama,
                            temperature: Number(e.target.value),
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>
              </div>
            </div>

            {/* Gemini Config */}
            <div className="mt-3 space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-emerald-300">
                  Gemini API 設定（LLM & Gemini TTS 共通キー）
                </h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] text-slate-300">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  {secretStatus.GEMINI_API_KEY ? 'APIキー暗号化保存済み' : 'APIキー未登録'}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">モデル名</span>
                  <input
                    type="text"
                    list="gemini-model-suggestions"
                    value={form.llm.gemini.model}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          gemini: { ...form.llm.gemini, model: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                  <datalist id="gemini-model-suggestions">
                    <option value="gemini-3.5-flash-lite" />
                    <option value="gemini-3.5-flash" />
                    <option value="gemini-3.8-flash" />
                  </datalist>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">Temperature</span>
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={form.llm.gemini.temperature}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          gemini: {
                            ...form.llm.gemini,
                            temperature: Number(e.target.value),
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>
              </div>

              <SecretKeyRow
                label="GEMINI_API_KEY"
                placeholder="AIza... を入力"
                value={secretInputs.GEMINI_API_KEY}
                isSaved={secretStatus.GEMINI_API_KEY}
                encryptionAvailable={encryptionAvailable}
                onChange={(v) => setSecretInputs((prev) => ({ ...prev, GEMINI_API_KEY: v }))}
                onSave={() => void handleSaveSecret('GEMINI_API_KEY', 'Gemini APIキー')}
                onDelete={() => void handleDeleteSecret('GEMINI_API_KEY', 'Gemini APIキー')}
              />
            </div>

            {/* OpenRouter Config */}
            <div className="mt-3 space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-violet-300">OpenRouter 設定（クラウド）</h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] text-slate-300">
                  <ShieldCheck className="h-3.5 w-3.5 text-violet-400" />
                  {secretStatus.OPENROUTER_API_KEY ? 'APIキー暗号化保存済み' : 'APIキー未登録'}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">ベースURL</span>
                  <input
                    type="text"
                    value={form.llm.openrouter.baseUrl}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          openrouter: { ...form.llm.openrouter, baseUrl: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">モデル名</span>
                  <input
                    type="text"
                    value={form.llm.openrouter.model}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          openrouter: { ...form.llm.openrouter, model: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">Temperature</span>
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={form.llm.openrouter.temperature}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          openrouter: {
                            ...form.llm.openrouter,
                            temperature: Number(e.target.value),
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>
              </div>

              <SecretKeyRow
                label="OPENROUTER_API_KEY"
                placeholder="sk-or-v1-... を入力"
                value={secretInputs.OPENROUTER_API_KEY}
                isSaved={secretStatus.OPENROUTER_API_KEY}
                encryptionAvailable={encryptionAvailable}
                onChange={(v) => setSecretInputs((prev) => ({ ...prev, OPENROUTER_API_KEY: v }))}
                onSave={() => void handleSaveSecret('OPENROUTER_API_KEY', 'OpenRouter APIキー')}
                onDelete={() => void handleDeleteSecret('OPENROUTER_API_KEY', 'OpenRouter APIキー')}
              />
            </div>

            {/* Custom OpenAI Compatible Config */}
            {form.llm.provider === 'openai_compatible' && (
              <div className="mt-3 space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-4">
                <h3 className="text-xs font-semibold text-amber-300">
                  カスタム OpenAI 互換エンドポイント設定
                </h3>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400">ベースURL</span>
                    <input
                      type="text"
                      value={form.llm.openai_compatible.baseUrl}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          llm: {
                            ...form.llm,
                            openai_compatible: {
                              ...form.llm.openai_compatible,
                              baseUrl: e.target.value,
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400">モデル名</span>
                    <input
                      type="text"
                      value={form.llm.openai_compatible.model}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          llm: {
                            ...form.llm,
                            openai_compatible: {
                              ...form.llm.openai_compatible,
                              model: e.target.value,
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400">Temperature</span>
                    <input
                      type="number"
                      min={0}
                      max={2}
                      step={0.1}
                      value={form.llm.openai_compatible.temperature}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          llm: {
                            ...form.llm,
                            openai_compatible: {
                              ...form.llm.openai_compatible,
                              temperature: Number(e.target.value),
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                </div>

                <SecretKeyRow
                  label="OPENAI_COMPATIBLE_API_KEY (任意)"
                  placeholder="必要な場合のみ入力"
                  value={secretInputs.OPENAI_COMPATIBLE_API_KEY}
                  isSaved={secretStatus.OPENAI_COMPATIBLE_API_KEY}
                  encryptionAvailable={encryptionAvailable}
                  onChange={(v) =>
                    setSecretInputs((prev) => ({ ...prev, OPENAI_COMPATIBLE_API_KEY: v }))
                  }
                  onSave={() =>
                    void handleSaveSecret('OPENAI_COMPATIBLE_API_KEY', 'カスタムAPIキー')
                  }
                  onDelete={() =>
                    void handleDeleteSecret('OPENAI_COMPATIBLE_API_KEY', 'カスタムAPIキー')
                  }
                />
              </div>
            )}

            {/* Common LLM Params & Cloud Fallback */}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">初回トークンタイムアウト (ms)</span>
                <input
                  type="number"
                  min={5000}
                  max={120000}
                  step={1000}
                  value={form.llm.firstTokenTimeoutMs}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      llm: {
                        ...form.llm,
                        firstTokenTimeoutMs: Number(e.target.value) || 30000,
                      },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">コンテキスト送信ターン数</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={form.llm.maxHistoryTurns}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      llm: {
                        ...form.llm,
                        maxHistoryTurns: Number(e.target.value) || 20,
                      },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </label>
            </div>

            {/* Web Search / Google Search Grounding */}
            <div className="mt-4 space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-4">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                  <Globe className="h-3.5 w-3.5" />
                  Web 検索（最新情報・天気・ニュース対応）
                </h3>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={form.llm.webSearch.enabled}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          webSearch: {
                            ...form.llm.webSearch,
                            enabled: e.target.checked,
                          },
                        },
                      })
                    }
                    className="rounded border-slate-700 bg-slate-950 text-cyan-500"
                  />
                  Web 検索を有効化
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">検索方式</span>
                  <select
                    value={form.llm.webSearch.provider}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          webSearch: {
                            ...form.llm.webSearch,
                            provider: e.target.value as WebSearchProviderId,
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                  >
                    <option value="gemini_grounding">
                      Gemini Google検索グラウンディング（Gemini使用時・追加キー不要）
                    </option>
                    <option value="tavily">
                      Tavily Search API（Ollama / OpenRouter でもWeb検索可）
                    </option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">Tavily 取得件数</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={form.llm.webSearch.maxResults}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        llm: {
                          ...form.llm,
                          webSearch: {
                            ...form.llm.webSearch,
                            maxResults: Number(e.target.value) || 5,
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                  />
                </label>
              </div>

              <p className="text-[11px] text-slate-400">
                Gemini API 選択時は追加キー不要で Google 検索（`google_search`）が自動実行されます。Ollama / OpenRouter で検索したい場合は Tavily API キーを登録してください。
              </p>

              <SecretKeyRow
                label="TAVILY_API_KEY (Ollama / OpenRouter 用・任意)"
                placeholder="tvly-... を入力"
                value={secretInputs.TAVILY_API_KEY}
                isSaved={secretStatus.TAVILY_API_KEY}
                encryptionAvailable={encryptionAvailable}
                onChange={(v) => setSecretInputs((prev) => ({ ...prev, TAVILY_API_KEY: v }))}
                onSave={() => void handleSaveSecret('TAVILY_API_KEY', 'Tavily APIキー')}
                onDelete={() => void handleDeleteSecret('TAVILY_API_KEY', 'Tavily APIキー')}
              />
            </div>

            <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={form.llm.fallbackToCloudOnError}
                onChange={(e) =>
                  setForm({
                    ...form,
                    llm: {
                      ...form.llm,
                      fallbackToCloudOnError: e.target.checked,
                    },
                  })
                }
                className="mt-0.5 rounded border-slate-700 bg-slate-950 text-sky-500"
              />
              <span>
                <strong className="block font-semibold text-slate-100">
                  ローカルサーバー接続失敗時にクラウドへ自動フォールバックする
                </strong>
                <span className="text-[11px] text-slate-400">
                  Ollama やローカルTTSが停止している場合、登録済みのクラウドAPI（Gemini / OpenRouter）へ自動切替して対話を継続します。
                </span>
              </span>
            </label>
          </section>

          {/* 3. Multi-TTS Section */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <Volume2 className="h-4 w-4 text-emerald-400" />
                  TTS（音声合成）プロバイダー設定
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  LLMの1文目が完成した直後から句読点単位で非同期生成し、Web Audio APIでギャップレス再生します。
                </p>
              </div>
              <button
                type="button"
                disabled={testingTTS}
                onClick={() => void handleTestTTS()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
              >
                {testingTTS ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                TTS テスト＆試聴
              </button>
            </div>

            {ttsTestResult && (
              <div
                className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs ${
                  ttsTestResult.ok
                    ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-950/60 text-rose-200'
                }`}
              >
                <div className="flex items-center justify-between font-medium">
                  <span>{ttsTestResult.message}</span>
                  <span className="font-mono text-[11px] opacity-80">
                    {ttsTestResult.latencyMs}ms
                  </span>
                </div>
                {ttsTestResult.endpointUrl && (
                  <p className="mt-0.5 font-mono text-[10px] opacity-70">
                    URL: {ttsTestResult.endpointUrl}
                  </p>
                )}
              </div>
            )}

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {(
                [
                  { id: 'irodori', label: 'Irodori-TTS-Server (ローカル)' },
                  { id: 'voicevox', label: 'VOICEVOX ENGINE (ローカル)' },
                  { id: 'gemini_tts', label: 'Gemini TTS (クラウド)' },
                ] as Array<{ id: TTSProviderId; label: string }>
              ).map((item) => {
                const selected = form.tts.provider === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTtsTestResult(null);
                      setForm({
                        ...form,
                        activeProfilePreset: 'custom',
                        tts: { ...form.tts, provider: item.id },
                      });
                    }}
                    className={`rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition ${
                      selected
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-100'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {/* Irodori-TTS Config */}
            <div className="mt-4 space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-sky-300">
                  Irodori-TTS-Server 設定 (OpenAI互換 /v1/audio/speech)
                </h3>
                <button
                  type="button"
                  disabled={loadingIrodoriVoices}
                  onClick={() => void handleFetchIrodoriVoices()}
                  className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-50"
                >
                  {loadingIrodoriVoices ? '取得中...' : 'ボイス一覧取得'}
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">ベースURL</span>
                  <input
                    type="text"
                    value={form.tts.irodori.baseUrl}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          irodori: { ...form.tts.irodori, baseUrl: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">
                    ボイス名 (voice) — 空欄時はサーバーから自動取得
                  </span>
                  <input
                    type="text"
                    list="irodori-voice-suggestions"
                    value={form.tts.irodori.voice ?? ''}
                    placeholder="例: sample / hayato（空欄で自動検出）"
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          irodori: { ...form.tts.irodori, voice: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                  <datalist id="irodori-voice-suggestions">
                    {irodoriVoices.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">Steps</span>
                  <input
                    type="number"
                    min={4}
                    max={100}
                    value={form.tts.irodori.steps}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          irodori: { ...form.tts.irodori, steps: Number(e.target.value) || 24 },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">話速 (speed)</span>
                  <input
                    type="number"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={form.tts.irodori.speed}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          irodori: { ...form.tts.irodori, speed: Number(e.target.value) || 1.0 },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>
              </div>

              {/* Sample Reference Audio Selector for Irodori-TTS */}
              <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
                <span className="block text-[11px] font-medium text-sky-200">
                  参照サンプル音声（女性ボイス等の .wav / .m4a / .mp3 / .flac / .ogg）
                </span>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={form.tts.irodori.referenceAudioPath ?? ''}
                    placeholder="サンプル音声ファイルのパスを選択（選択すると自動で Irodori-TTS へ登録されます）"
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          irodori: {
                            ...form.tts.irodori,
                            referenceAudioPath: e.target.value,
                          },
                        },
                      })
                    }
                    className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={uploadingIrodoriVoice}
                    onClick={() => void handlePickIrodoriReferenceAudio()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 disabled:opacity-50"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    サンプル音声を選択
                  </button>
                  <button
                    type="button"
                    disabled={
                      uploadingIrodoriVoice || !(form.tts.irodori.referenceAudioPath ?? '').trim()
                    }
                    onClick={() => void handleUploadIrodoriReferenceAudio()}
                    className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-40"
                  >
                    {uploadingIrodoriVoice ? '登録中...' : 'サーバーへ登録'}
                  </button>
                </div>
                <p className="text-[11px] text-slate-400">
                  キャラクター個別に参照音声を使い分けたい場合は、上部ツールバーの「キャラ管理」(`/characters`) からも登録できます。
                </p>
              </div>
            </div>

            {/* VOICEVOX Config */}
            <div className="mt-3 space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-emerald-300">VOICEVOX ENGINE 設定</h3>
                <button
                  type="button"
                  disabled={loadingVoicevoxSpeakers}
                  onClick={() => void handleFetchVoicevoxSpeakers()}
                  className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  {loadingVoicevoxSpeakers ? '取得中...' : '話者一覧を取得'}
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-[11px] text-slate-400">ベースURL</span>
                  <input
                    type="text"
                    value={form.tts.voicevox.baseUrl}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          voicevox: { ...form.tts.voicevox, baseUrl: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">話者ID (speakerId)</span>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={form.tts.voicevox.speakerId}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          voicevox: {
                            ...form.tts.voicevox,
                            speakerId: Number(e.target.value) || 0,
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">話速 (speedScale)</span>
                  <input
                    type="number"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={form.tts.voicevox.speedScale}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          voicevox: {
                            ...form.tts.voicevox,
                            speedScale: Number(e.target.value) || 1.0,
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>
              </div>
              {voicevoxSpeakers.length > 0 && (
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">取得済み話者から選択</span>
                  <select
                    value={form.tts.voicevox.speakerId}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          voicevox: {
                            ...form.tts.voicevox,
                            speakerId: Number(e.target.value),
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  >
                    {voicevoxSpeakers.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="grid gap-3 sm:grid-cols-4">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">音高 (pitchScale)</span>
                  <input
                    type="number"
                    min={-0.15}
                    max={0.15}
                    step={0.01}
                    value={form.tts.voicevox.pitchScale}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          voicevox: {
                            ...form.tts.voicevox,
                            pitchScale: Number(e.target.value) || 0,
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>
              </div>
            </div>

            {/* Gemini TTS Config */}
            <div className="mt-3 space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-4">
              <h3 className="text-xs font-semibold text-amber-300">
                Gemini TTS 設定（上の GEMINI_API_KEY を使用）
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">TTS モデル名</span>
                  <input
                    type="text"
                    list="gemini-tts-model-suggestions"
                    value={form.tts.gemini_tts.model}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          gemini_tts: { ...form.tts.gemini_tts, model: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                  <datalist id="gemini-tts-model-suggestions">
                    <option value="gemini-3.1-flash-tts-preview" />
                    <option value="gemini-2.5-flash-preview-tts" />
                    <option value="gemini-3.8-flash-tts" />
                  </datalist>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">ボイス名 (voiceName)</span>
                  <input
                    type="text"
                    list="gemini-tts-voice-suggestions"
                    value={form.tts.gemini_tts.voiceName}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tts: {
                          ...form.tts,
                          gemini_tts: { ...form.tts.gemini_tts, voiceName: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                  <datalist id="gemini-tts-voice-suggestions">
                    <option value="Kore" />
                    <option value="Charon" />
                    <option value="Puck" />
                    <option value="Aoede" />
                    <option value="Fenrir" />
                    <option value="Leda" />
                  </datalist>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-400">話し方指示 (styleInstruction)</span>
                <input
                  type="text"
                  value={form.tts.gemini_tts.styleInstruction}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      tts: {
                        ...form.tts,
                        gemini_tts: { ...form.tts.gemini_tts, styleInstruction: e.target.value },
                      },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </label>
            </div>

            {/* Common TTS Params */}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">句読点分割正規表現</span>
                <input
                  type="text"
                  value={form.tts.sentenceSplitPattern}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      tts: { ...form.tts, sentenceSplitPattern: e.target.value },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">
                  TTS 生成タイムアウト (ms) ※Gemini TTS は最低 45000ms を自動確保
                </span>
                <input
                  type="number"
                  min={3000}
                  max={120000}
                  step={1000}
                  value={form.tts.timeoutMs}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      tts: { ...form.tts, timeoutMs: Number(e.target.value) || 15000 },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </label>
            </div>
          </section>

          {/* 3.5 STT & Audio UX Settings */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <Mic className="h-4 w-4 text-cyan-400" />
                  STT（音声認識）＆ 音声対話 UX 設定
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Silero VAD によるハンズフリー待機、発話中自動ミュート、Barge-in（割り込み）を設定できます。
                </p>
              </div>
              <button
                type="button"
                disabled={testingSTT}
                onClick={() => void handleTestSTT()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/50 bg-cyan-500/15 px-3 py-1.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
              >
                {testingSTT ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <PlugZap className="h-3.5 w-3.5" />
                )}
                STT 接続テスト
              </button>
            </div>

            {sttTestResult && (
              <div
                className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs ${
                  sttTestResult.ok
                    ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-950/60 text-rose-200'
                }`}
              >
                <div className="flex items-center justify-between font-medium">
                  <span>{sttTestResult.message}</span>
                  <span className="font-mono text-[11px] opacity-80">
                    {sttTestResult.latencyMs}ms
                  </span>
                </div>
                {sttTestResult.endpointUrl && (
                  <p className="mt-0.5 font-mono text-[10px] opacity-70">
                    URL: {sttTestResult.endpointUrl}
                  </p>
                )}
              </div>
            )}

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {(
                [
                  { id: 'faster_whisper_local', label: 'Faster-Whisper (ローカル)' },
                  { id: 'gemini_audio', label: 'Gemini Audio (クラウド標準)' },
                  { id: 'web_speech', label: 'Web Speech API (補助)' },
                ] as Array<{ id: STTProviderId; label: string }>
              ).map((item) => {
                const selected = form.stt.provider === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSttTestResult(null);
                      setForm({
                        ...form,
                        activeProfilePreset: 'custom',
                        stt: { ...form.stt, provider: item.id },
                      });
                    }}
                    className={`rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition ${
                      selected
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-100'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="space-y-2.5 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3.5">
                <h3 className="text-xs font-semibold text-cyan-300">Faster-Whisper 設定 (ローカル)</h3>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">ベースURL (/v1/audio/transcriptions)</span>
                  <input
                    type="text"
                    value={form.stt.faster_whisper_local.baseUrl}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        stt: {
                          ...form.stt,
                          faster_whisper_local: {
                            ...form.stt.faster_whisper_local,
                            baseUrl: e.target.value,
                          },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400">モデル名</span>
                    <input
                      type="text"
                      value={form.stt.faster_whisper_local.model}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          stt: {
                            ...form.stt,
                            faster_whisper_local: {
                              ...form.stt.faster_whisper_local,
                              model: e.target.value,
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-100"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400">言語</span>
                    <input
                      type="text"
                      value={form.stt.faster_whisper_local.language}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          stt: {
                            ...form.stt,
                            faster_whisper_local: {
                              ...form.stt.faster_whisper_local,
                              language: e.target.value,
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-100"
                    />
                  </label>
                </div>
              </div>

              <div className="space-y-2.5 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3.5">
                <h3 className="text-xs font-semibold text-emerald-300">Gemini Audio 設定 (クラウド)</h3>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">文字起こし用モデル名</span>
                  <input
                    type="text"
                    list="gemini-model-suggestions"
                    value={form.stt.gemini_audio.model}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        stt: {
                          ...form.stt,
                          gemini_audio: { model: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100"
                  />
                </label>
                <p className="text-[11px] text-slate-400">
                  上の GEMINI_API_KEY を共有します。低スペックPCでもローカル負荷なしで高精度に文字起こしできます。
                </p>
              </div>
            </div>

            {/* VAD & Echo Prevention UX */}
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">起動時の入力モード</span>
                <select
                  value={form.stt.inputMode}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      stt: {
                        ...form.stt,
                        inputMode: e.target.value as 'text' | 'ptt' | 'vad',
                      },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                >
                  <option value="text">テキスト入力</option>
                  <option value="ptt">プッシュトゥトーク (PTT)</option>
                  <option value="vad">ハンズフリー待機 (Silero VAD)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">
                  VAD 感度 ({Math.round(form.stt.vadSensitivity * 100)}%)
                </span>
                <input
                  type="range"
                  min={0.1}
                  max={0.95}
                  step={0.05}
                  value={form.stt.vadSensitivity}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      stt: { ...form.stt, vadSensitivity: Number(e.target.value) },
                    })
                  }
                  className="mt-2 w-full accent-cyan-500"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">発話終了待機時間 (ms)</span>
                <input
                  type="number"
                  min={300}
                  max={3000}
                  step={100}
                  value={form.stt.silenceDelayMs}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      stt: {
                        ...form.stt,
                        silenceDelayMs: Number(e.target.value) || 900,
                      },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                />
              </label>
            </div>

            <div className="mt-4 space-y-2.5">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={form.stt.autoMuteWhileSpeaking}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      stt: { ...form.stt, autoMuteWhileSpeaking: e.target.checked },
                    })
                  }
                  className="mt-0.5 rounded border-slate-700 bg-slate-950 text-cyan-500"
                />
                <span>
                  <strong className="block font-semibold text-slate-100">
                    AI発話再生中はマイク入力を自動ミュートする（エコー防止・推奨）
                  </strong>
                  <span className="text-[11px] text-slate-400">
                    スピーカー環境でAI自身の音声を拾って無限会話ループするのを防ぎます（発話終了後450msの余韻ガード付き）。
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={form.stt.enableBargeIn}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      stt: { ...form.stt, enableBargeIn: e.target.checked },
                    })
                  }
                  className="mt-0.5 rounded border-slate-700 bg-slate-950 text-amber-500"
                />
                <span>
                  <strong className="block font-semibold text-slate-100">
                    割り込み（Barge-in）を有効化する（ヘッドホン推奨）
                  </strong>
                  <span className="text-[11px] text-slate-400">
                    ON にすると、AI発話中でもあなたの声を検知した瞬間にLLM生成・TTS再生を即時停止して聞き取り状態へ戻ります。
                  </span>
                </span>
              </label>
            </div>
          </section>

          {/* 3.8 Local Optional Runtime Installer (Faster-Whisper & Irodori-TTS) */}
          <RuntimeManagerPanel form={form} onChangeForm={setForm} />

          {/* 4. Avatar & Display Settings */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <h2 className="text-sm font-semibold text-slate-100">アバター表示設定</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">
                  動画クロスフェード時間 (ms) — 既定 250ms
                </span>
                <input
                  type="number"
                  min={0}
                  max={1500}
                  step={50}
                  value={form.avatar.crossfadeMs}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      avatar: {
                        ...form.avatar,
                        crossfadeMs: Number(e.target.value),
                      },
                    })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </label>

              <label className="flex items-center gap-2.5 pt-5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={form.window.showSubtitles}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      window: {
                        ...form.window,
                        showSubtitles: e.target.checked,
                      },
                    })
                  }
                  className="rounded border-slate-700 bg-slate-950 text-sky-500"
                />
                アバター下部に字幕オーバーレイを表示する
              </label>
            </div>
          </section>

          {/* 4.2 RAG (Document Retrieval & Embeddings) */}
          <RagSettingsPanel form={form} onChangeForm={setForm} />

          {/* 4.5 Long-Term Memory, Lip-Sync Hook, and History Export/Clear */}
          <MemoryAndDataPanel form={form} onChangeForm={setForm} />

          {/* 5. Data Root Directory */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <h2 className="text-sm font-semibold text-slate-100">ローカルデータ保存先</h2>
            <p className="mt-1 text-xs text-slate-400">
              `history.sqlite`、`app-settings.json`、`secrets.enc`、`characters/` の保存先ディレクトリです。
            </p>
            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={form.dataRootPath}
                onChange={(e) => setForm({ ...form, dataRootPath: e.target.value })}
                placeholder={`既定: ${resolvedDataRoot}`}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleSelectDataRoot()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-slate-800"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                選択
              </button>
            </div>
            <p className="mt-2 font-mono text-[11px] text-slate-500">
              現在の実効パス: {resolvedDataRoot}
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}

interface SecretKeyRowProps {
  label: string;
  placeholder: string;
  value: string;
  isSaved: boolean;
  encryptionAvailable: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
  onDelete: () => void;
}

function SecretKeyRow({
  label,
  placeholder,
  value,
  isSaved,
  encryptionAvailable,
  onChange,
  onSave,
  onDelete,
}: SecretKeyRowProps) {
  return (
    <div className="space-y-1.5 pt-1">
      <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <KeyRound className="h-3.5 w-3.5" />
        {label}（OS安全ストレージへ暗号化保存・平文非保持）
      </label>
      <div className="flex gap-2">
        <input
          type="password"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={isSaved ? '••••••••••••••••（新しいキーを入力して上書き）' : placeholder}
          className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="button"
          disabled={!value.trim() || !encryptionAvailable}
          onClick={onSave}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-500 disabled:opacity-40"
        >
          <Check className="h-3.5 w-3.5" />
          保存
        </button>
        {isSaved && (
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300 transition hover:bg-rose-500/20"
            title="保存済みキーを削除"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {!encryptionAvailable && (
        <p className="text-[11px] text-amber-400">
          現在この環境では Electron safeStorage が利用できません。
        </p>
      )}
    </div>
  );
}
