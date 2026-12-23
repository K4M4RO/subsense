import { parseSrt } from './srt-parser';
import { parseSubtitleQuery } from './episode-query';
import type { CachedSrt, Cue, EpisodeId, SubtitleCandidate, SubtitleQuery } from './types';

/**
 * Machine à états « nouvel épisode → confirmation → téléchargement ».
 * Règle clé : aucun appel réseau (search/download) sans action explicite de l'utilisateur
 * (confirmDownload / chooseCandidate / retry).
 */
export type EpisodeState =
  | { kind: 'idle' }
  | { kind: 'checking'; episodeId: EpisodeId }
  | { kind: 'needs-confirm'; episodeId: EpisodeId; defaultQuery: string }
  | { kind: 'downloading'; episodeId: EpisodeId; query: string }
  | { kind: 'choosing'; episodeId: EpisodeId; candidates: SubtitleCandidate[] }
  | { kind: 'ready'; episodeId: EpisodeId; cues: Cue[]; source: 'cache' | 'download' | 'local' | 'library'; label?: string }
  | { kind: 'declined'; episodeId: EpisodeId; permanent: boolean }
  | { kind: 'error'; episodeId: EpisodeId; message: string; lastQuery?: string };

export interface EpisodeFlowDeps {
  getCachedSrt(id: EpisodeId): Promise<CachedSrt | null>;
  saveSrt(id: EpisodeId, entry: CachedSrt): Promise<void>;
  isSuppressed(id: EpisodeId): Promise<boolean>;
  setSuppressed(id: EpisodeId): Promise<void>;
  searchSubtitles(query: SubtitleQuery): Promise<SubtitleCandidate[]>;
  downloadSubtitle(candidate: SubtitleCandidate): Promise<string>;
  /** Cherche l'épisode dans la bibliothèque intégrée à l'extension (aucun appel réseau externe). */
  lookupLibrary(query: SubtitleQuery): Promise<{ srt: string; fileName: string } | null>;
  /** Texte de recherche pré-rempli (ex. "The Office S03E12"), lu dans l'UI du lecteur. */
  getDefaultQuery(): string;
  getLanguage(): string;
}

export const MAX_CANDIDATES = 3;

type Listener = (state: EpisodeState) => void;

export class EpisodeFlow {
  private state: EpisodeState = { kind: 'idle' };
  private listeners = new Set<Listener>();
  /** Incrémenté à chaque changement d'épisode pour ignorer les réponses obsolètes. */
  private generation = 0;

  constructor(private readonly deps: EpisodeFlowDeps) {}

  getState(): EpisodeState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  private currentEpisode(): EpisodeId | null {
    return this.state.kind === 'idle' ? null : this.state.episodeId;
  }

  private set(next: EpisodeState): void {
    this.state = next;
    for (const l of this.listeners) l(next);
  }

  /** Appelé à chaque changement d'URL. null = on a quitté /watch/. */
  async onEpisodeDetected(id: EpisodeId | null): Promise<void> {
    if (id === this.currentEpisode()) return;
    const gen = ++this.generation;
    if (id === null) {
      this.set({ kind: 'idle' });
      return;
    }
    this.set({ kind: 'checking', episodeId: id });

    const cached = await this.deps.getCachedSrt(id);
    if (gen !== this.generation) return;
    if (cached) {
      const cues = parseSrt(cached.srt);
      if (cues.length > 0) {
        this.set({ kind: 'ready', episodeId: id, cues, source: 'cache' });
        return;
      }
    }

    if (await this.tryLibrary(id, gen)) return;
    if (gen !== this.generation) return;

    const suppressed = await this.deps.isSuppressed(id);
    if (gen !== this.generation) return;
    if (suppressed) {
      this.set({ kind: 'declined', episodeId: id, permanent: true });
      return;
    }
    this.set({ kind: 'needs-confirm', episodeId: id, defaultQuery: this.deps.getDefaultQuery() });
  }

  /**
   * Le titre du lecteur est devenu lisible (il n'apparaît qu'avec les contrôles) :
   * on retente la bibliothèque tant que l'utilisateur n'a rien lancé lui-même.
   */
  async onTitleAvailable(): Promise<void> {
    const s = this.state;
    if (s.kind !== 'needs-confirm' && s.kind !== 'declined' && s.kind !== 'error') return;
    await this.tryLibrary(s.episodeId, this.generation);
  }

  /** Requête déjà essayée dans la bibliothèque pour la génération courante (évite les recherches répétées). */
  private libraryTried = new Set<string>();
  private libraryGeneration = -1;

  private async tryLibrary(id: EpisodeId, gen: number): Promise<boolean> {
    const title = this.deps.getDefaultQuery().trim();
    if (!title) return false;
    const query = parseSubtitleQuery(title, this.deps.getLanguage());
    if (query.episode === undefined || !query.query) return false;

    if (this.libraryGeneration !== gen) {
      this.libraryGeneration = gen;
      this.libraryTried.clear();
    }
    const key = `${query.query}|${query.season ?? ''}|${query.episode}`;
    if (this.libraryTried.has(key)) return false;
    this.libraryTried.add(key);

    let hit: { srt: string; fileName: string } | null = null;
    try {
      hit = await this.deps.lookupLibrary(query);
    } catch {
      return false;
    }
    if (!hit || gen !== this.generation) return false;
    const cues = parseSrt(hit.srt);
    if (cues.length === 0) return false;

    await this.deps.saveSrt(id, { srt: hit.srt, source: 'library', fileName: hit.fileName, title, savedAt: Date.now() });
    if (gen !== this.generation) return true;
    this.set({ kind: 'ready', episodeId: id, cues, source: 'library', label: title });
    return true;
  }

  /** Rouvre l'invite (ex. Alt+E sans .srt, ou après « Plus tard »). */
  reopenPrompt(): void {
    const s = this.state;
    if (s.kind === 'declined' || s.kind === 'error') {
      this.set({ kind: 'needs-confirm', episodeId: s.episodeId, defaultQuery: this.deps.getDefaultQuery() });
    }
  }

  /** Validation explicite de l'utilisateur : seul point d'entrée qui déclenche la recherche réseau. */
  async confirmDownload(queryText: string): Promise<void> {
    const s = this.state;
    if (s.kind !== 'needs-confirm' && s.kind !== 'error') return;
    const id = s.episodeId;
    const gen = this.generation;
    const query = queryText.trim();
    if (!query) {
      this.set({ kind: 'error', episodeId: id, message: 'Saisissez le nom de la série (ex. « The Office S03E12 »).' });
      return;
    }
    this.set({ kind: 'downloading', episodeId: id, query });
    try {
      const candidates = await this.deps.searchSubtitles(parseSubtitleQuery(query, this.deps.getLanguage()));
      if (gen !== this.generation) return;
      if (candidates.length === 0) {
        this.set({ kind: 'error', episodeId: id, message: 'Aucun sous-titre trouvé pour cette recherche.', lastQuery: query });
        return;
      }
      if (candidates.length === 1) {
        await this.download(id, gen, candidates[0]!, query);
        return;
      }
      this.set({ kind: 'choosing', episodeId: id, candidates: candidates.slice(0, MAX_CANDIDATES) });
    } catch (err) {
      if (gen !== this.generation) return;
      this.set({ kind: 'error', episodeId: id, message: errorMessage(err), lastQuery: query });
    }
  }

  async chooseCandidate(candidate: SubtitleCandidate): Promise<void> {
    const s = this.state;
    if (s.kind !== 'choosing') return;
    this.set({ kind: 'downloading', episodeId: s.episodeId, query: candidate.fileName });
    await this.download(s.episodeId, this.generation, candidate, candidate.fileName);
  }

  private async download(id: EpisodeId, gen: number, candidate: SubtitleCandidate, query: string): Promise<void> {
    try {
      const srt = await this.deps.downloadSubtitle(candidate);
      const cues = parseSrt(srt);
      if (cues.length === 0) throw new Error('Le fichier téléchargé ne contient aucune réplique lisible.');
      // Le .srt est valide pour cet épisode : on le met en cache même si l'utilisateur a changé d'épisode.
      await this.deps.saveSrt(id, {
        srt,
        source: 'download',
        fileName: candidate.fileName,
        title: candidate.title,
        savedAt: Date.now(),
      });
      if (gen !== this.generation) return;
      this.set({ kind: 'ready', episodeId: id, cues, source: 'download' });
    } catch (err) {
      if (gen !== this.generation) return;
      this.set({ kind: 'error', episodeId: id, message: errorMessage(err), lastQuery: query });
    }
  }

  /** Import d'un fichier .srt local (aucun appel réseau). */
  async importLocal(srt: string, fileName?: string): Promise<void> {
    const id = this.currentEpisode();
    if (!id) return;
    const cues = parseSrt(srt);
    if (cues.length === 0) {
      this.set({ kind: 'error', episodeId: id, message: 'Fichier .srt invalide ou vide.' });
      return;
    }
    await this.deps.saveSrt(id, { srt, source: 'local', fileName, savedAt: Date.now() });
    if (id !== this.currentEpisode()) return;
    this.set({ kind: 'ready', episodeId: id, cues, source: 'local' });
  }

  /** « Plus tard » (permanent=false) ou « Ne plus demander pour cet épisode » (permanent=true). */
  async decline(permanent: boolean): Promise<void> {
    const id = this.currentEpisode();
    if (!id || this.state.kind === 'ready') return;
    this.set({ kind: 'declined', episodeId: id, permanent });
    if (permanent) await this.deps.setSuppressed(id);
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
