import { ContentApp } from './app';

// Injecté sur tout netflix.com (SPA : on peut arriver sur /watch/ sans rechargement),
// mais n'agit que sur /watch/<id> via EpisodeWatcher.
if (location.hostname === 'www.netflix.com' && window.top === window) {
  void new ContentApp().start();
}
