import type { SessionDocState } from '../google/sync';

const STATE_KEY = 'gdoc:state';
const BACKUPS_KEY = 'gdoc:backups';
const MAX_BACKUPS = 5;

export interface SessionDocBackup {
  at: number;
  text: string;
}

export async function getSessionDocState(): Promise<SessionDocState | null> {
  const stored = await chrome.storage.local.get(STATE_KEY);
  return (stored[STATE_KEY] as SessionDocState | undefined) ?? null;
}

export async function saveSessionDocState(state: SessionDocState): Promise<void> {
  await chrome.storage.local.set({ [STATE_KEY]: state });
}

/** Garde les 5 dernières copies du texte du Doc (avant chaque réécriture). */
export async function saveSessionDocBackup(text: string): Promise<void> {
  const stored = await chrome.storage.local.get(BACKUPS_KEY);
  const list = (stored[BACKUPS_KEY] as SessionDocBackup[] | undefined) ?? [];
  const next = [{ at: Date.now(), text }, ...list].slice(0, MAX_BACKUPS);
  await chrome.storage.local.set({ [BACKUPS_KEY]: next });
}

export async function getSessionDocBackups(): Promise<SessionDocBackup[]> {
  const stored = await chrome.storage.local.get(BACKUPS_KEY);
  return (stored[BACKUPS_KEY] as SessionDocBackup[] | undefined) ?? [];
}
