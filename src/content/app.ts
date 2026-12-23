import { resolveCueAt } from '../core/cue-index';
import { CueNavigator } from '../core/cue-navigator';
import { EpisodeFlow } from '../core/episode-flow';
import type { EpisodeState } from '../core/episode-flow';
import { buildDefaultQueryText } from '../core/episode-query';
import type { Cue, NewDeckItem, ProviderName, SubtitleCandidate } from '../core/types';
import { EXPLAIN_PORT } from '../shared/messages';
import type { ExplainPortEvent, ExplainPortRequest, RuntimeRequest, RuntimeResponse, TabMessage } from '../shared/messages';
import { DEFAULT_SETTINGS, getSettings, saveSettings } from '../storage/settings';
import type { Settings } from '../storage/settings';
import { getCachedSrt, isSuppressed, saveSrt, setSuppressed } from '../storage/srt-cache';
import { pickLocalSrt } from '../subtitles/local-import';
import { EpisodeWatcher } from './episode-watcher';
import { installKeyboard } from './keyboard';
import { ConfirmPrompt } from './ui/confirm-prompt';
import { h } from './ui/dom';
import { Overlay } from './ui/overlay';
import { ShadowHost } from './ui/shadow-host';
import { getCurrentTime, getVideo, readPlayerTitle } from './video-clock';

const TOGGLE_DEBOUNCE_MS = 300;
const TITLE_POLL_MS = 1000;

/** Contrôleur du content script : relie détection d'épisode, pop-up, overlay, clavier et service worker. */
export class ContentApp {
  private readonly host = new ShadowHost();
  private readonly prompt: ConfirmPrompt;
  private readonly overlay: Overlay;
  private readonly fab: HTMLButtonElement;
  private readonly flow: EpisodeFlow;

  private settings: Settings = DEFAULT_SETTINGS;
  private cues: Cue[] | null = null;
  private navigator: CueNavigator | null = null;
  private exact = true;
  private pausedByUs = false;
  private episodeId: string | null = null;
  private episodeTitle: string | null = null;
  private lastToggle = 0;
  /** Titre de l'épisode précédent, ignoré juste après un changement d'épisode. */
  private staleTitle: string | null = null;
  private lastRawTitle = '';

  /** Explications déjà obtenues pour l'épisode courant (indice de réplique → texte). */
  private readonly explanations = new Map<number, { text: string; provider: ProviderName }>();
  private port: chrome.runtime.Port | null = null;
  private requestId = 0;
  private inFlightCue = -1;
  /** Réplique ajoutée au Deck pendant que son explication arrivait encore. */
  private deckPendingCue = -1;

  constructor() {
    this.flow = new EpisodeFlow({
      getCachedSrt,
      saveSrt,
      isSuppressed,
      setSuppressed,
      searchSubtitles: (query) => this.request<SubtitleCandidate[]>({ type: 'subtitles:search', query }),
      downloadSubtitle: (candidate) => this.request<string>({ type: 'subtitles:download', candidate }),
      lookupLibrary: (query) => this.request<{ srt: string; fileName: string } | null>({ type: 'library:lookup', query }),
      getDefaultQuery: () => this.readTitle() ?? '',
      getLanguage: () => this.settings.subtitleLanguage,
    });

    this.prompt = new ConfirmPrompt(
      this.host.root,
      {
        onDownload: (q) => void this.flow.confirmDownload(q),
        onChoose: (c) => void this.flow.chooseCandidate(c),
        onDismiss: (permanent) => void this.flow.decline(permanent),
        onImport: () => void this.importLocal(),
      },
      () => this.settings.subtitleLanguage,
    );

    this.overlay = new Overlay(this.host.root, {
      onPrev: () => this.move(-1),
      onNext: () => this.move(1),
      onClose: () => this.closeOverlay(),
      onDeck: () => void this.saveToDeck(),
      onRetry: () => this.showCurrent(true),
      onToggleAutoPause: (enabled) => void this.setAutoPause(enabled),
    });

    this.fab = h('button', {
      class: 'fab',
      text: 'E',
      title: 'Expliquer la réplique (Alt+E)',
      attrs: { 'aria-label': 'Expliquer la réplique en cours' },
      on: { click: () => this.toggle() },
    });
    this.fab.hidden = true;
    this.host.root.append(this.fab);
  }

  async start(): Promise<void> {
    this.settings = await getSettings().catch(() => DEFAULT_SETTINGS);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      this.settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue as Partial<Settings>) };
      this.overlay.setAutoPause(this.settings.autoPause);
      this.updateFab();
    });

    chrome.runtime.onMessage.addListener((msg: TabMessage) => {
      if (msg?.type === 'toggle-overlay') this.toggle();
    });

    installKeyboard({
      isOverlayOpen: () => this.overlay.isOpen(),
      ownsEvent: (e) => this.host.owns(e),
      onUiKey: (e) => this.prompt.handleKey(e),
      onToggle: () => this.toggle(),
      onPrev: () => this.move(-1),
      onNext: () => this.move(1),
      onEscape: () => this.closeOverlay(),
    });

    this.flow.subscribe((s) => this.onFlowState(s));

    new EpisodeWatcher((id) => {
      this.episodeId = id;
      // Lecture automatique de l'épisode suivant : le lecteur affiche encore un instant l'ancien titre.
      this.staleTitle = this.episodeTitle;
      this.episodeTitle = null;
      this.explanations.clear();
      this.cancelExplain();
      void this.flow.onEpisodeDetected(id);
    }).start();

    window.setInterval(() => this.refreshTitle(), TITLE_POLL_MS);

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => this.host.mount(), { once: true });
    } else {
      this.host.mount();
    }
  }

  // ---------- Épisode & sous-titres ----------

  private onFlowState(s: EpisodeState): void {
    this.prompt.render(s, this.episodeTitle);
    if (s.kind === 'ready') {
      this.cues = s.cues;
    } else {
      this.cues = null;
      if (this.overlay.isOpen()) this.closeOverlay();
    }
    this.updateFab();
  }

  private readTitle(): string | null {
    const { show, episode, raw } = readPlayerTitle();
    const title = buildDefaultQueryText(show, episode) || null;
    if (raw && raw !== this.lastRawTitle) {
      this.lastRawTitle = raw;
      console.info(`[Subsense] titre du lecteur : « ${raw} » → recherche : « ${title ?? ''} »`);
    }
    // Ignore le titre de l'épisode précédent tant que le lecteur ne l'a pas remplacé.
    return title && title !== this.staleTitle ? title : null;
  }

  private refreshTitle(): void {
    if (!this.episodeId) return;
    const title = this.readTitle();
    if (!title) return;
    this.episodeTitle = title;
    this.staleTitle = null;
    this.prompt.suggestQuery(title);
    void this.flow.onTitleAvailable();
  }

  private async importLocal(): Promise<void> {
    const file = await pickLocalSrt();
    if (file) await this.flow.importLocal(file.text, file.fileName);
  }

  private async request<T>(req: RuntimeRequest): Promise<T> {
    if (!chrome.runtime?.id) throw new Error('Extension rechargée : actualisez la page Netflix.');
    const res = (await chrome.runtime.sendMessage(req)) as RuntimeResponse<T> | undefined;
    if (!res) throw new Error('Pas de réponse du service worker.');
    if (!res.ok) throw new Error(res.error);
    return res.data;
  }

  // ---------- Overlay ----------

  private toggle(): void {
    const now = Date.now();
    // Alt+E peut arriver deux fois (chrome.commands + keydown) : anti-rebond.
    if (now - this.lastToggle < TOGGLE_DEBOUNCE_MS) return;
    this.lastToggle = now;
    if (this.overlay.isOpen()) this.closeOverlay();
    else this.openOverlay();
  }

  private openOverlay(): void {
    const s = this.flow.getState();
    if (s.kind !== 'ready') {
      this.flow.reopenPrompt();
      return;
    }
    const res = resolveCueAt(s.cues, getCurrentTime() ?? 0);
    this.navigator = new CueNavigator(s.cues, res.index);
    this.exact = res.exact;

    const video = getVideo();
    if (this.settings.autoPause && video && !video.paused) {
      video.pause();
      this.pausedByUs = true;
    }
    this.overlay.setAutoPause(this.settings.autoPause);
    this.overlay.show();
    this.updateFab();
    this.showCurrent();
  }

  private closeOverlay(): void {
    this.overlay.hide();
    if (this.pausedByUs) {
      this.pausedByUs = false;
      getVideo()?.play().catch(() => {});
    }
    this.updateFab();
  }

  private move(delta: -1 | 1): void {
    if (!this.navigator) return;
    const moved = delta < 0 ? this.navigator.prev() : this.navigator.next();
    if (!moved) return;
    this.exact = true;
    this.showCurrent();
  }

  private showCurrent(forceRefresh = false): void {
    const nav = this.navigator;
    if (!nav || !this.cues) return;
    const cue = nav.current();
    this.overlay.setCue({
      cue,
      canPrev: nav.canPrev(),
      canNext: nav.canNext(),
      exact: this.exact,
      episodeLabel: this.episodeTitle ?? `Épisode ${this.episodeId ?? ''}`,
      total: this.cues.length,
    });
    if (!cue) {
      this.cancelExplain();
      return;
    }
    const cached = this.explanations.get(cue.index);
    if (cached && !forceRefresh) {
      this.cancelExplain();
      this.overlay.setProvider(cached.provider, '');
      this.overlay.setExplanation(cached.text);
      return;
    }
    if (this.inFlightCue === cue.index && !forceRefresh) return; // déjà en cours
    this.explain(cue);
  }

  private async setAutoPause(enabled: boolean): Promise<void> {
    this.settings = await saveSettings({ autoPause: enabled });
    if (!this.overlay.isOpen()) return;
    const video = getVideo();
    if (!enabled && this.pausedByUs) {
      this.pausedByUs = false;
      video?.play().catch(() => {});
    } else if (enabled && video && !video.paused) {
      video.pause();
      this.pausedByUs = true;
    }
  }

  private async saveToDeck(): Promise<void> {
    const cue = this.navigator?.current();
    if (!cue || !this.episodeId) return;
    const exp = this.explanations.get(cue.index);
    try {
      await this.addToDeck(cue, exp);
    } catch (err) {
      this.overlay.setError(err instanceof Error ? err.message : String(err));
      return;
    }
    // Explication encore en cours : elle sera ajoutée à l'élément dès qu'elle arrive.
    if (!exp && this.inFlightCue === cue.index) this.deckPendingCue = cue.index;
    this.overlay.flashDeckSaved();
  }

  /** Le service worker écrit le Deck puis lance l'analyse IA (terme, type, sens). */
  private addToDeck(cue: Cue, exp?: { text: string; provider: ProviderName }): Promise<unknown> {
    const item: NewDeckItem = {
      episodeId: this.episodeId!,
      episodeTitle: this.episodeTitle ?? undefined,
      timecode: cue.start,
      cueText: cue.text,
      explanation: exp?.text,
      provider: exp?.provider,
    };
    return this.request({ type: 'deck:add', item });
  }

  // ---------- Explication (streaming via port) ----------

  private getPort(): chrome.runtime.Port {
    if (this.port) return this.port;
    const port = chrome.runtime.connect({ name: EXPLAIN_PORT });
    port.onMessage.addListener((e: ExplainPortEvent) => this.onExplainEvent(e));
    port.onDisconnect.addListener(() => {
      this.port = null;
      if (this.inFlightCue !== -1) {
        this.inFlightCue = -1;
        this.overlay.setError('Connexion au service worker interrompue.');
      }
    });
    this.port = port;
    return port;
  }

  private explain(cue: Cue): void {
    const cues = this.cues!;
    const id = ++this.requestId;
    this.inFlightCue = cue.index;
    this.overlay.setLoading();
    const msg: ExplainPortRequest = {
      type: 'explain',
      id,
      input: {
        line: cue.text,
        prevLine: cues[cue.index - 1]?.text,
        nextLine: cues[cue.index + 1]?.text,
        title: this.episodeTitle ?? undefined,
      },
    };
    try {
      this.getPort().postMessage(msg);
    } catch {
      this.inFlightCue = -1;
      this.overlay.setError('Extension rechargée : actualisez la page Netflix.');
    }
  }

  private cancelExplain(): void {
    this.requestId++;
    this.inFlightCue = -1;
  }

  private onExplainEvent(e: ExplainPortEvent): void {
    if (e.id !== this.requestId) return; // fragment d'une requête abandonnée
    switch (e.type) {
      case 'start':
        this.overlay.setProvider(e.provider, e.model);
        break;
      case 'token':
        this.overlay.appendToken(e.text);
        break;
      case 'done': {
        const cueIndex = this.inFlightCue;
        this.inFlightCue = -1;
        this.explanations.set(cueIndex, { text: e.text, provider: e.provider });
        this.overlay.setExplanation(e.text);
        if (this.deckPendingCue === cueIndex) {
          this.deckPendingCue = -1;
          const cue = this.cues?.[cueIndex];
          if (cue && this.episodeId) {
            this.addToDeck(cue, { text: e.text, provider: e.provider }).catch(() => {});
          }
        }
        break;
      }
      case 'error':
        this.inFlightCue = -1;
        this.overlay.setError(e.message);
        break;
    }
  }

  private updateFab(): void {
    const s = this.flow.getState();
    this.fab.hidden = !this.settings.showButton || s.kind === 'idle' || this.overlay.isOpen();
  }
}
