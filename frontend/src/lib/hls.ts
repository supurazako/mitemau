// Prototype switches for the HLS fallback (#71). Everything is off unless the
// build explicitly enables it, so the normal MoQ path is unchanged by default.
export const HLS_FALLBACK_ENABLED = import.meta.env.VITE_HLS_FALLBACK === "true";
export const HLS_FALLBACK_BASE = (import.meta.env.VITE_HLS_FALLBACK_BASE ?? "").replace(/\/$/, "");
export const WHIP_INGEST_ENABLED = import.meta.env.VITE_WHIP_INGEST === "true";
export const WHIP_BASE = (import.meta.env.VITE_WHIP_BASE ?? "").replace(/\/$/, "");
// The bundle must never carry fixed ingest or TURN secrets. A short-lived
// credential broker issues the WHIP token and TURN REST credentials per attempt.
export const WHIP_TOKEN_URL = import.meta.env.VITE_WHIP_TOKEN_URL ?? "";
export const TURN_CREDENTIALS_URL = import.meta.env.VITE_TURN_CREDENTIALS_URL ?? "";

// Prototype convention: the same participant page slot resolves to
// <base>/<streamID>/<accountID>/index.m3u8. Production should return this from
// the API instead of baking the base at build time.
export function hlsURL(streamID: string, accountID: string) {
  if (!HLS_FALLBACK_ENABLED || !HLS_FALLBACK_BASE) return null;
  return `${HLS_FALLBACK_BASE}/${streamID}/${accountID}/index.m3u8`;
}

export function whipURL(streamID: string, accountID: string) {
  if (!WHIP_INGEST_ENABLED || !WHIP_BASE) return null;
  return `${WHIP_BASE}/${streamID}/${accountID}/whip`;
}

export async function requestWhipCredentials(path: string): Promise<{ token: string; iceServers?: RTCIceServer[] }> {
  if (!WHIP_TOKEN_URL) throw new Error("No short-lived ingest credential endpoint is configured. Production ingest is not available.");
  const response = await fetch(WHIP_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (!response.ok) throw new Error("Could not obtain a short-lived ingest credential.");
  const body = await response.json() as { token?: string };
  if (!body.token) throw new Error("The ingest credential response was invalid.");
  const turn = TURN_CREDENTIALS_URL ? await fetch(TURN_CREDENTIALS_URL, { cache: "no-store" }) : undefined;
  const iceServers = turn && turn.ok ? (await turn.json() as { iceServers?: RTCIceServer[] }).iceServers : undefined;
  return { token: body.token, iceServers };
}

// Switch to HLS only after a hard relay failure or this long without a first
// frame. Short stalls must stay on MoQ.
export const HLS_FIRST_FRAME_TIMEOUT_MS = 8000;
