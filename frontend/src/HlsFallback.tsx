import { useEffect, useRef, useState } from "react";

// HLS fallback player for viewers whose MoQ path failed. The badge states which
// path is active and the retry action returns to MoQ without a page reload.
export default function HlsFallback({ src, onRetryMoq }: { src: string; onRetryMoq: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<"connecting" | "playing" | "failed">("connecting");
  const [detail, setDetail] = useState("Connecting HLS");
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    let destroyed = false;
    let instance: { destroy: () => void } | undefined;
    void (async () => {
      const element = video.current;
      if (!element) return;
      try {
        const module = await import("hls.js");
        const Hls = module.default;
        if (destroyed) return;
        if (Hls.isSupported()) {
          const hls = new Hls({ liveSyncDurationCount: 3 });
          instance = hls;
          hls.on(Hls.Events.MANIFEST_PARSED, () => { if (!destroyed) { setStatus("playing"); setDetail("Playing via HLS"); } });
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (!destroyed && data.fatal) { setStatus("failed"); setDetail("HLS playback failed"); }
          });
          hls.loadSource(src);
          hls.attachMedia(element);
          void element.play().catch(() => {});
        } else if (element.canPlayType("application/vnd.apple.mpegurl")) {
          element.src = src;
          element.play().then(() => { if (!destroyed) { setStatus("playing"); setDetail("Playing via HLS"); } })
            .catch(() => { if (!destroyed) { setStatus("failed"); setDetail("HLS playback failed"); } });
        } else {
          setStatus("failed");
          setDetail("This browser cannot play HLS");
        }
      } catch {
        if (!destroyed) { setStatus("failed"); setDetail("Could not load the HLS player"); }
      }
    })();
    return () => { destroyed = true; instance?.destroy(); };
  }, [src]);

  return (
    <div className="hls-fallback">
      <video ref={video} aria-label="HLS fallback video" autoPlay playsInline muted={muted} controls />
      <div className="hls-fallback-bar" role="group" aria-label="Fallback playback">
        <span className="hls-badge" role="status">HLS · {detail}</span>
        <div className="hls-fallback-actions">
          <button type="button" onClick={() => setMuted((value) => !value)}>{muted ? "Enable sound" : "Mute"}</button>
          <button type="button" onClick={onRetryMoq}>Try MoQ again</button>
        </div>
      </div>
      {status === "failed" && <p role="alert">Could not switch to HLS. Try MoQ again or reload the page.</p>}
    </div>
  );
}
