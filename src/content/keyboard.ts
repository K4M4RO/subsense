export interface KeyboardHandlers {
  isOverlayOpen(): boolean;
  /** true si l'événement provient de notre Shadow DOM. */
  ownsEvent(e: Event): boolean;
  /** Touches propres à l'UI (Entrée/Échap dans la pop-up). Retourne true si traitée. */
  onUiKey(e: KeyboardEvent): boolean;
  onToggle(): void;
  onPrev(): void;
  onNext(): void;
  onEscape(): void;
}

/** Alt+E (via e.code : sur macOS, Alt+E produit une touche morte « ´ »). */
export function isToggleShortcut(e: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'code'>): boolean {
  return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyE';
}

/**
 * Écoute en phase capture sur window (content script injecté à document_start, donc avant les
 * écouteurs de Netflix). Quand l'overlay est ouvert, ← / → / Échap sont interceptés pour que
 * Netflix ne fasse pas d'avance/retour rapide. Overlay fermé : rien n'est intercepté hormis Alt+E.
 */
export function installKeyboard(h: KeyboardHandlers): () => void {
  const swallowed = new Set<string>();

  const overlayKey = (e: KeyboardEvent): boolean => {
    if (!h.isOverlayOpen() || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
    switch (e.key) {
      case 'ArrowLeft':
        h.onPrev();
        return true;
      case 'ArrowRight':
        h.onNext();
        return true;
      case 'Escape':
        h.onEscape();
        return true;
      default:
        return false;
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (isToggleShortcut(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      swallowed.add(e.code);
      if (!e.repeat) h.onToggle();
      return;
    }
    if (h.ownsEvent(e)) {
      // Frappe dans notre UI : on la traite puis on la cache à Netflix (sinon « espace » ou « f » piloteraient le lecteur).
      if (h.onUiKey(e) || overlayKey(e)) e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (overlayKey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      swallowed.add(e.code);
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (swallowed.delete(e.code) || h.ownsEvent(e)) e.stopImmediatePropagation();
  };

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
  };
}
