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

function isMobileOrEmbeddedBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
}

// Check if we're in an environment where popups are likely blocked
function isLikelyPopupBlocked(): boolean {
  // In many corporate/enterprise environments, popups are blocked
  // We detect this by checking if the user agent indicates a controlled environment
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  // Common patterns for blocked environments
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
  private redirectConsumed = false;
  private inFlightSignIn: Promise<AuthActionResult> | null = null;
  private activeAttemptId = 0;

  ensurePersistence(auth: Auth): Promise<void> {
    if (!this.persistencePromise) {
      this.persistencePromise = setPersistence(auth, browserLocalPersistence).catch(() => {
        // Ignore in restricted environments where storage fallback is automatic
      });
    }
    return this.persistencePromise;
  }

  async consumeRedirectResult(auth: Auth): Promise<{
    credential: UserCredential | null;
    error: string | null;
  }> {
    if (this.redirectConsumed) {
      return { credential: null, error: null };
    }
    this.redirectConsumed = true;
    await this.ensurePersistence(auth);
    try {
      const credential = await getRedirectResult(auth);
      return { credential, error: null };
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      return { credential: null, error: mapped.message };
    }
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
        try {
          await signInWithRedirect(auth, provider);
          return { ok: true, redirected: true };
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
    await signOut(auth);
  }
}

export const authController = new AuthController();
