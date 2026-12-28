import { BroadcastPermissionLookup } from "./BroadcastPermissionControl";
import { ForceStreamEndLookup } from "./ForceStreamEnd";
import { CommentPermissionLookup } from "./CommentPermissionControl";
import StaffReports from "./StaffReports";
import ModerationActivity from "./ModerationActivity";
import { useEffect, useRef, useState } from "react";

type Application = { accountId: string; email: string };

export default function StaffPage() {
  const [applications, setApplications] = useState<Application[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);

  async function load(signal?: AbortSignal) {
    const version = ++generation.current;
    try {
      const response = await fetch("/api/staff/broadcasters", { signal, cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "Could not load applications.");
      }
      const pending: Application[] = await response.json();
      if (signal?.aborted || version !== generation.current) return;
      setApplications(pending);
      setLoaded(true);
      setError("");
    } catch (cause) {
      if (signal?.aborted || version !== generation.current) return;
      setLoaded(true);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(controller.signal);
    }, 2000);
    const invalidate = () => { generation.current++; };
    return () => { controller.abort(); window.clearInterval(timer); invalidate(); };
  }, []);

  async function approve(accountId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/staff/broadcasters/${accountId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) throw new Error((await response.json()).error || "Could not approve application.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return <div className="staff-page">
    <section className="studio-panel" aria-labelledby="staff-applications-heading">
      <div className="staff-panel-head">
        <h2 id="staff-applications-heading">Pending applications</h2>
        <button type="button" disabled={busy} onClick={() => void load()}>Refresh applications</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!loaded && <p role="status">Loading applications…</p>}
      {loaded && applications.length === 0 && !error && <p>No pending applications.</p>}
      {applications.length > 0 && <ul>{applications.map((application) => (
        <li key={application.accountId}>
          {application.email}{" "}
          <button type="button" disabled={busy} onClick={() => void approve(application.accountId)}>Approve</button>
        </li>
      ))}</ul>}
    </section>
    <div className="studio-panel"><StaffReports /></div>
    <div className="studio-panel"><CommentPermissionLookup /></div>
    <div className="studio-panel"><BroadcastPermissionLookup /></div>
    <div className="studio-panel"><ForceStreamEndLookup /></div>
    <div className="studio-panel"><ModerationActivity /></div>
  </div>;
}
