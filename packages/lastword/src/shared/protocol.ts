/**
 * Types shared by the hub, the in-page editor and the MCP bridge.
 * This file must stay free of Node and DOM imports: all three sides load it.
 */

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
 * Where a rendered text comes from. See `core/project.ts`. A literal is found `exact`ly in the
 * element that shows it or as a fixed prop of one that rendered it, `traced` by following the
 * code the element shows it through (`core/trace.ts`), or by a `search` for its words.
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

/** Whether a note is a message about the page, pinned to nothing. */
export const aboutPage = (edit: Pick<Edit, 'target'>): boolean => edit.target.tag === PAGE_TAG;

/**
 * Where an edit stands. The hub moves it from one to the next: `Store` in `hub/store.ts` says how.
 * - `pending`: made on the page, not sent.
 * - `sent`: waiting for an agent to pick it up.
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
  /** Tag name of the element, lowercase. */
  tag: string;
  /** Nearby text that helps a reader place the element, such as the closest heading. */
  context?: string;
}

/** One thing said about a note before the request that stands now. `lastword` is the dev server, which put the code back itself. */
export interface Turn {
  by: 'person' | 'agent' | 'lastword';
  text: string;
  at: number;
  /** The person said no words: they turned down what the agent had made. */
  undo?: boolean;
}

/**
 * Something the dev server's own agent replaced in a file while it had a note. The hub keeps these
 * beside the note, so that an agent asked to put the code back is told what there is to put back.
 */
export interface Made {
  /** The file, from the project folder. */
  file: string;
  /** What was replaced and what with. Both absent when a whole file was written, or the text was too long to keep. */
  from?: string;
  to?: string;
  /** Every place that held it was replaced, not one. */
  all?: boolean;
  /** The run that made it handled other edits as well, so it may not be this note's. */
  shared?: boolean;
}

/** What the hub knows of what was replaced in the code for one note, oldest first. */
export interface MadeLog {
  list: Made[];
  /**
   * More was changed for the note than the list holds: by an agent of the person's own, whose
   * changes the hub does not see, or more often than the hub keeps.
   */
  partial?: boolean;
}

/** One version of a note's element that an agent built, for the person to compare with the others. */
export interface Version {
  /** What it is, in the agent's one line, such as "Cards in a 2×2 grid". Shown as it is written, and never followed. */
  says: string;
  /**
   * How the page saw it, once it has looked: `shown` when its picture is kept, `same` when it looked exactly
   * as the element did before the note, `unseen` when no page took a picture of it.
   */
  seen?: 'shown' | 'same' | 'unseen';
  /** When the page looked. A picture with the same number from another round has another time. */
  at?: number;
  /**
   * The dev server keeps what was written for it whole (`hub/restore.ts`), so it can put it in the code for the
   * person to try and take it out again by itself. Only a version the hub's own agent built can be.
   */
  kept?: boolean;
  /** Why it is not kept, in the dev server's words: a person is told it in plain words (`shared/why.ts`). */
  notKept?: string;
}

/**
 * For a note that asks for versions of its element. An agent builds them in the code one at a time; the page
 * takes a picture of each, and the hub takes it out of the code again before the next is built, or an agent does
 * when the hub is not certain it can. When they are ready, the code is as it was before the note, and the person
 * compares the pictures, tries one in the code, and picks one, or none.
 */
export interface Versions {
  /** How many the person asked for, from 2 to 4. */
  count: number;
  /** Those built so far, in order. Version 1 is the first. */
  list: Version[];
  /** What the agent that has the note does with it: builds the next version, puts the code back, or builds the chosen one for good. */
  turn?: 'build' | 'back' | 'use';
  /** The number of the version the code holds while the page is to take its picture. */
  waiting?: number;
  /** The code may hold more than it did before the note. An agent puts it back before anything else is done with the note. */
  dirty?: boolean;
  /** No more are built, and why: the person stopped it, or a version could not be built or shown. */
  stopped?: string;
  /** The version the person chose to have built for good. From then on the note goes on like any other. */
  chosen?: number;
  /**
   * The version whose code the hub put in for the person to try, for as long as the trial lasts: only ever one,
   * and taken out again by whatever ends the trial. While it is there, `dirty` is set as well.
   */
  live?: number;
  /** The page that tries it, by the tab it is in, so that only that page ends the trial when it goes. */
  liveIn?: string;
  /** Why the hub did not put a version in or take one out when it was to, in the dev server's words. */
  refused?: string;
}

/** How many versions a person can ask for, and how many they are offered to begin with. */
export const FEWEST_VERSIONS = 2;
export const MOST_VERSIONS = 4;
export const USUAL_VERSIONS = 3;

/** A number of versions a person can ask for. */
export const versionsToAsk = (count: number): number => Math.min(Math.max(Math.round(count), FEWEST_VERSIONS), MOST_VERSIONS);

/** A note whose versions are being made or compared: none was chosen yet. Only a note pinned to an element has versions. */
export const inRound = (edit: Edit): edit is Edit & { versions: Versions } => !!edit.versions && !edit.versions.chosen;

/** The versions a note starts a round with: as many as before, none made yet, and what may still be in the code put back first. */
export const newRound = (versions: Versions): Versions => ({ count: versions.count, list: [], ...(versions.dirty ? { dirty: true } : {}) });

/** Why a version is not offered to compare, in a few words; null for one that is. */
export function notOffered(version: Version): string | null {
  if (version.seen === 'shown') return null;
  return version.seen === 'same' ? 'looked as before' : 'no picture';
}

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
  /**
   * How a landed edit was confirmed: the new text was found in source, the page
   * rendered it, or (for a note, which nothing can check) the agent said so.
   */
  confirmedBy?: 'source' | 'page' | 'agent';
  /**
   * True when Last Word wrote the new text into the file itself, and no agent was asked. For a note that was
   * turned down: Last Word put the code back itself.
   */
  direct?: boolean;
  /**
   * For a retyped text that went to the agent: why the dev server did not write it into the code itself.
   * For a note that was turned down and went to the agent: why the dev server did not put the code back itself.
   * In the dev server's own words: a person is told it only in plain words (`shared/why.ts`).
   */
  notWritten?: string;
  /** For a revert, the edit it undoes. */
  reverts?: string;
  /**
   * For a note: what the person and the agent said about it before the request that stands now, oldest first.
   * A note is a conversation about one element: the person answers the agent's change with another request.
   */
  thread?: Turn[];
  /** For a note: the person turned down what the agent made of it, and what is asked now is the code as it was before. */
  undo?: boolean;
  /** For a note pinned to an element: the person asked for versions of it to compare. */
  versions?: Versions;
  createdAt: number;
  updatedAt: number;
}

/**
 * How an element looked when a note about it was sent: a copy that carries its
 * styles on its own elements, so it can be shown again after the agent's change.
 * The hub keeps it beside the note. It is for the page only, never for an agent.
 */
export interface Look {
  html: string;
  width: number;
  height: number;
  /** Two looks of the same element with the same mark look the same. */
  mark: string;
  /**
   * Which of the elements written at the same place of the code it was, and how many there were:
   * a card in a row of cards. That finds it again when the agent's change gave it other words.
   */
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

/**
 * One line of what the agent is doing, for the person to follow on the page.
 * - `person`: a message the person sent from the page.
 * - `start`, `step`: a run began; a file is being read or changed.
 * - `say`: the agent's own words.
 * - `done`, `failed`, `stopped`: how a run ended.
 * - `handed`: a retyped text went to the agent instead of being written by the dev server, and why.
 */
export interface AgentActivity {
  id: number;
  at: number;
  kind: 'person' | 'start' | 'step' | 'say' | 'done' | 'failed' | 'stopped' | 'handed';
  text: string;
}

export interface HubState {
  edits: Edit[];
  variations: VariationRequest[];
  agent: AgentPresence;
  /** Whether the dev server writes a plain change of words into the code itself. Left out by an older hub, which does. */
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
}

export interface EditResult {
  id: string;
  status: 'applied' | 'failed';
  note?: string;
}

/** The header every caller of the hub names its token in. */
export const TOKEN_HEADER = 'x-lastword-token';

/**
 * How an edit stands after an agent reported it. For a turn of a note's versions, `version` says more: how the page
 * saw the version that was built, that the note's next turn waits, or that the versions are ready to compare.
 */
export interface Reported {
  id: string;
  status: Edit['status'] | 'unknown';
  version?: NonNullable<Version['seen']> | 'next' | 'ready';
}

/** What the page loader puts on `window.__lastWord`. */
export interface ClientConfig {
  hub: string;
  token: string;
}
