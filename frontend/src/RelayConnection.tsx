import { createPublishingSession } from "./lib/publishingSession";
import CameraPreview from "./CameraPreview";
import ScreenShare from "./ScreenShare";
import { createBroadcastPublication } from "./lib/broadcastPublication";
import type { BroadcastPublication } from "./lib/broadcastPublication";
import { useRef, useEffect, useState } from "react";
import type { RelaySession } from "./lib/moq";
import { connectRelay, TEST_RELAY_URL } from "./lib/moq";

export default function RelayConnection({ streamID }: { streamID: string }) {
  const registrationRef = useRef<ReturnType<typeof createPublishingSession> | null>(null);
  const [publishing, setPublishing] = useState<BroadcastPublication | null>(null);
  const publicationRef = useRef<BroadcastPublication | null>(null);
  const mountedRef = useRef(false);
  const connectionVersion = useRef(0);
  const clientRef = useRef<RelaySession | null>(null);
  const [status, setStatus] = useState("Disconnected");

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const registration = registrationRef.current;
      registrationRef.current = null;
      void registration?.stop().catch(console.error);
      const client = clientRef.current;
      clientRef.current = null;
      void client?.disconnect().catch(console.error);
      publicationRef.current?.stop();
      publicationRef.current = null;
    };
  }, []);

  async function connect() {
    setStatus("Connecting");
    const version = ++connectionVersion.current;
    const registration = createPublishingSession(streamID);
    registrationRef.current = registration;
    let session: RelaySession | null = null;

    try {
      let ended = false;
      const prepared = await registration.prepare();
      if (!mountedRef.current || version !== connectionVersion.current) {
        await registration.stop();
        return;
      }

      session = connectRelay(
        TEST_RELAY_URL,
        () => {
          ended = true;
          if (version !== connectionVersion.current || registrationRef.current !== registration) return;
          clientRef.current = null;
          registrationRef.current = null;
          if (mountedRef.current) {
            setStatus("Connection lost. Connect again to resume sending.");
            setPublishing(null);
          }
          publicationRef.current?.stop();
          publicationRef.current = null;
          void registration.stop(true).catch(console.error);
        },
        prepared.token,
      );

      clientRef.current = session;
      await session.ready;

      if (ended || !mountedRef.current || version !== connectionVersion.current) {
        await session.disconnect();
        await registration.stop();
        return;
      }

      const publication = createBroadcastPublication(session, prepared.namespace, registration, () => {
        if (registrationRef.current === registration) void disconnect();
      });
      publicationRef.current = publication;
      setPublishing(publication);
      setStatus("Connected");
    } catch (error) {
      console.error(error);
      await session?.disconnect().catch(console.error);
      await registration.stop().catch(console.error);
      if (mountedRef.current && version === connectionVersion.current) {
        clientRef.current = null;
        registrationRef.current = null;
        setPublishing(null);
        setStatus("Failed");
      }
    }
  }

  async function disconnect() {
    const version = ++connectionVersion.current;
    setStatus("Disconnecting");
    const session = clientRef.current;
    clientRef.current = null;
    setPublishing(null);
    publicationRef.current?.stop();
    publicationRef.current = null;
    const registration = registrationRef.current;
    registrationRef.current = null;
    // A stalled API request must not keep the sending connection open.
    void registration?.stop().catch((error) => {
      console.error("Could not revoke publishing", error);
    });
    try {
      await session?.disconnect();
    } catch (error) {
      console.error("Could not disconnect Relay", error);
    } finally {
      if (mountedRef.current && version === connectionVersion.current) setStatus("Disconnected");
    }
  }

  return (
    <section className="studio-panel studio-sender" aria-label="Your broadcast">
      <h3>Your broadcast</h3>
      <section>
        <h4>1. Connect</h4>
        <p role="status">{status}</p>
        <div className="studio-actions">
          <button
            className="primary-action"
            type="button"
            disabled={status === "Connecting" || status === "Connected" || status === "Disconnecting"}
            onClick={() => void connect()}
          >
            Connect
          </button>
          <button
            type="button"
            disabled={status !== "Connected"}
            onClick={() => void disconnect()}
          >
            Disconnect my broadcast
          </button>
        </div>
      </section>
      <CameraPreview key={publishing?.namespace ?? "offline"} publishing={publishing} />
      {publishing && <ScreenShare key={publishing.namespace} publishing={publishing} />}
    </section>
  );
}
