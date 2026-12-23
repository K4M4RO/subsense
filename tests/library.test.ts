import { describe, expect, it } from 'vitest';
import { buildLibraryIndex, findInLibrary, normalizeSeriesName, parseLibraryPath } from '../src/core/library';

const q = (query: string, episode?: number, season?: number) => ({ query, episode, season, language: 'en' });

describe('normalizeSeriesName', () => {
  it('ignore casse, ponctuation, accents et « The »', () => {
    expect(normalizeSeriesName('The.Mentalist')).toBe('mentalist');
    expect(normalizeSeriesName('mentalist')).toBe('mentalist');
    expect(normalizeSeriesName("Grey's_Anatomy")).toBe('greys anatomy');
    expect(normalizeSeriesName('Élite')).toBe('elite');
  });
});

describe('parseLibraryPath', () => {
  it('extrait série, saison et épisode du nom de fichier', () => {
    expect(parseLibraryPath('mentalist-s01/The.Mentalist.S01E03.en.srt')).toEqual({
      path: 'mentalist-s01/The.Mentalist.S01E03.en.srt',
      series: 'mentalist',
      season: 1,
      episode: 3,
    });
    expect(parseLibraryPath('Breaking Bad - S05E14 - Ozymandias.srt')).toMatchObject({ series: 'breaking bad', season: 5, episode: 14 });
  });
  it('rejette les fichiers non .srt ou sans SxxEyy', () => {
    expect(parseLibraryPath('The.Mentalist.S01E03.en.txt')).toBeNull();
    expect(parseLibraryPath('Inception.2010.srt')).toBeNull();
    expect(parseLibraryPath('S01E03.srt')).toBeNull();
  });
});

describe('findInLibrary', () => {
  const lib = buildLibraryIndex([
    'mentalist-s01/The.Mentalist.S01E03.en.srt',
    'mentalist-s01/The.Mentalist.S01E04.en.srt',
    'office/The.Office.S02E03.srt',
    'office/The.Office.S03E03.srt',
    'notes.txt',
  ]);

  it('index : seuls les .srt reconnus', () => {
    expect(lib).toHaveLength(4);
  });
  it('trouve par série + saison + épisode', () => {
    expect(findInLibrary(lib, q('mentalist', 3, 1))?.path).toBe('mentalist-s01/The.Mentalist.S01E03.en.srt');
    expect(findInLibrary(lib, q('the mentalist', 4, 1))?.path).toBe('mentalist-s01/The.Mentalist.S01E04.en.srt');
  });
  it('mauvaise saison ou épisode absent → null', () => {
    expect(findInLibrary(lib, q('mentalist', 3, 2))).toBeNull();
    expect(findInLibrary(lib, q('mentalist', 9, 1))).toBeNull();
    expect(findInLibrary(lib, q('lupin', 3, 1))).toBeNull();
  });
  it('sans saison : accepté seulement si non ambigu', () => {
    expect(findInLibrary(lib, q('mentalist', 3))?.path).toBe('mentalist-s01/The.Mentalist.S01E03.en.srt');
    expect(findInLibrary(lib, q('office', 3))).toBeNull(); // S02E03 et S03E03 → ambigu
  });
  it('sans numéro d’épisode → null', () => {
    expect(findInLibrary(lib, q('mentalist'))).toBeNull();
  });
});
