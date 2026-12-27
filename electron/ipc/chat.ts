import crypto from 'node:crypto';
import { ipcMain, type WebContents } from 'electron';
import type {
  AppSettings,
  ChatSendRequest,
  ChatSendResponse,
  ChatStreamEvent,
  LLMProviderId,
} from '../../shared/types';
import { parseCompleteText } from '../../src/lib/streamParser';
import { GeminiLLMProvider } from '../services/llm/gemini';
import {
  buildSystemPromptWithTagRules,
  LLMProviderError,
  type LLMChatMessage,
  type LLMProvider,
} from '../services/llm/interface';
import { OllamaLLMProvider } from '../services/llm/ollama';
import { OpenAICompatibleLLMProvider } from '../services/llm/openai-compatible';
import { OpenRouterLLMProvider } from '../services/llm/openrouter';
import {
  buildLongTermMemoryPromptBlock,
  maybeAutoSummarizeSession,
} from '../services/memory';
import {
  retrieveRagContext,
  splitAvatarTagsAndFinalizeCitations,
} from '../services/rag/service';
import { formatWebSearchContext, searchTavily } from '../services/search/tavily';
import type { MainAppContext } from './context';

const activeRequests = new Map<string, AbortController>();

function sendStreamEvent(sender: WebContents, payload: ChatStreamEvent): void {
  if (!sender.isDestroyed()) {
    sender.send('chat:stream-event', payload);
  }
}

export function createLLMProviderById(
  ctx: MainAppContext,
  settings: AppSettings,
  providerId: LLMProviderId
): {
  provider: LLMProvider;
  temperature: number;
  model: string;
} {
  if (providerId === 'ollama') {
    return {
      provider: new OllamaLLMProvider({
        baseUrl: settings.llm.ollama.baseUrl,
        model: settings.llm.ollama.model,
        numCtx: settings.llm.ollama.numCtx,
      }),
      temperature: settings.llm.ollama.temperature,
      model: settings.llm.ollama.model,
    };
  }

  if (providerId === 'gemini') {
    const apiKey = ctx.secretStore.getSecret('GEMINI_API_KEY') ?? '';
    return {
      provider: new GeminiLLMProvider({
        apiKey,
        model: settings.llm.gemini.model,
      }),
      temperature: settings.llm.gemini.temperature,
      model: settings.llm.gemini.model,
    };
  }

  if (providerId === 'openrouter') {
    const apiKey = ctx.secretStore.getSecret('OPENROUTER_API_KEY') ?? '';
    return {
      provider: new OpenRouterLLMProvider({
        baseUrl: settings.llm.openrouter.baseUrl,
        model: settings.llm.openrouter.model,
        apiKey,
      }),
      temperature: settings.llm.openrouter.temperature,
      model: settings.llm.openrouter.model,
    };
  }

  const customApiKey = ctx.secretStore.getSecret('OPENAI_COMPATIBLE_API_KEY') ?? '';
  return {
    provider: new OpenAICompatibleLLMProvider({
      providerId: 'openai_compatible',
      baseUrl: settings.llm.openai_compatible.baseUrl,
      model: settings.llm.openai_compatible.model,
      apiKey: customApiKey,
      requireApiKey: false,
    }),
    temperature: settings.llm.openai_compatible.temperature,
    model: settings.llm.openai_compatible.model,
  };
}

function resolveCloudFallbackProvider(
  ctx: MainAppContext,
  failedProvider: LLMProviderId
): LLMProviderId | null {
  if (failedProvider !== 'ollama' && failedProvider !== 'openai_compatible') {
    return null;
  }
  if (ctx.secretStore.getSecret('GEMINI_API_KEY')) {
    return 'gemini';
  }
  if (ctx.secretStore.getSecret('OPENROUTER_API_KEY')) {
    return 'openrouter';
  }
  return null;
}

function buildAutoSessionTitle(userText: string): string {
  const singleLine = userText.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= 28) {
    return singleLine || '新しい会話';
  }
  return `${singleLine.slice(0, 28)}...`;
}

export function registerChatIpc(ctx: MainAppContext): void {
  ipcMain.handle(
    'chat:send',
    async (event, request: ChatSendRequest): Promise<ChatSendResponse> => {
      const repo = ctx.getRepository();
      const settings = ctx.settingsService.getSettings();
      const trimmedContent = request.content.trim();

      if (!trimmedContent && !request.skipUserMessageSave) {
        throw new Error('メッセージが空です。');
      }

      const session = repo.getSession(request.sessionId);
      if (!session) {
        throw new Error('指定されたセッションが見つかりません。');
      }

      let userMessage = null;
      if (!request.skipUserMessageSave) {
        const existingMessages = repo.getMessages(request.sessionId, 1);
        userMessage = repo.addMessage({
          sessionId: request.sessionId,
          role: 'user',
          content: trimmedContent,
        });

        if (existingMessages.length === 0 && session.title === '新しい会話') {
          repo.updateSessionTitle(request.sessionId, buildAutoSessionTitle(trimmedContent));
        }
      }

      const requestId = crypto.randomUUID();
      const controller = new AbortController();
      activeRequests.set(requestId, controller);

      const sender = event.sender;
      const characterPack =
        ctx.settingsService.getCharacter(request.characterId) ??
        ctx.settingsService.listCharacters()[0] ??
        null;

      void (async () => {
        let accumulatedRaw = '';
        let activeProviderId: LLMProviderId = settings.llm.provider;
        let modelName = '';

        try {
          let systemPrompt = characterPack
            ? buildSystemPromptWithTagRules(characterPack.systemPrompt, characterPack.profile)
            : 'あなたは親切なAIアシスタントです。';

          if (settings.llm.memory?.enabled) {
            const memories = repo.listMemorySummaries(
              request.characterId,
              settings.llm.memory.maxInjectedSummaries || 8
            );
            systemPrompt += buildLongTermMemoryPromptBlock(memories);
          }

          const maxMessages = Math.max(2, settings.llm.maxHistoryTurns * 2);
          const recent = repo.getRecentMessages(request.sessionId, maxMessages);
          const historyMessages: LLMChatMessage[] = recent
            .filter((msg) => msg.role === 'user' || msg.role === 'assistant')
            .map((msg) => ({
              role: msg.role === 'assistant' ? 'assistant' : 'user',
              content: msg.content,
            }));

          const latestUserQuery =
            [...historyMessages].reverse().find((m) => m.role === 'user')?.content ?? trimmedContent;

          const ragResult = settings.rag?.enabled
            ? await retrieveRagContext(ctx, {
                query: latestUserQuery,
                characterId: request.characterId,
                sessionId: request.sessionId,
                signal: controller.signal,
                overrideSettings: settings,
              })
            : { mode: 'none' as const, hits: [], promptBlock: '' };

          if (ragResult.promptBlock) {
            systemPrompt += ragResult.promptBlock;
          }

          const runWithProvider = async (providerId: LLMProviderId) => {
            const built = createLLMProviderById(ctx, settings, providerId);
            activeProviderId = built.provider.id;
            modelName = built.model;

            const webSearchEnabled = Boolean(settings.llm.webSearch?.enabled);
            const useGeminiGrounding =
              webSearchEnabled &&
              providerId === 'gemini' &&
              settings.llm.webSearch.provider === 'gemini_grounding';

            let effectiveSystemPrompt = systemPrompt;
            if (webSearchEnabled && !useGeminiGrounding) {
              const tavilyKey = ctx.secretStore.getSecret('TAVILY_API_KEY') ?? '';
              const latestUserMsg = [...historyMessages]
                .reverse()
                .find((m) => m.role === 'user')?.content;
              if (tavilyKey && latestUserMsg) {
                const searchRes = await searchTavily(
                  tavilyKey,
                  latestUserMsg,
                  settings.llm.webSearch.maxResults,
                  controller.signal
                );
                const webCtx = formatWebSearchContext(
                  latestUserMsg,
                  searchRes.answer,
                  searchRes.results
                );
                if (webCtx) {
                  effectiveSystemPrompt += webCtx;
                }
              }
            }

            return built.provider.streamChat({
              systemPrompt: effectiveSystemPrompt,
              messages: historyMessages,
              temperature: built.temperature,
              firstTokenTimeoutMs: settings.llm.firstTokenTimeoutMs,
              enableGoogleSearch: useGeminiGrounding,
              signal: controller.signal,
              onDelta: (delta) => {
                accumulatedRaw += delta;
                sendStreamEvent(sender, {
                  type: 'chunk',
                  requestId,
                  sessionId: request.sessionId,
                  delta,
                });
              },
            });
          };

          let result;
          try {
            result = await runWithProvider(settings.llm.provider);
          } catch (primaryErr) {
            const llmPrimaryErr =
              primaryErr instanceof LLMProviderError
                ? primaryErr
                : new LLMProviderError(
                    'UNKNOWN',
                    activeProviderId,
                    primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
                  );

            const canFallback =
              settings.llm.fallbackToCloudOnError &&
              accumulatedRaw.length === 0 &&
              !controller.signal.aborted &&
              (llmPrimaryErr.code === 'CONNECTION_REFUSED' || llmPrimaryErr.code === 'TIMEOUT');

            const fallbackProvider = canFallback
              ? resolveCloudFallbackProvider(ctx, settings.llm.provider)
              : null;

            if (!fallbackProvider) {
              throw llmPrimaryErr;
            }

            sendStreamEvent(sender, {
              type: 'fallback',
              requestId,
              sessionId: request.sessionId,
              fromProvider: settings.llm.provider,
              toProvider: fallbackProvider,
              reason: llmPrimaryErr.message,
              endpointUrl: llmPrimaryErr.endpointUrl,
            });

            result = await runWithProvider(fallbackProvider);
          }

          const parsed = parseCompleteText(result.rawContent, {
            sentenceSplitPattern: settings.tts.sentenceSplitPattern,
          });
          const { avatarTags, citations } = splitAvatarTagsAndFinalizeCitations(
            parsed.tags,
            ragResult.hits
          );

          const cleanText = parsed.cleanText || '（応答が空でした）';
          const savedAssistant = repo.addMessage({
            sessionId: request.sessionId,
            role: 'assistant',
            content: cleanText,
            rawContent: result.rawContent,
            provider: activeProviderId,
            model: result.model,
            metadata: {
              tags: avatarTags,
              citations: citations.length > 0 ? citations : undefined,
              latencyMs: result.latencyMs,
            },
          });

          sendStreamEvent(sender, {
            type: 'done',
            requestId,
            sessionId: request.sessionId,
            message: savedAssistant,
            rawContent: result.rawContent,
            latencyMs: result.latencyMs,
          });

          // Trigger non-blocking long-term memory summarization in the background
          void maybeAutoSummarizeSession(ctx, request.sessionId, request.characterId);
        } catch (error) {
          const llmError =
            error instanceof LLMProviderError
              ? error
              : new LLMProviderError(
                  'UNKNOWN',
                  activeProviderId,
                  error instanceof Error ? error.message : String(error)
                );

          if (llmError.code === 'ABORTED') {
            let partialMessage = null;
            if (accumulatedRaw.trim().length > 0) {
              const parsed = parseCompleteText(accumulatedRaw, {
                sentenceSplitPattern: settings.tts.sentenceSplitPattern,
              });
              const { avatarTags } = splitAvatarTagsAndFinalizeCitations(parsed.tags, []);
              if (parsed.cleanText.length > 0) {
                partialMessage = repo.addMessage({
                  sessionId: request.sessionId,
                  role: 'assistant',
                  content: parsed.cleanText,
                  rawContent: accumulatedRaw,
                  provider: activeProviderId,
                  model: modelName || null,
                  metadata: {
                    tags: avatarTags,
                    aborted: true,
                  },
                });
              }
            }

            sendStreamEvent(sender, {
              type: 'aborted',
              requestId,
              sessionId: request.sessionId,
              partialMessage,
            });
          } else {
            sendStreamEvent(sender, {
              type: 'error',
              requestId,
              sessionId: request.sessionId,
              code: llmError.code,
              message: llmError.message,
              endpointUrl: llmError.endpointUrl,
              provider: llmError.provider,
            });
          }
        } finally {
          activeRequests.delete(requestId);
        }
      })();

      return {
        requestId,
        userMessage,
      };
    }
  );

  ipcMain.handle('chat:abort', (_event, requestId: string): boolean => {
    const controller = activeRequests.get(requestId);
    if (!controller) {
      return false;
    }
    controller.abort();
    activeRequests.delete(requestId);
    return true;
  });
}

export function abortAllChatRequests(): void {
  for (const controller of activeRequests.values()) {
    controller.abort();
  }
  activeRequests.clear();
}
