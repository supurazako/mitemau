import { Check, Link } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { copyToClipboard } from "./lib/share";

// Copies an existing public participant page URL. The note explains that the
// page is permanent but can be offline later. When the clipboard is blocked the
// URL becomes a selectable input instead of failing silently.
export default function CopyLink({ url, note }: { url: string; note?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state !== "failed") return;
    input.current?.focus();
    input.current?.select();
  }, [state]);

  async function copy() {
    if (await copyToClipboard(url, navigator.clipboard)) {
      setState("copied");
      return;
    }
    setState("failed");
  }

  return (
    <div className="copy-link">
      <button type="button" className="copy-link-button" onClick={() => void copy()}>
        {state === "copied" ? <Check aria-hidden="true" /> : <Link aria-hidden="true" />}
        {state === "copied" ? "Copied" : "Copy link"}
      </button>
      {note && <p className="copy-link-note">{note}</p>}
      {state === "copied" && <p className="copy-link-status" role="status">Link copied</p>}
      {state === "failed" && <p className="copy-link-status" role="status">Could not copy automatically. Select the link below.</p>}
      {state === "failed" && <input ref={input} className="copy-link-input" readOnly value={url}
        aria-label="Public watch link" onFocus={(event) => event.currentTarget.select()} />}
    </div>
  );
}
