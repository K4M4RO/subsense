import type { EpisodeState } from '../../core/episode-flow';
import type { SubtitleCandidate } from '../../core/types';
import { h } from './dom';

export interface PromptCallbacks {
  /** Validation explicite : seul déclencheur de l'appel API. */
  onDownload(query: string): void;
  onImport(): void;
  onDismiss(permanent: boolean): void;
  onChoose(candidate: SubtitleCandidate): void;
}

const SUCCESS_MS = 3000;

/** Pop-up « Nouvel épisode détecté » (bas droite, ne met pas la vidéo en pause). */
export class ConfirmPrompt {
  private readonly panel: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly dontAsk: HTMLInputElement;
  private inputTouched = false;
  private episodeId: string | null = null;
  private visible = false;
  private successTimer: number | undefined;
  private lastState: EpisodeState = { kind: 'idle' };

  constructor(
    root: ShadowRoot,
    private readonly cb: PromptCallbacks,
    private readonly getLanguage: () => string,
  ) {
    this.panel = h('div', { class: 'panel prompt', attrs: { role: 'dialog', 'aria-label': 'Sous-titres de l’épisode' } });
    this.panel.hidden = true;
    this.input = h('input', {
      attrs: { type: 'text', placeholder: 'Série S01E01', spellcheck: 'false', 'aria-label': 'Recherche de sous-titres' },
      on: { input: () => (this.inputTouched = true) },
    });
    this.dontAsk = h('input', { attrs: { type: 'checkbox' } });
    root.append(this.panel);
  }

  isOpen(): boolean {
    return this.visible;
  }

  /** Pré-remplit la recherche quand le titre devient lisible dans le lecteur (si l'utilisateur n'a rien tapé). */
  suggestQuery(text: string): void {
    if (!text || this.inputTouched || this.input.value === text) return;
    if (this.lastState.kind === 'needs-confirm') this.input.value = text;
  }

  /** Entrée = télécharger, Échap = plus tard. Retourne true si la touche a été traitée. */
  handleKey(e: KeyboardEvent): boolean {
    if (!this.visible) return false;
    const s = this.lastState;
    if (e.key === 'Enter' && (s.kind === 'needs-confirm' || s.kind === 'error')) {
      this.cb.onDownload(this.input.value);
      return true;
    }
    if (e.key === 'Escape') {
      this.cb.onDismiss(this.dontAsk.checked);
      return true;
    }
    return false;
  }

  render(state: EpisodeState, title: string | null): void {
    const prev = this.lastState;
    this.lastState = state;
    window.clearTimeout(this.successTimer);

    if (state.kind !== 'idle' && state.episodeId !== this.episodeId) {
      this.episodeId = state.episodeId;
      this.inputTouched = false;
      this.dontAsk.checked = false;
      this.input.value = '';
    }

    switch (state.kind) {
      case 'needs-confirm':
        if (!this.inputTouched && !this.input.value) this.input.value = state.defaultQuery;
        return this.show(this.askView(state.episodeId, title, null));
      case 'error':
        if (state.lastQuery && !this.inputTouched) this.input.value = state.lastQuery;
        return this.show(this.askView(state.episodeId, title, state.message));
      case 'downloading':
        return this.show(this.downloadingView(state.episodeId, title));
      case 'choosing':
        return this.show(this.choosingView(state.candidates));
      case 'ready':
        // Bibliothèque : confirmation discrète même si la pop-up n'était pas ouverte.
        if (state.source === 'library' && prev.kind !== 'ready') {
          this.show(this.successView(state.cues.length, state.label));
          this.successTimer = window.setTimeout(() => this.hide(), SUCCESS_MS);
          return;
        }
        // Sinon, message de succès seulement si l'utilisateur venait d'agir dans la pop-up (pas sur un cache).
        if (this.visible && state.source !== 'cache' && prev.kind !== 'ready') {
          this.show(this.successView(state.cues.length));
          this.successTimer = window.setTimeout(() => this.hide(), SUCCESS_MS);
          return;
        }
        return this.hide();
      default:
        return this.hide();
    }
  }

  private show(content: HTMLElement[]): void {
    this.panel.replaceChildren(...content);
    this.panel.hidden = false;
    this.visible = true;
  }

  private hide(): void {
    this.panel.hidden = true;
    this.visible = false;
  }

  private header(): HTMLElement {
    return h(
      'div',
      { class: 'prompt-head' },
      h('span', { class: 'dot' }),
      h('span', { class: 'grow', text: 'Nouvel épisode détecté' }),
      h('button', {
        class: 'icon',
        text: '✕',
        title: 'Fermer (Échap)',
        attrs: { 'aria-label': 'Fermer' },
        on: { click: () => this.cb.onDismiss(this.dontAsk.checked) },
      }),
    );
  }

  private episodeInfo(episodeId: string, title: string | null): HTMLElement {
    return h(
      'div',
      {},
      h('div', { class: 'prompt-title', text: title || 'Épisode Netflix' }),
      h('div', { class: 'muted', text: `Netflix ID ${episodeId}` }),
    );
  }

  private queryRow(disabled: boolean): HTMLElement {
    this.input.disabled = disabled;
    return h(
      'label',
      { class: 'query-row' },
      h('span', { class: 'muted', text: 'Recherche' }),
      this.input,
      h('span', { class: 'lang', text: this.getLanguage() }),
    );
  }

  private secondaryRow(): HTMLElement {
    return h(
      'div',
      { class: 'row' },
      h('button', { text: 'Importer un .srt local…', on: { click: () => this.cb.onImport() } }),
      h('button', { text: 'Plus tard', on: { click: () => this.cb.onDismiss(this.dontAsk.checked) } }),
    );
  }

  private dontAskRow(): HTMLElement {
    return h('label', { class: 'check' }, this.dontAsk, 'Ne plus demander pour cet épisode');
  }

  private askView(episodeId: string, title: string | null, error: string | null): HTMLElement[] {
    return [
      this.header(),
      this.episodeInfo(episodeId, title),
      error
        ? h('div', { class: 'status-err', text: error })
        : h('div', { text: 'Aucun sous-titre .srt associé.' }),
      this.queryRow(false),
      h('button', {
        class: 'primary',
        text: error ? 'Réessayer' : 'Télécharger via OpenSubtitles',
        on: { click: () => this.cb.onDownload(this.input.value) },
      }),
      this.secondaryRow(),
      this.dontAskRow(),
    ];
  }

  private downloadingView(episodeId: string, title: string | null): HTMLElement[] {
    const btn = h('button', { class: 'primary' }, h('span', { class: 'spinner', text: '⟳' }), ' Recherche…');
    btn.disabled = true;
    return [this.header(), this.episodeInfo(episodeId, title), this.queryRow(true), btn];
  }

  private choosingView(candidates: SubtitleCandidate[]): HTMLElement[] {
    return [
      this.header(),
      h('div', { text: 'Plusieurs sous-titres trouvés — choisissez :' }),
      h(
        'div',
        { class: 'candidates' },
        ...candidates.map((c) =>
          h(
            'button',
            { on: { click: () => this.cb.onChoose(c) } },
            h('span', { class: 'name', text: c.fileName }),
            h('span', {
              class: 'muted',
              text: `${c.language.toUpperCase()} · ${c.downloadCount.toLocaleString('fr-FR')} téléchargements${c.title ? ` · ${c.title}` : ''}`,
            }),
          ),
        ),
      ),
      this.secondaryRow(),
    ];
  }

  private successView(count: number, libraryLabel?: string): HTMLElement[] {
    return [
      h(
        'div',
        { class: 'status-ok' },
        libraryLabel
          ? `✓ ${libraryLabel} chargé depuis la bibliothèque (${count.toLocaleString('fr-FR')} répliques)`
          : `✓ ${count.toLocaleString('fr-FR')} répliques chargées · mises en cache`,
      ),
      h('div', { class: 'muted', text: 'Appuyez sur Alt+E pour expliquer la réplique en cours.' }),
    ];
  }
}
