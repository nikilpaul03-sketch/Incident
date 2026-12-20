import {
  browserLocalPersistence,
  getRedirectResult,
  GoogleAuthProvider,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type UserCredential,
} from 'firebase/auth';

export type AuthFlowState =
  | 'initializing'
  | 'unauthenticated'
  | 'authenticating'
  | 'authenticated'
  | 'logging_out'
  | 'error';

export interface AuthActionResult {
  ok: boolean;
  redirected?: boolean;
  cancelled?: boolean;
  popupBlocked?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Definitive result of consuming a pending redirect sign-in.
 * `completed` is true only when getRedirectResult returned a credential or an error.
 * When it is false with no error, the redirect handshake produced no usable result
 * (common on mobile Safari with third-party cookies/storage blocked) and the user
 * would otherwise be left silently on the sign-in screen.
 */
export interface RedirectResult {
  credential: UserCredential | null;
  error: string | null;
  completed: boolean;
}

const PENDING_REDIRECT_KEY = '__incident_pending_redirect';

/**
 * Safe diagnostic logger for auth lifecycle events. Never logs tokens, IDs, or
 * credentials — only event names and coarse outcomes.
 */
function logAuthEvent(event: string, detail?: string): void {
  try {
    const msg = detail ? `[incident-auth] ${event}: ${detail}` : `[incident-auth] ${event}`;
    console.log(msg);
  } catch {
    // Logging must never break auth.
  }
}

/**
 * Records that a redirect sign-in was started. Persisted in sessionStorage so it
 * survives the redirect navigation back to the app on the same tab, letting us
 * distinguish "returning from Google" from a cold page load.
 */
export function markPendingRedirect(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(PENDING_REDIRECT_KEY, '1');
    logAuthEvent('redirect_initiated');
  } catch {
    // Storage unavailable (e.g. Safari private mode); redirect state cannot survive.
  }
}

export function hasPendingRedirect(): boolean {
  if (typeof sessionStorage === 'undefined') return false;
  try {
    return sessionStorage.getItem(PENDING_REDIRECT_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearPendingRedirect(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(PENDING_REDIRECT_KEY);
  } catch {
    // ignore
  }
}

function isMobileOrEmbeddedBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
}

// Check if we're in an environment where popups are likely blocked
function isLikelyPopupBlocked(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const blockedPatterns = [
    'PhantomJS',
    'HeadlessChrome',
    'Googlebot',
    'bot',
    'spider',
    'crawler',
  ];
  return blockedPatterns.some((pattern) => ua.includes(pattern));
}

export function mapFirebaseAuthError(error: unknown): {
  code: string;
  message: string;
  cancelled: boolean;
  popupBlocked: boolean;
} {
  const errObj = error as { code?: string; message?: string } | null;
  const code = typeof errObj?.code === 'string' ? errObj.code : 'auth/unknown';

  switch (code) {
    case 'auth/cancelled-popup-request':
      return {
        code,
        message: 'A previous sign-in window was still active and was cancelled. Please click Sign In once to continue.',
        cancelled: true,
        popupBlocked: false,
      };
    case 'auth/popup-closed-by-user':
      return {
        code,
        message: 'Google Sign-In was closed before completing. You can try again whenever you are ready.',
        cancelled: true,
        popupBlocked: false,
      };
    case 'auth/popup-blocked':
      return {
        code,
        message: 'Your browser blocked the Google Sign-In popup. Allow popups for this site or use Redirect Sign-In.',
        cancelled: false,
        popupBlocked: true,
      };
    case 'auth/unauthorized-domain':
      return {
        code,
        message: 'This domain is not yet authorized in Firebase Authentication settings. Add the current host under Authorized Domains.',
        cancelled: false,
        popupBlocked: false,
      };
    case 'auth/network-request-failed':
      return {
        code,
        message: 'Network error during authentication. Check your connection and try again.',
        cancelled: false,
        popupBlocked: false,
      };
    case 'auth/user-disabled':
      return {
        code,
        message: 'This account has been disabled. Contact your workspace owner.',
        cancelled: false,
        popupBlocked: false,
      };
    case 'auth/too-many-requests':
      return {
        code,
        message: 'Too many sign-in attempts. Wait a moment and try again.',
        cancelled: false,
        popupBlocked: false,
      };
    default:
      return {
        code,
        message: errObj?.message || 'Google Sign-In failed. Please try again.',
        cancelled: false,
        popupBlocked: false,
      };
  }
}

class AuthController {
  private persistencePromise: Promise<void> | null = null;
  private persistenceFailed = false;
  private redirectConsumed = false;
  private inFlightSignIn: Promise<AuthActionResult> | null = null;
  private activeAttemptId = 0;

  ensurePersistence(auth: Auth): Promise<void> {
    if (!this.persistencePromise) {
      this.persistencePromise = setPersistence(auth, browserLocalPersistence).then(
        () => {},
        () => {
          // Ignore in restricted environments where storage fallback is automatic,
          // but record the failure so we can surface a helpful error instead of
          // silently stranding the user on the sign-in screen.
          this.persistenceFailed = true;
        },
      );
    }
    return this.persistencePromise;
  }

  async consumeRedirectResult(auth: Auth): Promise<RedirectResult> {
    if (this.redirectConsumed) {
      return { credential: null, error: null, completed: false };
    }
    this.redirectConsumed = true;

    // Ensure the auth instance is fully initialized before reading redirect state.
    await auth.authStateReady().catch(() => {
      // authStateReady can throw in restricted environments; proceed anyway.
    });

    await this.ensurePersistence(auth);

    // getRedirectResult can occasionally return null before the redirect
    // handshake is fully processed. Retry once after a short delay so a
    // slow redirect flow is not mistaken for a silent failure.
    let credential: UserCredential | null = null;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        credential = await getRedirectResult(auth);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }

    if (lastErr) {
      const mapped = mapFirebaseAuthError(lastErr);
      clearPendingRedirect();
      logAuthEvent('redirect_error', mapped.code);
      return { credential: null, error: mapped.message, completed: true };
    }

    // A non-null credential means the redirect handshake completed successfully.
    if (credential) {
      clearPendingRedirect();
      logAuthEvent('redirect_completed');
      return { credential, error: null, completed: true };
    }

    // If persistence failed and we got no usable result, surface a clear error
    // instead of silently stranding the user on the sign-in screen.
    if (!credential && this.persistenceFailed) {
      logAuthEvent('redirect_persistence_failed');
      return {
        credential: null,
        error:
          'Sign-in state could not be restored. Your browser may be blocking third-party cookies. Allow cookies or try Redirect Sign-In again.',
        completed: true,
      };
    }

    logAuthEvent('redirect_null_result');
    return { credential, error: null, completed: credential !== null };
  }

  async signInWithGoogle(
    auth: Auth,
    provider: GoogleAuthProvider,
    options?: { forceRedirect?: boolean },
  ): Promise<AuthActionResult> {
    // Mutex lock: prevents concurrent popup calls that trigger auth/cancelled-popup-request
    if (this.inFlightSignIn) {
      return this.inFlightSignIn;
    }

    const attemptId = ++this.activeAttemptId;
    provider.setCustomParameters({ prompt: 'select_account' });

    const run = async (): Promise<AuthActionResult> => {
      await this.ensurePersistence(auth);

      if (attemptId !== this.activeAttemptId) {
        return { ok: false, cancelled: true, errorCode: 'auth/cancelled-by-logout' };
      }

      const useRedirect = options?.forceRedirect || isMobileOrEmbeddedBrowser();
      if (useRedirect) {
        // Record that we are starting a redirect so a returning page load can detect
        // a silent (null, no-error) getRedirectResult outcome instead of stranding
        // the user on the sign-in screen.
        markPendingRedirect();
        try {
          await signInWithRedirect(auth, provider);
          return { ok: true, redirected: true };
        } catch (err) {
          clearPendingRedirect();
          const mapped = mapFirebaseAuthError(err);
          return {
            ok: false,
            cancelled: mapped.cancelled,
            popupBlocked: mapped.popupBlocked,
            errorCode: mapped.code,
            errorMessage: mapped.message,
          };
        }
      }

      try {
        await signInWithPopup(auth, provider);
        return { ok: true };
      } catch (err) {
        const mapped = mapFirebaseAuthError(err);
        return {
          ok: false,
          cancelled: mapped.cancelled,
          popupBlocked: mapped.popupBlocked,
          errorCode: mapped.code,
          errorMessage: mapped.message,
        };
      }
    };

    this.inFlightSignIn = run().finally(() => {
      if (attemptId === this.activeAttemptId) {
        this.inFlightSignIn = null;
      }
    });

    return this.inFlightSignIn;
  }

  isSignInInFlight(): boolean {
    return this.inFlightSignIn !== null;
  }

  async signOutSafe(auth: Auth): Promise<void> {
    // Invalidate any pending sign-in promise so stale completions don't flip state back
    this.activeAttemptId += 1;
    this.inFlightSignIn = null;
    clearPendingRedirect();
    await signOut(auth);
  }
}

export { AuthController };

export const authController = new AuthController();
