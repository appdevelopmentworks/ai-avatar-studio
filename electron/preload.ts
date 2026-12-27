import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type {
  AppSettings,
  CharacterAssetSlot,
  CharacterSaveInput,
  ChatSendRequest,
  ChatStreamEvent,
  DeepPartial,
  DesktopAPI,
  HistoryExportFormat,
  LipSyncRequest,
  ManagedRuntimeAccelerator,
  ManagedRuntimeId,
  ManagedRuntimeLogEvent,
  ManagedRuntimeState,
  RagScope,
  SecretKeyName,
  STTTranscribeRequest,
  TTSSynthesizeRequest,
  WindowMode,
} from '../shared/types';

const desktopAPI: DesktopAPI = {
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch: DeepPartial<AppSettings>) => ipcRenderer.invoke('settings:update', patch),
    getResolvedDataRoot: () => ipcRenderer.invoke('settings:get-data-root'),
    selectDataRootDirectory: () => ipcRenderer.invoke('settings:select-data-root'),
  },
  secrets: {
    getStatus: () => ipcRenderer.invoke('secrets:get-status'),
    set: (key: SecretKeyName, value: string) => ipcRenderer.invoke('secrets:set', key, value),
    delete: (key: SecretKeyName) => ipcRenderer.invoke('secrets:delete', key),
    isEncryptionAvailable: () => ipcRenderer.invoke('secrets:is-available'),
  },
  characters: {
    list: () => ipcRenderer.invoke('characters:list'),
    get: (characterId: string) => ipcRenderer.invoke('characters:get', characterId),
    setActive: (characterId: string) => ipcRenderer.invoke('characters:set-active', characterId),
    save: (input: CharacterSaveInput) => ipcRenderer.invoke('characters:save', input),
    delete: (characterId: string) => ipcRenderer.invoke('characters:delete', characterId),
    pickAndAssignAsset: (characterId: string, slot: CharacterAssetSlot) =>
      ipcRenderer.invoke('characters:pick-asset', characterId, slot),
    removeAsset: (characterId: string, slot: CharacterAssetSlot) =>
      ipcRenderer.invoke('characters:remove-asset', characterId, slot),
    importPack: (sourceType: 'folder' | 'zip') =>
      ipcRenderer.invoke('characters:import', sourceType),
    exportPack: (characterId: string) => ipcRenderer.invoke('characters:export', characterId),
  },
  sessions: {
    list: (characterId?: string) => ipcRenderer.invoke('sessions:list', characterId),
    create: (characterId: string, title?: string) =>
      ipcRenderer.invoke('sessions:create', characterId, title),
    delete: (sessionId: string) => ipcRenderer.invoke('sessions:delete', sessionId),
    clearMessages: (sessionId: string) =>
      ipcRenderer.invoke('sessions:clear-messages', sessionId),
    updateTitle: (sessionId: string, title: string) =>
      ipcRenderer.invoke('sessions:update-title', sessionId, title),
    getMessages: (sessionId: string) => ipcRenderer.invoke('sessions:get-messages', sessionId),
    searchMessages: (query: string, characterId?: string) =>
      ipcRenderer.invoke('sessions:search-messages', query, characterId),
    exportAllHistory: (format?: HistoryExportFormat) =>
      ipcRenderer.invoke('sessions:export-history', format),
    exportSessionHistory: (sessionId: string, format: HistoryExportFormat) =>
      ipcRenderer.invoke('sessions:export-session', sessionId, format),
    clearAllHistory: () => ipcRenderer.invoke('sessions:clear-all'),
  },
  memory: {
    list: (characterId: string) => ipcRenderer.invoke('memory:list', characterId),
    add: (characterId: string, summaryText: string, importance?: number) =>
      ipcRenderer.invoke('memory:add', characterId, summaryText, importance),
    delete: (memoryId: string) => ipcRenderer.invoke('memory:delete', memoryId),
    clear: (characterId?: string) => ipcRenderer.invoke('memory:clear', characterId),
    summarizeSession: (sessionId: string, characterId: string) =>
      ipcRenderer.invoke('memory:summarize-session', sessionId, characterId),
  },
  lipsync: {
    generate: (request: LipSyncRequest) => ipcRenderer.invoke('lipsync:generate', request),
    testConnection: (endpointUrl: string) => ipcRenderer.invoke('lipsync:test', endpointUrl),
  },
  chat: {
    send: (request: ChatSendRequest) => ipcRenderer.invoke('chat:send', request),
    abort: (requestId: string) => ipcRenderer.invoke('chat:abort', requestId),
    onStreamEvent: (listener: (event: ChatStreamEvent) => void) => {
      const handler = (_event: IpcRendererEvent, payload: ChatStreamEvent) => {
        listener(payload);
      };
      ipcRenderer.on('chat:stream-event', handler);
      return () => {
        ipcRenderer.removeListener('chat:stream-event', handler);
      };
    },
  },
  tts: {
    synthesize: (request: TTSSynthesizeRequest) => ipcRenderer.invoke('tts:synthesize', request),
    abort: (requestId: string) => ipcRenderer.invoke('tts:abort', requestId),
    abortAll: () => ipcRenderer.invoke('tts:abort-all'),
    listIrodoriVoices: (baseUrl: string) => ipcRenderer.invoke('tts:list-irodori-voices', baseUrl),
    pickIrodoriReferenceAudio: () => ipcRenderer.invoke('tts:pick-irodori-ref-audio'),
    uploadIrodoriVoice: (baseUrl: string, filePath: string, voiceId?: string) =>
      ipcRenderer.invoke('tts:upload-irodori-voice', baseUrl, filePath, voiceId),
    listVoicevoxSpeakers: (baseUrl: string) =>
      ipcRenderer.invoke('tts:list-voicevox-speakers', baseUrl),
  },
  stt: {
    transcribe: (request: STTTranscribeRequest) => ipcRenderer.invoke('stt:transcribe', request),
  },
  connection: {
    testLLM: (settingsOverride?: AppSettings) =>
      ipcRenderer.invoke('connection:test-llm', settingsOverride),
    testTTS: (settingsOverride?: AppSettings, characterId?: string) =>
      ipcRenderer.invoke('connection:test-tts', settingsOverride, characterId),
    testSTT: (settingsOverride?: AppSettings) =>
      ipcRenderer.invoke('connection:test-stt', settingsOverride),
    testEmbedding: (settingsOverride?: AppSettings) =>
      ipcRenderer.invoke('connection:test-embedding', settingsOverride),
  },
  rag: {
    listDocuments: (filter?: {
      characterId?: string;
      sessionId?: string;
      includeDisabled?: boolean;
    }) => ipcRenderer.invoke('rag:list', filter),
    pickAndAddDocuments: (options: {
      scope: RagScope;
      characterId?: string | null;
      sessionId?: string | null;
    }) => ipcRenderer.invoke('rag:pick-add', options),
    addDocumentsFromPaths: (options: {
      filePaths: string[];
      scope: RagScope;
      characterId?: string | null;
      sessionId?: string | null;
    }) => ipcRenderer.invoke('rag:add-paths', options),
    addDocumentsFromBuffers: (options: {
      files: Array<{ fileName: string; base64: string }>;
      scope: RagScope;
      characterId?: string | null;
      sessionId?: string | null;
    }) => ipcRenderer.invoke('rag:add-buffers', options),
    getPathForDroppedFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return '';
      }
    },
    updateDocument: (
      documentId: string,
      patch: {
        title?: string;
        enabled?: boolean;
        scope?: RagScope;
        characterId?: string | null;
        sessionId?: string | null;
      }
    ) => ipcRenderer.invoke('rag:update', documentId, patch),
    deleteDocument: (documentId: string) => ipcRenderer.invoke('rag:delete', documentId),
    getDocumentChunks: (documentId: string, limit?: number) =>
      ipcRenderer.invoke('rag:get-chunks', documentId, limit),
    reindexDocument: (documentId: string) => ipcRenderer.invoke('rag:reindex', documentId),
    reindexAll: () => ipcRenderer.invoke('rag:reindex-all'),
    testSearch: (params: {
      query: string;
      characterId: string;
      sessionId?: string | null;
    }) => ipcRenderer.invoke('rag:test-search', params),
  },
  window: {
    getMode: () => ipcRenderer.invoke('window:get-mode'),
    setMode: (mode: WindowMode) => ipcRenderer.invoke('window:set-mode', mode),
    setIgnoreMouseEvents: (ignore: boolean) =>
      ipcRenderer.invoke('window:set-ignore-mouse-events', ignore),
    moveBy: (dx: number, dy: number) => ipcRenderer.invoke('window:move-by', dx, dy),
    hide: () => ipcRenderer.invoke('window:hide'),
    onModeChanged: (listener: (mode: WindowMode) => void) => {
      const handler = (_event: IpcRendererEvent, mode: WindowMode) => {
        listener(mode);
      };
      ipcRenderer.on('window:mode-changed', handler);
      return () => {
        ipcRenderer.removeListener('window:mode-changed', handler);
      };
    },
  },
  runtimes: {
    getStates: () => ipcRenderer.invoke('runtimes:get-states'),
    install: (id: ManagedRuntimeId, options: { accelerator: ManagedRuntimeAccelerator }) =>
      ipcRenderer.invoke('runtimes:install', id, options),
    uninstall: (id: ManagedRuntimeId) => ipcRenderer.invoke('runtimes:uninstall', id),
    start: (id: ManagedRuntimeId) => ipcRenderer.invoke('runtimes:start', id),
    stop: (id: ManagedRuntimeId) => ipcRenderer.invoke('runtimes:stop', id),
    checkPrerequisites: () => ipcRenderer.invoke('runtimes:check-prerequisites'),
    onStatusChanged: (listener: (state: ManagedRuntimeState) => void) => {
      const handler = (_event: IpcRendererEvent, state: ManagedRuntimeState) => {
        listener(state);
      };
      ipcRenderer.on('runtimes:status-changed', handler);
      return () => {
        ipcRenderer.removeListener('runtimes:status-changed', handler);
      };
    },
    onLog: (listener: (event: ManagedRuntimeLogEvent) => void) => {
      const handler = (_event: IpcRendererEvent, payload: ManagedRuntimeLogEvent) => {
        listener(payload);
      };
      ipcRenderer.on('runtimes:log', handler);
      return () => {
        ipcRenderer.removeListener('runtimes:log', handler);
      };
    },
  },
};

contextBridge.exposeInMainWorld('desktopAPI', desktopAPI);
