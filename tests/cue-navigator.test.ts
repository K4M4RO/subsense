import { describe, expect, it } from 'vitest';
import { CueNavigator } from '../src/core/cue-navigator';
import type { Cue } from '../src/core/types';

const CUES: Cue[] = ['A', 'B', 'C'].map((text, index) => ({ index, start: index * 2, end: index * 2 + 1, text }));

describe('CueNavigator (< / >)', () => {
  it('démarre sur la réplique donnée', () => {
    const nav = new CueNavigator(CUES, 1);
    expect(nav.current()?.text).toBe('B');
    expect(nav.canPrev()).toBe(true);
    expect(nav.canNext()).toBe(true);
  });

  it('recule et avance d’une réplique', () => {
    const nav = new CueNavigator(CUES, 1);
    expect(nav.prev()?.text).toBe('A');
    expect(nav.next()?.text).toBe('B');
    expect(nav.next()?.text).toBe('C');
    expect(nav.index).toBe(2);
  });

  it('cas « 1 seconde trop tard » : < revient à la réplique précédente', () => {
    const nav = new CueNavigator(CUES, 2);
    expect(nav.prev()?.text).toBe('B');
  });

  it('ne dépasse pas la première réplique', () => {
    const nav = new CueNavigator(CUES, 0);
    expect(nav.canPrev()).toBe(false);
    expect(nav.prev()).toBeNull();
    expect(nav.index).toBe(0);
  });

  it('ne dépasse pas la dernière réplique', () => {
    const nav = new CueNavigator(CUES, 2);
    expect(nav.canNext()).toBe(false);
    expect(nav.next()).toBeNull();
    expect(nav.index).toBe(2);
  });

  it('depuis -1 (avant la 1re réplique), > va à la première et < ne fait rien', () => {
    const nav = new CueNavigator(CUES, -1);
    expect(nav.current()).toBeNull();
    expect(nav.prev()).toBeNull();
    expect(nav.next()?.text).toBe('A');
  });

  it('borne les indices de départ hors limites', () => {
    expect(new CueNavigator(CUES, 99).current()?.text).toBe('C');
    expect(new CueNavigator(CUES, -42).index).toBe(-1);
  });

  it('gère une liste vide', () => {
    const nav = new CueNavigator([], 0);
    expect(nav.current()).toBeNull();
    expect(nav.next()).toBeNull();
    expect(nav.prev()).toBeNull();
  });

  it('jumpTo repositionne le curseur', () => {
    const nav = new CueNavigator(CUES, 0);
    expect(nav.jumpTo(2)?.text).toBe('C');
  });
});
