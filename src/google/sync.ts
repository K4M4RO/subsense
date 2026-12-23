import type { GeminiImport } from '../core/deck-model';
import {
  DOC_TITLE,
  buildFillRequests,
  buildInitRequests,
  buildRewriteRequests,
  deckToDocRows,
  docPlainText,
  findSections,
  readGeminiEntries,
} from '../core/gdoc-model';
import type { DocsDocument, DocsRequest } from '../core/gdoc-model';
import type { DeckItem } from '../core/types';
import { docUrl } from './docs-client';

/** Sous-ensemble du client Google utilisé par la synchro (remplaçable dans les tests). */
export interface DocsApi {
  create(title: string): Promise<DocsDocument>;
  get(documentId: string): Promise<DocsDocument>;
  batchUpdate(documentId: string, requests: DocsRequest[]): Promise<void>;
  isAvailable(documentId: string): Promise<boolean>;
}

export interface SessionDocState {
  documentId: string;
  lastSyncAt?: number;
}

export interface SyncDeps {
  api: DocsApi;
  loadState(): Promise<SessionDocState | null>;
  saveState(state: SessionDocState): Promise<void>;
  /** Copie de sécurité du texte du Doc avant réécriture. */
  saveBackup(text: string): Promise<void>;
  getDeck(): Promise<DeckItem[]>;
  importFromGemini(entries: readonly GeminiImport[]): Promise<number>;
  now(): number;
}

export interface SyncResult {
  url: string;
  created: boolean;
  /** Mots ajoutés par Gemini et importés dans le Deck. */
  imported: number;
  /** Éléments écrits dans la section 1. */
  written: number;
}

export const STRUCTURE_ERROR =
  'Structure du Doc introuvable : les titres « 1. Active Vocabulary » et « 2. Added by Gemini » doivent rester en place. Rien n’a été modifié.';

/**
 * Synchronise le Doc de séance :
 *   1. crée le Doc s'il n'existe pas encore (une seule fois) ;
 *   2. lit la section 2 et importe dans le Deck ce que Gemini y a ajouté ;
 *   3. seulement ensuite, réécrit la section 1 à partir du Deck et vide la section 2.
 * Les consignes en haut du Doc ne sont jamais réécrites.
 */
export async function syncSessionDoc(deps: SyncDeps): Promise<SyncResult> {
  const { api } = deps;
  let state = await deps.loadState();
  let created = false;

  if (!state || !(await api.isAvailable(state.documentId))) {
    const doc = await api.create(DOC_TITLE);
    if (!doc.documentId) throw new Error('Google n’a pas renvoyé l’identifiant du nouveau Doc.');
    await api.batchUpdate(doc.documentId, buildInitRequests());
    state = { documentId: doc.documentId };
    await deps.saveState(state);
    created = true;
  }
  const id = state.documentId;

  const doc = await api.get(id);
  const sections = findSections(doc);
  if (!sections) throw new Error(STRUCTURE_ERROR);

  await deps.saveBackup(docPlainText(doc));

  // Import AVANT réécriture : si l'import échoue, la section 2 n'est pas vidée.
  const entries = readGeminiEntries(doc, sections);
  const imported = entries.length ? await deps.importFromGemini(entries) : 0;

  const rows = deckToDocRows(await deps.getDeck());
  await api.batchUpdate(id, buildRewriteRequests(doc, sections, rows.length, new Date(deps.now())));
  await api.batchUpdate(id, buildFillRequests(await api.get(id), rows));

  await deps.saveState({ documentId: id, lastSyncAt: deps.now() });
  return { url: docUrl(id), created, imported, written: rows.length };
}
