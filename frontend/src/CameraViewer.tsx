import { FullTrackName } from "moqtail";
import { Layers, Maximize, Minimize, PanelRightOpen, RectangleHorizontal, RotateCw, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { RefObject } from "react";
import IconButton from "./IconButton";
import HlsFallback from "./HlsFallback";
import { HLS_FALLBACK_ENABLED, HLS_FIRST_FRAME_TIMEOUT_MS } from "./lib/hls";
import type { RelaySession } from "./lib/moq";
import { createAudioPlayback } from "./lib/audioPlayback";
import { createPlaybackTimeline } from "./lib/mediaTiming";
import type { PlaybackTimeline } from "./lib/mediaTiming";
import { createCameraDecoder } from "./lib/videoDecoder";
import { shortcutBlocked } from "./lib/shortcuts";
import { useViewerAudio } from "./lib/viewerAudio";
import { useScreenViewerRelay, useViewerRelay } from "./lib/viewerRelay";
import { watchTrack } from "./lib/watchTrack";

type VideoSource = "camera" | "screen";
type ParticipantAudio = {
  timeline: PlaybackTimeline;
  gain: GainNode;
  setVolume: (value: number) => void;
};

function screenAutoKey(namespace: string): string {
  const fields = namespace.split("/");
  if (fields[0] === "mitemau" && fields[1] === "streams" && fields[2]) {
    const participant = fields[3] === "publishers" && fields[4] ? `.${fields[4]}` : "";
    return `mitemau.screenAuto.${fields[2]}${participant}`;
  }
  return `mitemau.screenAuto.${namespace}`;
}

function useVideoSource(
  relay: Pick<RelaySession, "subscribeMedia">,
  namespace: string,
  source: VideoSource,
  enabled: boolean,
  canvas: RefObject<HTMLCanvasElement | null>,
  timeline: PlaybackTimeline | undefined,
  generation: number,
) {
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const output = canvas.current;
    if (!timeline || !enabled || !output) return;
    const abort = new AbortController();
    void watchTrack(relay, FullTrackName.tryNew(namespace, source), abort.signal, async (stream) => {
      const reader = stream.getReader();
      const cancel = () => { void reader.cancel().catch(console.error); };
      let decoder: ReturnType<typeof createCameraDecoder> | undefined;
      const stop = () => { cancel(); decoder?.close(); decoder = undefined; };
      abort.signal.addEventListener("abort", stop, { once: true });
      try {
        decoder = createCameraDecoder(output, timeline,
          () => { if (!abort.signal.aborted) setPlaying(true); },
          (error) => { console.error("Could not decode video", error); stop(); },
        );
        while (decoder && !abort.signal.aborted) {
          const { value, done } = await reader.read();
          if (done || !decoder || abort.signal.aborted) break;
          decoder.push(value);
        }
        if (!abort.signal.aborted) await decoder?.drain();
      } finally {
        stop();
        reader.releaseLock();
        abort.signal.removeEventListener("abort", stop);
        if (!abort.signal.aborted) setPlaying(false);
      }
    });
    return () => { abort.abort(); setPlaying(false); };
  }, [canvas, enabled, generation, namespace, relay, source, timeline]);

  return enabled && playing;
}

export default function CameraViewer({ initialNamespace: namespace, screenAvailable = false, variant = "studio", theater = false, onToggleTheater, hlsUrl, chatCollapsed = false, onShowChat }: {
  initialNamespace: string;
  screenAvailable?: boolean;
  variant?: "public" | "studio";
  theater?: boolean;
  onToggleTheater?: () => void;
  hlsUrl?: string;
  chatCollapsed?: boolean;
  onShowChat?: () => void;
}) {
  const publicMode = variant === "public";
  const { relay: viewerRelay, status, generation } = useViewerRelay();
  const { relay: screenRelay, generation: screenGeneration } = useScreenViewerRelay();
  const { audio: viewerAudio, context: audioContext, state: audioState } = useViewerAudio();
  const [audio, setAudio] = useState<ParticipantAudio | null>(null);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  // Auto-show is the default. Watch for a screen track in the background so a
  // share that starts mid-stream appears automatically; watchTrack retries while
  // the track is absent. "Don't auto-show" is stored per participant in
  // sessionStorage so a deliberate choice survives reloads and participant
  // reconnects in this tab.
  const screenPreference = screenAutoKey(namespace);
  const [screenEnabled, setScreenEnabled] = useState(() => {
    try {
      return sessionStorage.getItem(screenPreference) !== "off";
    } catch {
      return true;
    }
  });
  const [preferredMain, setPreferredMain] = useState<VideoSource>("screen");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [layout, setLayout] = useState<"inset" | "split">("inset");
  const [fullscreen, setFullscreen] = useState(false);
  const [fallbackTimedOut, setFallbackTimedOut] = useState(false);
  const cameraCanvas = useRef<HTMLCanvasElement>(null);
  const screenCanvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const audioRunning = audioState === "running";
  const connected = status === "connected";
  const reconnecting = status === "reconnecting" || status === "disconnected";
  const connection = status === "connected" ? "" : status === "idle" || status === "connecting" ? "Connecting to video" : "Video disconnected";
  const hlsAvailable = publicMode && HLS_FALLBACK_ENABLED && !!hlsUrl;
  const hlsActive = hlsAvailable && (fallbackTimedOut || connection === "Video disconnected");
  const cameraPlaying = useVideoSource(viewerRelay, namespace, "camera", cameraEnabled && !hlsActive, cameraCanvas, audio?.timeline, generation);
  const screenPlaying = useVideoSource(screenRelay, namespace, "screen", screenEnabled && screenAvailable && !hlsActive, screenCanvas, audio?.timeline, screenGeneration);

  // Switch to HLS only after the bounded first-frame timeout; the hard relay
  // failure is handled by the derived hlsActive value above. Short stalls stay on
  // MoQ, and once active the viewer must explicitly retry MoQ: no fallback loop.
  useEffect(() => {
    if (!hlsAvailable || fallbackTimedOut) return;
    if (connection !== "") return;
    if (!cameraEnabled && !screenEnabled) return;
    if (cameraPlaying || screenPlaying) return;
    const timer = window.setTimeout(() => setFallbackTimedOut(true), HLS_FIRST_FRAME_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [cameraEnabled, cameraPlaying, connection, fallbackTimedOut, hlsAvailable, screenEnabled, screenPlaying]);

  useEffect(() => {
    if (!audioContext) return;
    const timeline = createPlaybackTimeline(audioContext);
    const gain = audioContext.createGain();
    gain.gain.value = 1;
    gain.connect(audioContext.destination);
    let active = true;
    const setVolume = (value: number) => { gain.gain.value = value; };
    queueMicrotask(() => { if (active) setAudio({ timeline, gain, setVolume }); });
    return () => {
      active = false;
      gain.disconnect();
      timeline.clearAudio();
    };
  }, [audioContext]);

  useEffect(() => {
    if (audio) audio.setVolume(muted ? 0 : volume);
  }, [audio, muted, volume]);

  useEffect(() => {
    if (!audio || !audioContext || !soundEnabled || !audioRunning || hlsActive) return;
    const abort = new AbortController();
    const { timeline, gain } = audio;
    void watchTrack(viewerRelay, FullTrackName.tryNew(namespace, "audio"), abort.signal, async (stream) => {
      const playback = createAudioPlayback(audioContext, timeline, (error) => {
        console.error("Could not decode audio", error);
        playback.stop();
      }, gain);
      abort.signal.addEventListener("abort", playback.stop, { once: true });
      try {
        await playback.play(stream);
      } finally {
        abort.signal.removeEventListener("abort", playback.stop);
        playback.stop();
        if (!abort.signal.aborted) timeline.clearAudio();
      }
    });
    return () => { abort.abort(); timeline.clearAudio(); };
  }, [audio, audioContext, audioRunning, generation, hlsActive, namespace, soundEnabled, viewerRelay]);

  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === player.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void player.current?.requestFullscreen().catch(console.error);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "f" || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!player.current || shortcutBlocked(event.target)) return;
      event.preventDefault();
      toggleFullscreen();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleFullscreen]);

  // The shared viewer session reconnects once for every component on the page.
  function reconnect() {
    setFallbackTimedOut(false);
    viewerRelay.reconnect();
  }

  function toggleMute() {
    if (!soundOn) {
      setSoundEnabled(true);
      setMuted(false);
      void viewerAudio.resume();
    } else {
      setMuted((value) => !value);
    }
  }

  function toggleScreen() {
    setScreenEnabled((enabled) => {
      const next = !enabled;
      try {
        if (next) sessionStorage.removeItem(screenPreference);
        else sessionStorage.setItem(screenPreference, "off");
      } catch {
        // Private browsing may reject storage; the choice still applies to this page.
      }
      return next;
    });
  }

  const bothPlaying = cameraPlaying && screenPlaying;
  const videoPlaying = cameraPlaying || screenPlaying;
  const split = bothPlaying && layout === "split";
  const main = bothPlaying ? preferredMain : screenPlaying ? "screen" : "camera";
  const screenClass = split ? "split-video split-left" : main === "screen" ? "main-video" : "video-inset";
  const cameraClass = split ? "split-video split-right" : main === "camera" ? "main-video" : "video-inset";
  const soundOn = soundEnabled && audioRunning;
  const videoStatus = videoPlaying ? "Playing"
    : connection ? connection === "Video disconnected" && reconnecting ? "Video disconnected · Reconnecting…" : connection
      : cameraEnabled ? "Waiting for video"
        : screenEnabled && screenAvailable ? "Waiting for screen share" : "Video stopped";

  const sources: Array<{ source: VideoSource; label: string; playing: boolean; enabled: boolean; available?: boolean; onToggle: () => void }> = [
    { source: "camera", label: "Camera", playing: cameraPlaying, enabled: cameraEnabled, onToggle: () => setCameraEnabled(!cameraEnabled) },
    { source: "screen", label: "Screen share", playing: screenPlaying, enabled: screenEnabled, available: screenAvailable, onToggle: toggleScreen },
  ];

  const sourcePanel = sourcesOpen && (
    <div className="source-panel" id={panelId} role="group" aria-label="Video sources">
      {sources.map(({ source, label, playing, enabled, available, onToggle }) => (
        <div className="source-row" key={source}>
          <span className="source-name">{label}</span>
          <span className="source-state" data-state={playing ? "playing" : !connected ? "disconnected" : enabled ? "waiting" : "stopped"}>
            {bothPlaying && (main === source ? "Main video · " : "Small window · ")}
            {playing ? "Playing"
              : !connected ? "Not connected"
                : source === "screen" ? (!enabled ? "Auto-show off" : available ? "Connecting" : "Not sharing")
                  : enabled ? "Waiting for video" : "Stopped"}
          </span>
          <button type="button" disabled={!connected} onClick={onToggle}>
            {source === "screen"
              ? (enabled ? (playing ? "Hide screen share" : "Don't auto-show") : "Auto-show screen share")
              : (enabled ? `Stop ${label.toLowerCase()}` : `Resume ${label.toLowerCase()}`)}
          </button>
        </div>
      ))}
      {bothPlaying && publicMode && <div className="layout-row" role="group" aria-label="Video layout">
        <span className="source-name">Layout</span>
        <div className="layout-options">
          <button type="button" aria-pressed={layout === "inset"} onClick={() => setLayout("inset")}>Main + inset</button>
          <button type="button" aria-pressed={layout === "split"} onClick={() => setLayout("split")}>Side by side</button>
        </div>
      </div>}
      {bothPlaying && layout === "inset" && <button type="button" className="swap-main" onClick={() => setPreferredMain(main === "screen" ? "camera" : "screen")}>
        Swap main video
      </button>}
    </div>
  );

  return (
    hlsActive && hlsUrl
      ? <div className="stream-player public-player">
        <HlsFallback src={hlsUrl} onRetryMoq={reconnect} />
      </div>
      : <div className={publicMode ? "stream-player public-player" : "stream-player"} ref={player}
        onKeyDown={(event) => { if (event.key === "Escape") setSourcesOpen(false); }}>
      <div className={split ? "video-stage split" : "video-stage"}>
        <canvas ref={screenCanvas} aria-label="Remote shared screen" hidden={!screenPlaying}
          className={screenClass} />
        <canvas ref={cameraCanvas} aria-label="Remote camera video" hidden={!cameraPlaying}
          className={cameraClass} />
        <p role="status" className={videoPlaying ? "player-sr-only" : "player-status"}>{videoStatus}</p>
        {publicMode ? (
          <div className="video-controls" role="group" aria-label="Playback controls">
            <div className="control-cluster control-left">
              <IconButton label={!soundOn ? "Enable sound" : muted ? "Unmute" : "Mute"} pressed={muted} tip="start"
                disabled={!connected} onClick={toggleMute}
                icon={muted || !soundOn ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />} />
              <input className="volume-control" type="range" min={0} max={1} step={0.05}
                value={muted ? 0 : volume}
                onChange={(event) => { setMuted(false); setVolume(Number(event.target.value)); }}
                aria-label="Volume" disabled={!connected || !soundOn} />
              {connection === "Video disconnected" && <IconButton label="Reconnect" text="Reconnect"
                onClick={reconnect}
                icon={<RotateCw aria-hidden="true" />} />}
            </div>
            <div className="control-cluster control-right">
              {chatCollapsed && onShowChat && <IconButton label="Show chat" text="Chat" onClick={onShowChat}
                icon={<PanelRightOpen aria-hidden="true" />} />}
              <IconButton label="Video sources" text="Video sources" expanded={sourcesOpen} controls={panelId} haspopup
                onClick={() => setSourcesOpen((open) => !open)}
                icon={<Layers aria-hidden="true" />} />
              {onToggleTheater && <IconButton label={theater ? "Exit theater" : "Theater"} pressed={theater} tip="end"
                keyshortcuts="Alt+T"
                onClick={onToggleTheater}
                icon={<RectangleHorizontal aria-hidden="true" fill={theater ? "currentColor" : "none"} />} />}
              <IconButton label={fullscreen ? "Exit full screen" : "Full screen"} pressed={fullscreen} tip="end"
                keyshortcuts="F"
                onClick={toggleFullscreen}
                icon={fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />} />
            </div>
          </div>
        ) : (
          <button type="button" className="source-menu-toggle" aria-haspopup="true" aria-expanded={sourcesOpen}
            aria-controls={panelId} onClick={() => setSourcesOpen((open) => !open)}>
            Video sources
          </button>
        )}
      </div>
      {!publicMode && sourcePanel}
      {!publicMode && <div className="player-controls" role="group" aria-label="Playback controls">
        <button type="button" disabled={!connected} onClick={() => {
          setSoundEnabled(!soundOn);
          if (!soundOn) void viewerAudio.resume();
        }}>
          {soundOn ? "Mute sound" : "Enable sound"}
        </button>
        <button type="button" aria-keyshortcuts="f" onClick={toggleFullscreen}>
          {fullscreen ? "Exit full screen" : "Full screen"}
        </button>
        {connection === "Video disconnected" && <button type="button" onClick={reconnect}>
          Reconnect
        </button>}
      </div>}
      {publicMode && sourcePanel}
    </div>
  );
}
