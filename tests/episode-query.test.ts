import { describe, expect, it } from 'vitest';
import { buildDefaultQueryText, extractEpisodeId, parseSubtitleQuery, splitPlayerTitle } from '../src/core/episode-query';

describe('extractEpisodeId', () => {
  it('extrait l’ID depuis /watch/<id>', () => {
    expect(extractEpisodeId('https://www.netflix.com/watch/80123456')).toBe('80123456');
    expect(extractEpisodeId('https://www.netflix.com/watch/80123456?trackId=1&tctx=2')).toBe('80123456');
    expect(extractEpisodeId('/watch/42/')).toBe('42');
  });
  it('retourne null hors de /watch/', () => {
    expect(extractEpisodeId('https://www.netflix.com/browse')).toBeNull();
    expect(extractEpisodeId('https://www.netflix.com/title/80123456')).toBeNull();
    expect(extractEpisodeId('https://www.netflix.com/watch/')).toBeNull();
    expect(extractEpisodeId('https://www.netflix.com/watch/abc')).toBeNull();
  });
});

describe('parseSubtitleQuery', () => {
  it.each([
    ['The Office S03E12', 'the office', 3, 12],
    ['The Office S3:E12', 'the office', 3, 12],
    ['Lupin S1:É4', 'lupin', 1, 4],
    ['Dark Saison 2 Épisode 5', 'dark', 2, 5],
    ['Friends Season 1 Episode 3', 'friends', 1, 3],
    ['Sherlock 2x03', 'sherlock', 2, 3],
  ])('%s', (input, query, season, episode) => {
    expect(parseSubtitleQuery(input)).toEqual({ query, season, episode, language: 'en' });
  });

  it('sans saison/épisode (film)', () => {
    expect(parseSubtitleQuery('Inception', 'fr')).toEqual({ query: 'inception', season: undefined, episode: undefined, language: 'fr' });
  });
});

describe('buildDefaultQueryText', () => {
  it('combine série + étiquette d’épisode du lecteur', () => {
    expect(buildDefaultQueryText('The Office', 'S3:E12 Traveling Salesmen')).toBe('The Office S03E12');
    expect(buildDefaultQueryText('Inception', null)).toBe('Inception');
    expect(buildDefaultQueryText(null, null)).toBe('');
  });
});

describe('formats de titre Netflix supplémentaires', () => {
  it.each([
    ['Mentalist S1:É3', 'mentalist', 1, 3],
    ['Mentalist S1 : É3', 'mentalist', 1, 3],
    ['Mentalist S1 Épisode 3', 'mentalist', 1, 3],
    ['Mentalist É3', 'mentalist', undefined, 3],
    ['Mentalist Épisode 3', 'mentalist', undefined, 3],
    ['Mentalist Ép. 3', 'mentalist', undefined, 3],
    ['Mentalist E03', 'mentalist', undefined, 3],
  ])('%s', (input, query, season, episode) => {
    expect(parseSubtitleQuery(input)).toMatchObject({ query, season, episode });
  });

  it('buildDefaultQueryText garde l’épisode même sans saison', () => {
    expect(buildDefaultQueryText('Mentalist', 'É3 Pilote')).toBe('Mentalist E03');
    expect(buildDefaultQueryText('Mentalist', 'S1:É3 Pilote')).toBe('Mentalist S01E03');
  });

  it('splitPlayerTitle sépare la série du libellé d’épisode', () => {
    expect(splitPlayerTitle('Mentalist S1:É3 Pilote')).toEqual({ show: 'Mentalist', episodeLabel: 'S1:É3 Pilote' });
    expect(splitPlayerTitle('Mentalist')).toEqual({ show: 'Mentalist', episodeLabel: null });
    expect(splitPlayerTitle('')).toEqual({ show: null, episodeLabel: null });
  });

  it('ne confond pas un mot commençant par E avec un épisode', () => {
    expect(parseSubtitleQuery('Elite').episode).toBeUndefined();
    expect(parseSubtitleQuery('Emily in Paris').episode).toBeUndefined();
  });
});
