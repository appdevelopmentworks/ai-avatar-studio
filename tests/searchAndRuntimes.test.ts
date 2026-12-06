import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildSystemPromptWithTagRules } from '../electron/services/llm/interface';
import { RuntimeManager } from '../electron/services/runtimes';
import { formatWebSearchContext } from '../electron/services/search/tavily';
import { SettingsService } from '../electron/services/settings';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-avatar-rt-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Web Search formatting & Managed RuntimeManager', () => {
  it('injects current date/time context into system prompt and formats Tavily search results', () => {
    const prompt = buildSystemPromptWithTagRules(
      'あなたは親切なAIです。',
      {
        id: 'test',
        name: 'Test',
        style: 'anime',
        promptFile: 'system-prompt.md',
        sheets: {},
        voiceOverride: {},
        motions: {
          defaultState: 'idle',
          fallbackSpeakingState: 'speaking_neutral',
          states: {},
          tagMapping: { 'emotion:smile': 'speaking_smile' },
        },
      },
      new Date('2026-12-06T21:00:00+09:00')
    );

    expect(prompt).toContain('現在日時:');
    expect(prompt).toContain('2026');
    expect(prompt).toContain('[emotion:smile]');

    const formatted = formatWebSearchContext('明日の東京の天気', '明日は晴れのち曇りです。', [
      {
        title: '気象庁 天気予報',
        url: 'https://www.jma.go.jp/',
        content: '東京地方は晴れ、最高気温14度。',
      },
    ]);
    expect(formatted).toContain('明日の東京の天気');
    expect(formatted).toContain('明日は晴れのち曇りです。');
    expect(formatted).toContain('気象庁 天気予報');
  });

  it('reports not_installed states initially and validates prerequisites safely', async () => {
    const userData = createTempDir();
    const settingsService = new SettingsService(
      userData,
      path.resolve(process.cwd(), 'assets', 'sample-character')
    );
    const manager = new RuntimeManager(
      settingsService,
      path.resolve(process.cwd(), 'resources', 'sidecars')
    );

    const states = await manager.getAllStates();
    expect(states.faster_whisper.installed).toBe(false);
    expect(states.faster_whisper.port).toBe(8001);

    expect(states.irodori_tts.installed).toBe(false);
    expect(states.irodori_tts.port).toBe(8088);

    const prereqs = manager.checkPrerequisites();
    expect(typeof prereqs.hasUv).toBe('boolean');
    expect(typeof prereqs.hasGit).toBe('boolean');
    expect(typeof prereqs.hasPython).toBe('boolean');
  });
});
