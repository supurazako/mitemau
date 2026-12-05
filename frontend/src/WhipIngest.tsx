import { useEffect, useRef, useState } from "react";
import { startWhip, stopStream } from "./lib/whip";
import type { WhipSession } from "./lib/whip";
import { hlsURL, requestWhipCredentials, whipURL } from "./lib/hls";
import { WHIP_TOKEN_URL } from "./lib/hls";

// Prototype broadcaster-side fallback: publish camera + microphone over WHIP to
// an independent ingest when MoQ is unavailable. Never started automatically.
export default function WhipIngest({ streamID, accountID }: { streamID: string; accountID: string }) {
  const [status, setStatus] = useState<"idle" | "starting" | "sending" | "failed">("idle");
  const [detail, setDetail] = useState("");
  const [relay, setRelay] = useState("");
  const session = useRef<WhipSession | null>(null);
  const media = useRef<MediaStream | undefined>(undefined);
  const url = whipURL(streamID, accountID);
  const viewerHls = hlsURL(streamID, accountID);
  const credentialed = !!url && !!WHIP_TOKEN_URL;

  useEffect(() => () => {
    void session.current?.stop();
    stopStream(media.current);
  }, []);

  if (!url) return null;
  const target = url;

  async function start() {
    setStatus("starting");
    setDetail("");
    setRelay("");
    try {
      const credentials = await requestWhipCredentials(target);
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 }, audio: true });
      media.current = stream;
      session.current = await startWhip(stream, target, credentials.token, credentials.iceServers);
      setStatus("sending");
      setDetail("Sending camera and microphone over WebRTC.");
      const protocol = await session.current.relayProtocol().catch(() => undefined);
      if (protocol) setRelay(`Media relay: TURN over ${protocol.toUpperCase()}`);
    } catch (cause) {
      session.current = null;
      stopStream(media.current);
      media.current = undefined;
      setStatus("failed");
      setDetail(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function stop() {
    await session.current?.stop();
    session.current = null;
    stopStream(media.current);
    media.current = undefined;
    setRelay("");
    setStatus("idle");
    setDetail("Stopped");
  }

  return (
    <section className="studio-panel whip-ingest" aria-label="WebRTC fallback ingest">
      <h3>WebRTC fallback ingest (prototype)</h3>
      <p role="status">
        {status === "idle" ? "Not sending over WebRTC"
          : status === "starting" ? "Connecting the WebRTC ingest"
          : status === "sending" ? "Sending camera and microphone over WebRTC"
          : "WebRTC ingest failed"}
      </p>
      {detail && <p>{detail}</p>}
      {relay && <p className="whip-relay" role="status">{relay}</p>}
      {!credentialed && <p role="alert">No short-lived ingest credential endpoint is configured, so this build cannot start a production ingest connection.</p>}
      {viewerHls && <p className="whip-hls-url">Viewers reach it through HLS: <code>{viewerHls}</code></p>}
      <div className="studio-actions">
        {status !== "starting" && status !== "sending" &&
          <button type="button" className="primary-action" disabled={!credentialed} onClick={() => void start()}>Start WebRTC ingest</button>}
        {(status === "starting" || status === "sending") &&
          <button type="button" disabled={status === "starting"} onClick={() => void stop()}>Stop WebRTC ingest</button>}
      </div>
      {status === "failed" && <p role="alert">The MoQ path is unchanged; only the WebRTC fallback failed to start.</p>}
    </section>
  );
}
