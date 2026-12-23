import type { SubtitleQuery } from './types';

/** Extrait l'ID d'épisode d'une URL Netflix /watch/<id>, sinon null. */
export function extractEpisodeId(url: string): string | null {
  let pathname: string;
  try {
    pathname = new URL(url, 'https://www.netflix.com').pathname;
  } catch {
    return null;
  }
  const m = /^\/watch\/(\d+)\/?$/.exec(pathname);
  return m ? m[1]! : null;
}

/** « E », « É », « Ep. », « Ép. », « Episode », « Épisode » (insensible à la casse). */
const EP = '(?:É|E)(?:p(?:isode)?\\.?)?';

/** Motifs saison + épisode ; groupe 1 = saison, groupe 2 = épisode. */
const SEASON_EPISODE_RES: RegExp[] = [
  new RegExp(`(?<![A-Za-z0-9])S(\\d{1,2})\\s*[:.\\-]?\\s*${EP}\\s*(\\d{1,3})(?!\\d)`, 'i'), // S03E12, S3:E12, S3:É12, S3 Ép. 12
  /\b(?:Season|Saison|Temporada|Staffel)\s*(\d{1,2})\D{1,20}?(?:Episode|Épisode|Ep\.?|Ép\.?|Folge)\s*(\d{1,3})(?!\d)/i,
  /\b(\d{1,2})x(\d{1,3})\b/, // 3x12
];

/** Épisode seul, sans saison (« É3 », « Épisode 3 ») ; groupe 1 = épisode. */
const EPISODE_ONLY_RE = new RegExp(`(?<![A-Za-z0-9])${EP}\\s*(\\d{1,3})(?!\\d)`, 'i');

interface SeasonEpisodeMatch {
  season?: number;
  episode: number;
  index: number;
  length: number;
}

function matchSeasonEpisode(text: string): SeasonEpisodeMatch | null {
  for (const re of SEASON_EPISODE_RES) {
    const m = re.exec(text);
    if (m) return { season: Number(m[1]), episode: Number(m[2]), index: m.index, length: m[0].length };
  }
  const m = EPISODE_ONLY_RE.exec(text);
  return m ? { episode: Number(m[1]), index: m.index, length: m[0].length } : null;
}

/**
 * "The Office S03E12" → { query: "the office", season: 3, episode: 12 }.
 * La requête est mise en minuscules (exigence de l'API OpenSubtitles pour éviter les redirections).
 */
export function parseSubtitleQuery(text: string, language = 'en'): SubtitleQuery {
  let season: number | undefined;
  let episode: number | undefined;
  let rest = text;
  const m = matchSeasonEpisode(text);
  if (m) {
    season = m.season;
    episode = m.episode;
    rest = text.slice(0, m.index) + ' ' + text.slice(m.index + m.length);
  }
  const query = rest
    .replace(/[«»"“”—–:|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return { query, season, episode, language };
}

/** Construit le texte de recherche par défaut depuis le titre affiché dans le lecteur Netflix. */
export function buildDefaultQueryText(show: string | null, episodeLabel: string | null): string {
  const showPart = (show ?? '').trim();
  if (!episodeLabel) return showPart;
  const parsed = parseSubtitleQuery(episodeLabel);
  if (parsed.episode === undefined) return showPart;
  const ep = `E${String(parsed.episode).padStart(2, '0')}`;
  const se = parsed.season !== undefined ? `S${String(parsed.season).padStart(2, '0')}${ep}` : ep;
  return `${showPart} ${se}`.trim();
}

/**
 * Titre brut du lecteur (sans structure HTML exploitable), ex. "Mentalist S1:É3 Pilote"
 * → { show: "Mentalist", episodeLabel: "S1:É3 Pilote" }.
 */
export function splitPlayerTitle(full: string): { show: string | null; episodeLabel: string | null } {
  const text = full.replace(/\s+/g, ' ').trim();
  if (!text) return { show: null, episodeLabel: null };
  const m = matchSeasonEpisode(text);
  if (!m || m.index === 0) return { show: m ? null : text, episodeLabel: m ? text : null };
  return { show: text.slice(0, m.index).trim() || null, episodeLabel: text.slice(m.index) };
}
