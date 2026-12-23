import { formatTimecode } from '../../core/srt-parser';
import type { Cue } from '../../core/types';
import { h } from './dom';
import { renderExplanationHtml } from './format';

export interface OverlayCallbacks {
  onPrev(): void;
  onNext(): void;
  onClose(): void;
  onDeck(): void;
  onRetry(): void;
  onToggleAutoPause(enabled: boolean): void;
}

export interface CueView {
  cue: Cue | null;
  canPrev: boolean;
  canNext: boolean;
  /** false si la réplique affichée n'est pas celle à l'écran (silence au moment d'Alt+E). */
  exact: boolean;
  episodeLabel: string;
  total: number;
}

/** Panneau d'explication (haut droite). */
export class Overlay {
  private readonly panel: HTMLElement;
  private readonly headLabel: HTMLElement;
  private readonly badge: HTMLElement;
  private readonly autoPause: HTMLInputElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly cueText: HTMLElement;
  private readonly cueMeta: HTMLElement;
  private readonly explanation: HTMLElement;
  private readonly deckBtn: HTMLButtonElement;
  private readonly hint: HTMLElement;
  private streamed = '';
  private deckTimer: number | undefined;

  constructor(root: ShadowRoot, cb: OverlayCallbacks) {
    this.headLabel = h('span', { class: 'grow' });
    this.badge = h('span', { class: 'badge' });
    this.badge.hidden = true;
    this.autoPause = h('input', {
      attrs: { type: 'checkbox' },
      on: { change: () => cb.onToggleAutoPause(this.autoPause.checked) },
    });
    this.prevBtn = h('button', {
      text: '‹',
      title: 'Réplique précédente (←)',
      attrs: { 'aria-label': 'Réplique précédente' },
      on: { click: () => cb.onPrev() },
    });
    this.nextBtn = h('button', {
      text: '›',
      title: 'Réplique suivante (→)',
      attrs: { 'aria-label': 'Réplique suivante' },
      on: { click: () => cb.onNext() },
    });
    this.cueText = h('div', { class: 'cue-text', attrs: { 'aria-live': 'polite' } });
    this.cueMeta = h('div', { class: 'cue-meta' });
    this.explanation = h('div', { class: 'explanation', attrs: { 'aria-live': 'polite' } });
    this.deckBtn = h('button', { text: '+ Deck', title: 'Sauvegarder (épisode + timecode)', on: { click: () => cb.onDeck() } });
    this.hint = h('span', { class: 'grow' });
    this.hint.append(kbd('←'), ' ', kbd('→'), ' naviguer · ', kbd('Échap'), ' fermer');

    this.panel = h(
      'div',
      { class: 'panel overlay', attrs: { role: 'dialog', 'aria-label': 'Explication de la réplique' } },
      h(
        'div',
        { class: 'ov-head' },
        this.headLabel,
        h('label', { class: 'toggle', title: 'Pause automatique pendant l’explication' }, this.autoPause, 'pause auto'),
        this.badge,
        h('button', {
          class: 'icon',
          text: '✕',
          title: 'Fermer (Échap)',
          attrs: { 'aria-label': 'Fermer' },
          on: { click: () => cb.onClose() },
        }),
      ),
      h('div', { class: 'cue-row' }, this.prevBtn, this.cueText, this.nextBtn),
      this.cueMeta,
      this.explanation,
      h('div', { class: 'ov-foot' }, this.deckBtn, this.hint),
    );
    this.panel.hidden = true;
    this.explanation.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).dataset.action === 'retry') cb.onRetry();
    });
    root.append(this.panel);
  }

  isOpen(): boolean {
    return !this.panel.hidden;
  }

  show(): void {
    this.panel.hidden = false;
  }

  hide(): void {
    this.panel.hidden = true;
  }

  setAutoPause(enabled: boolean): void {
    this.autoPause.checked = enabled;
  }

  setCue(view: CueView): void {
    this.headLabel.textContent = view.episodeLabel;
    this.prevBtn.disabled = !view.canPrev;
    this.nextBtn.disabled = !view.canNext;
    this.deckBtn.disabled = !view.cue;
    this.deckBtn.textContent = '+ Deck';
    window.clearTimeout(this.deckTimer);
    if (!view.cue) {
      this.cueText.textContent = 'Aucune réplique pour l’instant';
      this.cueMeta.textContent = '';
      this.explanation.replaceChildren(h('p', { class: 'muted', text: 'Utilisez › pour aller à la première réplique.' }));
      this.explanation.classList.remove('loading');
      return;
    }
    this.cueText.textContent = view.cue.text;
    this.cueMeta.textContent =
      `${formatTimecode(view.cue.start)} · ${view.cue.index + 1}/${view.total}` + (view.exact ? '' : ' · dernière réplique prononcée');
  }

  setLoading(): void {
    this.streamed = '';
    this.explanation.replaceChildren();
    this.explanation.classList.add('loading');
  }

  setProvider(provider: string, model: string): void {
    this.badge.textContent = provider;
    this.badge.title = model;
    this.badge.hidden = false;
  }

  appendToken(text: string): void {
    this.streamed += text;
    this.explanation.innerHTML = renderExplanationHtml(this.streamed); // contenu échappé dans renderExplanationHtml
  }

  setExplanation(text: string): void {
    this.explanation.classList.remove('loading');
    this.explanation.innerHTML = renderExplanationHtml(text); // contenu échappé dans renderExplanationHtml
  }

  setError(message: string): void {
    this.explanation.classList.remove('loading');
    this.explanation.replaceChildren(
      h('p', { class: 'status-err', text: message }),
      h('p', {}, h('button', { text: 'Réessayer', attrs: { 'data-action': 'retry' } })),
    );
  }

  flashDeckSaved(): void {
    this.deckBtn.textContent = '✓ Ajouté';
    window.clearTimeout(this.deckTimer);
    this.deckTimer = window.setTimeout(() => (this.deckBtn.textContent = '+ Deck'), 1800);
  }
}

function kbd(label: string): HTMLElement {
  return h('kbd', { text: label });
}
