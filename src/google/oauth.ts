/**
 * Connexion Google (OAuth 2.0, flux « token ») via chrome.identity.launchWebAuthFlow,
 * compatible Chrome et Edge. Périmètre drive.file : l'extension n'accède qu'aux fichiers
 * qu'elle a créés elle-même, jamais au reste du Drive.
 *
 * Utilisé uniquement par le service worker. Aucun secret client : seul le Client ID (public) est nécessaire.
 */

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_KEY = 'google:token';
/** Marge avant expiration pour ne pas utiliser un jeton sur le point d'expirer. */
const EXPIRY_MARGIN_MS = 60_000;

export interface GoogleToken {
  accessToken: string;
  expiresAt: number;
}

export function buildAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'token',
    redirect_uri: redirectUri,
    scope: DRIVE_FILE_SCOPE,
    state,
    include_granted_scopes: 'true',
  });
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

/** Lit l'URL de retour (#access_token=…&expires_in=…&state=…). Lève une erreur lisible sinon. */
export function parseAuthRedirect(redirectUrl: string, expectedState: string, now: number): GoogleToken {
  const hash = redirectUrl.includes('#') ? redirectUrl.slice(redirectUrl.indexOf('#') + 1) : '';
  const params = new URLSearchParams(hash);
  const error = params.get('error');
  if (error) {
    throw new Error(error === 'access_denied' ? 'Connexion Google refusée.' : `Connexion Google : ${error}`);
  }
  if (params.get('state') !== expectedState) throw new Error('Connexion Google : réponse inattendue (state).');
  const accessToken = params.get('access_token');
  if (!accessToken) throw new Error('Connexion Google : jeton absent de la réponse.');
  const expiresIn = Number(params.get('expires_in') ?? '3600');
  return { accessToken, expiresAt: now + (Number.isFinite(expiresIn) ? expiresIn : 3600) * 1000 };
}

export function isTokenValid(token: GoogleToken | undefined, now: number): token is GoogleToken {
  return !!token && token.expiresAt - EXPIRY_MARGIN_MS > now;
}

// ---------------------------------------------------------------------------
// Partie Chrome (service worker)
// ---------------------------------------------------------------------------

/** Jeton en mémoire de session (effacé à la fermeture du navigateur, jamais écrit sur disque). */
export async function getGoogleToken(clientId: string): Promise<string> {
  const stored = (await chrome.storage.session.get(TOKEN_KEY))[TOKEN_KEY] as GoogleToken | undefined;
  if (isTokenValid(stored, Date.now())) return stored.accessToken;
  if (!clientId) throw new Error('Client ID Google manquant (voir les options, section Google Doc).');

  const state = crypto.randomUUID();
  const url = buildAuthUrl(clientId, chrome.identity.getRedirectURL(), state);
  let redirect: string | undefined;
  try {
    redirect = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Connexion Google interrompue (${msg}).`);
  }
  if (!redirect) throw new Error('Connexion Google annulée.');
  const token = parseAuthRedirect(redirect, state, Date.now());
  await chrome.storage.session.set({ [TOKEN_KEY]: token });
  return token.accessToken;
}

export async function clearGoogleToken(): Promise<void> {
  await chrome.storage.session.remove(TOKEN_KEY);
}
