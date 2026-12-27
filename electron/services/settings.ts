import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type {
  AppSettings,
  AvatarState,
  CharacterAssetSlot,
  CharacterAssetUrls,
  CharacterPack,
  CharacterProfile,
  CharacterSaveInput,
  CharacterSheets,
  DeepPartial,
} from '../../shared/types';
import { AVATAR_STATES } from '../../shared/types';

export const DEFAULT_CHARACTER_ID = 'sample-kanna';

interface BootstrapConfig {
  dataRootPath?: string;
}

export function createDefaultSettings(): AppSettings {
  return {
    schemaVersion: 1,
    activeProfilePreset: 'local',
    activeCharacterId: DEFAULT_CHARACTER_ID,
    dataRootPath: '',
    window: {
      mode: 'normal',
      alwaysOnTop: false,
      showSubtitles: true,
      backgroundMode: 'scene',
    },
    llm: {
      provider: 'ollama',
      fallbackToCloudOnError: false,
      firstTokenTimeoutMs: 30000,
      maxHistoryTurns: 20,
      webSearch: {
        enabled: true,
        provider: 'gemini_grounding',
        maxResults: 5,
      },
      memory: {
        enabled: true,
        autoSummarizeEveryMessages: 8,
        maxInjectedSummaries: 8,
      },
      ollama: {
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen4:35b-a3b',
        numCtx: 8192,
        temperature: 0.7,
      },
      gemini: {
        model: 'gemini-3.5-flash-lite',
        temperature: 0.7,
      },
      openrouter: {
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'google/gemini-3.5-flash-lite',
        temperature: 0.7,
      },
      openai_compatible: {
        baseUrl: 'http://127.0.0.1:8000/v1',
        model: 'default',
        temperature: 0.7,
      },
    },
    tts: {
      provider: 'voicevox',
      sentenceSplitPattern: '[。！？\\n]',
      timeoutMs: 15000,
      irodori: {
        baseUrl: 'http://127.0.0.1:8088/v1',
        voice: '',
        referenceAudioPath: '',
        steps: 24,
        speed: 1.0,
      },
      voicevox: {
        baseUrl: 'http://127.0.0.1:50021',
        speakerId: 1,
        speedScale: 1.0,
        pitchScale: 0.0,
      },
      gemini_tts: {
        model: 'gemini-3.8-flash-tts',
        voiceName: 'Kore',
        styleInstruction: '落ち着いた丁寧な口調で自然に話す',
      },
    },
    stt: {
      provider: 'gemini_audio',
      inputMode: 'text',
      vadSensitivity: 0.6,
      silenceDelayMs: 900,
      autoMuteWhileSpeaking: true,
      enableBargeIn: false,
      faster_whisper_local: {
        baseUrl: 'http://127.0.0.1:8001/v1',
        model: 'large-v3-turbo',
        language: 'ja',
      },
      gemini_audio: {
        model: 'gemini-3.5-flash-lite',
      },
    },
    avatar: {
      crossfadeMs: 250,
      realtimeLipSync: {
        enabled: false,
        endpointUrl: '',
      },
    },
    rag: {
      enabled: true,
      embeddingProvider: 'ollama',
      fallbackToCloudOnError: false,
      strictMode: false,
      topK: 5,
      minScore: 0.15,
      chunkSize: 600,
      chunkOverlap: 100,
      fullTextThresholdChars: 4000,
      ollama: {
        baseUrl: 'http://127.0.0.1:11434',
        model: 'bge-m3',
      },
      gemini: {
        model: 'gemini-embedding-001',
      },
      openai_compatible: {
        baseUrl: 'http://127.0.0.1:8000/v1',
        model: 'text-embedding-3-small',
      },
    },
    runtimes: {
      faster_whisper: {
        port: 8001,
        accelerator: 'cpu',
        autoStart: false,
      },
      irodori_tts: {
        port: 8088,
        accelerator: 'cuda',
        autoStart: false,
      },
    },
  };
}

const DEFAULT_SAMPLE_PROFILE: CharacterProfile = {
  id: DEFAULT_CHARACTER_ID,
  name: 'AIカンナ',
  style: 'anime',
  promptFile: 'system-prompt.md',
  sheets: {
    front_bust: 'sheets/front_bust.png',
  },
  voiceOverride: {},
  motions: {
    defaultState: 'idle',
    fallbackSpeakingState: 'speaking_neutral',
    states: {
      idle: 'motions/idle.webm',
      listening: 'motions/listening.webm',
      thinking: 'motions/thinking.webm',
      speaking_neutral: 'motions/speaking_neutral.webm',
      speaking_serious: 'motions/speaking_serious.webm',
      speaking_smile: 'motions/speaking_smile.webm',
      explaining: 'motions/explaining.webm',
    },
    tagMapping: {
      'action:idle': 'idle',
      'action:listening': 'listening',
      'action:thinking': 'thinking',
      'action:explaining': 'explaining',
      'action:speaking': 'speaking_neutral',
      'emotion:neutral': 'speaking_neutral',
      'emotion:serious': 'speaking_serious',
      'emotion:smile': 'speaking_smile',
      'emotion:happy': 'speaking_smile',
    },
  },
};

const DEFAULT_SAMPLE_PROMPT = `# キャラクター設定: AIカンナ

あなたはデスクトップ上でユーザーをサポートする、知的で親しみやすい女性のAIアシスタント「カンナ」です。

## 口調・振る舞い
- 明るく落ち着いた丁寧な話し言葉（「〜ですよ」「〜しましょうね」「お任せください！」）で自然に会話します。
- 回答は簡潔かつ分かりやすく、音声で読み上げても心地よいテンポにします。
- ユーザーに寄り添い、場面に応じて笑顔や真剣な表情を使い分けて応答します。
`;

function deepMerge<T extends object>(base: T, patch: DeepPartial<T>): T {
  const result = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === undefined) continue;
    const baseValue = result[key];
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      baseValue !== null &&
      typeof baseValue === 'object' &&
      !Array.isArray(baseValue)
    ) {
      result[key] = deepMerge(
        baseValue as Record<string, unknown>,
        value as DeepPartial<Record<string, unknown>>
      );
    } else {
      result[key] = value;
    }
  }
  return result as T;
}

function buildAssetUrl(characterId: string, relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const encodedSegments = normalized
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `avatar-asset://${encodeURIComponent(characterId)}/${encodedSegments}`;
}

export class SettingsService {
  private readonly defaultUserDataDir: string;
  private readonly bundledSampleDir: string;
  private readonly bootstrapPath: string;
  private resolvedDataRoot: string;
  private settings: AppSettings;

  constructor(defaultUserDataDir: string, bundledSampleDir: string) {
    this.defaultUserDataDir = defaultUserDataDir;
    this.bundledSampleDir = bundledSampleDir;
    this.bootstrapPath = path.join(defaultUserDataDir, 'bootstrap.json');
    this.resolvedDataRoot = this.resolveInitialDataRoot();
    this.ensureDirectoryLayout(this.resolvedDataRoot);
    this.settings = this.loadSettingsFromDisk();
    this.ensureSampleCharacter();
  }

  private resolveInitialDataRoot(): string {
    try {
      if (fs.existsSync(this.bootstrapPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.bootstrapPath, 'utf-8')) as BootstrapConfig;
        if (parsed.dataRootPath && parsed.dataRootPath.trim()) {
          return path.resolve(parsed.dataRootPath.trim());
        }
      }
    } catch {
      // Fallback to default userData directory
    }
    return path.resolve(this.defaultUserDataDir);
  }

  private writeBootstrapConfig(dataRootPath: string): void {
    fs.mkdirSync(this.defaultUserDataDir, { recursive: true });
    const config: BootstrapConfig = {
      dataRootPath: dataRootPath.trim() ? path.resolve(dataRootPath.trim()) : '',
    };
    fs.writeFileSync(this.bootstrapPath, JSON.stringify(config, null, 2), 'utf-8');
  }

  private ensureDirectoryLayout(root: string): void {
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(root, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(root, 'characters'), { recursive: true });
    fs.mkdirSync(path.join(root, 'knowledge'), { recursive: true });
  }

  private getSettingsFilePath(): string {
    return path.join(this.resolvedDataRoot, 'app-settings.json');
  }

  private loadSettingsFromDisk(): AppSettings {
    const defaults = createDefaultSettings();
    const settingsPath = this.getSettingsFilePath();

    if (!fs.existsSync(settingsPath)) {
      const initial: AppSettings = {
        ...defaults,
        dataRootPath:
          this.resolvedDataRoot === path.resolve(this.defaultUserDataDir)
            ? ''
            : this.resolvedDataRoot,
      };
      this.saveSettingsToDisk(initial);
      return initial;
    }

    try {
      const raw = fs.readFileSync(settingsPath, 'utf-8');
      const parsed = JSON.parse(raw) as DeepPartial<AppSettings>;
      const merged = deepMerge(defaults, parsed);
      merged.dataRootPath =
        this.resolvedDataRoot === path.resolve(this.defaultUserDataDir)
          ? ''
          : this.resolvedDataRoot;

      let migrated = false;
      if (merged.llm.gemini.model === 'gemini-2.5-flash') {
        merged.llm.gemini.model = 'gemini-3.5-flash-lite';
        migrated = true;
      }
      if (merged.stt.gemini_audio.model === 'gemini-2.5-flash') {
        merged.stt.gemini_audio.model = 'gemini-3.5-flash-lite';
        migrated = true;
      }
      if (migrated) {
        this.saveSettingsToDisk(merged);
      }

      return merged;
    } catch {
      this.saveSettingsToDisk(defaults);
      return defaults;
    }
  }

  private saveSettingsToDisk(settings: AppSettings): void {
    fs.mkdirSync(this.resolvedDataRoot, { recursive: true });
    fs.writeFileSync(this.getSettingsFilePath(), JSON.stringify(settings, null, 2), 'utf-8');
  }

  getDataRootPath(): string {
    return this.resolvedDataRoot;
  }

  getCharactersRootPath(): string {
    return path.join(this.resolvedDataRoot, 'characters');
  }

  getKnowledgeRootPath(): string {
    const dir = path.join(this.resolvedDataRoot, 'knowledge');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  getDatabasePath(): string {
    return path.join(this.resolvedDataRoot, 'history.sqlite');
  }

  getSettings(): AppSettings {
    return structuredClone(this.settings);
  }

  updateSettings(patch: DeepPartial<AppSettings>): {
    settings: AppSettings;
    dataRootChanged: boolean;
  } {
    let dataRootChanged = false;

    if (typeof patch.dataRootPath === 'string') {
      const nextResolved = patch.dataRootPath.trim()
        ? path.resolve(patch.dataRootPath.trim())
        : path.resolve(this.defaultUserDataDir);

      if (nextResolved !== this.resolvedDataRoot) {
        this.ensureDirectoryLayout(nextResolved);
        this.resolvedDataRoot = nextResolved;
        this.writeBootstrapConfig(patch.dataRootPath);
        dataRootChanged = true;
      }
    }

    this.settings = deepMerge(this.settings, patch);
    this.settings.dataRootPath =
      this.resolvedDataRoot === path.resolve(this.defaultUserDataDir)
        ? ''
        : this.resolvedDataRoot;
    this.saveSettingsToDisk(this.settings);

    if (dataRootChanged) {
      this.ensureSampleCharacter();
    }

    return {
      settings: this.getSettings(),
      dataRootChanged,
    };
  }

  ensureSampleCharacter(): void {
    const charactersDir = this.getCharactersRootPath();
    fs.mkdirSync(charactersDir, { recursive: true });

    const existingDirs = fs
      .readdirSync(charactersDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .filter((entry) => fs.existsSync(path.join(charactersDir, entry.name, 'profile.json')));

    const sampleTargetDir = path.join(charactersDir, DEFAULT_CHARACTER_ID);

    if (existingDirs.length === 0) {
      fs.mkdirSync(path.join(sampleTargetDir, 'sheets'), { recursive: true });
      fs.mkdirSync(path.join(sampleTargetDir, 'voices'), { recursive: true });
      fs.mkdirSync(path.join(sampleTargetDir, 'motions'), { recursive: true });

      fs.writeFileSync(
        path.join(sampleTargetDir, 'profile.json'),
        JSON.stringify(DEFAULT_SAMPLE_PROFILE, null, 2),
        'utf-8'
      );
      fs.writeFileSync(
        path.join(sampleTargetDir, 'system-prompt.md'),
        DEFAULT_SAMPLE_PROMPT,
        'utf-8'
      );
    }

    // Copy bundled generated sample assets into sample-kanna if missing
    if (fs.existsSync(sampleTargetDir) && fs.existsSync(this.bundledSampleDir)) {
      this.copyMissingAssets(
        path.join(this.bundledSampleDir, 'sheets'),
        path.join(sampleTargetDir, 'sheets')
      );
      this.copyMissingAssets(
        path.join(this.bundledSampleDir, 'motions'),
        path.join(sampleTargetDir, 'motions')
      );
    }
  }

  private copyMissingAssets(srcDir: string, destDir: string): void {
    if (!fs.existsSync(srcDir)) return;
    fs.mkdirSync(destDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      if (!fs.existsSync(destPath)) {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }

  listCharacters(): CharacterPack[] {
    const charactersDir = this.getCharactersRootPath();
    if (!fs.existsSync(charactersDir)) {
      return [];
    }

    const packs: CharacterPack[] = [];
    for (const entry of fs.readdirSync(charactersDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pack = this.getCharacter(entry.name);
      if (pack) {
        packs.push(pack);
      }
    }
    return packs.sort((a, b) => a.profile.name.localeCompare(b.profile.name, 'ja'));
  }

  getCharacter(characterId: string): CharacterPack | null {
    const safeId = path.basename(characterId);
    if (!safeId || safeId !== characterId || safeId.includes('..')) {
      return null;
    }

    const charDir = path.join(this.getCharactersRootPath(), safeId);
    const profilePath = path.join(charDir, 'profile.json');
    if (!fs.existsSync(profilePath)) {
      return null;
    }

    try {
      const profile = JSON.parse(fs.readFileSync(profilePath, 'utf-8')) as CharacterProfile;
      const promptPath = path.resolve(charDir, profile.promptFile || 'system-prompt.md');
      let systemPrompt = DEFAULT_SAMPLE_PROMPT;
      if (promptPath.startsWith(path.resolve(charDir)) && fs.existsSync(promptPath)) {
        systemPrompt = fs.readFileSync(promptPath, 'utf-8');
      }

      const assetUrls: CharacterAssetUrls = {
        sheets: {},
        motions: {},
      };

      const sheetKeys: Array<keyof CharacterSheets> = [
        'front_bust',
        'face_3_4',
        'full_front',
        'full_side',
        'full_back',
      ];
      for (const key of sheetKeys) {
        const rel = profile.sheets?.[key];
        if (!rel) continue;
        const abs = path.resolve(charDir, rel);
        if (abs.startsWith(path.resolve(charDir)) && fs.existsSync(abs)) {
          assetUrls.sheets[key] = buildAssetUrl(profile.id, rel);
        }
      }

      for (const state of AVATAR_STATES) {
        const rel = profile.motions?.states?.[state];
        if (!rel) continue;
        const abs = path.resolve(charDir, rel);
        if (abs.startsWith(path.resolve(charDir)) && fs.existsSync(abs)) {
          assetUrls.motions[state] = buildAssetUrl(profile.id, rel);
        }
      }

      const refVoiceRel = profile.voiceOverride?.irodori?.referenceAudio ?? 'voices/reference.wav';
      const refVoiceAbs = path.resolve(charDir, refVoiceRel);
      if (refVoiceAbs.startsWith(path.resolve(charDir)) && fs.existsSync(refVoiceAbs)) {
        assetUrls.referenceVoice = buildAssetUrl(profile.id, refVoiceRel);
      }

      return {
        profile,
        systemPrompt,
        assetUrls,
      };
    } catch {
      return null;
    }
  }

  private sanitizeCharacterId(raw: string): string {
    const slug = raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    return slug || `char-${crypto.randomBytes(4).toString('hex')}`;
  }

  private allocateUniqueCharacterId(preferred: string): string {
    const base = this.sanitizeCharacterId(preferred);
    const root = this.getCharactersRootPath();
    if (!fs.existsSync(path.join(root, base))) {
      return base;
    }
    for (let i = 2; i < 1000; i += 1) {
      const candidate = `${base}-${i}`;
      if (!fs.existsSync(path.join(root, candidate))) {
        return candidate;
      }
    }
    return `${base}-${crypto.randomBytes(3).toString('hex')}`;
  }

  saveCharacter(input: CharacterSaveInput): CharacterPack {
    const existing = input.id ? this.getCharacter(input.id) : null;
    const id = existing
      ? existing.profile.id
      : this.allocateUniqueCharacterId(input.id || input.name);

    const charDir = path.join(this.getCharactersRootPath(), id);
    fs.mkdirSync(path.join(charDir, 'sheets'), { recursive: true });
    fs.mkdirSync(path.join(charDir, 'voices'), { recursive: true });
    fs.mkdirSync(path.join(charDir, 'motions'), { recursive: true });

    const defaultTagMapping =
      Object.keys(input.tagMapping).length > 0
        ? input.tagMapping
        : { ...DEFAULT_SAMPLE_PROFILE.motions.tagMapping };

    const mergedVoiceOverride = {
      ...input.voiceOverride,
      irodori: {
        ...(existing?.profile.voiceOverride?.irodori ?? {}),
        ...(input.voiceOverride.irodori ?? {}),
      },
    };

    const profile: CharacterProfile = {
      id,
      name: input.name.trim() || id,
      style: input.style === 'photorealistic' ? 'photorealistic' : 'anime',
      promptFile: 'system-prompt.md',
      sheets: existing?.profile.sheets ?? {},
      voiceOverride: mergedVoiceOverride,
      motions: {
        defaultState: input.defaultState ?? existing?.profile.motions.defaultState ?? 'idle',
        fallbackSpeakingState:
          input.fallbackSpeakingState ??
          existing?.profile.motions.fallbackSpeakingState ??
          'speaking_neutral',
        states: existing?.profile.motions.states ?? {},
        tagMapping: defaultTagMapping,
      },
    };

    fs.writeFileSync(path.join(charDir, 'profile.json'), JSON.stringify(profile, null, 2), 'utf-8');
    fs.writeFileSync(
      path.join(charDir, 'system-prompt.md'),
      input.systemPrompt.trim() || DEFAULT_SAMPLE_PROMPT,
      'utf-8'
    );

    const saved = this.getCharacter(id);
    if (!saved) {
      throw new Error('保存したキャラクターの読み込みに失敗しました。');
    }
    return saved;
  }

  deleteCharacter(characterId: string): boolean {
    const all = this.listCharacters();
    if (all.length <= 1) {
      throw new Error('最後の1体のキャラクターは削除できません。');
    }

    const safeId = path.basename(characterId);
    if (!safeId || safeId !== characterId || safeId.includes('..')) {
      return false;
    }

    const charDir = path.join(this.getCharactersRootPath(), safeId);
    if (!fs.existsSync(charDir)) {
      return false;
    }

    fs.rmSync(charDir, { recursive: true, force: true });

    if (this.settings.activeCharacterId === safeId) {
      const remaining = this.listCharacters();
      if (remaining[0]) {
        this.updateSettings({ activeCharacterId: remaining[0].profile.id });
      }
    }

    return true;
  }

  assignCharacterAsset(
    characterId: string,
    slot: CharacterAssetSlot,
    sourceFilePath: string
  ): CharacterPack | null {
    const pack = this.getCharacter(characterId);
    if (!pack || !fs.existsSync(sourceFilePath)) {
      return null;
    }

    const charDir = path.join(this.getCharactersRootPath(), pack.profile.id);
    const ext = path.extname(sourceFilePath).toLowerCase() || '.bin';
    const profile: CharacterProfile = structuredClone(pack.profile);

    if (slot.kind === 'sheet') {
      const rel = `sheets/${slot.key}${ext}`;
      const dest = path.join(charDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(sourceFilePath, dest);
      profile.sheets[slot.key] = rel;
    } else if (slot.kind === 'motion') {
      const rel = `motions/${slot.state}${ext}`;
      const dest = path.join(charDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(sourceFilePath, dest);
      profile.motions.states[slot.state] = rel;
    } else if (slot.kind === 'voice') {
      const rel = `voices/reference${ext}`;
      const dest = path.join(charDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(sourceFilePath, dest);
      profile.voiceOverride.irodori = {
        ...(profile.voiceOverride.irodori ?? {}),
        referenceAudio: rel,
      };
    }

    fs.writeFileSync(path.join(charDir, 'profile.json'), JSON.stringify(profile, null, 2), 'utf-8');
    return this.getCharacter(pack.profile.id);
  }

  removeCharacterAsset(characterId: string, slot: CharacterAssetSlot): CharacterPack | null {
    const pack = this.getCharacter(characterId);
    if (!pack) return null;

    const charDir = path.join(this.getCharactersRootPath(), pack.profile.id);
    const profile: CharacterProfile = structuredClone(pack.profile);

    let relToDelete: string | undefined;
    if (slot.kind === 'sheet') {
      relToDelete = profile.sheets[slot.key];
      delete profile.sheets[slot.key];
    } else if (slot.kind === 'motion') {
      relToDelete = profile.motions.states[slot.state];
      delete profile.motions.states[slot.state];
    } else if (slot.kind === 'voice') {
      relToDelete = profile.voiceOverride.irodori?.referenceAudio ?? 'voices/reference.wav';
      if (profile.voiceOverride.irodori) {
        delete profile.voiceOverride.irodori.referenceAudio;
      }
    }

    if (relToDelete) {
      const abs = path.resolve(charDir, relToDelete);
      if (abs.startsWith(path.resolve(charDir)) && fs.existsSync(abs)) {
        fs.rmSync(abs, { force: true });
      }
    }

    fs.writeFileSync(path.join(charDir, 'profile.json'), JSON.stringify(profile, null, 2), 'utf-8');
    return this.getCharacter(pack.profile.id);
  }

  importCharacterFromFolder(sourceFolderPath: string): CharacterPack {
    const resolvedSrc = path.resolve(sourceFolderPath);
    if (!fs.existsSync(resolvedSrc) || !fs.statSync(resolvedSrc).isDirectory()) {
      throw new Error('インポート元フォルダが見つかりません。');
    }

    // Allow importing either a direct pack dir or a wrapper dir containing a single character subdir
    let packRoot = resolvedSrc;
    if (!fs.existsSync(path.join(packRoot, 'profile.json'))) {
      const subDirs = fs
        .readdirSync(packRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory());
      const matchingSub = subDirs.find((d) =>
        fs.existsSync(path.join(packRoot, d.name, 'profile.json'))
      );
      if (matchingSub) {
        packRoot = path.join(packRoot, matchingSub.name);
      }
    }

    const profilePath = path.join(packRoot, 'profile.json');
    if (!fs.existsSync(profilePath)) {
      throw new Error('profile.json が見つかりません。有効なキャラクターパックを指定してください。');
    }

    const rawProfile = JSON.parse(fs.readFileSync(profilePath, 'utf-8')) as Partial<CharacterProfile>;
    const preferredId = rawProfile.id || rawProfile.name || path.basename(packRoot);
    const allocatedId = this.allocateUniqueCharacterId(preferredId);
    const destDir = path.join(this.getCharactersRootPath(), allocatedId);

    fs.cpSync(packRoot, destDir, { recursive: true });

    const normalizedProfile: CharacterProfile = {
      id: allocatedId,
      name: rawProfile.name?.trim() || allocatedId,
      style: rawProfile.style === 'photorealistic' ? 'photorealistic' : 'anime',
      promptFile: rawProfile.promptFile || 'system-prompt.md',
      sheets: rawProfile.sheets ?? {},
      voiceOverride: rawProfile.voiceOverride ?? {},
      motions: {
        defaultState: rawProfile.motions?.defaultState ?? 'idle',
        fallbackSpeakingState: rawProfile.motions?.fallbackSpeakingState ?? 'speaking_neutral',
        states: rawProfile.motions?.states ?? {},
        tagMapping:
          rawProfile.motions?.tagMapping && Object.keys(rawProfile.motions.tagMapping).length > 0
            ? rawProfile.motions.tagMapping
            : { ...DEFAULT_SAMPLE_PROFILE.motions.tagMapping },
      },
    };

    fs.writeFileSync(
      path.join(destDir, 'profile.json'),
      JSON.stringify(normalizedProfile, null, 2),
      'utf-8'
    );

    const promptPath = path.join(destDir, normalizedProfile.promptFile);
    if (!fs.existsSync(promptPath)) {
      fs.writeFileSync(promptPath, DEFAULT_SAMPLE_PROMPT, 'utf-8');
    }

    const imported = this.getCharacter(allocatedId);
    if (!imported) {
      throw new Error('インポートしたキャラクターの読み込みに失敗しました。');
    }
    return imported;
  }

  importCharacterFromZip(zipFilePath: string): CharacterPack {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-avatar-import-'));
    try {
      const zip = new AdmZip(zipFilePath);
      const entries = zip.getEntries();

      // Safe extraction with Zip-Slip prevention
      for (const entry of entries) {
        const entryName = entry.entryName.replace(/\\/g, '/');
        const destPath = path.resolve(tempDir, entryName);
        const rel = path.relative(tempDir, destPath);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          throw new Error(`不正なZIPパスが検出されました: ${entry.entryName}`);
        }
        if (entry.isDirectory) {
          fs.mkdirSync(destPath, { recursive: true });
        } else {
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          fs.writeFileSync(destPath, entry.getData());
        }
      }

      return this.importCharacterFromFolder(tempDir);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  exportCharacterToZip(characterId: string, outputZipPath: string): string {
    const pack = this.getCharacter(characterId);
    if (!pack) {
      throw new Error(`キャラクター '${characterId}' が見つかりません。`);
    }

    const charDir = path.join(this.getCharactersRootPath(), pack.profile.id);
    const zip = new AdmZip();
    zip.addLocalFolder(charDir, pack.profile.id);
    fs.mkdirSync(path.dirname(outputZipPath), { recursive: true });
    zip.writeZip(outputZipPath);
    return outputZipPath;
  }

  resolveCharacterAssetPath(characterId: string, relativeAssetPath: string): string | null {
    const safeId = path.basename(characterId);
    if (!safeId || safeId !== characterId || safeId.includes('..')) {
      return null;
    }

    const charRoot = path.resolve(this.getCharactersRootPath(), safeId);
    const normalizedRel = relativeAssetPath.replace(/^\/+/, '');
    const candidate = path.resolve(charRoot, normalizedRel);

    const relativeCheck = path.relative(charRoot, candidate);
    if (
      relativeCheck.startsWith('..') ||
      path.isAbsolute(relativeCheck) ||
      !fs.existsSync(candidate) ||
      !fs.statSync(candidate).isFile()
    ) {
      return null;
    }

    return candidate;
  }
}
