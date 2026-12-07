export type MicrophoneProcessing = {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
};

// Keep the WebRTC processing path (48 kHz mono) active and toggle only noise
// suppression. Disabling echo cancellation and gain control as well makes Chrome
// return the device's native format, such as 44.1 kHz stereo, which the Opus
// encoder configured for 48 kHz mono cannot consume.
export function microphoneProcessing(noiseSuppression: boolean): MicrophoneProcessing {
  return {
    echoCancellation: true,
    noiseSuppression,
    autoGainControl: true,
  };
}

export function microphoneConstraints(noiseSuppression: boolean): MediaTrackConstraints {
  return {
    sampleRate: 48000,
    channelCount: 1,
    ...microphoneProcessing(noiseSuppression),
  };
}

export async function startCamera(withMicrophone = false, noiseSuppression = true): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    video: true,
    audio: withMicrophone ? microphoneConstraints(noiseSuppression) : false,
  });
}

export function stopCamera(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}
