export const CAMERA_VIDEO_CODEC = "avc1.42E01F";

export const CAMERA_ENCODER_CONFIG: VideoEncoderConfig = {
  codec: CAMERA_VIDEO_CODEC,
  width: 640,
  height: 360,
  bitrate: 300_000,
  framerate: 25,
  latencyMode: "realtime",
  avc: { format: "avc" },
};

type ScreenSettings = {
  width?: number;
  height?: number;
};

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

// Screen content needs more pixels and bits than a talking-head camera. Cap at
// 720p to stay inside H.264 level 3.1, which the viewer decoder advertises.
export function screenEncoderConfig(settings: ScreenSettings): VideoEncoderConfig {
  const sourceWidth = settings.width && settings.width > 0 ? settings.width : 1280;
  const sourceHeight = settings.height && settings.height > 0 ? settings.height : 720;
  const scale = Math.min(1, 1280 / sourceWidth, 720 / sourceHeight);
  const width = even(sourceWidth * scale);
  const height = even(sourceHeight * scale);
  const bitrate = Math.min(2_000_000, Math.max(800_000, Math.round(width * height * 2.2)));
  return {
    codec: CAMERA_VIDEO_CODEC,
    width,
    height,
    bitrate,
    framerate: 15,
    latencyMode: "realtime",
    avc: { format: "avc" },
  };
}

export function createVideoEncoder(
  onOutput: EncodedVideoChunkOutputCallback,
  config: VideoEncoderConfig = CAMERA_ENCODER_CONFIG,
): VideoEncoder {
  const encoder = new VideoEncoder({
    output: onOutput,
    error(error) {
      console.error("Video encoding failed", error);
    },
  });

  encoder.configure(config);

  return encoder;
}

export async function encodeVideoFrames(
  reader: ReadableStreamDefaultReader<VideoFrame>,
  encoder: VideoEncoder,
  onCapture: (timestamp: number) => void,
  keyFrameInterval = 50,
): Promise<void> {
  let frameCount = 0;

  while (true) {
    const { value: frame, done } = await reader.read();

    if (done) return;

    try {
      if (encoder.encodeQueueSize >= 2) continue;

      onCapture(frame.timestamp);
      encoder.encode(frame, {
        keyFrame: frameCount % keyFrameInterval === 0,
      });

      frameCount++;
    } finally {
      frame.close();
    }
  }
}
