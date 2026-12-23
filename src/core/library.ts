import type { SubtitleQuery } from './types';

/** Fichier .srt de la bibliothèque intégrée à l'extension (dossier srt/ copié au build). */
export interface LibraryEntry {
  /** Chemin relatif dans library/, séparateurs « / ». */
  path: string;
  /** Nom de série normalisé (voir normalizeSeriesName). */
  series: string;
  season: number;
  episode: number;
}

/** "The.Mentalist" / "Mentalist" / "the mentalist" → "mentalist" (comparaison tolérante). */
export function normalizeSeriesName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[._\-]+/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/^the\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "mentalist-s01/The.Mentalist.S01E03.en.srt" → { series: "mentalist", season: 1, episode: 3 } */
export function parseLibraryPath(path: string): LibraryEntry | null {
  const file = path.split('/').pop() ?? '';
  if (!/\.srt$/i.test(file)) return null;
  const m = /^(.*?)[ ._-]+S(\d{1,2})E(\d{1,3})(?!\d)/i.exec(file);
  if (!m) return null;
  const series = normalizeSeriesName(m[1]!);
  if (!series) return null;
  return { path, series, season: Number(m[2]), episode: Number(m[3]) };
}

export function buildLibraryIndex(paths: readonly string[]): LibraryEntry[] {
  return paths.map(parseLibraryPath).filter((e): e is LibraryEntry => e !== null);
}

/**
 * Cherche l'épisode dans la bibliothèque. Prudent pour ne jamais charger le mauvais fichier :
 * - série et numéro d'épisode obligatoires ;
 * - saison inconnue → accepté seulement si un seul épisode de la série porte ce numéro.
 */
export function findInLibrary(entries: readonly LibraryEntry[], query: SubtitleQuery): LibraryEntry | null {
  if (query.episode === undefined) return null;
  const series = normalizeSeriesName(query.query);
  if (!series) return null;
  const matches = entries.filter(
    (e) => e.series === series && e.episode === query.episode && (query.season === undefined || e.season === query.season),
  );
  if (query.season === undefined) {
    const seasons = new Set(matches.map((e) => e.season));
    return seasons.size === 1 ? matches[0]! : null;
  }
  return matches[0] ?? null;
}
