import { describe, expect, it } from "vitest";
import { screenEncoderConfig } from "./videoEncoder";

describe("screenEncoderConfig", () => {
  it("caps a 1080p capture at 720p and uses a screen bitrate", () => {
    const config = screenEncoderConfig({ width: 1920, height: 1080 });
    expect(config).toMatchObject({
      width: 1280,
      height: 720,
      bitrate: 2_000_000,
      framerate: 15,
    });
  });

  it("keeps a 720p capture at native size", () => {
    const config = screenEncoderConfig({ width: 1280, height: 720 });
    expect(config).toMatchObject({ width: 1280, height: 720, bitrate: 2_000_000 });
  });

  it("uses a floor for small captures and keeps even dimensions", () => {
    const small = screenEncoderConfig({ width: 640, height: 360 });
    expect(small).toMatchObject({ width: 640, height: 360, bitrate: 800_000 });
    const odd = screenEncoderConfig({ width: 1001, height: 801 });
    expect(odd.width! % 2).toBe(0);
    expect(odd.height! % 2).toBe(0);
  });
});
