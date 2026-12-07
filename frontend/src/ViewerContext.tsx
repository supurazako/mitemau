import { useEffect, useCallback, useState } from "react";
import type { ReactNode } from "react";
import { ViewerContext } from "./lib/viewer";
import type { ViewerAccess } from "./lib/viewer";
import { useSessionActivity } from "./useSessionActivity";
import type { AccountSession } from "./useSessionActivity";

const signedOut: ViewerAccess = {
  ready: true,
  signedIn: false,
  staff: false,
  canBroadcast: false,
};

export function ViewerProvider({ children }: { children: ReactNode }) {
  const [viewer, setViewer] = useState<ViewerAccess>({
    ready: false,
    signedIn: false,
    staff: false,
    canBroadcast: false,
  });
  const [session, setSession] = useState<AccountSession>({ signedIn: false });
  const onSession = useCallback((next: AccountSession) => {
    setSession(next);
    if (!next.signedIn) setViewer(signedOut);
  }, []);
  // Renewal is page-wide, not only on the account page. Viewing and Studio pages
  // keep the session alive while the user is active.
  useSessionActivity(session, viewer.ready && viewer.signedIn, onSession);

  useEffect(() => {
    let active = true;
    let running = false;

    async function load() {
      if (running) return;
      running = true;
      try {
        const sessionResponse = await fetch("/api/session", {
          cache: "no-store",
        });
        if (!sessionResponse.ok) {
          if (active) { setSession({ signedIn: false }); setViewer(signedOut); }
          return;
        }
        const sessionData = await sessionResponse.json();
        if (!sessionData.signedIn) {
          if (active) { setSession({ signedIn: false }); setViewer(signedOut); }
          return;
        }
        if (active) {
          setSession({
            signedIn: true,
            expiresAt: sessionData.expiresAt,
            renewAfterSeconds: sessionData.renewAfterSeconds,
            username: sessionData.username,
            email: sessionData.email,
          });
        }

        const accessResponse = await fetch("/api/account/broadcaster", {
          cache: "no-store",
        });
        if (accessResponse.status === 401) {
          if (active) { setSession({ signedIn: false }); setViewer(signedOut); }
          return;
        }
        const access = accessResponse.ok ? await accessResponse.json() : null;
        if (!active) return;
        setViewer({
          ready: true,
          signedIn: true,
          accountId: access?.accountId,
          broadcastingStatus: access?.status,
          staff: !!access?.staff,
          canBroadcast: access?.status === "approved",
        });
      } catch {
        // Treat an unavailable session as signed out. The server remains
        // authoritative for every action.
        if (active) { setSession({ signedIn: false }); setViewer(signedOut); }
      } finally {
        running = false;
      }
    }

    void load();
    const reload = () => void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("mitemau-session-change", reload);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30_000);

    let channel: BroadcastChannel | undefined;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("mitemau-session");
      channel.onmessage = reload;
    }

    return () => {
      active = false;
      window.removeEventListener("mitemau-session-change", reload);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
      channel?.close();
    };
  }, []);

  return (
    <ViewerContext.Provider value={viewer}>{children}</ViewerContext.Provider>
  );
}
