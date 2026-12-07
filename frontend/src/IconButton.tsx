import type { ReactNode } from "react";

// Small shared icon button for the public player. The accessible name comes from
// `label`; icons are decorative. A text label is optional (used when the control
// must stay discoverable without hover, e.g. the chat reopen button).
export default function IconButton({ label, icon, pressed, text, tip, onClick, className, disabled, expanded, controls, haspopup, submit, keyshortcuts }: {
  label: string;
  icon: ReactNode;
  pressed?: boolean;
  text?: string;
  tip?: "start" | "end" | "below-end";
  onClick?: () => void;
  className?: string;
  disabled?: boolean;
  expanded?: boolean;
  controls?: string;
  haspopup?: boolean;
  submit?: boolean;
  keyshortcuts?: string;
}) {
  return <button type={submit ? "submit" : "button"}
    className={`icon-button${tip ? ` tip-${tip}` : ""}${className ? ` ${className}` : ""}`}
    aria-label={label} aria-pressed={pressed} aria-expanded={expanded} aria-controls={controls}
    aria-haspopup={haspopup ? "true" : undefined} aria-keyshortcuts={keyshortcuts}
    onClick={onClick} disabled={disabled}>
    {icon}
    {text && <span className="icon-button-text">{text}</span>}
    {!text && <span className="icon-button-tip" aria-hidden="true">{label}</span>}
  </button>;
}
