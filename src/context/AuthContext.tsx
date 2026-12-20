import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { useQueryClient } from '@tanstack/react-query';
import {
  auth,
  consumeRedirectSignIn,
  hasPendingRedirect,
  logOut,
  signInWithGoogle,
} from '../lib/firebase.ts';

function logAuthEvent(event: string, detail?: string): void {
  try {
    const msg = detail ? `[incident-auth] ${event}: ${detail}` : `[incident-auth] ${event}`;
    console.log(msg);
  } catch {
    // Logging must never break auth.
  }
}
import type { AuthFlowState } from '../lib/authController.ts';
import { api, type WorkspaceProfile } from '../lib/api.ts';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: WorkspaceProfile | null;
  loading: boolean;
  authState: AuthFlowState;
  authError: string | null;
  popupBlocked: boolean;
  wsConnected: boolean;
  signIn: (options?: { forceRedirect?: boolean }) => Promise<boolean>;
  signOutUser: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<WorkspaceProfile | null>(null);
  const [authState, setAuthState] = useState<AuthFlowState>('initializing');
  const [authError, setAuthError] = useState<string | null>(null);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const queryClient = useQueryClient();
  const mountedRef = useRef(true);
  const redirectResolvingRef = useRef(false);
  const redirectConsumedRef = useRef(false);

  const loadWorkspaceProfile = useCallback(async () => {
    try {
      const data = await api.getMe();
      if (!mountedRef.current) return;
      setProfile(data);
      setAuthError(null);
      setPopupBlocked(false);
      setAuthState('authenticated');
    } catch (err) {
      if (!mountedRef.current) return;
      const errMsg = err instanceof Error ? err.message : 'Failed to initialize workspace';
      // Distinguish auth errors from other errors
      if (errMsg.includes('401') || errMsg.includes('Unauthorized')) {
        setAuthState('error');
      } else {
        setAuthState('error');
      }
      setAuthError(errMsg);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    // Handle redirect sign-in results on mobile or popup-blocked fallbacks.
    // onAuthStateChanged is the source of truth for the signed-in user, but
    // getRedirectResult can resolve with no credential and no error on mobile
    // Safari (third-party cookies/storage blocked), which would otherwise leave
    // the user silently on the sign-in screen. Consume it first, surface a clear
    // error for silent failures, then let onAuthStateChanged hydrate the session.
    void (async () => {
      if (redirectConsumedRef.current) return;
      redirectConsumedRef.current = true;

      redirectResolvingRef.current = true;
      logAuthEvent('redirect_consumption_start');
      try {
        const res = await consumeRedirectSignIn();
        if (!mountedRef.current) return;

        // If Firebase already reports a signed-in user, onAuthStateChanged will
        // hydrate the session; do not treat a null redirect result as a failure.
        if (auth.currentUser) {
          redirectResolvingRef.current = false;
          logAuthEvent('current_user_restored');
          return;
        }

        if (res.error) {
          setAuthError(res.error);
          setAuthState('error');
          redirectResolvingRef.current = false;
          logAuthEvent('redirect_consumption_error', res.error);
          return;
        }

        // A null result with no error is NOT automatically proof of cookie
        // failure. consumeRedirectResult already surfaces an error when
        // persistence actually failed, so reaching here means persistence is
        // fine and the redirect handshake simply didn't produce a credential.
        // With the /__/auth/* proxy in place, the handshake should complete via
        // Firebase's handler. Don't mislead the user with a cookie error;
        // leave them on the sign-in screen so they can retry redirect sign-in.
        if (!res.completed) {
          logAuthEvent('redirect_null_result_no_persistence_failure');
          redirectResolvingRef.current = false;
          return;
        }

        logAuthEvent('redirect_consumption_complete');
      } catch {
        if (!mountedRef.current) return;
        redirectResolvingRef.current = false;
        logAuthEvent('redirect_consumption_exception');
      }
      redirectResolvingRef.current = false;
    })();

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!mountedRef.current) return;
      setFirebaseUser(user);
      if (user) {
        redirectResolvingRef.current = false;
        await loadWorkspaceProfile();
      } else if (!redirectResolvingRef.current) {
        // Only treat as unauthenticated once redirect resolution has settled.
        setProfile(null);
        setAuthState((prev) => (prev === 'error' ? 'error' : 'unauthenticated'));
      }
    });

    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, [loadWorkspaceProfile]);

  // Authenticated WebSocket with exponential backoff reconnection, heartbeat, and logout cleanup
  useEffect(() => {
    if (!firebaseUser || !profile || authState !== 'authenticated') {
      setWsConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let active = true;
    let retryAttempt = 0;
    let reconnectTimer: number | null = null;
    let heartbeatTimer: number | null = null;

    const connect = async () => {
      if (!active) return;
      try {
        const { ticket } = await api.createWsTicket();
        if (!active) return;
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(
          `${protocol}//${window.location.host}/ws/incidents?ticket=${encodeURIComponent(ticket)}`,
        );

        ws.onopen = () => {
          if (!active) return;
          retryAttempt = 0;
          setWsConnected(true);
          heartbeatTimer = window.setInterval(() => {
            if (ws?.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          }, 25_000);
        };

        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(String(event.data)) as { type?: string };
            if (payload.type === 'pong' || payload.type === 'connected') return;
          } catch {
            // proceed with safe refresh
          }
          queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          queryClient.invalidateQueries({ queryKey: ['incidents'] });
          queryClient.invalidateQueries({ queryKey: ['memory'] });
        };

        ws.onerror = () => {
          if (active) setWsConnected(false);
        };

        ws.onclose = (ev) => {
          if (heartbeatTimer !== null) {
            window.clearInterval(heartbeatTimer);
            heartbeatTimer = null;
          }
          if (!active) return;
          setWsConnected(false);
          // Do not spin-reconnect on explicit auth/origin rejections
          if (ev.code === 4001 || ev.code === 4003 || ev.code === 4008) {
            return;
          }
          const delay = Math.min(30_000, 1500 * 2 ** retryAttempt);
          retryAttempt += 1;
          reconnectTimer = window.setTimeout(() => void connect(), delay);
        };
      } catch {
        if (active) setWsConnected(false);
      }
    };

    void connect();

    return () => {
      active = false;
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [firebaseUser, profile?.organization.id, authState, queryClient]);

  const signIn = useCallback(async (options?: { forceRedirect?: boolean }): Promise<boolean> => {
    setAuthError(null);
    setPopupBlocked(false);
    setAuthState('authenticating');

    const result = await signInWithGoogle(options);
    if (!mountedRef.current) return false;

    if (result.redirected) {
      return true;
    }

    if (result.ok) {
      // onAuthStateChanged will hydrate profile and transition to 'authenticated'
      return true;
    }

    setPopupBlocked(Boolean(result.popupBlocked));
    if (result.cancelled) {
      setAuthError(result.errorMessage ?? 'Sign-in cancelled.');
      setAuthState('unauthenticated');
    } else {
      setAuthError(result.errorMessage ?? 'Google Sign-In failed.');
      setAuthState('error');
    }
    return false;
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthState('logging_out');
    setAuthError(null);
    setPopupBlocked(false);
    logAuthEvent('signout_started');
    try {
      await logOut();
    } finally {
      if (mountedRef.current) {
        setProfile(null);
        setFirebaseUser(null);
        setWsConnected(false);
        setAuthState('unauthenticated');
      }
      queryClient.clear();
    }
  }, [queryClient]);

  const loading = authState === 'initializing' || authState === 'logging_out';

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        loading,
        authState,
        authError,
        popupBlocked,
        wsConnected,
        signIn,
        signOutUser,
        refreshProfile: loadWorkspaceProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
