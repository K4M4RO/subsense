import type { SubtitleCandidate, SubtitleQuery } from '../core/types';
import type { FetchLike } from '../llm/provider';
import type { SubtitleSource } from './provider';

const API_BASE = 'https://api.opensubtitles.com/api/v1';
const APP_USER_AGENT = 'Subsense v0.1.0';

interface OsSearchResponse {
  data?: Array<{
    id: string;
    attributes: {
      language?: string;
      download_count?: number;
      release?: string;
      files?: Array<{ file_id: number; file_name?: string }>;
      feature_details?: { title?: string; parent_title?: string; season_number?: number; episode_number?: number };
    };
  }>;
}

/**
 * Client OpenSubtitles REST v1 (https://opensubtitles.stoplight.io).
 * Sans compte utilisateur, le quota de téléchargement est limité (quelques fichiers par jour) :
 * d'où le cache local par épisode.
 */
export class OpenSubtitlesSource implements SubtitleSource {
  private readonly fetchImpl: FetchLike;

  constructor(
    private readonly apiKey: string,
    fetchImpl?: FetchLike,
  ) {
    if (!apiKey) throw new Error('Clé API OpenSubtitles manquante (voir les options), ou importez un .srt local.');
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private headers(): Record<string, string> {
    return {
      'Api-Key': this.apiKey,
      'X-User-Agent': APP_USER_AGENT,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
  }

  async search(q: SubtitleQuery): Promise<SubtitleCandidate[]> {
    // L'API exige des paramètres triés par ordre alphabétique et en minuscules (sinon redirection 301).
    const params: Record<string, string> = {
      languages: q.language.toLowerCase(),
      order_by: 'download_count',
      query: q.query.toLowerCase(),
    };
    if (q.episode !== undefined) params.episode_number = String(q.episode);
    if (q.season !== undefined) params.season_number = String(q.season);
    const search = Object.keys(params)
      .sort()
      .map((k) => `${k}=${encodeURIComponent(params[k]!)}`)
      .join('&');

    const res = await this.fetchImpl(`${API_BASE}/subtitles?${search}`, { headers: this.headers() });
    if (!res.ok) throw new Error(`OpenSubtitles : recherche impossible (HTTP ${res.status}).`);
    const json = (await res.json()) as OsSearchResponse;

    return (json.data ?? [])
      .filter((d) => d.attributes.files?.length)
      .map((d) => {
        const file = d.attributes.files![0]!;
        const f = d.attributes.feature_details;
        const se =
          f?.season_number !== undefined && f?.episode_number !== undefined
            ? ` S${String(f.season_number).padStart(2, '0')}E${String(f.episode_number).padStart(2, '0')}`
            : '';
        return {
          id: d.id,
          fileId: file.file_id,
          fileName: file.file_name ?? d.attributes.release ?? `subtitle-${d.id}.srt`,
          language: d.attributes.language ?? q.language,
          downloadCount: d.attributes.download_count ?? 0,
          release: d.attributes.release ?? '',
          title: f ? `${f.parent_title ?? f.title ?? ''}${se}`.trim() || undefined : undefined,
        };
      });
  }

  async download(candidate: SubtitleCandidate): Promise<string> {
    const res = await this.fetchImpl(`${API_BASE}/download`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ file_id: candidate.fileId, sub_format: 'srt' }),
    });
    if (res.status === 406 || res.status === 429) {
      throw new Error('OpenSubtitles : quota de téléchargement atteint. Réessayez plus tard ou importez un .srt local.');
    }
    if (!res.ok) throw new Error(`OpenSubtitles : téléchargement refusé (HTTP ${res.status}).`);
    const { link } = (await res.json()) as { link?: string };
    if (!link) throw new Error('OpenSubtitles : lien de téléchargement absent.');

    const file = await this.fetchImpl(link);
    if (!file.ok) throw new Error(`OpenSubtitles : fichier indisponible (HTTP ${file.status}).`);
    return file.text();
  }
}
