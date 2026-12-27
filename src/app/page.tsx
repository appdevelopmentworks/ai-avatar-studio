'use client';

import {
  BookOpen,
  EyeOff,
  Globe,
  GripHorizontal,
  History,
  Maximize2,
  Mic,
  MicOff,
  PanelRightClose,
  PanelRightOpen,
  PictureInPicture2,
  Settings,
  Square,
  Subtitles,
  UserCircle2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AvatarState, ChatStreamEvent, HistoryExportFormat } from '../../shared/types';
import { SPEAKING_AVATAR_STATES } from '../../shared/types';
import { AvatarPlayer } from '../components/AvatarPlayer';
import { ChatPane, type VoiceInputMode } from '../components/ChatPane';
import { KnowledgeDrawer } from '../components/KnowledgeDrawer';
import { SessionDrawer } from '../components/SessionDrawer';
import { SubtitleBar } from '../components/SubtitleBar';
import { ToastBanner } from '../components/ToastBanner';
import { GaplessAudioQueue } from '../lib/audioQueue';
import { resolveAvatarStateFromTag, StreamTagParser } from '../lib/streamParser';
import {
  PushToTalkRecorder,
  SileroVadManager,
  startWebSpeechOnce,
} from '../lib/vad';
import { useAvatarStore } from '../store/useAvatarStore';
import { useChatStore } from '../store/useChatStore';
import { useUiStore } from '../store/useUiStore';

function isSpeakingState(state: AvatarState): boolean {
  return (SPEAKING_AVATAR_STATES as readonly string[]).includes(state);
}

export default function MainDialoguePage() {
  const isChatPaneOpen = useUiStore((s) => s.isChatPaneOpen);
  const toggleChatPane = useUiStore((s) => s.toggleChatPane);
  const isSessionDrawerOpen = useUiStore((s) => s.isSessionDrawerOpen);
  const setSessionDrawerOpen = useUiStore((s) => s.setSessionDrawerOpen);
  const isKnowledgeDrawerOpen = useUiStore((s) => s.isKnowledgeDrawerOpen);
  const setKnowledgeDrawerOpen = useUiStore((s) => s.setKnowledgeDrawerOpen);
  const isAudioMuted = useUiStore((s) => s.isAudioMuted);
  const toggleAudioMuted = useUiStore((s) => s.toggleAudioMuted);
  const settings = useUiStore((s) => s.settings);
  const setSettings = useUiStore((s) => s.setSettings);
  const setSecretStatus = useUiStore((s) => s.setSecretStatus);
  const addToast = useUiStore((s) => s.addToast);

  const characters = useAvatarStore((s) => s.characters);
  const activeCharacterId = useAvatarStore((s) => s.activeCharacterId);
  const currentState = useAvatarStore((s) => s.currentState);
  const activeTags = useAvatarStore((s) => s.activeTags);
  const setCharacters = useAvatarStore((s) => s.setCharacters);
  const setActiveCharacterId = useAvatarStore((s) => s.setActiveCharacterId);
  const setAvatarState = useAvatarStore((s) => s.setAvatarState);
  const setActiveTags = useAvatarStore((s) => s.setActiveTags);
  const appendTag = useAvatarStore((s) => s.appendTag);
  const setRenderMode = useAvatarStore((s) => s.setRenderMode);

  const sessions = useChatStore((s) => s.sessions);
  const activeSessionId = useChatStore((s) => s.activeSessionId);
  const messages = useChatStore((s) => s.messages);
  const streamingText = useChatStore((s) => s.streamingText);
  const isStreaming = useChatStore((s) => s.isStreaming);
  const activeRequestId = useChatStore((s) => s.activeRequestId);
  const lastFailedPrompt = useChatStore((s) => s.lastFailedPrompt);
  const searchQuery = useChatStore((s) => s.searchQuery);
  const searchResults = useChatStore((s) => s.searchResults);
  const isSearching = useChatStore((s) => s.isSearching);

  const setSessions = useChatStore((s) => s.setSessions);
  const setActiveSessionId = useChatStore((s) => s.setActiveSessionId);
  const setMessages = useChatStore((s) => s.setMessages);
  const appendMessage = useChatStore((s) => s.appendMessage);
  const startStreaming = useChatStore((s) => s.startStreaming);
  const appendStreamingText = useChatStore((s) => s.appendStreamingText);
  const finishStreaming = useChatStore((s) => s.finishStreaming);
  const setLastFailedPrompt = useChatStore((s) => s.setLastFailedPrompt);
  const setSearchState = useChatStore((s) => s.setSearchState);

  const [filterByCharacter, setFilterByCharacter] = useState(true);
  const [desktopMissing, setDesktopMissing] = useState(false);
  const [activeRagDocCount, setActiveRagDocCount] = useState(0);

  // Pet Mode state
  const [isPetMode, setIsPetMode] = useState(false);
  const [isPetHovered, setIsPetHovered] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  // Voice / VAD / STT state
  const [inputMode, setInputMode] = useState<VoiceInputMode>('text');
  const [isMicActive, setIsMicActive] = useState(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [lipSyncVideoUrl, setLipSyncVideoUrl] = useState<string | null>(null);
  const lipSyncObjectUrlRef = useRef<string | null>(null);

  const parserRef = useRef<StreamTagParser | null>(null);
  const audioQueueRef = useRef<GaplessAudioQueue | null>(null);
  const vadManagerRef = useRef<SileroVadManager | null>(null);
  const pttRecorderRef = useRef<PushToTalkRecorder | null>(null);
  const webSpeechStopRef = useRef<(() => void) | null>(null);
  const currentSpeakingStateRef = useRef<AvatarState>('speaking_neutral');
  const activePromptRef = useRef<{ sessionId: string; characterId: string; content: string } | null>(
    null
  );

  const activeCharacter = useMemo(
    () => characters.find((c) => c.profile.id === activeCharacterId) ?? characters[0] ?? null,
    [characters, activeCharacterId]
  );

  const activeCharacterRef = useRef(activeCharacter);
  activeCharacterRef.current = activeCharacter;

  const isAiSpeaking = isStreaming || isAudioPlaying;
  const isMicAutoMuted =
    isAiSpeaking &&
    Boolean(settings?.stt.autoMuteWhileSpeaking ?? true) &&
    !Boolean(settings?.stt.enableBargeIn ?? false);

  // Detect Pet Mode from URL query (?mode=pet) and toggle transparent html class
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const pet = params.get('mode') === 'pet';
    setIsPetMode(pet);
    if (pet) {
      document.documentElement.classList.add('pet-mode');
    } else {
      document.documentElement.classList.remove('pet-mode');
    }
    return () => {
      document.documentElement.classList.remove('pet-mode');
    };
  }, []);

  // Keep VAD echo suppression synchronized with AI speaking state
  useEffect(() => {
    vadManagerRef.current?.setAiSpeaking(isAiSpeaking);
  }, [isAiSpeaking]);

  // Initialize GaplessAudioQueue once
  useEffect(() => {
    const queue = new GaplessAudioQueue({
      synthesize: async (requestId, text) => {
        const api = window.desktopAPI;
        if (!api) {
          return {
            ok: false,
            code: 'UNKNOWN',
            provider: 'voicevox',
            message: 'Desktop API が利用できません。',
          };
        }
        const characterId =
          activeCharacterRef.current?.profile.id ||
          useAvatarStore.getState().activeCharacterId ||
          'sample-hayato';
        return api.tts.synthesize({ requestId, text, characterId });
      },
      onCancelAll: () => {
        setIsAudioPlaying(false);
        if (lipSyncObjectUrlRef.current) {
          URL.revokeObjectURL(lipSyncObjectUrlRef.current);
          lipSyncObjectUrlRef.current = null;
        }
        setLipSyncVideoUrl(null);
        void window.desktopAPI?.tts.abortAll();
      },
      onSentenceStart: (sentence) => {
        setIsAudioPlaying(true);
        setAvatarState(sentence.avatarState);

        // Optional Phase 4 external real-time lip-sync API hook (MuseTalk etc.)
        const currentSettings = useUiStore.getState().settings;
        const lipSyncCfg = currentSettings?.avatar.realtimeLipSync;
        if (
          lipSyncCfg?.enabled &&
          lipSyncCfg.endpointUrl.trim() &&
          sentence.audioBase64 &&
          window.desktopAPI
        ) {
          const characterId =
            activeCharacterRef.current?.profile.id ||
            useAvatarStore.getState().activeCharacterId ||
            'sample-kanna';
          void window.desktopAPI.lipsync
            .generate({
              audioBase64: sentence.audioBase64,
              mimeType: sentence.mimeType ?? 'audio/wav',
              characterId,
            })
            .then((res) => {
              if (!res.ok) return;
              const binary = window.atob(res.videoBase64);
              const bytes = new Uint8Array(binary.length);
              for (let i = 0; i < binary.length; i += 1) {
                bytes[i] = binary.charCodeAt(i);
              }
              const blobUrl = URL.createObjectURL(new Blob([bytes], { type: res.mimeType }));
              if (lipSyncObjectUrlRef.current) {
                URL.revokeObjectURL(lipSyncObjectUrlRef.current);
              }
              lipSyncObjectUrlRef.current = blobUrl;
              setLipSyncVideoUrl(blobUrl);
            })
            .catch(() => undefined);
        }
      },
      onFallbackNotice: (notice) => {
        addToast({
          kind: 'info',
          title: 'TTS クラウドフォールバック',
          description: notice,
        });
      },
      onError: (err) => {
        const title =
          err.code === 'CONNECTION_REFUSED'
            ? 'TTSサーバーに接続できません'
            : err.code === 'TIMEOUT'
              ? '音声合成タイムアウト'
              : '音声合成エラー';
        addToast({
          kind: 'error',
          title,
          description: err.message,
          endpointUrl: err.endpointUrl,
        });
      },
      onDrain: () => {
        setIsAudioPlaying(false);
        if (lipSyncObjectUrlRef.current) {
          URL.revokeObjectURL(lipSyncObjectUrlRef.current);
          lipSyncObjectUrlRef.current = null;
        }
        setLipSyncVideoUrl(null);
        if (!useChatStore.getState().isStreaming) {
          const defaultState = activeCharacterRef.current?.profile.motions.defaultState ?? 'idle';
          setAvatarState(defaultState);
        }
      },
    });

    audioQueueRef.current = queue;
    pttRecorderRef.current = new PushToTalkRecorder();

    return () => {
      void queue.dispose();
      audioQueueRef.current = null;
      pttRecorderRef.current?.cancel();
      webSpeechStopRef.current?.();
    };
  }, [addToast, setAvatarState]);

  const refreshSessions = useCallback(
    async (characterId?: string, keepSessionId?: string | null) => {
      const api = window.desktopAPI;
      if (!api) return;
      const list = await api.sessions.list(characterId);
      setSessions(list);

      if (keepSessionId && list.some((s) => s.id === keepSessionId)) {
        setActiveSessionId(keepSessionId);
        return;
      }

      if (list.length > 0) {
        const first = list[0]!;
        setActiveSessionId(first.id);
        const msgs = await api.sessions.getMessages(first.id);
        setMessages(msgs);
      } else {
        const targetCharId =
          characterId || activeCharacterRef.current?.profile.id || 'sample-hayato';
        const created = await api.sessions.create(targetCharId);
        setSessions([created]);
        setActiveSessionId(created.id);
        setMessages([]);
      }
    },
    [setActiveSessionId, setMessages, setSessions]
  );

  // Initial bootstrap from Electron Main process
  useEffect(() => {
    const api = window.desktopAPI;
    if (!api) {
      setDesktopMissing(true);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const [loadedSettings, loadedSecrets, loadedCharacters] = await Promise.all([
          api.settings.get(),
          api.secrets.getStatus(),
          api.characters.list(),
        ]);

        if (cancelled) return;
        setSettings(loadedSettings);
        setSecretStatus(loadedSecrets);
        setCharacters(loadedCharacters);
        setInputMode(loadedSettings.stt.inputMode ?? 'text');

        const preferredCharId = loadedCharacters.some(
          (c) => c.profile.id === loadedSettings.activeCharacterId
        )
          ? loadedSettings.activeCharacterId
          : (loadedCharacters[0]?.profile.id ?? loadedSettings.activeCharacterId);

        setActiveCharacterId(preferredCharId);

        const existingSessions = await api.sessions.list(preferredCharId);
        if (cancelled) return;

        if (existingSessions.length > 0) {
          setSessions(existingSessions);
          const first = existingSessions[0]!;
          setActiveSessionId(first.id);
          const msgs = await api.sessions.getMessages(first.id);
          if (!cancelled) {
            setMessages(msgs);
          }
        } else {
          const created = await api.sessions.create(preferredCharId);
          if (!cancelled) {
            setSessions([created]);
            setActiveSessionId(created.id);
            setMessages([]);
          }
        }
      } catch (err) {
        if (!cancelled) {
          addToast({
            kind: 'error',
            title: '初期化エラー',
            description: err instanceof Error ? err.message : String(err),
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    addToast,
    setActiveCharacterId,
    setActiveSessionId,
    setCharacters,
    setMessages,
    setSecretStatus,
    setSessions,
    setSettings,
  ]);

  const sendMessage = useCallback(
    async (text: string, options?: { skipUserMessageSave?: boolean; sessionId?: string }) => {
      const api = window.desktopAPI;
      if (!api) return;

      const trimmed = text.trim();
      if (!trimmed && !options?.skipUserMessageSave) return;

      const currentSettings = useUiStore.getState().settings;
      const currentChar = activeCharacterRef.current;
      const characterId =
        currentChar?.profile.id ?? currentSettings?.activeCharacterId ?? 'sample-hayato';
      let sessionId = options?.sessionId ?? useChatStore.getState().activeSessionId;

      if (!sessionId) {
        const created = await api.sessions.create(characterId);
        sessionId = created.id;
        setSessions([created, ...useChatStore.getState().sessions]);
        setActiveSessionId(created.id);
      }

      audioQueueRef.current?.beginTurn();
      setIsAudioPlaying(false);
      currentSpeakingStateRef.current =
        currentChar?.profile.motions.fallbackSpeakingState ?? 'speaking_neutral';

      parserRef.current = new StreamTagParser({
        sentenceSplitPattern: currentSettings?.tts.sentenceSplitPattern,
      });
      setActiveTags([]);
      setAvatarState('thinking');

      activePromptRef.current = {
        sessionId,
        characterId,
        content: trimmed,
      };

      try {
        const res = await api.chat.send({
          sessionId,
          characterId,
          content: trimmed,
          skipUserMessageSave: options?.skipUserMessageSave,
        });

        if (res.userMessage) {
          appendMessage(res.userMessage);
        }
        startStreaming(res.requestId);
      } catch (err) {
        audioQueueRef.current?.cancel();
        setAvatarState(currentChar?.profile.motions.defaultState ?? 'idle');
        setLastFailedPrompt(activePromptRef.current);
        addToast({
          kind: 'error',
          title: 'メッセージ送信に失敗しました',
          description: err instanceof Error ? err.message : String(err),
          canRetry: true,
        });
      }
    },
    [
      addToast,
      appendMessage,
      setActiveSessionId,
      setActiveTags,
      setAvatarState,
      setLastFailedPrompt,
      setSessions,
      startStreaming,
    ]
  );

  const handleAbort = useCallback(async () => {
    const api = window.desktopAPI;
    audioQueueRef.current?.cancel();
    setIsAudioPlaying(false);
    const reqId = useChatStore.getState().activeRequestId;
    if (!api || !reqId) {
      setAvatarState(activeCharacterRef.current?.profile.motions.defaultState ?? 'idle');
      return;
    }
    await api.chat.abort(reqId);
  }, [setAvatarState]);

  const transcribeAndSend = useCallback(
    async (audioBase64: string, mimeType: string) => {
      const api = window.desktopAPI;
      if (!api) return;

      setIsTranscribing(true);
      setAvatarState('thinking');
      try {
        const res = await api.stt.transcribe({
          audioBase64,
          mimeType,
          language: useUiStore.getState().settings?.stt.faster_whisper_local.language ?? 'ja',
        });

        if (!res.ok) {
          setAvatarState(activeCharacterRef.current?.profile.motions.defaultState ?? 'idle');
          addToast({
            kind: 'error',
            title: '音声認識エラー (STT)',
            description: res.message,
            endpointUrl: res.endpointUrl,
          });
          return;
        }

        if (res.fallbackUsed && res.fallbackNotice) {
          addToast({
            kind: 'info',
            title: 'STT クラウドフォールバック',
            description: res.fallbackNotice,
          });
        }

        const transcript = res.text.trim();
        if (!transcript) {
          setAvatarState(activeCharacterRef.current?.profile.motions.defaultState ?? 'idle');
          return;
        }

        await sendMessage(transcript);
      } finally {
        setIsTranscribing(false);
      }
    },
    [addToast, sendMessage, setAvatarState]
  );

  // Manage Silero VAD lifecycle when inputMode === 'vad'
  useEffect(() => {
    if (!settings) return;
    if (inputMode !== 'vad') {
      void vadManagerRef.current?.stop();
      vadManagerRef.current = null;
      setIsMicActive(false);
      setIsUserSpeaking(false);
      return;
    }

    if (settings.stt.provider === 'web_speech') {
      // Web Speech continuous loop is handled via PTT/click in Electron for reliability
      addToast({
        kind: 'info',
        title: 'Web Speech API 選択中',
        description:
          'ハンズフリー(Silero VAD)での連続対話には Gemini Audio または Faster-Whisper の利用をおすすめします。',
      });
      return;
    }

    const manager = new SileroVadManager(
      {
        sensitivity: settings.stt.vadSensitivity,
        silenceDelayMs: settings.stt.silenceDelayMs,
        autoMuteWhileSpeaking: settings.stt.autoMuteWhileSpeaking,
        enableBargeIn: settings.stt.enableBargeIn,
      },
      {
        onListeningChange: (listening) => setIsMicActive(listening),
        onSpeechStart: () => {
          setIsUserSpeaking(true);
          setAvatarState('listening');
        },
        onBargeIn: () => {
          void handleAbort();
          setAvatarState('listening');
        },
        onSpeechSegment: (wavBase64) => {
          setIsUserSpeaking(false);
          void transcribeAndSend(wavBase64, 'audio/wav');
        },
        onError: (msg) => {
          addToast({
            kind: 'error',
            title: 'マイク / VAD エラー',
            description: msg,
          });
        },
      }
    );

    vadManagerRef.current = manager;
    manager.setAiSpeaking(isAiSpeaking);
    void manager.start({
      sensitivity: settings.stt.vadSensitivity,
      silenceDelayMs: settings.stt.silenceDelayMs,
      autoMuteWhileSpeaking: settings.stt.autoMuteWhileSpeaking,
      enableBargeIn: settings.stt.enableBargeIn,
    });

    return () => {
      void manager.stop();
      if (vadManagerRef.current === manager) {
        vadManagerRef.current = null;
      }
    };
  }, [
    addToast,
    handleAbort,
    inputMode,
    setAvatarState,
    settings,
    transcribeAndSend,
  ]);

  const handlePttStart = useCallback(async () => {
    if (isTranscribing) return;

    const currentSettings = useUiStore.getState().settings;
    if (isAiSpeaking) {
      if (currentSettings?.stt.enableBargeIn) {
        await handleAbort();
      } else if (currentSettings?.stt.autoMuteWhileSpeaking) {
        addToast({
          kind: 'info',
          title: 'AI発話中は自動ミュート中です',
          description: '割り込んで話すには停止ボタンを押すか、設定で Barge-in を有効にしてください。',
        });
        return;
      }
    }

    if (currentSettings?.stt.provider === 'web_speech') {
      setIsUserSpeaking(true);
      setAvatarState('listening');
      webSpeechStopRef.current = startWebSpeechOnce(
        'ja-JP',
        (text) => void sendMessage(text),
        (msg) =>
          addToast({
            kind: 'error',
            title: 'Web Speech 認識エラー',
            description: msg,
          }),
        () => {
          setIsUserSpeaking(false);
          webSpeechStopRef.current = null;
        }
      );
      return;
    }

    try {
      await pttRecorderRef.current?.start();
      setIsUserSpeaking(true);
      setAvatarState('listening');
    } catch (err) {
      addToast({
        kind: 'error',
        title: 'マイク録音を開始できませんでした',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  }, [addToast, handleAbort, isAiSpeaking, isTranscribing, sendMessage, setAvatarState]);

  const handlePttEnd = useCallback(async () => {
    const currentSettings = useUiStore.getState().settings;
    if (currentSettings?.stt.provider === 'web_speech') {
      webSpeechStopRef.current?.();
      webSpeechStopRef.current = null;
      setIsUserSpeaking(false);
      return;
    }

    if (!pttRecorderRef.current?.isRecording()) return;
    setIsUserSpeaking(false);
    const recorded = await pttRecorderRef.current.stopAndEncodeWav();
    if (!recorded) {
      setAvatarState(activeCharacterRef.current?.profile.motions.defaultState ?? 'idle');
      return;
    }
    await transcribeAndSend(recorded.audioBase64, recorded.mimeType);
  }, [setAvatarState, transcribeAndSend]);

  const handleInputModeChange = useCallback(
    async (mode: VoiceInputMode) => {
      setInputMode(mode);
      const api = window.desktopAPI;
      if (api) {
        const updated = await api.settings.update({ stt: { inputMode: mode } });
        setSettings(updated);
      }
    },
    [setSettings]
  );

  // Subscribe to Main process LLM stream events
  useEffect(() => {
    const api = window.desktopAPI;
    if (!api) return;

    const unsubscribe = api.chat.onStreamEvent((event: ChatStreamEvent) => {
      if (event.type === 'fallback') {
        addToast({
          kind: 'info',
          title: `クラウドへ自動フォールバック (${event.fromProvider} → ${event.toProvider})`,
          description: event.reason,
          endpointUrl: event.endpointUrl,
        });
        return;
      }

      if (event.type === 'chunk') {
        if (!parserRef.current) {
          parserRef.current = new StreamTagParser({
            sentenceSplitPattern: useUiStore.getState().settings?.tts.sentenceSplitPattern,
          });
        }

        const parsed = parserRef.current.push(event.delta);
        const currentCharProfile = activeCharacterRef.current?.profile ?? null;
        const fallbackSpeaking =
          currentCharProfile?.motions.fallbackSpeakingState ?? 'speaking_neutral';

        for (const tag of parsed.tags) {
          if (tag.key === 'ref') {
            continue;
          }
          appendTag(tag.full);
          const mappedState = resolveAvatarStateFromTag(tag.full, currentCharProfile);
          if (mappedState) {
            setAvatarState(mappedState);
            if (isSpeakingState(mappedState)) {
              currentSpeakingStateRef.current = mappedState;
            }
          }
        }

        if (parsed.textDelta) {
          if (useAvatarStore.getState().currentState === 'thinking') {
            setAvatarState(currentSpeakingStateRef.current || fallbackSpeaking);
          }
          appendStreamingText(parsed.textDelta);
        }

        if (parsed.sentences.length > 0 && !useUiStore.getState().isAudioMuted) {
          const stateForSentence = currentSpeakingStateRef.current || fallbackSpeaking;
          for (const sentence of parsed.sentences) {
            audioQueueRef.current?.enqueue(sentence, stateForSentence);
          }
        }
        return;
      }

      if (event.type === 'done') {
        const currentCharProfile = activeCharacterRef.current?.profile ?? null;
        const fallbackSpeaking =
          currentCharProfile?.motions.fallbackSpeakingState ?? 'speaking_neutral';

        if (parserRef.current) {
          const flushed = parserRef.current.flush();
          if (flushed.textDelta) {
            appendStreamingText(flushed.textDelta);
          }
          if (flushed.sentences.length > 0 && !useUiStore.getState().isAudioMuted) {
            const stateForSentence = currentSpeakingStateRef.current || fallbackSpeaking;
            for (const sentence of flushed.sentences) {
              audioQueueRef.current?.enqueue(sentence, stateForSentence);
            }
          }
          parserRef.current = null;
        }

        finishStreaming(event.message);
        activePromptRef.current = null;

        const charFilter = filterByCharacter
          ? useAvatarStore.getState().activeCharacterId
          : undefined;
        void api.sessions.list(charFilter).then((list) => setSessions(list));

        audioQueueRef.current?.markStreamComplete();
        return;
      }

      if (event.type === 'aborted') {
        parserRef.current = null;
        audioQueueRef.current?.cancel();
        setIsAudioPlaying(false);
        finishStreaming(event.partialMessage);
        activePromptRef.current = null;
        setAvatarState(activeCharacterRef.current?.profile.motions.defaultState ?? 'idle');
        return;
      }

      if (event.type === 'error') {
        parserRef.current = null;
        audioQueueRef.current?.cancel();
        setIsAudioPlaying(false);
        finishStreaming(null);
        setAvatarState(activeCharacterRef.current?.profile.motions.defaultState ?? 'idle');

        if (activePromptRef.current) {
          setLastFailedPrompt(activePromptRef.current);
        }

        const title =
          event.code === 'CONNECTION_REFUSED'
            ? `${event.provider === 'ollama' ? 'Ollama' : event.provider} に接続できません`
            : event.code === 'TIMEOUT'
              ? '応答タイムアウト'
              : event.code === 'AUTH_ERROR'
                ? 'API認証エラー'
                : 'LLM応答エラー';

        addToast({
          kind: 'error',
          title,
          description: event.message,
          endpointUrl: event.endpointUrl,
          canRetry: Boolean(activePromptRef.current),
        });
      }
    });

    return () => {
      unsubscribe();
    };
  }, [
    addToast,
    appendStreamingText,
    appendTag,
    filterByCharacter,
    finishStreaming,
    setAvatarState,
    setLastFailedPrompt,
    setSessions,
  ]);

  const handleRetry = useCallback(() => {
    const target = lastFailedPrompt;
    if (!target || isStreaming) return;
    void sendMessage(target.content, {
      skipUserMessageSave: true,
      sessionId: target.sessionId,
    });
  }, [isStreaming, lastFailedPrompt, sendMessage]);

  const handleCharacterChange = async (nextCharacterId: string) => {
    const api = window.desktopAPI;
    if (!api || nextCharacterId === activeCharacterId) return;

    audioQueueRef.current?.cancel();
    const updated = await api.characters.setActive(nextCharacterId);
    setSettings(updated);
    setActiveCharacterId(nextCharacterId);
    setAvatarState('idle');
    setActiveTags([]);
    await refreshSessions(filterByCharacter ? nextCharacterId : undefined);
  };

  const handleCreateSession = async () => {
    const api = window.desktopAPI;
    if (!api) return;
    audioQueueRef.current?.cancel();
    const charId = activeCharacter?.profile.id ?? 'sample-hayato';
    const created = await api.sessions.create(charId);
    setSessions([created, ...sessions]);
    setActiveSessionId(created.id);
    setMessages([]);
    setSessionDrawerOpen(false);
  };

  const handleSelectSession = async (sessionId: string) => {
    const api = window.desktopAPI;
    if (!api) return;
    audioQueueRef.current?.cancel();
    setActiveSessionId(sessionId);
    const msgs = await api.sessions.getMessages(sessionId);
    setMessages(msgs);
  };

  const handleDeleteSession = async (sessionId: string) => {
    const api = window.desktopAPI;
    if (!api) return;
    await api.sessions.delete(sessionId);
    const charFilter = filterByCharacter ? activeCharacterId : undefined;
    await refreshSessions(charFilter, activeSessionId === sessionId ? null : activeSessionId);
  };

  const handleClearCurrentMessages = async () => {
    const api = window.desktopAPI;
    if (!api || !activeSessionId || isStreaming) return;
    audioQueueRef.current?.cancel();
    setIsAudioPlaying(false);
    await api.sessions.clearMessages(activeSessionId);
    setMessages([]);
    setLastFailedPrompt(null);
    setActiveTags([]);
    setAvatarState(activeCharacterRef.current?.profile.motions.defaultState ?? 'idle');
    const charFilter = filterByCharacter ? activeCharacterId : undefined;
    await refreshSessions(charFilter, activeSessionId);
    addToast({
      kind: 'info',
      title: 'チャット履歴をクリアしました',
      description: 'この会話のコンテキストをリセットしました。',
    });
  };

  const handleExportCurrentSession = async (format: HistoryExportFormat) => {
    const api = window.desktopAPI;
    if (!api || !activeSessionId) return;
    const res = await api.sessions.exportSessionHistory(activeSessionId, format);
    if (res.ok && res.outputPath) {
      const label =
        format === 'markdown' ? 'Markdown' : format === 'html' ? 'HTML レポート' : 'JSON';
      addToast({
        kind: 'success',
        title: `この会話を ${label} 形式で出力しました`,
        description: res.outputPath,
      });
    } else if (!res.canceled) {
      addToast({
        kind: 'error',
        title: '会話の出力に失敗しました',
        description: res.message,
      });
    }
  };

  const handleSearch = async (query: string) => {
    const api = window.desktopAPI;
    if (!api) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchState('', [], false);
      return;
    }
    setSearchState(query, searchResults, true);
    const results = await api.sessions.searchMessages(
      trimmed,
      filterByCharacter ? activeCharacterId : undefined
    );
    setSearchState(query, results, false);
  };

  const refreshActiveRagCount = useCallback(async () => {
    const api = window.desktopAPI;
    if (!api || !activeCharacterId) return;
    try {
      const docs = await api.rag.listDocuments({
        characterId: activeCharacterId,
        sessionId: activeSessionId ?? undefined,
        includeDisabled: false,
      });
      setActiveRagDocCount(docs.length);
    } catch {
      setActiveRagDocCount(0);
    }
  }, [activeCharacterId, activeSessionId]);

  useEffect(() => {
    void refreshActiveRagCount();
  }, [refreshActiveRagCount]);

  const handleToggleSubtitles = async () => {
    const api = window.desktopAPI;
    if (!api || !settings) return;
    const updated = await api.settings.update({
      window: { showSubtitles: !settings.window.showSubtitles },
    });
    setSettings(updated);
  };

  const handleToggleWebSearch = async () => {
    const api = window.desktopAPI;
    if (!api || !settings) return;
    const updated = await api.settings.update({
      llm: {
        webSearch: {
          enabled: !settings.llm.webSearch.enabled,
        },
      },
    });
    setSettings(updated);
  };

  const handleToggleAudioMute = () => {
    const nextMuted = !isAudioMuted;
    toggleAudioMuted();
    if (nextMuted) {
      audioQueueRef.current?.cancel();
      setIsAudioPlaying(false);
      if (!isStreaming) {
        setAvatarState(activeCharacterRef.current?.profile.motions.defaultState ?? 'idle');
      }
    }
  };

  const handleCycleBackground = async () => {
    const api = window.desktopAPI;
    if (!api || !settings) return;
    const order: Array<'scene' | 'solid' | 'transparent'> = ['scene', 'solid', 'transparent'];
    const nextIdx = (order.indexOf(settings.window.backgroundMode) + 1) % order.length;
    const updated = await api.settings.update({
      window: { backgroundMode: order[nextIdx] },
    });
    setSettings(updated);
  };

  const handleEnterPetMode = async () => {
    await window.desktopAPI?.window.setMode('pet');
  };

  const handleReturnNormalMode = async () => {
    await window.desktopAPI?.window.setMode('normal');
  };

  const latestAssistantSubtitle = useMemo(() => {
    if (isStreaming && streamingText.trim()) {
      return streamingText;
    }
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (msg && msg.role === 'assistant') {
        return msg.content;
      }
    }
    return '';
  }, [isStreaming, messages, streamingText]);

  const providerLabel = useMemo(() => {
    if (!settings) return '読み込み中...';
    const llmText =
      settings.llm.provider === 'ollama'
        ? `Ollama (${settings.llm.ollama.model})`
        : settings.llm.provider === 'gemini'
          ? `Gemini (${settings.llm.gemini.model})`
          : settings.llm.provider === 'openrouter'
            ? `OpenRouter (${settings.llm.openrouter.model})`
            : `Custom (${settings.llm.openai_compatible.model})`;
    const ttsText =
      settings.tts.provider === 'irodori'
        ? 'Irodori'
        : settings.tts.provider === 'voicevox'
          ? 'VOICEVOX'
          : 'Gemini TTS';
    return `${llmText} / ${isAudioMuted ? `${ttsText}:ミュート` : ttsText}`;
  }, [isAudioMuted, settings]);

  // ========== PET MODE RENDER ==========
  if (isPetMode) {
    return (
      <div className="relative flex h-screen w-screen flex-col items-center justify-end overflow-hidden bg-transparent p-2 select-none">
        <ToastBanner onRetry={handleRetry} />

        {/* Interactive Avatar Footprint — outside this box clicks pass through to underlying windows */}
        <div
          onMouseEnter={() => {
            setIsPetHovered(true);
            void window.desktopAPI?.window.setIgnoreMouseEvents(false);
          }}
          onMouseLeave={() => {
            if (!dragOriginRef.current) {
              setIsPetHovered(false);
              void window.desktopAPI?.window.setIgnoreMouseEvents(true);
            }
          }}
          className="relative flex h-[92%] w-[92%] flex-col items-center justify-end"
        >
          {/* Hover-only speech bubble (latest 1 utterance) */}
          {isPetHovered && latestAssistantSubtitle && (
            <div className="mb-2 max-w-[95%] rounded-2xl border border-slate-700/80 bg-slate-950/90 px-3.5 py-2 text-xs leading-relaxed text-slate-100 shadow-2xl backdrop-blur">
              <p className="line-clamp-3 whitespace-pre-wrap">{latestAssistantSubtitle}</p>
            </div>
          )}

          {/* Hover-only floating control bar + Drag handle */}
          {isPetHovered && (
            <div className="mb-2 flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-950/90 px-2.5 py-1.5 shadow-xl backdrop-blur">
              <button
                type="button"
                title="ドラッグして移動"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  dragOriginRef.current = { x: e.screenX, y: e.screenY };
                }}
                onPointerMove={(e) => {
                  if (!dragOriginRef.current) return;
                  const dx = e.screenX - dragOriginRef.current.x;
                  const dy = e.screenY - dragOriginRef.current.y;
                  dragOriginRef.current = { x: e.screenX, y: e.screenY };
                  if (dx !== 0 || dy !== 0) {
                    void window.desktopAPI?.window.moveBy(dx, dy);
                  }
                }}
                onPointerUp={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                  dragOriginRef.current = null;
                }}
                className="cursor-grab rounded-full p-1 text-slate-300 hover:bg-slate-800 active:cursor-grabbing"
              >
                <GripHorizontal className="h-4 w-4" />
              </button>

              {inputMode === 'vad' ? (
                <button
                  type="button"
                  onClick={() => void handleInputModeChange('text')}
                  title="ハンズフリー(VAD) ON — クリックでOFF"
                  className={`rounded-full p-1.5 transition ${
                    isUserSpeaking
                      ? 'animate-pulse bg-rose-600 text-white'
                      : isMicAutoMuted
                        ? 'bg-amber-600/80 text-white'
                        : 'bg-emerald-600 text-white'
                  }`}
                >
                  {isMicAutoMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                </button>
              ) : (
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    void handlePttStart();
                  }}
                  onPointerUp={(e) => {
                    e.preventDefault();
                    void handlePttEnd();
                  }}
                  title="長押しで話す (PTT)"
                  className={`rounded-full p-1.5 transition ${
                    isUserSpeaking
                      ? 'animate-pulse bg-rose-600 text-white'
                      : 'bg-sky-600 text-white hover:bg-sky-500'
                  }`}
                >
                  <Mic className="h-3.5 w-3.5" />
                </button>
              )}

              {isAiSpeaking && (
                <button
                  type="button"
                  onClick={() => void handleAbort()}
                  title="発話を停止"
                  className="rounded-full bg-rose-600 p-1.5 text-white hover:bg-rose-500"
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleReturnNormalMode()}
                title="通常モードへ戻る"
                className="rounded-full p-1.5 text-slate-200 hover:bg-slate-800"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => void window.desktopAPI?.window.hide()}
                title="非表示 (Ctrl+Shift+H / Cmd+Shift+H で再表示)"
                className="rounded-full p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Transparent Avatar Video */}
          <div className="relative h-full w-full flex-1">
            <AvatarPlayer
              character={activeCharacter}
              state={currentState}
              activeTags={activeTags}
              crossfadeMs={settings?.avatar.crossfadeMs ?? 250}
              backgroundMode="transparent"
              petMode
              lipSyncVideoUrl={lipSyncVideoUrl}
              onRenderModeChange={setRenderMode}
            />
          </div>
        </div>
      </div>
    );
  }

  // ========== NORMAL MODE RENDER ==========
  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      {/* Top Toolbar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-950/95 px-4">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setSessionDrawerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-700 hover:bg-slate-800"
          >
            <History className="h-3.5 w-3.5 text-sky-400" />
            会話履歴
          </button>

          <div className="flex items-center gap-1.5">
            <UserCircle2 className="h-4 w-4 text-slate-400" />
            <select
              value={activeCharacterId}
              onChange={(e) => void handleCharacterChange(e.target.value)}
              className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              {characters.map((pack) => (
                <option key={pack.profile.id} value={pack.profile.id}>
                  {pack.profile.name} ({pack.profile.style})
                </option>
              ))}
            </select>
          </div>

          <Link
            href="/characters"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-700 hover:bg-slate-800"
          >
            <Users className="h-3.5 w-3.5 text-violet-400" />
            キャラ管理
          </Link>

          <button
            type="button"
            onClick={() => setKnowledgeDrawerOpen(true)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              settings?.rag?.enabled && activeRagDocCount > 0
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                : 'border-slate-800 bg-slate-900 text-slate-200 hover:border-slate-700 hover:bg-slate-800'
            }`}
            title="ナレッジ資料 (RAG: PDF / Markdown / テキスト) を管理"
          >
            <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
            資料
            {activeRagDocCount > 0 && (
              <span className="rounded-full bg-emerald-500/25 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-100">
                {activeRagDocCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleEnterPetMode()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1.5 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25"
            title="デスクトップ常駐モードへ切替 (Ctrl+Shift+H / Cmd+Shift+H)"
          >
            <PictureInPicture2 className="h-3.5 w-3.5" />
            常駐モード
          </button>

          <button
            type="button"
            onClick={handleToggleAudioMute}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
              !isAudioMuted
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:bg-slate-800'
            }`}
            title={isAudioMuted ? '音声読み上げをONにする' : '音声読み上げをミュート'}
          >
            {isAudioMuted ? (
              <VolumeX className="h-3.5 w-3.5" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
            音声
          </button>

          <button
            type="button"
            onClick={() => void handleCycleBackground()}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 transition hover:bg-slate-800"
            title="背景モード切替"
          >
            背景: {settings?.window.backgroundMode ?? 'scene'}
          </button>

          <button
            type="button"
            onClick={() => void handleToggleWebSearch()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
              settings?.llm.webSearch?.enabled
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:bg-slate-800'
            }`}
            title="Web検索 (Google Search Grounding / Tavily) の切替"
          >
            <Globe className="h-3.5 w-3.5" />
            Web検索
          </button>

          <button
            type="button"
            onClick={() => void handleToggleSubtitles()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
              settings?.window.showSubtitles
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:bg-slate-800'
            }`}
            title="字幕表示の切替"
          >
            <Subtitles className="h-3.5 w-3.5" />
            字幕
          </button>

          <Link
            href="/settings"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-700 hover:bg-slate-800"
          >
            <Settings className="h-3.5 w-3.5 text-slate-300" />
            設定
          </Link>

          <button
            type="button"
            onClick={toggleChatPane}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 transition hover:bg-slate-800"
            title={isChatPaneOpen ? 'チャットを折りたたむ' : 'チャットを開く'}
          >
            {isChatPaneOpen ? (
              <PanelRightClose className="h-4 w-4" />
            ) : (
              <PanelRightOpen className="h-4 w-4" />
            )}
          </button>
        </div>
      </header>

      <ToastBanner onRetry={handleRetry} />

      {desktopMissing && (
        <div className="border-b border-amber-500/40 bg-amber-950/70 px-4 py-2 text-center text-xs text-amber-200">
          Electron デスクトップランタイム（window.desktopAPI）が検出されません。`npm run dev` から Electron アプリとして起動してください。
        </div>
      )}

      {/* Main Split View */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {/* Avatar Stage */}
        <section className="relative flex-1 overflow-hidden">
          <AvatarPlayer
            character={activeCharacter}
            state={currentState}
            activeTags={activeTags}
            crossfadeMs={settings?.avatar.crossfadeMs ?? 250}
            backgroundMode={settings?.window.backgroundMode ?? 'scene'}
            lipSyncVideoUrl={lipSyncVideoUrl}
            onRenderModeChange={setRenderMode}
          />
          <SubtitleBar
            text={latestAssistantSubtitle}
            speakerName={activeCharacter?.profile.name ?? 'AI Avatar'}
            visible={settings?.window.showSubtitles ?? true}
            isStreaming={isStreaming}
          />
        </section>

        {/* Collapsible Chat Pane */}
        {isChatPaneOpen && (
          <div className="h-full w-[390px] shrink-0 lg:w-[430px]">
            <ChatPane
              messages={messages}
              streamingText={streamingText}
              isStreaming={isStreaming}
              isAiSpeaking={isAiSpeaking}
              canRetry={Boolean(lastFailedPrompt)}
              characterName={activeCharacter?.profile.name ?? 'Sample'}
              providerLabel={providerLabel}
              inputMode={inputMode}
              isMicActive={isMicActive}
              isUserSpeaking={isUserSpeaking}
              isTranscribing={isTranscribing}
              isMicAutoMuted={isMicAutoMuted}
              onInputModeChange={(mode) => void handleInputModeChange(mode)}
              onPttStart={() => void handlePttStart()}
              onPttEnd={() => void handlePttEnd()}
              onSend={(text) => void sendMessage(text)}
              onAbort={() => void handleAbort()}
              onRetry={handleRetry}
              onClearHistory={() => void handleClearCurrentMessages()}
              onExportHistory={(format) => void handleExportCurrentSession(format)}
              activeRagDocCount={activeRagDocCount}
              ragEnabled={Boolean(settings?.rag?.enabled)}
              onOpenKnowledge={() => setKnowledgeDrawerOpen(true)}
            />
          </div>
        )}
      </main>

      <SessionDrawer
        open={isSessionDrawerOpen}
        sessions={sessions}
        activeSessionId={activeSessionId}
        searchQuery={searchQuery}
        searchResults={searchResults}
        isSearching={isSearching}
        filterByCharacter={filterByCharacter}
        onToggleFilterByCharacter={() => {
          const next = !filterByCharacter;
          setFilterByCharacter(next);
          void refreshSessions(next ? activeCharacterId : undefined, activeSessionId);
        }}
        onClose={() => setSessionDrawerOpen(false)}
        onCreateSession={() => void handleCreateSession()}
        onSelectSession={(id) => void handleSelectSession(id)}
        onDeleteSession={(id) => void handleDeleteSession(id)}
        onSearch={(q) => void handleSearch(q)}
      />

      <KnowledgeDrawer
        open={isKnowledgeDrawerOpen}
        characterId={activeCharacterId}
        characterName={activeCharacter?.profile.name ?? 'キャラクター'}
        sessionId={activeSessionId}
        settings={settings}
        onSettingsUpdated={(updated) => setSettings(updated)}
        onDocumentsChanged={() => void refreshActiveRagCount()}
        onClose={() => setKnowledgeDrawerOpen(false)}
      />
    </div>
  );
}
