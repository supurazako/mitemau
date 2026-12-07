import { describe, expect, it } from "vitest";
import { microphoneConstraints, microphoneProcessing } from "./camera";

describe("microphone processing constraints", () => {
  it("enables browser noise suppression by default", () => {
    expect(microphoneProcessing(true)).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });
    expect(microphoneConstraints(true)).toMatchObject({
      sampleRate: 48000,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });
  });

  it("can disable only noise suppression while keeping the capture format", () => {
    expect(microphoneConstraints(false)).toMatchObject({
      sampleRate: 48000,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: true,
    });
  });
});
