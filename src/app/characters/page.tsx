'use client';

import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Film,
  FolderInput,
  Image as ImageIcon,
  Mic,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AvatarState,
  CharacterAssetSlot,
  CharacterPack,
  CharacterSheets,
  CharacterStyle,
  CharacterVoiceOverride,
} from '../../../shared/types';
import { AVATAR_STATES } from '../../../shared/types';
import { ToastBanner } from '../../components/ToastBanner';
import { useUiStore } from '../../store/useUiStore';

const SHEET_SLOTS: ReadonlyArray<{ key: keyof CharacterSheets; label: string; hint: string }> = [
  { key: 'front_bust', label: '正面バストアップ', hint: '推奨・フォールバック静止画' },
  { key: 'face_3_4', label: '顔アップ (3/4)', hint: '表情参照用' },
  { key: 'full_front', label: '全身・正面', hint: '立ち絵参照用' },
  { key: 'full_side', label: '全身・側面', hint: '立ち絵参照用' },
  { key: 'full_back', label: '全身・背面', hint: '立ち絵参照用' },
];

const MOTION_SLOTS: ReadonlyArray<{ state: AvatarState; label: string; required?: boolean }> = [
  { state: 'idle', label: '待機 (idle)', required: true },
  { state: 'speaking_neutral', label: '発話・通常 (speaking_neutral)', required: true },
  { state: 'listening', label: '聞き取り (listening)' },
  { state: 'thinking', label: '思考中 (thinking)' },
  { state: 'speaking_serious', label: '発話・真剣 (speaking_serious)' },
  { state: 'speaking_smile', label: '発話・笑顔 (speaking_smile)' },
  { state: 'explaining', label: '解説 (explaining)' },
];

const DEFAULT_TAG_MAPPING: Record<string, AvatarState> = {
  'action:idle': 'idle',
  'action:listening': 'listening',
  'action:thinking': 'thinking',
  'action:explaining': 'explaining',
  'action:speaking': 'speaking_neutral',
  'emotion:neutral': 'speaking_neutral',
  'emotion:serious': 'speaking_serious',
  'emotion:smile': 'speaking_smile',
  'emotion:happy': 'speaking_smile',
};

interface EditorDraft {
  id?: string;
  name: string;
  style: CharacterStyle;
  systemPrompt: string;
  voiceOverride: CharacterVoiceOverride;
  tagMapping: Record<string, AvatarState>;
  defaultState: AvatarState;
  fallbackSpeakingState: AvatarState;
}

function createDraftFromPack(pack: CharacterPack): EditorDraft {
  return {
    id: pack.profile.id,
    name: pack.profile.name,
    style: pack.profile.style,
    systemPrompt: pack.systemPrompt,
    voiceOverride: structuredClone(pack.profile.voiceOverride ?? {}),
    tagMapping: { ...(pack.profile.motions.tagMapping ?? DEFAULT_TAG_MAPPING) },
    defaultState: pack.profile.motions.defaultState ?? 'idle',
    fallbackSpeakingState: pack.profile.motions.fallbackSpeakingState ?? 'speaking_neutral',
  };
}

function createNewCharacterDraft(): EditorDraft {
  return {
    name: '',
    style: 'anime',
    systemPrompt: `# キャラクター設定\n\nあなたはユーザーに寄り添うデスクトップAIアバターです。\n自然な話し言葉で分かりやすく応答してください。\n`,
    voiceOverride: {},
    tagMapping: { ...DEFAULT_TAG_MAPPING },
    defaultState: 'idle',
    fallbackSpeakingState: 'speaking_neutral',
  };
}

export default function CharactersPage() {
  const addToast = useUiStore((s) => s.addToast);

  const [characters, setCharacters] = useState<CharacterPack[]>([]);
  const [activeCharacterId, setActiveCharacterId] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditorDraft>(createNewCharacterDraft());
  const [isCreatingNew, setIsCreatingNew] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [styleFilter, setStyleFilter] = useState<'all' | CharacterStyle>('all');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newTagKey, setNewTagKey] = useState('');
  const [newTagState, setNewTagState] = useState<AvatarState>('speaking_smile');

  const reloadCharacters = useCallback(async (selectAfterId?: string) => {
    const api = window.desktopAPI;
    if (!api) return;
    const [list, settings] = await Promise.all([api.characters.list(), api.settings.get()]);
    setCharacters(list);
    setActiveCharacterId(settings.activeCharacterId);

    const targetId = selectAfterId ?? settings.activeCharacterId ?? list[0]?.profile.id ?? null;
    const found = list.find((c) => c.profile.id === targetId) ?? list[0] ?? null;
    if (found) {
      setSelectedId(found.profile.id);
      setDraft(createDraftFromPack(found));
      setIsCreatingNew(false);
    }
  }, []);

  useEffect(() => {
    void reloadCharacters();
  }, [reloadCharacters]);

  const selectedPack = useMemo(
    () => (isCreatingNew ? null : characters.find((c) => c.profile.id === selectedId) ?? null),
    [characters, isCreatingNew, selectedId]
  );

  const filteredCharacters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return characters.filter((pack) => {
      if (styleFilter !== 'all' && pack.profile.style !== styleFilter) {
        return false;
      }
      if (!q) return true;
      return (
        pack.profile.name.toLowerCase().includes(q) ||
        pack.profile.id.toLowerCase().includes(q) ||
        pack.systemPrompt.toLowerCase().includes(q)
      );
    });
  }, [characters, searchQuery, styleFilter]);

  const handleSelectCharacter = (pack: CharacterPack) => {
    setIsCreatingNew(false);
    setSelectedId(pack.profile.id);
    setDraft(createDraftFromPack(pack));
  };

  const handleStartNew = () => {
    setIsCreatingNew(true);
    setSelectedId(null);
    setDraft(createNewCharacterDraft());
  };

  const handleSave = async () => {
    const api = window.desktopAPI;
    if (!api) return;

    if (!draft.name.trim()) {
      addToast({ kind: 'error', title: 'キャラクター名を入力してください' });
      return;
    }

    if (isCreatingNew && !rightsConfirmed) {
      addToast({
        kind: 'error',
        title: '権利確認チェックが必要です',
        description: 'オリジナル素材または許諾済み素材の使用確認チェックを入れてください。',
      });
      return;
    }

    setSaving(true);
    try {
      const saved = await api.characters.save({
        id: isCreatingNew ? undefined : draft.id,
        name: draft.name,
        style: draft.style,
        systemPrompt: draft.systemPrompt,
        voiceOverride: draft.voiceOverride,
        tagMapping: draft.tagMapping,
        defaultState: draft.defaultState,
        fallbackSpeakingState: draft.fallbackSpeakingState,
      });

      await reloadCharacters(saved.profile.id);
      addToast({
        kind: 'success',
        title: isCreatingNew ? 'キャラクターを作成しました' : 'キャラクターを保存しました',
        description: `${saved.profile.name} (${saved.profile.id})`,
      });
    } catch (err) {
      addToast({
        kind: 'error',
        title: '保存に失敗しました',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSetActive = async (characterId: string) => {
    const api = window.desktopAPI;
    if (!api) return;
    const updated = await api.characters.setActive(characterId);
    setActiveCharacterId(updated.activeCharacterId);
    addToast({
      kind: 'success',
      title: '使用キャラクターを切り替えました',
    });
  };

  const handleDelete = async (characterId: string) => {
    const api = window.desktopAPI;
    if (!api) return;
    try {
      await api.characters.delete(characterId);
      await reloadCharacters();
      addToast({ kind: 'info', title: 'キャラクターを削除しました' });
    } catch (err) {
      addToast({
        kind: 'error',
        title: '削除できませんでした',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handlePickAsset = async (slot: CharacterAssetSlot) => {
    const api = window.desktopAPI;
    if (!api || !selectedPack) return;
    const updated = await api.characters.pickAndAssignAsset(selectedPack.profile.id, slot);
    if (updated) {
      await reloadCharacters(updated.profile.id);
      addToast({ kind: 'success', title: 'アセットを登録しました' });
    }
  };

  const handleRemoveAsset = async (slot: CharacterAssetSlot) => {
    const api = window.desktopAPI;
    if (!api || !selectedPack) return;
    const updated = await api.characters.removeAsset(selectedPack.profile.id, slot);
    if (updated) {
      await reloadCharacters(updated.profile.id);
      addToast({ kind: 'info', title: 'アセットを削除しました' });
    }
  };

  const handleImport = async (sourceType: 'folder' | 'zip') => {
    const api = window.desktopAPI;
    if (!api) return;
    if (!rightsConfirmed) {
      addToast({
        kind: 'error',
        title: 'インポート前に権利確認チェックが必要です',
        description: '左下の「オリジナル素材または許諾済み素材を使用することを確認」にチェックを入れてください。',
      });
      return;
    }

    const res = await api.characters.importPack(sourceType);
    if (res.ok) {
      await reloadCharacters(res.character.profile.id);
      addToast({
        kind: 'success',
        title: 'キャラクターパックをインポートしました',
        description: `${res.character.profile.name} (${res.character.profile.style})`,
      });
    } else if (!res.canceled) {
      addToast({
        kind: 'error',
        title: 'インポートに失敗しました',
        description: res.message,
      });
    }
  };

  const handleExport = async (characterId: string) => {
    const api = window.desktopAPI;
    if (!api) return;
    const res = await api.characters.exportPack(characterId);
    if (res.ok) {
      addToast({
        kind: 'success',
        title: 'キャラクターパックをエクスポートしました',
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
          <h1 className="text-sm font-semibold">キャラクター管理（アニメ調・実写系パック対応）</h1>
        </div>

        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? '保存中...' : isCreatingNew ? '新規作成を保存' : '変更を保存'}
        </button>
      </header>

      <ToastBanner />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar: Character List + Search + Import */}
        <aside className="flex w-80 shrink-0 flex-col border-r border-slate-800 bg-slate-950/90">
          <div className="space-y-2.5 border-b border-slate-800 p-3">
            <button
              type="button"
              onClick={handleStartNew}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-sky-500"
            >
              <Plus className="h-4 w-4" />
              新規キャラクターを作成
            </button>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => void handleImport('folder')}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200 transition hover:bg-slate-800"
              >
                <FolderInput className="h-3.5 w-3.5 text-sky-400" />
                フォルダ読込
              </button>
              <button
                type="button"
                onClick={() => void handleImport('zip')}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200 transition hover:bg-slate-800"
              >
                <Upload className="h-3.5 w-3.5 text-emerald-400" />
                ZIP読込
              </button>
            </div>

            {/* Search & Style Filter */}
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="キャラ名・プロンプト検索..."
                className="flex-1 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
            </div>

            <div className="flex gap-1">
              {(
                [
                  { id: 'all', label: 'すべて' },
                  { id: 'anime', label: 'アニメ調' },
                  { id: 'photorealistic', label: '実写系' },
                ] as Array<{ id: 'all' | CharacterStyle; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStyleFilter(tab.id)}
                  className={`flex-1 rounded-md py-1 text-[11px] font-medium transition ${
                    styleFilter === tab.id
                      ? 'bg-slate-800 text-sky-300'
                      : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Character Cards */}
          <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
            {filteredCharacters.map((pack) => {
              const isSelected = !isCreatingNew && pack.profile.id === selectedId;
              const isActive = pack.profile.id === activeCharacterId;
              const motionCount = Object.keys(pack.assetUrls.motions).length;
              return (
                <button
                  key={pack.profile.id}
                  type="button"
                  onClick={() => handleSelectCharacter(pack)}
                  className={`flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition ${
                    isSelected
                      ? 'border-sky-500 bg-sky-500/15'
                      : 'border-slate-800/80 bg-slate-900/50 hover:border-slate-700'
                  }`}
                >
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
                    {pack.assetUrls.sheets.front_bust ? (
                      <img
                        src={pack.assetUrls.sheets.front_bust}
                        alt={pack.profile.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="text-sm font-semibold text-sky-400">
                        {pack.profile.name.slice(0, 1)}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-xs font-semibold text-slate-100">
                        {pack.profile.name}
                      </p>
                      {isActive && (
                        <span className="shrink-0 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          適用中
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-400">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5">
                        {pack.profile.style === 'photorealistic' ? '実写系' : 'アニメ調'}
                      </span>
                      <span>動画 {motionCount}/7</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Rights confirmation footer (required for create / import per Section 3.1.4) */}
          <div className="border-t border-slate-800 bg-slate-900/60 p-3">
            <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-relaxed text-slate-300">
              <input
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(e) => setRightsConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-slate-700 bg-slate-950 text-sky-500"
              />
              <span>
                オリジナル素材または許諾済み素材を使用することを確認しました（新規作成・インポート時必須）
              </span>
            </label>
          </div>
        </aside>

        {/* Right Editor Area */}
        <main className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-4xl space-y-6">
            {/* Header Actions for Selected Character */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    {isCreatingNew ? '新規キャラクター作成' : `基本情報 (${selectedPack?.profile.id})`}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    アニメ調（透過WebM推奨）と実写系（シームレスループMP4/WebM）の両方に対応します。
                  </p>
                </div>

                {selectedPack && (
                  <div className="flex items-center gap-2">
                    {selectedPack.profile.id !== activeCharacterId && (
                      <button
                        type="button"
                        onClick={() => void handleSetActive(selectedPack.profile.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        このキャラを適用
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleExport(selectedPack.profile.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" />
                      ZIP出力
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(selectedPack.profile.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300 transition hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      削除
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">キャラクター名</span>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="例: アイリス / リアルキャスター"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">スタイル区分</span>
                  <select
                    value={draft.style}
                    onChange={(e) =>
                      setDraft({ ...draft, style: e.target.value as CharacterStyle })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  >
                    <option value="anime">アニメ調 (anime — 透過WebM推奨)</option>
                    <option value="photorealistic">実写系 (photorealistic — ループMP4/WebM)</option>
                  </select>
                </label>
              </div>

              <label className="mt-4 block space-y-1">
                <span className="text-[11px] text-slate-400">
                  システムプロンプト (`system-prompt.md`)
                </span>
                <textarea
                  rows={6}
                  value={draft.systemPrompt}
                  onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </label>
            </section>

            {/* Assets Section (available once character is saved) */}
            {isCreatingNew ? (
              <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 p-6 text-center text-xs text-slate-400">
                <Sparkles className="mx-auto mb-2 h-5 w-5 text-sky-400" />
                基本情報を「新規作成を保存」すると、キャラクターシート画像・参照音声・ステート別動画を登録できるようになります。
              </div>
            ) : (
              <>
                {/* Motion Videos (7 standard states) */}
                <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                    <Film className="h-4 w-4 text-sky-400" />
                    ステート別モーション動画（最小必須：`idle` + `speaking_neutral`）
                  </h3>
                  <p className="mt-1 text-xs text-slate-400">
                    未登録ステートは発話系→`speaking_neutral`、待機/思考系→`idle` へ自動フォールバックされます。
                  </p>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {MOTION_SLOTS.map(({ state, label, required }) => {
                      const url = selectedPack?.assetUrls.motions[state];
                      return (
                        <div
                          key={state}
                          className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                        >
                          <div className="mb-2 flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-200">{label}</span>
                            {required && (
                              <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-300">
                                必須
                              </span>
                            )}
                          </div>
                          <div className="mb-2 flex h-28 items-center justify-center overflow-hidden rounded-lg border border-slate-800/80 bg-slate-900">
                            {url ? (
                              <video
                                src={url}
                                muted
                                loop
                                autoPlay
                                playsInline
                                className="h-full w-full object-contain"
                              />
                            ) : (
                              <span className="text-[11px] text-slate-500">未登録</span>
                            )}
                          </div>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handlePickAsset({ kind: 'motion', state })}
                              className="flex-1 rounded-lg bg-slate-800 px-2 py-1 text-[11px] text-slate-200 transition hover:bg-slate-700"
                            >
                              {url ? '差し替え' : '動画を選択'}
                            </button>
                            {url && (
                              <button
                                type="button"
                                onClick={() => void handleRemoveAsset({ kind: 'motion', state })}
                                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                              >
                                削除
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Character Sheets (5 slots) */}
                <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                    <ImageIcon className="h-4 w-4 text-violet-400" />
                    キャラクターシート画像（5スロット管理）
                  </h3>
                  <div className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    {SHEET_SLOTS.map(({ key, label, hint }) => {
                      const url = selectedPack?.assetUrls.sheets[key];
                      return (
                        <div
                          key={key}
                          className="flex flex-col rounded-xl border border-slate-800 bg-slate-950/70 p-2.5"
                        >
                          <p className="text-[11px] font-medium text-slate-200">{label}</p>
                          <p className="text-[10px] text-slate-500">{hint}</p>
                          <div className="my-2 flex h-24 items-center justify-center overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
                            {url ? (
                              <img src={url} alt={label} className="h-full w-full object-contain" />
                            ) : (
                              <span className="text-[10px] text-slate-600">未登録</span>
                            )}
                          </div>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              onClick={() => void handlePickAsset({ kind: 'sheet', key })}
                              className="flex-1 rounded bg-slate-800 py-1 text-[10px] text-slate-200 hover:bg-slate-700"
                            >
                              選択
                            </button>
                            {url && (
                              <button
                                type="button"
                                onClick={() => void handleRemoveAsset({ kind: 'sheet', key })}
                                className="rounded bg-rose-500/15 px-1.5 py-1 text-[10px] text-rose-300 hover:bg-rose-500/25"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Reference Voice */}
                <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                        <Mic className="h-4 w-4 text-emerald-400" />
                        参照音声 (`voices/reference.wav`)
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-400">
                        Irodori-TTS などのゼロショット音声クローン用リファレンス音声を登録できます。
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handlePickAsset({ kind: 'voice' })}
                        className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-slate-700"
                      >
                        音声ファイルを選択
                      </button>
                      {selectedPack?.assetUrls.referenceVoice && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveAsset({ kind: 'voice' })}
                          className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300"
                        >
                          削除
                        </button>
                      )}
                    </div>
                  </div>
                  {selectedPack?.assetUrls.referenceVoice && (
                    <audio
                      controls
                      src={selectedPack.assetUrls.referenceVoice}
                      className="mt-3 w-full"
                    />
                  )}
                </section>
              </>
            )}

            {/* Provider Voice Overrides */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
              <h3 className="text-sm font-semibold text-slate-100">
                プロバイダー別 音声上書き設定 (`voiceOverride`)
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                空欄の項目はアプリ全体設定（設定画面の値）が使われます。
              </p>

              <div className="mt-4 grid gap-4 md:grid-cols-3">
                {/* Irodori Override */}
                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <p className="text-xs font-semibold text-sky-300">Irodori-TTS</p>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-400">ボイス名 (voice)</span>
                    <input
                      type="text"
                      value={draft.voiceOverride.irodori?.voice ?? ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          voiceOverride: {
                            ...draft.voiceOverride,
                            irodori: {
                              ...draft.voiceOverride.irodori,
                              voice: e.target.value || undefined,
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-100"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-400">話速 (speed)</span>
                    <input
                      type="number"
                      step={0.05}
                      value={draft.voiceOverride.irodori?.speed ?? ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          voiceOverride: {
                            ...draft.voiceOverride,
                            irodori: {
                              ...draft.voiceOverride.irodori,
                              speed: e.target.value ? Number(e.target.value) : undefined,
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-100"
                    />
                  </label>
                </div>

                {/* VOICEVOX Override */}
                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <p className="text-xs font-semibold text-emerald-300">VOICEVOX</p>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-400">話者ID (speakerId)</span>
                    <input
                      type="number"
                      value={draft.voiceOverride.voicevox?.speakerId ?? ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          voiceOverride: {
                            ...draft.voiceOverride,
                            voicevox: {
                              ...draft.voiceOverride.voicevox,
                              speakerId: e.target.value ? Number(e.target.value) : undefined,
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-100"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-400">話速 (speedScale)</span>
                    <input
                      type="number"
                      step={0.05}
                      value={draft.voiceOverride.voicevox?.speedScale ?? ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          voiceOverride: {
                            ...draft.voiceOverride,
                            voicevox: {
                              ...draft.voiceOverride.voicevox,
                              speedScale: e.target.value ? Number(e.target.value) : undefined,
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-100"
                    />
                  </label>
                </div>

                {/* Gemini TTS Override */}
                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <p className="text-xs font-semibold text-amber-300">Gemini TTS</p>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-400">ボイス名 (voiceName)</span>
                    <input
                      type="text"
                      value={draft.voiceOverride.gemini_tts?.voiceName ?? ''}
                      placeholder="Kore / Charon / Puck..."
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          voiceOverride: {
                            ...draft.voiceOverride,
                            gemini_tts: {
                              ...draft.voiceOverride.gemini_tts,
                              voiceName: e.target.value || undefined,
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-100"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-400">スタイル指示</span>
                    <input
                      type="text"
                      value={draft.voiceOverride.gemini_tts?.styleInstruction ?? ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          voiceOverride: {
                            ...draft.voiceOverride,
                            gemini_tts: {
                              ...draft.voiceOverride.gemini_tts,
                              styleInstruction: e.target.value || undefined,
                            },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-100"
                    />
                  </label>
                </div>
              </div>
            </section>

            {/* Tag Mapping Editor */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
              <h3 className="text-sm font-semibold text-slate-100">
                タグ→モーション マッピング (`tagMapping`)
              </h3>
              <div className="mt-3 space-y-2">
                {Object.entries(draft.tagMapping).map(([tag, targetState]) => (
                  <div key={tag} className="flex items-center gap-2">
                    <span className="w-48 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-sky-300">
                      [{tag}]
                    </span>
                    <select
                      value={targetState}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          tagMapping: {
                            ...draft.tagMapping,
                            [tag]: e.target.value as AvatarState,
                          },
                        })
                      }
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
                    >
                      {AVATAR_STATES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...draft.tagMapping };
                        delete next[tag];
                        setDraft({ ...draft, tagMapping: next });
                      }}
                      className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs text-rose-300"
                    >
                      削除
                    </button>
                  </div>
                ))}

                <div className="flex items-center gap-2 pt-2">
                  <input
                    type="text"
                    value={newTagKey}
                    onChange={(e) => setNewTagKey(e.target.value)}
                    placeholder="例: emotion:excited"
                    className="w-48 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-100"
                  />
                  <select
                    value={newTagState}
                    onChange={(e) => setNewTagState(e.target.value as AvatarState)}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100"
                  >
                    {AVATAR_STATES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const clean = newTagKey.trim().toLowerCase();
                      if (!clean.includes(':')) return;
                      setDraft({
                        ...draft,
                        tagMapping: { ...draft.tagMapping, [clean]: newTagState },
                      });
                      setNewTagKey('');
                    }}
                    className="rounded-lg bg-slate-800 px-3 py-1 text-xs text-slate-100 hover:bg-slate-700"
                  >
                    追加
                  </button>
                </div>
              </div>
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
