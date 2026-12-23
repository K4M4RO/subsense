import type { SubtitleCandidate, SubtitleQuery } from '../core/types';

/** Source de sous-titres distante. */
export interface SubtitleSource {
  search(query: SubtitleQuery): Promise<SubtitleCandidate[]>;
  download(candidate: SubtitleCandidate): Promise<string>;
}
