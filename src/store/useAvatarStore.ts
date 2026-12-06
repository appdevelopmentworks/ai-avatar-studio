'use client';

import { create } from 'zustand';
import type { AvatarState, CharacterPack } from '../../shared/types';

interface AvatarStoreState {
  characters: CharacterPack[];
  activeCharacterId: string;
  currentState: AvatarState;
  activeTags: string[];
  renderMode: 'video' | 'static' | 'placeholder';
  setCharacters: (characters: CharacterPack[]) => void;
  setActiveCharacterId: (characterId: string) => void;
  setAvatarState: (state: AvatarState) => void;
  setActiveTags: (tags: string[]) => void;
  appendTag: (tag: string) => void;
  setRenderMode: (mode: 'video' | 'static' | 'placeholder') => void;
}

export const useAvatarStore = create<AvatarStoreState>((set) => ({
  characters: [],
  activeCharacterId: '',
  currentState: 'idle',
  activeTags: [],
  renderMode: 'video',

  setCharacters: (characters) => set({ characters }),
  setActiveCharacterId: (activeCharacterId) => set({ activeCharacterId }),
  setAvatarState: (currentState) => set({ currentState }),
  setActiveTags: (activeTags) => set({ activeTags }),
  appendTag: (tag) =>
    set((state) => ({
      activeTags: state.activeTags.includes(tag)
        ? state.activeTags
        : [...state.activeTags.slice(-5), tag],
    })),
  setRenderMode: (renderMode) => set({ renderMode }),
}));
