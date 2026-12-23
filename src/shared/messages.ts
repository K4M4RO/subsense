import type { NewDeckItem, ProviderName, SubtitleCandidate, SubtitleQuery } from '../core/types';
import type { ExplainInput } from '../llm/provider';

/** Messages ponctuels content script / options → service worker (chrome.runtime.sendMessage). */
export type RuntimeRequest =
  | { type: 'subtitles:search'; query: SubtitleQuery }
  | { type: 'subtitles:download'; candidate: SubtitleCandidate }
  | { type: 'library:lookup'; query: SubtitleQuery }
  | { type: 'open-options' }
  // Deck : le service worker est le seul à écrire dedans.
  | { type: 'deck:add'; item: NewDeckItem }
  | { type: 'deck:remove'; id: string }
  /** Remet en analyse les éléments en échec (tous, ou seulement `id`). */
  | { type: 'deck:retry'; id?: string }
  /** Relance l'analyse des éléments en attente. */
  | { type: 'deck:enrich' }
  /** Met à jour le Google Doc de séance (import de la section Gemini puis réécriture). */
  | { type: 'gdoc:sync' };

export type RuntimeResponse<T> = { ok: true; data: T } | { ok: false; error: string };

/** Message service worker → content script. */
export type TabMessage = { type: 'toggle-overlay' };

/** Port de streaming des explications (chrome.runtime.connect). */
export const EXPLAIN_PORT = 'explain';

/** `id` est renvoyé dans chaque événement pour ignorer les fragments d'une requête annulée. */
export type ExplainPortRequest = { type: 'explain'; id: number; input: ExplainInput };

export type ExplainPortEvent =
  | { type: 'start'; id: number; provider: ProviderName; model: string }
  | { type: 'token'; id: number; text: string }
  | { type: 'done'; id: number; text: string; provider: ProviderName; model: string; totalMs: number }
  | { type: 'error'; id: number; message: string };
