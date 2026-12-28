import { requestedVideoPreset } from "./videoEncoder";
import type { VideoQuality } from "./videoEncoder";

export type NoiseSuppressionMode = "off" | "browser" | "rnnoise";

export type MicrophoneProcessing = {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
};

// Keep the WebRTC processing path (48 kHz mono) active in every mode. Disabling
// echo cancellation and gain control as well makes Chrome return the device's
// native format, such as 44.1 kHz stereo, which the Opus encoder configured for
// 48 kHz mono cannot consume. RNNoise replaces only the noise suppressor.
export function microphoneProcessing(mode: NoiseSuppressionMode): MicrophoneProcessing {
  return {
    echoCancellation: true,
    noiseSuppression: mode === "browser",
    autoGainControl: true,
  };
}

export function microphoneConstraints(mode: NoiseSuppressionMode): MediaTrackConstraints {
  return {
    sampleRate: 48000,
    channelCount: 1,
    ...microphoneProcessing(mode),
  };
}

export function cameraVideoConstraints(quality: VideoQuality = "auto"): MediaTrackConstraints {
  const preset = requestedVideoPreset(quality);
  return {
    width: { ideal: preset.width },
    height: { ideal: preset.height },
    frameRate: { ideal: preset.frameRate },
  };
}

export async function startCamera(
  withMicrophone = false,
  mode: NoiseSuppressionMode = "browser",
  quality: VideoQuality = "auto",
): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    video: cameraVideoConstraints(quality),
    audio: withMicrophone ? microphoneConstraints(mode) : false,
  });
}

export function stopCamera(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}
