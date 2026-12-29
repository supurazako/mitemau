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

type DeviceState = "Connecting" | "Connected" | "Reconnecting";

export default function RelayConnection({ streamID, onDeviceStatus, previewBadge, controlsTarget }: {
  streamID: string;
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
  const reconnectTimer = useRef<number | undefined>(undefined);
  const reconnectDelay = useRef(1000);
  const [status, setStatus] = useState<DeviceState>("Connecting");
  const [cameraSending, setCameraSending] = useState(false);
  const [screenSending, setScreenSending] = useState(false);

  useEffect(() => {
    onDeviceStatus({ streamId: streamID, status, sending: cameraSending || screenSending });
  }, [cameraSending, onDeviceStatus, screenSending, status, streamID]);

  function clearReconnectTimer() {
    if (reconnectTimer.current === undefined) return;
    window.clearTimeout(reconnectTimer.current);
    reconnectTimer.current = undefined;
  }

  function releaseConnection(disconnected: boolean) {
    const registration = registrationRef.current;
    registrationRef.current = null;
    const client = clientRef.current;
    clientRef.current = null;
    publicationRef.current?.stop();
    publicationRef.current = null;
    if (registration) void registration.stop(disconnected).catch(console.error);
    if (client) void client.disconnect().catch(console.error);
  }

  function teardown() {
    connectionVersion.current++;
    clearReconnectTimer();
    releaseConnection(false);
  }

  function scheduleReconnect() {
    if (!mountedRef.current) return;
    setStatus("Reconnecting");
    if (reconnectTimer.current !== undefined) return;
    const delay = reconnectDelay.current;
    reconnectDelay.current = Math.min(8000, reconnectDelay.current * 2);
    reconnectTimer.current = window.setTimeout(() => {
      reconnectTimer.current = undefined;
      if (mountedRef.current) void connect(true);
    }, delay);
  }

  // Close the current namespace when nothing is publishing, then prepare a
  // fresh session so re-enabling a source starts cleanly.
  function recycleConnection() {
    if (!mountedRef.current) return;
    connectionVersion.current++;
    releaseConnection(false);
    setPublishing(null);
    setStatus("Reconnecting");
    clearReconnectTimer();
    reconnectTimer.current = window.setTimeout(() => {
      reconnectTimer.current = undefined;
      if (mountedRef.current) void connect(true);
    }, 0);
  }

  async function connect(isReconnect: boolean) {
    if (!mountedRef.current) return;
    clearReconnectTimer();
    const version = ++connectionVersion.current;
    releaseConnection(false);
    setPublishing(null);
    setStatus(isReconnect ? "Reconnecting" : "Connecting");

    const registration = createPublishingSession(streamID);
    let preparedGrant = false;
    let session: RelaySession | null = null;

    try {
      const prepared = await registration.prepare();
      preparedGrant = true;
      if (!mountedRef.current || version !== connectionVersion.current) {
        await registration.stop().catch(console.error);
        return;
      }
      registrationRef.current = registration;

      let ended = false;
      session = connectRelay(
        TEST_RELAY_URL,
        () => {
          ended = true;
          if (version !== connectionVersion.current || registrationRef.current !== registration) return;
          clientRef.current = null;
          registrationRef.current = null;
          publicationRef.current?.stop();
          publicationRef.current = null;
          if (mountedRef.current) setPublishing(null);
          void registration.stop(true).catch(console.error);
          scheduleReconnect();
        },
        prepared.token,
      );

      clientRef.current = session;
      await session.ready;

      if (ended || !mountedRef.current || version !== connectionVersion.current) {
        await session.disconnect().catch(console.error);
        await registration.stop().catch(console.error);
        return;
      }

      const publication = createBroadcastPublication(session, prepared.namespace, registration, () => {
        if (registrationRef.current !== registration || !mountedRef.current) return;
        recycleConnection();
      });
      publicationRef.current = publication;
      setPublishing(publication);
      setStatus("Connected");
      reconnectDelay.current = 1000;
    } catch (error) {
      console.error(error);
      await session?.disconnect().catch(console.error);
      if (registrationRef.current === registration) registrationRef.current = null;
      if (clientRef.current === session) clientRef.current = null;
      if (preparedGrant) await registration.stop().catch(console.error);
      if (mountedRef.current && version === connectionVersion.current) {
        setPublishing(null);
        scheduleReconnect();
      }
    }
  }

  // The creator's device connects as soon as Go Live mounts this panel. The
  // timer keeps StrictMode's first discarded setup from opening a session.
  const connectAction = useRef<() => void>(() => {});
  useEffect(() => {
    connectAction.current = () => { void connect(false); };
  });
  useEffect(() => {
    mountedRef.current = true;
    const timer = window.setTimeout(() => connectAction.current(), 0);
    return () => {
      mountedRef.current = false;
      window.clearTimeout(timer);
      teardown();
    };
  }, []);

  const connectionControls = (
    <section id="studio-device" className="sender-connect">
      <h3><PlugZap aria-hidden="true" className="studio-icon" /> This device</h3>
      <p className="sender-connection" role="status">
        {status === "Connected" ? "Connected" : status === "Connecting" ? "Connecting…" : "Reconnecting…"}
      </p>
    </section>
  );
  const unavailableScreen =
    <section className="source-section studio-screen"><h4>Screen sharing</h4><p>Available when this device is connected.</p></section>;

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
