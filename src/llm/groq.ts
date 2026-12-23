import { GENERATION_PARAMS } from './prompt';
import { OpenAiCompatibleProvider } from './openai-compatible';
import type { FetchLike } from './provider';

export const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
/**
 * Choix issu du benchmark (déc. 2026) : meilleure qualité d'explication et 1er token le plus rapide (~300 ms),
 * aucune fuite d'IPA. En « preview » chez Groq → repli automatique sur GROQ_FALLBACK_MODEL (stable, production).
 * gpt-oss-20b a été écarté : trop faible pour les sous-entendus et la prononciation.
 */
export const GROQ_DEFAULT_MODEL = 'qwen/qwen3.8-27b';
export const GROQ_FALLBACK_MODEL = 'openai/gpt-oss-120b';

/**
 * Réglages par famille de modèles Groq.
 * gpt-oss raisonne avant de répondre : effort minimal (la tâche est courte) et réflexion masquée,
 * avec une marge de tokens car la réflexion est décomptée du plafond.
 */
export function groqModelTuning(model: string): { extraBody: Record<string, unknown>; maxTokens: number } {
  if (model.startsWith('openai/gpt-oss')) {
    return { extraBody: { reasoning_effort: 'low', include_reasoning: false }, maxTokens: GENERATION_PARAMS.maxTokens + 400 };
  }
  return { extraBody: {}, maxTokens: GENERATION_PARAMS.maxTokens };
}

export class GroqProvider extends OpenAiCompatibleProvider {
  constructor(apiKey: string, model = GROQ_DEFAULT_MODEL, fetchImpl?: FetchLike) {
    super({ name: 'groq', endpoint: GROQ_ENDPOINT, apiKey, model, fetchImpl, ...groqModelTuning(model) });
  }
}
