import type { FullTrackName, MoqtObject } from "moqtail";
import type { RelaySession } from "./moq";

export async function watchTrack(
  relay: Pick<RelaySession, "subscribeMedia">,
  name: FullTrackName,
  signal: AbortSignal,
  play: (stream: ReadableStream<MoqtObject>) => Promise<void>,
) {
  while (!signal.aborted) {
    let subscription: Awaited<ReturnType<RelaySession["subscribeMedia"]>> | undefined;
    try {
      subscription = await relay.subscribeMedia(name, signal);
      if (!signal.aborted) await play(subscription.stream);
    } catch (error) {
      // A source can be added after its participant's namespace is announced.
      if (subscription && !signal.aborted) console.error("Media playback failed", error);
    } finally {
      void subscription?.unsubscribe().catch(() => {});
    }
    if (!signal.aborted) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(finish, 2000);
        function finish() {
          clearTimeout(timer);
          signal.removeEventListener("abort", finish);
          resolve();
        }
        signal.addEventListener("abort", finish, { once: true });
      });
    }
  }
}
