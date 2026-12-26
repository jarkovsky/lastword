import { isMac } from './build.js';
import { cloneOf, inUi } from './dom.js';
import type { Editor } from './editor.js';
import { wrapsTo } from './ring.js';
import type { ActiveEdit } from './typing.js';
import { beforeComposing, cutFrom, keepUnseen, oneLine, selectAllOf, typeInto } from './unseen.js';

/** Keys that would lay out a text, which only its words are typed into: bold, italics, underlining and a link. */
const FORMATS = ['b', 'i', 'u', 'k'];

const mod = (event: KeyboardEvent): boolean => event.metaKey || event.ctrlKey;

/** Keeps a key from the page and from the browser. */
const take = (event: Event): void => {
  event.preventDefault();
  event.stopPropagation();
};

/** The editor's keys, on the page and in its own interface, and what is put into a text without a key. */
export class Keyboard {
  constructor(private readonly editor: Editor) {
    const typedIn = (event: Event): HTMLElement | null => editor.textTool.typedIn(event);
    const capture = { capture: true };
    window.addEventListener('keydown', (event) => this.onKey(event), capture);
    window.addEventListener('keyup', (event) => this.afterKey(event), capture);
    window.addEventListener('keypress', (event) => this.afterKey(event), capture);
    window.addEventListener('paste', (event) => this.onPaste(event), capture);
    window.addEventListener('beforeinput', (event) => keepUnseen(typedIn(event), event as InputEvent), capture);
    window.addEventListener('compositionstart', (event) => beforeComposing(typedIn(event)), capture);
    window.addEventListener('cut', (event) => cutFrom(typedIn(event), event), capture);
    editor.stage.host.addEventListener('keydown', (event) => this.onOwnKey(event));
  }

  private onKey(event: KeyboardEvent): void {
    const { clips, session } = this.editor;
    if (clips.recorder.on) {
      // The page that is recorded hears every key but the one that stops the recording.
      if (event.key !== 'Escape') return;
      take(event);
      clips.recorder.stop();
    } else if (this.usesModeKey(event)) take(event);
    else if (inUi(event.target as Node)) return;
    else if (this.usesKey(event)) take(event);
    else if (session.typing.active) this.onTyped(event, session.typing.active);
  }

  /** The keys that switch a mode, and the one that shows and hides the editor. Returns whether it was one of them. */
  private usesModeKey(event: KeyboardEvent): boolean {
    const { editor } = this;
    if (!event.altKey || event.shiftKey || mod(event) || !['KeyE', 'KeyN', 'KeyL'].includes(event.code)) return false;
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

  /** A key pressed on the page. Returns whether the editor used it. */
  private usesKey(event: KeyboardEvent): boolean {
    const { on, open, outbox, popover, session } = this.editor;
    if (event.key === 'Escape') return this.stepBack();
    if (session.typing.active || (takesTyping(event.target) && !cloneOf(event.target))) return false;
    if (popover.card?.key?.(event)) return true;
    // The key on the send button works while that button is there, whatever the mode.
    if (event.key !== 'Enter' || !mod(event) || !(on || (open && outbox.waiting.length))) return false;
    void outbox.send();
    return true;
  }

  /** Escape closes one thing at a time, and at last the mode. Returns whether there was anything to close. */
  private stepBack(): boolean {
    const { editor } = this;
    const { agentCard, popover, session, stage, textTool } = editor;
    if (agentCard.controls.menuOpen) agentCard.controls.menuOpen = false;
    else if (popover.card) popover.close('dismissed');
    else if (session.typing.active) session.typing.cancel();
    else if (textTool.picked) textTool.drop();
    else if (agentCard.panel) agentCard.show(null);
    else if (editor.on) editor.setMode('off');
    else return false;
    stage.render();
    return true;
  }

  /** A key pressed in the text being typed. The page hears none of them. */
  private onTyped(event: KeyboardEvent, { clone }: ActiveEdit): void {
    const { outbox, session, textTool } = this.editor;
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      // Text is retyped, not laid out: there are no line breaks to add.
      if (event.shiftKey) return;
      session.typing.commit();
      if (mod(event)) void outbox.send();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      textTool.step(event.shiftKey ? -1 : 1);
    } else if (mod(event) && !event.altKey && FORMATS.includes(event.key.toLowerCase())) {
      event.preventDefault();
    } else if (event.key === ' ' && !mod(event) && !event.altKey && !event.isComposing && pressedBySpace()) {
      // A browser takes Space in a button for a press, and types nothing.
      event.preventDefault();
      typeInto(clone, ' ');
    } else if ((isMac ? event.metaKey : event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a') {
      // The browser's own command fails with words hidden from the eye at the start or the end of the text.
      if (selectAllOf(clone)) event.preventDefault();
    }
  }

  private afterKey(event: KeyboardEvent): void {
    if (!this.editor.session.typing.active || inUi(event.target as Node)) return;
    event.stopPropagation();
    // Some browsers press a button when Space is let go, whatever became of the key going down.
    if (event.key === ' ' && pressedBySpace()) event.preventDefault();
  }

  /** Only the words are pasted, never the styling they came with. */
  private onPaste(event: ClipboardEvent): void {
    const copy = this.editor.textTool.typedIn(event);
    if (!copy) return;
    take(event);
    const text = oneLine(event.clipboardData?.getData('text/plain') ?? '');
    if (text) typeInto(copy, text);
  }

  /** A key pressed in the editor's own interface. */
  private onOwnKey(event: KeyboardEvent): void {
    const { agentCard, open, outbox, popover, session, stage } = this.editor;
    const target = event.composedPath()[0];
    if (event.key === 'Tab' && !mod(event) && !event.altKey) {
      // Hidden, the editor is its button alone, which the keyboard passes like any other of the page's.
      const to = open ? wrapsTo(stage.root, target, event.shiftKey) : null;
      if (to) event.preventDefault();
      to?.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'Enter' && mod(event) && !takesTyping(target) && outbox.waiting.length) {
      event.preventDefault();
      void outbox.send();
      return;
    }
    if (event.key !== 'Escape') {
      // A button that has the focus still lets the arrow keys step through what a card shows. Enter and Space are its own.
      if (!takesTyping(target) && event.key !== 'Enter' && event.key !== ' ' && popover.card?.key?.(event)) event.preventDefault();
      return;
    }
    event.preventDefault();
    if (agentCard.controls.menuOpen) {
      agentCard.controls.closeMenu();
      return;
    }
    if (popover.card) popover.close('dismissed');
    else {
      agentCard.show(null);
      // The box for writing to the agent stays on screen, and lets go of the keyboard.
      const focused = stage.root.activeElement;
      if (focused instanceof HTMLElement && agentCard.el.contains(focused)) focused.blur();
    }
    session.typing.active?.clone.focus({ preventScroll: true });
    stage.render();
  }
}

/** Whether what is typed in an element goes into it as text: a field, or something editable. */
function takesTyping(target: EventTarget | null | undefined): target is HTMLElement {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

/** Whether this keyboard types a letter with Alt and L, or an accent for the next one. */
function typesWithL({ key }: KeyboardEvent): boolean {
  return key === 'Dead' || (/^\p{L}$/u.test(key) && key.toLowerCase() !== 'l');
}

/** Whether the caret is in an element that Space presses instead of typing into. */
function pressedBySpace(): boolean {
  const node = document.getSelection()?.anchorNode;
  const element = node instanceof Element ? node : node?.parentElement;
  return !!element?.closest('button, summary');
}
