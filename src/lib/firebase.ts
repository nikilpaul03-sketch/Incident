import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  authController,
  type AuthActionResult,
  type RedirectResult,
  clearPendingRedirect,
  hasPendingRedirect,
  markPendingRedirect,
} from './authController.ts';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = (options?: { forceRedirect?: boolean }): Promise<AuthActionResult> =>
  authController.signInWithGoogle(auth, googleAuthProvider, options);

export const consumeRedirectSignIn = (): Promise<RedirectResult> =>
  authController.consumeRedirectResult(auth);
export const logOut = () => authController.signOutSafe(auth);

export { clearPendingRedirect, hasPendingRedirect, markPendingRedirect };

export async function getAuthToken(forceRefresh = false): Promise<string> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in.');
  }
  try {
    return user.getIdToken(forceRefresh);
  } catch (err) {
    // Provide detailed error codes for debugging
    const errMsg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to acquire ID token: ${errMsg}`);
  }
}

export async function authFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  let token = await getAuthToken(false);
  const send = (bearer: string) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${bearer}`);
    if (typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(input, { ...init, headers });
  };

  let response = await send(token);

  // Refresh expired ID token once on 401 before failing
  if (response.status === 401 && auth.currentUser) {
    try {
      token = await getAuthToken(true);
      response = await send(token);
    } catch {
      // Fall through to normal error handling
    }
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = (await response.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // ignore non-json body
    }
    throw new Error(message);
  }
  return response;
}
