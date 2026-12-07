import { RnnoiseWorkletNode, loadRnnoise } from "@sapphi-red/web-noise-suppressor";
import rnnoiseWorkletPath from "@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url";
import rnnoiseWasmPath from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url";
import rnnoiseSimdWasmPath from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url";

// The worklet buffers 128-sample render quanta into 480-sample RNNoise frames
// and writes each frame 1280 samples behind the input. At 48 kHz that is 26.7ms.
export const RNNOISE_LATENCY_US = Math.round((1280 / 48_000) * 1_000_000);
// RNNoise's default model outputs speech roughly 6 dB below its input. Restore
// the level before Opus so switching modes does not change the perceived volume.
const RNNOISE_MAKEUP_GAIN = 2;

export type RnnoiseTrack = {
  track: MediaStreamTrack;
  latencyUs: number;
  stop: () => void;
};

export type PreparedRnnoise = {
  context: AudioContext;
  ready: Promise<void>;
};

/**
 * Create and resume the RNNoise context synchronously from a user gesture.
 * Call this before awaiting getUserMedia; otherwise Chrome may keep a context
 * created after the await suspended, producing a silent processed track.
 */
export function prepareRnnoiseContext(): PreparedRnnoise {
  const context = new AudioContext({ sampleRate: 48_000, latencyHint: "interactive" });
  const ready = context.resume();
  return { context, ready };
}

let wasmBinary: Promise<ArrayBuffer> | undefined;

function loadBinary(): Promise<ArrayBuffer> {
  wasmBinary ??= loadRnnoise({ url: rnnoiseWasmPath, simdUrl: rnnoiseSimdWasmPath }).catch((error) => {
    wasmBinary = undefined;
    throw error;
  });
  return wasmBinary;
}

export async function createRnnoiseTrack(
  microphone: MediaStreamTrack,
  prepared?: PreparedRnnoise,
): Promise<RnnoiseTrack> {
  const binary = await loadBinary();
  const { context, ready } = prepared ?? prepareRnnoiseContext();
  try {
    await ready;
    if (context.sampleRate !== 48_000) throw new Error("RNNoise requires a 48 kHz audio context");
    if (context.state !== "running") throw new Error("RNNoise audio context is not running");
    await context.audioWorklet.addModule(rnnoiseWorkletPath);
    const source = context.createMediaStreamSource(new MediaStream([microphone]));
    const node = new RnnoiseWorkletNode(context, { maxChannels: 1, wasmBinary: binary });
    const gain = context.createGain();
    gain.gain.value = RNNOISE_MAKEUP_GAIN;
    const destination = context.createMediaStreamDestination();
    destination.channelCount = 1;
    destination.channelCountMode = "explicit";
    source.connect(node);
    node.connect(gain);
    gain.connect(destination);
    const track = destination.stream.getAudioTracks()[0];
    if (!track) throw new Error("RNNoise did not produce an audio track");
    let stopped = false;
    return {
      track,
      latencyUs: RNNOISE_LATENCY_US,
      stop() {
        if (stopped) return;
        stopped = true;
        try { source.disconnect(); } catch { /* already disconnected */ }
        try { node.disconnect(); } catch { /* already disconnected */ }
        try { gain.disconnect(); } catch { /* already disconnected */ }
        node.destroy();
        for (const output of destination.stream.getTracks()) output.stop();
        void context.close().catch(() => {});
      },
    };
  } catch (error) {
    void context.close().catch(() => {});
    throw error;
  }
}
