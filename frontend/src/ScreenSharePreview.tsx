import { MonitorUp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

type PreviewStatus = "idle" | "choosing" | "previewing";

export default function ScreenSharePreview({ hidePreview = false, onPreviewStream }: {
  hidePreview?: boolean;
  onPreviewStream?: (stream: MediaStream | null) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previewStreamRef = useRef(onPreviewStream);
  const mounted = useRef(true);
  const headingId = useId();
  const [status, setStatus] = useState<PreviewStatus>("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    previewStreamRef.current = onPreviewStream;
  });

  function releasePreview() {
    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((track) => track.stop());
    if (stream) previewStreamRef.current?.(null);
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      releasePreview();
    };
  }, []);

  function stop() {
    releasePreview();
    setStatus("idle");
  }

  async function start() {
    if (status !== "idle") return;
    setError("");
    setStatus("choosing");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 30 } },
        audio: false,
      });
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const display = stream.getVideoTracks()[0];
      if (!display) throw new Error("Screen capture did not return a video track");
      display.addEventListener("ended", () => {
        if (streamRef.current === stream) stop();
      }, { once: true });
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      previewStreamRef.current?.(stream);
      setStatus("previewing");
    } catch (cause) {
      stream?.getTracks().forEach((track) => track.stop());
      if (!mounted.current) return;
      if (cause instanceof DOMException && cause.name === "NotAllowedError") {
        setError("Screen sharing was cancelled or permission was denied.");
      } else {
        console.error("Could not preview the screen", cause);
        setError("Could not preview the screen.");
      }
      setStatus("idle");
    }
  }

  const previewing = status === "previewing";
  return (
    <section className="studio-panel studio-screen-preview" aria-labelledby={headingId}>
      <header className="studio-panel-head">
        <h4 id={headingId}><MonitorUp aria-hidden="true" className="studio-icon" />Screen share</h4>
      </header>
      {hidePreview
        ? <p className="preview-only" role="status">{previewing ? "Screen share on" : status === "choosing" ? "Choosing a screen…" : "Screen share off"}</p>
        : <div className="studio-preview">
          <video hidden={!previewing} ref={videoRef} aria-label="Local screen share preview" autoPlay muted playsInline />
          {!previewing && <p>{status === "choosing" ? "Choosing a screen…" : "Screen share off"}</p>}
        </div>}
      {error && <p role="alert">{error}</p>}
      <div className="studio-actions">
        {previewing
          ? <button type="button" onClick={stop}>Stop screen share</button>
          : <button type="button" disabled={status === "choosing"} onClick={() => void start()}>
              {status === "choosing" ? "Choosing a screen…" : "Start screen share"}
            </button>}
      </div>
    </section>
  );
}
