import { useEffect, useSyncExternalStore } from "react";

export type ViewerAudioState = AudioContextState | "unavailable";

type Snapshot = {
  context: AudioContext | null;
  state: ViewerAudioState;
  version: number;
};

// One AudioContext per viewer page. Browsers cap concurrent audio contexts, so
// creating one per participant breaks multi-participant pages; each participant
// keeps its own gain node and playback timeline on this shared context.
class ViewerAudio {
  private context: AudioContext | null = null;
  private refs = 0;
  private closeTimer: number | undefined;
  private pageListener = false;
  private listeners = new Set<() => void>();
  private version = 0;
  private snapshot: Snapshot = { context: null, state: "unavailable", version: 0 };

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  retain = () => {
    this.refs++;
    this.clearCloseTimer();
    this.ensure();
    return () => this.release();
  };

  resume = () => {
    const context = this.ensure();
    return context ? context.resume().catch((error) => { console.error("Could not resume audio", error); }) : Promise.resolve();
  };

  private ensure(): AudioContext | null {
    if (this.context) return this.context;
    try {
      const context = new AudioContext();
      this.context = context;
      context.addEventListener("statechange", this.changed);
      if (!this.pageListener) {
        this.pageListener = true;
        window.addEventListener("pageshow", this.onPageShow);
      }
      void context.resume().catch(() => {});
      this.bump();
      return context;
    } catch (error) {
      console.error("Could not create audio context", error);
      this.bump();
      return null;
    }
  }

  private release() {
    this.refs = Math.max(0, this.refs - 1);
    if (this.refs > 0) return;
    this.clearCloseTimer();
    this.closeTimer = window.setTimeout(() => {
      this.closeTimer = undefined;
      if (this.refs === 0) this.close();
    }, 1000);
  }

  private close() {
    const context = this.context;
    this.context = null;
    if (context) {
      context.removeEventListener("statechange", this.changed);
      if (context.state !== "closed") void context.close().catch(console.error);
    }
    this.bump();
  }

  private onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) void this.resume();
  };

  private changed = () => this.bump();

  private clearCloseTimer() {
    if (this.closeTimer !== undefined) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = undefined;
    }
  }

  private bump() {
    this.version++;
    this.snapshot = {
      context: this.context,
      state: this.context?.state ?? "unavailable",
      version: this.version,
    };
    for (const listener of this.listeners) listener();
  }
}

export const viewerAudio = new ViewerAudio();

export function useViewerAudio() {
  const snapshot = useSyncExternalStore(viewerAudio.subscribe, viewerAudio.getSnapshot, viewerAudio.getSnapshot);
  useEffect(() => viewerAudio.retain(), []);
  return { audio: viewerAudio, ...snapshot };
}
