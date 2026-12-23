import { describe, expect, it } from 'vitest';
import { findActiveCueIndex, lastStartedIndex, resolveCueAt } from '../src/core/cue-index';
import type { Cue } from '../src/core/types';

function cues(...ranges: Array<[number, number]>): Cue[] {
  return ranges.map(([start, end], index) => ({ index, start, end, text: `cue ${index}` }));
}

// 0: [1,3)  1: [5,8)  2: [10,12)  3: [12,15)
const CUES = cues([1, 3], [5, 8], [10, 12], [12, 15]);

describe('lastStartedIndex', () => {
  it('retourne -1 avant la première réplique', () => {
    expect(lastStartedIndex(CUES, 0)).toBe(-1);
  });
  it('retourne la dernière réplique commencée', () => {
    expect(lastStartedIndex(CUES, 1)).toBe(0);
    expect(lastStartedIndex(CUES, 4)).toBe(0);
    expect(lastStartedIndex(CUES, 9.99)).toBe(1);
    expect(lastStartedIndex(CUES, 100)).toBe(3);
  });
  it('gère une liste vide', () => {
    expect(lastStartedIndex([], 10)).toBe(-1);
  });
});

describe('findActiveCueIndex (recherche par currentTime)', () => {
  it('trouve la réplique affichée, bornes incluse au début et exclue à la fin', () => {
    expect(findActiveCueIndex(CUES, 1)).toBe(0);
    expect(findActiveCueIndex(CUES, 2.999)).toBe(0);
    expect(findActiveCueIndex(CUES, 3)).toBe(-1);
    expect(findActiveCueIndex(CUES, 6.5)).toBe(1);
  });
  it('bascule exactement à la frontière de deux répliques contiguës', () => {
    expect(findActiveCueIndex(CUES, 11.999)).toBe(2);
    expect(findActiveCueIndex(CUES, 12)).toBe(3);
  });
  it('retourne -1 pendant un silence et hors limites', () => {
    expect(findActiveCueIndex(CUES, 4)).toBe(-1);
    expect(findActiveCueIndex(CUES, 0)).toBe(-1);
    expect(findActiveCueIndex(CUES, 20)).toBe(-1);
  });
  it('gère les répliques qui se chevauchent', () => {
    // 0: [0,10) longue, 1: [2,3) courte
    const overlap = cues([0, 10], [2, 3]);
    expect(findActiveCueIndex(overlap, 2.5)).toBe(1);
    expect(findActiveCueIndex(overlap, 5)).toBe(0);
  });
  it('reste correct sur un grand nombre de répliques', () => {
    const many = cues(...Array.from({ length: 2000 }, (_, i) => [i * 2, i * 2 + 1.5] as [number, number]));
    expect(findActiveCueIndex(many, 1234 * 2 + 0.7)).toBe(1234);
    expect(findActiveCueIndex(many, 1234 * 2 + 1.7)).toBe(-1);
  });
});

describe('resolveCueAt', () => {
  it('retourne la réplique active avec exact=true', () => {
    expect(resolveCueAt(CUES, 6)).toEqual({ index: 1, exact: true });
  });
  it('pendant un silence, retourne la dernière réplique prononcée avec exact=false', () => {
    expect(resolveCueAt(CUES, 9)).toEqual({ index: 1, exact: false });
  });
  it('avant la première réplique, retourne -1', () => {
    expect(resolveCueAt(CUES, 0.5)).toEqual({ index: -1, exact: false });
  });
});
