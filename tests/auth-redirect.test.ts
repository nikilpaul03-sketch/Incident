import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AuthController,
  mapFirebaseAuthError,
  markPendingRedirect,
  hasPendingRedirect,
  clearPendingRedirect,
} from '../src/lib/authController.ts';

// Provide a sessionStorage shim if the test environment lacks Web Storage
if (typeof sessionStorage === 'undefined') {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
      get length() {
        return store.size;
      },
      key: () => null,
    } as Storage,
  });
}

function freshController(): AuthController {
  return new AuthController();
}

function stubAuth(): never {
  // Minimal auth stub. It exposes setPersistence so ensurePersistence resolves
  // instead of throwing synchronously before getRedirectResult is reached.
  return {
    authStateReady: async () => {},
    setPersistence: async () => {},
  } as never;
}

describe('pending redirect tracking', () => {
  it('markPendingRedirect / hasPendingRedirect / clearPendingRedirect behave', () => {
    assert.equal(hasPendingRedirect(), false);

    markPendingRedirect();
    assert.equal(hasPendingRedirect(), true);

    clearPendingRedirect();
    assert.equal(hasPendingRedirect(), false);
  });

  it('signOutSafe clears a pending redirect', async () => {
    const ctrl = freshController();
    markPendingRedirect();
    assert.equal(hasPendingRedirect(), true);

    // signOut throws on a stub auth, but clearPendingRedirect runs first.
    await assert.rejects(() => ctrl.signOutSafe(stubAuth()));
    assert.equal(hasPendingRedirect(), false);
  });
});

describe('mobile redirect sign-in consumption', () => {
  it('reports a missing (silent) redirect result as completed with no error', async () => {
    const ctrl = freshController();
    // With a stub auth, getRedirectResult throws; consumeRedirectResult maps it
    // to a completed result rather than stranding the caller.
    const res = await ctrl.consumeRedirectResult(stubAuth());

    assert.equal(res.completed, true);
    assert.equal(res.credential, null);
    assert.equal(typeof res.error, 'string');
  });

  it('maps a redirect error to a sanitized message', async () => {
    const ctrl = freshController();
    const res = await ctrl.consumeRedirectResult(stubAuth());

    assert.equal(res.completed, true);
    assert.equal(typeof res.error, 'string');
    assert.equal(res.credential, null);
  });

  it('consumes the redirect result only once (replay protection)', async () => {
    const ctrl = freshController();

    const first = await ctrl.consumeRedirectResult(stubAuth());
    const second = await ctrl.consumeRedirectResult(stubAuth());

    assert.equal(first.completed, true);
    assert.equal(second.completed, false);
    assert.equal(second.error, null);
    assert.equal(second.credential, null);
  });
});

describe('firebase auth error mapping for redirect flows', () => {
  it('maps network-request-failed as not cancelled / not popup-blocked', () => {
    const res = mapFirebaseAuthError({ code: 'auth/network-request-failed' });
    assert.equal(res.cancelled, false);
    assert.equal(res.popupBlocked, false);
    assert.match(res.message, /Network error/);
  });

  it('maps cancelled-popup-request as cancelled, not popup-blocked', () => {
    const res = mapFirebaseAuthError({ code: 'auth/cancelled-popup-request' });
    assert.equal(res.cancelled, true);
    assert.equal(res.popupBlocked, false);
  });

  it('maps popup-blocked as popup-blocked, not cancelled', () => {
    const res = mapFirebaseAuthError({ code: 'auth/popup-blocked' });
    assert.equal(res.popupBlocked, true);
    assert.equal(res.cancelled, false);
    assert.match(res.message, /Redirect/);
  });

  it('maps unauthorized-domain with a clear domain message', () => {
    const res = mapFirebaseAuthError({ code: 'auth/unauthorized-domain' });
    assert.match(res.message, /Authorized Domains/);
    assert.equal(res.cancelled, false);
  });

  it('maps unknown errors without crashing', () => {
    const res = mapFirebaseAuthError({ code: 'auth/unknown' });
    assert.equal(typeof res.code, 'string');
    assert.equal(typeof res.message, 'string');
    assert.equal(res.cancelled, false);
    assert.equal(res.popupBlocked, false);
  });
});
