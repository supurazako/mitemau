import { FullTrackName } from "moqtail";
import type { RelaySession } from "./moq";
import type { createPublishingSession } from "./publishingSession";

export function createBroadcastPublication(
  relay: RelaySession,
  namespace: string,
  registration: ReturnType<typeof createPublishingSession>,
  onIdle: () => void,
) {
  const publication = relay.publishMedia(FullTrackName.tryNew(namespace, "camera").namespace);
  let advertising: Promise<unknown> | undefined;
  let activeSources = 0;
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    void publication.stop().catch(console.error);
  }

  return {
    namespace,
    write: publication.write,
    stop,
    acquire(names: readonly FullTrackName[]) {
      if (stopped) throw new Error("Broadcast disconnected");
      const tracks: ReturnType<typeof publication.addTrack>[] = [];
      try {
        for (const name of names) tracks.push(publication.addTrack(name));
      } catch (error) {
        for (const track of tracks) track.stop();
        throw error;
      }
      activeSources++;
      advertising ??= publication.announce().then(() => {
        if (!stopped) return registration.start();
      });
      let released = false;
      return {
        ready: advertising,
        stop() {
          if (released) return;
          released = true;
          for (const track of tracks) track.stop();
          if (--activeSources === 0 && !stopped) {
            onIdle();
            stop();
          }
        },
      };
    },
  };
}

export type BroadcastPublication = ReturnType<typeof createBroadcastPublication>;
