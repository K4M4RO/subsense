import type { Cue } from './types';

const TIME_LINE_RE =
  /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

function toSeconds(h: string, m: string, s: string, ms: string): number {
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, '0')) / 1000;
}

/** Retire les balises HTML (<i>, <font>…), les tags ASS ({\an8}) et décode les entités courantes. */
export function cleanCueText(raw: string): string {
  return raw
    .split('\n')
    .map((line) =>
      line
        .replace(/<[^>]*>/g, '')
        .replace(/\{\\[^}]*\}/g, '')
        .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (e) => ENTITIES[e] ?? e)
        .trim(),
    )
    .filter((line) => line.length > 0)
    .join('\n');
}

/**
 * Parse un fichier .srt en liste de répliques triées par début.
 * Tolérant : BOM, CRLF/CR, index manquants, millisecondes à 1-3 chiffres, séparateur "." ou ",",
 * coordonnées après le timecode, blocs mal formés ignorés.
 */
export function parseSrt(input: string): Cue[] {
  const lines = input.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const raw: Array<{ start: number; end: number; lines: string[] }> = [];
  let current: { start: number; end: number; lines: string[] } | null = null;

  const flush = () => {
    if (current) raw.push(current);
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const m = TIME_LINE_RE.exec(line);
    if (m) {
      flush();
      const [, h1, m1, s1, ms1, h2, m2, s2, ms2] = m as unknown as string[];
      current = {
        start: toSeconds(h1!, m1!, s1!, ms1!),
        end: toSeconds(h2!, m2!, s2!, ms2!),
        lines: [],
      };
      continue;
    }
    if (!current) continue;
    if (line.trim() === '') {
      flush();
      continue;
    }
    // Index numérique du bloc suivant, collé sans ligne vide.
    if (/^\d+$/.test(line.trim()) && TIME_LINE_RE.test(lines[i + 1] ?? '')) continue;
    (current as { lines: string[] }).lines.push(line);
  }
  flush();

  return raw
    .map((c) => ({ start: c.start, end: c.end, text: cleanCueText(c.lines.join('\n')) }))
    .filter((c) => c.text.length > 0 && c.end >= c.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map((c, index) => ({ index, ...c }));
}

/** 754.2 → "00:12:34" */
export function formatTimecode(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}
