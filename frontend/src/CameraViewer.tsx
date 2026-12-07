import { FullTrackName } from "moqtail";
import { Layers, Maximize, Minimize, RectangleHorizontal, RotateCw, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { RefObject } from "react";
import IconButton from "./IconButton";
import HlsFallback from "./HlsFallback";
import { HLS_FALLBACK_ENABLED, HLS_FIRST_FRAME_TIMEOUT_MS } from "./lib/hls";
import { connectRelay, TEST_RELAY_URL } from "./lib/moq";
import type { RelaySession } from "./lib/moq";
import { createAudioPlayback } from "./lib/audioPlayback";
import { createPlaybackTimeline } from "./lib/mediaTiming";
import type { PlaybackTimeline } from "./lib/mediaTiming";
import { createCameraDecoder } from "./lib/videoDecoder";
import { shortcutBlocked } from "./lib/shortcuts";
import { watchTrack } from "./lib/watchTrack";

type VideoSource = "camera" | "screen";
type ViewerSession = {
  relay: RelaySession;
  audio: AudioContext;
  timeline: PlaybackTimeline;
};

function useVideoSource(
  session: ViewerSession | null,
  namespace: string,
  source: VideoSource,
  enabled: boolean,
  canvas: RefObject<HTMLCanvasElement | null>,
) {
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const output = canvas.current;
    if (!session || !enabled || !output) return;
    const abort = new AbortController();
    void watchTrack(session.relay, FullTrackName.tryNew(namespace, source), abort.signal, async (stream) => {
      const reader = stream.getReader();
      const cancel = () => { void reader.cancel().catch(console.error); };
      let decoder: ReturnType<typeof createCameraDecoder> | undefined;
      const stop = () => { cancel(); decoder?.close(); decoder = undefined; };
      abort.signal.addEventListener("abort", stop, { once: true });
      try {
        decoder = createCameraDecoder(output, session.timeline,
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
  }, [canvas, enabled, namespace, session, source]);

  return enabled && playing;
}

export default function CameraViewer({ initialNamespace: namespace, variant = "studio", theater = false, onToggleTheater, hlsUrl }: {
  initialNamespace: string;
  variant?: "public" | "studio";
  theater?: boolean;
  onToggleTheater?: () => void;
  hlsUrl?: string;
}) {
  const publicMode = variant === "public";
  const [session, setSession] = useState<ViewerSession | null>(null);
  const [connection, setConnection] = useState("Connecting to video");
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [screenEnabled, setScreenEnabled] = useState(true);
  const [preferredMain, setPreferredMain] = useState<VideoSource>("screen");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [audioRunning, setAudioRunning] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [layout, setLayout] = useState<"inset" | "split">("inset");
  const [fullscreen, setFullscreen] = useState(false);
  const [fallbackTimedOut, setFallbackTimedOut] = useState(false);
  const cameraCanvas = useRef<HTMLCanvasElement>(null);
  const screenCanvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const gain = useRef<GainNode | null>(null);
  const retryDelay = useRef(1000);
  const panelId = useId();
  const hlsAvailable = publicMode && HLS_FALLBACK_ENABLED && !!hlsUrl;
  const hlsActive = hlsAvailable && (fallbackTimedOut || connection === "Video disconnected");
  const cameraPlaying = useVideoSource(session, namespace, "camera", cameraEnabled && !hlsActive, cameraCanvas);
  const screenPlaying = useVideoSource(session, namespace, "screen", screenEnabled && !hlsActive, screenCanvas);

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
    let active = true;
    let failed = false;
    let retryTimer: number | undefined;
    let audio: AudioContext | undefined;
    let relay: RelaySession | undefined;
    function updateAudioState() {
      if (active) setAudioRunning(audio?.state === "running");
    }
    // Release only this attempt's resources; the retry loop stays alive.
    function teardown() {
      audio?.removeEventListener("statechange", updateAudioState);
      if (audio && audio.state !== "closed") void audio.close().catch(console.error);
      audio = undefined;
      gain.current = null;
      void relay?.disconnect().catch(console.error);
      relay = undefined;
    }
    function deactivate() {
      active = false;
      window.clearTimeout(retryTimer);
      teardown();
    }
    function scheduleRetry() {
      // HLS fallback owns recovery when it is available; retrying MoQ behind it
      // would only race the fallback's own Retry MoQ action.
      if (!active || hlsAvailable) return;
      const delay = retryDelay.current;
      retryDelay.current = Math.min(delay * 2, 10_000);
      setReconnecting(true);
      retryTimer = window.setTimeout(() => {
        if (!active) return;
        setConnection("Connecting to video");
        setConnectionAttempt((attempt) => attempt + 1);
      }, delay);
    }
    function disconnected() {
      if (!active || failed) return;
      failed = true;
      setSession(null);
      setConnection("Video disconnected");
      setAudioRunning(false);
      teardown();
      scheduleRetry();
    }
    function pageHidden() {
      deactivate();
      setSession(null);
      setConnection("Video disconnected");
    }
    window.addEventListener("pagehide", pageHidden);
    try {
      audio = new AudioContext();
      audio.addEventListener("statechange", updateAudioState);
      void audio.resume().catch(() => {});
      const timeline = createPlaybackTimeline(audio);
      gain.current = audio.createGain();
      gain.current.gain.value = 1;
      gain.current.connect(audio.destination);
      const viewerRelay = connectRelay(TEST_RELAY_URL, disconnected);
      relay = viewerRelay;
      const viewerAudio = audio;
      void viewerRelay.ready.then(() => {
        if (!active) return;
        retryDelay.current = 1000;
        setReconnecting(false);
        setSession({ relay: viewerRelay, audio: viewerAudio, timeline });
        setConnection("");
        updateAudioState();
      }).catch(disconnected);
    } catch (error) {
      console.error("Could not connect to Relay", error);
      disconnected();
    }
    return () => {
      window.removeEventListener("pagehide", pageHidden);
      deactivate();
    };
  }, [hlsAvailable, namespace, connectionAttempt]);

  useEffect(() => {
    if (gain.current) gain.current.gain.value = muted ? 0 : volume;
  }, [session, muted, volume]);

  useEffect(() => {
    if (!session || !soundEnabled || !audioRunning || hlsActive) return;
    const abort = new AbortController();
    void watchTrack(session.relay, FullTrackName.tryNew(namespace, "audio"), abort.signal, async (stream) => {
      const playback = createAudioPlayback(session.audio, session.timeline, (error) => {
        console.error("Could not decode audio", error);
        playback.stop();
      }, gain.current ?? undefined);
      abort.signal.addEventListener("abort", playback.stop, { once: true });
      try {
        await playback.play(stream);
      } finally {
        abort.signal.removeEventListener("abort", playback.stop);
        playback.stop();
        if (!abort.signal.aborted) session.timeline.clearAudio();
      }
    });
    return () => { abort.abort(); session.timeline.clearAudio(); };
  }, [audioRunning, hlsActive, namespace, session, soundEnabled]);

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

  // pagehide deactivates the connection effect; a bfcache restore needs a new attempt.
  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (!event.persisted || hlsAvailable) return;
      setReconnecting(false);
      setConnection("Connecting to video");
      setConnectionAttempt((attempt) => attempt + 1);
    }
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [hlsAvailable]);

  function reconnect() {
    retryDelay.current = 1000;
    setReconnecting(false);
    setConnection("Connecting to video");
    setConnectionAttempt((attempt) => attempt + 1);
  }

  function toggleMute() {
    if (!soundOn) {
      setSoundEnabled(true);
      setMuted(false);
      void session?.audio.resume().catch(console.error);
    } else {
      setMuted((value) => !value);
    }
  }

  const bothPlaying = cameraPlaying && screenPlaying;
  const videoPlaying = cameraPlaying || screenPlaying;
  const split = bothPlaying && layout === "split";
  const main = bothPlaying ? preferredMain : screenPlaying ? "screen" : "camera";
  const screenClass = split ? "split-video split-left" : main === "screen" ? "main-video" : "video-inset";
  const cameraClass = split ? "split-video split-right" : main === "camera" ? "main-video" : "video-inset";
  const soundOn = soundEnabled && audioRunning;
  const videoStatus = connection
    ? connection === "Video disconnected" && reconnecting ? "Video disconnected · Reconnecting…" : connection
    : videoPlaying ? "Playing"
      : cameraEnabled || screenEnabled ? "Waiting for video" : "Video stopped";

  const sources: Array<{ source: VideoSource; label: string; playing: boolean; enabled: boolean; onToggle: () => void }> = [
    { source: "camera", label: "Camera", playing: cameraPlaying, enabled: cameraEnabled, onToggle: () => setCameraEnabled(!cameraEnabled) },
    { source: "screen", label: "Screen share", playing: screenPlaying, enabled: screenEnabled, onToggle: () => setScreenEnabled(!screenEnabled) },
  ];

  const sourcePanel = sourcesOpen && (
    <div className="source-panel" id={panelId} role="group" aria-label="Video sources">
      {sources.map(({ source, label, playing, enabled, onToggle }) => (
        <div className="source-row" key={source}>
          <span className="source-name">{label}</span>
          <span className="source-state" data-state={playing ? "playing" : !session ? "disconnected" : enabled ? "waiting" : "stopped"}>
            {bothPlaying && (main === source ? "Main video · " : "Small window · ")}
            {playing ? "Playing" : !session ? "Not connected" : enabled ? "Waiting for video" : "Stopped"}
          </span>
          <button type="button" disabled={!session} onClick={onToggle}>
            {enabled ? `Stop ${label.toLowerCase()}` : `Resume ${label.toLowerCase()}`}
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
        <HlsFallback src={hlsUrl} onRetryMoq={() => {
          setFallbackTimedOut(false);
          setConnection("Connecting to video");
          setConnectionAttempt((attempt) => attempt + 1);
        }} />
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
                disabled={!session} onClick={toggleMute}
                icon={muted || !soundOn ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />} />
              <input className="volume-control" type="range" min={0} max={1} step={0.05}
                value={muted ? 0 : volume}
                onChange={(event) => { setMuted(false); setVolume(Number(event.target.value)); }}
                aria-label="Volume" disabled={!session || !soundOn} />
              {connection === "Video disconnected" && <IconButton label="Reconnect" text="Reconnect"
                onClick={reconnect}
                icon={<RotateCw aria-hidden="true" />} />}
            </div>
            <div className="control-cluster control-right">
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
        <button type="button" disabled={!session} onClick={() => {
          setSoundEnabled(!soundOn);
          if (!soundOn) void session?.audio.resume().catch(console.error);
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
