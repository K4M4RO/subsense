import type { ProviderName } from '../core/types';

export interface ExplainInput {
  /** Réplique à expliquer. */
  line: string;
  prevLine?: string;
  nextLine?: string;
  /** Série / épisode, pour le contexte. */
  title?: string;
}

export interface ExplainOptions {
  signal?: AbortSignal;
  /** Reçoit chaque fragment de texte au fil du streaming. */
  onToken?: (chunk: string) => void;
}

export interface ExplainResult {
  text: string;
  provider: ProviderName;
  model: string;
  /** Temps jusqu'au premier fragment reçu (ms). */
  ttftMs: number;
  /** Latence totale (ms). */
  totalMs: number;
}

export interface CompleteOptions {
  signal?: AbortSignal;
  /** Plafond de tokens de la réponse visible (une marge est ajoutée pour les modèles à raisonnement). */
  maxTokens?: number;
  temperature?: number;
}

/** Interface commune Groq / Mistral. */
export interface ExplainProvider {
  readonly name: ProviderName;
  readonly model: string;
  /** Explication en streaming (overlay). */
  explain(input: ExplainInput, options?: ExplainOptions): Promise<ExplainResult>;
  /** Appel simple non streamé (ex. extraction JSON pour le Deck). */
  complete(system: string, user: string, options?: CompleteOptions): Promise<string>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class LlmError extends Error {
  constructor(
    readonly provider: ProviderName,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}
