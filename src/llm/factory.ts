import type { ProviderName } from '../core/types';
import { GroqProvider } from './groq';
import { MistralProvider } from './mistral';
import type { ExplainProvider, FetchLike } from './provider';

export function createProvider(name: ProviderName, apiKey: string, model?: string, fetchImpl?: FetchLike): ExplainProvider {
  switch (name) {
    case 'groq':
      return new GroqProvider(apiKey, model || undefined, fetchImpl);
    case 'mistral':
      return new MistralProvider(apiKey, model || undefined, fetchImpl);
  }
}
