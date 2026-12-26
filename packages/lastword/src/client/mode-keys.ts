import { cloneOf, inUi } from './dom.js';
import type { Mode } from './editor.js';

/** What the keys switch: the editor, or what stands for it until it is loaded. */
interface Switched {
  readonly open: boolean;
  readonly mode: Mode;
  setOpen(open: boolean): void;
  setMode(mode: Mode): void;
}

/** The keys that switch a mode, and the one that shows and hides the editor. Returns whether it was one of them. */
export function usesModeKey(event: KeyboardEvent, editor: Switched): boolean {
  if (!event.altKey || event.shiftKey || event.metaKey || event.ctrlKey || !['KeyE', 'KeyN', 'KeyL'].includes(event.code)) return false;
  const own = inUi(event.target as Node);
  const target = own ? event.composedPath()[0] : event.target;
  const inField = takesTyping(target) && !cloneOf(target);
  if (event.code === 'KeyL') {
    // It works in a field too, where an app may put the caret on every page, unless this keyboard types with it.
    if (inField && typesWithL(event)) return false;
    // Shown from a field of the app, the editor takes the keyboard, or its mode keys would type there.
    if (inField && !own && !editor.open) target.blur();
    editor.setOpen(!editor.open);
    return true;
  }
  if (inField) return false;
  const mode = event.code === 'KeyE' ? 'edit' : 'note';
  const on = editor.mode === mode;
  editor.setOpen(true);
  editor.setMode(on ? 'off' : mode);
  return true;
}

/** Keeps a key from the page and from the browser. */
export function take(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

/** Whether what is typed in an element goes into it as text: a field, or something editable. */
export function takesTyping(target: EventTarget | null | undefined): target is HTMLElement {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

/** Whether this keyboard types a letter with Alt and L, or an accent for the next one. */
function typesWithL({ key }: KeyboardEvent): boolean {
  return key === 'Dead' || (/^\p{L}$/u.test(key) && key.toLowerCase() !== 'l');
}
