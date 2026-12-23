import type { ProviderName } from '../core/types';
import { GENERATION_PARAMS, SYSTEM_PROMPT, buildUserPrompt } from './prompt';
import { LlmError } from './provider';
import type {
  CompleteOptions,
  ExplainInput,
  ExplainOptions,
  ExplainProvider,
  ExplainResult,
  FetchLike,
} from './provider';
import { createSseParser, extractDelta } from './sse';

export interface OpenAiCompatibleConfig {
  name: ProviderName;
  endpoint: string;
  apiKey: string;
  model: string;
  fetchImpl?: FetchLike;
  /** Paramètres propres au fournisseur/modèle, fusionnés dans le corps de la requête. */
  extraBody?: Record<string, unknown>;
  /** Plafond de tokens générés (les modèles à raisonnement comptent aussi leur réflexion). */
  maxTokens?: number;
}

/** Base commune : Groq et Mistral exposent tous deux une API chat/completions compatible OpenAI. */
export abstract class OpenAiCompatibleProvider implements ExplainProvider {
  readonly name: ProviderName;
  readonly model: string;
  private readonly endpoint: string;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly extraBody: Record<string, unknown>;
  private readonly maxTokens: number;

  protected constructor(config: OpenAiCompatibleConfig) {
    if (!config.apiKey) throw new LlmError(config.name, 0, `Clé API ${config.name} manquante (voir les options).`);
    this.name = config.name;
    this.model = config.model;
    this.endpoint = config.endpoint;
    this.apiKey = config.apiKey;
    this.fetchImpl = config.fetchImpl ?? ((input, init) => fetch(input, init));
    this.extraBody = config.extraBody ?? {};
    this.maxTokens = config.maxTokens ?? GENERATION_PARAMS.maxTokens;
  }

  async explain(input: ExplainInput, options: ExplainOptions = {}): Promise<ExplainResult> {
    const t0 = performance.now();
    const res = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      signal: options.signal,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({
        model: this.model,
        stream: true,
        temperature: GENERATION_PARAMS.temperature,
        max_tokens: this.maxTokens,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildUserPrompt(input) },
        ],
        ...this.extraBody,
      }),
    });

    if (!res.ok || !res.body) {
      const detail = await safeErrorDetail(res);
      throw new LlmError(this.name, res.status, `${this.name} HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
    }

    let text = '';
    let ttftMs = -1;
    const parser = createSseParser((payload) => {
      const delta = extractDelta(payload);
      if (!delta) return;
      if (ttftMs < 0) ttftMs = performance.now() - t0;
      text += delta;
      options.onToken?.(delta);
    });

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    while (!parser.done) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    parser.end();
    reader.cancel().catch(() => {});

    const totalMs = performance.now() - t0;
    return { text: text.trim(), provider: this.name, model: this.model, ttftMs: ttftMs < 0 ? totalMs : ttftMs, totalMs };
  }

  async complete(system: string, user: string, options: CompleteOptions = {}): Promise<string> {
    // Les modèles à raisonnement ont une marge de tokens en plus : on la conserve.
    const reasoningMargin = Math.max(0, this.maxTokens - GENERATION_PARAMS.maxTokens);
    const res = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      signal: options.signal,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        stream: false,
        temperature: options.temperature ?? 0.2,
        max_tokens: (options.maxTokens ?? GENERATION_PARAMS.maxTokens) + reasoningMargin,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        ...this.extraBody,
      }),
    });

    if (!res.ok) {
      const detail = await safeErrorDetail(res);
      throw new LlmError(this.name, res.status, `${this.name} HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
    }
    const json = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = json.choices?.[0]?.message?.content;
    return typeof content === 'string' ? content.trim() : '';
  }
}

async function safeErrorDetail(res: Response): Promise<string> {
  try {
    const body = await res.text();
    try {
      const json = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
      const msg = typeof json.error === 'string' ? json.error : json.error?.message ?? json.message;
      if (msg) return String(msg).slice(0, 200);
    } catch {
      /* pas du JSON */
    }
    return body.slice(0, 200);
  } catch {
    return '';
  }
}
