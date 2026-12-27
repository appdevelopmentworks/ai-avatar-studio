export type AvatarState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking_neutral'
  | 'speaking_serious'
  | 'speaking_smile'
  | 'explaining';

export const AVATAR_STATES: readonly AvatarState[] = [
  'idle',
  'listening',
  'thinking',
  'speaking_neutral',
  'speaking_serious',
  'speaking_smile',
  'explaining',
] as const;

export const SPEAKING_AVATAR_STATES: readonly AvatarState[] = [
  'speaking_neutral',
  'speaking_serious',
  'speaking_smile',
  'explaining',
] as const;

export type CharacterStyle = 'anime' | 'photorealistic';

export type LLMProviderId = 'ollama' | 'gemini' | 'openrouter' | 'openai_compatible';
export type TTSProviderId = 'irodori' | 'voicevox' | 'gemini_tts';
export type STTProviderId = 'faster_whisper_local' | 'gemini_audio' | 'web_speech';
export type EmbeddingProviderId = 'ollama' | 'gemini' | 'openai_compatible' | 'keyword_only';
export type ProfilePresetId = 'local' | 'cloud' | 'hybrid' | 'custom';

export type RagScope = 'global' | 'character' | 'session';
export type RagSourceFormat = 'pdf' | 'markdown' | 'text';
export type RagDocumentStatus = 'ready' | 'indexing' | 'error';
export type RagRetrievalMode = 'hybrid' | 'vector' | 'keyword' | 'fulltext' | 'none';

export type SecretKeyName =
  | 'GEMINI_API_KEY'
  | 'OPENROUTER_API_KEY'
  | 'OPENAI_COMPATIBLE_API_KEY'
  | 'TAVILY_API_KEY';

export type WebSearchProviderId = 'gemini_grounding' | 'tavily';

export type ManagedRuntimeId = 'faster_whisper' | 'irodori_tts';

export type ManagedRuntimeAccelerator = 'cpu' | 'cuda';

export type ManagedRuntimeStatus =
  | 'not_installed'
  | 'installing'
  | 'stopped'
  | 'starting'
  | 'running'
  | 'error';

export interface ManagedRuntimeState {
  id: ManagedRuntimeId;
  status: ManagedRuntimeStatus;
  installed: boolean;
  installDir: string;
  port: number;
  accelerator: ManagedRuntimeAccelerator;
  autoStart: boolean;
  pid: number | null;
  lastError: string | null;
}

export interface ManagedRuntimeLogEvent {
  id: ManagedRuntimeId;
  line: string;
  stream: 'stdout' | 'stderr' | 'system';
  timestamp: number;
}

export type SecretStatusMap = Record<SecretKeyName, boolean>;

export interface AppSettings {
  schemaVersion: number;
  activeProfilePreset: ProfilePresetId;
  activeCharacterId: string;
  dataRootPath: string;
  window: {
    mode: 'normal' | 'pet';
    alwaysOnTop: boolean;
    showSubtitles: boolean;
    backgroundMode: 'scene' | 'solid' | 'transparent';
  };
  llm: {
    provider: LLMProviderId;
    fallbackToCloudOnError: boolean;
    firstTokenTimeoutMs: number;
    maxHistoryTurns: number;
    webSearch: {
      enabled: boolean;
      provider: WebSearchProviderId;
      maxResults: number;
    };
    memory: {
      enabled: boolean;
      autoSummarizeEveryMessages: number;
      maxInjectedSummaries: number;
    };
    ollama: {
      baseUrl: string;
      model: string;
      numCtx: number;
      temperature: number;
    };
    gemini: {
      model: string;
      temperature: number;
    };
    openrouter: {
      baseUrl: string;
      model: string;
      temperature: number;
    };
    openai_compatible: {
      baseUrl: string;
      model: string;
      temperature: number;
    };
  };
  tts: {
    provider: TTSProviderId;
    sentenceSplitPattern: string;
    timeoutMs: number;
    irodori: {
      baseUrl: string;
      voice: string;
      referenceAudioPath: string;
      steps: number;
      speed: number;
    };
    voicevox: {
      baseUrl: string;
      speakerId: number;
      speedScale: number;
      pitchScale: number;
    };
    gemini_tts: {
      model: string;
      voiceName: string;
      styleInstruction: string;
    };
  };
  stt: {
    provider: STTProviderId;
    inputMode: 'text' | 'ptt' | 'vad';
    vadSensitivity: number;
    silenceDelayMs: number;
    autoMuteWhileSpeaking: boolean;
    enableBargeIn: boolean;
    faster_whisper_local: {
      baseUrl: string;
      model: string;
      language: string;
    };
    gemini_audio: {
      model: string;
    };
  };
  avatar: {
    crossfadeMs: number;
    realtimeLipSync: {
      enabled: boolean;
      endpointUrl: string;
    };
  };
  rag: {
    enabled: boolean;
    embeddingProvider: EmbeddingProviderId;
    fallbackToCloudOnError: boolean;
    strictMode: boolean;
    topK: number;
    minScore: number;
    chunkSize: number;
    chunkOverlap: number;
    fullTextThresholdChars: number;
    ollama: {
      baseUrl: string;
      model: string;
    };
    gemini: {
      model: string;
    };
    openai_compatible: {
      baseUrl: string;
      model: string;
    };
  };
  runtimes: {
    faster_whisper: {
      port: number;
      accelerator: ManagedRuntimeAccelerator;
      autoStart: boolean;
    };
    irodori_tts: {
      port: number;
      accelerator: ManagedRuntimeAccelerator;
      autoStart: boolean;
    };
  };
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export interface CharacterSheets {
  front_bust?: string;
  face_3_4?: string;
  full_front?: string;
  full_side?: string;
  full_back?: string;
}

export interface CharacterVoiceOverride {
  irodori?: {
    voice?: string;
    referenceAudio?: string;
    steps?: number;
    speed?: number;
  };
  voicevox?: {
    speakerId?: number;
    speedScale?: number;
    pitchScale?: number;
  };
  gemini_tts?: {
    voiceName?: string;
    styleInstruction?: string;
  };
}

export interface CharacterMotions {
  defaultState: AvatarState;
  fallbackSpeakingState: AvatarState;
  states: Partial<Record<AvatarState, string>>;
  tagMapping: Record<string, AvatarState>;
}

export interface CharacterProfile {
  id: string;
  name: string;
  style: CharacterStyle;
  promptFile: string;
  sheets: CharacterSheets;
  voiceOverride: CharacterVoiceOverride;
  motions: CharacterMotions;
}

export interface CharacterAssetUrls {
  sheets: Partial<Record<keyof CharacterSheets, string>>;
  motions: Partial<Record<AvatarState, string>>;
  referenceVoice?: string;
}

export interface CharacterPack {
  profile: CharacterProfile;
  systemPrompt: string;
  assetUrls: CharacterAssetUrls;
}

export interface CharacterSaveInput {
  id?: string;
  name: string;
  style: CharacterStyle;
  systemPrompt: string;
  voiceOverride: CharacterVoiceOverride;
  tagMapping: Record<string, AvatarState>;
  defaultState?: AvatarState;
  fallbackSpeakingState?: AvatarState;
}

export type CharacterAssetSlot =
  | { kind: 'sheet'; key: keyof CharacterSheets }
  | { kind: 'motion'; state: AvatarState }
  | { kind: 'voice' };

export type CharacterImportResult =
  | { ok: true; character: CharacterPack }
  | { ok: false; canceled?: boolean; message?: string };

export type CharacterExportResult =
  | { ok: true; outputPath: string }
  | { ok: false; canceled?: boolean; message?: string };

export interface Session {
  id: string;
  characterId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export type MessageRole = 'user' | 'assistant' | 'system';

export interface RagCitation {
  refIndex: number;
  documentId: string;
  documentTitle: string;
  fileName: string;
  fileFormat: RagSourceFormat;
  locator: string;
  snippet: string;
  score: number;
  retrievalMode: Exclude<RagRetrievalMode, 'none'>;
  cited: boolean;
}

export interface RagDocument {
  id: string;
  title: string;
  fileName: string;
  fileFormat: RagSourceFormat;
  fileSize: number;
  fileHash: string;
  scope: RagScope;
  characterId: string | null;
  sessionId: string | null;
  enabled: boolean;
  status: RagDocumentStatus;
  chunkCount: number;
  totalChars: number;
  pageCount: number | null;
  embeddingProvider: EmbeddingProviderId | null;
  embeddingModel: string | null;
  embeddingDim: number | null;
  errorMessage: string | null;
  warningMessage: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface RagChunkPreview {
  id: string;
  documentId: string;
  chunkIndex: number;
  content: string;
  locator: string;
  pageNumber: number | null;
  sectionTitle: string | null;
  charCount: number;
  hasEmbedding: boolean;
}

export interface RagAddFilesResult {
  ok: boolean;
  canceled?: boolean;
  added: RagDocument[];
  errors: Array<{ fileName: string; message: string }>;
}

export interface RagReindexResult {
  ok: boolean;
  total: number;
  succeeded: number;
  failed: Array<{ documentId: string; title: string; message: string }>;
}

export interface RagSearchPreviewResult {
  mode: RagRetrievalMode;
  hits: RagCitation[];
  warning?: string;
}

export interface MessageMetadata {
  tags?: string[];
  citations?: RagCitation[];
  latencyMs?: number;
  aborted?: boolean;
}

export interface Message {
  id: string;
  sessionId: string;
  role: MessageRole;
  content: string;
  rawContent: string | null;
  provider: string | null;
  model: string | null;
  metadata: MessageMetadata | null;
  createdAt: number;
}

export interface MessageSearchResult {
  message: Message;
  sessionTitle: string;
  characterId: string;
  snippet: string;
}

export interface ChatSendRequest {
  sessionId: string;
  characterId: string;
  content: string;
  skipUserMessageSave?: boolean;
}

export interface ChatSendResponse {
  requestId: string;
  userMessage: Message | null;
}

export type ChatErrorCode =
  | 'CONNECTION_REFUSED'
  | 'TIMEOUT'
  | 'AUTH_ERROR'
  | 'API_ERROR'
  | 'ABORTED'
  | 'UNSUPPORTED_PROVIDER'
  | 'UNKNOWN';

export type ChatStreamEvent =
  | {
      type: 'chunk';
      requestId: string;
      sessionId: string;
      delta: string;
    }
  | {
      type: 'fallback';
      requestId: string;
      sessionId: string;
      fromProvider: LLMProviderId;
      toProvider: LLMProviderId;
      reason: string;
      endpointUrl?: string;
    }
  | {
      type: 'done';
      requestId: string;
      sessionId: string;
      message: Message;
      rawContent: string;
      latencyMs: number;
    }
  | {
      type: 'aborted';
      requestId: string;
      sessionId: string;
      partialMessage: Message | null;
    }
  | {
      type: 'error';
      requestId: string;
      sessionId: string;
      code: ChatErrorCode;
      message: string;
      endpointUrl?: string;
      provider: LLMProviderId;
    };

export interface TTSSynthesizeRequest {
  requestId: string;
  text: string;
  characterId: string;
}

export interface TTSSynthesizeResult {
  ok: true;
  audioBase64: string;
  mimeType: string;
  provider: TTSProviderId;
  latencyMs: number;
  fallbackUsed?: boolean;
  fallbackNotice?: string;
}

export interface TTSSynthesizeError {
  ok: false;
  code: ChatErrorCode;
  provider: TTSProviderId;
  message: string;
  endpointUrl?: string;
}

export type TTSSynthesizeResponse = TTSSynthesizeResult | TTSSynthesizeError;

export interface STTTranscribeRequest {
  audioBase64: string;
  mimeType: string;
  language?: string;
}

export interface STTTranscribeSuccess {
  ok: true;
  text: string;
  provider: STTProviderId;
  latencyMs: number;
  fallbackUsed?: boolean;
  fallbackNotice?: string;
}

export interface STTTranscribeError {
  ok: false;
  code: ChatErrorCode;
  provider: STTProviderId;
  message: string;
  endpointUrl?: string;
}

export type STTTranscribeResponse = STTTranscribeSuccess | STTTranscribeError;

export type WindowMode = 'normal' | 'pet';

export interface ConnectionTestResult {
  ok: boolean;
  provider: string;
  latencyMs: number;
  message: string;
  endpointUrl?: string;
  details?: string;
  sampleAudioBase64?: string;
  sampleMimeType?: string;
}

export interface VoicevoxSpeakerOption {
  id: number;
  label: string;
}

export interface MemorySummary {
  id: string;
  characterId: string;
  sessionId: string | null;
  summaryText: string;
  importance: number;
  createdAt: number;
}

export interface LipSyncRequest {
  audioBase64: string;
  mimeType: string;
  characterId: string;
}

export type LipSyncResponse =
  | {
      ok: true;
      videoBase64: string;
      mimeType: string;
      latencyMs: number;
    }
  | {
      ok: false;
      message: string;
      endpointUrl?: string;
    };

export type HistoryExportFormat = 'json' | 'markdown' | 'html';

export interface HistoryExportResult {
  ok: boolean;
  canceled?: boolean;
  outputPath?: string;
  message?: string;
}

export interface DesktopAPI {
  settings: {
    get: () => Promise<AppSettings>;
    update: (patch: DeepPartial<AppSettings>) => Promise<AppSettings>;
    getResolvedDataRoot: () => Promise<string>;
    selectDataRootDirectory: () => Promise<string | null>;
  };
  secrets: {
    getStatus: () => Promise<SecretStatusMap>;
    set: (key: SecretKeyName, value: string) => Promise<SecretStatusMap>;
    delete: (key: SecretKeyName) => Promise<SecretStatusMap>;
    isEncryptionAvailable: () => Promise<boolean>;
  };
  characters: {
    list: () => Promise<CharacterPack[]>;
    get: (characterId: string) => Promise<CharacterPack | null>;
    setActive: (characterId: string) => Promise<AppSettings>;
    save: (input: CharacterSaveInput) => Promise<CharacterPack>;
    delete: (characterId: string) => Promise<boolean>;
    pickAndAssignAsset: (
      characterId: string,
      slot: CharacterAssetSlot
    ) => Promise<CharacterPack | null>;
    removeAsset: (characterId: string, slot: CharacterAssetSlot) => Promise<CharacterPack | null>;
    importPack: (sourceType: 'folder' | 'zip') => Promise<CharacterImportResult>;
    exportPack: (characterId: string) => Promise<CharacterExportResult>;
  };
  sessions: {
    list: (characterId?: string) => Promise<Session[]>;
    create: (characterId: string, title?: string) => Promise<Session>;
    delete: (sessionId: string) => Promise<boolean>;
    clearMessages: (sessionId: string) => Promise<boolean>;
    updateTitle: (sessionId: string, title: string) => Promise<Session | null>;
    getMessages: (sessionId: string) => Promise<Message[]>;
    searchMessages: (query: string, characterId?: string) => Promise<MessageSearchResult[]>;
    exportAllHistory: (format?: HistoryExportFormat) => Promise<HistoryExportResult>;
    exportSessionHistory: (
      sessionId: string,
      format: HistoryExportFormat
    ) => Promise<HistoryExportResult>;
    clearAllHistory: () => Promise<boolean>;
  };
  memory: {
    list: (characterId: string) => Promise<MemorySummary[]>;
    add: (characterId: string, summaryText: string, importance?: number) => Promise<MemorySummary>;
    delete: (memoryId: string) => Promise<boolean>;
    clear: (characterId?: string) => Promise<boolean>;
    summarizeSession: (sessionId: string, characterId: string) => Promise<MemorySummary | null>;
  };
  lipsync: {
    generate: (request: LipSyncRequest) => Promise<LipSyncResponse>;
    testConnection: (endpointUrl: string) => Promise<ConnectionTestResult>;
  };
  chat: {
    send: (request: ChatSendRequest) => Promise<ChatSendResponse>;
    abort: (requestId: string) => Promise<boolean>;
    onStreamEvent: (listener: (event: ChatStreamEvent) => void) => () => void;
  };
  tts: {
    synthesize: (request: TTSSynthesizeRequest) => Promise<TTSSynthesizeResponse>;
    abort: (requestId: string) => Promise<boolean>;
    abortAll: () => Promise<void>;
    listIrodoriVoices: (baseUrl: string) => Promise<string[]>;
    pickIrodoriReferenceAudio: () => Promise<string | null>;
    uploadIrodoriVoice: (
      baseUrl: string,
      filePath: string,
      voiceId?: string
    ) => Promise<{ ok: boolean; voiceId?: string; message: string }>;
    listVoicevoxSpeakers: (baseUrl: string) => Promise<VoicevoxSpeakerOption[]>;
  };
  stt: {
    transcribe: (request: STTTranscribeRequest) => Promise<STTTranscribeResponse>;
  };
  connection: {
    testLLM: (settingsOverride?: AppSettings) => Promise<ConnectionTestResult>;
    testTTS: (
      settingsOverride?: AppSettings,
      characterId?: string
    ) => Promise<ConnectionTestResult>;
    testSTT: (settingsOverride?: AppSettings) => Promise<ConnectionTestResult>;
    testEmbedding: (settingsOverride?: AppSettings) => Promise<ConnectionTestResult>;
  };
  rag: {
    listDocuments: (filter?: {
      characterId?: string;
      sessionId?: string;
      includeDisabled?: boolean;
    }) => Promise<RagDocument[]>;
    pickAndAddDocuments: (options: {
      scope: RagScope;
      characterId?: string | null;
      sessionId?: string | null;
    }) => Promise<RagAddFilesResult>;
    addDocumentsFromPaths: (options: {
      filePaths: string[];
      scope: RagScope;
      characterId?: string | null;
      sessionId?: string | null;
    }) => Promise<RagAddFilesResult>;
    addDocumentsFromBuffers: (options: {
      files: Array<{ fileName: string; base64: string }>;
      scope: RagScope;
      characterId?: string | null;
      sessionId?: string | null;
    }) => Promise<RagAddFilesResult>;
    getPathForDroppedFile: (file: File) => string;
    updateDocument: (
      documentId: string,
      patch: {
        title?: string;
        enabled?: boolean;
        scope?: RagScope;
        characterId?: string | null;
        sessionId?: string | null;
      }
    ) => Promise<RagDocument | null>;
    deleteDocument: (documentId: string) => Promise<boolean>;
    getDocumentChunks: (documentId: string, limit?: number) => Promise<RagChunkPreview[]>;
    reindexDocument: (documentId: string) => Promise<RagDocument | null>;
    reindexAll: () => Promise<RagReindexResult>;
    testSearch: (params: {
      query: string;
      characterId: string;
      sessionId?: string | null;
    }) => Promise<RagSearchPreviewResult>;
  };
  window: {
    getMode: () => Promise<WindowMode>;
    setMode: (mode: WindowMode) => Promise<WindowMode>;
    setIgnoreMouseEvents: (ignore: boolean) => Promise<void>;
    moveBy: (dx: number, dy: number) => Promise<void>;
    hide: () => Promise<void>;
    onModeChanged: (listener: (mode: WindowMode) => void) => () => void;
  };
  runtimes: {
    getStates: () => Promise<Record<ManagedRuntimeId, ManagedRuntimeState>>;
    install: (
      id: ManagedRuntimeId,
      options: { accelerator: ManagedRuntimeAccelerator }
    ) => Promise<ManagedRuntimeState>;
    uninstall: (id: ManagedRuntimeId) => Promise<ManagedRuntimeState>;
    start: (id: ManagedRuntimeId) => Promise<ManagedRuntimeState>;
    stop: (id: ManagedRuntimeId) => Promise<ManagedRuntimeState>;
    checkPrerequisites: () => Promise<{ hasUv: boolean; hasGit: boolean; hasPython: boolean }>;
    onStatusChanged: (
      listener: (state: ManagedRuntimeState) => void
    ) => () => void;
    onLog: (listener: (event: ManagedRuntimeLogEvent) => void) => () => void;
  };
}

declare global {
  interface Window {
    desktopAPI?: DesktopAPI;
  }
}
