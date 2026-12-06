'use client';

interface SubtitleBarProps {
  text: string;
  speakerName: string;
  visible: boolean;
  isStreaming: boolean;
}

export function SubtitleBar({
  text,
  speakerName,
  visible,
  isStreaming,
}: SubtitleBarProps) {
  if (!visible || !text.trim()) {
    return null;
  }

  return (
    <div className="pointer-events-none absolute right-6 bottom-6 left-6 flex justify-center">
      <div className="max-w-3xl rounded-2xl border border-slate-700/70 bg-slate-950/85 px-5 py-3 shadow-2xl backdrop-blur-md">
        <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold tracking-wide text-sky-400">
          <span>{speakerName}</span>
          {isStreaming && (
            <span className="inline-block h-1.5 w-1.5 animate-ping rounded-full bg-sky-400" />
          )}
        </div>
        <p className="line-clamp-3 whitespace-pre-wrap text-sm leading-relaxed text-slate-100 md:text-base">
          {text}
        </p>
      </div>
    </div>
  );
}
