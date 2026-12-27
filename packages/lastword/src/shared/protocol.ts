/** What the hub, the editor in the page and the bridge say to each other. All three load it: nothing of Node or of the page in it. */

import type { Refusal } from './why.js';

/** What this package is called on npm: what people import from, and what `npx` runs. */
export const PACKAGE = 'the-last-word';

export interface SourceRange {
  file: string;
  start: number;
  end: number;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export interface TextPart {
  text: string;
  fixed: boolean;
}

/**
 * Where a rendered text comes from (`core/project.ts`). A literal is found `exact`ly on the element, `traced` through
 * the code (`core/trace.ts`), or by a `search` for its words.
 */
export type Resolution =
  | { kind: 'literal'; confidence: 'exact' | 'traced' | 'search'; source: SourceRange; attribute?: string }
  | { kind: 'ambiguous'; candidates: SourceRange[] }
  | { kind: 'mixed'; source: SourceRange; parts: TextPart[] }
  | { kind: 'data' };

export interface ResolveQuery {
  text: string;
  parent?: string;
  callers?: string[];
}

/**
 * - `text`: the words of one text were retyped.
 * - `block`: the words of a block were retyped across its inner elements, so that no single text holds the change.
 * - `note`: a request in words, pinned to an element or, with the tag `page`, meant for the page as a whole.
 */
export type EditKind = 'text' | 'block' | 'note';

/** The tag of a note that is not pinned to anything: a message about the page. */
export const PAGE_TAG = 'page';

export const aboutPage = (edit: Pick<Edit, 'target'>): boolean => edit.target.tag === PAGE_TAG;

/** What a note asks for, in words: the last request in its thread that said something, or else the note itself. */
export const lastAsked = (edit: Edit): string => edit.thread?.findLast((turn) => turn.by === 'person' && turn.text)?.text ?? edit.note ?? '';

/**
 * Where an edit stands. The hub moves it from one to the next (`hub/work.ts`).
 * - `pending`: made on the page, not sent, or taken back from the agent.
 * - `sent`: waiting for an agent to pick it up; again so when that agent leaves without a word.
 * - `working`: an agent has it.
 * - `applied`: the agent says it changed the code; not yet confirmed.
 * - `landed`: confirmed, in source or on the page; for a note, which nothing can check, by the agent's word.
 *   A text the dev server wrote itself is `landed` once the file is saved, and the page still proves it.
 * - `mismatch`: the agent, or the dev server, says it is done, but the page shows something else.
 * - `failed`: the agent could not apply it; `result` says why.
 */
export type EditStatus = 'pending' | 'sent' | 'working' | 'applied' | 'landed' | 'mismatch' | 'failed';

/** How to find the edited element again, on the page and in source. */
export interface EditTarget {
  /** Stamp of the element that contains the text. */
  parent?: string;
  /** Stamps of the enclosing components and elements, nearest first. */
  callers: string[];
  /** The edit was made on what a version of a note put on the page, and the code has no such element while that version is out. */
  gone?: true;
  /** Tag name of the element, lowercase. */
  tag: string;
  /** Nearby text that helps a reader place the element, such as the closest heading. */
  context?: string;
  /**
   * Where a note's element stood among those of its `tag` that its file put on the page: the `at`th of `of`, from 0,
   * and the first words of each. It is found there again when the agent has changed its place and its words.
   */
  among?: { at: number; of: number; words: string[] };
}

/** One thing said about a note before the request that stands now. `lastword` is the dev server, when it put the code back. */
export interface Turn {
  by: 'person' | 'agent' | 'lastword';
  text: string;
  at: number;
  /** The person said no words: they turned down what the agent had made. */
  undo?: boolean;
  /** What the person recorded of the page with what they said. */
  clip?: Clip;
}

/** The most pictures a clip is kept as, and how long a recording may run, in seconds. */
export const CLIP_FRAMES = 8;
export const CLIP_SECONDS = 10;
/** The most a clip's film may weigh: twice what ten seconds of steady motion take. The page lets a larger one go and keeps the pictures. */
export const CLIP_FILM_BYTES = 6 * 1024 * 1024;
/** How much of what moved is kept: so many movements, each with so many keyframes of so many values, each text so long. */
export const MOTION_LIMITS = { movements: 12, keyframes: 6, values: 6, length: 80 };

/** Cuts a word or value of what moved. The page does it, and the hub, which trusts no page, again. */
export const cutText = (value: string): string => (value.length > MOTION_LIMITS.length ? `${value.slice(0, MOTION_LIMITS.length - 1)}…` : value);

/**
 * Where a note's element stood at the moment of one picture: its box in the window, in CSS pixels, and its computed
 * opacity and transform. A jump that no animation made shows here.
 */
export interface ElementAt {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  transform: string;
}

/** Where the hub keeps clips, from the project folder. */
export const CLIPS_DIR = '.lastword/clips/';

/** One picture of a clip: an image file the hub wrote in the project, and when it was taken, in seconds from the start. */
export interface ClipFrame {
  /** From the project folder: `.lastword/clips/<note>/<number>/<n>-<seconds>s.jpg`. */
  file: string;
  at: number;
  element?: ElementAt;
}

/**
 * A transition or animation the browser ran on a note's element, or inside it, during its clip. Durations and delays are
 * in milliseconds; `startedAt` is in seconds from the start of the clip, below zero for one that was running already.
 */
export interface Movement {
  kind: 'transition' | 'animation' | 'script';
  /** The name of a CSS animation, or the id a script gave its animation. */
  name?: string;
  /** The property a CSS transition moves. */
  property?: string;
  /** The element it ran on: `noted` for the noted element itself, its `data-lw` stamp, or a selector from the noted element. */
  element: string;
  pseudo?: string;
  duration: number;
  delay: number;
  easing: string;
  /** How many times it plays: a number, or `infinite`. */
  iterations: number | 'infinite';
  direction?: string;
  /** Its keyframes, each at an offset from 0 to 1, with the values it moves between. */
  keyframes: { offset: number; easing?: string; values: Record<string, string> }[];
  /** How many keyframes were left out, to keep it small. */
  keyframesLeftOut?: number;
  startedAt: number;
}

/** What moved on and inside the element a note is about while its clip ran. */
export interface Motion {
  movements: Movement[];
  /** How many more the browser reported than are kept. */
  leftOut?: number;
}

/**
 * A short recording of the page, kept as a few pictures for the agent to read. For a note on an element it also holds
 * what moved there, as numbers. The `film` is for the person: no agent is pointed at it.
 */
export interface Clip {
  frames: ClipFrame[];
  /** How long the recording ran. */
  seconds: number;
  motion?: Motion;
  /** From the project folder: `.lastword/clips/<note>/<number>/film.webm`. */
  film?: string;
}

/** A clip as the page sends it: each picture, and the film, as a `data:` URL of what the browser made. */
export interface ClipUpload {
  frames: { at: number; data: string; element?: ElementAt }[];
  seconds: number;
  motion?: Motion;
  film?: string;
}

/** Something the hub's own agent replaced in a file for a note, for an agent that is asked to put the code back. */
export interface Made {
  /** The file, from the project folder. */
  file: string;
  /** What was replaced and what with. Both absent when a whole file was written, or the text was too long to keep. */
  from?: string;
  to?: string;
  /** Every place that held it was replaced, not one. */
  all?: boolean;
}

/** What the hub knows of what was replaced in the code for one note, oldest first. */
export interface MadeLog {
  list: Made[];
  /** More was changed than the list holds: by an agent of the person's own, unseen by the hub, or more often than it keeps. */
  partial?: boolean;
}

/**
 * One change a version makes to the code: the text `from` in a file, replaced with `to`. `from` stands in the file
 * exactly once. With no `from`, the file is new and holds `to`.
 */
export interface Change {
  /** The file, from the project folder. */
  file: string;
  from: string;
  to: string;
}

/** One version of a note's element, as an agent says it: one line that tells what it is, and what makes it from the code as it is. */
export interface SaidVersion {
  says: string;
  changes: Change[];
}

/** One version of a note's element, for the person to compare with the others on the page itself. */
export interface Version {
  /** What it is, in the agent's one line, such as "Cards in a 2×2 grid". */
  says: string;
  /** Why it cannot be put in the code: a change of it does not fit the code as it is. */
  notKept?: Refusal;
  /** The components it changes that are also used away from the element. */
  reach?: Reach[];
  /** It changes a style sheet. What its rules apply to besides the element, only the page can tell. */
  styles?: boolean;
  /** What the page or its dev server said when the version did not run. */
  broken?: string;
}

/** A component that is also used in other places, and in how many. */
export interface Reach {
  component: string;
  places: number;
}

/**
 * A note's versions. An agent says them and changes no file. The hub keeps the files of each, whole, and puts one
 * at a time in the code as the person flips through them.
 */
export interface Versions {
  /** How many the person asked for, from 2 to 4. */
  count: number;
  /** Those said so far, in order. Version 1 is the first. */
  list: Version[];
  /** What the agent that has the note does: say the versions, or put the code back when the hub could not. */
  turn?: 'make' | 'back';
  /** The versions that did not fit the code and are asked for once more. */
  again?: number[];
  /** No more are made, and why: the person stopped it, or the agent could not make them. */
  stopped?: string;
  /** The version the person chose. From then on the note is like any other. */
  chosen?: number;
  /** The version the code holds now. No other work is handed out meanwhile. */
  live?: number;
  /** The tab that showed it last: only that one takes it out when it goes. */
  liveIn?: string;
  /** Why the hub did not put a version in or take one out when it was to. */
  refused?: Refusal;
}

export const FEWEST_VERSIONS = 2;
export const MOST_VERSIONS = 4;
export const USUAL_VERSIONS = 3;

export const versionsToAsk = (count: number): number => Math.min(Math.max(Math.round(count), FEWEST_VERSIONS), MOST_VERSIONS);

/** Whether a note's versions are still being made or compared: none was chosen yet. */
export const inRound = (edit: Edit): edit is Edit & { versions: Versions } => !!edit.versions && !edit.versions.chosen;

/** The versions a note starts over with. One that is still in the code is put back first. */
export const newRound = ({ count, live }: Versions): Versions => ({ count, list: [], ...(live ? { live } : {}) });

/** The numbers of the versions that can be put in the code: those there are to compare. */
export const offered = (edit: Pick<Edit, 'versions'>): number[] => (edit.versions?.list ?? []).flatMap((version, index) => (version.notKept ? [] : [index + 1]));

export interface Edit {
  id: string;
  kind: EditKind;
  /** Path of the page the edit was made on. */
  page: string;
  target: EditTarget;
  /** The rendered text before the edit. For a note, the words of the element it is pinned to. */
  before: string;
  /** The text the person wants. Empty for a note. */
  after: string;
  /** Markup of the block before and after, for `block`. */
  beforeHtml?: string;
  afterHtml?: string;
  /** The request, for a note. */
  note?: string;
  /** For a note: the words the person had selected when they wrote it. */
  quote?: string;
  resolution?: Resolution;
  /** How many other texts on the page come from the same place in source. */
  reach: number;
  status: EditStatus;
  /** What the agent said about this edit. */
  result?: string;
  /** Why the last attempt did not hold, when the edit is sent again after failing. */
  previous?: string;
  /** The new text was found in source, the page rendered it, or, for a note, the agent said so. */
  confirmedBy?: 'source' | 'page' | 'agent';
  /** Last Word wrote the new text itself or, for a note, put the code back or a chosen version in, and asked no agent. */
  direct?: boolean;
  /** For a note: the hub's agent had changed the code when the person stopped it, or when it failed. It is resolved or rejected like any other. */
  stopped?: boolean;
  /**
   * For a retyped text that went to the agent: why the dev server did not write it into the code itself.
   * For a note that went to the agent: why the dev server did not put its code back, or a chosen version in, itself.
   */
  notWritten?: Refusal;
  /** For a revert, the edit it undoes. */
  reverts?: string;
  /** For a note: what was said about it before the request that stands now, oldest first. */
  thread?: Turn[];
  /** For a note: the person turned down what was made of it, and asks for the code as it was. */
  undo?: boolean;
  /** For a note pinned to an element: the person asked for versions of it to compare. */
  versions?: Versions;
  /** For a note: what the person recorded of the page with the request that stands now. Only the hub sets it. */
  clip?: Clip;
  /** The number of the last write to the code that the hub knows was made for this edit (`CodeState`). Only the hub sets it. */
  code?: number;
  createdAt: number;
  updatedAt: number;
}

/** How an element looked when a note about it was sent: a copy with its styles on its own elements. For the page, never for an agent. */
export interface Look {
  html: string;
  width: number;
  height: number;
  /** Two looks of the same element with the same mark look the same. */
  mark: string;
  /** The same for its transitions and animations, which do not show at rest. */
  moves?: string;
  /** Where it stood, in whole pixels: from the left of the page, from the top of its parent, and how wide the window was. */
  place?: [left: number, top: number, window: number];
  /** Which of the elements written at the same place of the code it was, such as one card of a row, and how many there were. */
  index?: number;
  of?: number;
}

/** A request for alternative wordings of one text. */
export interface VariationRequest {
  id: string;
  page: string;
  target: EditTarget;
  text: string;
  /** How many alternatives to write. */
  count: number;
  /** What should change, in the person's words. Empty when they only asked for alternatives. */
  instruction: string;
  /** Text of the section around it, so the wording fits. */
  surroundings: string;
  status: 'waiting' | 'working' | 'done' | 'failed';
  options: string[];
  result?: string;
  createdAt: number;
}

/** The agent the dev server runs by itself: Claude Code, started without a terminal for each send. */
export interface OwnAgent {
  /** False when the project switched it off. */
  enabled: boolean;
  /** Whether the command that starts it was found. Unknown until the first look. */
  available?: boolean;
  /** Why it cannot run, in words for the person. */
  reason?: string;
  /** It is making changes right now. */
  running: boolean;
  /** The model it was told to use. Empty means whatever the person's Claude Code uses. */
  model: string;
  /** How hard it is told to think: low, medium, high, xhigh or max. Empty leaves that to Claude Code too. */
  effort: string;
}

export interface AgentPresence {
  /** An agent's MCP server is connected to the hub. */
  connected: boolean;
  /** An agent is waiting for work right now, so a send is picked up at once. */
  waiting: boolean;
  /** The agent the dev server runs by itself. Absent in a hub that has none. */
  own?: OwnAgent;
}

/** One line of what the agent is doing. `handed` says that a retyped text went to it instead of being written at once, and why. */
export interface AgentActivity {
  id: number;
  at: number;
  kind: 'person' | 'start' | 'step' | 'say' | 'done' | 'failed' | 'stopped' | 'handed';
  text: string;
}

/** One file the hub knows was written, from the project folder, with `/` between its parts. */
export interface WroteFile {
  file: string;
  /** It was not there before, or it is there no longer. Left out, it was changed. */
  event?: 'add' | 'unlink';
}

/** What the hub tells a dev server: files that were written just now. The writes are numbered from 1. */
export interface WroteEvent {
  number: number;
  files: WroteFile[];
  /** Told once more because a page did not get it: to be handed on whatever was handed on before. */
  again?: true;
  /** Someone else wrote, the hub does not know what: the dev server looks at the files it has read. */
  look?: true;
}

/**
 * How far the code that the hub knows was written has reached the dev server. A page has a write once it has taken
 * what the dev server made of it, or was loaded after the dev server took it.
 */
export interface CodeState {
  /** Names the hub that counts: one that was started again counts from 1 again. */
  run: string;
  /** The number of the last write. */
  written: number;
  /** The last write a dev server said it took, and when. From then on, a page that asks gets it. */
  taken: number;
  takenAt: number;
  /** How long ago that was when this was sent, in ms: a page's clock may not be the hub's. */
  ago: number;
  /** The dev server that listens: "vite", "webpack" or "turbopack". Left out, none does, and the system's watcher is all there is. */
  by?: string;
}

/**
 * What a page knows of the code it runs, from the dev server that serves it, on `window.__lastWordCode`. The event
 * named `CODE_EVENT` is sent on `window` when it changes.
 */
export interface PageCode {
  /** The hub whose writes are counted (`CodeState.run`). */
  run: string;
  /** The last write the page has: it was loaded after the dev server took it, or it has taken the update for it. */
  has: number;
  /** The code does not compile now: what the dev server said of it. */
  broken?: string;
}

export const CODE_EVENT = 'lastword:code';

export interface HubState {
  edits: Edit[];
  variations: VariationRequest[];
  agent: AgentPresence;
  /** Left out by an older hub, which tells no dev server of a write. */
  code?: CodeState;
  /** Whether the hub writes a plain change of words itself. Left out by an older hub, which does. */
  writes?: boolean;
  /** The latest lines of what the agent did, oldest first. */
  activity: AgentActivity[];
}

/** What the hub answers when the page asks to open a place of the code in the person's editor. */
export interface OpenResult {
  opened: boolean;
  /** The place, as `file:line:column` from the project folder. */
  place: string;
  /** The editor that was started, or why none was. */
  detail: string;
}

/** Work handed to an agent in one go. */
export interface AgentWork {
  edits: Edit[];
  variations: VariationRequest[];
  /** The project folder the file paths in the edits are relative to. */
  root?: string;
  /** Ids of what this agent was handed before and never reported. */
  again?: string[];
  /** What the dev server's own agent replaced in the code for a note so far, by the note's id. */
  made?: Record<string, MadeLog>;
  /** What the dev server changed in the code itself since this agent last took work, file by file, oldest first. */
  lastWord?: SelfWrite[];
}

/** One file the hub changed by itself for a note: it put code back, or a version in. `note` is what the note asked. */
export interface SelfWrite {
  file: string;
  did: string;
  note: string;
}

export interface EditResult {
  id: string;
  status: 'applied' | 'failed';
  note?: string;
  /** For a note that asks for versions: the versions, said and not built. */
  versions?: SaidVersion[];
}

/** The header every caller of the hub names its token in. */
export const TOKEN_HEADER = 'x-lastword-token';

/** How an edit stands after an agent reported it. */
export interface Reported {
  id: string;
  status: Edit['status'] | 'unknown';
  /** How many of a note's versions the person can compare. */
  versions?: number;
  /** The versions that do not fit the code, and why. The agent may say them once more. */
  missed?: { number: number; why: string }[];
}

/** What the page loader puts on `window.__lastWord`. */
export interface ClientConfig {
  hub: string;
  token: string;
}
