import { useEffect, useRef, useState } from "react";
import { AppLink } from "./AppLink";
import CameraViewer from "./CameraViewer";
import { pollVisible } from "./lib/polling";

type Participant = { accountId: string; namespace: string | null; publishingState: "stopped" | "publishing" | "disconnected"; screenActive: boolean };

export default function SharedStreamViewer({ streamID, ownAccountID }: {
  streamID: string;
  ownAccountID: string;
}) {
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [error, setError] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const requestedNames = useRef(new Set<string>());

  useEffect(() => {
    for (const participant of participants) {
      const accountId = participant.accountId;
      if (requestedNames.current.has(accountId)) continue;
      requestedNames.current.add(accountId);
      void fetch(`/api/public/users/${accountId}`, { credentials: "omit" })
        .then(async (response) => response.ok ? await response.json() as { displayName?: string; displayId?: string } : null)
        .then((profile) => {
          if (!profile) return;
          const label = profile.displayName || (profile.displayId ? `@${profile.displayId}` : "");
          if (label) setNames((current) => ({ ...current, [accountId]: label }));
        })
        .catch(() => { requestedNames.current.delete(accountId); });
    }
  }, [participants]);

  useEffect(() => {
    const controller = new AbortController();
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      try {
        const response = await fetch(`/api/streams/${streamID}/participants`, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load participants.");
        const next: Participant[] = await response.json();
        if (!controller.signal.aborted) {
          setParticipants(next);
          setError("");
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(String(cause));
      } finally { refreshing = false; }
    }
    void refresh();
    const stop = pollVisible(() => void refresh(), 2000);
    return () => { controller.abort(); stop(); };
  }, [streamID]);

  return (
    <section className="studio-panel">
      <h3>Participants</h3>
      {error && <p role="alert">{error}</p>}
      {participants.map((participant) => (
        <section className="studio-participant" key={participant.accountId}>
          <p>
            <AppLink href={`/${participant.accountId}`}>{names[participant.accountId] ?? participant.accountId.slice(0, 12)}</AppLink>
            {participant.accountId === ownAccountID ? " (you)" : ""}
          </p>
          {!participant.namespace && <p>{participant.publishingState === "disconnected" ? "Connection lost. Waiting for the participant to reconnect." : "Not publishing"}</p>}
          {participant.namespace && participant.accountId !== ownAccountID && (
            <CameraViewer key={participant.namespace} initialNamespace={participant.namespace} screenAvailable={participant.screenActive === true} />
          )}
        </section>
      ))}
    </section>
  );
}
