import { createVideoEncoder, encodeVideoFrames } from "./videoEncoder";
import { createVideoFrameReader } from "./videoFrames";

export type VideoEncodingSession = {
  done: Promise<void>;
  stop: () => Promise<void>;
};

export type VideoEncodingOptions = {
  config?: VideoEncoderConfig;
  keyFrameInterval?: number;
};

export function startVideoEncoding(
  stream: MediaStream,
  onOutput: EncodedVideoChunkOutputCallback,
  onCapture: (timestamp: number) => void,
  options: VideoEncodingOptions = {},
): VideoEncodingSession {
  const encoder = createVideoEncoder(onOutput, options.config);

  let reader: ReadableStreamDefaultReader<VideoFrame>;

  try {
    reader = createVideoFrameReader(stream);
  } catch (error) {
    encoder.close();
    throw error;
  }

  let cancelTask: Promise<void> | null = null;

  function cancelReading(): Promise<void> {
    cancelTask ??= reader.cancel();
    return cancelTask;
  }

  const done = (async () => {
    try {
      await encodeVideoFrames(reader, encoder, onCapture, options.keyFrameInterval);
      await encoder.flush();
    } finally {
      try {
        await cancelReading();
      } finally {
        reader.releaseLock();

        if (encoder.state !== "closed") {
          encoder.close();
        }
      }
    }
  })();

  return {
    done,
    async stop() {
      await cancelReading();
      await done;
    },
  };
}
