import type { Cue } from './types';

/** Indice de la dernière réplique dont le début est <= t, ou -1 si t précède la première. */
export function lastStartedIndex(cues: readonly Cue[], t: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid]!.start <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Nombre de répliques précédentes examinées pour gérer les chevauchements. */
const OVERLAP_SCAN = 5;

/** Indice de la réplique affichée à l'instant t (start <= t < end), ou -1. Gère les chevauchements. */
export function findActiveCueIndex(cues: readonly Cue[], t: number): number {
  const last = lastStartedIndex(cues, t);
  for (let i = last; i >= 0 && i > last - OVERLAP_SCAN; i--) {
    if (t < cues[i]!.end) return i;
  }
  return -1;
}

export interface CueResolution {
  /** Réplique à expliquer, ou -1 si aucune réplique n'a encore été prononcée. */
  index: number;
  /** true si la réplique est affichée à l'instant t, false si c'est la dernière prononcée (silence). */
  exact: boolean;
}

/**
 * Réplique à expliquer quand l'utilisateur appuie sur Alt+E à l'instant t :
 * la réplique active, sinon la dernière prononcée (l'utilisateur a appuyé pendant un silence).
 */
export function resolveCueAt(cues: readonly Cue[], t: number): CueResolution {
  const active = findActiveCueIndex(cues, t);
  if (active !== -1) return { index: active, exact: true };
  return { index: lastStartedIndex(cues, t), exact: false };
}
