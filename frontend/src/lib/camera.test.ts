import { describe, expect, it } from "vitest";
import { microphoneConstraints, microphoneProcessing } from "./camera";

describe("microphone processing constraints", () => {
  it("enables browser voice processing by default", () => {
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

  it("can request unprocessed audio for live music", () => {
    expect(microphoneConstraints(false)).toMatchObject({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
  });
});
