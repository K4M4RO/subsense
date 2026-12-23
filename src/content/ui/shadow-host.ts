import css from './styles.css';

/**
 * Hôte unique en Shadow DOM fermé : styles isolés de Netflix (et inversement).
 * Suit le plein écran : l'hôte est déplacé dans document.fullscreenElement pour rester visible.
 */
export class ShadowHost {
  readonly host: HTMLElement;
  readonly root: ShadowRoot;

  constructor() {
    this.host = document.createElement('subsense-root');
    this.root = this.host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = css;
    this.root.append(style);
    document.addEventListener('fullscreenchange', this.reparent);
  }

  mount(): void {
    this.reparent();
  }

  /** true si l'événement provient de notre interface. */
  owns(event: Event): boolean {
    return event.composedPath().includes(this.host);
  }

  private reparent = (): void => {
    const target = document.fullscreenElement ?? document.documentElement;
    if (this.host.parentNode !== target) target.appendChild(this.host);
  };
}
