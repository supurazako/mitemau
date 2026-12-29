import LiveComments from "./LiveComments";
import { RadioTower } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import SharedStreamViewer from "./SharedStreamViewer";
import StreamInvitations from "./StreamInvitations";
import RelayConnection from "./RelayConnection";
import type { StudioDeviceStatus } from "./RelayConnection";
import StudioLiveStatus from "./StudioLiveStatus";
import StudioMenu from "./StudioMenu";
import CameraPreview from "./CameraPreview";
import CopyLink from "./CopyLink";
import ScreenSharePreview from "./ScreenSharePreview";
import WhipIngest from "./WhipIngest";
import { WHIP_INGEST_ENABLED } from "./lib/hls";
import { pollVisible } from "./lib/polling";
import { participantWatchURL } from "./lib/share";
import { useViewer } from "./lib/viewer";

type Stream = { id: string; creatorId: string; publisherId: string; title: string; state: "ready" | "live" | "ended"; startedAt?: string; endReason?: string };

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Stream request failed.");
  return result;
}

const mobileQuery = "(max-width: 40rem)";

function useMobileStudio(invitationsPage: boolean) {
  const [mobile, setMobile] = useState(() => window.matchMedia(mobileQuery).matches);
  useEffect(() => {
    const query = window.matchMedia(mobileQuery);
    const update = () => setMobile(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return mobile && !invitationsPage;
}

export default function StreamManager({ invitationsPage, invitee }: { invitationsPage: boolean; invitee?: string }) {
  const viewer = useViewer();
  const mobileStudio = useMobileStudio(invitationsPage);
  const [sourcesTarget, setSourcesTarget] = useState<HTMLDivElement | null>(null);
  const [access, setAccess] = useState<{ status: string; reason?: string | null }>();
  const canPublish = access?.status === "approved";
  const suspended = access?.status === "suspended";
  const [streams, setStreams] = useState<Stream[]>([]);
  const [device, setDevice] = useState<StudioDeviceStatus>();
  const [draftTitle, setDraftTitle] = useState<string | null>(null);
  // The account stream list is ordered newest first.
  const previousTitle = streams.find((stream) =>
    stream.state === "ended" && stream.creatorId === stream.publisherId
  )?.title;
  const title = draftTitle ?? previousTitle ?? "";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ id: string; title: string } | null>(null);
  const working = useRef(false);
  const generation = useRef(0);
  const current = streams.find((stream) => stream.state === "live")
    ?? streams.find((stream) => stream.state === "ready");
  const endNotice = !current ? streams.find((stream) => stream.state === "ended")?.endReason : undefined;
  const isCreator = current && current.creatorId === current.publisherId;
  const currentDevice = device?.streamId === current?.id ? device : undefined;
  const live = current?.state === "live";
  const readyToStart = !!current && current.state === "ready" && !!isCreator;
  const canPreview = canPublish && !suspended && (!current || live || readyToStart);
  const deviceNotice = currentDevice?.status === "Connected" ? currentDevice.sending ? "" : "Device connected · Start the camera to send"
    : currentDevice?.status === "Connecting" ? "Device connecting…"
    : currentDevice?.status === "Disconnecting" ? "Device disconnecting…"
    : currentDevice?.status === "Failed" ? "Connection failed · Not sending"
    : "Device disconnected · Not sending";

  useEffect(() => {
    let active = true;
    let refreshing = false;
    const refresh = async () => {
      if (working.current || refreshing) return;
      refreshing = true;
      const version = generation.current;
      try {
        const [result, permission] = await Promise.all([request<Stream[]>("/api/account/streams"), request<{ status: string; reason?: string | null }>("/api/account/broadcaster")]);
        if (active && version === generation.current) { setStreams(result); setAccess(permission); }
      } catch (cause) {
        if (active && version === generation.current) setError(String(cause));
      } finally {
        refreshing = false;
      }
    };
    void refresh();
    const stop = pollVisible(() => void refresh(), 2000);
    return () => { active = false; stop(); };
  }, []);

  async function action(operation: "create" | "start" | "end" | "leave") {
    if (working.current) return;
    working.current = true;
    generation.current++;
    setBusy(true);
    setError("");
    try {
      let updated: Stream;
      if (operation === "create") {
        pending.current ??= { id: crypto.randomUUID().replaceAll("-", ""), title: title.trim() };
        const created = await request<Stream>("/api/streams", pending.current);
        setStreams((items) => [created, ...items.filter((item) => item.id !== created.id)]);
        pending.current = null;
        setDraftTitle(null);
        updated = await request<Stream>(`/api/streams/${created.id}/start`, {});
      } else {
        if (!current) return;
        if (operation === "leave") {
          await request(`/api/streams/${current.id}/leave`, {});
          setStreams((items) => items.filter((item) => item.id !== current.id));
          return;
        }
        updated = await request<Stream>(`/api/streams/${current.id}/${operation}`, {});
      }
      setStreams((items) => [updated, ...items.filter((item) => item.id !== updated.id)]);
    } catch (cause) {
      setError(String(cause));
    } finally {
      generation.current++;
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <>
    <section hidden={invitationsPage || (suspended && !current && !error && !endNotice)}
      className={`stream-studio${mobileStudio ? " studio-mobile-layout" : ""}`}
      aria-labelledby={suspended ? undefined : "stream-studio-heading"}>
      {!suspended && <header className="page-heading">
        <h2 id="stream-studio-heading"><RadioTower aria-hidden="true" className="studio-icon" /> Broadcast studio</h2>
      </header>}
      {access && !canPublish && !suspended &&
        <p role="status">You need broadcaster approval to create a stream or send media.</p>}
      {endNotice && <p role="status">Stream ended by staff: {endNotice}</p>}
      {error && <p role="alert">{error}</p>}
      <section className="studio-current">
        {current && <header className={`studio-panel stream-overview studio-channel-header${live ? " studio-live-header" : ""}`}>
          <div className="stream-overview-head">
            {(!mobileStudio || !canPreview) &&
              <StudioLiveStatus key={current?.id ?? "offline"} live={live} startedAt={current?.startedAt} />}
            {current && <h3>{current.title}</h3>}
            {live && canPublish && deviceNotice && <p className="studio-device-summary" role="status">{deviceNotice}</p>}
          </div>
          {current && !isCreator && <p>Joined as a participant</p>}
          {current?.endReason && <p role="status">Stream ended by staff: {current.endReason}</p>}
          {current && <div className="stream-overview-actions">
            {live && viewer.accountId && <CopyLink url={participantWatchURL(window.location.origin, viewer.accountId)}
              note="Permanent participant page — may be offline later." />}
            {!mobileStudio && live && canPublish && <a className="studio-source-jump" href="#studio-device"
              aria-label="Device & sources">Sources</a>}
            {(!mobileStudio || !isCreator) && <div className="studio-exit">
              {isCreator
                ? <button className="danger-action" disabled={busy} onClick={() => {
                  if (window.confirm("End this stream for everyone? This stream cannot be restarted.")) void action("end");
                }}>End stream for everyone</button>
                : <button disabled={busy} onClick={() => void action("leave")}>Leave stream</button>}
            </div>}
          </div>}
          {mobileStudio && <StudioMenu onSourcesTarget={setSourcesTarget}
            sourcesNotice={!canPreview ? canPublish ? "Start the stream to connect this device." : "Broadcasting permission is unavailable." : undefined}
            canEnd={!!current && !!isCreator} busy={busy} onEnd={() => void action("end")}
            participants={!suspended && current && live
              ? <SharedStreamViewer key={`view-${current.id}`} streamID={current.id} ownAccountID={current.publisherId} />
              : undefined}
            invitations={<StreamInvitations inline canPublish={canPublish}
              hostStream={canPublish && isCreator && live ? current : undefined}
              activeStreamId={live ? current?.id : undefined}
              onChanged={() => { generation.current++; }} />} />}
        </header>}
        {canPublish && !suspended && (!current || readyToStart) && (
          <section className="studio-prepare" aria-labelledby="studio-prepare-heading">
            <header className="studio-prepare-head">
              <h3 id="studio-prepare-heading">Prepare to go live</h3>
            </header>
            <div className="studio-prepare-layout">
              <section className="studio-panel studio-preview-check" aria-labelledby="studio-preview-check-heading">
                <header className="studio-panel-head">
                  <h4 id="studio-preview-check-heading">Preview check</h4>
                </header>
                <div className="studio-preflight">
                  <CameraPreview publishing={null} controlsTarget={mobileStudio ? sourcesTarget : undefined}
                    previewBadge={mobileStudio ? <StudioLiveStatus live={false} /> : undefined} />
                </div>
              </section>
              <div className="studio-prepare-side">
                <section className="studio-panel studio-go-live" aria-labelledby="studio-go-live-heading">
                  <header className="studio-panel-head">
                    <h4 id="studio-go-live-heading">Go live</h4>
                  </header>
                  {!current ? (
                    <form onSubmit={(event) => { event.preventDefault(); void action("create"); }}>
                      <label>Stream title <input value={title} maxLength={200} required disabled={busy}
                        onChange={(event) => { pending.current = null; setDraftTitle(event.target.value); }} /></label>
                      <div className="studio-actions">
                        <button className="primary-action"
                          disabled={busy || !canPublish || !title.trim()}>{busy ? "Starting stream…" : "Go live"}</button>
                      </div>
                    </form>
                  ) : (
                    <button className="primary-action" disabled={busy} onClick={() => void action("start")}>Start stream</button>
                  )}
                </section>
                <ScreenSharePreview />
              </div>
            </div>
          </section>
        )}
          {!suspended && current && live && <div className="studio-live-layout">
            <div className="studio-live-side">
              <LiveComments key={`comments-${current.id}`} streamID={current.id} />
            </div>
            {canPublish && <div className="studio-live-device">
              {WHIP_INGEST_ENABLED && viewer.accountId &&
                <WhipIngest key={`whip-${current.id}`} streamID={current.id} accountID={viewer.accountId} />}
              <RelayConnection key={`publish-${current.id}`} streamID={current.id} autoConnect={!!isCreator} onDeviceStatus={setDevice}
                controlsTarget={mobileStudio ? sourcesTarget : undefined}
                previewBadge={mobileStudio ? <StudioLiveStatus live startedAt={current.startedAt} /> : undefined} />
            </div>}
            {!mobileStudio && <div className="studio-live-participants">
              <SharedStreamViewer key={`view-${current.id}`} streamID={current.id} ownAccountID={current.publisherId} />
            </div>}
          </div>}
      </section>
    </section>
    <section hidden={!invitationsPage} className="stream-studio studio-invitations" aria-labelledby="studio-invitations-heading">
      <header className="page-heading">
        <h2 id="studio-invitations-heading"><RadioTower aria-hidden="true" className="studio-icon" /> Broadcast studio</h2>
      </header>
      {!mobileStudio && <StreamInvitations key={invitee ?? ""} invitee={invitee} canPublish={canPublish}
        hostStream={canPublish && isCreator && current?.state === "live" ? current : undefined}
        activeStreamId={current?.state === "live" ? current.id : undefined}
        onChanged={() => { generation.current++; }} />}
    </section>
    </>
  );
}
