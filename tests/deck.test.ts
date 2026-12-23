import { describe, expect, it, vi } from 'vitest';
import { drainEnrichmentQueue } from '../src/core/deck-enricher';
import type { EnricherDeps } from '../src/core/deck-enricher';
import { deckToCsv, needsEnrichment, parseEnrichment, patchDeckItem, upsertDeckItem } from '../src/core/deck-model';
import type { DeckItem, NewDeckItem } from '../src/core/types';

const input: NewDeckItem = { episodeId: '70', episodeTitle: 'Mentalist E03', timecode: 478.2, cueText: 'So do I.' };

function item(over: Partial<DeckItem> = {}): DeckItem {
  return { ...input, id: 'a', createdAt: 1, enrichment: 'pending', ...over };
}

describe('upsertDeckItem', () => {
  it('crée un élément en attente d’analyse', () => {
    const r = upsertDeckItem([], input, () => 'id1', 42);
    expect(r.created).toBe(true);
    expect(r.item).toMatchObject({ id: 'id1', createdAt: 42, enrichment: 'pending', cueText: 'So do I.' });
    expect(r.deck).toHaveLength(1);
  });

  it('même réplique : ajoute l’explication sans perdre l’analyse déjà faite', () => {
    const done = item({ term: 'So do I', kind: 'structure', meaning: 'moi aussi', enrichment: 'done' });
    const r = upsertDeckItem([done], { ...input, explanation: 'expl', provider: 'groq' }, () => 'x', 99);
    expect(r.created).toBe(false);
    expect(r.deck).toHaveLength(1);
    expect(r.item).toMatchObject({ id: 'a', explanation: 'expl', provider: 'groq', term: 'So do I', enrichment: 'done' });
  });

  it('autre réplique ou autre épisode : nouvel élément', () => {
    const r = upsertDeckItem([item()], { ...input, episodeId: '71' }, () => 'b', 2);
    expect(r.created).toBe(true);
    expect(r.deck).toHaveLength(2);
  });
});

describe('needsEnrichment / patchDeckItem', () => {
  it('pending et ancien élément sans état → à analyser ; done / failed → non', () => {
    expect(needsEnrichment(item())).toBe(true);
    expect(needsEnrichment(item({ enrichment: undefined }))).toBe(true);
    expect(needsEnrichment(item({ enrichment: 'done' }))).toBe(false);
    expect(needsEnrichment(item({ enrichment: 'failed' }))).toBe(false);
  });
  it('patch sans effet si l’élément a été supprimé', () => {
    const deck = [item()];
    expect(patchDeckItem(deck, 'zzz', { term: 'x' })).toEqual(deck);
    expect(patchDeckItem(deck, 'a', { term: 'x' })[0]!.term).toBe('x');
  });
});

describe('parseEnrichment', () => {
  it('JSON simple', () => {
    expect(parseEnrichment('{"term":"jump the gun","kind":"expression","meaning":"agir trop tôt","note":""}')).toEqual({
      term: 'jump the gun',
      kind: 'expression',
      meaning: 'agir trop tôt',
      note: '',
    });
  });
  it('tolère un bloc de code et du texte autour, normalise le type', () => {
    const raw = 'Voici :\n```json\n{"term":"might + verbe","kind":"Structure","meaning":"pourrait","note":"Possibilité faible."}\n```';
    expect(parseEnrichment(raw)).toMatchObject({ term: 'might + verbe', kind: 'structure', note: 'Possibilité faible.' });
  });
  it.each([
    ['pas de JSON', 'désolé'],
    ['JSON cassé', '{"term": "x", }'],
    ['type inconnu', '{"term":"x","kind":"idiom","meaning":"y"}'],
    ['sens manquant', '{"term":"x","kind":"word"}'],
    ['terme trop long', JSON.stringify({ term: 'a'.repeat(81), kind: 'word', meaning: 'y' })],
  ])('%s → null', (_label, raw) => {
    expect(parseEnrichment(raw)).toBeNull();
  });
});

describe('deckToCsv', () => {
  it('recto = terme, verso = sens — règle ; repli sur la réplique si non analysé', () => {
    const csv = deckToCsv([
      item({ term: 'So do I', kind: 'structure', meaning: 'moi aussi', note: 'So + auxiliaire + sujet.', enrichment: 'done' }),
      item({ id: 'b', cueText: 'He said "no".', explanation: 'Il a dit non.' }),
    ]);
    const lines = csv.split('\n');
    expect(lines[0]).toBe('"Recto";"Verso";"Type";"Réplique";"Episode";"Timecode";"Tags"');
    expect(lines[1]).toContain('"So do I";"moi aussi — So + auxiliaire + sujet.";"structure";"So do I."');
    expect(lines[2]).toContain('"He said ""no"".";"Il a dit non.";""');
  });
});

describe('drainEnrichmentQueue', () => {
  const opts = { gapMs: 0, retryMs: 0, maxRetries: 2 };

  function makeDeps(deck: DeckItem[], analyze: EnricherDeps['analyze']) {
    const store = { deck };
    const deps: EnricherDeps = {
      loadDeck: async () => store.deck,
      update: async (id, patch) => {
        store.deck = patchDeckItem(store.deck, id, patch);
      },
      analyze: vi.fn(analyze),
      sleep: vi.fn(async () => {}),
    };
    return { deps, store };
  }

  const ok = '{"term":"swamped","kind":"word","meaning":"débordé","note":""}';
  const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

  it('analyse tous les éléments en attente, ignore ceux déjà faits', async () => {
    const { deps, store } = makeDeps([item(), item({ id: 'b', enrichment: 'done' }), item({ id: 'c', enrichment: undefined })], async () => ok);
    const r = await drainEnrichmentQueue(deps, opts);
    expect(r).toEqual({ processed: 2, failed: 0, stop: 'empty' });
    expect(deps.analyze).toHaveBeenCalledTimes(2);
    expect(store.deck.every((d) => d.enrichment === 'done')).toBe(true);
    expect(store.deck[0]).toMatchObject({ term: 'swamped', kind: 'word', meaning: 'débordé' });
  });

  it('réponse illisible → échec, puis passe au suivant', async () => {
    const answers = ['n’importe quoi', ok];
    const { deps, store } = makeDeps([item(), item({ id: 'b' })], async () => answers.shift()!);
    const r = await drainEnrichmentQueue(deps, opts);
    expect(r).toEqual({ processed: 1, failed: 1, stop: 'empty' });
    expect(store.deck[0]).toMatchObject({ enrichment: 'failed', enrichError: expect.any(String) });
  });

  it('429 : réessaie puis abandonne en laissant l’élément en attente', async () => {
    const { deps, store } = makeDeps([item()], async () => {
      throw httpError(429);
    });
    const r = await drainEnrichmentQueue(deps, opts);
    expect(r.stop).toBe('rate-limited');
    expect(deps.analyze).toHaveBeenCalledTimes(3); // 1 + 2 nouvelles tentatives
    expect(store.deck[0]!.enrichment).toBe('pending');
  });

  it('429 passager : reprend normalement', async () => {
    let calls = 0;
    const { deps } = makeDeps([item()], async () => {
      if (calls++ === 0) throw httpError(429);
      return ok;
    });
    expect(await drainEnrichmentQueue(deps, opts)).toEqual({ processed: 1, failed: 0, stop: 'empty' });
  });

  it.each([
    [0, 'missing-key'],
    [401, 'auth'],
    [402, 'auth'],
  ] as const)('statut %i → arrêt « %s », élément laissé en attente', async (status, stop) => {
    const { deps, store } = makeDeps([item(), item({ id: 'b' })], async () => {
      throw httpError(status);
    });
    expect((await drainEnrichmentQueue(deps, opts)).stop).toBe(stop);
    expect(deps.analyze).toHaveBeenCalledTimes(1);
    expect(store.deck.every((d) => d.enrichment === 'pending')).toBe(true);
  });

  it('erreur réseau (sans statut) → arrêt « network »', async () => {
    const { deps } = makeDeps([item()], async () => {
      throw new TypeError('Failed to fetch');
    });
    expect((await drainEnrichmentQueue(deps, opts)).stop).toBe('network');
  });

  it('autre erreur HTTP → échec de cet élément uniquement', async () => {
    const answers: (() => string)[] = [
      () => {
        throw httpError(400);
      },
      () => ok,
    ];
    const { deps, store } = makeDeps([item(), item({ id: 'b' })], async () => answers.shift()!());
    expect(await drainEnrichmentQueue(deps, opts)).toEqual({ processed: 1, failed: 1, stop: 'empty' });
    expect(store.deck[0]).toMatchObject({ enrichment: 'failed', enrichError: 'HTTP 400' });
    expect(store.deck[1]!.enrichment).toBe('done');
  });
});
