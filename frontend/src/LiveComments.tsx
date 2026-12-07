import { useReportComposer } from "./lib/useReportComposer";
import { PanelRightClose, Send } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { FullTrackName } from "moqtail";
import { AppLink } from "./AppLink";
import IconButton from "./IconButton";
import { commentDrafts } from "./lib/commentDraft";
import { pollVisible } from "./lib/polling";
import { useViewer } from "./lib/viewer";
import { connectRelay, TEST_RELAY_URL } from "./lib/moq";
import { newerComments, parseCommentSnapshot, untilAborted } from "./lib/comments";
import type { CommentSnapshot } from "./lib/comments";

async function pause(signal: AbortSignal, ms: number) {
  let timer: number | undefined;
  try { await untilAborted(new Promise<void>((resolve) => { timer = window.setTimeout(resolve, ms); }), signal); }
  finally { window.clearTimeout(timer); }
}

export default function LiveComments({ streamID, onCollapse, variant = "studio" }: { streamID: string; onCollapse?: () => void; variant?: "public" | "studio" }) {
  const openReport = useReportComposer();
  const viewer = useViewer();
  const [snapshot, setSnapshot] = useState<CommentSnapshot>();
  const [status, setStatus] = useState("Connecting comments");
  const [ended, setEnded] = useState(false);
  const [body, setBody] = useState(() => commentDrafts.read(streamID));
  const [permissionState, setPermissionState] = useState<"loading" | "signed-out" | { suspension: string | null }>("loading");
  const [posting, setPosting] = useState(false);
  const [postStatus, setPostStatus] = useState("");
  const [canDelete, setCanDelete] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteStatus, setDeleteStatus] = useState("");
  const [detailComment, setDetailComment] = useState<string>();
  const [authorNames, setAuthorNames] = useState<Record<string, string>>({});
  const requestedAuthors = useRef(new Set<string>());
  const detailPrefix = useId();
  const deletion = useRef<AbortController | null>(null);
  const pending = useRef<{ requestId: string; body: string } | null>(null);
  const running = useRef(false);
  const view = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const postRequest = useRef<AbortController | null>(null);
  const characters = Array.from(body.trim()).length;
  const permission = viewer.ready && !viewer.signedIn ? "signed-out" as const : permissionState;
  const suspension = typeof permission === "object" ? permission.suspension : null;

  useEffect(() => {
    for (const { accountId } of snapshot?.comments ?? []) {
      if (requestedAuthors.current.has(accountId)) continue;
      requestedAuthors.current.add(accountId);
      void fetch(`/api/public/users/${accountId}`, { credentials: "omit" })
        .then(async (response) => {
          if (!response.ok) return;
          const { displayName, displayId } = await response.json() as { displayName?: string; displayId?: string };
          const name = displayName || (displayId ? `@${displayId}` : "");
          if (name) setAuthorNames(current => ({ ...current, [accountId]: name }));
        })
        .catch(() => {});
    }
  }, [snapshot]);

  useEffect(() => {
    const lifetime = new AbortController();
    let finished = false;
    let acceptedVersion = -1n;
    let bootstrapped = false;
    let retryDelay = 1000;
    function accept(data: unknown) {
      if (lifetime.signal.aborted || finished) return;
      const next = parseCommentSnapshot(data, streamID);
      if (BigInt(next.version) > acceptedVersion) acceptedVersion = BigInt(next.version);
      setSnapshot((current) => newerComments(current, next));
    }
    function finish() {
      finished = true;
      if (!lifetime.signal.aborted) { setEnded(true); setSnapshot(undefined); setStatus("Comments ended"); }
    }
    async function load(signal: AbortSignal, channel = false) {
      const response = await fetch(`/api/public/streams/${streamID}/comments${channel ? "/channel" : ""}`, { signal, credentials: "omit" });
      if (response.status === 404) { finish(); return null; }
      if (!response.ok) throw new Error("Comment information unavailable");
      return response.json() as Promise<CommentSnapshot>;
    }
    async function run() {
      while (!lifetime.signal.aborted && !finished) {
        const connection = new AbortController();
        const abort = () => connection.abort();
        lifetime.signal.addEventListener("abort", abort, { once: true });
        let close: (() => void) | undefined;
        let timer: number | undefined;
        try {
          const initial = await load(connection.signal, bootstrapped);
          if (!initial || lifetime.signal.aborted) break;
          if (!bootstrapped) { accept(initial); bootstrapped = true; }
          if (!initial.namespace) { setStatus("Waiting for comment publisher"); continue; }
          const namespace = initial.namespace;
          const relay = connectRelay(TEST_RELAY_URL, abort);
          let reader: ReadableStreamDefaultReader<unknown> | undefined;
          close = () => { void reader?.cancel().catch(() => {}); void relay.disconnect().catch(console.error); };
          connection.signal.addEventListener("abort", close, { once: true });
          timer = window.setTimeout(abort, 10000);
          await untilAborted(relay.ready, connection.signal);
          const subscription = await untilAborted(relay.subscribeMedia(FullTrackName.tryNew(namespace, "comments")), connection.signal);
          window.clearTimeout(timer);
          const latest = await load(connection.signal);
          if (!latest) break;
          if (latest.namespace !== namespace) throw new Error("Comment publisher changed");
          accept(latest);
          if (lifetime.signal.aborted) break;
          setStatus("Comments connected");
          retryDelay = 1000;
          let polling = false;
          let missingUpdates = 0;
          timer = window.setInterval(() => {
            if (polling || connection.signal.aborted || document.visibilityState !== "visible") return;
            polling = true;
            void load(connection.signal, true).then((channel) => {
              if (!channel || channel.namespace !== namespace) { connection.abort(); return; }
              // If a reliable subgroup was abandoned, reconnect and repair the
              // latest window instead of waiting forever for another comment.
              if (BigInt(channel.version) > acceptedVersion) missingUpdates++; else missingUpdates = 0;
              if (missingUpdates >= 2) connection.abort();
            }).catch(() => connection.abort()).finally(() => { polling = false; });
          }, 2000);
          const objects = subscription.stream.getReader(); reader = objects;
          try {
            while (!connection.signal.aborted) {
              const { value, done } = await untilAborted(objects.read(), connection.signal);
              if (done) break;
              if (value.payload) {
                const incoming = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(value.payload));
                if (incoming.namespace !== namespace) throw new Error("Invalid comment publisher");
                accept(incoming);
              }
            }
          } finally { void objects.cancel().catch(() => {}); objects.releaseLock(); }
        } catch {
          if (!lifetime.signal.aborted && !finished) {
            setStatus(variant === "studio" && !bootstrapped ? "Could not load comments. Retrying…" : "Reconnecting comments");
          }
        } finally {
          window.clearTimeout(timer); window.clearInterval(timer);
          connection.abort(); close?.();
          lifetime.signal.removeEventListener("abort", abort);
          if (!lifetime.signal.aborted && !finished) {
            await pause(lifetime.signal, retryDelay).catch(() => {});
            retryDelay = Math.min(5000, retryDelay * 2);
          }
        }
      }
    }
    void run();
    return () => { lifetime.abort(); postRequest.current?.abort(); };
  }, [streamID, variant]);

  useEffect(() => {
    if (!viewer.signedIn) return;
    const controller = new AbortController();
    let loading = false;
    async function refresh() {
      if (loading) return;
      loading = true;
      try {
        const response = await fetch(`/api/streams/${streamID}/comments/permissions`, { signal: controller.signal, cache: "no-store" });
        const permitted = response.ok && (await response.json()).canDelete === true;
        if (!controller.signal.aborted) setCanDelete(permitted);
      } catch { if (!controller.signal.aborted) setCanDelete(false); }
      finally { loading = false; }
    }
    void refresh();
    const stop = pollVisible(() => void refresh(), 2000);
    return () => { controller.abort(); deletion.current?.abort(); stop(); };
  }, [streamID, viewer.signedIn]);

  useEffect(() => {
    if (!viewer.signedIn) return;
    const controller = new AbortController();
    let loading = false;
    async function refresh() {
      if (loading) return;
      loading = true;
      try {
        const response = await fetch("/api/account/comment-permission", { signal: controller.signal, cache: "no-store" });
        if (response.status === 401) { if (!controller.signal.aborted) setPermissionState("signed-out"); return; }
        if (!response.ok) return;
        const data = await response.json();
        if (!controller.signal.aborted) setPermissionState({ suspension: data.postingAllowed ? null : data.reason || "Comment posting is suspended" });
      } catch { /* The posting API remains authoritative during connection loss. */ }
      finally { loading = false; }
    }
    void refresh();
    const stop = pollVisible(() => void refresh(), 5000);
    return () => { controller.abort(); stop(); };
  }, [viewer.ready, viewer.signedIn]);

  async function removeComment(id: string) {
    if (deletion.current || ended) return;
    const controller = new AbortController(); deletion.current = controller;
    setDeleting(id); setDeleteStatus("");
    try {
      const response = await fetch(`/api/streams/${streamID}/comments/${id}`, { method: "DELETE", signal: controller.signal, headers: { "Content-Type": "application/json" } });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403 || response.status === 409) setCanDelete(false);
        throw new Error((await response.json()).error || "Could not delete comment");
      }
      if (!controller.signal.aborted) setDeleteStatus("Comment deleted");
      // The versioned MoQT snapshot updates every viewer, including this page.
    } catch (cause) {
      if (!controller.signal.aborted) setDeleteStatus(cause instanceof Error ? cause.message : String(cause));
    } finally {
      deletion.current = null;
      if (!controller.signal.aborted) setDeleting(null);
    }
  }

  useEffect(() => { if (pinned.current && view.current) view.current.scrollTop = view.current.scrollHeight; }, [snapshot]);

  async function post() {
    if (running.current || ended || suspension !== null || typeof permission !== "object" || characters === 0 || characters > 500) return;
    running.current = true; setPosting(true); setPostStatus("");
    const request = new AbortController(); postRequest.current = request;
    const text = body.trim();
    if (pending.current?.body !== text) pending.current = { requestId: crypto.randomUUID().replaceAll("-", ""), body: text };
    try {
      const response = await fetch(`/api/streams/${streamID}/comments`, { method: "POST", signal: request.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(pending.current) });
      if (!response.ok) throw new Error((await response.json()).error || "Could not post comment");
      if (!request.signal.aborted) { setBody(""); commentDrafts.clear(streamID); pending.current = null; pinned.current = true; setPostStatus("Comment sent"); }
    } catch (cause) {
      if (!request.signal.aborted) setPostStatus(cause instanceof Error ? cause.message : String(cause));
    } finally { running.current = false; if (!request.signal.aborted) setPosting(false); }
  }

  return <section className="live-comments" aria-label="Live comments">
    <div className="chat-heading">
      <h2>Live chat</h2>
      {onCollapse && <IconButton label="Hide chat" tip="below-end" onClick={onCollapse}
        icon={<PanelRightClose aria-hidden="true" />} />}
    </div>
    {(variant === "public" || status !== "Comments connected") && <p className="chat-status" role="status">{status}</p>}
    <div className="comment-feed" role="region" aria-label="Recent comments" tabIndex={0} ref={view} onScroll={() => { const element = view.current; if (element) pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24; }}>
      {!ended && snapshot?.comments.length === 0 && <p>No comments yet.</p>}
      <ol>{snapshot?.comments.map((comment) => <li key={comment.id} data-comment-id={comment.id}>
        <p><button type="button" className="comment-author" aria-expanded={detailComment === comment.id}
          aria-controls={`${detailPrefix}-${comment.id}`}
          onClick={() => setDetailComment(current => current === comment.id ? undefined : comment.id)}>
          {authorNames[comment.accountId] ?? comment.accountId.slice(0, 10)}
        </button>{": "}{comment.body}</p>
        <div className="comment-details" id={`${detailPrefix}-${comment.id}`} hidden={detailComment !== comment.id}>
          <time dateTime={comment.postedAt}>{new Date(comment.postedAt).toLocaleString()}</time>
          <AppLink href={`/${comment.accountId}`}>View profile</AppLink>
          {viewer.signedIn && comment.accountId !== viewer.accountId && <button type="button" aria-haspopup="dialog"
            onClick={() => openReport({ comment, streamId: streamID })}>Report comment</button>}
        </div>
        {canDelete && viewer.signedIn && !ended && <button type="button" disabled={deleting !== null} onClick={() => void removeComment(comment.id)} aria-label={`Delete comment by ${comment.accountId.slice(0, 10)} at ${new Date(comment.postedAt).toLocaleTimeString()}`}>{deleting === comment.id ? "Deleting…" : "Delete"}</button>}
      </li>)}</ol>
    </div>
    {suspension !== null && <p role="status">Posting suspended: {suspension}</p>}
    {!ended && suspension === null && <form onSubmit={(event) => { event.preventDefault(); void post(); }}>
      <label><span className="comment-input-label">Comment</span> <textarea aria-label={variant === "studio" ? "Comment" : undefined}
        placeholder={variant === "studio" && permission !== "signed-out" ? "Write a comment" : undefined}
        value={body} disabled={posting} onChange={(event) => {
          setBody(event.target.value);
          pending.current = null;
          commentDrafts.write(streamID, event.target.value);
        }} required /></label>
      <p>{characters} / 500{variant === "public" && " · Latest 50 comments · One post per two seconds across all streams"}</p>
      {permission === "signed-out"
        ? <div className="comment-sign-in">
          <p>Sign in to post. Your draft stays in this tab and is not sent yet.</p>
          <AppLink href={`/sign-in?next=${encodeURIComponent(window.location.pathname)}`}>Sign in to post</AppLink>
        </div>
        : permission === "loading"
          ? <p role="status">Checking whether you can post…</p>
          : variant === "public"
            ? <IconButton submit label="Post comment" text="Send" className="primary-action"
              disabled={posting || characters === 0 || characters > 500}
              icon={<Send aria-hidden="true" />} />
            : <button className="primary-action" disabled={posting || characters === 0 || characters > 500}>Post comment</button>}
    </form>}
    {deleteStatus && <p role="status">{deleteStatus}</p>}
    {postStatus && <p role="status">{postStatus}</p>}
  </section>;
}
