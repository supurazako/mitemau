import { describe, expect, it } from "vitest";
import { cameraVideoConstraints, microphoneConstraints, microphoneProcessing } from "./camera";

describe("camera quality constraints", () => {
  it("asks for FHD60 by default", () => {
    expect(cameraVideoConstraints("auto")).toEqual({
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 60 },
    });
  });

  it("requests the selected preset", () => {
    expect(cameraVideoConstraints("fhd30")).toMatchObject({
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30 },
    });
    expect(cameraVideoConstraints("hd60")).toMatchObject({
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 60 },
    });
  });
});

describe("microphone processing constraints", () => {
  it("uses browser noise suppression in browser mode", () => {
    expect(microphoneProcessing("browser")).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });
    expect(microphoneConstraints("browser")).toMatchObject({
      sampleRate: 48000,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });
  });

  it("leaves noise suppression to RNNoise in rnnoise mode", () => {
    expect(microphoneConstraints("rnnoise")).toMatchObject({
      sampleRate: 48000,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: true,
    });
  });

  it("can turn all noise suppression off without changing the capture format", () => {
    expect(microphoneConstraints("off")).toMatchObject({
      sampleRate: 48000,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: true,
    });
  });
});
