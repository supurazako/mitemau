// Minimal WHIP publisher for the #71 prototype: send camera + microphone to an
// independent WebRTC ingest (MediaMTX) when the broadcaster's MoQ path is
// unavailable. The existing MoQ publishing code is untouched.
export type WhipSession = {
  stop: () => Promise<void>;
  relayProtocol: () => Promise<string | undefined>;
};

const CONNECT_TIMEOUT_MS = 10000;

function preferH264(peer: RTCPeerConnection) {
  const capabilities = RTCRtpSender.getCapabilities("video");
  if (!capabilities) return;
  const rank = (mime: string) => mime.toLowerCase() === "video/h264" ? 0 : mime.toLowerCase() === "video/av1" ? 1 : 2;
  const preferred = [...capabilities.codecs].sort((a, b) => rank(a.mimeType) - rank(b.mimeType));
  for (const transceiver of peer.getTransceivers()) {
    if (transceiver.sender.track?.kind !== "video") continue;
    try { transceiver.setCodecPreferences(preferred); } catch { /* keep the browser default */ }
  }
}

async function selectedRelayProtocol(peer: RTCPeerConnection) {
  const stats = await peer.getStats();
  let pairId: string | undefined;
  let localId: string | undefined;
  stats.forEach((report: Record<string, unknown>) => {
    if (report.type === "transport" && typeof report.selectedCandidatePairId === "string") pairId = report.selectedCandidatePairId;
  });
  stats.forEach((report: Record<string, unknown>) => {
    if (report.type !== "candidate-pair") return;
    if ((pairId && report.id === pairId) || (!pairId && report.selected && report.nominated)) localId = report.localCandidateId as string;
  });
  let protocol: string | undefined;
  stats.forEach((report: Record<string, unknown>) => {
    if (report.type !== "local-candidate" || report.id !== localId) return;
    protocol = (report.relayProtocol as string | undefined) ?? (report.protocol as string | undefined);
  });
  return protocol;
}

export async function startWhip(stream: MediaStream, url: string, token: string, iceServers?: RTCIceServer[]): Promise<WhipSession> {
  const headers: Record<string, string> = { "Content-Type": "application/sdp" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const peer = new RTCPeerConnection({
    // The TURN fallback applies only to this ingest connection. Without relay
    // credentials the normal host/srflx path is used.
    ...(iceServers?.length ? { iceServers, iceTransportPolicy: "relay" as RTCIceTransportPolicy } : {}),
  });
  for (const track of stream.getTracks()) peer.addTrack(track, stream);
  // MediaMTX converts H.264 to HLS; VP8 cannot be repackaged.
  preferH264(peer);
  let connected = false;
  let failed = "";
  peer.addEventListener("connectionstatechange", () => {
    if (peer.connectionState === "connected") connected = true;
    if (peer.connectionState === "failed") failed = "failed";
  });
  const offer = await peer.createOffer();
  await peer.setLocalDescription(offer);
  await new Promise<void>((resolve) => {
    if (peer.iceGatheringState === "complete") { resolve(); return; }
    const timer = window.setTimeout(resolve, 5000);
    peer.addEventListener("icegatheringstatechange", () => {
      if (peer.iceGatheringState === "complete") { window.clearTimeout(timer); resolve(); }
    });
  });
  const sdp = peer.localDescription?.sdp ?? "";
  const response = await fetch(url, { method: "POST", headers, body: sdp });
  if (!response.ok) {
    peer.close();
    throw new Error(`WebRTC ingest rejected the connection (${response.status})`);
  }
  const resource = response.headers.get("Location");
  const answer = await response.text();
  await peer.setRemoteDescription({ type: "answer", sdp: answer });
  const deadline = Date.now() + CONNECT_TIMEOUT_MS;
  while (!connected && !failed && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!connected) {
    peer.close();
    throw new Error(failed
      ? "The WebRTC ingest could not establish media (ICE failed). Check the TURN path."
      : "The WebRTC ingest did not connect within 10 seconds. Check the TURN path.");
  }
  return {
    async stop() {
      peer.close();
      if (resource) {
        try {
          const target = new URL(resource, url);
          await fetch(target, { method: "DELETE", headers });
        } catch { /* the ingest expires the publication on its own */ }
      }
    },
    relayProtocol: () => selectedRelayProtocol(peer),
  };
}

export function stopStream(stream: MediaStream | undefined) {
  stream?.getTracks().forEach((track) => track.stop());
}
