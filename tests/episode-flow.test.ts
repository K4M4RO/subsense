import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EpisodeFlow, MAX_CANDIDATES } from '../src/core/episode-flow';
import type { EpisodeFlowDeps, EpisodeState } from '../src/core/episode-flow';
import type { CachedSrt, SubtitleCandidate, SubtitleQuery } from '../src/core/types';

const SRT = '1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nWorld\n';

function candidate(id: string): SubtitleCandidate {
  return { id, fileId: Number(id), fileName: `ep-${id}.srt`, language: 'en', downloadCount: 10, release: 'WEB' };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function makeDeps(overrides: Partial<EpisodeFlowDeps> = {}) {
  const cache = new Map<string, CachedSrt>();
  const suppressed = new Set<string>();
  const deps = {
    getCachedSrt: vi.fn(async (id: string) => cache.get(id) ?? null),
    saveSrt: vi.fn(async (id: string, e: CachedSrt) => void cache.set(id, e)),
    isSuppressed: vi.fn(async (id: string) => suppressed.has(id)),
    setSuppressed: vi.fn(async (id: string) => void suppressed.add(id)),
    searchSubtitles: vi.fn(async () => [candidate('1')]),
    downloadSubtitle: vi.fn(async () => SRT),
    lookupLibrary: vi.fn(async (_q: SubtitleQuery): Promise<{ srt: string; fileName: string } | null> => null),
    getDefaultQuery: vi.fn(() => 'The Office S03E12'),
    getLanguage: vi.fn(() => 'en'),
    ...overrides,
  };
  return { deps, cache, suppressed };
}

describe('EpisodeFlow — détection d’épisode', () => {
  let states: EpisodeState[];
  beforeEach(() => {
    states = [];
  });

  it('nouvel épisode sans .srt → demande de confirmation, AUCUN appel API', async () => {
    const { deps } = makeDeps();
    const flow = new EpisodeFlow(deps);
    flow.subscribe((s) => states.push(s));
    await flow.onEpisodeDetected('80123456');

    expect(flow.getState()).toEqual({ kind: 'needs-confirm', episodeId: '80123456', defaultQuery: 'The Office S03E12' });
    expect(deps.searchSubtitles).not.toHaveBeenCalled();
    expect(deps.downloadSubtitle).not.toHaveBeenCalled();
    expect(states.map((s) => s.kind)).toEqual(['idle', 'checking', 'needs-confirm']);
  });

  it('épisode déjà en cache → prêt directement, sans demande ni appel API', async () => {
    const { deps, cache } = makeDeps();
    cache.set('42', { srt: SRT, source: 'download', savedAt: 0 });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('42');

    const s = flow.getState();
    expect(s.kind).toBe('ready');
    if (s.kind === 'ready') {
      expect(s.source).toBe('cache');
      expect(s.cues).toHaveLength(2);
    }
    expect(deps.searchSubtitles).not.toHaveBeenCalled();
  });

  it('cache corrompu (0 réplique) → redemande', async () => {
    const { deps, cache } = makeDeps();
    cache.set('42', { srt: 'garbage', source: 'local', savedAt: 0 });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('42');
    expect(flow.getState().kind).toBe('needs-confirm');
  });

  it('même épisode détecté deux fois → pas de seconde vérification', async () => {
    const { deps } = makeDeps();
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('1');
    await flow.onEpisodeDetected('1');
    expect(deps.getCachedSrt).toHaveBeenCalledTimes(1);
  });

  it('quitter /watch/ (null) → idle', async () => {
    const { deps } = makeDeps();
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('1');
    await flow.onEpisodeDetected(null);
    expect(flow.getState()).toEqual({ kind: 'idle' });
  });

  it('« Ne plus demander » mémorisé → l’épisode est ignoré aux visites suivantes', async () => {
    const { deps } = makeDeps();
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('7');
    await flow.decline(true);
    expect(deps.setSuppressed).toHaveBeenCalledWith('7');

    const flow2 = new EpisodeFlow(deps);
    await flow2.onEpisodeDetected('7');
    expect(flow2.getState()).toEqual({ kind: 'declined', episodeId: '7', permanent: true });
    expect(deps.searchSubtitles).not.toHaveBeenCalled();
  });

  it('ignore une vérification devenue obsolète (changement d’épisode rapide)', async () => {
    const slow = deferred<CachedSrt | null>();
    const getCachedSrt = vi.fn(async (_id: string): Promise<CachedSrt | null> => null);
    getCachedSrt.mockImplementationOnce(() => slow.promise);
    const { deps } = makeDeps({ getCachedSrt });
    const flow = new EpisodeFlow(deps);
    const first = flow.onEpisodeDetected('A');
    await flow.onEpisodeDetected('B');
    slow.resolve({ srt: SRT, source: 'download', savedAt: 0 });
    await first;
    const s = flow.getState();
    expect(s.kind === 'needs-confirm' && s.episodeId).toBe('B');
  });
});

describe('EpisodeFlow — confirmation de téléchargement', () => {
  it('« Plus tard » → aucun appel API, et pas de nouvelle demande pour le même épisode', async () => {
    const { deps } = makeDeps();
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('9');
    await flow.decline(false);

    expect(flow.getState()).toEqual({ kind: 'declined', episodeId: '9', permanent: false });
    expect(deps.setSuppressed).not.toHaveBeenCalled();
    await flow.onEpisodeDetected('9');
    expect(flow.getState().kind).toBe('declined');
    expect(deps.searchSubtitles).not.toHaveBeenCalled();
    expect(deps.downloadSubtitle).not.toHaveBeenCalled();
  });

  it('reopenPrompt après « Plus tard » → redemande (Alt+E sans .srt)', async () => {
    const { deps } = makeDeps();
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('9');
    await flow.decline(false);
    flow.reopenPrompt();
    expect(flow.getState().kind).toBe('needs-confirm');
  });

  it('confirmation → recherche (requête analysée) → téléchargement → cache → prêt', async () => {
    const { deps, cache } = makeDeps();
    const flow = new EpisodeFlow(deps);
    const kinds: string[] = [];
    flow.subscribe((s) => kinds.push(s.kind));
    await flow.onEpisodeDetected('100');
    await flow.confirmDownload('The Office S03E12');

    expect(deps.searchSubtitles).toHaveBeenCalledWith({ query: 'the office', season: 3, episode: 12, language: 'en' });
    expect(deps.downloadSubtitle).toHaveBeenCalledWith(candidate('1'));
    expect(cache.get('100')?.srt).toBe(SRT);
    expect(cache.get('100')?.source).toBe('download');
    expect(kinds.slice(-2)).toEqual(['downloading', 'ready']);
  });

  it('visionnage suivant du même épisode → servi par le cache, sans nouvel appel', async () => {
    const { deps } = makeDeps();
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('100');
    await flow.confirmDownload('The Office S03E12');
    await flow.onEpisodeDetected(null);
    await flow.onEpisodeDetected('100');

    const s = flow.getState();
    expect(s.kind === 'ready' && s.source).toBe('cache');
    expect(deps.searchSubtitles).toHaveBeenCalledTimes(1);
    expect(deps.downloadSubtitle).toHaveBeenCalledTimes(1);
  });

  it('plusieurs résultats → choix (max 3), puis téléchargement du fichier choisi', async () => {
    const list = ['1', '2', '3', '4', '5'].map(candidate);
    const { deps } = makeDeps({ searchSubtitles: vi.fn(async () => list) });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('5');
    await flow.confirmDownload('Show S01E01');

    const s = flow.getState();
    expect(s.kind).toBe('choosing');
    if (s.kind === 'choosing') expect(s.candidates).toHaveLength(MAX_CANDIDATES);
    expect(deps.downloadSubtitle).not.toHaveBeenCalled();

    await flow.chooseCandidate(list[1]!);
    expect(deps.downloadSubtitle).toHaveBeenCalledWith(list[1]);
    expect(flow.getState().kind).toBe('ready');
  });

  it('aucun résultat → erreur avec la requête conservée, puis « Réessayer » relance la recherche', async () => {
    const search = vi.fn(async () => [] as SubtitleCandidate[]);
    const { deps } = makeDeps({ searchSubtitles: search });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('5');
    await flow.confirmDownload('Unknown show');
    expect(flow.getState()).toMatchObject({ kind: 'error', lastQuery: 'Unknown show' });

    search.mockResolvedValueOnce([candidate('1')]);
    await flow.confirmDownload('Known show');
    expect(flow.getState().kind).toBe('ready');
  });

  it('erreur réseau → état error avec le message', async () => {
    const { deps } = makeDeps({ searchSubtitles: vi.fn(async () => Promise.reject(new Error('HTTP 503'))) });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('5');
    await flow.confirmDownload('Show');
    expect(flow.getState()).toMatchObject({ kind: 'error', message: 'HTTP 503' });
  });

  it('fichier téléchargé illisible → erreur, rien en cache', async () => {
    const { deps, cache } = makeDeps({ downloadSubtitle: vi.fn(async () => 'not an srt') });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('5');
    await flow.confirmDownload('Show');
    expect(flow.getState().kind).toBe('error');
    expect(cache.has('5')).toBe(false);
  });

  it('requête vide → erreur sans appel API', async () => {
    const { deps } = makeDeps();
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('5');
    await flow.confirmDownload('   ');
    expect(flow.getState().kind).toBe('error');
    expect(deps.searchSubtitles).not.toHaveBeenCalled();
  });

  it('confirmDownload ignoré hors de l’état de demande (ex. déjà prêt)', async () => {
    const { deps, cache } = makeDeps();
    cache.set('1', { srt: SRT, source: 'local', savedAt: 0 });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('1');
    await flow.confirmDownload('anything');
    expect(deps.searchSubtitles).not.toHaveBeenCalled();
  });

  it('changement d’épisode pendant le téléchargement → résultat mis en cache pour l’ancien, état du nouveau conservé', async () => {
    const dl = deferred<string>();
    const { deps, cache } = makeDeps({ downloadSubtitle: vi.fn(() => dl.promise) });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('old');
    const pending = flow.confirmDownload('Show S01E01');
    await vi.waitFor(() => expect(deps.downloadSubtitle).toHaveBeenCalled());
    await flow.onEpisodeDetected('new');
    dl.resolve(SRT);
    await pending;

    expect(cache.get('old')?.srt).toBe(SRT);
    const s = flow.getState();
    expect(s.kind === 'needs-confirm' && s.episodeId).toBe('new');
  });

  it('import local → mis en cache (source local) sans aucun appel API', async () => {
    const { deps, cache } = makeDeps();
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('77');
    await flow.importLocal(SRT, 'mine.srt');

    expect(flow.getState()).toMatchObject({ kind: 'ready', source: 'local' });
    expect(cache.get('77')).toMatchObject({ source: 'local', fileName: 'mine.srt' });
    expect(deps.searchSubtitles).not.toHaveBeenCalled();
  });

  it('import local invalide → erreur', async () => {
    const { deps } = makeDeps();
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('77');
    await flow.importLocal('nope');
    expect(flow.getState()).toMatchObject({ kind: 'error', message: 'Fichier .srt invalide ou vide.' });
  });
});

describe('EpisodeFlow — bibliothèque intégrée', () => {
  const hit = async () => ({ srt: SRT, fileName: 'The.Mentalist.S01E03.en.srt' });

  it('épisode trouvé dans la bibliothèque → chargé sans demande ni appel API, puis mis en cache', async () => {
    const { deps, cache } = makeDeps({ lookupLibrary: vi.fn(hit), getDefaultQuery: vi.fn(() => 'Mentalist S01E03') });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('80014300');

    expect(deps.lookupLibrary).toHaveBeenCalledWith({ query: 'mentalist', season: 1, episode: 3, language: 'en' });
    expect(flow.getState()).toMatchObject({ kind: 'ready', source: 'library', label: 'Mentalist S01E03' });
    expect(cache.get('80014300')).toMatchObject({ source: 'library', fileName: 'The.Mentalist.S01E03.en.srt' });
    expect(deps.searchSubtitles).not.toHaveBeenCalled();
  });

  it('le cache par ID passe avant la bibliothèque', async () => {
    const { deps, cache } = makeDeps({ lookupLibrary: vi.fn(hit) });
    cache.set('1', { srt: SRT, source: 'local', savedAt: 0 });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('1');
    expect(deps.lookupLibrary).not.toHaveBeenCalled();
  });

  it('absent de la bibliothèque → pop-up de confirmation comme avant', async () => {
    const { deps } = makeDeps({ getDefaultQuery: vi.fn(() => 'Mentalist S01E03') });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('2');
    expect(deps.lookupLibrary).toHaveBeenCalledTimes(1);
    expect(flow.getState().kind).toBe('needs-confirm');
  });

  it('titre sans numéro d’épisode → pas de recherche en bibliothèque', async () => {
    const { deps } = makeDeps({ lookupLibrary: vi.fn(hit), getDefaultQuery: vi.fn(() => 'Mentalist') });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('3');
    expect(deps.lookupLibrary).not.toHaveBeenCalled();
    expect(flow.getState().kind).toBe('needs-confirm');
  });

  it('titre devenu lisible plus tard → chargement automatique depuis la pop-up', async () => {
    let title = 'Mentalist';
    const { deps } = makeDeps({ lookupLibrary: vi.fn(hit), getDefaultQuery: vi.fn(() => title) });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('4');
    expect(flow.getState().kind).toBe('needs-confirm');

    title = 'Mentalist S01E03';
    await flow.onTitleAvailable();
    expect(flow.getState()).toMatchObject({ kind: 'ready', source: 'library' });
  });

  it('même titre interrogé une seule fois par épisode (pas de requêtes répétées chaque seconde)', async () => {
    const { deps } = makeDeps({ getDefaultQuery: vi.fn(() => 'Mentalist S01E03') });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('5');
    await flow.onTitleAvailable();
    await flow.onTitleAvailable();
    expect(deps.lookupLibrary).toHaveBeenCalledTimes(1);
  });

  it('pendant un téléchargement lancé par l’utilisateur, la bibliothèque n’interfère pas', async () => {
    const dl = deferred<string>();
    const { deps } = makeDeps({ downloadSubtitle: vi.fn(() => dl.promise), getDefaultQuery: vi.fn(() => 'Show') });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('6');
    const pending = flow.confirmDownload('Show S01E01');
    await vi.waitFor(() => expect(deps.downloadSubtitle).toHaveBeenCalled());
    await flow.onTitleAvailable();
    expect(deps.lookupLibrary).not.toHaveBeenCalled();
    dl.resolve(SRT);
    await pending;
  });

  it('erreur de la bibliothèque → on retombe sur la pop-up', async () => {
    const { deps } = makeDeps({
      lookupLibrary: vi.fn(async () => Promise.reject(new Error('boom'))),
      getDefaultQuery: vi.fn(() => 'Mentalist S01E03'),
    });
    const flow = new EpisodeFlow(deps);
    await flow.onEpisodeDetected('7');
    expect(flow.getState().kind).toBe('needs-confirm');
  });
});
