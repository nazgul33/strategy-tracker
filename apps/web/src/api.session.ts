// The sign-in token (kept in sessionStorage) and what an expired session does to it. Imported by `api.call.ts`, so it imports nothing
// from the API clients.

let memoryToken: string | null = null;

export function setToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) sessionStorage.setItem('st_token', token);
    else sessionStorage.removeItem('st_token');
  } catch {
    /* private mode */
  }
}

export function getToken(): string | null {
  if (memoryToken !== null) return memoryToken;
  try {
    memoryToken = sessionStorage.getItem('st_token');
  } catch {
    /* ignore */
  }
  return memoryToken;
}

/** An expired or revoked session: drop the token and send the operator to the login page. Repeating it changes nothing. */
export function expireSession(): void {
  setToken(null);
  if (typeof window !== 'undefined' && window.location.hash !== '#/login') window.location.hash = '#/login';
}
