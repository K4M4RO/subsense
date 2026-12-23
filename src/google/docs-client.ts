import type { DocsDocument, DocsRequest } from '../core/gdoc-model';
import type { FetchLike } from '../llm/provider';

const DOCS_API = 'https://docs.googleapis.com/v1/documents';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';

export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GoogleApiError';
  }
}

export interface TokenSource {
  get(): Promise<string>;
  /** Appelé sur un 401 : oublie le jeton pour en redemander un. */
  invalidate(): Promise<void>;
}

/** Client minimal des API Google Docs / Drive (uniquement ce dont la synchro a besoin). */
export class GoogleDocsClient {
  constructor(
    private readonly tokens: TokenSource,
    private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init),
  ) {}

  private async call<T>(url: string, init: RequestInit = {}, retried = false): Promise<T> {
    const token = await this.tokens.get();
    const res = await this.fetchImpl(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    });
    if (res.status === 401 && !retried) {
      await this.tokens.invalidate();
      return this.call<T>(url, init, true);
    }
    if (!res.ok) throw new GoogleApiError(res.status, `Google ${res.status} — ${await errorDetail(res)}`);
    return (await res.json()) as T;
  }

  create(title: string): Promise<DocsDocument> {
    return this.call<DocsDocument>(DOCS_API, { method: 'POST', body: JSON.stringify({ title }) });
  }

  get(documentId: string): Promise<DocsDocument> {
    return this.call<DocsDocument>(`${DOCS_API}/${encodeURIComponent(documentId)}`);
  }

  async batchUpdate(documentId: string, requests: DocsRequest[]): Promise<void> {
    if (requests.length === 0) return;
    await this.call(`${DOCS_API}/${encodeURIComponent(documentId)}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests }),
    });
  }

  /** false si le fichier a été supprimé, mis à la corbeille ou n'est plus accessible. */
  async isAvailable(documentId: string): Promise<boolean> {
    try {
      const file = await this.call<{ trashed?: boolean }>(
        `${DRIVE_API}/${encodeURIComponent(documentId)}?fields=id,trashed`,
      );
      return !file.trashed;
    } catch (err) {
      if (err instanceof GoogleApiError && err.status === 404) return false;
      throw err;
    }
  }
}

export function docUrl(documentId: string): string {
  return `https://docs.google.com/document/d/${documentId}/edit`;
}

async function errorDetail(res: Response): Promise<string> {
  try {
    const body = await res.text();
    try {
      const json = JSON.parse(body) as { error?: { message?: string } };
      if (json.error?.message) return json.error.message.slice(0, 200);
    } catch {
      /* pas du JSON */
    }
    return body.slice(0, 200) || res.statusText;
  } catch {
    return res.statusText;
  }
}
