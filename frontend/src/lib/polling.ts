// Visibility-aware polling. The timer keeps running, but no request is made
// while the tab is hidden, and the next refresh runs immediately when the tab
// becomes visible again. This keeps foreground behavior unchanged while
// removing background traffic (and API/DB load) for hidden tabs.
export function pollVisible(refresh: () => void, intervalMs: number) {
  const timer = window.setInterval(() => {
    if (document.visibilityState === "visible") refresh();
  }, intervalMs);
  const onVisible = () => {
    if (document.visibilityState === "visible") refresh();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
