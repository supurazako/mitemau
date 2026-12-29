import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

function BoundVideo({ stream, className, label }: { stream: MediaStream; className: string; label: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    return () => {
      if (video.srcObject === stream) video.srcObject = null;
    };
  }, [stream]);
  return <video ref={videoRef} className={className} aria-label={label} autoPlay muted playsInline />;
}

export default function StudioPreviewScene({ camera, screen, previewBadge }: {
  camera: MediaStream | null;
  screen: MediaStream | null;
  previewBadge?: ReactNode;
}) {
  return (
    <div className="studio-preview studio-scene">
      {screen && <BoundVideo key="screen" stream={screen} className="scene-screen" label="Local screen share preview" />}
      {camera && <BoundVideo key="camera" stream={camera} className={screen ? "scene-camera scene-camera-inset" : "scene-camera"} label="Local camera preview" />}
      {!screen && !camera && <p>Camera preview off</p>}
      {previewBadge && <div className="studio-preview-badge">{previewBadge}</div>}
    </div>
  );
}
