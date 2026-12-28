import { describe, expect, it } from "vitest";
import { cameraEncoderConfig, screenEncoderConfig, VIDEO_CODEC } from "./videoEncoder";

describe("cameraEncoderConfig", () => {
  it("encodes FHD60 at High 4.2 and 5 Mbps", () => {
    const config = cameraEncoderConfig({ width: 1920, height: 1080, frameRate: 60 }, "fhd60");
    expect(config).toMatchObject({
      codec: VIDEO_CODEC,
      width: 1920,
      height: 1080,
      framerate: 60,
      bitrate: 5_000_000,
    });
    expect(VIDEO_CODEC).toBe("avc1.64002A");
  });

  it("scales the bitrate down when the camera only delivers 30fps", () => {
    const config = cameraEncoderConfig({ width: 1920, height: 1080, frameRate: 30 }, "auto");
    expect(config).toMatchObject({ width: 1920, height: 1080, framerate: 30, bitrate: 2_500_000 });
  });

  it("scales the bitrate for a 720p60 camera", () => {
    const config = cameraEncoderConfig({ width: 1280, height: 720, frameRate: 60 }, "fhd60");
    expect(config).toMatchObject({ width: 1280, height: 720, framerate: 60, bitrate: 2_222_222 });
  });

  it("caps a 4K camera to the selected preset", () => {
    const config = cameraEncoderConfig({ width: 3840, height: 2160, frameRate: 60 }, "hd60");
    expect(config).toMatchObject({ width: 1280, height: 720, framerate: 60, bitrate: 2_500_000 });
  });

  it("uses the FHD60 target when the camera reports no settings", () => {
    const config = cameraEncoderConfig({}, "auto");
    expect(config).toMatchObject({ width: 1920, height: 1080, framerate: 60, bitrate: 5_000_000 });
  });
});

describe("screenEncoderConfig", () => {
  it("keeps a 1080p capture at FHD30 with a 4 Mbps cap", () => {
    const config = screenEncoderConfig({ width: 1920, height: 1080 });
    expect(config).toMatchObject({
      codec: VIDEO_CODEC,
      width: 1920,
      height: 1080,
      bitrate: 4_000_000,
      framerate: 30,
    });
  });

  it("caps a 4K display at 1080p", () => {
    const config = screenEncoderConfig({ width: 3840, height: 2160 });
    expect(config).toMatchObject({ width: 1920, height: 1080, bitrate: 4_000_000, framerate: 30 });
  });

  it("keeps a 720p capture at native size", () => {
    const config = screenEncoderConfig({ width: 1280, height: 720 });
    expect(config).toMatchObject({ width: 1280, height: 720, bitrate: 1_843_200 });
  });

  it("uses a floor for small captures and keeps even dimensions", () => {
    const small = screenEncoderConfig({ width: 640, height: 360 });
    expect(small).toMatchObject({ width: 640, height: 360, bitrate: 1_000_000 });
    const odd = screenEncoderConfig({ width: 1001, height: 801 });
    expect(odd.width! % 2).toBe(0);
    expect(odd.height! % 2).toBe(0);
  });
});
