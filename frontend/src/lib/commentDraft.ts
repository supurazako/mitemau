// Comment drafts are per stream and per tab. They never go into the URL or the
// server: only the browser's sessionStorage holds them until a successful send.
export function draftKey(streamID: string) {
  return `mitemau:comment-draft:${streamID}`;
}

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createDraftStore(storage: DraftStorage | undefined) {
  return {
    read(streamID: string) {
      try { return storage?.getItem(draftKey(streamID)) ?? ""; } catch { return ""; }
    },
    write(streamID: string, text: string) {
      try {
        if (text) storage?.setItem(draftKey(streamID), text);
        else storage?.removeItem(draftKey(streamID));
      } catch { /* private mode or quota: the draft simply stays in memory */ }
    },
    clear(streamID: string) {
      try { storage?.removeItem(draftKey(streamID)); } catch { /* ignore */ }
    },
  };
}

function sessionStorageOrUndefined(): DraftStorage | undefined {
  try { return typeof sessionStorage === "undefined" ? undefined : sessionStorage; } catch { return undefined; }
}

export const commentDrafts = createDraftStore(sessionStorageOrUndefined());
