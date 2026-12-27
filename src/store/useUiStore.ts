'use client';

import { create } from 'zustand';
import type { AppSettings, SecretStatusMap } from '../../shared/types';

export interface ToastItem {
  id: string;
  kind: 'error' | 'info' | 'success';
  title: string;
  description?: string;
  endpointUrl?: string;
  canRetry?: boolean;
}

interface UiState {
  isChatPaneOpen: boolean;
  isSessionDrawerOpen: boolean;
  isKnowledgeDrawerOpen: boolean;
  isAudioMuted: boolean;
  isInitialized: boolean;
  settings: AppSettings | null;
  secretStatus: SecretStatusMap;
  toasts: ToastItem[];
  toggleChatPane: () => void;
  setChatPaneOpen: (open: boolean) => void;
  setSessionDrawerOpen: (open: boolean) => void;
  setKnowledgeDrawerOpen: (open: boolean) => void;
  toggleAudioMuted: () => void;
  setInitialized: (ready: boolean) => void;
  setSettings: (settings: AppSettings) => void;
  setSecretStatus: (status: SecretStatusMap) => void;
  addToast: (toast: Omit<ToastItem, 'id'>) => string;
  dismissToast: (id: string) => void;
}

const DEFAULT_SECRET_STATUS: SecretStatusMap = {
  GEMINI_API_KEY: false,
  OPENROUTER_API_KEY: false,
  OPENAI_COMPATIBLE_API_KEY: false,
  TAVILY_API_KEY: false,
};

export const useUiStore = create<UiState>((set) => ({
  isChatPaneOpen: true,
  isSessionDrawerOpen: false,
  isKnowledgeDrawerOpen: false,
  isAudioMuted: false,
  isInitialized: false,
  settings: null,
  secretStatus: DEFAULT_SECRET_STATUS,
  toasts: [],

  toggleChatPane: () => set((state) => ({ isChatPaneOpen: !state.isChatPaneOpen })),
  setChatPaneOpen: (open) => set({ isChatPaneOpen: open }),
  setSessionDrawerOpen: (open) => set({ isSessionDrawerOpen: open }),
  setKnowledgeDrawerOpen: (open) => set({ isKnowledgeDrawerOpen: open }),
  toggleAudioMuted: () => set((state) => ({ isAudioMuted: !state.isAudioMuted })),
  setInitialized: (ready) => set({ isInitialized: ready }),
  setSettings: (settings) => set({ settings }),
  setSecretStatus: (secretStatus) => set({ secretStatus }),

  addToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    set((state) => ({
      toasts: [...state.toasts.slice(-3), { ...toast, id }],
    }));
    return id;
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((item) => item.id !== id),
    })),
}));
