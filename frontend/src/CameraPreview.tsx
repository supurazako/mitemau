import { FullTrackName } from "moqtail";
import { Info, Video } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRnnoiseTrack, prepareRnnoiseContext } from "./lib/rnnoise";
import type { PreparedRnnoise, RnnoiseTrack } from "./lib/rnnoise";
import { cameraVideoConstraints, microphoneConstraints, stopCamera } from "./lib/camera";
import type { NoiseSuppressionMode } from "./lib/camera";
import { startVideoEncoding } from "./lib/videoEncoding";
import { cameraEncoderConfig, supportedVideoEncoderConfig, VIDEO_PRESETS } from "./lib/videoEncoder";
import type { VideoQuality } from "./lib/videoEncoder";
import type { BroadcastPublication } from "./lib/broadcastPublication";
import { startAudioEncoding } from "./lib/audioEncoding";
import { createAudioObjectBuilder } from "./lib/audioObjects";
import { createCaptureTimeline } from "./lib/mediaTiming";
import { createVideoObjectBuilder } from "./lib/videoObjects";

type CaptureState = "Stopped" | "Starting" | "Running";

function createCameraObjectBuilders(namespace: string) {
  const camera = FullTrackName.tryNew(namespace, "camera");
  const audio = FullTrackName.tryNew(namespace, "audio");
  return {
    namespace,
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

export default function CameraPreview({ publishing, liveStudio = false, previewBadge, controlsTarget, hidePreview = false, onPreviewStream }: {
  publishing: BroadcastPublication | null;
  liveStudio?: boolean;
  previewBadge?: ReactNode;
  controlsTarget?: HTMLElement | null;
  hidePreview?: boolean;
  onPreviewStream?: (stream: MediaStream | null) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewStreamRef = useRef(onPreviewStream);
  const cameraRef = useRef<{ close: () => void } | null>(null);
  const microphoneRef = useRef<{ close: () => void } | null>(null);
  const builders = useRef<ReturnType<typeof createCameraObjectBuilders> | null>(null);
  const [cameraStatus, setCameraStatus] = useState<CaptureState>("Stopped");
  const [microphoneStatus, setMicrophoneStatus] = useState<CaptureState>("Stopped");
  const [cameraError, setCameraError] = useState("");
  const [microphoneError, setMicrophoneError] = useState("");
  const [appliedNoiseMode, setAppliedNoiseMode] = useState<NoiseSuppressionMode | null>(null);
  const [noiseMode, setNoiseMode] = useState<NoiseSuppressionMode>(readNoiseMode);
  const [appliedVideoQuality, setAppliedVideoQuality] = useState<VideoQuality | null>(null);
  const [videoQuality, setVideoQuality] = useState<VideoQuality>(readVideoQuality);
  const [videoInfo, setVideoInfo] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();

  const cameraRunning = cameraStatus === "Running";
  const microphoneRunning = microphoneStatus === "Running";

  useEffect(() => {
    previewStreamRef.current = onPreviewStream;
  });

  useEffect(() => () => {
    const camera = cameraRef.current;
    cameraRef.current = null;
    camera?.close();
    previewStreamRef.current?.(null);
    const microphone = microphoneRef.current;
    microphoneRef.current = null;
    microphone?.close();
  }, []);

  function objectBuilders(publication: BroadcastPublication) {
    if (builders.current?.namespace !== publication.namespace) {
      builders.current = createCameraObjectBuilders(publication.namespace);
    }
    return builders.current;
  }

  function stopCameraCapture() {
    const capture = cameraRef.current;
    cameraRef.current = null;
    setAppliedVideoQuality(null);
    setVideoInfo("");
    capture?.close();
    if (capture) previewStreamRef.current?.(null);
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraStatus("Stopped");
  }

  function stopMicrophoneCapture() {
    const capture = microphoneRef.current;
    microphoneRef.current = null;
    setAppliedNoiseMode(null);
    capture?.close();
    setMicrophoneStatus("Stopped");
  }

  async function startCameraCapture() {
    if (cameraRef.current) return;
    let stream: MediaStream | undefined;
    let encoding: ReturnType<typeof startVideoEncoding> | undefined;
    let source: ReturnType<BroadcastPublication["acquire"]> | undefined;
    const capture = {
      close() {
        if (stream) stopCamera(stream);
        void encoding?.stop().catch(console.error);
        source?.stop();
      },
    };
    cameraRef.current = capture;
    setCameraStatus("Starting");
    setCameraError("");
    setVideoInfo("");

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: cameraVideoConstraints(videoQuality),
        audio: false,
      });
      if (cameraRef.current !== capture) {
        stopCamera(stream);
        return;
      }
      const videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack) throw new Error("Camera track missing");
      const videoConfig = await supportedVideoEncoderConfig(cameraEncoderConfig(videoTrack.getSettings(), videoQuality));
      if (cameraRef.current !== capture) return;
      setVideoInfo(`${videoConfig.width}×${videoConfig.height} @ ${videoConfig.framerate}fps · ${((videoConfig.bitrate ?? 0) / 1_000_000).toFixed(1)} Mbps target`);
      if (videoRef.current) videoRef.current.srcObject = stream;
      previewStreamRef.current?.(stream);
      videoTrack.addEventListener("ended", () => {
        if (cameraRef.current === capture) stopCameraCapture();
      }, { once: true });

      if (publishing) {
        const tracks = objectBuilders(publishing);
        source = publishing.acquire([tracks.camera]);
        await source.ready;
        if (cameraRef.current !== capture) return;

        const videoTime = createCaptureTimeline();
        const keyFrameInterval = Math.max(30, Math.round((videoConfig.framerate ?? 30) * 2));
        encoding = startVideoEncoding(stream, (chunk, metadata) => {
          if (cameraRef.current !== capture) return;
          const object = tracks.videoObject(chunk, metadata, videoTime.translate(chunk.timestamp));
          if (object) publishing.write(object);
        }, videoTime.observe, { config: videoConfig, keyFrameInterval });
        void encoding.done.then(() => {
          if (cameraRef.current === capture) stopCameraCapture();
        }).catch((cause) => {
          console.error("Could not encode camera", cause);
          if (cameraRef.current !== capture) return;
          setCameraError("Could not encode camera.");
          stopCameraCapture();
        });
      }
      setAppliedVideoQuality(videoQuality);
      setCameraStatus("Running");
    } catch (cause) {
      if (cameraRef.current !== capture) return;
      console.error("Could not start camera", cause);
      setCameraError(cause instanceof DOMException && cause.name === "NotAllowedError"
        ? "Camera permission was denied."
        : "Could not start the camera.");
      stopCameraCapture();
    }
  }

  async function startMicrophoneCapture() {
    if (microphoneRef.current) return;
    let prepared: PreparedRnnoise | undefined;
    if (noiseMode === "rnnoise") {
      try {
        // Must run before the first await so Chrome starts the context from the click.
        prepared = prepareRnnoiseContext();
      } catch (cause) {
        console.error("Could not create the RNNoise audio context", cause);
      }
    }
    let rawStream: MediaStream | undefined;
    let rnnoise: RnnoiseTrack | undefined;
    let encoding: ReturnType<typeof startAudioEncoding> | undefined;
    let source: ReturnType<BroadcastPublication["acquire"]> | undefined;
    let appliedMode: NoiseSuppressionMode = noiseMode;
    const capture = {
      close() {
        rnnoise?.stop();
        void prepared?.context.close().catch(() => {});
        if (rawStream) stopCamera(rawStream);
        void encoding?.stop().catch(console.error);
        source?.stop();
      },
    };
    microphoneRef.current = capture;
    setMicrophoneStatus("Starting");
    setMicrophoneError("");

    try {
      rawStream = await navigator.mediaDevices.getUserMedia({
        audio: microphoneConstraints(noiseMode),
        video: false,
      });
      if (microphoneRef.current !== capture) {
        stopCamera(rawStream);
        return;
      }
      const microphone = rawStream.getAudioTracks()[0];
      if (!microphone) throw new Error("Microphone track missing");
      microphone.addEventListener("ended", () => {
        if (microphoneRef.current === capture) stopMicrophoneCapture();
      }, { once: true });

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
          if (microphoneRef.current !== capture) return;
          const fallback = await navigator.mediaDevices.getUserMedia({
            audio: microphoneConstraints("browser"),
            video: false,
          });
          const fallbackTrack = fallback.getAudioTracks()[0];
          if (!fallbackTrack) throw new Error("Fallback microphone track missing");
          fallbackTrack.addEventListener("ended", () => {
            if (microphoneRef.current === capture) stopMicrophoneCapture();
          }, { once: true });
          rawStream.removeTrack(microphone);
          microphone.stop();
          rawStream.addTrack(fallbackTrack);
          audioTrack = fallbackTrack;
          appliedMode = "browser";
          setNoiseMode("browser");
          try {
            localStorage.setItem(NOISE_MODE_KEY, "browser");
          } catch {
            // The fallback still applies to this session.
          }
          setMicrophoneError("RNNoise could not start. Using browser noise suppression.");
        }
      }
      if (microphoneRef.current !== capture) return;

      if (publishing) {
        const tracks = objectBuilders(publishing);
        source = publishing.acquire([tracks.audio]);
        await source.ready;
        if (microphoneRef.current !== capture) return;

        const audioTime = createCaptureTimeline();
        encoding = startAudioEncoding(audioTrack, (chunk) => {
          if (microphoneRef.current === capture) {
            publishing.write(tracks.audioObject(chunk, audioTime.translate(chunk.timestamp) - audioLatencyUs));
          }
        }, audioTime.observe);
        void encoding.done.then(() => {
          if (microphoneRef.current === capture) stopMicrophoneCapture();
        }).catch((cause) => {
          console.error("Could not encode microphone", cause);
          if (microphoneRef.current !== capture) return;
          setMicrophoneError("Could not encode the microphone.");
          stopMicrophoneCapture();
        });
      }
      setAppliedNoiseMode(appliedMode);
      setMicrophoneStatus("Running");
    } catch (cause) {
      if (microphoneRef.current !== capture) return;
      console.error("Could not start microphone", cause);
      setMicrophoneError(cause instanceof DOMException && cause.name === "NotAllowedError"
        ? "Microphone permission was denied."
        : "Could not start the microphone.");
      stopMicrophoneCapture();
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

  const cameraStatusText = cameraStatus === "Stopped" ? "Off"
    : cameraStatus === "Starting" ? "Starting…"
      : publishing ? "Sending" : "Previewing (not sent)";
  const microphoneStatusText = microphoneStatus === "Stopped" ? "Off"
    : microphoneStatus === "Starting" ? "Starting…"
      : publishing ? "Sending" : "Checking (not sent)";

  const controls = (
    <div className="studio-camera-controls">
      <h4><Video aria-hidden="true" className="studio-icon" />Camera &amp; microphone</h4>
      {cameraError && <p role="alert">{cameraError}</p>}
      {microphoneError && <p role="alert">{microphoneError}</p>}
      <div className="studio-source-enable">
        <div className="studio-source-enable-label">
          <span className="studio-source-name">Camera</span>
          <span className="preview-only" role="status">{cameraStatusText}</span>
        </div>
        <button type="button" disabled={cameraStatus === "Starting"}
          onClick={() => { if (cameraRunning) stopCameraCapture(); else void startCameraCapture(); }}>
          {cameraStatus === "Starting" ? "Starting…" : cameraRunning ? "Disable camera" : "Enable camera"}
        </button>
      </div>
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
      {cameraRunning && videoInfo && <p className="preview-only" role="status">{videoInfo}</p>}
      {cameraRunning && appliedVideoQuality !== videoQuality
        && <p className="preview-only" role="status">Restart the camera to apply this change.</p>}

      <div className="studio-source-enable">
        <div className="studio-source-enable-label">
          <span className="studio-source-name">Microphone</span>
          <span className="preview-only" role="status">{microphoneStatusText}</span>
        </div>
        <button type="button" disabled={microphoneStatus === "Starting"}
          onClick={() => { if (microphoneRunning) stopMicrophoneCapture(); else void startMicrophoneCapture(); }}>
          {microphoneStatus === "Starting" ? "Starting…" : microphoneRunning ? "Disable microphone" : "Enable microphone"}
        </button>
      </div>
      <label className="studio-voice-processing"
        title="Noise suppression for speech. Browser uses the WebRTC processor; RNNoise is stronger and runs a local WebAssembly model. Echo cancellation and automatic gain stay on.">
        <span>Noise suppression</span>
        <select value={noiseMode}
          onChange={(event) => changeNoiseMode(event.target.value as NoiseSuppressionMode)}>
          <option value="off">Off</option>
          <option value="browser">Browser</option>
          <option value="rnnoise">RNNoise (strong)</option>
        </select>
      </label>
      {microphoneRunning && appliedNoiseMode !== noiseMode
        && <p className="preview-only" role="status">Restart the microphone to apply this change.</p>}
    </div>
  );

  return (
    <section className="source-section studio-camera" aria-label="Camera and microphone">
      {!hidePreview && <div className="studio-preview-region">
        <div className="studio-preview" onPointerLeave={(event) => {
          if (event.pointerType === "mouse" && !event.currentTarget.querySelector(":focus-visible")) setDetailsOpen(false);
        }}>
          <video hidden={cameraStatus === "Stopped"} ref={videoRef} aria-label="Local camera preview" autoPlay muted playsInline />
          {cameraStatus === "Stopped" && <p>Camera preview off</p>}
          {cameraStatus === "Starting" && <p>Starting camera…</p>}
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
              {cameraStatus === "Running" ? publishing ? "Camera sending" : "Local check only"
                : cameraStatus === "Starting" ? "Camera starting" : "Camera not sending"}
            </div>
          </>}
        </div>
      </div>}
      {controlsTarget ? createPortal(controls, controlsTarget) : controls}
    </section>
  );
}
