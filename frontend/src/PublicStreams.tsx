import ReportUser from "./ReportUser";
import LiveComments from "./LiveComments";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import CameraViewer from "./CameraViewer";
import { AppLink } from "./AppLink";
import ShareButton from "./ShareButton";
import HlsFallback from "./HlsFallback";
import { hlsURL } from "./lib/hls";
import { pollVisible } from "./lib/polling";
import { shortcutBlocked } from "./lib/shortcuts";
import { publicWatchURL } from "./lib/share";
import { useViewer } from "./lib/viewer";

type PublicStream = { id: string; creatorId: string; title: string };
type LiveListing = PublicStream & { watchAccountId: string | null };
type Participant = { accountId: string; namespace: string | null; publishingState: "stopped" | "publishing" | "disconnected"; screenActive: boolean };
type StreamDetail = { stream: PublicStream; participants: Participant[] };
type UserStream = { accountId: string; displayId?: string; displayName?: string; stream: PublicStream | null };

function usePublicResource<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lastJSON = useRef<string | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      try {
        const response = await fetch(path, { signal: controller.signal, credentials: "omit" });
        if (response.status === 404) {
          if (!controller.signal.aborted) {
            lastJSON.current = undefined;
            setData(undefined);
            setUnavailable(true);
            setError("");
          }
          return;
        }
        if (!response.ok) throw new Error("Could not load streaming information.");
        const result: T = await response.json();
        if (!controller.signal.aborted) {
          const serialized = JSON.stringify(result);
          if (serialized !== lastJSON.current) {
            lastJSON.current = serialized;
            setData(result);
          }
          setUnavailable(false);
          setError("");
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
        refreshing = false;
      }
    }
    void refresh();
    const stop = pollVisible(() => void refresh(), 2000);
    return () => {
      controller.abort();
      stop();
    };
  }, [path, attempt]);

  return {
    data, error, loading, unavailable,
    reload() {
      setLoading(true);
      setAttempt((value) => value + 1);
    },
  };
}

function LoadError({ message, reload }: { message: string; reload: () => void }) {
  if (!message) return null;
  return <div role="alert"><p>{message}</p><button onClick={reload}>Try again</button></div>;
}

function LiveListSkeleton() {
  return <div className="live-grid" aria-hidden="true">
    {[0, 1, 2].map((item) => <article className="live-card skeleton-card" key={item}>
      <div className="skeleton skeleton-thumbnail" />
      <div className="skeleton skeleton-line skeleton-line-title" />
      <div className="skeleton skeleton-line skeleton-line-meta" />
    </article>)}
  </div>;
}

function WatchSkeleton() {
  return <div className="watch-layout watch-skeleton" aria-hidden="true">
    <div className="watch-media">
      <div className="skeleton skeleton-player" />
      <div className="skeleton skeleton-line skeleton-line-title" />
      <div className="skeleton skeleton-line skeleton-line-meta" />
    </div>
    <div className="skeleton skeleton-chat" />
  </div>;
}

export function LiveList() {
  const resource = usePublicResource<LiveListing[]>("/api/public/streams");
  return <main className="public-page">
    <header className="page-heading">
      <h1>Live streams</h1>
    </header>
    {resource.loading && !resource.data && <>
      <p className="sr-only" role="status">Loading live streams…</p>
      <LiveListSkeleton />
    </>}
    <LoadError message={resource.error || (resource.unavailable ? "Live streams are unavailable." : "")} reload={resource.reload} />
    {!resource.error && resource.data?.length === 0 &&
      <p className="public-notice" role="status">No streams are live right now.</p>}
    <div className="live-grid">
      {resource.data?.map((stream) => {
        const preview = <>
          <div className="default-thumbnail">
            <span aria-hidden="true">Mitemau</span>
            <span className="live-badge">Live</span>
          </div>
          <h2>{stream.title}</h2>
        </>;
        return <article className="live-card" key={stream.id}>
          {stream.watchAccountId
            ? <AppLink className="live-card-link" href={`/${stream.watchAccountId}`}>{preview}</AppLink>
            : <div>{preview}<p className="stream-unavailable" role="status">No participants are available.</p></div>}
          <AppLink className="user-link" href={`/${stream.creatorId}`}>Creator {stream.creatorId.slice(0, 12)}</AppLink>
        </article>;
      })}
    </div>
  </main>;
}

function StreamPlayback({ stream, accountID, profileName }: { stream: PublicStream; accountID: string; profileName: string }) {
  const resource = usePublicResource<StreamDetail>(`/api/public/streams/${stream.id}`);
  const viewer = useViewer();
  const [theater, setTheater] = useState(false);
  const [chatOpen, setChatOpen] = useState(true);
  const title = resource.data?.stream.title ?? stream.title;
  useEffect(() => {
    document.body.classList.toggle("mitemau-theater", theater);
    return () => document.body.classList.remove("mitemau-theater");
  }, [theater]);
  // Option/Alt+T mirrors the Theater button. Use event.code because macOS
  // Option+T does not necessarily produce the "t" key value.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return;
      if (event.code !== "KeyT" || shortcutBlocked(event.target)) return;
      event.preventDefault();
      setTheater(value => !value);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  return <div className="public-watch" data-stream-id={stream.id}>
    {resource.loading && !resource.data && <>
      <p className="sr-only" role="status">Loading stream…</p>
      <WatchSkeleton />
    </>}
    <LoadError message={resource.error} reload={resource.reload} />
    {resource.unavailable && <div className="public-notice">
      <p role="status">This stream is unavailable or has ended.</p>
      <AppLink href="/">Browse live streams</AppLink>
    </div>}
    {resource.data && <div className={chatOpen ? "watch-layout" : "watch-layout chat-closed"}>
      <button type="button" className="chat-toggle" aria-label={chatOpen ? "Hide chat" : "Show chat"}
        aria-expanded={chatOpen} onClick={() => setChatOpen((open) => !open)}>
        <span className="chat-toggle-label" aria-hidden="true">{chatOpen ? "Collapse" : "Expand"}</span>
        {chatOpen ? <PanelRightClose aria-hidden="true" /> : <PanelRightOpen aria-hidden="true" />}
      </button>
      <div className="watch-media stream-media">
        {resource.data.participants.length === 0 && <p className="public-notice" role="status">No participants are available.</p>}
        {resource.data.participants.map((participant) => {
          const hls = hlsURL(stream.id, participant.accountId);
          return <section className="participant" key={participant.accountId}>
            {participant.namespace
              ? <CameraViewer key={participant.namespace} initialNamespace={participant.namespace} screenAvailable={participant.screenActive === true} variant="public" theater={theater} onToggleTheater={() => setTheater((value) => !value)} hlsUrl={hls ?? undefined} />
              : hls
                ? <div className="stream-player public-player"><HlsFallback src={hls} onRetryMoq={() => resource.reload()} /></div>
                : <div className="stream-player public-player">
                  <div className="video-stage public-player-fallback">
                    <div className="player-fallback-content">
                      <span className="player-fallback-brand" aria-hidden="true">Mitemau</span>
                      <p role="status">{participant.publishingState === "disconnected" ? "Connection lost. Waiting for the participant to reconnect." : "Not sharing"}</p>
                    </div>
                  </div>
                </div>}
          </section>;
        })}
        <header className="stream-info">
          <div className="stream-heading">
            <div className="stream-heading-main">
              {!resource.unavailable && <span className="live-badge">Live</span>}
              <h1 className="stream-title">{title}</h1>
            </div>
            <ShareButton url={publicWatchURL(window.location)} />
          </div>
          <p className="streamer"><AppLink href={`/${accountID}`}>{profileName}</AppLink></p>
          {viewer.signedIn && viewer.canBroadcast && viewer.accountId !== accountID &&
            <AppLink href={`/broadcasting/invitations/${accountID}`}>Invite to a stream</AppLink>}
          <details className="stream-details">
            <summary>Details</summary>
            <ul>
              {resource.data.participants.map((participant) => <li key={participant.accountId}>
                <AppLink href={`/${participant.accountId}`}>Participant {participant.accountId.slice(0, 12)}</AppLink>
                {" · "}{participant.publishingState === "disconnected" ? "Connection lost" : participant.namespace ? "Sharing" : "Not sharing"}
              </li>)}
            </ul>
          </details>
          <ReportUser targetId={accountID} streamId={stream.id} streamTitle={stream.title} />
        </header>
      </div>
      <LiveComments streamID={stream.id} variant="public" />
    </div>}
  </div>;
}

export function UserPage({ accountID }: { accountID: string }) {
  const viewer = useViewer();
  const resource = usePublicResource<UserStream>(`/api/public/${accountID.length === 64 ? "users" : "profiles"}/${accountID}`);
  const profile = resource.data;
  const profileName = profile?.displayName || profile?.displayId || "User";
  return <main className="public-page public-user-page">
    {!profile?.stream && (resource.loading && !resource.data
      ? <h1 className="skeleton skeleton-heading" aria-hidden="true" />
      : <h1>{profileName}</h1>)}
    {profile?.displayId && !profile?.stream && <p>@{profile.displayId}</p>}
    {resource.loading && !resource.data && <>
      <p className="sr-only" role="status">Loading user stream…</p>
      <WatchSkeleton />
    </>}
    <LoadError message={resource.error} reload={resource.reload} />
    {resource.unavailable && <p role="status">User not found.</p>}
    {resource.data?.stream
      ? <StreamPlayback key={resource.data.stream.id} stream={resource.data.stream} accountID={resource.data.accountId} profileName={profileName} />
      : resource.data && <div className="public-notice">
        <p role="status">Offline</p>
        <AppLink href="/">Browse live streams</AppLink>
        {viewer.signedIn && viewer.canBroadcast && viewer.accountId !== resource.data.accountId &&
          <AppLink href={`/broadcasting/invitations/${resource.data.accountId}`}>Invite to a stream</AppLink>}
        <ReportUser targetId={resource.data.accountId} />
      </div>}
  </main>;
}
