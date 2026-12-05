import { useEffect, useState } from "react";

function readStartTime(value: string | undefined) {
  // Require a timestamp with a timezone and reject calendar dates Date.parse normalizes.
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return;
  const calendar = new Date(value.slice(0, 10) + "T00:00:00Z");
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== value.slice(0, 10)) return;
  const start = Date.parse(value);
  if (Number.isFinite(start) && Number(value.slice(11, 13)) < 24) return start;
}

export default function StudioLiveStatus({ live, startedAt }: { live: boolean; startedAt?: string }) {
  const start = live ? readStartTime(startedAt) : undefined;
  const [sample, setSample] = useState(Date.now);
  useEffect(() => {
    if (start === undefined) return;
    const timer = window.setInterval(() => setSample(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [start]);

  const elapsed = start === undefined || sample < start ? undefined : Math.floor((sample - start) / 1000);
  const duration = elapsed === undefined ? undefined : [
    Math.floor(elapsed / 3600), Math.floor(elapsed / 60) % 60, elapsed % 60,
  ].map(part => String(part).padStart(2, "0")).join(":");
  return <p className={live ? "live-badge studio-channel-state" : "studio-state studio-channel-state"}>
    {live ? "LIVE" : "Offline"}
    {duration !== undefined && <span role="timer" aria-label="Stream elapsed time"> · {duration}</span>}
  </p>;
}
