import { useEffect, useSyncExternalStore } from "react";
import type { FullTrackName, MoqtObject } from "moqtail";
import { connectRelay, TEST_RELAY_URL } from "./moq";
import type { RelaySession } from "./moq";

export type ViewerRelayStatus = "idle" | "connecting" | "connected" | "reconnecting" | "disconnected";

type Snapshot = {
  status: ViewerRelayStatus;
  generation: number;
  version: number;
};

type Waiter = {
  resolve: () => void;
  reject: (error: unknown) => void;
};

type Subscription = {
  stream: ReadableStream<MoqtObject>;
  unsubscribe: () => Promise<void>;
};

// One anonymous relay session per page. Media subscriptions and the comment
// channel share it, so an N-participant page no longer opens N+1 QUIC/TLS
// handshakes. The manager reconnects once on a drop and keeps the subscriptions
// of the current generation separate from the next generation.
class ViewerRelay {
  private client: RelaySession | null = null;
  private refs = 0;
  private activeSubscriptions = 0;
  private connecting = false;
  private everConnected = false;
  private status: ViewerRelayStatus = "idle";
  private generation = 0;
  private version = 0;
  private retryDelay = 1000;
  private retryTimer: number | undefined;
  private closeTimer: number | undefined;
  private reconnectRequested = false;
  private suspended = false;
  private waiters: Waiter[] = [];
  private listeners = new Set<() => void>();
  private pageListeners = false;
  private snapshot: Snapshot = { status: "idle", generation: 0, version: 0 };

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  retain = () => {
    this.refs++;
    this.clearCloseTimer();
    this.attachPageListeners();
    return () => this.release();
  };

  reconnect = () => {
    if (this.refs === 0) return;
    this.clearRetry();
    this.retryDelay = 1000;
    this.generation++;
    const client = this.client;
    this.client = null;
    if (client) void client.disconnect().catch(console.error);
    this.setStatus(this.everConnected ? "reconnecting" : "connecting");
    this.requestConnect();
  };

  subscribeMedia = async (name: FullTrackName, signal?: AbortSignal): Promise<Subscription> => {
    await this.waitForConnection(signal);
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    const client = this.client;
    if (!client) throw new Error("Viewer relay is disconnected");
    const subscription = await client.subscribeMedia(name, signal);
    if (signal?.aborted) {
      await subscription.unsubscribe().catch(console.error);
      throw new DOMException("Cancelled", "AbortError");
    }
    this.activeSubscriptions++;
    let released = false;
    return {
      stream: subscription.stream,
      unsubscribe: async () => {
        if (released) return;
        released = true;
        this.activeSubscriptions = Math.max(0, this.activeSubscriptions - 1);
        await subscription.unsubscribe().catch(console.error);
      },
    };
  };

  private release() {
    this.refs = Math.max(0, this.refs - 1);
    if (this.refs > 0) return;
    this.clearCloseTimer();
    // Let StrictMode's setup/cleanup/setup and fast SPA transitions reuse the
    // session instead of reconnecting immediately.
    this.closeTimer = window.setTimeout(() => {
      this.closeTimer = undefined;
      if (this.refs === 0) this.close();
    }, 100);
  }

  private attachPageListeners() {
    if (this.pageListeners) return;
    this.pageListeners = true;
    window.addEventListener("pagehide", this.onPageHide);
    window.addEventListener("pageshow", this.onPageShow);
  }

  private onPageHide = () => {
    this.suspended = true;
    if (this.client || this.status !== "idle") this.close();
  };

  private onPageShow = (event: PageTransitionEvent) => {
    this.suspended = false;
    if (!event.persisted || this.refs === 0 || this.activeSubscriptions === 0) return;
    this.generation++;
    this.bump();
    this.requestConnect();
  };

  private requestConnect() {
    if (this.suspended) return;
    if (this.connecting) {
      this.reconnectRequested = true;
      return;
    }
    void this.connect();
  }

  private async connect() {
    if (this.refs === 0 || this.connecting || this.client || this.suspended) return;
    this.connecting = true;
    this.clearRetry();
    const reconnecting = this.everConnected || this.status === "reconnecting" || this.status === "disconnected";
    this.setStatus(reconnecting ? "reconnecting" : "connecting");
    let client: RelaySession | undefined;
    try {
      client = connectRelay(TEST_RELAY_URL, () => {
        if (client && this.client === client) this.disconnected();
      });
      this.client = client;
      await client.ready;
      if (this.client !== client) return;
      this.retryDelay = 1000;
      this.everConnected = true;
      this.setStatus("connected");
      this.resolveWaiters();
    } catch (error) {
      if (client && this.client !== client) return;
      if (this.client === client) this.client = null;
      console.error("Viewer relay connection failed", error);
      this.setStatus("reconnecting");
      this.scheduleRetry();
    } finally {
      this.connecting = false;
      if (this.reconnectRequested) {
        this.reconnectRequested = false;
        if (this.refs > 0 && !this.client) this.requestConnect();
      } else if (this.status === "reconnecting" && !this.client && this.retryTimer === undefined && this.refs > 0) {
        this.scheduleRetry();
      }
    }
  }

  private disconnected() {
    if (!this.client) return;
    this.client = null;
    if (this.refs === 0) {
      this.setStatus("idle");
      return;
    }
    this.generation++;
    this.setStatus("reconnecting");
    this.scheduleRetry();
  }

  private scheduleRetry() {
    if (this.refs === 0 || this.retryTimer !== undefined) return;
    const delay = this.retryDelay;
    this.retryDelay = Math.min(delay * 2, 10_000);
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = undefined;
      void this.connect();
    }, delay);
  }

  private clearRetry() {
    if (this.retryTimer !== undefined) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
  }

  private clearCloseTimer() {
    if (this.closeTimer !== undefined) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = undefined;
    }
  }

  private close() {
    this.clearRetry();
    const client = this.client;
    this.client = null;
    if (client) void client.disconnect().catch(console.error);
    this.rejectWaiters();
    this.everConnected = false;
    this.setStatus("idle");
  }

  private waitForConnection(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new DOMException("Cancelled", "AbortError"));
    if (this.status === "connected" && this.client) return Promise.resolve();
    if (this.refs === 0) return Promise.reject(new Error("Viewer relay is not retained"));
    if (!this.connecting && !this.client && this.retryTimer === undefined) this.requestConnect();
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        resolve: () => { cleanup(); resolve(); },
        reject: (error) => { cleanup(); reject(error); },
      };
      const onAbort = () => waiter.reject(new DOMException("Cancelled", "AbortError"));
      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort);
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }

  private resolveWaiters() {
    const waiters = this.waiters.splice(0);
    for (const waiter of waiters) waiter.resolve();
  }

  private rejectWaiters() {
    const waiters = this.waiters.splice(0);
    for (const waiter of waiters) waiter.reject(new Error("Viewer relay closed"));
  }

  private setStatus(status: ViewerRelayStatus) {
    this.status = status;
    this.bump();
  }

  private bump() {
    this.version++;
    this.snapshot = { status: this.status, generation: this.generation, version: this.version };
    for (const listener of this.listeners) listener();
  }
}

export const viewerRelay = new ViewerRelay();
// Optional tracks use their own sessions. The relay closes a session when a
// requested track does not exist, so a missing screen or comment track must not
// tear down camera/audio playback.
export const screenViewerRelay = new ViewerRelay();
export const commentViewerRelay = new ViewerRelay();

function useViewerRelayInstance(relay: ViewerRelay) {
  const snapshot = useSyncExternalStore(relay.subscribe, relay.getSnapshot, relay.getSnapshot);
  useEffect(() => relay.retain(), [relay]);
  return { relay, ...snapshot };
}

export function useViewerRelay() {
  return useViewerRelayInstance(viewerRelay);
}

export function useScreenViewerRelay() {
  return useViewerRelayInstance(screenViewerRelay);
}

export function useCommentViewerRelay() {
  return useViewerRelayInstance(commentViewerRelay);
}
