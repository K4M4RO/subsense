/** Une réplique de sous-titre. Les temps sont en secondes. */
export interface Cue {
  /** Position 0-based dans la liste triée. */
  index: number;
  start: number;
  end: number;
  /** Texte nettoyé (balises retirées), lignes séparées par "\n". */
  text: string;
}

export type EpisodeId = string;

export type ProviderName = 'groq' | 'mistral';

/** Résultat de recherche de sous-titres, proposé à l'utilisateur. */
export interface SubtitleCandidate {
  id: string;
  fileId: number;
  fileName: string;
  language: string;
  downloadCount: number;
  release: string;
  title?: string;
}

/** Recherche structurée de sous-titres (dérivée du titre affiché dans le lecteur). */
export interface SubtitleQuery {
  query: string;
  season?: number;
  episode?: number;
  language: string;
}

/** Nature de l'élément à apprendre. */
export type DeckKind = 'word' | 'expression' | 'structure';

/** État de l'analyse IA d'un élément (absent sur les éléments créés avant le Deck enrichi = à analyser). */
export type EnrichmentState = 'pending' | 'done' | 'failed';

export interface DeckItem {
  id: string;
  episodeId: EpisodeId;
  episodeTitle?: string;
  /** Début de la réplique, en secondes. */
  timecode: number;
  /** Réplique d'origine (contexte). */
  cueText: string;
  /** Explication affichée dans l'overlay au moment de l'ajout. */
  explanation?: string;
  provider?: ProviderName;
  createdAt: number;

  // --- Deck enrichi : l'élément à apprendre, extrait par l'IA ---
  /** Élément en anglais, forme de base (« jump the gun », « swamped », « So do I »). */
  term?: string;
  kind?: DeckKind;
  /** Sens en français, court. */
  meaning?: string;
  /** Structure : la règle en une phrase ; sinon nuance d'usage courte (peut être vide). */
  note?: string;
  enrichment?: EnrichmentState;
  enrichError?: string;
  /** 'gemini' : ajouté par Gemini dans le Google Doc de séance (pas de réplique Netflix). */
  origin?: 'gemini';
}

/** Données fournies par l'overlay lors d'un « + Deck ». */
export type NewDeckItem = Pick<DeckItem, 'episodeId' | 'episodeTitle' | 'timecode' | 'cueText' | 'explanation' | 'provider'>;

export interface CachedSrt {
  srt: string;
  source: 'download' | 'local' | 'library';
  fileName?: string;
  title?: string;
  savedAt: number;
}
