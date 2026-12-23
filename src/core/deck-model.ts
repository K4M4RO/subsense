import { formatTimecode } from './srt-parser';
import type { DeckItem, DeckKind, NewDeckItem } from './types';

export const KIND_LABELS: Record<DeckKind, string> = {
  word: 'mot',
  expression: 'expression',
  structure: 'structure',
};

export interface Enrichment {
  term: string;
  kind: DeckKind;
  meaning: string;
  note: string;
}

const MAX_TERM_LENGTH = 80;

/** true si l'élément doit encore être analysé (nouveau, ou créé avant le Deck enrichi). */
export function needsEnrichment(item: DeckItem): boolean {
  return item.enrichment !== 'done' && item.enrichment !== 'failed';
}

/**
 * Ajoute un élément, ou met à jour celui de la même réplique (même épisode, timecode et texte).
 * Une mise à jour ne touche qu'aux champs fournis par l'overlay : l'analyse IA déjà faite est conservée.
 */
export function upsertDeckItem(
  deck: readonly DeckItem[],
  input: NewDeckItem,
  makeId: () => string,
  now: number,
): { deck: DeckItem[]; item: DeckItem; created: boolean } {
  const index = deck.findIndex(
    (d) => d.episodeId === input.episodeId && d.timecode === input.timecode && d.cueText === input.cueText,
  );
  if (index >= 0) {
    const existing = deck[index]!;
    const updated: DeckItem = {
      ...existing,
      episodeTitle: input.episodeTitle ?? existing.episodeTitle,
      explanation: input.explanation ?? existing.explanation,
      provider: input.provider ?? existing.provider,
    };
    const next = [...deck];
    next[index] = updated;
    return { deck: next, item: updated, created: false };
  }
  const item: DeckItem = { ...input, id: makeId(), createdAt: now, enrichment: 'pending' };
  return { deck: [...deck, item], item, created: true };
}

/** Forme minimale d'un mot ajouté par Gemini dans le Doc de séance (cf. gdoc-model). */
export interface GeminiImport {
  term: string;
  meaning: string;
  alternatives: string;
  context: string;
}

function key(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Ajoute au Deck les mots écrits par Gemini, sans doublon (même terme, ou même texte de réplique).
 * Avec un sens : élément prêt. Sans sens : mis en file d'analyse IA comme une réplique.
 */
export function importGeminiEntries(
  deck: readonly DeckItem[],
  entries: readonly GeminiImport[],
  makeId: () => string,
  now: number,
): { deck: DeckItem[]; added: DeckItem[] } {
  const known = new Set<string>();
  for (const d of deck) {
    if (d.term) known.add(key(d.term));
    known.add(key(d.cueText));
  }
  const added: DeckItem[] = [];
  for (const e of entries) {
    const term = e.term.trim().slice(0, MAX_TERM_LENGTH);
    const k = key(term);
    if (!k || known.has(k)) continue;
    known.add(k);
    const base = {
      id: makeId(),
      createdAt: now + added.length, // ordre conservé
      episodeId: 'gemini',
      episodeTitle: 'Gemini',
      timecode: 0,
      origin: 'gemini' as const,
    };
    if (e.meaning.trim()) {
      added.push({
        ...base,
        cueText: e.context.trim() || term,
        term,
        kind: /\s/.test(term) ? 'expression' : 'word',
        meaning: e.meaning.trim(),
        note: e.alternatives.trim() ? `Alternatives : ${e.alternatives.trim()}` : '',
        enrichment: 'done',
      });
    } else {
      added.push({ ...base, cueText: e.context.trim() ? `${term} — ${e.context.trim()}` : term, enrichment: 'pending' });
    }
  }
  return { deck: [...deck, ...added], added };
}

/** Applique un patch à l'élément `id` (sans effet si l'élément a été supprimé entre-temps). */
export function patchDeckItem(deck: readonly DeckItem[], id: string, patch: Partial<DeckItem>): DeckItem[] {
  return deck.map((d) => (d.id === id ? { ...d, ...patch } : d));
}

/**
 * Lit la réponse JSON de l'IA (tolère ```json … ``` et du texte autour).
 * Retourne null si la réponse est inexploitable.
 */
export function parseEnrichment(raw: string): Enrichment | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const o = data as Record<string, unknown>;
  const term = typeof o.term === 'string' ? o.term.trim() : '';
  const meaning = typeof o.meaning === 'string' ? o.meaning.trim() : '';
  const kind = typeof o.kind === 'string' ? (o.kind.trim().toLowerCase() as DeckKind) : undefined;
  if (!term || term.length > MAX_TERM_LENGTH || !meaning) return null;
  if (kind !== 'word' && kind !== 'expression' && kind !== 'structure') return null;
  const note = typeof o.note === 'string' ? o.note.trim() : '';
  return { term, kind, meaning, note };
}

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/** Export CSV importable dans Anki : recto = élément à apprendre, verso = sens + règle + réplique. */
export function deckToCsv(deck: readonly DeckItem[]): string {
  const header = ['Recto', 'Verso', 'Type', 'Réplique', 'Episode', 'Timecode', 'Tags'].map(csvCell).join(';');
  const rows = deck.map((d) => {
    const front = d.term ?? d.cueText;
    const back = d.meaning ? [d.meaning, d.note].filter(Boolean).join(' — ') : (d.explanation ?? '');
    return [
      front,
      back,
      d.kind ? KIND_LABELS[d.kind] : '',
      d.cueText,
      d.episodeTitle ?? d.episodeId,
      formatTimecode(d.timecode),
      ['netflix', `episode_${d.episodeId}`, d.kind ?? ''].filter(Boolean).join(' '),
    ]
      .map(csvCell)
      .join(';');
  });
  return [header, ...rows].join('\n');
}
