import { Check, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { copyToClipboard } from "./lib/share";

export default function ShareButton({ url }: { url: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state !== "failed") return;
    input.current?.focus();
    input.current?.select();
  }, [state]);

  useEffect(() => {
    if (state !== "copied") return;
    const timer = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function copy() {
    if (await copyToClipboard(url, navigator.clipboard)) {
      setState("copied");
      return;
    }
    setState("failed");
  }

  const label = state === "copied" ? "Link copied" : state === "failed" ? "Could not copy link" : "Share";
  return (
    <div className="share-control">
      <button type="button" className="share-button" aria-label={label} title={label} onClick={() => void copy()}>
        {state === "copied" ? <Check aria-hidden="true" /> : <Share2 aria-hidden="true" />}
      </button>
      {state === "copied" && <span className="sr-only" role="status">Link copied</span>}
      {state === "failed" && <p className="share-status" role="status">Could not copy automatically. Select the link below.</p>}
      {state === "failed" && <input ref={input} className="share-input" readOnly value={url}
        aria-label="Public watch link" onFocus={(event) => event.currentTarget.select()} />}
    </div>
  );
}
