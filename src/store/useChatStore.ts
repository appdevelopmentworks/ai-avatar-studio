'use client';

import { create } from 'zustand';
import type { Message, MessageSearchResult, Session } from '../../shared/types';

export interface FailedPromptContext {
  sessionId: string;
  characterId: string;
  content: string;
}

interface ChatStoreState {
  sessions: Session[];
  activeSessionId: string | null;
  messages: Message[];
  streamingText: string;
  isStreaming: boolean;
  activeRequestId: string | null;
  lastFailedPrompt: FailedPromptContext | null;
  searchQuery: string;
  searchResults: MessageSearchResult[];
  isSearching: boolean;

  setSessions: (sessions: Session[]) => void;
  setActiveSessionId: (sessionId: string | null) => void;
  setMessages: (messages: Message[]) => void;
  appendMessage: (message: Message) => void;
  startStreaming: (requestId: string) => void;
  appendStreamingText: (delta: string) => void;
  finishStreaming: (finalMessage?: Message | null) => void;
  setLastFailedPrompt: (failed: FailedPromptContext | null) => void;
  setSearchState: (query: string, results: MessageSearchResult[], isSearching: boolean) => void;
}

export const useChatStore = create<ChatStoreState>((set) => ({
  sessions: [],
  activeSessionId: null,
  messages: [],
  streamingText: '',
  isStreaming: false,
  activeRequestId: null,
  lastFailedPrompt: null,
  searchQuery: '',
  searchResults: [],
  isSearching: false,

  setSessions: (sessions) => set({ sessions }),
  setActiveSessionId: (activeSessionId) => set({ activeSessionId }),
  setMessages: (messages) => set({ messages }),

  appendMessage: (message) =>
    set((state) => {
      if (state.messages.some((m) => m.id === message.id)) {
        return state;
      }
      return { messages: [...state.messages, message] };
    }),

  startStreaming: (requestId) =>
    set({
      isStreaming: true,
      activeRequestId: requestId,
      streamingText: '',
      lastFailedPrompt: null,
    }),

  appendStreamingText: (delta) =>
    set((state) => ({
      streamingText: state.streamingText + delta,
    })),

  finishStreaming: (finalMessage) =>
    set((state) => ({
      isStreaming: false,
      activeRequestId: null,
      streamingText: '',
      messages:
        finalMessage && !state.messages.some((m) => m.id === finalMessage.id)
          ? [...state.messages, finalMessage]
          : state.messages,
    })),

  setLastFailedPrompt: (lastFailedPrompt) => set({ lastFailedPrompt }),

  setSearchState: (searchQuery, searchResults, isSearching) =>
    set({ searchQuery, searchResults, isSearching }),
}));
