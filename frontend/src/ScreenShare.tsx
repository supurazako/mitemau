import { FullTrackName } from "moqtail";
import { MonitorUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { BroadcastPublication } from "./lib/broadcastPublication";
import { createCaptureTimeline } from "./lib/mediaTiming";
import { setScreenActive } from "./lib/streamSources";
import { startVideoEncoding } from "./lib/videoEncoding";
import { screenEncoderConfig, supportedVideoEncoderConfig } from "./lib/videoEncoder";
import { createVideoObjectBuilder } from "./lib/videoObjects";

export default function ScreenShare({ publishing, streamID, controlsTarget, onPreviewStream }: {
  publishing: BroadcastPublication;
  streamID: string;
  controlsTarget?: HTMLElement | null;
  onPreviewStream?: (stream: MediaStream | null) => void;
}) {
  const { namespace } = publishing;
  const builder = useRef<{
    namespace: string;
    build: ReturnType<typeof createVideoObjectBuilder>;
  } | null>(null);
  const current = useRef<{ close: () => void } | null>(null);
  const previewStreamRef = useRef(onPreviewStream);
  const [status, setStatus] = useState("Screen not shared");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    previewStreamRef.current = onPreviewStream;
  });

  useEffect(() => () => {
    const share = current.current;
    current.current = null;
    share?.close();
  }, []);

  function stop() {
    const share = current.current;
    current.current = null;
    share?.close();
    setStatus("Screen not shared");
  }

  async function start() {
    if (current.current) return;
    setError(null);
    setStatus("Choosing a screen");

    let stream: MediaStream | undefined;
    let encoding: ReturnType<typeof startVideoEncoding> | undefined;
    let source: ReturnType<BroadcastPublication["acquire"]> | undefined;
    let screenReported = false;
    let reportQueue = Promise.resolve();
    const reportScreen = (active: boolean) => {
      reportQueue = reportQueue
        .then(() => setScreenActive(streamID, active))
        .catch((error) => { console.error("Could not update the screen source", error); });
    };
    const share = {
      close() {
        if (screenReported) {
          screenReported = false;
          reportScreen(false);
        }
        console.info("[screen publish] stopped", { namespace });
        source?.stop();
        stream?.getTracks().forEach((track) => track.stop());
        previewStreamRef.current?.(null);
        void encoding?.stop().catch(console.error);
      },
    };
    current.current = share;

    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { max: 1920 },
          height: { max: 1080 },
          frameRate: { max: 30 },
        },
        audio: false,
      });
      if (current.current !== share) {
        share.close();
        return;
      }

      const display = stream.getVideoTracks()[0];
      if (!display || display.readyState !== "live") {
        throw new Error("Screen capture ended before sharing started");
      }

      display.addEventListener("ended", () => {
        if (current.current === share) stop();
      }, { once: true });
      previewStreamRef.current?.(stream);

      const name = FullTrackName.tryNew(namespace, "screen");
      source = publishing.acquire([name]);
      await source.ready;
      if (current.current !== share) return;
      console.info("[screen publish] track registered", { namespace });
      // Reusing a track name also reuses its location sequence at the relay.
      if (builder.current?.namespace !== namespace) {
        builder.current = { namespace, build: createVideoObjectBuilder(name) };
      }
      const buildObject = builder.current.build;
      const timeline = createCaptureTimeline();
      const config = await supportedVideoEncoderConfig(screenEncoderConfig(display.getSettings()));
      if (current.current !== share) return;
      console.info("[screen publish] encoder", {
        width: config.width,
        height: config.height,
        bitrate: config.bitrate,
        framerate: config.framerate,
      });
      encoding = startVideoEncoding(stream, (chunk, metadata) => {
        if (current.current !== share) return;
        const object = buildObject(chunk, metadata, timeline.translate(chunk.timestamp));
        if (object) {
          publishing.write(object);
          if (chunk.type === "key") console.info("[screen publish] keyframe queued", {
            namespace, groupId: String(object.groupId), bytes: object.payload?.byteLength,
          });
        }
      }, timeline.observe, { config, keyFrameInterval: 60 });
      screenReported = true;
      reportScreen(true);
      setStatus("Sharing screen");

      await encoding.done;
      if (current.current === share) stop();
    } catch (cause) {
      if (current.current !== share) return;
      if (cause instanceof DOMException && cause.name === "NotAllowedError") {
        setError("Screen sharing was cancelled or permission was denied.");
      } else {
        console.error("Screen sharing failed", cause);
        setError("Could not share the screen.");
      }
      stop();
    }
  }

  const controls = (
    <section className="source-section studio-screen" aria-label="Screen sharing">
      <h4><MonitorUp aria-hidden="true" className="studio-icon" />Screen sharing</h4>
      <p role="status">{status}</p>
      {error && <p role="alert">{error}</p>}
      {status === "Screen not shared" && <button type="button" onClick={() => void start()}>
        Share screen
      </button>}
      {status === "Sharing screen" && <button type="button" onClick={stop}>
        Stop sharing screen
      </button>}
    </section>
  );
  return controlsTarget ? createPortal(controls, controlsTarget) : controls;
}
