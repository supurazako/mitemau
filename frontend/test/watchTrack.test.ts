import { FullTrackName } from "moqtail";
import { expect, test, vi } from "vitest";
import type { RelaySession } from "../src/lib/moq";
import { watchTrack } from "../src/lib/watchTrack";

test("a missing track is retried automatically and released after playback", async () => {
  vi.useFakeTimers();
  try {
    const abort = new AbortController();
    const unsubscribe = vi.fn(async () => {});
    const stream = new ReadableStream();
    const subscribeMedia = vi.fn<RelaySession["subscribeMedia"]>()
      .mockRejectedValueOnce(new Error("Track not found"))
      .mockResolvedValue({ stream, unsubscribe });
    const play = vi.fn(async () => { abort.abort(); });
    const watching = watchTrack({ subscribeMedia },
      FullTrackName.tryNew("test/session", "screen"), abort.signal, play);

    await vi.advanceTimersByTimeAsync(1999);
    expect(subscribeMedia).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await watching;
    expect(subscribeMedia).toHaveBeenCalledTimes(2);
    expect(play).toHaveBeenCalledWith(stream);
    expect(unsubscribe).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

test("stopping before the Relay replies never starts the old source", async () => {
  const abort = new AbortController();
  const unsubscribe = vi.fn(async () => {});
  const stream = new ReadableStream();
  let resolve!: (value: { stream: ReadableStream; unsubscribe: () => Promise<void> }) => void;
  const subscribeMedia = vi.fn<RelaySession["subscribeMedia"]>(() => new Promise(done => { resolve = done; }));
  const play = vi.fn(async () => {});
  const watching = watchTrack({ subscribeMedia },
    FullTrackName.tryNew("test/session", "camera"), abort.signal, play);
  abort.abort();
  resolve({ stream, unsubscribe });
  await watching;
  expect(play).not.toHaveBeenCalled();
  expect(unsubscribe).toHaveBeenCalledOnce();
});
