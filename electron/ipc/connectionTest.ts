import { ipcMain } from 'electron';
import type { AppSettings, ConnectionTestResult } from '../../shared/types';
import { LLMProviderError } from '../services/llm/interface';
import { createEmbeddingProviderById, EmbeddingProviderError } from '../services/rag/embeddings';
import { STTProviderError } from '../services/stt/interface';
import { TTSProviderError, wrapPcm16ToWav } from '../services/tts/interface';
import { createLLMProviderById } from './chat';
import type { MainAppContext } from './context';
import { createSTTProviderById } from './stt';
import { createTTSProviderById } from './tts';

async function testOllamaModels(baseUrl: string, configuredModel: string): Promise<ConnectionTestResult> {
  const base = baseUrl.replace(/\/+$/, '');
  const endpointUrl = `${base}/models`;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(endpointUrl, { signal: controller.signal });
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return {
        ok: false,
        provider: 'ollama',
        latencyMs,
        endpointUrl,
        message: `Ollama 接続エラー (HTTP ${res.status}): ${body.slice(0, 200) || res.statusText}`,
      };
    }

    const parsed = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = (parsed.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
    const hasConfigured = models.includes(configuredModel);

    return {
      ok: true,
      provider: 'ollama',
      latencyMs,
      endpointUrl,
      message: hasConfigured
        ? `Ollama に接続成功（モデル '${configuredModel}' を確認）`
        : `Ollama に接続成功（注意: '${configuredModel}' は一覧に見つかりませんでした）`,
      details:
        models.length > 0
          ? `検出モデル (${models.length}件): ${models.slice(0, 6).join(', ')}`
          : 'インストール済みモデルが 0 件です。',
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const isAbort = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false,
      provider: 'ollama',
      latencyMs,
      endpointUrl,
      message: isAbort
        ? `Ollama 接続テストがタイムアウトしました (${endpointUrl})`
        : `Ollama に接続できません (${endpointUrl})。サーバーが起動しているか確認してください。`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function registerConnectionTestIpc(ctx: MainAppContext): void {
  ipcMain.handle(
    'connection:test-llm',
    async (_event, settingsOverride?: AppSettings): Promise<ConnectionTestResult> => {
      const settings = settingsOverride ?? ctx.settingsService.getSettings();
      const providerId = settings.llm.provider;

      if (providerId === 'ollama') {
        return testOllamaModels(settings.llm.ollama.baseUrl, settings.llm.ollama.model);
      }

      const startedAt = Date.now();
      const controller = new AbortController();

      try {
        const { provider, model } = createLLMProviderById(ctx, settings, providerId);
        let received = '';

        const result = await provider.streamChat({
          systemPrompt: 'Reply briefly with OK.',
          messages: [{ role: 'user', content: 'Say OK.' }],
          temperature: 0,
          firstTokenTimeoutMs: Math.min(15000, settings.llm.firstTokenTimeoutMs),
          signal: controller.signal,
          onDelta: (delta) => {
            received += delta;
            if (received.length >= 16) {
              controller.abort();
            }
          },
        });

        return {
          ok: true,
          provider: providerId,
          latencyMs: result.latencyMs || Date.now() - startedAt,
          message: `${providerId} (${model}) との接続・応答を確認しました`,
          details: `応答サンプル: "${(result.rawContent || received).trim().slice(0, 60)}"`,
        };
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        if (error instanceof LLMProviderError && error.code === 'ABORTED') {
          return {
            ok: true,
            provider: providerId,
            latencyMs,
            message: `${providerId} とのストリーミング接続を確認しました`,
          };
        }

        const llmErr =
          error instanceof LLMProviderError
            ? error
            : new LLMProviderError(
                'UNKNOWN',
                providerId,
                error instanceof Error ? error.message : String(error)
              );

        return {
          ok: false,
          provider: providerId,
          latencyMs,
          endpointUrl: llmErr.endpointUrl,
          message: llmErr.message,
        };
      }
    }
  );

  ipcMain.handle(
    'connection:test-tts',
    async (
      _event,
      settingsOverride?: AppSettings,
      characterId?: string
    ): Promise<ConnectionTestResult> => {
      const settings = settingsOverride ?? ctx.settingsService.getSettings();
      const providerId = settings.tts.provider;
      const targetCharId = characterId || settings.activeCharacterId;
      const characterPack =
        ctx.settingsService.getCharacter(targetCharId) ??
        ctx.settingsService.listCharacters()[0] ??
        null;

      const startedAt = Date.now();
      const controller = new AbortController();

      try {
        // Test the exact Settings form values without letting character voiceOverride mask them
        const provider = createTTSProviderById(ctx, settings, providerId, characterPack, {
          ignoreVoiceOverride: true,
        });
        const output = await provider.synthesize({
          text: 'こんにちは、音声テストです。',
          timeoutMs: settings.tts.timeoutMs,
          signal: controller.signal,
        });

        return {
          ok: true,
          provider: providerId,
          latencyMs: output.latencyMs,
          message: `${providerId} の音声合成テストに成功しました (${Math.round(output.audio.byteLength / 1024)} KB)`,
          sampleAudioBase64: output.audio.toString('base64'),
          sampleMimeType: output.mimeType,
        };
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        const ttsErr =
          error instanceof TTSProviderError
            ? error
            : new TTSProviderError(
                'UNKNOWN',
                providerId,
                error instanceof Error ? error.message : String(error)
              );

        return {
          ok: false,
          provider: providerId,
          latencyMs,
          endpointUrl: ttsErr.endpointUrl,
          message: ttsErr.message,
        };
      }
    }
  );

  ipcMain.handle(
    'connection:test-stt',
    async (_event, settingsOverride?: AppSettings): Promise<ConnectionTestResult> => {
      const settings = settingsOverride ?? ctx.settingsService.getSettings();
      const providerId = settings.stt.provider;

      if (providerId === 'web_speech') {
        return {
          ok: true,
          provider: 'web_speech',
          latencyMs: 0,
          message: 'Web Speech API はブラウザ／レンダラー側で動作します（マイク入力時に利用されます）。',
        };
      }

      const startedAt = Date.now();
      const controller = new AbortController();

      try {
        const provider = createSTTProviderById(ctx, settings, providerId);
        // Generate 0.4s silent 16kHz mono WAV as minimal connectivity payload
        const silentPcm = Buffer.alloc(16000 * 2 * 0.4);
        const silentWav = wrapPcm16ToWav(silentPcm, 16000, 1, 16);
        const result = await provider.transcribe({
          audio: silentWav,
          mimeType: 'audio/wav',
          language: settings.stt.faster_whisper_local.language,
          timeoutMs: providerId === 'faster_whisper_local' ? 120000 : 25000,
          signal: controller.signal,
        });

        return {
          ok: true,
          provider: providerId,
          latencyMs: result.latencyMs,
          message: `${providerId} への接続・文字起こしエンドポイント応答を確認しました`,
        };
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        const sttErr =
          error instanceof STTProviderError
            ? error
            : new STTProviderError(
                'UNKNOWN',
                providerId,
                error instanceof Error ? error.message : String(error)
              );
        return {
          ok: false,
          provider: providerId,
          latencyMs,
          endpointUrl: sttErr.endpointUrl,
          message: sttErr.message,
        };
      }
    }
  );

  ipcMain.handle(
    'connection:test-embedding',
    async (_event, settingsOverride?: AppSettings): Promise<ConnectionTestResult> => {
      const settings = settingsOverride ?? ctx.settingsService.getSettings();
      const providerId = settings.rag.embeddingProvider;

      if (providerId === 'keyword_only') {
        return {
          ok: true,
          provider: 'keyword_only',
          latencyMs: 0,
          message: 'キーワード検索のみモード（SQLite FTS5 trigram）でローカル動作します。',
        };
      }

      const startedAt = Date.now();
      const controller = new AbortController();
      try {
        const provider = createEmbeddingProviderById(ctx, settings, providerId);
        if (!provider) {
          return {
            ok: false,
            provider: providerId,
            latencyMs: Date.now() - startedAt,
            message: 'Embedding プロバイダーの初期化に失敗しました。',
          };
        }

        const vectors = await provider.embedTexts(['社内規則と学習ドキュメントの検索テスト'], {
          taskType: 'RETRIEVAL_QUERY',
          timeoutMs: 20000,
          signal: controller.signal,
        });
        const dim = vectors[0]?.length ?? 0;
        return {
          ok: dim > 0,
          provider: providerId,
          latencyMs: Date.now() - startedAt,
          message: `${providerId} (${provider.model}) の Embedding 生成に成功しました（${dim}次元）`,
          details: `ベクトル次元数: ${dim} / ローカル SQLite への保存に対応`,
        };
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        const embedErr =
          error instanceof EmbeddingProviderError
            ? error
            : new EmbeddingProviderError(
                'UNKNOWN',
                providerId,
                error instanceof Error ? error.message : String(error)
              );
        return {
          ok: false,
          provider: providerId,
          latencyMs,
          endpointUrl: embedErr.endpointUrl,
          message: embedErr.message,
        };
      }
    }
  );
}
