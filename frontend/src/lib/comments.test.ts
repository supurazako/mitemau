import { describe, expect, it } from "vitest";
import { newerComments, parseCommentSnapshot } from "./comments";

const streamId = "cafebabe".repeat(4);
const accountId = "a".repeat(64);
const comment = (id: string, sequence: string, extra: Record<string, unknown> = {}) => ({
  id,
  sequence,
  accountId,
  body: `Message ${sequence}`,
  postedAt: "2026-12-07T12:00:00Z",
  ...extra,
});

function snapshot(version: string, comments = [comment("1".repeat(32), "1")]) {
  return { streamId, version, namespace: null, comments };
}

describe("comment snapshots", () => {
  it("accepts the optional display fields and keeps them", () => {
    const parsed = parseCommentSnapshot(snapshot("2", [
      comment("1".repeat(32), "1", { displayId: "alice", displayName: "Alice" }),
    ]), streamId);
    expect(parsed.comments[0]).toMatchObject({ displayId: "alice", displayName: "Alice" });
  });

  it("rejects non-string display fields", () => {
    expect(() => parseCommentSnapshot(snapshot("2", [
      comment("1".repeat(32), "1", { displayName: 42 }),
    ]), streamId)).toThrow("Invalid comment snapshot");
  });

  it("returns the current snapshot when the version is unchanged", () => {
    const current = parseCommentSnapshot(snapshot("3"), streamId);
    const next = parseCommentSnapshot(snapshot("3"), streamId);
    expect(newerComments(current, next)).toBe(current);
  });

  it("returns a newer snapshot", () => {
    const current = parseCommentSnapshot(snapshot("3"), streamId);
    const next = parseCommentSnapshot(snapshot("4"), streamId);
    expect(newerComments(current, next)).toBe(next);
  });

  it("ignores a stale snapshot", () => {
    const current = parseCommentSnapshot(snapshot("5"), streamId);
    const next = parseCommentSnapshot(snapshot("4"), streamId);
    expect(newerComments(current, next)).toBe(current);
  });
});
