import { needsEnrichment, parseEnrichment } from './deck-model';
import type { DeckItem } from './types';

/**
 * File d'analyse du Deck enrichi : traite les éléments en attente un par un.
 * Logique pure (dépendances injectées) pour être testable sans Chrome ni réseau.
 */
export interface EnricherDeps {
  loadDeck(): Promise<DeckItem[]>;
  update(id: string, patch: Partial<DeckItem>): Promise<void>;
  /** Appelle l'IA et renvoie sa réponse brute. Les erreurs HTTP portent un `status` numérique. */
  analyze(item: DeckItem): Promise<string>;
  sleep(ms: number): Promise<void>;
}

export interface EnricherOptions {
  /** Pause entre deux éléments (ménage le quota de requêtes par minute). */
  gapMs: number;
  /** Attente après un 429 avant de réessayer. */
  retryMs: number;
  /** Nombre de 429 consécutifs tolérés avant d'abandonner pour cette fois. */
  maxRetries: number;
}

export const DEFAULT_ENRICHER_OPTIONS: EnricherOptions = { gapMs: 1500, retryMs: 15000, maxRetries: 3 };

/**
 * Pourquoi la file s'est arrêtée. Hors `empty`, les éléments restants gardent l'état 'pending'
 * et seront repris plus tard (nouvel ajout, ouverture des options, redémarrage du navigateur).
 */
export type EnricherStop = 'empty' | 'missing-key' | 'auth' | 'network' | 'rate-limited';

export interface EnricherResult {
  processed: number;
  failed: number;
  stop: EnricherStop;
}

/** Statut HTTP porté par l'erreur (LlmError), sinon undefined (erreur réseau, etc.). */
function errorStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as { status: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}

export async function drainEnrichmentQueue(
  deps: EnricherDeps,
  options: EnricherOptions = DEFAULT_ENRICHER_OPTIONS,
): Promise<EnricherResult> {
  let processed = 0;
  let failed = 0;
  let retries = 0;

  for (;;) {
    const item = (await deps.loadDeck()).find(needsEnrichment);
    if (!item) return { processed, failed, stop: 'empty' };

    let raw: string;
    try {
      raw = await deps.analyze(item);
    } catch (err) {
      const status = errorStatus(err);
      if (status === 429) {
        if (++retries > options.maxRetries) return { processed, failed, stop: 'rate-limited' };
        await deps.sleep(options.retryMs);
        continue; // même élément
      }
      if (status === 0) return { processed, failed, stop: 'missing-key' };
      if (status === 401 || status === 402 || status === 403) return { processed, failed, stop: 'auth' };
      if (status === undefined) return { processed, failed, stop: 'network' };
      // Autre erreur HTTP propre à cet élément : on le marque en échec et on passe au suivant.
      await deps.update(item.id, {
        enrichment: 'failed',
        enrichError: err instanceof Error ? err.message : String(err),
      });
      failed++;
      retries = 0;
      await deps.sleep(options.gapMs);
      continue;
    }

    retries = 0;
    const parsed = parseEnrichment(raw);
    if (parsed) {
      await deps.update(item.id, { ...parsed, enrichment: 'done', enrichError: undefined });
      processed++;
    } else {
      await deps.update(item.id, { enrichment: 'failed', enrichError: 'Réponse de l’IA illisible.' });
      failed++;
    }
    await deps.sleep(options.gapMs);
  }
}
