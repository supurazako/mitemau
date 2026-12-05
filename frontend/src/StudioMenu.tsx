import { Menu } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";

export default function StudioMenu({ invitations, participants, onSourcesTarget, sourcesNotice, canEnd, busy, onEnd }: {
  invitations: ReactNode;
  participants?: ReactNode;
  onSourcesTarget: (target: HTMLDivElement | null) => void;
  sourcesNotice?: string;
  canEnd: boolean;
  busy: boolean;
  onEnd: () => void;
}) {
  const [section, setSection] = useState<"sources" | "invitations" | "participants" | "end">("sources");
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const endTrigger = useRef<HTMLButtonElement>(null);
  const heading = useId();

  return <>
    <button className="studio-menu-trigger" type="button" aria-haspopup="dialog" ref={trigger}
      onClick={() => dialog.current?.showModal()}>
      <Menu aria-hidden="true" size={16} /> Studio menu
    </button>
    <dialog className="studio-menu" ref={dialog} aria-labelledby={heading}
      onClose={() => {
        setSection("sources");
        trigger.current?.focus();
      }}>
      <header className="studio-menu-header">
        <h3 id={heading}>Studio menu</h3>
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </header>
      {section !== "end" && <div className="studio-menu-sections" role="group" aria-label="Studio settings">
        <button type="button" aria-pressed={section === "sources"} onClick={() => setSection("sources")}>Sources</button>
        <button type="button" aria-pressed={section === "invitations"} onClick={() => setSection("invitations")}>Invitations</button>
        {participants && <button type="button" aria-pressed={section === "participants"}
          onClick={() => setSection("participants")}>Participants</button>}
      </div>}
      <div className="studio-menu-body">
        <div ref={onSourcesTarget} className="studio-menu-sources" hidden={section !== "sources"}>
          {sourcesNotice && <p>{sourcesNotice}</p>}
        </div>
        <div hidden={section !== "invitations"}>{invitations}</div>
        {participants && <div hidden={section !== "participants"}>{participants}</div>}
        {section === "end" && <section aria-label="Confirm stream end" className="studio-end-confirmation">
          <h4>End stream for everyone?</h4>
          <p>This ends the stream for every participant. It cannot be restarted.</p>
          <div className="studio-actions">
            <button type="button" ref={element => { element?.focus(); }} onClick={() => {
              setSection("sources");
              requestAnimationFrame(() => endTrigger.current?.focus());
            }}>Cancel</button>
            <button className="danger-action" type="button" disabled={!canEnd || busy} onClick={() => {
              if (!canEnd || busy) return;
              dialog.current?.close();
              onEnd();
            }}>Confirm end stream</button>
          </div>
        </section>}
      </div>
      {canEnd && <footer className="studio-menu-end" hidden={section === "end"}>
        <button className="danger-action" type="button" disabled={busy} ref={endTrigger}
          onClick={() => setSection("end")}>End stream for everyone</button>
      </footer>}
    </dialog>
  </>;
}
