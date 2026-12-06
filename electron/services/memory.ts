import type { MemorySummary } from '../../shared/types';
import { createLLMProviderById } from '../ipc/chat';
import type { MainAppContext } from '../ipc/context';

const inFlightSessions = new Set<string>();

export function buildLongTermMemoryPromptBlock(summaries: MemorySummary[]): string {
  if (summaries.length === 0) {
    return '';
  }

  const lines = summaries.map((mem) => {
    const dateStr = new Date(mem.createdAt).toLocaleDateString('ja-JP');
    return `- (${dateStr} / 重要度${mem.importance}) ${mem.summaryText}`;
  });

  return `

---
## 長期記憶（過去の会話から抽出された重要情報）
以下はユーザーに関する過去の記憶です。自然な会話の中で前提として活かしてください（記憶の存在をわざとらしく説明する必要はありません）。
${lines.join('\n')}`;
}

export function parseMemoryExtractionOutput(raw: string): {
  summaryText: string;
  importance: number;
} | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();

  if (!cleaned) return null;

  try {
    const parsed = JSON.parse(cleaned) as {
      summary?: string;
      summaryText?: string;
      importance?: number;
      skip?: boolean;
    };
    if (parsed.skip) return null;
    const text = (parsed.summary ?? parsed.summaryText ?? '').trim();
    if (!text) return null;
    const importance =
      typeof parsed.importance === 'number' && Number.isFinite(parsed.importance)
        ? Math.max(1, Math.min(5, Math.round(parsed.importance)))
        : 3;
    return { summaryText: text.slice(0, 400), importance };
  } catch {
    if (cleaned.length < 4 || cleaned === 'NONE' || cleaned === 'なし') {
      return null;
    }
    return {
      summaryText: cleaned.replace(/\s+/g, ' ').slice(0, 320),
      importance: 3,
    };
  }
}

export async function summarizeSessionMessages(
  ctx: MainAppContext,
  sessionId: string,
  characterId: string
): Promise<MemorySummary | null> {
  if (inFlightSessions.has(sessionId)) {
    return null;
  }

  const repo = ctx.getRepository();
  const settings = ctx.settingsService.getSettings();
  const recentMessages = repo.getRecentMessages(sessionId, 12);
  if (recentMessages.length < 2) {
    return null;
  }

  inFlightSessions.add(sessionId);
  try {
    const transcript = recentMessages
      .map((m) => `${m.role === 'user' ? 'ユーザー' : 'AI'}: ${m.content}`)
      .join('\n');

    const { provider } = createLLMProviderById(ctx, settings, settings.llm.provider);
    const controller = new AbortController();

    const result = await provider.streamChat({
      systemPrompt:
        'あなたは会話からユーザーの長期記憶（好み・予定・進行中の作業・呼び方・重要な事実）だけを簡潔に抽出する書記です。必ず JSON のみで返答してください。例: {"summary": "ユーザーはElectronでAIアバターアプリを開発中で、アニメ調キャラを好む。", "importance": 4}。特記すべき長期記憶がない場合は {"skip": true} を返してください。',
      messages: [
        {
          role: 'user',
          content: `以下の会話ログから、今後も覚えておくべき重要な事実・好みを日本語1〜2文で要約してください。\n\n${transcript}`,
        },
      ],
      temperature: 0.2,
      firstTokenTimeoutMs: Math.min(20000, settings.llm.firstTokenTimeoutMs),
      signal: controller.signal,
      onDelta: () => undefined,
    });

    const extracted = parseMemoryExtractionOutput(result.rawContent);
    if (!extracted) {
      return null;
    }

    return repo.addMemorySummary({
      characterId,
      sessionId,
      summaryText: extracted.summaryText,
      importance: extracted.importance,
    });
  } catch {
    return null;
  } finally {
    inFlightSessions.delete(sessionId);
  }
}

export async function maybeAutoSummarizeSession(
  ctx: MainAppContext,
  sessionId: string,
  characterId: string
): Promise<void> {
  const settings = ctx.settingsService.getSettings();
  if (!settings.llm.memory?.enabled) {
    return;
  }

  const repo = ctx.getRepository();
  const interval = Math.max(4, settings.llm.memory.autoSummarizeEveryMessages || 8);
  const totalCount = repo.getSessionMessageCount(sessionId);
  if (totalCount < interval || totalCount % interval !== 0) {
    return;
  }

  const latestAt = repo.getLatestSessionSummaryCreatedAt(sessionId);
  if (latestAt && Date.now() - latestAt < 30_000) {
    return;
  }

  await summarizeSessionMessages(ctx, sessionId, characterId);
}
