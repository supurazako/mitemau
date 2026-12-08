import { createPublishingSession } from "./lib/publishingSession";
import { PlugZap } from "lucide-react";
import CameraPreview from "./CameraPreview";
import ScreenShare from "./ScreenShare";
import { createBroadcastPublication } from "./lib/broadcastPublication";
import type { BroadcastPublication } from "./lib/broadcastPublication";
import { useRef, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import type { RelaySession } from "./lib/moq";
import { connectRelay, TEST_RELAY_URL } from "./lib/moq";

export type StudioDeviceStatus = { streamId: string; status: string; sending: boolean };

export default function RelayConnection({ streamID, autoConnect = false, onDeviceStatus, previewBadge, controlsTarget }: {
  streamID: string;
  autoConnect?: boolean;
  onDeviceStatus: (device: StudioDeviceStatus) => void;
  previewBadge?: ReactNode;
  controlsTarget?: HTMLElement | null;
}) {
  const registrationRef = useRef<ReturnType<typeof createPublishingSession> | null>(null);
  const [publishing, setPublishing] = useState<BroadcastPublication | null>(null);
  const publicationRef = useRef<BroadcastPublication | null>(null);
  const mountedRef = useRef(false);
  const connectionVersion = useRef(0);
  const clientRef = useRef<RelaySession | null>(null);
  const [status, setStatus] = useState("Disconnected");
  const [cameraSending, setCameraSending] = useState(false);
  const [screenSending, setScreenSending] = useState(false);

  useEffect(() => {
    onDeviceStatus({ streamId: streamID, status, sending: cameraSending || screenSending });
  }, [cameraSending, onDeviceStatus, screenSending, status, streamID]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Invalidate an in-flight connect when this panel unmounts.
      // oxlint-disable-next-line react-hooks/exhaustive-deps
      connectionVersion.current++;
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

  // Keep the auto-connect timer pointed at the latest connect closure without
  // re-running it on every render.
  const connectAction = useRef<() => void>(() => {});
  useEffect(() => {
    connectAction.current = () => { void connect(); };
  });
  // The creator's device connects as soon as Go Live mounts this panel. The
  // timer keeps StrictMode's first discarded setup from opening a session.
  useEffect(() => {
    if (!autoConnect) return;
    const timer = window.setTimeout(() => connectAction.current(), 0);
    return () => window.clearTimeout(timer);
  }, [autoConnect]);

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

  const connectionControls = (
      <section id="studio-device" className="sender-connect">
        <h3><PlugZap aria-hidden="true" className="studio-icon" /> This device</h3>
        <p className="sender-connection" role="status">{status}</p>
        {status === "Failed" && <p role="alert">Could not connect this device. Choose Connect to try again.</p>}
        {status === "Disconnected" && <p>Connect to send media. This device is not sending anything.</p>}
        <div className="studio-actions">
          {status !== "Connected" && status !== "Disconnecting" && <button
            className="primary-action"
            type="button"
            disabled={status === "Connecting" || status === "Connected" || status === "Disconnecting"}
            onClick={() => void connect()}
          >
            <PlugZap aria-hidden="true" className="studio-icon" />Connect
          </button>}
          {(status === "Connected" || status === "Disconnecting") && <button
            type="button"
            disabled={status !== "Connected"}
            onClick={() => void disconnect()}
          >
            Disconnect my broadcast
          </button>}
        </div>
      </section>
  );
  const unavailableScreen =
    <section className="source-section studio-screen"><h4>Screen sharing</h4><p>Connect this device to share a screen.</p></section>;

  return (
    <section className="studio-panel studio-sender" aria-label="Your broadcast">
      {controlsTarget ? createPortal(connectionControls, controlsTarget) : connectionControls}
      <div className="sender-sources">
        <CameraPreview key={publishing?.namespace ?? "offline"} publishing={publishing} liveStudio
          onSendingChange={setCameraSending} previewBadge={previewBadge} controlsTarget={controlsTarget} />
        {publishing
          ? <ScreenShare key={publishing.namespace} publishing={publishing} streamID={streamID} onSendingChange={setScreenSending}
              controlsTarget={controlsTarget} />
          : controlsTarget ? createPortal(unavailableScreen, controlsTarget) : unavailableScreen}
      </div>
    </section>
  );
}
