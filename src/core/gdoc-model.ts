/**
 * Google Doc de séance (Gemini) : structure du document et calcul des requêtes de l'API Google Docs.
 * Logique pure, testable sans réseau.
 *
 * Structure du Doc :
 *   [titre + consignes pour Gemini]   ← écrits une seule fois à la création, jamais réécrits
 *   1. Active Vocabulary (IN LEARNING) ← réécrit à chaque mise à jour, à partir du Deck
 *   2. Added by Gemini                 ← Gemini y ajoute des lignes ; importées dans le Deck puis vidées
 */
import { formatTimecode } from './srt-parser';
import type { DeckItem } from './types';

export const DOC_TITLE = 'Subsense — English session';
export const VOCAB_HEADING = '1. Active Vocabulary (IN LEARNING)';
export const GEMINI_HEADING = '2. Added by Gemini';
const VOCAB_PREFIX = '1. active vocabulary';
const GEMINI_PREFIX = '2. added by gemini';

export const VOCAB_HEADER = ['Word / Expression', 'Type', 'Translation (FR)', 'Context & Dialogue', 'Source (Show / Ep.)'];
export const GEMINI_HEADER = ['Word / Expression', 'Translation (FR)', 'Alternatives', 'Context'];

export const INSTRUCTIONS = [
  'Instructions for Gemini — read this first when the user says "English session".',
  '• This document is the user’s English learning list. Section 1 is kept up to date automatically by the Subsense extension and only contains items the user is still learning.',
  '• Speak only in English. If the user asks for an explanation in French, give it briefly in French, then switch back to English.',
  '• Ask the user what they want today (a debate, a conversation, a role-play…). During the session, use the words and structures from section 1 naturally, encourage the user to use them too, and gently correct their mistakes.',
  '• Do not quiz the user on words that are not in section 1: mastered words are removed from it on purpose.',
  '• When the user asks how to say something in English, or when a useful new word comes up, add ONE row at the end of the table in section 2 (Word / Expression, Translation (FR), Alternatives, Context).',
  '• Never modify, delete or reorder anything else in this document: section 1 is rewritten automatically and your changes there would be lost.',
];

// ---------------------------------------------------------------------------
// Types minimaux de l'API Google Docs (documents.get)
// ---------------------------------------------------------------------------

export interface DocsTextRun {
  content?: string;
}
export interface DocsParagraph {
  elements?: { textRun?: DocsTextRun }[];
  paragraphStyle?: { namedStyleType?: string };
}
export interface DocsTableCell {
  startIndex?: number;
  endIndex?: number;
  content?: DocsElement[];
}
export interface DocsTable {
  rows?: number;
  columns?: number;
  tableRows?: { tableCells?: DocsTableCell[] }[];
}
export interface DocsElement {
  startIndex?: number;
  endIndex?: number;
  paragraph?: DocsParagraph;
  table?: DocsTable;
  sectionBreak?: object;
}
export interface DocsDocument {
  documentId?: string;
  title?: string;
  body?: { content?: DocsElement[] };
}

export type DocsRequest = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Lecture du document
// ---------------------------------------------------------------------------

function elements(doc: DocsDocument): DocsElement[] {
  return doc.body?.content ?? [];
}

export function paragraphText(p: DocsParagraph): string {
  return (p.elements ?? []).map((e) => e.textRun?.content ?? '').join('');
}

function cellText(cell: DocsTableCell): string {
  return (cell.content ?? [])
    .map((e) => (e.paragraph ? paragraphText(e.paragraph) : ''))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Index de fin du corps (le dernier saut de ligne, indélébile, est à bodyEnd - 1). */
export function bodyEnd(doc: DocsDocument): number {
  const list = elements(doc);
  return list[list.length - 1]?.endIndex ?? 1;
}

function findHeadingIndex(list: DocsElement[], prefix: string): number {
  return list.findIndex((e) => e.paragraph && paragraphText(e.paragraph).trim().toLowerCase().startsWith(prefix));
}

export interface DocSections {
  /** Position (dans body.content) des titres de section. */
  vocab: number;
  gemini: number;
}

/** null si les titres ont été supprimés ou déplacés : dans ce cas on ne touche à rien. */
export function findSections(doc: DocsDocument): DocSections | null {
  const list = elements(doc);
  const vocab = findHeadingIndex(list, VOCAB_PREFIX);
  const gemini = findHeadingIndex(list, GEMINI_PREFIX);
  if (vocab < 0 || gemini < 0 || gemini < vocab) return null;
  if (list[vocab]?.startIndex === undefined) return null;
  return { vocab, gemini };
}

/** Texte brut du document entier (sauvegarde locale avant chaque réécriture). */
export function docPlainText(doc: DocsDocument): string {
  const out: string[] = [];
  for (const e of elements(doc)) {
    if (e.paragraph) out.push(paragraphText(e.paragraph).replace(/\n$/, ''));
    else if (e.table) {
      for (const row of e.table.tableRows ?? []) out.push((row.tableCells ?? []).map(cellText).join(' | '));
    }
  }
  return out.join('\n').trim();
}

export interface GeminiEntry {
  term: string;
  meaning: string;
  alternatives: string;
  context: string;
}

function isHeaderRow(cells: string[]): boolean {
  const first = (cells[0] ?? '').toLowerCase();
  return first.includes('word') || first.includes('expression');
}

/** Ligne de texte libre (si Gemini n'a pas utilisé le tableau) : « terme — sens », « terme : sens »… */
function parseFreeLine(line: string): GeminiEntry | null {
  const clean = line.replace(/^[\s•*\-–—·\d.)]+/, '').trim();
  if (!clean) return null;
  const m = /^(.+?)\s*(?:\s[—–-]\s|:\s|=\s)\s*(.+)$/.exec(clean);
  if (m) return { term: m[1]!.trim(), meaning: m[2]!.trim(), alternatives: '', context: '' };
  return { term: clean, meaning: '', alternatives: '', context: '' };
}

/** Ce que Gemini a ajouté dans la section 2 (tableau, ou à défaut lignes de texte). */
export function readGeminiEntries(doc: DocsDocument, sections: DocSections): GeminiEntry[] {
  const entries: GeminiEntry[] = [];
  for (const e of elements(doc).slice(sections.gemini + 1)) {
    if (e.table) {
      (e.table.tableRows ?? []).forEach((row, i) => {
        const cells = (row.tableCells ?? []).map(cellText);
        if (i === 0 && isHeaderRow(cells)) return;
        const term = cells[0] ?? '';
        if (!term) return;
        entries.push({ term, meaning: cells[1] ?? '', alternatives: cells[2] ?? '', context: cells[3] ?? '' });
      });
    } else if (e.paragraph) {
      const entry = parseFreeLine(paragraphText(e.paragraph));
      if (entry) entries.push(entry);
    }
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Contenu de la section 1
// ---------------------------------------------------------------------------

const KIND_EN = { word: 'Word', expression: 'Expression', structure: 'Structure' } as const;

function flat(text: string): string {
  return text.replace(/\s*\n\s*/g, ' / ').trim();
}

/** Lignes du tableau « Active Vocabulary », les plus récentes d'abord. */
export function deckToDocRows(deck: readonly DeckItem[]): string[][] {
  return [...deck]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((d) => {
      const term = d.term ?? flat(d.cueText);
      const translation = d.meaning ? [d.meaning, d.note].filter(Boolean).join(' — ') : '';
      const context = flat(d.cueText) === term ? '' : flat(d.cueText);
      const source =
        d.origin === 'gemini' ? 'Gemini' : `${d.episodeTitle ?? d.episodeId} · ${formatTimecode(d.timecode)}`;
      return [term, d.kind ? KIND_EN[d.kind] : '', translation, context, source];
    });
}

// ---------------------------------------------------------------------------
// Requêtes d'écriture
// ---------------------------------------------------------------------------

/** Document neuf : titre, consignes, puis les deux titres de section (remplis ensuite par la synchro). */
export function buildInitRequests(): DocsRequest[] {
  const titleLine = `${DOC_TITLE}\n`;
  const text = `${titleLine}${INSTRUCTIONS.join('\n')}\n${VOCAB_HEADING}\n${GEMINI_HEADING}\n`;
  return [
    { insertText: { location: { index: 1 }, text } },
    {
      updateParagraphStyle: {
        range: { startIndex: 1, endIndex: 1 + titleLine.length },
        paragraphStyle: { namedStyleType: 'TITLE' },
        fields: 'namedStyleType',
      },
    },
  ];
}

export function syncNote(count: number, date: Date): string {
  const day = date.toISOString().slice(0, 10);
  return `Updated automatically by Subsense on ${day} — ${count} item${count === 1 ? '' : 's'}. Do not edit this section.`;
}

/**
 * Étape 1 de la réécriture : efface tout à partir du titre de la section 1, puis remet
 * les titres et deux tableaux vides (remplis à l'étape 2, une fois leurs positions connues).
 */
export function buildRewriteRequests(doc: DocsDocument, sections: DocSections, rowCount: number, date: Date): DocsRequest[] {
  const start = elements(doc)[sections.vocab]!.startIndex!;
  const end = bodyEnd(doc) - 1;
  const requests: DocsRequest[] = [];
  if (end > start) requests.push({ deleteContentRange: { range: { startIndex: start, endIndex: end } } });
  const append = (text: string): DocsRequest => ({ insertText: { endOfSegmentLocation: {}, text } });
  requests.push(
    append(`${VOCAB_HEADING}\n${syncNote(rowCount, date)}\n`),
    { insertTable: { rows: rowCount + 1, columns: VOCAB_HEADER.length, endOfSegmentLocation: {} } },
    append(`${GEMINI_HEADING}\n`),
    { insertTable: { rows: 2, columns: GEMINI_HEADER.length, endOfSegmentLocation: {} } },
  );
  return requests;
}

interface CellWrite {
  index: number;
  text: string;
  bold: boolean;
}

/**
 * Étape 2 : remplit les deux tableaux et applique les styles, d'après les positions réelles
 * relues dans le document. Les cellules sont remplies de la fin vers le début pour que
 * chaque insertion ne décale pas les positions des suivantes.
 */
export function buildFillRequests(doc: DocsDocument, rows: string[][]): DocsRequest[] {
  const list = elements(doc);
  const vocabIndex = findHeadingIndex(list, VOCAB_PREFIX);
  if (vocabIndex < 0) throw new Error('Titre de la section 1 introuvable après réécriture.');
  const after = list.slice(vocabIndex);
  const tables = after.filter((e) => e.table);
  if (tables.length < 2) throw new Error('Tableaux introuvables après réécriture.');

  const requests: DocsRequest[] = [];
  const start = after[0]!.startIndex!;
  const end = bodyEnd(doc) - 1;
  if (end > start) {
    requests.push({
      updateParagraphStyle: {
        range: { startIndex: start, endIndex: end },
        paragraphStyle: { namedStyleType: 'NORMAL_TEXT' },
        fields: 'namedStyleType',
      },
    });
  }
  for (const e of after) {
    if (!e.paragraph || e.startIndex === undefined || e.endIndex === undefined) continue;
    const text = paragraphText(e.paragraph).trim().toLowerCase();
    if (text.startsWith(VOCAB_PREFIX) || text.startsWith(GEMINI_PREFIX)) {
      requests.push({
        updateParagraphStyle: {
          range: { startIndex: e.startIndex, endIndex: e.endIndex },
          paragraphStyle: { namedStyleType: 'HEADING_2' },
          fields: 'namedStyleType',
        },
      });
    }
  }

  const writes: CellWrite[] = [];
  const fill = (table: DocsTable, data: string[][]) => {
    (table.tableRows ?? []).forEach((row, r) => {
      (row.tableCells ?? []).forEach((cell, c) => {
        const text = data[r]?.[c] ?? '';
        const index = cell.content?.[0]?.startIndex;
        if (text && index !== undefined) writes.push({ index, text, bold: r === 0 });
      });
    });
  };
  fill(tables[0]!.table!, [VOCAB_HEADER, ...rows]);
  fill(tables[1]!.table!, [GEMINI_HEADER]);

  writes.sort((a, b) => b.index - a.index);
  for (const w of writes) {
    requests.push({ insertText: { location: { index: w.index }, text: w.text } });
    if (w.bold) {
      requests.push({
        updateTextStyle: {
          range: { startIndex: w.index, endIndex: w.index + w.text.length },
          textStyle: { bold: true },
          fields: 'bold',
        },
      });
    }
  }
  return requests;
}
