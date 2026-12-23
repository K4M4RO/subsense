import { importGeminiEntries, patchDeckItem, upsertDeckItem } from '../core/deck-model';
import type { GeminiImport } from '../core/deck-model';
import type { DeckItem, NewDeckItem } from '../core/types';

export { deckToCsv } from '../core/deck-model';

const DECK_KEY = 'deck';

/** Lecture : utilisable partout (content script, options, service worker). */
export async function getDeck(): Promise<DeckItem[]> {
  const stored = await chrome.storage.local.get(DECK_KEY);
  return (stored[DECK_KEY] as DeckItem[] | undefined) ?? [];
}

// ---------------------------------------------------------------------------
// Écritures : UNIQUEMENT depuis le service worker (seul écrivain du Deck).
// Les autres contextes passent par les messages deck:add / deck:remove / deck:retry.
// Les écritures sont sérialisées pour qu'un ajout et une analyse simultanés ne s'écrasent pas.
// ---------------------------------------------------------------------------

let writeChain: Promise<unknown> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = writeChain.then(task, task);
  writeChain = run.catch(() => {});
  return run;
}

async function saveDeck(deck: DeckItem[]): Promise<void> {
  await chrome.storage.local.set({ [DECK_KEY]: deck });
}

export function addToDeck(input: NewDeckItem): Promise<DeckItem> {
  return serialized(async () => {
    const { deck, item } = upsertDeckItem(await getDeck(), input, () => crypto.randomUUID(), Date.now());
    await saveDeck(deck);
    return item;
  });
}

export function updateDeckItem(id: string, patch: Partial<DeckItem>): Promise<void> {
  return serialized(async () => saveDeck(patchDeckItem(await getDeck(), id, patch)));
}

/** Importe les mots ajoutés par Gemini dans le Doc de séance ; renvoie le nombre d'éléments ajoutés. */
export function importFromGemini(entries: readonly GeminiImport[]): Promise<number> {
  return serialized(async () => {
    const { deck, added } = importGeminiEntries(await getDeck(), entries, () => crypto.randomUUID(), Date.now());
    if (added.length) await saveDeck(deck);
    return added.length;
  });
}

/** Remet en file d'analyse les éléments en échec (tous, ou seulement `id`). */
export function retryFailed(id?: string): Promise<void> {
  return serialized(async () =>
    saveDeck(
      (await getDeck()).map((d) =>
        d.enrichment === 'failed' && (id === undefined || d.id === id)
          ? { ...d, enrichment: 'pending', enrichError: undefined }
          : d,
      ),
    ),
  );
}

export function removeFromDeck(id: string): Promise<void> {
  return serialized(async () => saveDeck((await getDeck()).filter((d) => d.id !== id)));
}
