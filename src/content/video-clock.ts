import { splitPlayerTitle } from '../core/episode-query';

/**
 * Accès en lecture seule à la vidéo Netflix.
 * Autorisé : lire currentTime / paused, appeler pause() et play().
 * Interdit : écrire currentTime (fait planter le lecteur), capturer l'image, toucher au DRM.
 */
export function getVideo(): HTMLVideoElement | null {
  return document.querySelector('video');
}

export function getCurrentTime(): number | null {
  const t = getVideo()?.currentTime;
  return typeof t === 'number' && Number.isFinite(t) ? t : null;
}

/** Lit le titre affiché par le lecteur (visible quand les contrôles sont affichés). */
export function readPlayerTitle(): { show: string | null; episode: string | null; raw: string } {
  const el = document.querySelector('[data-uia="video-title"]');
  if (!el) return { show: null, episode: null, raw: '' };
  const raw = textWithSeparators(el);
  const heading = el.querySelector('h4')?.textContent?.trim();
  if (heading) {
    const rest = raw.startsWith(heading) ? raw.slice(heading.length).trim() : raw;
    return { show: heading, episode: rest || null, raw };
  }
  const { show, episodeLabel } = splitPlayerTitle(raw);
  return { show, episode: episodeLabel, raw };
}

/** Concatène les nœuds texte avec des espaces (textContent les colle : « MentalistS1:É3 »). */
function textWithSeparators(root: Element): string {
  const parts: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent?.trim();
    if (t) parts.push(t);
  }
  return parts.join(' ');
}
