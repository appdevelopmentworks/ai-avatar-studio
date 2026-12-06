'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { AvatarState, CharacterPack } from '../../shared/types';
import { resolveAvailableMotionState } from '../lib/streamParser';

interface AvatarPlayerProps {
  character: CharacterPack | null;
  state: AvatarState;
  activeTags: string[];
  crossfadeMs: number;
  backgroundMode: 'scene' | 'solid' | 'transparent';
  petMode?: boolean;
  lipSyncVideoUrl?: string | null;
  onRenderModeChange?: (mode: 'video' | 'static' | 'placeholder') => void;
}

const STATE_LABELS: Record<AvatarState, string> = {
  idle: '待機 (idle)',
  listening: '聞き取り (listening)',
  thinking: '思考中 (thinking)',
  speaking_neutral: '発話・通常 (speaking_neutral)',
  speaking_serious: '発話・真剣 (speaking_serious)',
  speaking_smile: '発話・笑顔 (speaking_smile)',
  explaining: '解説 (explaining)',
};

export function AvatarPlayer({
  character,
  state,
  activeTags,
  crossfadeMs,
  backgroundMode,
  petMode = false,
  lipSyncVideoUrl = null,
  onRenderModeChange,
}: AvatarPlayerProps) {
  const videoARef = useRef<HTMLVideoElement | null>(null);
  const videoBRef = useRef<HTMLVideoElement | null>(null);
  const activeLayerRef = useRef<0 | 1>(0);
  const currentUrlRef = useRef<string | null>(null);
  const transitionIdRef = useRef(0);
  const pauseTimerRef = useRef<number | null>(null);

  const [activeLayer, setActiveLayer] = useState<0 | 1>(0);
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());
  const [staticImageFailed, setStaticImageFailed] = useState(false);

  // Reset error tracking when character changes
  useEffect(() => {
    setFailedUrls(new Set());
    setStaticImageFailed(false);
    currentUrlRef.current = null;
  }, [character?.profile.id]);

  const availableMotions = useMemo(() => {
    if (!character) return {};
    const filtered: Partial<Record<AvatarState, string>> = {};
    for (const [k, url] of Object.entries(character.assetUrls.motions)) {
      if (url && !failedUrls.has(url)) {
        filtered[k as AvatarState] = url;
      }
    }
    return filtered;
  }, [character, failedUrls]);

  const resolvedState = useMemo(() => {
    if (!character) return null;
    return resolveAvailableMotionState(state, availableMotions, character.profile);
  }, [availableMotions, character, state]);

  const targetVideoUrl =
    lipSyncVideoUrl || (resolvedState ? (availableMotions[resolvedState] ?? null) : null);
  const fallbackStaticUrl = character?.assetUrls.sheets.front_bust ?? null;

  const renderMode: 'video' | 'static' | 'placeholder' = targetVideoUrl
    ? 'video'
    : fallbackStaticUrl && !staticImageFailed
      ? 'static'
      : 'placeholder';

  useEffect(() => {
    onRenderModeChange?.(renderMode);
  }, [onRenderModeChange, renderMode]);

  useEffect(() => {
    if (!targetVideoUrl) {
      currentUrlRef.current = null;
      return;
    }

    if (currentUrlRef.current === targetVideoUrl) {
      const currentVideo = activeLayerRef.current === 0 ? videoARef.current : videoBRef.current;
      if (currentVideo && currentVideo.paused) {
        void currentVideo.play().catch(() => undefined);
      }
      return;
    }

    const nextLayer: 0 | 1 = activeLayerRef.current === 0 ? 1 : 0;
    const incomingVideo = nextLayer === 0 ? videoARef.current : videoBRef.current;
    const outgoingVideo = nextLayer === 0 ? videoBRef.current : videoARef.current;

    if (!incomingVideo) {
      return;
    }

    const thisTransition = ++transitionIdRef.current;
    let settled = false;

    const cleanupListeners = () => {
      incomingVideo.removeEventListener('canplay', handleReady);
      incomingVideo.removeEventListener('loadeddata', handleReady);
      incomingVideo.removeEventListener('error', handleError);
    };

    const handleReady = () => {
      if (settled || transitionIdRef.current !== thisTransition) return;
      settled = true;
      cleanupListeners();

      incomingVideo.currentTime = 0;
      void incomingVideo.play().catch(() => undefined);

      activeLayerRef.current = nextLayer;
      currentUrlRef.current = targetVideoUrl;
      setActiveLayer(nextLayer);

      if (pauseTimerRef.current !== null) {
        window.clearTimeout(pauseTimerRef.current);
      }
      pauseTimerRef.current = window.setTimeout(() => {
        if (outgoingVideo && activeLayerRef.current === nextLayer) {
          outgoingVideo.pause();
        }
      }, Math.max(80, crossfadeMs + 60));
    };

    const handleError = () => {
      if (settled || transitionIdRef.current !== thisTransition) return;
      settled = true;
      cleanupListeners();
      setFailedUrls((prev) => {
        const next = new Set(prev);
        next.add(targetVideoUrl);
        return next;
      });
    };

    incomingVideo.addEventListener('canplay', handleReady);
    incomingVideo.addEventListener('loadeddata', handleReady);
    incomingVideo.addEventListener('error', handleError);

    incomingVideo.src = targetVideoUrl;
    incomingVideo.load();

    return () => {
      settled = true;
      cleanupListeners();
    };
  }, [targetVideoUrl, crossfadeMs]);

  useEffect(() => {
    return () => {
      if (pauseTimerRef.current !== null) {
        window.clearTimeout(pauseTimerRef.current);
      }
    };
  }, []);

  const backgroundClass = petMode
    ? 'bg-transparent'
    : backgroundMode === 'transparent'
      ? 'bg-[radial-gradient(#334155_1px,transparent_1px)] [background-size:16px_16px] bg-slate-950/60'
      : backgroundMode === 'solid'
        ? 'bg-slate-950'
        : 'bg-gradient-to-b from-slate-900 via-slate-950 to-indigo-950/70';

  const durationStyle = { transitionDuration: `${Math.max(0, crossfadeMs)}ms` };

  return (
    <div
      className={`relative flex h-full w-full items-center justify-center overflow-hidden ${backgroundClass}`}
    >
      {/* Subtle radial glow behind avatar */}
      {!petMode && backgroundMode === 'scene' && (
        <div
          aria-hidden
          className="pointer-events-none absolute h-[420px] w-[420px] rounded-full bg-sky-500/10 blur-3xl"
        />
      )}

      {/* Dual-buffer Video Stage */}
      <div
        className={
          petMode
            ? 'relative h-full w-full overflow-hidden rounded-3xl bg-transparent'
            : 'relative aspect-square h-[min(78vh,560px)] w-[min(78vh,560px)] max-w-[92%] overflow-hidden rounded-3xl border border-slate-800/80 bg-slate-950/40 shadow-2xl'
        }
      >
        <video
          ref={videoARef}
          muted
          loop
          playsInline
          preload="auto"
          style={durationStyle}
          className={`absolute inset-0 h-full w-full object-contain transition-opacity ease-in-out ${
            renderMode === 'video' && activeLayer === 0 ? 'opacity-100' : 'opacity-0'
          }`}
        />
        <video
          ref={videoBRef}
          muted
          loop
          playsInline
          preload="auto"
          style={durationStyle}
          className={`absolute inset-0 h-full w-full object-contain transition-opacity ease-in-out ${
            renderMode === 'video' && activeLayer === 1 ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {renderMode === 'static' && fallbackStaticUrl && (
          <img
            src={fallbackStaticUrl}
            alt={character?.profile.name ?? 'Avatar'}
            onError={() => setStaticImageFailed(true)}
            className="absolute inset-0 h-full w-full object-contain"
          />
        )}

        {renderMode === 'placeholder' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-400">
            <div className="flex h-24 w-24 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-3xl font-semibold text-sky-400">
              {(character?.profile.name ?? 'AI').slice(0, 1)}
            </div>
            <p className="text-sm font-medium text-slate-200">
              {character?.profile.name ?? 'キャラクター未読込'}
            </p>
            <p className="max-w-xs text-xs text-slate-400">
              動画・静止画アセットが見つからないためフォールバック表示中です（対話は継続できます）。
            </p>
          </div>
        )}
      </div>

      {/* State & Tag HUD */}
      {!petMode && (
        <div className="pointer-events-none absolute top-4 left-4 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 rounded-full border border-slate-700/80 bg-slate-900/80 px-3 py-1 text-xs font-medium text-slate-200 backdrop-blur">
            <span
              className={`h-2 w-2 rounded-full ${
                state === 'thinking'
                  ? 'animate-pulse bg-violet-400'
                  : state.startsWith('speaking') || state === 'explaining'
                    ? 'animate-pulse bg-emerald-400'
                    : state === 'listening'
                      ? 'animate-pulse bg-cyan-400'
                      : 'bg-sky-400'
              }`}
            />
            {STATE_LABELS[state]}
          </span>

          {resolvedState && resolvedState !== state && (
            <span className="rounded-full border border-amber-500/40 bg-amber-950/70 px-2.5 py-1 text-[11px] text-amber-200">
              fallback → {resolvedState}
            </span>
          )}

          {renderMode === 'static' && (
            <span className="rounded-full border border-amber-500/40 bg-amber-950/70 px-2.5 py-1 text-[11px] text-amber-200">
              静止画フォールバック
            </span>
          )}

          {activeTags.map((tag) => (
            <span
              key={tag}
              className="rounded-full border border-sky-500/30 bg-sky-950/60 px-2.5 py-0.5 font-mono text-[11px] text-sky-200"
            >
              [{tag}]
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
