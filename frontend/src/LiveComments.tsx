import { useReportComposer } from "./lib/useReportComposer";
import { PanelRightClose, Send } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { FullTrackName } from "moqtail";
import { AppLink } from "./AppLink";
import IconButton from "./IconButton";
import { commentDrafts } from "./lib/commentDraft";
import { pollVisible } from "./lib/polling";
import { useViewer } from "./lib/viewer";
import { useCommentViewerRelay } from "./lib/viewerRelay";
import { newerComments, parseCommentSnapshot, untilAborted } from "./lib/comments";
import type { CommentSnapshot, LiveComment } from "./lib/comments";

async function pause(signal: AbortSignal, ms: number) {
  let timer: number | undefined;
  try { await untilAborted(new Promise<void>((resolve) => { timer = window.setTimeout(resolve, ms); }), signal); }
  finally { window.clearTimeout(timer); }
}

export default function LiveComments({ streamID, onCollapse, variant = "studio" }: { streamID: string; onCollapse?: () => void; variant?: "public" | "studio" }) {
  const openReport = useReportComposer();
  const viewer = useViewer();
  const { relay: viewerRelay, generation } = useCommentViewerRelay();
  const [snapshot, setSnapshot] = useState<CommentSnapshot>();
  const [optimistic, setOptimistic] = useState<LiveComment | null>(null);
  const [unread, setUnread] = useState(0);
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
  const latestSnapshot = useRef<CommentSnapshot | undefined>(undefined);
  const etag = useRef<string | undefined>(undefined);
  const postRequest = useRef<AbortController | null>(null);
  const characters = Array.from(body.trim()).length;
  const permission = viewer.ready && !viewer.signedIn ? "signed-out" as const : permissionState;
  const suspension = typeof permission === "object" ? permission.suspension : null;
  const comments = [
    ...(snapshot?.comments ?? []).filter((comment) => comment.id !== optimistic?.id),
    ...(optimistic ? [optimistic] : []),
  ];

  useEffect(() => {
    for (const { accountId, displayId, displayName } of [...(snapshot?.comments ?? []), ...(optimistic ? [optimistic] : [])]) {
      if (displayId || displayName) continue;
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
  }, [optimistic, snapshot]);

  useEffect(() => {
    latestSnapshot.current = undefined;
    etag.current = undefined;
    const lifetime = new AbortController();
    let finished = false;
    let acceptedVersion = -1n;
    let bootstrapped = false;
    let retryDelay = 1000;
    function accept(data: unknown) {
      if (lifetime.signal.aborted || finished) return;
      const next = parseCommentSnapshot(data, streamID);
      if (BigInt(next.version) > acceptedVersion) acceptedVersion = BigInt(next.version);
      const current = latestSnapshot.current;
      const merged = newerComments(current, next);
      if (merged === current) return;
      if (current && !pinned.current) {
        const before = new Set(current.comments.map((comment) => comment.id));
        const added = merged.comments.filter((comment) => !before.has(comment.id)).length;
        if (added > 0) setUnread((value) => value + added);
      } else {
        setUnread(0);
      }
      setOptimistic((pending) => {
        if (!pending) return pending;
        if (merged.comments.some((comment) => comment.id === pending.id)) return null;
        // A snapshot can confirm the post before its HTTP response arrives.
        if (pending.id.startsWith("pending-") && merged.comments.some((comment) =>
          comment.accountId === pending.accountId && comment.body === pending.body)) return null;
        return pending;
      });
      latestSnapshot.current = merged;
      setSnapshot(merged);
    }
    function finish() {
      finished = true;
      if (!lifetime.signal.aborted) { setEnded(true); setSnapshot(undefined); setStatus("Comments ended"); }
    }
    async function load(signal: AbortSignal, channel = false, conditional = false): Promise<CommentSnapshot | "not-modified" | null> {
      const headers = conditional && etag.current ? { "If-None-Match": etag.current } : undefined;
      const response = await fetch(`/api/public/streams/${streamID}/comments${channel ? "/channel" : ""}`, { signal, credentials: "omit", headers });
      if (response.status === 304) return "not-modified";
      if (response.status === 404) { finish(); return null; }
      if (!response.ok) throw new Error("Comment information unavailable");
      const tag = response.headers.get("ETag");
      if (tag) etag.current = tag;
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
          const initial = await load(connection.signal, bootstrapped, bootstrapped);
          if (initial === "not-modified") continue;
          if (!initial || lifetime.signal.aborted) break;
          if (!bootstrapped) { accept(initial); bootstrapped = true; }
          if (!initial.namespace) { setStatus("Waiting for comment publisher"); continue; }
          const namespace = initial.namespace;
          let subscription: Awaited<ReturnType<typeof viewerRelay.subscribeMedia>> | undefined;
          let reader: ReadableStreamDefaultReader<unknown> | undefined;
          close = () => {
            void reader?.cancel().catch(() => {});
            void subscription?.unsubscribe().catch(() => {});
          };
          connection.signal.addEventListener("abort", close, { once: true });
          timer = window.setTimeout(abort, 10000);
          subscription = await untilAborted(viewerRelay.subscribeMedia(FullTrackName.tryNew(namespace, "comments"), connection.signal), connection.signal);
          window.clearTimeout(timer);
          const latest = await load(connection.signal);
          if (latest === "not-modified") break;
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
            void load(connection.signal, true, true).then((channel) => {
              if (channel === "not-modified") { missingUpdates = 0; return; }
              if (!channel || channel.namespace !== namespace) { connection.abort(); return; }
              // If a reliable subgroup was abandoned, reconnect and repair the
              // latest window instead of waiting forever for another comment.
              if (BigInt(channel.version) > acceptedVersion) missingUpdates++; else missingUpdates = 0;
              if (missingUpdates >= 2) connection.abort();
            }).catch(() => {
              // A transient HTTP failure is retried by the next poll. Do not
              // tear down the live comment subscription for it.
            }).finally(() => { polling = false; });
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
  }, [generation, streamID, variant, viewerRelay]);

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

  useEffect(() => { if (pinned.current && view.current) view.current.scrollTop = view.current.scrollHeight; }, [snapshot, optimistic]);

  async function post() {
    if (running.current || ended || suspension !== null || typeof permission !== "object" || characters === 0 || characters > 500) return;
    running.current = true; setPosting(true); setPostStatus("");
    const request = new AbortController(); postRequest.current = request;
    const text = body.trim();
    if (pending.current?.body !== text) pending.current = { requestId: crypto.randomUUID().replaceAll("-", ""), body: text };
    const requestId = pending.current?.requestId;
    const lastSequence = latestSnapshot.current?.comments.at(-1)?.sequence;
    if (viewer.accountId && requestId) {
      setOptimistic({
        id: `pending-${requestId}`,
        sequence: lastSequence ? String(BigInt(lastSequence) + 1n) : "1",
        accountId: viewer.accountId,
        body: text,
        postedAt: new Date().toISOString(),
      });
    }
    setBody("");
    pinned.current = true;
    try {
      const response = await fetch(`/api/streams/${streamID}/comments`, { method: "POST", signal: request.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(pending.current) });
      if (!response.ok) throw new Error((await response.json()).error || "Could not post comment");
      if (!request.signal.aborted) {
        const result = await response.json() as { id?: string };
        if (typeof result.id === "string" && /^[a-f0-9]{32}$/.test(result.id)) {
          setOptimistic((current) => current ? { ...current, id: result.id! } : current);
        }
        commentDrafts.clear(streamID);
        pending.current = null;
        setPostStatus("Comment sent");
      }
    } catch (cause) {
      if (!request.signal.aborted) {
        setOptimistic((current) => current?.id.startsWith("pending-") ? null : current);
        setBody((current) => current || text);
        setPostStatus(cause instanceof Error ? cause.message : String(cause));
      }
    } finally { running.current = false; if (!request.signal.aborted) setPosting(false); }
  }

  function onFeedScroll() {
    const element = view.current;
    if (!element) return;
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
    pinned.current = atBottom;
    if (atBottom) setUnread(0);
  }

  function jumpToLatest() {
    pinned.current = true;
    setUnread(0);
    const element = view.current;
    if (element) element.scrollTop = element.scrollHeight;
  }

  return <section className="live-comments" aria-label="Live comments">
    <div className="chat-heading">
      <h2>Live chat</h2>
      {onCollapse && <IconButton label="Hide chat" tip="below-end" onClick={onCollapse}
        icon={<PanelRightClose aria-hidden="true" />} />}
    </div>
    {(variant === "public" || status !== "Comments connected") && <p className="chat-status" role="status">{status}</p>}
    <div className="comment-feed" role="region" aria-label="Recent comments" tabIndex={0} ref={view} onScroll={onFeedScroll}>
      {!ended && snapshot?.comments.length === 0 && !optimistic && <p>No comments yet.</p>}
      <ol>{comments.map((comment) => <li key={comment.id} data-comment-id={comment.id}>
        <p><button type="button" className="comment-author" aria-expanded={detailComment === comment.id}
          aria-controls={`${detailPrefix}-${comment.id}`}
          onClick={() => setDetailComment(current => current === comment.id ? undefined : comment.id)}>
          {comment.displayName || (comment.displayId ? `@${comment.displayId}` : authorNames[comment.accountId] ?? comment.accountId.slice(0, 10))}
        </button>{": "}{comment.body}</p>
        {comment.id.startsWith("pending-") && <span className="comment-pending" role="status">Sending…</span>}
        <div className="comment-details" id={`${detailPrefix}-${comment.id}`} hidden={detailComment !== comment.id}>
          <time dateTime={comment.postedAt}>{new Date(comment.postedAt).toLocaleString()}</time>
          <AppLink href={`/${comment.accountId}`}>View profile</AppLink>
          {viewer.signedIn && comment.accountId !== viewer.accountId && <button type="button" aria-haspopup="dialog"
            onClick={() => openReport({ comment, streamId: streamID })}>Report comment</button>}
        </div>
        {canDelete && viewer.signedIn && !ended && !comment.id.startsWith("pending-") && <button type="button" disabled={deleting !== null} onClick={() => void removeComment(comment.id)} aria-label={`Delete comment by ${comment.accountId.slice(0, 10)} at ${new Date(comment.postedAt).toLocaleTimeString()}`}>{deleting === comment.id ? "Deleting…" : "Delete"}</button>}
      </li>)}</ol>
      {unread > 0 && <button type="button" className="comment-jump" onClick={jumpToLatest}>
        {unread > 99 ? "99+" : unread} new {unread === 1 ? "comment" : "comments"} <span aria-hidden="true">↓</span>
      </button>}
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
