import { FullTrackName } from "moqtail";
import { Layers, Maximize, Minimize, RectangleHorizontal, RotateCw, Volume2, VolumeX } from "lucide-react";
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
import { useViewerRelay } from "./lib/viewerRelay";
import { watchTrack } from "./lib/watchTrack";

type VideoSource = "camera" | "screen";
type ViewerAudio = {
  audio: AudioContext;
  timeline: PlaybackTimeline;
};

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

export default function CameraViewer({ initialNamespace: namespace, variant = "studio", theater = false, onToggleTheater, hlsUrl }: {
  initialNamespace: string;
  variant?: "public" | "studio";
  theater?: boolean;
  onToggleTheater?: () => void;
  hlsUrl?: string;
}) {
  const publicMode = variant === "public";
  const { relay: viewerRelay, status, generation } = useViewerRelay();
  const [audio, setAudio] = useState<ViewerAudio | null>(null);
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
  const panelId = useId();
  const connected = status === "connected";
  const reconnecting = status === "reconnecting" || status === "disconnected";
  const connection = status === "connected" ? "" : status === "idle" || status === "connecting" ? "Connecting to video" : "Video disconnected";
  const hlsAvailable = publicMode && HLS_FALLBACK_ENABLED && !!hlsUrl;
  const hlsActive = hlsAvailable && (fallbackTimedOut || connection === "Video disconnected");
  const cameraPlaying = useVideoSource(viewerRelay, namespace, "camera", cameraEnabled && !hlsActive, cameraCanvas, audio?.timeline, generation);
  const screenPlaying = useVideoSource(viewerRelay, namespace, "screen", screenEnabled && !hlsActive, screenCanvas, audio?.timeline, generation);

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
    const context = new AudioContext();
    const timeline = createPlaybackTimeline(context);
    const output = context.createGain();
    output.gain.value = 1;
    output.connect(context.destination);
    gain.current = output;
    function updateAudioState() {
      if (active) setAudioRunning(context.state === "running");
    }
    context.addEventListener("statechange", updateAudioState);
    void context.resume().then(updateAudioState).catch(() => {});
    void Promise.resolve().then(() => { if (active) setAudio({ audio: context, timeline }); });
    function resumeOnReturn(event: PageTransitionEvent) {
      if (event.persisted) void context.resume().then(updateAudioState).catch(() => {});
    }
    window.addEventListener("pageshow", resumeOnReturn);
    return () => {
      active = false;
      window.removeEventListener("pageshow", resumeOnReturn);
      context.removeEventListener("statechange", updateAudioState);
      if (context.state !== "closed") void context.close().catch(console.error);
      gain.current = null;
    };
  }, []);

  useEffect(() => {
    if (!audio) return;
    if (gain.current) gain.current.gain.value = muted ? 0 : volume;
  }, [audio, muted, volume]);

  useEffect(() => {
    if (!audio || !soundEnabled || !audioRunning || hlsActive) return;
    const abort = new AbortController();
    const { audio: context, timeline } = audio;
    void watchTrack(viewerRelay, FullTrackName.tryNew(namespace, "audio"), abort.signal, async (stream) => {
      const playback = createAudioPlayback(context, timeline, (error) => {
        console.error("Could not decode audio", error);
        playback.stop();
      }, gain.current ?? undefined);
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
  }, [audio, audioRunning, generation, hlsActive, namespace, soundEnabled, viewerRelay]);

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
      void audio?.audio.resume().catch(console.error);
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
          <span className="source-state" data-state={playing ? "playing" : !connected ? "disconnected" : enabled ? "waiting" : "stopped"}>
            {bothPlaying && (main === source ? "Main video · " : "Small window · ")}
            {playing ? "Playing" : !connected ? "Not connected" : enabled ? "Waiting for video" : "Stopped"}
          </span>
          <button type="button" disabled={!connected} onClick={onToggle}>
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
          if (!soundOn) void audio?.audio.resume().catch(console.error);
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
