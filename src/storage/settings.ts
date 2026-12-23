import type { ProviderName } from '../core/types';
import { GROQ_DEFAULT_MODEL } from '../llm/groq';
import { MISTRAL_DEFAULT_MODEL } from '../llm/mistral';

export interface Settings {
  provider: ProviderName;
  groqModel: string;
  mistralModel: string;
  /** Met la vidéo en pause à l'ouverture de l'overlay et la relance à la fermeture. */
  autoPause: boolean;
  /** Langue des sous-titres recherchés (code ISO 639-1). */
  subtitleLanguage: string;
  /** Affiche le petit bouton flottant en plus du raccourci Alt+E. */
  showButton: boolean;
  /** Client ID OAuth Google (public, pas un secret) pour le Doc de séance Gemini. */
  googleClientId: string;
}

/** Clés API : lues UNIQUEMENT par le service worker et la page d'options, jamais par le content script. */
export interface ApiKeys {
  groq: string;
  mistral: string;
  opensubtitles: string;
}

export const DEFAULT_SETTINGS: Settings = {
  provider: 'groq',
  groqModel: GROQ_DEFAULT_MODEL,
  mistralModel: MISTRAL_DEFAULT_MODEL,
  autoPause: true,
  subtitleLanguage: 'en',
  showButton: true,
  googleClientId: '',
};

const SETTINGS_KEY = 'settings';
const KEYS_KEY = 'apiKeys';

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(stored[SETTINGS_KEY] as Partial<Settings> | undefined) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export async function getApiKeys(): Promise<ApiKeys> {
  const stored = await chrome.storage.local.get(KEYS_KEY);
  return { groq: '', mistral: '', opensubtitles: '', ...(stored[KEYS_KEY] as Partial<ApiKeys> | undefined) };
}

export async function saveApiKeys(keys: ApiKeys): Promise<void> {
  await chrome.storage.local.set({ [KEYS_KEY]: keys });
}
