import { notifySessionChange } from "./useSessionActivity";
import { useEffect, useRef, useState } from "react";

type Access = { status: "not_applied" | "pending" | "approved" | "suspended"; reason?: string | null };

export default function BroadcasterApplication() {
  const [access, setAccess] = useState<Access | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const running = useRef(false);
  const generation = useRef(0);

  async function refresh(signal?: AbortSignal) {
    const version = ++generation.current;
    const response = await fetch("/api/account/broadcaster", { signal });
    if (!response.ok) throw new Error("Could not load broadcasting permission.");
    const next: Access = await response.json();
    if (signal?.aborted || version !== generation.current) return;
    setAccess(next);
  }

  useEffect(() => {
    const controller = new AbortController();
    running.current = true;
    void Promise.resolve().then(() => refresh(controller.signal)).catch((cause) => {
      if (!controller.signal.aborted) setError(String(cause));
    }).finally(() => {
      if (!controller.signal.aborted) {
        running.current = false;
        setBusy(false);
      }
    });
    let polling = false;
    const timer = window.setInterval(() => {
      if (running.current || polling) return;
      polling = true;
      void refresh(controller.signal).catch(() => {}).finally(() => { polling = false; });
    }, 2000);
    const invalidate = () => { generation.current++; };
    return () => { controller.abort(); window.clearInterval(timer); invalidate(); };
  }, []);

  async function perform(path?: string) {
    if (running.current) return;
    running.current = true;
    generation.current++;
    setBusy(true);
    setError("");
    try {
      if (path) {
        const response = await fetch(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (!response.ok) throw new Error((await response.json()).error || "Request failed.");
      }
      await refresh();
      notifySessionChange();
    } catch (cause) {
      setError(String(cause));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const showPermission = access?.status !== "approved";
  if (!showPermission && !error) return null;

  return (
    <section>
      {showPermission && <>
        <h2>Broadcasting permission</h2>
        <button disabled={busy} onClick={() => void perform()}>Refresh status</button>
      </>}
      {error && <p role="alert">{error}</p>}
      {access?.status === "not_applied" && (
        <button disabled={busy} onClick={() => void perform("/api/account/broadcaster")}>
          Apply to broadcast
        </button>
      )}
      {access?.status === "pending" && <p role="status">Application pending approval</p>}
      {access?.status === "suspended" && <p role="status">Broadcasting suspended: {access.reason}</p>}
    </section>
  );
}
