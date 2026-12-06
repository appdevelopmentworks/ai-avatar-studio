import type { AvatarState, CharacterProfile } from '../../shared/types';
import { SPEAKING_AVATAR_STATES } from '../../shared/types';

export interface ParsedTag {
  key: string;
  value: string;
  full: string;
}

export interface StreamParserOptions {
  maxTagLength?: number;
  sentenceSplitPattern?: string;
}

export interface ParseChunkResult {
  textDelta: string;
  tags: ParsedTag[];
  sentences: string[];
}

const DEFAULT_MAX_TAG_LENGTH = 64;
const DEFAULT_SENTENCE_SPLIT_PATTERN = '[。！？\\n]';
const VALID_TAG_INNER_REGEX = /^[a-zA-Z_][a-zA-Z0-9_-]*:[a-zA-Z0-9_-]+$/;

function buildDelimiterRegex(pattern: string): RegExp {
  try {
    return new RegExp(pattern);
  } catch {
    return new RegExp(DEFAULT_SENTENCE_SPLIT_PATTERN);
  }
}

export class StreamTagParser {
  private readonly maxTagLength: number;
  private readonly delimiterRegex: RegExp;

  private pendingTag: string | null = null;
  private sentenceBuffer = '';
  private cleanText = '';
  private readonly allTags: ParsedTag[] = [];

  constructor(options?: StreamParserOptions) {
    this.maxTagLength = options?.maxTagLength ?? DEFAULT_MAX_TAG_LENGTH;
    this.delimiterRegex = buildDelimiterRegex(
      options?.sentenceSplitPattern ?? DEFAULT_SENTENCE_SPLIT_PATTERN
    );
  }

  push(chunk: string): ParseChunkResult {
    let textDelta = '';
    const emittedTags: ParsedTag[] = [];
    const emittedSentences: string[] = [];

    const appendPlain = (str: string): void => {
      if (!str) return;
      textDelta += str;
      this.cleanText += str;

      for (const ch of str) {
        this.sentenceBuffer += ch;
        if (this.delimiterRegex.test(ch)) {
          const trimmed = this.sentenceBuffer.trim();
          if (trimmed.length > 0) {
            emittedSentences.push(trimmed);
          }
          this.sentenceBuffer = '';
        }
      }
    };

    for (let i = 0; i < chunk.length; i += 1) {
      const ch = chunk[i]!;

      if (this.pendingTag === null) {
        if (ch === '[') {
          this.pendingTag = '[';
        } else {
          appendPlain(ch);
        }
        continue;
      }

      // Inside a candidate tag buffer
      if (ch === '[') {
        // Previous '[' was unclosed; treat it as normal text and begin a new candidate
        appendPlain(this.pendingTag);
        this.pendingTag = '[';
        continue;
      }

      if (ch === '\n' || ch === '\r') {
        // Tags cannot span multiple lines; treat buffer as normal text
        appendPlain(this.pendingTag + ch);
        this.pendingTag = null;
        continue;
      }

      if (ch === ']') {
        const inner = this.pendingTag.slice(1).trim();
        this.pendingTag = null;

        if (VALID_TAG_INNER_REGEX.test(inner)) {
          const colonIdx = inner.indexOf(':');
          const key = inner.slice(0, colonIdx).toLowerCase();
          const value = inner.slice(colonIdx + 1).toLowerCase();
          const parsed: ParsedTag = {
            key,
            value,
            full: `${key}:${value}`,
          };
          emittedTags.push(parsed);
          this.allTags.push(parsed);
        } else {
          appendPlain(`[${inner}]`);
        }
        continue;
      }

      this.pendingTag += ch;
      if (this.pendingTag.length > this.maxTagLength) {
        appendPlain(this.pendingTag);
        this.pendingTag = null;
      }
    }

    return {
      textDelta,
      tags: emittedTags,
      sentences: emittedSentences,
    };
  }

  flush(): ParseChunkResult {
    let textDelta = '';
    const emittedSentences: string[] = [];

    if (this.pendingTag !== null) {
      const leftover = this.pendingTag;
      this.pendingTag = null;
      textDelta += leftover;
      this.cleanText += leftover;
      this.sentenceBuffer += leftover;
    }

    const trailingSentence = this.sentenceBuffer.trim();
    if (trailingSentence.length > 0) {
      emittedSentences.push(trailingSentence);
    }
    this.sentenceBuffer = '';

    return {
      textDelta,
      tags: [],
      sentences: emittedSentences,
    };
  }

  getCleanText(): string {
    return this.cleanText.trim();
  }

  getTags(): ParsedTag[] {
    return [...this.allTags];
  }
}

export function parseCompleteText(
  rawText: string,
  options?: StreamParserOptions
): {
  cleanText: string;
  tags: ParsedTag[];
  sentences: string[];
} {
  const parser = new StreamTagParser(options);
  const first = parser.push(rawText);
  const last = parser.flush();
  return {
    cleanText: parser.getCleanText(),
    tags: [...first.tags, ...last.tags],
    sentences: [...first.sentences, ...last.sentences],
  };
}

export function resolveAvatarStateFromTag(
  tagFull: string,
  profile: CharacterProfile | null
): AvatarState | null {
  if (!profile) return null;
  const mapped = profile.motions.tagMapping[tagFull];
  if (mapped) {
    return mapped;
  }
  return null;
}

export function resolveAvailableMotionState(
  desiredState: AvatarState,
  availableStates: Partial<Record<AvatarState, string>>,
  profile: CharacterProfile | null
): AvatarState | null {
  if (availableStates[desiredState]) {
    return desiredState;
  }

  const isSpeaking = (SPEAKING_AVATAR_STATES as readonly string[]).includes(desiredState);
  if (isSpeaking) {
    const fallbackSpeaking = profile?.motions.fallbackSpeakingState ?? 'speaking_neutral';
    if (availableStates[fallbackSpeaking]) {
      return fallbackSpeaking;
    }
    if (availableStates.speaking_neutral) {
      return 'speaking_neutral';
    }
  }

  const defaultState = profile?.motions.defaultState ?? 'idle';
  if (availableStates[defaultState]) {
    return defaultState;
  }
  if (availableStates.idle) {
    return 'idle';
  }

  return null;
}
