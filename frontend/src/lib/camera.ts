export type MicrophoneProcessing = {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
};

export const defaultMicrophoneProcessing: MicrophoneProcessing = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

export const unprocessedMicrophone: MicrophoneProcessing = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

export function microphoneProcessing(enabled: boolean): MicrophoneProcessing {
  return enabled ? defaultMicrophoneProcessing : unprocessedMicrophone;
}

export function microphoneConstraints(enabled: boolean): MediaTrackConstraints {
  return {
    sampleRate: 48000,
    channelCount: 1,
    ...microphoneProcessing(enabled),
  };
}

export async function startCamera(withMicrophone = false, voiceProcessing = true): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    video: true,
    audio: withMicrophone ? microphoneConstraints(voiceProcessing) : false,
  });
}

export async function applyMicrophoneProcessing(stream: MediaStream, enabled: boolean): Promise<void> {
  const track = stream.getAudioTracks()[0];
  if (!track) return;
  await track.applyConstraints(microphoneProcessing(enabled));
}

export function stopCamera(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}
