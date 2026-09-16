export function activateTerminalInput(input: HTMLTextAreaElement): void {
  if (document.activeElement === input) input.blur();
  input.focus({ preventScroll: true });
}
