# Microphone noise suppression

The broadcaster chooses one of three modes in the studio:

- **Off** sends the microphone without noise suppression.
- **Browser** uses the browser's WebRTC noise suppressor.
- **RNNoise (strong)** runs RNNoise in an AudioWorklet before Opus encoding.

The choice is stored per browser in `localStorage` and applies when the
microphone starts. Changing it while sending asks for a microphone restart.

## Capture format

All modes request 48 kHz mono and keep echo cancellation and automatic gain
control enabled. If echo cancellation and gain control are also disabled, Chrome
returns the device's native format, such as 44.1 kHz stereo, which the Opus
encoder configured for 48 kHz mono cannot consume. RNNoise therefore replaces
only the browser noise suppressor.

## RNNoise chain

`frontend/src/lib/rnnoise.ts` loads the RNNoise WebAssembly binary (SIMD when
available), registers the worklet, and connects:

`microphone -> RnnoiseWorkletNode -> gain (2.0) -> MediaStreamAudioDestination`

- The worklet buffers 128-sample render quanta into 480-sample RNNoise frames.
  Its output is delayed by 1280 samples (26.7 ms at 48 kHz); the capture
  timeline subtracts that delay so audio stays aligned with video.
- Chrome only starts the audio context from a user gesture. The studio creates
  and resumes it before `getUserMedia`, so a slow permission prompt cannot leave
  the context suspended and the processed track silent.
- The default model outputs speech roughly 6 dB below the input, so the gain
  stage restores the level before Opus.
- If the worklet, WebAssembly, or 48 kHz audio context cannot start, the
  broadcaster falls back to browser noise suppression and reports it.

Measured with synthetic speech and pink noise (~11 dB SNR), the browser
suppressor lowered the noise floor (20 ms p10) from -29.1 to -46.8 dBFS. RNNoise
with the 6 dB makeup gain lowered it to -48.6 dBFS while keeping speech (p90) at
-12.0 dBFS, matching the -12.1 dBFS input. Load time was about 86-126 ms.

The RNNoise path adds about 27 ms of audio processing latency; the capture
timeline compensates for the fixed worklet delay. Audio/video sync and CPU cost
still need verification on real devices.
