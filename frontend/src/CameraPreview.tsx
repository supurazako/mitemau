import { FullTrackName } from "moqtail";
import { useEffect, useRef, useState } from "react";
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

export default function CameraPreview({ publishing }: { publishing: BroadcastPublication | null }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const current = useRef<{ close: () => void } | null>(null);
  const builders = useRef<ReturnType<typeof createCameraObjectBuilders> | null>(null);
  const [status, setStatus] = useState("Stopped");
  const [error, setError] = useState("");

  useEffect(() => () => {
    const capture = current.current;
    current.current = null;
    capture?.close();
  }, []);

  function stop() {
    const capture = current.current;
    current.current = null;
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
      stream = await startCamera(publishing !== null);
      if (current.current !== capture) {
        stopCamera(stream);
        return;
      }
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

  return (
    <section aria-label="Camera and microphone">
      <h4>2. Camera &amp; microphone</h4>
      {error && <p role="alert">{error}</p>}
      {status === "Starting" && <p role="status">Starting camera</p>}
      {status === "Running" && publishing && <p className="live-badge">Sending camera and microphone</p>}
      <video hidden={status === "Stopped"} ref={videoRef} aria-label="Local camera preview" autoPlay muted playsInline />
      <div className="studio-actions">
        <button className={publishing ? "primary-action" : undefined} type="button"
          disabled={status !== "Stopped"} onClick={() => void start()}>
          {publishing ? "Start camera and microphone" : "Preview camera"}
        </button>
        {status !== "Stopped" && <button type="button" onClick={stop}>
          {publishing ? "Stop camera and microphone" : "Stop preview"}
        </button>}
      </div>
    </section>
  );
}
