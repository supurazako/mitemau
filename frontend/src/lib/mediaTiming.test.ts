import { describe, expect, it } from "vitest";
import { createPlaybackTimeline, createVideoPlaybackClock } from "./mediaTiming";

function setup() {
  const context = { currentTime: 1 };
  const timeline = createPlaybackTimeline(context as AudioContext);
  return { context, timeline, clock: createVideoPlaybackClock(timeline, () => context.currentTime) };
}

describe("video playback clock", () => {
  it("uses audio timestamps when the tracks are aligned", () => {
    const { timeline, clock } = setup();
    timeline.scheduleAudio(1_000_000);
    clock.observe(1_040_000);
    expect(clock.presentationTime(1_040_000)).toBeCloseTo(1.16);
  });

  it("keeps presenting frames when audio is ten seconds behind", () => {
    const { context, timeline, clock } = setup();
    timeline.scheduleAudio(1_000_000);
    for (let index = 0; index < 50; index++) {
      const timestamp = 11_000_000 + index * 40_000;
      context.currentTime = 1 + index * 0.04;
      clock.observe(timestamp);
      expect(clock.presentationTime(timestamp)).toBeCloseTo(context.currentTime);
    }
  });

  it("starts without audio and resumes sync when audio is close enough", () => {
    const { context, timeline, clock } = setup();
    clock.observe(1_000_000);
    expect(clock.presentationTime(1_000_000)).toBe(1);
    context.currentTime = 2;
    timeline.scheduleAudio(2_000_000);
    clock.observe(2_040_000);
    expect(clock.presentationTime(2_040_000)).toBeCloseTo(2.16);
  });

  it("recovers after a timestamp discontinuity without audio", () => {
    const { context, clock } = setup();
    clock.observe(1_000_000);
    context.currentTime = 2;
    clock.observe(12_000_000);
    expect(clock.presentationTime(12_000_000)).toBe(2);
  });

  it("advances video when autoplay keeps the audio context suspended", () => {
    const { timeline } = setup();
    let wallTime = 10;
    const clock = createVideoPlaybackClock(timeline, () => wallTime);
    clock.observe(1_000_000);
    wallTime += 0.04;
    expect(clock.now()).toBeCloseTo(10.04);
    expect(clock.presentationTime(1_040_000)).toBeCloseTo(10.04);
  });
});
