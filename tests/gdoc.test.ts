import { describe, expect, it, vi } from 'vitest';
import { importGeminiEntries } from '../src/core/deck-model';
import {
  GEMINI_HEADING,
  GEMINI_HEADER,
  VOCAB_HEADING,
  VOCAB_HEADER,
  buildFillRequests,
  buildInitRequests,
  buildRewriteRequests,
  deckToDocRows,
  docPlainText,
  findSections,
  readGeminiEntries,
} from '../src/core/gdoc-model';
import type { DocsDocument, DocsElement, DocsRequest } from '../src/core/gdoc-model';
import type { DeckItem } from '../src/core/types';
import { buildAuthUrl, isTokenValid, parseAuthRedirect } from '../src/google/oauth';
import { STRUCTURE_ERROR, syncSessionDoc } from '../src/google/sync';
import type { DocsApi, SyncDeps } from '../src/google/sync';

// --- Construction de documents factices avec des index cohérents (arithmétique de Google Docs) ---

type Block = string | string[][]; // paragraphe (sans \n final) ou tableau (lignes × cellules)

function makeDoc(blocks: Block[]): DocsDocument {
  const content: DocsElement[] = [{ endIndex: 1, sectionBreak: {} }];
  let i = 1;
  const paragraph = (text: string): DocsElement => {
    const full = `${text}\n`;
    const el = { startIndex: i, endIndex: i + full.length, paragraph: { elements: [{ textRun: { content: full } }] } };
    i += full.length;
    return el;
  };
  for (const b of blocks) {
    if (typeof b === 'string') {
      content.push(paragraph(b));
      continue;
    }
    const start = i++;
    const tableRows = b.map((row) => {
      i++; // marqueur de ligne
      return {
        tableCells: row.map((text) => {
          const cellStart = i++;
          const p = paragraph(text);
          return { startIndex: cellStart, endIndex: i, content: [p] };
        }),
      };
    });
    content.push({ startIndex: start, endIndex: ++i, table: { rows: b.length, columns: b[0]!.length, tableRows } });
  }
  content.push(paragraph(''));
  return { documentId: 'doc1', body: { content } };
}

const deckItem = (over: Partial<DeckItem>): DeckItem => ({
  id: 'x',
  createdAt: 1,
  episodeId: '70',
  episodeTitle: 'Mentalist E03',
  timecode: 478,
  cueText: 'So do I.',
  ...over,
});

const sampleDoc = () =>
  makeDoc([
    'Subsense — English session',
    'Instructions for Gemini…',
    VOCAB_HEADING,
    'Updated automatically…',
    [VOCAB_HEADER, ['swamped', 'Word', 'débordé', 'I am swamped.', 'Mentalist E03 · 00:07:58']],
    GEMINI_HEADING,
    [GEMINI_HEADER, ['on the fence', 'indécis', 'undecided', 'Are you going?'], ['', '', '', '']],
    '• hunch — intuition',
  ]);

describe('gdoc-model : lecture', () => {
  it('repère les deux sections', () => {
    expect(findSections(sampleDoc())).toEqual({ vocab: 3, gemini: 6 });
  });

  it('structure cassée (titre supprimé ou sections inversées) → null', () => {
    expect(findSections(makeDoc(['Intro', VOCAB_HEADING]))).toBeNull();
    expect(findSections(makeDoc([GEMINI_HEADING, VOCAB_HEADING]))).toBeNull();
  });

  it('lit les ajouts de Gemini : tableau (sans en-tête ni ligne vide) et texte libre', () => {
    const doc = sampleDoc();
    expect(readGeminiEntries(doc, findSections(doc)!)).toEqual([
      { term: 'on the fence', meaning: 'indécis', alternatives: 'undecided', context: 'Are you going?' },
      { term: 'hunch', meaning: 'intuition', alternatives: '', context: '' },
    ]);
  });

  it('ne lit jamais la section 1', () => {
    const doc = makeDoc([VOCAB_HEADING, [VOCAB_HEADER, ['swamped', 'Word', 'débordé', '', '']], GEMINI_HEADING]);
    expect(readGeminiEntries(doc, findSections(doc)!)).toEqual([]);
  });

  it('texte brut pour la sauvegarde', () => {
    const text = docPlainText(sampleDoc());
    expect(text).toContain('Instructions for Gemini…');
    expect(text).toContain('on the fence | indécis | undecided | Are you going?');
  });
});

describe('gdoc-model : écriture', () => {
  it('lignes de la section 1 : récentes d’abord, sens + règle, source', () => {
    const rows = deckToDocRows([
      deckItem({ id: 'a', createdAt: 1, term: 'So do I', kind: 'structure', meaning: 'moi aussi', note: 'So + aux + sujet' }),
      deckItem({ id: 'b', createdAt: 2, cueText: 'Line one\nline two' }),
      deckItem({ id: 'c', createdAt: 3, origin: 'gemini', term: 'hunch', meaning: 'intuition', cueText: 'hunch' }),
    ]);
    expect(rows).toEqual([
      ['hunch', '', 'intuition', '', 'Gemini'],
      ['Line one / line two', '', '', '', 'Mentalist E03 · 00:07:58'],
      ['So do I', 'Structure', 'moi aussi — So + aux + sujet', 'So do I.', 'Mentalist E03 · 00:07:58'],
    ]);
  });

  it('création : titre + consignes + titres de section, consignes jamais dans la réécriture', () => {
    const [insert] = buildInitRequests() as { insertText: { text: string } }[];
    expect(insert!.insertText.text).toContain('Instructions for Gemini');
    expect(insert!.insertText.text).toContain(`${VOCAB_HEADING}\n${GEMINI_HEADING}\n`);
  });

  it('réécriture : efface à partir du titre de la section 1 seulement', () => {
    const doc = sampleDoc();
    const sections = findSections(doc)!;
    const requests = buildRewriteRequests(doc, sections, 3, new Date('2026-12-23T10:00:00Z'));
    const vocabStart = doc.body!.content![sections.vocab]!.startIndex!;
    const last = doc.body!.content!.at(-1)!.endIndex!;
    expect(requests[0]).toEqual({ deleteContentRange: { range: { startIndex: vocabStart, endIndex: last - 1 } } });
    expect(JSON.stringify(requests)).not.toContain('Instructions');
    expect(requests).toContainEqual({ insertTable: { rows: 4, columns: 5, endOfSegmentLocation: {} } });
    expect(JSON.stringify(requests)).toContain('2026-12-23 — 3 items');
  });

  it('remplissage : cellules de la fin vers le début, en-têtes en gras, titres en Titre 2', () => {
    const doc = makeDoc([
      'Instructions',
      VOCAB_HEADING,
      'note',
      [
        ['', '', '', '', ''],
        ['', '', '', '', ''],
      ],
      GEMINI_HEADING,
      [
        ['', '', '', ''],
        ['', '', '', ''],
      ],
    ]);
    const rows = [['swamped', 'Word', 'débordé', 'I am swamped.', 'Mentalist E03 · 00:07:58']];
    const requests = buildFillRequests(doc, rows);

    const inserts = requests.filter((r): r is { insertText: { location: { index: number }; text: string } } => 'insertText' in r);
    const indexes = inserts.map((r) => r.insertText.location.index);
    expect(indexes).toEqual([...indexes].sort((a, b) => b - a));
    expect(inserts.map((r) => r.insertText.text)).toEqual(
      expect.arrayContaining(['swamped', 'débordé', ...VOCAB_HEADER, ...GEMINI_HEADER]),
    );
    expect(inserts).toHaveLength(VOCAB_HEADER.length + 5 + GEMINI_HEADER.length);

    const bold = requests.filter((r) => 'updateTextStyle' in r);
    expect(bold).toHaveLength(VOCAB_HEADER.length + GEMINI_HEADER.length);
    const headings = requests.filter(
      (r: DocsRequest) => JSON.stringify(r).includes('HEADING_2'),
    );
    expect(headings).toHaveLength(2);
    // Les styles (qui ne décalent rien) passent avant les insertions.
    const firstInsert = requests.findIndex((r) => 'insertText' in r);
    const lastStyle = requests.map((r) => 'updateParagraphStyle' in r).lastIndexOf(true);
    expect(lastStyle).toBeLessThan(firstInsert);
  });
});

describe('importGeminiEntries', () => {
  const entry = (term: string, meaning = '', context = '', alternatives = '') => ({ term, meaning, context, alternatives });

  it('ajoute les nouveaux mots, ignore les doublons (Deck et lot)', () => {
    let n = 0;
    const deck = [deckItem({ term: 'Swamped' })];
    const r = importGeminiEntries(deck, [entry('swamped', 'débordé'), entry('on the fence', 'indécis'), entry('On the fence!', 'x')], () => `g${n++}`, 100);
    expect(r.added.map((d) => d.term)).toEqual(['on the fence']);
    expect(r.added[0]).toMatchObject({ origin: 'gemini', kind: 'expression', enrichment: 'done', meaning: 'indécis' });
    expect(r.deck).toHaveLength(2);
  });

  it('alternatives dans la note ; sans traduction → en attente d’analyse', () => {
    const r = importGeminiEntries([], [entry('hunch', 'intuition', '', 'gut feeling'), entry('eerie')], () => 'id', 1);
    expect(r.added[0]).toMatchObject({ kind: 'word', note: 'Alternatives : gut feeling', enrichment: 'done' });
    expect(r.added[1]).toMatchObject({ cueText: 'eerie', enrichment: 'pending' });
    expect(r.added[1]!.term).toBeUndefined();
  });
});

describe('OAuth Google', () => {
  it('URL d’autorisation : flux token, périmètre drive.file uniquement', () => {
    const url = new URL(buildAuthUrl('cid.apps.googleusercontent.com', 'https://abc.chromiumapp.org/', 's1'));
    expect(url.searchParams.get('response_type')).toBe('token');
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.file');
    expect(url.searchParams.get('redirect_uri')).toBe('https://abc.chromiumapp.org/');
  });

  it('lit le jeton, vérifie le state, gère le refus', () => {
    const t = parseAuthRedirect('https://abc.chromiumapp.org/#access_token=tok&expires_in=3599&state=s1', 's1', 1000);
    expect(t).toEqual({ accessToken: 'tok', expiresAt: 1000 + 3599_000 });
    expect(() => parseAuthRedirect('https://abc.chromiumapp.org/#access_token=tok&state=other', 's1', 0)).toThrow(/state/);
    expect(() => parseAuthRedirect('https://abc.chromiumapp.org/#error=access_denied&state=s1', 's1', 0)).toThrow(/refusée/);
  });

  it('jeton expiré (ou presque) → invalide', () => {
    expect(isTokenValid({ accessToken: 't', expiresAt: 200_000 }, 100_000)).toBe(true);
    expect(isTokenValid({ accessToken: 't', expiresAt: 130_000 }, 100_000)).toBe(false);
    expect(isTokenValid(undefined, 0)).toBe(false);
  });
});

describe('syncSessionDoc', () => {
  function makeDeps(opts: { state?: { documentId: string } | null; docs: DocsDocument[]; available?: boolean }) {
    const calls: string[] = [];
    const docs = [...opts.docs];
    const api: DocsApi = {
      create: vi.fn(async () => {
        calls.push('create');
        return { documentId: 'new1' };
      }),
      get: vi.fn(async () => {
        calls.push('get');
        return docs.shift()!;
      }),
      batchUpdate: vi.fn(async () => {
        calls.push('batchUpdate');
      }),
      isAvailable: vi.fn(async () => opts.available ?? true),
    };
    const deps: SyncDeps = {
      api,
      loadState: async () => opts.state ?? null,
      saveState: vi.fn(async () => {}),
      saveBackup: vi.fn(async () => {
        calls.push('backup');
      }),
      getDeck: async () => [deckItem({ term: 'swamped', meaning: 'débordé', kind: 'word' })],
      importFromGemini: vi.fn(async (entries) => {
        calls.push('import');
        return entries.length;
      }),
      now: () => Date.parse('2026-12-23T10:00:00Z'),
    };
    return { deps, api, calls };
  }

  const filledDoc = () =>
    makeDoc([
      'Instructions',
      VOCAB_HEADING,
      'note',
      [
        ['', '', '', '', ''],
        ['', '', '', '', ''],
      ],
      GEMINI_HEADING,
      [
        ['', '', '', ''],
        ['', '', '', ''],
      ],
    ]);

  it('Doc existant : sauvegarde, importe la section Gemini PUIS réécrit', async () => {
    const { deps, calls } = makeDeps({ state: { documentId: 'doc1' }, docs: [sampleDoc(), filledDoc()] });
    const r = await syncSessionDoc(deps);
    expect(r).toMatchObject({ created: false, imported: 2, written: 1, url: 'https://docs.google.com/document/d/doc1/edit' });
    expect(calls).toEqual(['get', 'backup', 'import', 'batchUpdate', 'get', 'batchUpdate']);
    expect(deps.saveState).toHaveBeenCalledWith({ documentId: 'doc1', lastSyncAt: Date.parse('2026-12-23T10:00:00Z') });
  });

  it('pas encore de Doc (ou Doc supprimé) : le crée une fois avec les consignes', async () => {
    const fresh = makeDoc(['Subsense — English session', 'Instructions', VOCAB_HEADING, GEMINI_HEADING]);
    const { deps, api } = makeDeps({ state: { documentId: 'gone' }, available: false, docs: [fresh, filledDoc()] });
    const r = await syncSessionDoc(deps);
    expect(r.created).toBe(true);
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.batchUpdate).toHaveBeenNthCalledWith(1, 'new1', buildInitRequests());
    expect(deps.importFromGemini).not.toHaveBeenCalled();
  });

  it('titres supprimés : erreur claire et AUCUNE écriture', async () => {
    const { deps, api } = makeDeps({ state: { documentId: 'doc1' }, docs: [makeDoc(['Quelqu’un a tout effacé'])] });
    await expect(syncSessionDoc(deps)).rejects.toThrow(STRUCTURE_ERROR);
    expect(api.batchUpdate).not.toHaveBeenCalled();
    expect(deps.importFromGemini).not.toHaveBeenCalled();
  });

  it('import en échec : la section Gemini n’est pas vidée', async () => {
    const { deps, api } = makeDeps({ state: { documentId: 'doc1' }, docs: [sampleDoc()] });
    deps.importFromGemini = vi.fn(async () => {
      throw new Error('stockage plein');
    });
    await expect(syncSessionDoc(deps)).rejects.toThrow('stockage plein');
    expect(api.batchUpdate).not.toHaveBeenCalled();
  });
});
