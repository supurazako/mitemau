import { FullTrackName } from "moqtail";
import { Info, Video } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { startCamera, stopCamera } from "./lib/camera";
import { startVideoEncoding } from "./lib/videoEncoding";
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
  const [appliedNoiseSuppression, setAppliedNoiseSuppression] = useState<boolean | null>(null);
  const [noiseSuppression, setNoiseSuppression] = useState(() => {
    try {
      return localStorage.getItem("mitemau.noiseSuppression") !== "off";
    } catch {
      return true;
    }
  });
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
    setAppliedNoiseSuppression(null);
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
    const capture = {
      close() {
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
      stream = await startCamera(publishing !== null, noiseSuppression);
      if (current.current !== capture) {
        stopCamera(stream);
        return;
      }
      setAppliedNoiseSuppression(noiseSuppression);
      if (videoRef.current) videoRef.current.srcObject = stream;
      for (const track of stream.getTracks()) {
        track.addEventListener("ended", () => {
          if (current.current === capture) stop();
        }, { once: true });
      }
      if (publishing) {
        const microphone = stream.getAudioTracks()[0];
        if (!microphone) throw new Error("Microphone track missing");
        const tracks = builders.current ??= createCameraObjectBuilders(publishing.namespace);
        source = publishing.acquire([tracks.camera, tracks.audio]);
        await source.ready;
        if (current.current !== capture) return;

        const videoTime = createCaptureTimeline();
        video = startVideoEncoding(stream, (chunk, metadata) => {
          if (current.current !== capture) return;
          const object = tracks.videoObject(chunk, metadata, videoTime.translate(chunk.timestamp));
          if (object) publishing.write(object);
        }, videoTime.observe);

        const audioTime = createCaptureTimeline();
        audio = startAudioEncoding(microphone, (chunk) => {
          if (current.current === capture) {
            publishing.write(tracks.audioObject(chunk, audioTime.translate(chunk.timestamp)));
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

  function changeNoiseSuppression(enabled: boolean) {
    setNoiseSuppression(enabled);
    try {
      localStorage.setItem("mitemau.noiseSuppression", enabled ? "on" : "off");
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
      {publishing && <label className="studio-voice-processing"
        title="Browser noise suppression for speech. Echo cancellation and automatic gain remain on. Turn off if it removes wanted sound.">
        <input type="checkbox" checked={noiseSuppression}
          onChange={(event) => changeNoiseSuppression(event.target.checked)} />
        Noise suppression
      </label>}
      {status === "Running" && publishing && appliedNoiseSuppression !== noiseSuppression
        && <p className="preview-only" role="status">Restart the microphone to apply this change.</p>}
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
