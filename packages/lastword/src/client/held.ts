/**
 * Calls `done` once, as soon as what is held is let go: the mouse button, or the key `by` names. The window losing the
 * focus lets go as well, and so does `button` when the keyboard leaves it. Returns what stops listening.
 */
export function whenReleased(by: string, done: () => void, button?: HTMLElement): () => void {
  const listening = new AbortController();
  const { signal } = listening;
  const heard = { capture: true, signal };
  const release = (): void => {
    listening.abort();
    done();
  };
  if (by === 'mouse') {
    window.addEventListener('mouseup', release, heard);
    window.addEventListener('pointercancel', release, heard);
    // A release outside the window may never be heard of: a pointer that moves with no button down was let go.
    window.addEventListener('pointermove', (event) => event.buttons & 1 || release(), heard);
  } else {
    window.addEventListener('keyup', (event) => event.key.toLowerCase() === by.toLowerCase() && release(), heard);
    button?.addEventListener('blur', release, { signal });
  }
  window.addEventListener('blur', release, { signal });
  return () => listening.abort();
}
