import { OpenAiCompatibleProvider } from './openai-compatible';
import type { FetchLike } from './provider';

export const MISTRAL_ENDPOINT = 'https://api.mistral.ai/v1/chat/completions';
export const MISTRAL_DEFAULT_MODEL = 'mistral-small-latest';

export class MistralProvider extends OpenAiCompatibleProvider {
  constructor(apiKey: string, model = MISTRAL_DEFAULT_MODEL, fetchImpl?: FetchLike) {
    super({ name: 'mistral', endpoint: MISTRAL_ENDPOINT, apiKey, model, fetchImpl });
  }
}
