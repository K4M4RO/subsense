import { extractEpisodeId } from '../core/episode-query';

/**
 * Surveille l'URL /watch/<episodeId>. Netflix est une SPA : pas de rechargement entre épisodes,
 * donc on combine popstate et un polling léger de location.href.
 */
export class EpisodeWatcher {
  private lastHref = '';
  private lastId: string | null | undefined = undefined;
  private timer: number | undefined;

  constructor(
    private readonly onChange: (episodeId: string | null) => void,
    private readonly intervalMs = 500,
  ) {}

  start(): void {
    this.check();
    this.timer = window.setInterval(() => this.check(), this.intervalMs);
    window.addEventListener('popstate', this.check);
  }

  stop(): void {
    window.clearInterval(this.timer);
    window.removeEventListener('popstate', this.check);
  }

  private check = (): void => {
    const href = location.href;
    if (href === this.lastHref) return;
    this.lastHref = href;
    const id = extractEpisodeId(href);
    if (id === this.lastId) return;
    this.lastId = id;
    this.onChange(id);
  };
}
