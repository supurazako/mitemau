import { FullTrackName } from "moqtail";
import type { Track } from "moqtail/client";
import { beforeEach, expect, test, vi } from "vitest";
import { connectRelay } from "../src/lib/moq";
import { createBroadcastPublication } from "../src/lib/broadcastPublication";

const relay = vi.hoisted(() => ({
  disconnect: vi.fn(async () => {}),
  init: vi.fn(async () => {}),
  subscribe: vi.fn(async () => ({ requestId: 1n, stream: new ReadableStream() })),
  unsubscribe: vi.fn(async () => {}),
  on: vi.fn(),
  addOrUpdateTrack: vi.fn<(track: Track) => void>(),
  removeTrack: vi.fn<(track: Track) => void>(),
  publishNamespace: vi.fn(async () => ({})),
  unpublishNamespace: vi.fn(async () => {}),
}));

vi.mock("moqtail/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("moqtail/client")>(),
  MOQtailClient: class { constructor() { return relay; } },
}));

beforeEach(() => vi.clearAllMocks());

test("stopping a dynamically added track leaves the namespace and other tracks live", async () => {
  const session = connectRelay("https://relay.example", () => {});
  await session.ready;
  const camera = FullTrackName.tryNew("test/session", "camera");
  const audio = FullTrackName.tryNew("test/session", "audio");
  const screen = FullTrackName.tryNew("test/session", "screen");
  const publication = session.publishMedia(camera.namespace);
  publication.addTrack(camera);
  publication.addTrack(audio);
  await publication.announce();
  const sharing = publication.addTrack(screen);
  const [cameraTrack, audioTrack, screenTrack] = relay.addOrUpdateTrack.mock.calls.map(([track]) => track);
  const [cameraEnded, audioEnded, screenEnded] = [cameraTrack, audioTrack, screenTrack].map((track) => {
    const ended = vi.fn();
    track.trackSource.live!.onDone(ended);
    return ended;
  });

  sharing.stop();
  await vi.waitFor(() => expect(screenEnded).toHaveBeenCalledOnce());
  expect(cameraEnded).not.toHaveBeenCalled();
  expect(audioEnded).not.toHaveBeenCalled();
  expect(relay.removeTrack.mock.calls).toEqual([[screenTrack]]);
  expect(relay.unpublishNamespace).not.toHaveBeenCalled();

  const restarted = publication.addTrack(FullTrackName.tryNew("test/session", "screen"));
  sharing.stop(); // A stale stop handle must not close the restarted source.
  const restartedTrack = relay.addOrUpdateTrack.mock.calls.at(-1)![0];
  const restartedEnded = vi.fn();
  restartedTrack.trackSource.live!.onDone(restartedEnded);
  expect(restartedEnded).not.toHaveBeenCalled();
  restarted.stop();
  await vi.waitFor(() => expect(restartedEnded).toHaveBeenCalledOnce());

  await publication.stop();
  await vi.waitFor(() => {
    expect(cameraEnded).toHaveBeenCalledOnce();
    expect(audioEnded).toHaveBeenCalledOnce();
  });
  expect(relay.unpublishNamespace).toHaveBeenCalledOnce();
  expect(relay.removeTrack.mock.calls).toEqual([[screenTrack], [restartedTrack], [cameraTrack], [audioTrack]]);
});


test("screen cleanup after disconnect never calls a destroyed client", async () => {
  const session = connectRelay("https://relay.example", () => {});
  await session.ready;
  const camera = FullTrackName.tryNew("test/disconnect", "camera");
  const publication = session.publishMedia(camera.namespace);
  publication.addTrack(camera);
  await publication.announce();
  const screen = publication.addTrack(FullTrackName.tryNew("test/disconnect", "screen"));
  await session.disconnect();
  relay.removeTrack.mockImplementation(() => { throw new Error("Client destroyed"); });
  relay.unpublishNamespace.mockImplementation(async () => { throw new Error("Client destroyed"); });
  try {
    expect(() => screen.stop()).not.toThrow();
    await expect(publication.stop()).resolves.toBeUndefined();
    expect(relay.removeTrack).not.toHaveBeenCalled();
    expect(relay.unpublishNamespace).not.toHaveBeenCalled();
  } finally {
    relay.removeTrack.mockReset();
    relay.unpublishNamespace.mockReset();
  }
});

test("screen-only publishing announces without the camera and keeps later sources independent", async () => {
  const session = connectRelay("https://relay.example", () => {});
  const namespace = "test/screen-first";
  const start = vi.fn(async () => ({ namespace }));
  const registration = {
    start,
    prepare: vi.fn(async () => ({ namespace, token: "test" })),
    stop: vi.fn(async () => {}),
  };
  const idle = vi.fn();
  const publication = createBroadcastPublication(session, namespace, registration, idle);
  expect(relay.publishNamespace).not.toHaveBeenCalled();
  const screen = publication.acquire([FullTrackName.tryNew(namespace, "screen")]);
  await screen.ready;
  expect(relay.addOrUpdateTrack).toHaveBeenCalledOnce();
  expect(relay.publishNamespace).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();

  const camera = publication.acquire([
    FullTrackName.tryNew(namespace, "camera"),
    FullTrackName.tryNew(namespace, "audio"),
  ]);
  await camera.ready;
  screen.stop();
  expect(idle).not.toHaveBeenCalled();
  expect(relay.removeTrack).toHaveBeenCalledOnce();
  camera.stop();
  expect(idle).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
});


test("subscription cleanup after connection closure does not call a destroyed client", async () => {
  const session = connectRelay("https://relay.example", () => {});
  await session.ready;
  const subscription = await session.subscribeMedia(FullTrackName.tryNew("test/viewer", "camera"));
  await subscription.unsubscribe();
  expect(relay.unsubscribe).toHaveBeenCalledWith(1n);
  relay.unsubscribe.mockClear();

  await session.disconnect();
  relay.unsubscribe.mockImplementation(async () => { throw new Error("Client destroyed"); });
  try {
    await expect(subscription.unsubscribe()).resolves.toBeUndefined();
    expect(relay.unsubscribe).not.toHaveBeenCalled();
  } finally {
    relay.unsubscribe.mockReset();
  }
});
