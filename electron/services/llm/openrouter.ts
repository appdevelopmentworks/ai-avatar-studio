import { OpenAICompatibleLLMProvider } from './openai-compatible';

export interface OpenRouterConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export class OpenRouterLLMProvider extends OpenAICompatibleLLMProvider {
  constructor(config: OpenRouterConfig) {
    super({
      providerId: 'openrouter',
      baseUrl: config.baseUrl || 'https://openrouter.ai/api/v1',
      model: config.model,
      apiKey: config.apiKey,
      requireApiKey: true,
      extraHeaders: {
        'HTTP-Referer': 'https://ai-avatar-studio.local',
        'X-Title': 'AI Avatar Studio',
      },
    });
  }
}
