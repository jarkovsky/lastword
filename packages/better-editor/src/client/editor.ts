import type { ClientConfig, Edit, HubState, Resolution, VariationRequest } from '../shared/protocol.js';
import { HubClient } from './api.js';
import {
  CLONE_ATTR,
  HOST_TAG,
  STAMP_ATTR,
  blockFor,
  cloneOf,
  directTextNodes,
  inUi,
  normalize,
  placeCaret,
  randomId,
  rectOf,
  textAt,
  textNodesIn,
} from './dom.js';
import { HOVER_EVENTS, cancelsDefault } from './events.js';
import { Session } from './session.js';
import { css, icon, pageCss } from './styles.js';

declare global {
  interface Window {
    __betterEditor?: ClientConfig;
    __betterEditorLoaded?: boolean;
  }
}

type Child = Node | string | null | undefined | false;

/** Builds an element. `html` is only ever given the editor's own icons, never text from the page. */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = String(value);
    else if (key === 'html') element.innerHTML = String(value);
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value as EventListener);
    else element.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) element.append(child);
  return element;
}

/** A toolbar button. It never takes focus, so the caret stays where the person is typing. */
function tool(label: string, content: Child[], action: () => void, extra = '', disabled = false): HTMLButtonElement {
  return h(
    'button',
    {
      class: `tool ${extra}`,
      type: 'button',
      title: label,
      'aria-label': label,
      disabled,
      onmousedown: (event: Event) => event.preventDefault(),
      onclick: () => action(),
    },
    ...content,
  );
}

function button(label: string, action: () => void, extra = '', content: Child[] = []): HTMLButtonElement {
  return h('button', { class: `btn ${extra}`, type: 'button', onclick: () => action() }, ...content, label);
}

const glyph = (name: string): HTMLElement => h('span', { html: icon(name), style: 'display:contents' });
const separator = (): HTMLElement => h('span', { class: 'sep' });

/** Whether the caret is in an element that Space presses instead of typing into. */
function pressedBySpace(): boolean {
  const node = document.getSelection()?.anchorNode;
  const element = node instanceof Element ? node : node?.parentElement;
  return !!element?.closest('button, summary');
}
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl ';

function shortFile(file: string): string {
  return file.split('/').slice(-2).join('/');
}

function clip(text: string, length = 60): string {
  const flat = normalize(text);
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

/** What to tell the person about where a text comes from. */
function describe(resolution: Resolution | undefined): { text: string; locked: boolean } {
  if (!resolution) return { text: 'Looking up where this is written…', locked: false };
  switch (resolution.kind) {
    case 'literal':
      return { text: `${shortFile(resolution.source.file)}:${resolution.source.line}`, locked: false };
    case 'ambiguous':
      return { text: `Written in ${resolution.candidates.length} places`, locked: false };
    case 'mixed':
      return { text: `${shortFile(resolution.source.file)}:${resolution.source.line} · part data`, locked: false };
    case 'data':
      return { text: 'Data, not written in your code', locked: true };
  }
}

function statusLine(edit: Edit, agent: HubState['agent']): string {
  switch (edit.status) {
    case 'pending':
      return 'Not sent yet';
    case 'sent':
      return agent.waiting ? 'Sent. Your agent is picking it up' : agent.connected ? 'Sent. Waiting for your agent' : 'Sent. No agent is listening';
    case 'working':
      return 'Your agent is working on it';
    case 'applied':
      return 'Changed in the code. Checking the page';
    case 'landed':
      if (edit.confirmedBy === 'agent') return 'Done, says your agent';
      return edit.confirmedBy === 'page' ? 'Landed. The page shows it' : 'Landed. Found in the code';
    case 'failed':
      return 'Could not be applied';
    case 'mismatch':
      return 'The page shows something else';
  }
}

function summary(edit: Edit): Child[] {
  switch (edit.kind) {
    case 'note':
      return [`Note: ${clip(edit.note ?? '')}`];
    case 'delete':
      return ['Delete ', h('s', null, clip(edit.before, 48))];
    case 'add':
      return [`Add “${clip(edit.after, 48)}”`];
    default:
      if (edit.kind === 'block' && normalize(edit.before) === normalize(edit.after)) {
        return [`Formatting or link in “${clip(edit.before, 40)}”`];
      }
      return [h('s', null, clip(edit.before, 28)), ` → ${clip(edit.after, 34)}`];
  }
}

/** Marks the words that differ between two texts. */
function diff(before: string, after: string): { before: Child[]; after: Child[] } {
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  if (a.length * b.length > 60_000) return { before: [before], after: [after] };
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const left: Child[] = [];
  const right: Child[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      left.push(a[i++]);
      right.push(b[j++]);
    } else if (j < b.length && (i >= a.length || table[i][j + 1] >= table[i + 1][j])) {
      right.push(h('ins', null, b[j++]));
    } else {
      left.push(h('del', null, a[i++]));
    }
  }
  return { before: left, after: right };
}

interface Target {
  block: HTMLElement;
  /** The framework's text node the person pointed at, when there is one. */
  node: Text | null;
}

interface Pop {
  kind: 'edit' | 'note' | 'link' | 'variations';
  editId?: string;
  anchor: () => DOMRect | null;
  /** Called when edits or agent state change while the popover is open. */
  update?: () => void;
  close?: () => void;
}

class Editor {
  private readonly session: Session;
  private readonly host = document.createElement(HOST_TAG);
  private readonly root: ShadowRoot;
  private readonly hoverOutline = h('div', { class: 'outline hover' });
  private readonly activeOutline = h('div', { class: 'outline active' });
  private readonly tag = h('div', { class: 'tag' });
  private readonly badges = h('div');
  private readonly toolbar = h('div', { class: 'surface toolbar' });
  private readonly popover = h('div', { class: 'surface popover' });
  private readonly bar = h('div', { class: 'surface bar' });
  private readonly panel = h('div', { class: 'surface panel' });
  private readonly toastBox = h('div', { class: 'surface toast' });

  private on = false;
  private hover: Target | null = null;
  private hoverInfo: { text: string; locked: boolean } | null = null;
  /** An element picked without typing into it. */
  private selected: HTMLElement | null = null;
  /** The framework's text node the person is working on. */
  private focusText: Text | null = null;
  private pop: Pop | null = null;
  private panelOpen = false;
  private helpOpen = false;
  private badgeAnchors = new Map<HTMLElement, HTMLElement | Text>();
  private toastTimer = 0;
  private looping = false;
  private pressed = false;
  private stale = false;
  private pressTimer = 0;
  private pointer: { x: number; y: number } | null = null;
  private frames = 0;
  private clicks = 0;

  constructor(config: ClientConfig) {
    const api = new HubClient(config);
    this.session = new Session(api, { changed: () => this.render(), notify: (message) => this.toast(message) });

    this.root = this.host.attachShadow({ mode: 'open' });
    this.root.append(
      h('style', null, css),
      this.hoverOutline,
      this.activeOutline,
      this.tag,
      this.badges,
      this.toolbar,
      this.popover,
      this.panel,
      this.toastBox,
      this.bar,
    );
    document.head.append(h('style', { 'data-be-style': true }, pageCss));
    this.mount();

    // The page must not react to what happens inside the editor's own interface.
    const own = ['keydown', 'keyup', 'keypress', 'input', 'click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel', 'focusin', ...HOVER_EVENTS];
    for (const type of own) {
      this.host.addEventListener(type, (event) => {
        if (type === 'keydown') this.onUiKey(event as KeyboardEvent);
        if (type === 'pointerdown') this.hold();
        event.stopPropagation();
      });
    }
    const capture = { capture: true } as const;
    for (const type of ['pointerup', 'pointercancel']) {
      // The click comes right after the release, in the same turn: wait for it.
      window.addEventListener(type, () => this.pressed && window.setTimeout(() => this.release(), 0), capture);
    }
    // A modal from a UI library marks everything outside it as hidden or inert, and pulls
    // focus back when it leaves the modal. The editor is not part of the page: it stays
    // reachable, and the page does not hear focus moving into it.
    new MutationObserver(() => this.keepReachable()).observe(this.host, { attributes: true });
    for (const type of ['focusin', 'focusout']) {
      window.addEventListener(
        type,
        (event) => {
          const other = (event as FocusEvent).relatedTarget as Node | null;
          if (inUi(event.target as Node) || (type === 'focusout' && inUi(other))) event.stopImmediatePropagation();
        },
        capture,
      );
    }
    window.addEventListener('mousemove', (event) => this.onMove(event), capture);
    // While the editor is on, the page holds still under the pointer. A menu that moves focus
    // to the item the pointer is over, or a tooltip that closes when the pointer leaves it,
    // would otherwise take the text away from the person typing it.
    for (const type of HOVER_EVENTS) {
      window.addEventListener(
        type,
        (event) => {
          if (this.on && !inUi(event.target as Node)) event.stopPropagation();
        },
        capture,
      );
    }
    window.addEventListener('mousedown', (event) => this.onDown(event), capture);
    for (const type of ['click', 'auxclick', 'dblclick', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'submit', 'dragstart', 'contextmenu']) {
      window.addEventListener(type, (event) => this.onBlocked(event), capture);
    }
    window.addEventListener('keydown', (event) => this.onKey(event), capture);
    window.addEventListener('keyup', (event) => this.onKeyOther(event), capture);
    window.addEventListener('keypress', (event) => this.onKeyOther(event), capture);
    window.addEventListener('paste', (event) => this.onPaste(event), capture);
    window.addEventListener('drop', (event) => this.onDrop(event), capture);

    api.subscribe(
      (state) => this.session.setState(state),
      () => this.session.setOffline(),
    );
    try {
      if (sessionStorage.getItem('better-editor:on') === '1') this.setMode(true);
    } catch {
      // Storage can be blocked; the editor then starts switched off.
    }
    this.render();
  }

  /** Keeps the interface in the page, and above a modal dialog when one is open. */
  private mount(): void {
    const modals = [...document.querySelectorAll('dialog[open]')].filter((dialog) => dialog.matches(':modal'));
    const parent = modals[modals.length - 1] ?? document.body;
    if (this.host.parentNode !== parent) parent.append(this.host);
  }

  private keepReachable(): void {
    for (const name of ['aria-hidden', 'data-aria-hidden', 'inert']) {
      if (this.host.hasAttribute(name)) this.host.removeAttribute(name);
    }
  }

  // ---- Mode ----

  private setMode(on: boolean): void {
    if (this.on === on) return;
    this.on = on;
    try {
      sessionStorage.setItem('better-editor:on', on ? '1' : '0');
    } catch {
      // Not remembered across reloads, nothing else is lost.
    }
    if (!on) {
      this.session.commit();
      this.hover = null;
      this.selected = null;
      this.focusText = null;
      if (this.pop?.kind !== 'edit') this.closePopover();
      document.documentElement.removeAttribute('data-be-mode');
    }
    this.render();
  }

  // ---- Pointing ----

  private targetAt(x: number, y: number): Target | null {
    const hit = textAt(x, y);
    if (hit) {
      const clone = cloneOf(hit.node);
      const block = clone ?? blockFor(hit.node);
      if (block && block !== document.body) return { block, node: clone ? null : hit.node };
    }
    const element = document.elementFromPoint(x, y);
    if (!element || inUi(element)) return null;
    const clone = cloneOf(element);
    if (clone) return { block: clone, node: null };
    // The padding of a button or heading still means its text.
    const texts = textNodesIn(element).filter((node) => !cloneOf(node));
    if (texts.length === 1 || directTextNodes(element).length) {
      const node = directTextNodes(element)[0] ?? texts[0];
      const block = blockFor(node);
      if (block && block !== document.body) return { block, node };
    }
    const block = element.closest<HTMLElement>(`[${STAMP_ATTR}]`);
    if (!block || block === document.body || block === document.documentElement) return null;
    return { block, node: null };
  }

  private isText(target: Target): boolean {
    return !!target.node || target.block.hasAttribute(CLONE_ATTR);
  }

  private onMove(event: MouseEvent): void {
    if (!this.on) return;
    this.pointer = { x: event.clientX, y: event.clientY };
    if (inUi(event.target as Node) || this.session.active?.clone.contains(event.target as Node)) {
      this.setHover(null);
      return;
    }
    this.setHover(this.targetAt(event.clientX, event.clientY));
  }

  private setHover(target: Target | null): void {
    const same = target?.block === this.hover?.block && target?.node === this.hover?.node;
    if (same) return;
    this.hover = target;
    this.hoverInfo = null;
    const root = document.documentElement;
    if (!target || target.block === this.selected) {
      root.setAttribute('data-be-mode', 'pick');
      return;
    }
    root.setAttribute('data-be-mode', this.isText(target) ? 'text' : 'pick');
    if (target.node) {
      const node = target.node;
      const show = (resolution: Resolution | undefined): void => {
        if (this.hover?.node !== node) return;
        this.hoverInfo = describe(resolution);
        if (this.hoverInfo.locked) root.setAttribute('data-be-mode', 'locked');
      };
      const known = this.session.known(node);
      if (known) show(known);
      else void this.session.resolve([node]).then((found) => show(found.get(node)));
    } else if (target.block.hasAttribute(CLONE_ATTR)) {
      this.hoverInfo = { text: target.block.getAttribute(CLONE_ATTR) === 'added' ? 'New block' : 'Changed block', locked: false };
    } else {
      const stamp = target.block.getAttribute(STAMP_ATTR) ?? '';
      const [file, line] = [stamp.replace(/:\d+:\d+$/, ''), /:(\d+):\d+$/.exec(stamp)?.[1]];
      this.hoverInfo = { text: `<${target.block.localName}> ${file ? `${shortFile(file)}:${line}` : ''}`.trim(), locked: false };
    }
  }

  private onDown(event: MouseEvent): void {
    if (!this.on || inUi(event.target as Node)) return;
    const active = this.session.active;
    if (active?.clone.contains(event.target as Node)) {
      // The browser places the caret; the page hears nothing.
      event.stopPropagation();
      this.closePopover();
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    if (event.button !== 0) return;
    this.closePopover();
    this.panelOpen = false;
    const target = this.targetAt(event.clientX, event.clientY);
    if (active) this.session.commit();
    this.selected = null;
    this.focusText = null;
    if (target) void this.activate(target, { x: event.clientX, y: event.clientY });
    else this.render();
  }

  /** In edit mode the page does not get clicks: links do not navigate and buttons do not fire. */
  private onBlocked(event: Event): void {
    if (!this.on || inUi(event.target as Node)) return;
    event.stopPropagation();
    const typing = !!this.session.active?.clone.contains(event.target as Node);
    if (cancelsDefault(event.type, typing)) event.preventDefault();
  }

  /** Starts editing what was clicked, or picks it when it has no words of its own to retype. */
  private async activate(target: Target, point?: { x: number; y: number }): Promise<void> {
    const turn = ++this.clicks;
    const { block, node } = target;
    const busy = this.session.busy(block);
    if (busy) {
      this.toast('Your agent is working on this. You can change it again once it has landed.');
      this.render();
      return;
    }
    if (!this.isText(target)) {
      this.selected = block;
      this.render();
      return;
    }
    if (node && (await this.session.isAllData(block))) {
      if (turn !== this.clicks) return;
      this.selected = block;
      this.focusText = node;
      this.render();
      return;
    }
    if (turn !== this.clicks) return;
    this.focusText = node;
    const active = this.session.begin(block);
    active.clone.focus({ preventScroll: true });
    const hit = point ? textAt(point.x, point.y) : null;
    const selection = document.getSelection();
    if (hit && active.clone.contains(hit.node) && selection) selection.collapse(hit.node, hit.offset);
    else placeCaret(active.clone, (active.clone.textContent ?? '').length);
    this.setHover(null);
    this.render();
  }

  // ---- Keys ----

  private onKey(event: KeyboardEvent): void {
    if (inUi(event.target as Node)) return;
    const typingElsewhere =
      event.target instanceof HTMLElement &&
      !cloneOf(event.target) &&
      (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName));
    if (event.altKey && !event.metaKey && !event.ctrlKey && event.code === 'KeyE' && !typingElsewhere) {
      event.preventDefault();
      event.stopPropagation();
      this.setMode(!this.on);
      return;
    }
    if (!this.on) return;
    const mod = event.metaKey || event.ctrlKey;
    const active = this.session.active;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (this.pop) this.closePopover();
      else if (active) this.session.cancel();
      else if (this.selected) this.selected = null;
      else if (this.panelOpen) this.panelOpen = false;
      else this.setMode(false);
      this.render();
      return;
    }
    if (active) {
      event.stopPropagation();
      if (event.key === 'Enter' && event.shiftKey) {
        event.preventDefault();
        document.execCommand('insertLineBreak');
      } else if (event.key === 'Enter') {
        event.preventDefault();
        this.session.commit();
        if (mod) void this.send();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        this.step(event.shiftKey ? -1 : 1);
      } else if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        this.openLink();
      } else if (event.key === ' ' && !mod && !event.altKey && !event.isComposing && pressedBySpace()) {
        // A browser takes Space in a button for a press, and types nothing.
        event.preventDefault();
        document.execCommand('insertText', false, ' ');
      }
      return;
    }
    if (typingElsewhere) return;
    if (mod && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void this.send();
    } else if (this.selected && (event.key === 'Backspace' || event.key === 'Delete')) {
      event.preventDefault();
      event.stopPropagation();
      this.deleteSelected();
    }
  }

  private onKeyOther(event: Event): void {
    if (!this.on || !this.session.active || inUi(event.target as Node)) return;
    event.stopPropagation();
    // Some browsers press a button when Space is let go, whatever became of the key going down.
    if ((event as KeyboardEvent).key === ' ' && pressedBySpace()) event.preventDefault();
  }

  private onUiKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (this.pop) this.closePopover();
    else this.panelOpen = false;
    this.session.active?.clone.focus({ preventScroll: true });
    this.render();
  }

  private onPaste(event: ClipboardEvent): void {
    if (!this.session.active?.clone.contains(event.target as Node)) return;
    // Only the words are pasted, never the styling they came with.
    event.preventDefault();
    event.stopPropagation();
    const text = (event.clipboardData?.getData('text/plain') ?? '').replace(/\s*\n\s*/g, ' ');
    if (text) document.execCommand('insertText', false, text);
  }

  private onDrop(event: DragEvent): void {
    if (this.on && !inUi(event.target as Node)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  /** Moves on to the next or previous text on the page. */
  private step(direction: 1 | -1): void {
    const current = this.session.active?.block;
    this.session.commit();
    const blocks: HTMLElement[] = [];
    for (const node of textNodesIn(document.body)) {
      if (inUi(node) || cloneOf(node) || !node.parentElement?.getClientRects().length) continue;
      const block = blockFor(node);
      if (block && !blocks.includes(block)) blocks.push(block);
    }
    const index = current ? blocks.indexOf(current) : -1;
    const next = blocks[(index + direction + blocks.length) % blocks.length];
    if (!next) return;
    next.scrollIntoView({ block: 'nearest' });
    void this.activate({ block: next, node: textNodesIn(next)[0] ?? null });
  }

  // ---- Actions ----

  private async send(): Promise<void> {
    const pending = this.session.state.edits.filter((edit) => edit.status === 'pending').length;
    if (!pending && !this.session.active) return;
    await this.session.send();
    const agent = this.session.state.agent;
    if (!agent.connected) {
      this.helpOpen = true;
      this.panelOpen = true;
    }
    this.render();
  }

  private format(command: 'bold' | 'italic'): void {
    document.execCommand('styleWithCSS', false, 'false');
    document.execCommand(command);
  }

  private deleteSelected(): void {
    const block = this.selected;
    if (!block) return;
    this.selected = null;
    this.session.deleteBlock(block);
  }

  private duplicate(block: HTMLElement): void {
    this.selected = null;
    const active = this.session.duplicateBlock(block);
    active.clone.focus({ preventScroll: true });
    const selection = document.getSelection();
    selection?.selectAllChildren(active.clone);
    active.clone.scrollIntoView({ block: 'nearest' });
    this.render();
  }

  private editAgain(edit: Edit): void {
    const anchor = this.session.anchors(edit)[0];
    if (!anchor) return;
    this.closePopover();
    if (!this.on) this.setMode(true);
    if (anchor instanceof Text) {
      const block = blockFor(anchor);
      if (block) void this.activate({ block, node: anchor });
    } else if (edit.kind === 'note') {
      this.openNote(anchor, edit);
    } else {
      void this.activate({ block: cloneOf(anchor) ?? anchor, node: null });
    }
  }

  // ---- Popovers ----

  private openPopover(pop: Pop, ...content: Child[]): void {
    this.closePopover();
    this.pop = pop;
    this.popover.replaceChildren(...content.filter((child): child is Node | string => !!child));
    this.popover.classList.add('on');
    this.loop();
  }

  private closePopover(): void {
    const pop = this.pop;
    if (!pop) return;
    this.pop = null;
    this.popover.classList.remove('on');
    this.popover.replaceChildren();
    pop.close?.();
  }

  /** Shows an edit's details next to it, or above the bar when its text is not on the page right now. */
  private openEdit(editId: string, anchor: HTMLElement | Text | null): void {
    const build = (): Child[] | null => {
      const edit = this.session.edit(editId);
      if (!edit) return null;
      const agent = this.session.state.agent;
      const nodes: Child[] = [h('h4', { 'data-tone': edit.status }, h('span', { class: 'dot' }), statusLine(edit, agent))];

      if (edit.kind === 'note') {
        nodes.push(h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'Note'), edit.note ?? ''));
      } else if (edit.kind === 'delete') {
        nodes.push(h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'Deleted'), h('del', null, clip(edit.before, 400))));
      } else if (edit.kind === 'add') {
        nodes.push(h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'New block'), h('ins', null, clip(edit.after, 400))));
      } else {
        const marked = diff(normalize(edit.before), normalize(edit.after));
        nodes.push(
          h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'Before'), ...marked.before),
          h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'After'), ...marked.after),
        );
        if (edit.kind === 'block' && normalize(edit.before) === normalize(edit.after)) {
          nodes.push(h('p', { style: 'margin-top:8px' }, 'Same words. The formatting or a link changed.'));
        }
      }

      const meta = h('div', { class: 'meta' });
      const resolution = edit.resolution;
      if (resolution?.kind === 'literal' || resolution?.kind === 'mixed') {
        meta.append(h('span', null, 'From ', h('code', null, `${resolution.source.file}:${resolution.source.line}`)));
      } else if (resolution?.kind === 'ambiguous') {
        meta.append(h('span', null, `These words are written in ${resolution.candidates.length} places. Your agent picks the one this page uses.`));
      } else if (edit.target.parent) {
        meta.append(h('span', null, 'Near ', h('code', null, edit.target.parent.replace(/:\d+$/, ''))));
      }
      const places = this.session.places(edit);
      if (places > 1) meta.append(h('span', { class: 'warn' }, `Changes ${places} places on this page. They share one source.`));
      if (edit.result) meta.append(h('span', { class: edit.status === 'failed' || edit.status === 'mismatch' ? 'error' : '' }, edit.result));
      if (edit.reverts) meta.append(h('span', null, 'This puts the earlier text back.'));
      if (!anchor) meta.append(h('span', null, 'This text is not on the page right now.'));
      if (meta.childNodes.length) nodes.push(meta);

      const actions = h('div', { class: 'actions' });
      const discard = button('Discard', () => {
        this.closePopover();
        this.session.discard(edit.id);
      }, 'danger');
      if (edit.status === 'pending') {
        actions.append(discard, h('span', { class: 'grow' }), button(edit.kind === 'note' ? 'Reword' : 'Edit', () => this.editAgain(edit)));
      } else if (edit.status === 'sent' || edit.status === 'working') {
        actions.append(button('Take back', () => void this.session.recall(edit.id)));
      } else if (edit.status === 'landed') {
        if (edit.kind === 'text') {
          const peek = button('Hold to see before', () => undefined);
          const node = anchor instanceof Text && normalize(anchor.data) === normalize(edit.after) ? anchor : null;
          const show = (): void => {
            if (node) this.session.tryOn(node, edit.before);
          };
          const hide = (): void => this.session.tryOn(null);
          peek.addEventListener('mousedown', show);
          peek.addEventListener('mouseup', hide);
          peek.addEventListener('mouseleave', hide);
          if (node) actions.append(peek);
        }
        actions.append(
          h('span', { class: 'grow' }),
          button('Dismiss', () => {
            this.closePopover();
            this.session.dismiss([edit.id]);
          }),
        );
        if (edit.kind !== 'note') {
          actions.append(button('Revert', () => {
            this.closePopover();
            void this.session.revert(edit.id);
          }, '', [glyph('undo')]));
        }
      } else if (edit.status === 'failed' || edit.status === 'mismatch') {
        actions.append(discard, h('span', { class: 'grow' }), button('Send again', () => void this.session.retry(edit.id), 'primary'));
      }
      if (actions.childNodes.length) nodes.push(actions);
      return nodes;
    };

    const first = build();
    if (!first) return;
    this.openPopover(
      {
        kind: 'edit',
        editId,
        anchor: () => (anchor?.isConnected ? rectOf(anchor) : this.bar.getBoundingClientRect()),
        update: () => {
          const next = build();
          if (next) this.popover.replaceChildren(...next.filter((child): child is Node | string => !!child));
          else this.closePopover();
        },
        close: () => this.session.tryOn(null),
      },
      ...first,
    );
  }

  private openNote(block: HTMLElement, existing?: Edit): void {
    const input = h('textarea', { placeholder: 'What should change here?', rows: 3 });
    input.value = existing?.note ?? '';
    const save = (): void => {
      const note = input.value.trim();
      this.closePopover();
      if (!note) return;
      this.session.setNote(block, note, existing?.id);
      this.selected = null;
      this.render();
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        save();
      }
    });
    this.openPopover(
      { kind: 'note', anchor: () => (block.isConnected ? block.getBoundingClientRect() : null) },
      h('h4', null, glyph('note'), 'Note for your agent'),
      input,
      h('div', { class: 'actions' }, h('span', { class: 'grow' }), button('Cancel', () => this.closePopover()), button('Add note', save, 'primary')),
    );
    input.focus();
  }

  private openLink(): void {
    const active = this.session.active;
    const selection = document.getSelection();
    if (!active || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0).cloneRange();
    if (!active.clone.contains(range.commonAncestorContainer)) return;
    const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const found = start?.closest('a') ?? null;
    const existing = found && active.clone.contains(found) && found !== active.clone ? found : null;
    if (range.collapsed && !existing) {
      this.toast('Select the words you want to turn into a link first.');
      return;
    }
    const input = h('input', { type: 'url', placeholder: 'https://… or /path' });
    input.value = existing?.getAttribute('href') ?? '';
    const restore = (): void => {
      active.clone.focus({ preventScroll: true });
      selection.removeAllRanges();
      selection.addRange(range);
    };
    const apply = (): void => {
      const url = input.value.trim();
      this.closePopover();
      restore();
      if (!url) return;
      if (existing) existing.setAttribute('href', url);
      else document.execCommand('createLink', false, url);
    };
    const remove = (): void => {
      this.closePopover();
      existing?.replaceWith(...existing.childNodes);
      active.clone.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        apply();
      }
    });
    const rect = range.getBoundingClientRect();
    this.openPopover(
      { kind: 'link', anchor: () => (active.clone.isConnected ? (rect.width ? range.getBoundingClientRect() : active.clone.getBoundingClientRect()) : null) },
      h('h4', null, glyph('link'), existing ? 'Change link' : 'Add link'),
      input,
      h(
        'div',
        { class: 'actions' },
        existing ? button('Remove link', remove, 'danger') : null,
        h('span', { class: 'grow' }),
        button('Cancel', () => {
          this.closePopover();
          restore();
        }),
        button('Apply', apply, 'primary'),
      ),
    );
    input.focus();
  }

  private openVariations(node: Text): void {
    const parent = node.parentElement;
    if (!parent) return;
    let count = 4;
    let requestId: string | null = null;
    const input = h('textarea', { placeholder: 'What should change about this text? (optional)', rows: 2 });
    const number = h('span', null, String(count));
    const results = h('div');
    const setCount = (next: number): void => {
      count = Math.min(10, Math.max(2, next));
      number.textContent = String(count);
    };

    const showResults = (): void => {
      const request = requestId ? this.session.state.variations.find((item) => item.id === requestId) : undefined;
      const agent = this.session.state.agent;
      if (!requestId) {
        results.replaceChildren();
      } else if (!request || request.status === 'waiting' || request.status === 'working') {
        const text =
          request?.status === 'working'
            ? 'Your agent is writing…'
            : agent.waiting
              ? 'Handing it to your agent…'
              : 'No agent is listening. Ask yours to “watch for Better Editor edits”.';
        results.replaceChildren(h('div', { class: 'waiting' }, agent.waiting || request?.status === 'working' ? h('span', { class: 'spinner' }) : null, text));
      } else if (request.status === 'failed' || !request.options.length) {
        results.replaceChildren(h('p', { class: 'error', style: 'margin-top:10px' }, request.result ?? 'Your agent came back with nothing.'));
      } else {
        results.replaceChildren(
          h(
            'div',
            { class: 'options' },
            ...request.options.map((option) =>
              h(
                'button',
                {
                  class: 'option',
                  type: 'button',
                  title: 'Use this one',
                  onmouseenter: () => this.session.tryOn(node, option),
                  onmouseleave: () => this.session.tryOn(null),
                  onclick: () => {
                    this.session.applySuggestion(node, option);
                    this.closePopover();
                  },
                },
                option,
              ),
            ),
          ),
        );
      }
    };

    const ask = (): void => {
      if (requestId) this.session.cancelVariations(requestId);
      this.session.tryOn(null);
      requestId = randomId();
      const section = parent.closest('section, article, main, header, footer, form, dialog, nav') ?? parent.parentElement ?? parent;
      const request: VariationRequest = {
        id: requestId,
        page: this.session.page,
        target: this.session.targetOf(parent),
        text: node.data,
        count,
        instruction: input.value.trim(),
        surroundings: normalize(section.textContent ?? '').slice(0, 1500),
        status: 'waiting',
        options: [],
        createdAt: Date.now(),
      };
      showResults();
      void this.session.requestVariations(request).catch(() => this.toast('Could not reach the dev server.'));
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        ask();
      }
    });

    this.openPopover(
      {
        kind: 'variations',
        anchor: () => (parent.isConnected ? parent.getBoundingClientRect() : null),
        update: showResults,
        close: () => {
          this.session.tryOn(null);
          if (requestId) this.session.cancelVariations(requestId);
        },
      },
      h('h4', null, glyph('sparkle'), 'Other ways to say it'),
      h('p', null, 'Written by your agent, from this page and what you ask for here. Nothing changes until you pick one.'),
      input,
      h(
        'div',
        { class: 'actions' },
        h(
          'span',
          { class: 'stepper' },
          h('button', { type: 'button', 'aria-label': 'Fewer', onclick: () => setCount(count - 1) }, '−'),
          number,
          h('button', { type: 'button', 'aria-label': 'More', onclick: () => setCount(count + 1) }, '+'),
        ),
        h('span', { class: 'grow' }),
        button('See variations', ask, 'primary'),
      ),
      results,
    );
    input.focus();
  }

  // ---- Rendering ----

  private toast(message: string): void {
    this.toastBox.textContent = message;
    this.toastBox.classList.add('on');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastBox.classList.remove('on'), 4200);
  }

  private render(): void {
    if (this.selected && !this.selected.isConnected) this.selected = null;
    if (this.focusText && !this.focusText.isConnected) this.focusText = null;
    if (this.pressed) {
      this.stale = true;
    } else {
      this.renderBar();
      this.renderPanel();
      this.renderToolbar();
      this.renderBadges();
      this.pop?.update?.();
      // What was just drawn goes to its place at once, not a frame later where it stood before.
      this.place();
    }
    this.loop();
  }

  /**
   * Rendering replaces the buttons, and a button that is replaced while it is
   * held down never gets its click. So nothing is rebuilt between the press and
   * the release; whatever changed meanwhile is drawn right after.
   */
  private hold(): void {
    this.pressed = true;
    window.clearTimeout(this.pressTimer);
    // A release outside the window is never heard of.
    this.pressTimer = window.setTimeout(() => this.release(), 1500);
  }

  private release(): void {
    window.clearTimeout(this.pressTimer);
    if (!this.pressed) return;
    this.pressed = false;
    if (!this.stale) return;
    this.stale = false;
    this.render();
  }

  private renderBar(): void {
    const { edits, agent } = this.session.state;
    const pending = edits.filter((edit) => edit.status === 'pending').length;
    const waiting = edits.filter((edit) => edit.status === 'sent').length;
    const moving = edits.filter((edit) => edit.status === 'working' || edit.status === 'applied').length;
    const bad = edits.filter((edit) => edit.status === 'failed' || edit.status === 'mismatch').length;
    const children: Child[] = [
      tool(
        this.on ? 'Stop editing (Esc)' : `Edit the text on this page (${isMac ? '⌥' : 'Alt+'}E)`,
        [glyph('pencil'), this.on ? 'Editing' : 'Edit text', !this.on && !edits.length ? h('kbd', null, isMac ? '⌥E' : 'Alt+E') : null],
        () => this.setMode(!this.on),
        `toggle ${this.on ? 'on' : ''}`,
      ),
    ];
    if (edits.length) {
      const parts = [
        pending ? `${pending} to send` : '',
        waiting ? `${waiting} waiting` : '',
        moving ? `${moving} with agent` : '',
        bad ? `${bad} failed` : '',
      ].filter(Boolean);
      const done = edits.length - pending - waiting - moving - bad;
      children.push(
        separator(),
        tool(
          'Show all edits',
          [h('span', { class: 'count' }, parts.join(' · ') || `${done} landed`), glyph('up')],
          () => {
            this.panelOpen = !this.panelOpen;
            this.helpOpen = false;
            this.render();
          },
        ),
      );
    }
    if (this.on || edits.length) {
      const state = !this.session.online ? 'off' : agent.waiting ? 'ready' : agent.connected ? 'idle' : 'off';
      const label = !this.session.online
        ? 'Dev server unreachable'
        : agent.waiting
          ? 'Agent listening'
          : agent.connected
            ? 'Agent connected'
            : 'No agent';
      children.push(
        h(
          'button',
          {
            class: `agent ${state}`,
            type: 'button',
            title: 'How to connect your agent',
            onclick: () => {
              this.helpOpen = !(this.panelOpen && this.helpOpen);
              this.panelOpen = this.helpOpen;
              this.render();
            },
          },
          h('span', { class: 'dot' }),
          label,
        ),
      );
    }
    if (pending) {
      children.push(
        tool(`Send to your agent (${MOD}↵)`, [glyph('send'), `Send ${pending}`, h('kbd', null, `${MOD}↵`)], () => void this.send(), 'primary'),
      );
    }
    this.bar.replaceChildren(...children.filter((child): child is Node | string => !!child));
  }

  private renderPanel(): void {
    this.panel.classList.toggle('on', this.panelOpen);
    if (!this.panelOpen) return;
    const { edits, agent } = this.session.state;
    const finished = edits.filter((edit) => edit.status === 'landed').map((edit) => edit.id);
    const pending = edits.filter((edit) => edit.status === 'pending').map((edit) => edit.id);
    const list = h('div', { class: 'list' });
    const pages = [...new Set(edits.map((edit) => edit.page))].sort((a, b) => Number(b === this.session.page) - Number(a === this.session.page));
    for (const page of pages) {
      list.append(h('div', { class: 'group' }, page === this.session.page ? 'This page' : page));
      for (const edit of edits.filter((item) => item.page === page)) {
        const places = this.session.places(edit);
        list.append(
          h(
            'button',
            { class: 'row', type: 'button', 'data-tone': edit.status, onclick: () => this.reveal(edit) },
            h('span', { class: 'dot' }),
            h(
              'span',
              { class: 'what' },
              h('div', null, ...summary(edit)),
              h('small', null, statusLine(edit, agent) + (places > 1 ? ` · ${places} places` : '')),
            ),
          ),
        );
      }
    }
    if (!edits.length) list.append(h('div', { class: 'empty' }, 'No edits yet. Switch on “Edit text” and click any text.'));

    const header = h('header', null, 'Edits', h('span', { class: 'grow' }));
    if (pending.length) {
      header.append(button('Discard unsent', () => pending.forEach((id) => this.session.discard(id)), 'danger'));
    }
    if (finished.length) header.append(button('Clear landed', () => this.session.dismiss(finished)));

    const children: Child[] = [header, list];
    if (this.helpOpen || (!agent.connected && edits.some((edit) => edit.status === 'sent'))) {
      children.push(
        h(
          'div',
          { class: 'help' },
          agent.waiting
            ? 'Your agent is listening. Edits you send are picked up right away.'
            : agent.connected
              ? 'Your agent is connected but not listening right now. It may be waiting for you to approve a step in its terminal. Otherwise tell it: “Apply my Better Editor edits”, or “Watch for Better Editor edits” to keep it listening.'
              : h(
                  'span',
                  null,
                  'No agent is connected. In your project, run ',
                  h('code', null, 'npx better-editor setup'),
                  ' once and restart your agent. Then tell it: “Watch for Better Editor edits.”',
                ),
        ),
      );
    }
    this.panel.replaceChildren(...children.filter((child): child is Node | string => !!child));
  }

  /** Shows where an edit is: on this page, or by going to the page it was made on. */
  private reveal(edit: Edit): void {
    if (edit.page !== this.session.page) {
      location.assign(edit.page);
      return;
    }
    const anchor = this.session.anchors(edit)[0] ?? null;
    this.panelOpen = false;
    (anchor instanceof Text ? anchor.parentElement : anchor)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    this.openEdit(edit.id, anchor);
    this.render();
  }

  private renderToolbar(): void {
    const active = this.session.active;
    const children: Child[] = [];
    if (active) {
      const preview = !!active.editId;
      const node = this.focusText;
      const info = node ? describe(this.session.known(node)) : null;
      const shared = node ? this.session.shared(node) : 0;
      const target = preview ? active.clone : active.block;
      children.push(
        tool(`Bold (${MOD}B)`, ['B'], () => this.format('bold'), 'b'),
        tool(`Italic (${MOD}I)`, ['I'], () => this.format('italic'), 'i'),
        tool(`Link (${MOD}K)`, [glyph('link')], () => this.openLink()),
        separator(),
        tool(
          'Other ways to say it',
          [glyph('sparkle')],
          () => {
            this.session.commit();
            if (node?.isConnected) this.openVariations(node);
          },
          '',
          !node || preview,
        ),
        tool(
          'Leave a note for your agent',
          [glyph('note')],
          () => {
            this.session.commit();
            this.openNote(target.isConnected ? target : active.block);
          },
          '',
          !!active.added,
        ),
        tool('Add a block like this one after it', [glyph('copy')], () => {
          this.session.commit();
          this.duplicate(target.isConnected && !target.hasAttribute('data-be-hidden') ? target : active.block);
        }),
        tool(
          'Delete this block',
          [glyph('trash')],
          () => {
            this.session.cancel();
            this.session.deleteBlock(target);
          },
          'danger',
        ),
        separator(),
      );
      if (info || shared) {
        children.push(
          h(
            'span',
            { class: 'info' },
            info ? h('span', null, info.text) : null,
            shared ? h('strong', null, `also changes ${shared} other ${shared === 1 ? 'place' : 'places'}`) : null,
          ),
        );
      }
      children.push(tool('Done (↵)', ['Done', h('kbd', null, '↵')], () => this.session.commit(), 'primary'));
    } else if (this.selected && this.on) {
      const block = this.selected;
      const data = this.focusText && this.session.known(this.focusText)?.kind === 'data';
      children.push(
        h(
          'span',
          { class: 'info' },
          data ? glyph('lock') : null,
          data ? 'Data, not written in your code' : `<${block.localName}>`,
        ),
        separator(),
        tool('Leave a note for your agent', [glyph('note'), 'Note'], () => this.openNote(block)),
        tool('Add a block like this one after it', [glyph('copy')], () => this.duplicate(block)),
        tool('Delete this block', [glyph('trash')], () => this.deleteSelected(), 'danger'),
      );
    }
    this.toolbar.replaceChildren(...children.filter((child): child is Node | string => !!child));
    this.toolbar.classList.toggle('on', children.length > 0);
  }

  private renderBadges(): void {
    const anchors = new Map<HTMLElement, HTMLElement | Text>();
    const badges: HTMLElement[] = [];
    const activeId = this.session.active?.editId;
    for (const edit of this.session.pageEdits()) {
      if (edit.id === activeId) continue;
      for (const anchor of this.session.anchors(edit)) {
        const content: Child[] = [];
        if (edit.status === 'working' || edit.status === 'applied') content.push(h('span', { class: 'spinner' }));
        else if (edit.status === 'landed') content.push(glyph('check'));
        else if (edit.status === 'failed' || edit.status === 'mismatch') content.push(glyph('alert'));
        else if (edit.kind === 'note') content.push(glyph('note'));
        else content.push(h('span', { class: 'dot' }));
        if (edit.kind === 'delete') content.push(h('span', { class: 'label' }, 'Deleted ', h('s', null, clip(edit.before, 28))));
        else if (edit.kind === 'note' && edit.status !== 'landed') content.push(h('span', { class: 'label' }, clip(edit.note ?? '', 28)));
        else if (edit.kind === 'add' && edit.status === 'pending') content.push(h('span', { class: 'label' }, 'New'));
        const badge = h(
          'button',
          {
            class: 'badge',
            type: 'button',
            'data-status': edit.status,
            'data-kind': edit.kind,
            title: statusLine(edit, this.session.state.agent),
            onclick: () => {
              if (this.pop?.editId === edit.id) this.closePopover();
              else this.openEdit(edit.id, anchor);
            },
          },
          ...content,
        );
        anchors.set(badge, anchor);
        badges.push(badge);
      }
    }
    this.badgeAnchors = anchors;
    this.badges.replaceChildren(...badges);
  }

  // ---- Placing things on screen ----

  private loop(): void {
    if (this.looping) return;
    this.looping = true;
    const tick = (): void => {
      const idle = !this.on && !this.badgeAnchors.size && !this.pop && !this.panelOpen;
      this.place();
      if (idle) {
        this.looping = false;
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private place(): void {
    if (this.frames++ % 20 === 0) this.mount();
    const width = window.innerWidth;
    const height = window.innerHeight;
    const frame = (box: HTMLElement, rect: DOMRect | null, pad = 3): void => {
      const show = !!rect && rect.width > 0 && rect.height > 0;
      box.classList.toggle('on', show);
      if (!show || !rect) return;
      box.style.transform = `translate(${rect.left - pad}px, ${rect.top - pad}px)`;
      box.style.width = `${rect.width + pad * 2}px`;
      box.style.height = `${rect.height + pad * 2}px`;
    };

    // What the pointer is over.
    const hover = this.on && this.hover && this.hover.block.isConnected && this.hover.block !== this.selected ? this.hover : null;
    const hoverRect = hover ? hover.block.getBoundingClientRect() : null;
    frame(this.hoverOutline, hoverRect);
    this.hoverOutline.classList.toggle('locked', !!this.hoverInfo?.locked);
    const showTag = !!hoverRect && !!this.hoverInfo && !this.session.active;
    this.tag.classList.toggle('on', showTag);
    if (showTag && hoverRect && this.hoverInfo) {
      if (this.tag.dataset.text !== this.hoverInfo.text) {
        this.tag.dataset.text = this.hoverInfo.text;
        this.tag.replaceChildren(...(this.hoverInfo.locked ? [glyph('lock')] : []), this.hoverInfo.text);
      }
      this.tag.classList.toggle('locked', this.hoverInfo.locked);
      const above = hoverRect.top - 26 > 4;
      this.tag.style.transform = `translate(${Math.max(4, hoverRect.left - 3)}px, ${above ? hoverRect.top - 26 : hoverRect.bottom + 6}px)`;
    }

    // What is being edited or is picked.
    const active = this.session.active;
    const subject = active?.clone ?? (this.on ? this.selected : null);
    const subjectRect = subject?.isConnected ? subject.getBoundingClientRect() : null;
    frame(this.activeOutline, subjectRect, 4);
    this.activeOutline.classList.toggle('added', !!active?.added);

    if (this.toolbar.classList.contains('on') && subjectRect) {
      const box = this.toolbar.getBoundingClientRect();
      const above = subjectRect.top - box.height - 10;
      const top = above > 6 ? above : Math.min(height - box.height - 70, subjectRect.bottom + 10);
      const left = Math.min(Math.max(6, subjectRect.left - 4), width - box.width - 6);
      this.toolbar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    }

    for (const [badge, anchor] of this.badgeAnchors) {
      const rect = rectOf(anchor);
      const marker = anchor instanceof HTMLElement && anchor.getAttribute(CLONE_ATTR) === 'deleted';
      const visible = !!rect && (marker || (rect.width > 0 && rect.height > 0)) && rect.bottom > -20 && rect.top < height + 20;
      badge.style.display = visible ? '' : 'none';
      if (!visible || !rect) continue;
      const size = badge.offsetWidth;
      const x = marker ? rect.left : Math.min(rect.right - 2, width - size - 4);
      const y = rect.top - 14;
      badge.style.transform = `translate(${Math.round(Math.max(4, x))}px, ${Math.round(Math.max(4, y))}px)`;
    }

    if (this.pop) {
      const rect = this.pop.anchor();
      if (!rect) {
        this.closePopover();
      } else {
        const box = this.popover.getBoundingClientRect();
        const below = rect.bottom + 12;
        const top = below + box.height < height - 8 ? below : Math.max(8, rect.top - box.height - 12);
        const left = Math.min(Math.max(8, rect.left), width - box.width - 8);
        this.popover.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
      }
    }
  }
}

function start(): void {
  const config = window.__betterEditor;
  if (!config || window.__betterEditorLoaded || !document.body) return;
  window.__betterEditorLoaded = true;
  new Editor(config);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
