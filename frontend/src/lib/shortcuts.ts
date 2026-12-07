// Keyboard shortcuts must not fire while typing or while a modal dialog owns
// focus (for example the report dialog on a public watch page).
export function shortcutBlocked(target: EventTarget | null) {
  if (document.querySelector("dialog[open]")) return true;
  return target instanceof HTMLElement && !!target.closest("input, textarea, select, [contenteditable='true']");
}
