import { FullTrackName } from "moqtail";
import { Info, Video } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRnnoiseTrack, prepareRnnoiseContext } from "./lib/rnnoise";
import type { PreparedRnnoise, RnnoiseTrack } from "./lib/rnnoise";
import { microphoneConstraints, startCamera, stopCamera } from "./lib/camera";
import type { NoiseSuppressionMode } from "./lib/camera";
import { startVideoEncoding } from "./lib/videoEncoding";
import { cameraEncoderConfig, supportedVideoEncoderConfig, VIDEO_PRESETS } from "./lib/videoEncoder";
import type { VideoQuality } from "./lib/videoEncoder";
import type { BroadcastPublication } from "./lib/broadcastPublication";
import { startAudioEncoding } from "./lib/audioEncoding";
import { createAudioObjectBuilder } from "./lib/audioObjects";
import { createCaptureTimeline } from "./lib/mediaTiming";
import { createVideoObjectBuilder } from "./lib/videoObjects";

function createCameraObjectBuilders(namespace: string) {
  const camera = FullTrackName.tryNew(namespace, "camera");
  const audio = FullTrackName.tryNew(namespace, "audio");
  return {
    camera,
    audio,
    videoObject: createVideoObjectBuilder(camera),
    audioObject: createAudioObjectBuilder(audio),
  };
}

const NOISE_MODE_KEY = "mitemau.noiseSuppressionMode";

function readNoiseMode(): NoiseSuppressionMode {
  try {
    const stored = localStorage.getItem(NOISE_MODE_KEY);
    if (stored === "off" || stored === "browser" || stored === "rnnoise") return stored;
    // Migrate the earlier on/off checkbox.
    if (localStorage.getItem("mitemau.noiseSuppression") === "off") return "off";
  } catch {
    // Private browsing may reject storage; use the RNNoise default for this session.
  }
  return "rnnoise";
}

const VIDEO_QUALITY_KEY = "mitemau.videoQuality";

function readVideoQuality(): VideoQuality {
  try {
    const stored = localStorage.getItem(VIDEO_QUALITY_KEY);
    if (stored === "auto" || stored === "fhd60" || stored === "fhd30" || stored === "hd60" || stored === "hd30") {
      return stored;
    }
  } catch {
    // Private browsing may reject storage; use Auto for this session.
  }
  return "auto";
}

export default function CameraPreview({ publishing, liveStudio = false, onSendingChange, previewBadge, controlsTarget }: {
  publishing: BroadcastPublication | null;
  liveStudio?: boolean;
  onSendingChange?: (sending: boolean) => void;
  previewBadge?: ReactNode;
  controlsTarget?: HTMLElement | null;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const current = useRef<{ close: () => void } | null>(null);
  const builders = useRef<ReturnType<typeof createCameraObjectBuilders> | null>(null);
  const [status, setStatus] = useState("Stopped");
  const [error, setError] = useState("");
  const [appliedNoiseMode, setAppliedNoiseMode] = useState<NoiseSuppressionMode | null>(null);
  const [noiseMode, setNoiseMode] = useState<NoiseSuppressionMode>(readNoiseMode);
  const [appliedVideoQuality, setAppliedVideoQuality] = useState<VideoQuality | null>(null);
  const [videoQuality, setVideoQuality] = useState<VideoQuality>(readVideoQuality);
  const [videoInfo, setVideoInfo] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();

  useEffect(() => {
    onSendingChange?.(status === "Running" && publishing !== null);
    return () => onSendingChange?.(false);
  }, [onSendingChange, publishing, status]);

  useEffect(() => () => {
    const capture = current.current;
    current.current = null;
    capture?.close();
  }, []);

  function stop() {
    const capture = current.current;
    current.current = null;
    setAppliedNoiseMode(null);
    setAppliedVideoQuality(null);
    setVideoInfo("");
    capture?.close();
    if (videoRef.current) videoRef.current.srcObject = null;
    setStatus("Stopped");
  }

  async function start() {
    if (current.current) return;
    let stream: MediaStream | undefined;
    let video: ReturnType<typeof startVideoEncoding> | undefined;
    let audio: ReturnType<typeof startAudioEncoding> | undefined;
    let source: ReturnType<BroadcastPublication["acquire"]> | undefined;
    let rnnoise: RnnoiseTrack | undefined;
    let prepared: PreparedRnnoise | undefined;
    let appliedMode: NoiseSuppressionMode = noiseMode;
    if (publishing && noiseMode === "rnnoise") {
      try {
        // Must run before the first await so Chrome starts the context from the click.
        prepared = prepareRnnoiseContext();
      } catch (cause) {
        console.error("Could not create the RNNoise audio context", cause);
      }
    }
    const capture = {
      close() {
        rnnoise?.stop();
        void prepared?.context.close().catch(() => {});
        if (stream) stopCamera(stream);
        void video?.stop().catch(console.error);
        void audio?.stop().catch(console.error);
        source?.stop();
      },
    };
    current.current = capture;
    setStatus("Starting");
    setError("");

    try {
      stream = await startCamera(publishing !== null, noiseMode, videoQuality);
      if (current.current !== capture) {
        void prepared?.context.close().catch(() => {});
        stopCamera(stream);
        return;
      }
      const videoTrack = stream.getVideoTracks()[0];
      const videoConfig = await supportedVideoEncoderConfig(cameraEncoderConfig(videoTrack?.getSettings() ?? {}, videoQuality));
      if (current.current !== capture) return;
      setVideoInfo(`${videoConfig.width}×${videoConfig.height} @ ${videoConfig.framerate}fps · ${((videoConfig.bitrate ?? 0) / 1_000_000).toFixed(1)} Mbps target`);
      if (videoRef.current) videoRef.current.srcObject = stream;
      for (const track of stream.getTracks()) {
        track.addEventListener("ended", () => {
          if (current.current === capture) stop();
        }, { once: true });
      }
      if (publishing) {
        const microphone = stream.getAudioTracks()[0];
        if (!microphone) throw new Error("Microphone track missing");
        let audioTrack = microphone;
        let audioLatencyUs = 0;
        if (noiseMode === "rnnoise") {
          try {
            rnnoise = await createRnnoiseTrack(microphone, prepared);
            prepared = undefined;
            audioTrack = rnnoise.track;
            audioLatencyUs = rnnoise.latencyUs;
          } catch (cause) {
            prepared = undefined;
            console.error("Could not start RNNoise", cause);
            if (current.current !== capture) return;
            const fallback = await navigator.mediaDevices.getUserMedia({
              audio: microphoneConstraints("browser"),
            });
            const fallbackTrack = fallback.getAudioTracks()[0];
            if (!fallbackTrack) throw new Error("Fallback microphone track missing");
            stream.removeTrack(microphone);
            microphone.stop();
            stream.addTrack(fallbackTrack);
            audioTrack = fallbackTrack;
            appliedMode = "browser";
            setNoiseMode("browser");
            try {
              localStorage.setItem(NOISE_MODE_KEY, "browser");
            } catch {
              // The fallback still applies to this session.
            }
            setError("RNNoise could not start. Using browser noise suppression.");
          }
        }
        const tracks = builders.current ??= createCameraObjectBuilders(publishing.namespace);
        source = publishing.acquire([tracks.camera, tracks.audio]);
        await source.ready;
        if (current.current !== capture) return;

        const videoTime = createCaptureTimeline();
        const keyFrameInterval = Math.max(30, Math.round((videoConfig.framerate ?? 30) * 2));
        video = startVideoEncoding(stream, (chunk, metadata) => {
          if (current.current !== capture) return;
          const object = tracks.videoObject(chunk, metadata, videoTime.translate(chunk.timestamp));
          if (object) publishing.write(object);
        }, videoTime.observe, { config: videoConfig, keyFrameInterval });

        const audioTime = createCaptureTimeline();
        audio = startAudioEncoding(audioTrack, (chunk) => {
          if (current.current === capture) {
            publishing.write(tracks.audioObject(chunk, audioTime.translate(chunk.timestamp) - audioLatencyUs));
          }
        }, audioTime.observe);
        void Promise.race([video.done, audio.done]).then(() => {
          if (current.current === capture) stop();
        }).catch((cause) => {
          console.error("Could not encode camera or microphone", cause);
          if (current.current !== capture) return;
          setError("Could not encode camera or microphone.");
          stop();
        });
      }
      setAppliedNoiseMode(appliedMode);
      setAppliedVideoQuality(videoQuality);
      setStatus("Running");
    } catch (cause) {
      if (current.current !== capture) return;
      console.error("Could not start camera", cause);
      setError(cause instanceof DOMException && cause.name === "NotAllowedError"
        ? "Camera or microphone permission was denied."
        : "Could not start the camera.");
      stop();
    }
  }

  function changeNoiseMode(mode: NoiseSuppressionMode) {
    setNoiseMode(mode);
    try {
      localStorage.setItem(NOISE_MODE_KEY, mode);
    } catch {
      // Private browsing may reject storage; the choice still applies to this session.
    }
  }

  function changeVideoQuality(quality: VideoQuality) {
    setVideoQuality(quality);
    try {
      localStorage.setItem(VIDEO_QUALITY_KEY, quality);
    } catch {
      // Private browsing may reject storage; the choice still applies to this session.
    }
  }

  const controls = (
    <div className="studio-camera-controls">
      <h4><Video aria-hidden="true" className="studio-icon" />Camera &amp; microphone</h4>
      {error && <p role="alert">{error}</p>}
      {status === "Stopped" && <p role="status">Camera and microphone off</p>}
      {status === "Starting" && <p role="status">Starting camera</p>}
      {status === "Running" && publishing && <p role="status">Sending camera and microphone</p>}
      {status === "Running" && !publishing && <p className="preview-only" role="status">Local preview only — not sent to the stream</p>}
      {!publishing && status !== "Running" && <p className="preview-only">Camera check only. Nothing is sent to viewers.</p>}
      <label className="studio-voice-processing"
        title="Camera quality and target bitrate. The camera uses the closest mode it supports; the actual resolution, frame rate, and bitrate are shown after starting.">
        <span>Camera quality</span>
        <select value={videoQuality}
          onChange={(event) => changeVideoQuality(event.target.value as VideoQuality)}>
          <option value="auto">Auto (best)</option>
          {Object.entries(VIDEO_PRESETS).map(([value, preset]) => (
            <option key={value} value={value}>
              {preset.label} · {(preset.bitrate / 1_000_000).toFixed(1)} Mbps
            </option>
          ))}
        </select>
      </label>
      {publishing && <label className="studio-voice-processing"
        title="Noise suppression for speech. Browser uses the WebRTC processor; RNNoise is stronger and runs a local WebAssembly model. Echo cancellation and automatic gain stay on.">
        <span>Noise suppression</span>
        <select value={noiseMode}
          onChange={(event) => changeNoiseMode(event.target.value as NoiseSuppressionMode)}>
          <option value="off">Off</option>
          <option value="browser">Browser</option>
          <option value="rnnoise">RNNoise (strong)</option>
        </select>
      </label>}
      {status === "Running" && videoInfo && <p className="preview-only" role="status">{videoInfo}</p>}
      {status === "Running" && (appliedVideoQuality !== videoQuality || (publishing && appliedNoiseMode !== noiseMode))
        && <p className="preview-only" role="status">Restart the camera{publishing ? " and microphone" : ""} to apply this change.</p>}
      <div className="studio-actions">
        {status === "Stopped" && <button className={publishing ? "primary-action" : undefined} type="button" onClick={() => void start()}>
          {publishing ? "Start camera and microphone" : "Preview camera"}
        </button>}
        {status !== "Stopped" && <button type="button" onClick={stop}>
          {publishing ? "Stop camera and microphone" : "Stop preview"}
        </button>}
      </div>
    </div>
  );

  return (
    <section className="source-section studio-camera" aria-label="Camera and microphone">
      <div className="studio-preview-region">
        <div className="studio-preview" onPointerLeave={(event) => {
          if (event.pointerType === "mouse" && !event.currentTarget.querySelector(":focus-visible")) setDetailsOpen(false);
        }}>
          <video hidden={status === "Stopped"} ref={videoRef} aria-label="Local camera preview" autoPlay muted playsInline />
          {status === "Stopped" && <p>Camera preview off</p>}
          {previewBadge && <div className="studio-preview-badge">{previewBadge}</div>}
          {liveStudio && <>
            <button type="button" className="studio-preview-detail-toggle" aria-label="Preview status"
              aria-expanded={detailsOpen} aria-controls={detailsId}
              onPointerEnter={(event) => { if (event.pointerType === "mouse") setDetailsOpen(true); }}
              onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setDetailsOpen(true); }}
              onBlur={() => setDetailsOpen(false)}
              onClick={() => setDetailsOpen(open => !open)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && detailsOpen) {
                  event.stopPropagation();
                  setDetailsOpen(false);
                }
              }}>
              <Info aria-hidden="true" size={16} />
            </button>
            <div id={detailsId} className="studio-preview-details" hidden={!detailsOpen}>
              {status === "Running" ? publishing ? "Camera sending" : "Local check only"
                : status === "Starting" ? "Camera starting" : "Camera not sending"}
            </div>
          </>}
        </div>
      </div>
      {controlsTarget ? createPortal(controls, controlsTarget) : controls}
    </section>
  );
}
