import { describe, expect, it, vi } from "vitest";
import { copyToClipboard, participantWatchURL, publicWatchURL } from "../src/lib/share";

describe("share helpers", () => {
  it("copies the current permanent page as-is", () => {
    expect(publicWatchURL({ origin: "https://mitemau.example", pathname: "/" + "ab".repeat(32) })).toBe("https://mitemau.example/" + "ab".repeat(32));
    expect(publicWatchURL({ origin: "https://mitemau.example", pathname: "/users/friend" })).toBe("https://mitemau.example/users/friend");
  });

  it("builds a participant page URL from the account ID", () => {
    expect(participantWatchURL("https://mitemau.example", "ab".repeat(32))).toBe("https://mitemau.example/" + "ab".repeat(32));
  });

  it("reports clipboard success and failure", async () => {
    const writeText = vi.fn(async () => {});
    await expect(copyToClipboard("https://mitemau.example/x", { writeText })).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://mitemau.example/x");
    await expect(copyToClipboard("x", { writeText: async () => { throw new Error("denied"); } })).resolves.toBe(false);
    await expect(copyToClipboard("x", undefined)).resolves.toBe(false);
  });
});
