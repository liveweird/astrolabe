/* eslint-disable react-refresh/only-export-components */
// -- the auth store helpers (signIn/signOut/useAuthed) live beside the route guards on purpose; a mixed file opts out of fast-refresh, which is fine for this rarely-edited module
import { useSyncExternalStore, type ReactElement } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { getToken, isAdmin, ROLES_KEY, TOKEN_KEY } from "./api/session";

const listeners = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === TOKEN_KEY || e.key === ROLES_KEY || e.key === null) cb();
  };
  window.addEventListener("storage", onStorage);
  listeners.add(cb);
  return () => {
    window.removeEventListener("storage", onStorage);
    listeners.delete(cb);
  };
}

export function notifyAuthChange(): void {
  listeners.forEach((cb) => cb());
}

/** Why the login page opens with a notice: the session ended (sign-out, rejected refresh) or the user changed their password. */
export type SignedOutReason = "sessionEnded" | "passwordChanged";

let pendingSignedOutReason: SignedOutReason | null = null;

export function flagSignedOut(reason: SignedOutReason = "sessionEnded"): void {
  pendingSignedOutReason = reason;
}

/** The pending reason without consuming it (the login page reads it during render). */
export function pendingSignedOut(): SignedOutReason | null {
  return pendingSignedOutReason;
}

export function consumeSignedOut(): boolean {
  const v = pendingSignedOutReason !== null;
  pendingSignedOutReason = null;
  return v;
}

function useAuth(): { token: string | null; isAuthenticated: boolean } {
  const token = useSyncExternalStore(subscribe, getToken, () => null);
  return { token, isAuthenticated: token !== null };
}

/** Subscribe to role updates published by silent refresh and other browser tabs. */
export function useAdmin(): boolean {
  return useSyncExternalStore(subscribe, isAdmin, () => false);
}

type LocationStateWithFrom = { from?: { pathname?: unknown; search?: unknown; hash?: unknown } } | null;

/** Restore a return target only when URL parsing proves it belongs to this app's origin. */
export function internalReturnLocation(state: unknown, trustedLocation = window.location.href): string {
  const from = (state as LocationStateWithFrom)?.from;
  if (typeof from?.pathname !== "string") return "/";
  // React Router hands us root-relative pathnames. Refuse absolute and protocol-relative
  // spellings before parsing, then also reject a leading double slash produced by URL
  // normalization (for example through backslashes or encoded dot segments).
  if (!from.pathname.startsWith("/") || from.pathname.startsWith("//")) return "/";
  const search = typeof from.search === "string" && (from.search === "" || from.search.startsWith("?")) ? from.search : "";
  const hash = typeof from.hash === "string" && (from.hash === "" || from.hash.startsWith("#")) ? from.hash : "";
  try {
    const trustedUrl = new URL(trustedLocation);
    const candidateUrl = new URL(`${from.pathname}${search}${hash}`, trustedUrl);
    if (
      trustedUrl.origin === "null"
      || candidateUrl.origin !== trustedUrl.origin
      || candidateUrl.pathname.startsWith("//")
    ) return "/";
    return `${candidateUrl.pathname}${candidateUrl.search}${candidateUrl.hash}`;
  } catch {
    return "/";
  }
}

export function RequireAuth(): ReactElement {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  return <Outlet />;
}

/** The location state `RequireAdmin` sends along, so Home can say why it opened (`AdminOnlyNotice`). */
export const ADMIN_ONLY_STATE = { adminOnly: true } as const;

/**
 * The ADMIN-only route element (wraps the user-management routes in App.tsx): a regular user is sent
 * home (with a note there, `AdminOnlyNotice`) instead of watching the page 403. UX only — the server's `requireAdmin` is the rule; the pages'
 * queries additionally stay `enabled: isAdmin()` so no request fires for a redirected caller.
 */
export function RequireAdmin(): ReactElement {
  if (!useAdmin()) return <Navigate to="/" replace state={ADMIN_ONLY_STATE} />;
  return <Outlet />;
}

export function RedirectIfAuthed({ children }: { children: ReactElement }): ReactElement {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  if (isAuthenticated) {
    return <Navigate to={internalReturnLocation(location.state)} replace />;
  }
  return children;
}
