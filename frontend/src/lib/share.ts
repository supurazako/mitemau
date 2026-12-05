// Public sharing helpers. The copied value is always a permanent participant
// page URL: no stream IDs, namespaces, grants or tokens.
export function publicWatchURL(location: { origin: string; pathname: string }) {
  return `${location.origin}${location.pathname}`;
}

export function participantWatchURL(origin: string, accountId: string) {
  return `${origin}/${accountId}`;
}

export async function copyToClipboard(text: string, clipboard?: { writeText: (value: string) => Promise<void> }) {
  if (!clipboard) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
