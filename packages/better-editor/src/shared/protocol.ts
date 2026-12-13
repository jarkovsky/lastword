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

/** Where a rendered text comes from. See `core/project.ts`. */
export type Resolution =
  | { kind: 'literal'; confidence: 'exact' | 'search'; source: SourceRange; attribute?: string }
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
 * - `block`: a block was changed in a way plain text cannot express: formatting, links, added or removed children.
 * - `delete`: a block was removed.
 * - `add`: a block was added next to an existing one.
 * - `note`: a request in words, pinned to an element.
 */
export type EditKind = 'text' | 'block' | 'delete' | 'add' | 'note';

/**
 * - `pending`: made on the page, not sent.
 * - `sent`: waiting for an agent to pick it up.
 * - `working`: an agent has it.
 * - `applied`: the agent says it changed the code; not yet confirmed.
 * - `landed`: confirmed, in source or on the page.
 * - `mismatch`: the agent says it is done, but the page shows something else.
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

export interface Edit {
  id: string;
  kind: EditKind;
  /** Path of the page the edit was made on. */
  page: string;
  target: EditTarget;
  /** The rendered text before the edit. Empty for an added block. */
  before: string;
  /** The text the person wants. Empty for a deleted block. */
  after: string;
  /** Markup of the block before and after, for `block`, `delete` and `add`. */
  beforeHtml?: string;
  afterHtml?: string;
  /** The request, for a note. */
  note?: string;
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
  /** For a revert, the edit it undoes. */
  reverts?: string;
  createdAt: number;
  updatedAt: number;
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

export interface AgentPresence {
  /** An agent's MCP server is connected to the hub. */
  connected: boolean;
  /** An agent is waiting for work right now, so a send is picked up at once. */
  waiting: boolean;
}

export interface HubState {
  edits: Edit[];
  variations: VariationRequest[];
  agent: AgentPresence;
}

/** Work handed to an agent in one go. */
export interface AgentWork {
  edits: Edit[];
  variations: VariationRequest[];
  /** The project folder the file paths in the edits are relative to. */
  root?: string;
  /** Ids of what this agent was handed before and never reported. */
  again?: string[];
}

export interface EditResult {
  id: string;
  status: 'applied' | 'failed';
  note?: string;
}

/** What the page loader puts on `window.__betterEditor`. */
export interface ClientConfig {
  hub: string;
  token: string;
}
