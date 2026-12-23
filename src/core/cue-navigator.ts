import type { Cue } from './types';

/**
 * Navigation < / > entre répliques dans l'overlay.
 * Ne touche jamais à la vidéo : seule la réplique affichée change.
 */
export class CueNavigator {
  private position: number;

  constructor(
    private readonly cues: readonly Cue[],
    startIndex: number,
  ) {
    this.position = Math.min(Math.max(startIndex, -1), cues.length - 1);
  }

  get index(): number {
    return this.position;
  }

  current(): Cue | null {
    return this.cues[this.position] ?? null;
  }

  canPrev(): boolean {
    return this.position > 0;
  }

  canNext(): boolean {
    return this.position < this.cues.length - 1;
  }

  /** Recule d'une réplique. Retourne null (sans bouger) si on est déjà à la première. */
  prev(): Cue | null {
    if (!this.canPrev()) return null;
    this.position--;
    return this.current();
  }

  /** Avance d'une réplique. Retourne null (sans bouger) si on est déjà à la dernière. */
  next(): Cue | null {
    if (!this.canNext()) return null;
    this.position++;
    return this.current();
  }

  /** Repositionne sur un indice (ex. après une nouvelle pression d'Alt+E). */
  jumpTo(index: number): Cue | null {
    this.position = Math.min(Math.max(index, -1), this.cues.length - 1);
    return this.current();
  }
}
