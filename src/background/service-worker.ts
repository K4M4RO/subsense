// Service worker : seul contexte qui lit les clés API et fait des appels réseau.
import { DEFAULT_ENRICHER_OPTIONS, drainEnrichmentQueue } from '../core/deck-enricher';
import { buildLibraryIndex, findInLibrary } from '../core/library';
import type { LibraryEntry } from '../core/library';
import type { DeckItem } from '../core/types';
import { GoogleDocsClient } from '../google/docs-client';
import { clearGoogleToken, getGoogleToken } from '../google/oauth';
import { syncSessionDoc } from '../google/sync';
import type { SyncResult } from '../google/sync';
import { createProvider } from '../llm/factory';
import { GROQ_FALLBACK_MODEL } from '../llm/groq';
import { ENRICH_PARAMS, ENRICH_SYSTEM_PROMPT, buildEnrichPrompt } from '../llm/prompt';
import { LlmError } from '../llm/provider';
import type { ExplainProvider } from '../llm/provider';
import { OpenSubtitlesSource } from '../subtitles/opensubtitles';
import { EXPLAIN_PORT } from '../shared/messages';
import type { ExplainPortEvent, ExplainPortRequest, RuntimeRequest, RuntimeResponse, TabMessage } from '../shared/messages';
import { addToDeck, getDeck, importFromGemini, removeFromDeck, retryFailed, updateDeckItem } from '../storage/deck';
import { getSessionDocState, saveSessionDocBackup, saveSessionDocState } from '../storage/session-doc';
import { getApiKeys, getSettings } from '../storage/settings';

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-overlay') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined && tab.url?.startsWith('https://www.netflix.com/')) {
    const msg: TabMessage = { type: 'toggle-overlay' };
    chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message: RuntimeRequest, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  handleRequest(message).then(
    (data) => sendResponse({ ok: true, data } satisfies RuntimeResponse<unknown>),
    (err: unknown) =>
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies RuntimeResponse<unknown>),
  );
  return true; // réponse asynchrone
});

async function handleRequest(req: RuntimeRequest): Promise<unknown> {
  switch (req.type) {
    case 'subtitles:search': {
      const keys = await getApiKeys();
      return new OpenSubtitlesSource(keys.opensubtitles).search(req.query);
    }
    case 'subtitles:download': {
      const keys = await getApiKeys();
      return new OpenSubtitlesSource(keys.opensubtitles).download(req.candidate);
    }
    case 'library:lookup': {
      const entry = findInLibrary(await loadLibrary(), req.query);
      if (!entry) return null;
      const res = await fetch(chrome.runtime.getURL(`library/${entry.path}`));
      if (!res.ok) return null;
      return { srt: await res.text(), fileName: entry.path.split('/').pop() ?? entry.path };
    }
    case 'open-options':
      await chrome.runtime.openOptionsPage();
      return null;
    case 'deck:add': {
      const item = await addToDeck(req.item);
      // Laisse le temps à l'explication en cours d'arriver (elle met à jour l'élément) avant l'analyse.
      scheduleEnrichment(ENRICH_DELAY_AFTER_ADD_MS);
      return item;
    }
    case 'deck:remove':
      await removeFromDeck(req.id);
      return null;
    case 'deck:retry':
      await retryFailed(req.id);
      scheduleEnrichment(0);
      return null;
    case 'deck:enrich':
      scheduleEnrichment(0);
      return null;
    case 'gdoc:sync':
      return syncDoc();
  }
}

// ---------- Google Doc de séance (Gemini) ----------

let syncInFlight: Promise<SyncResult> | null = null;

/** Une seule synchro à la fois : un double clic réutilise la synchro en cours. */
function syncDoc(): Promise<SyncResult> {
  syncInFlight ??= (async () => {
    const { googleClientId } = await getSettings();
    const api = new GoogleDocsClient({ get: () => getGoogleToken(googleClientId), invalidate: clearGoogleToken });
    const result = await syncSessionDoc({
      api,
      loadState: getSessionDocState,
      saveState: saveSessionDocState,
      saveBackup: saveSessionDocBackup,
      getDeck,
      importFromGemini,
      now: () => Date.now(),
    });
    // Mots importés sans traduction → analyse IA.
    if (result.imported) scheduleEnrichment(0);
    return result;
  })().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

/**
 * Exécute `task` avec le fournisseur choisi dans les options ; si le modèle Groq a été retiré (404),
 * réessaie avec le modèle stable de repli.
 */
async function withProvider<T>(task: (provider: ExplainProvider) => Promise<T>): Promise<T> {
  const [settings, keys] = await Promise.all([getSettings(), getApiKeys()]);
  const model = settings.provider === 'groq' ? settings.groqModel : settings.mistralModel;
  try {
    return await task(createProvider(settings.provider, keys[settings.provider], model));
  } catch (err) {
    if (err instanceof LlmError && err.status === 404 && settings.provider === 'groq' && model !== GROQ_FALLBACK_MODEL) {
      return task(createProvider(settings.provider, keys[settings.provider], GROQ_FALLBACK_MODEL));
    }
    throw err;
  }
}

// ---------- Deck enrichi : analyse IA des éléments en attente ----------

const ENRICH_DELAY_AFTER_ADD_MS = 4000;
let enrichTimer: ReturnType<typeof setTimeout> | null = null;
let enrichRunning = false;
let enrichAgain = false;

function scheduleEnrichment(delayMs: number): void {
  if (enrichTimer) clearTimeout(enrichTimer);
  enrichTimer = setTimeout(() => {
    enrichTimer = null;
    void runEnrichment();
  }, delayMs);
}

async function runEnrichment(): Promise<void> {
  if (enrichRunning) {
    enrichAgain = true; // un ajout est arrivé pendant la file : on refera un tour à la fin
    return;
  }
  enrichRunning = true;
  try {
    do {
      enrichAgain = false;
      const result = await drainEnrichmentQueue(
        {
          loadDeck: getDeck,
          update: updateDeckItem,
          analyze: (item: DeckItem) =>
            withProvider((provider) =>
              provider.complete(
                ENRICH_SYSTEM_PROMPT,
                buildEnrichPrompt({ cueText: item.cueText, explanation: item.explanation, title: item.episodeTitle }),
                { maxTokens: ENRICH_PARAMS.maxTokens, temperature: ENRICH_PARAMS.temperature },
              ),
            ),
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        },
        DEFAULT_ENRICHER_OPTIONS,
      );
      if (result.stop !== 'empty') {
        console.info(`[Subsense] analyse du Deck suspendue (${result.stop}) ; reprise au prochain ajout.`);
        break;
      }
    } while (enrichAgain);
  } catch (err) {
    console.warn('[Subsense] analyse du Deck interrompue :', err);
  } finally {
    enrichRunning = false;
  }
}

// Reprend les éléments restés en attente (service worker arrêté, navigateur fermé…).
chrome.runtime.onStartup.addListener(() => scheduleEnrichment(5000));
chrome.runtime.onInstalled.addListener(() => scheduleEnrichment(5000));

/** Bibliothèque .srt intégrée au build (srt/ → dist/library/ + index.json). Absente = vide. */
let libraryPromise: Promise<LibraryEntry[]> | null = null;
function loadLibrary(): Promise<LibraryEntry[]> {
  libraryPromise ??= fetch(chrome.runtime.getURL('library/index.json'))
    .then((r) => (r.ok ? (r.json() as Promise<string[]>) : []))
    .then(buildLibraryIndex)
    .catch(() => []);
  return libraryPromise;
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== EXPLAIN_PORT || port.sender?.id !== chrome.runtime.id) return;
  let controller: AbortController | null = null;
  let disconnected = false;

  const post = (event: ExplainPortEvent) => {
    if (!disconnected) port.postMessage(event);
  };

  port.onDisconnect.addListener(() => {
    disconnected = true;
    controller?.abort();
  });

  port.onMessage.addListener(async (msg: ExplainPortRequest) => {
    if (msg.type !== 'explain') return;
    controller?.abort();
    const current = new AbortController();
    controller = current;
    const id = msg.id;
    try {
      // Modèle retiré (fréquent pour les modèles « preview » Groq) → withProvider bascule sur le repli.
      const result = await withProvider((provider) => {
        post({ type: 'start', id, provider: provider.name, model: provider.model });
        return provider.explain(msg.input, {
          signal: current.signal,
          onToken: (text) => {
            if (controller === current) post({ type: 'token', id, text });
          },
        });
      });
      if (controller === current) {
        post({ type: 'done', id, text: result.text, provider: result.provider, model: result.model, totalMs: result.totalMs });
      }
    } catch (err) {
      if (current.signal.aborted) return;
      post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
    }
  });
});
