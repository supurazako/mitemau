// H.264 High profile, level 4.2: 1080p60 needs level 4.2.
export const VIDEO_CODEC = "avc1.64002A";

export type VideoQuality = "auto" | "fhd60" | "fhd30" | "hd60" | "hd30";

export type VideoPreset = {
  label: string;
  width: number;
  height: number;
  frameRate: number;
  bitrate: number;
};

export const VIDEO_PRESETS: Record<Exclude<VideoQuality, "auto">, VideoPreset> = {
  fhd60: { label: "FHD 60fps", width: 1920, height: 1080, frameRate: 60, bitrate: 5_000_000 },
  fhd30: { label: "FHD 30fps", width: 1920, height: 1080, frameRate: 30, bitrate: 3_000_000 },
  hd60: { label: "HD 60fps", width: 1280, height: 720, frameRate: 60, bitrate: 2_500_000 },
  hd30: { label: "HD 30fps", width: 1280, height: 720, frameRate: 30, bitrate: 1_500_000 },
};

export function requestedVideoPreset(quality: VideoQuality): VideoPreset {
  return quality === "auto" ? VIDEO_PRESETS.fhd60 : VIDEO_PRESETS[quality];
}

type VideoSettings = {
  width?: number;
  height?: number;
  frameRate?: number;
};

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

export const DEFAULT_VIDEO_ENCODER_CONFIG: VideoEncoderConfig = {
  codec: VIDEO_CODEC,
  width: 1920,
  height: 1080,
  bitrate: 5_000_000,
  framerate: 60,
  latencyMode: "realtime",
  avc: { format: "avc" },
};

const FALLBACK_VIDEO_CODECS = [VIDEO_CODEC, "avc1.4D402A", "avc1.42E02A"];

// Prefer High 4.2, but fall back to Main/Baseline 4.2 where the encoder does not
// support High. Viewers still configure their decoder as High 4.2; that decoder
// reads the lower-profile stream through the SPS/PPS description.
export async function supportedVideoEncoderConfig(config: VideoEncoderConfig): Promise<VideoEncoderConfig> {
  if (typeof VideoEncoder === "undefined" || typeof VideoEncoder.isConfigSupported !== "function") return config;
  for (const codec of FALLBACK_VIDEO_CODECS) {
    const candidate = { ...config, codec };
    try {
      const support = await VideoEncoder.isConfigSupported(candidate);
      if (support.supported) return candidate;
    } catch {
      // Try the next profile/level.
    }
  }
  return config;
}

// Derive the camera encoder from what the camera actually delivered. A camera
// that only provides 720p30 still works; the bitrate follows the real pixels and
// frame rate instead of promising FHD60 at an unreachable size.
export function cameraEncoderConfig(settings: VideoSettings, quality: VideoQuality): VideoEncoderConfig {
  const requested = requestedVideoPreset(quality);
  const sourceWidth = settings.width && settings.width > 0 ? settings.width : requested.width;
  const sourceHeight = settings.height && settings.height > 0 ? settings.height : requested.height;
  const scale = Math.min(1, requested.width / sourceWidth, requested.height / sourceHeight);
  const width = even(sourceWidth * scale);
  const height = even(sourceHeight * scale);
  const deliveredFps = settings.frameRate && settings.frameRate > 0 ? Math.round(settings.frameRate) : requested.frameRate;
  const frameRate = Math.max(1, Math.min(requested.frameRate, deliveredFps));
  const pixelRatio = (width * height) / (requested.width * requested.height);
  const fpsRatio = frameRate / requested.frameRate;
  const bitrate = Math.max(300_000, Math.min(requested.bitrate, Math.round(requested.bitrate * pixelRatio * fpsRatio)));
  return {
    codec: VIDEO_CODEC,
    width,
    height,
    bitrate,
    framerate: frameRate,
    latencyMode: "realtime",
    avc: { format: "avc" },
  };
}

// Screen content needs more pixels and bits than a talking-head camera. Cap at
// 1080p30: text stays sharp without paying for a 60fps screen stream.
export function screenEncoderConfig(settings: VideoSettings): VideoEncoderConfig {
  const sourceWidth = settings.width && settings.width > 0 ? settings.width : 1920;
  const sourceHeight = settings.height && settings.height > 0 ? settings.height : 1080;
  const scale = Math.min(1, 1920 / sourceWidth, 1080 / sourceHeight);
  const width = even(sourceWidth * scale);
  const height = even(sourceHeight * scale);
  const bitrate = Math.min(4_000_000, Math.max(1_000_000, Math.round(width * height * 2)));
  return {
    codec: VIDEO_CODEC,
    width,
    height,
    bitrate,
    framerate: 30,
    latencyMode: "realtime",
    avc: { format: "avc" },
  };
}

export function createVideoEncoder(
  onOutput: EncodedVideoChunkOutputCallback,
  config: VideoEncoderConfig = DEFAULT_VIDEO_ENCODER_CONFIG,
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
  keyFrameInterval = 120,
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
