import type { CachedSrt, EpisodeId } from '../core/types';

const SRT_PREFIX = 'srt:';
const SUPPRESS_PREFIX = 'suppress:';

export async function getCachedSrt(id: EpisodeId): Promise<CachedSrt | null> {
  const key = SRT_PREFIX + id;
  const stored = await chrome.storage.local.get(key);
  return (stored[key] as CachedSrt | undefined) ?? null;
}

export async function saveSrt(id: EpisodeId, entry: CachedSrt): Promise<void> {
  await chrome.storage.local.set({ [SRT_PREFIX + id]: entry });
}

export async function deleteSrt(id: EpisodeId): Promise<void> {
  await chrome.storage.local.remove(SRT_PREFIX + id);
}

export async function isSuppressed(id: EpisodeId): Promise<boolean> {
  const key = SUPPRESS_PREFIX + id;
  const stored = await chrome.storage.local.get(key);
  return stored[key] === true;
}

export async function setSuppressed(id: EpisodeId): Promise<void> {
  await chrome.storage.local.set({ [SUPPRESS_PREFIX + id]: true });
}

export interface CacheEntrySummary {
  episodeId: EpisodeId;
  fileName?: string;
  title?: string;
  source: CachedSrt['source'];
  savedAt: number;
  sizeKb: number;
}

export async function listCachedSrt(): Promise<CacheEntrySummary[]> {
  const all = await chrome.storage.local.get(null);
  return Object.entries(all)
    .filter(([k]) => k.startsWith(SRT_PREFIX))
    .map(([k, v]) => {
      const e = v as CachedSrt;
      return {
        episodeId: k.slice(SRT_PREFIX.length),
        fileName: e.fileName,
        title: e.title,
        source: e.source,
        savedAt: e.savedAt,
        sizeKb: Math.round(e.srt.length / 1024),
      };
    })
    .sort((a, b) => b.savedAt - a.savedAt);
}

export async function clearAllSrt(): Promise<void> {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith(SRT_PREFIX) || k.startsWith(SUPPRESS_PREFIX));
  if (keys.length) await chrome.storage.local.remove(keys);
}
