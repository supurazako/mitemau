import { describe, expect, it } from "vitest";
import { createDraftStore, draftKey } from "../src/lib/commentDraft";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

describe("comment drafts", () => {
  it("keeps drafts per stream", () => {
    const storage = memoryStorage();
    const drafts = createDraftStore(storage);
    drafts.write("stream-a", "draft for a");
    drafts.write("stream-b", "draft for b");
    expect(drafts.read("stream-a")).toBe("draft for a");
    expect(drafts.read("stream-b")).toBe("draft for b");
    expect(drafts.read("stream-c")).toBe("");
    expect(storage.values.get(draftKey("stream-a"))).toBe("draft for a");
  });

  it("clears a draft only for the given stream", () => {
    const storage = memoryStorage();
    const drafts = createDraftStore(storage);
    drafts.write("stream-a", "a");
    drafts.write("stream-b", "b");
    drafts.clear("stream-a");
    expect(drafts.read("stream-a")).toBe("");
    expect(drafts.read("stream-b")).toBe("b");
  });

  it("removes the entry when the draft becomes empty", () => {
    const storage = memoryStorage();
    const drafts = createDraftStore(storage);
    drafts.write("stream-a", "text");
    drafts.write("stream-a", "");
    expect(storage.values.has(draftKey("stream-a"))).toBe(false);
  });

  it("stays usable when storage is unavailable or throws", () => {
    const unavailable = createDraftStore(undefined);
    unavailable.write("stream-a", "text");
    expect(unavailable.read("stream-a")).toBe("");
    const broken = createDraftStore({
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("denied"); },
      removeItem: () => { throw new Error("denied"); },
    });
    broken.write("stream-a", "text");
    expect(broken.read("stream-a")).toBe("");
    expect(() => broken.clear("stream-a")).not.toThrow();
  });
});
