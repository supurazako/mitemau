import { describe, expect, it } from "vitest";
import { microphoneConstraints, microphoneProcessing } from "./camera";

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
