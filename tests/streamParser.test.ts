import { describe, expect, it } from 'vitest';
import type { CharacterProfile } from '../shared/types';
import {
  parseCompleteText,
  resolveAvailableMotionState,
  resolveAvatarStateFromTag,
  StreamTagParser,
} from '../src/lib/streamParser';

const SAMPLE_PROFILE: CharacterProfile = {
  id: 'sample-hayato',
  name: 'ハヤト',
  style: 'anime',
  promptFile: 'system-prompt.md',
  sheets: { front_bust: 'sheets/front_bust.png' },
  voiceOverride: {},
  motions: {
    defaultState: 'idle',
    fallbackSpeakingState: 'speaking_neutral',
    states: {
      idle: 'motions/idle.webm',
      speaking_neutral: 'motions/speaking_neutral.webm',
    },
    tagMapping: {
      'action:thinking': 'thinking',
      'action:explaining': 'explaining',
      'emotion:smile': 'speaking_smile',
      'emotion:serious': 'speaking_serious',
    },
  },
};

describe('StreamTagParser', () => {
  it('extracts tags split across arbitrary stream chunks and strips them from display text', () => {
    const parser = new StreamTagParser();
    const chunks = [
      '[act',
      'ion:explaining][emo',
      'tion:smile]こんに',
      'ちは！今日は良い',
      '天気ですね。[emotion:serious]では本題に入ります。',
    ];

    let combinedText = '';
    const allTags: string[] = [];
    const allSentences: string[] = [];

    for (const chunk of chunks) {
      const res = parser.push(chunk);
      combinedText += res.textDelta;
      allTags.push(...res.tags.map((t) => t.full));
      allSentences.push(...res.sentences);
    }

    const tail = parser.flush();
    combinedText += tail.textDelta;
    allSentences.push(...tail.sentences);

    expect(allTags).toEqual(['action:explaining', 'emotion:smile', 'emotion:serious']);
    expect(combinedText).toBe('こんにちは！今日は良い天気ですね。では本題に入ります。');
    expect(parser.getCleanText()).toBe('こんにちは！今日は良い天気ですね。では本題に入ります。');
    expect(allSentences).toEqual([
      'こんにちは！',
      '今日は良い天気ですね。',
      'では本題に入ります。',
    ]);
  });

  it('splits sentences by Japanese punctuation and newlines and flushes trailing fragment', () => {
    const result = parseCompleteText(
      '[emotion:smile]第一文です。第二文ですか？\n第三文！最後は句点なし'
    );

    expect(result.tags.map((t) => t.full)).toEqual(['emotion:smile']);
    expect(result.sentences).toEqual([
      '第一文です。',
      '第二文ですか？',
      '第三文！',
      '最後は句点なし',
    ]);
  });

  it('recovers cleanly from unclosed brackets and over-64-char malformed tags without hanging', () => {
    const parser = new StreamTagParser({ maxTagLength: 64 });
    const longBroken = '[' + 'a'.repeat(70) + '通常テキストです。';
    const res1 = parser.push(longBroken);
    const res2 = parser.push('[unclosed_tag');
    const tail = parser.flush();

    expect(res1.tags).toEqual([]);
    expect(res2.tags).toEqual([]);
    expect(parser.getCleanText()).toContain('通常テキストです。');
    expect(parser.getCleanText()).toContain('[unclosed_tag');
    expect(tail.textDelta).toBe('[unclosed_tag');
  });

  it('preserves ordinary non-tag brackets like citations or Japanese notes', () => {
    const result = parseCompleteText('参考資料[1]と[注釈]を確認し、[emotion:smile]進めます。');

    expect(result.tags.map((t) => t.full)).toEqual(['emotion:smile']);
    expect(result.cleanText).toBe('参考資料[1]と[注釈]を確認し、進めます。');
  });

  it('handles nested opening bracket before a valid tag cleanly', () => {
    const result = parseCompleteText('前提[メモ [action:thinking]確認中です。');
    expect(result.tags.map((t) => t.full)).toEqual(['action:thinking']);
    expect(result.cleanText).toBe('前提[メモ 確認中です。');
  });

  it('resolves avatar states from tags and falls back to minimal required motions', () => {
    expect(resolveAvatarStateFromTag('emotion:smile', SAMPLE_PROFILE)).toBe('speaking_smile');
    expect(resolveAvatarStateFromTag('unknown:tag', SAMPLE_PROFILE)).toBeNull();

    const minimalAvailable = {
      idle: 'avatar-asset://sample-hayato/motions/idle.webm',
      speaking_neutral: 'avatar-asset://sample-hayato/motions/speaking_neutral.webm',
    };

    expect(resolveAvailableMotionState('speaking_smile', minimalAvailable, SAMPLE_PROFILE)).toBe(
      'speaking_neutral'
    );
    expect(resolveAvailableMotionState('explaining', minimalAvailable, SAMPLE_PROFILE)).toBe(
      'speaking_neutral'
    );
    expect(resolveAvailableMotionState('thinking', minimalAvailable, SAMPLE_PROFILE)).toBe('idle');
    expect(resolveAvailableMotionState('listening', minimalAvailable, SAMPLE_PROFILE)).toBe('idle');
  });
});
