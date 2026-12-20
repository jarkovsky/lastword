/**
 * What an agent answers, made fit to keep: the same for the agent the dev server runs
 * and for one that reports through the bridge.
 */

/** How long a note on an edit may be: it is shown on the edit's card. */
const MAX_NOTE = 600;

/** A note on an edit, trimmed and cut to length, or nothing when it says nothing. */
export function noteOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, MAX_NOTE) : undefined;
}

/** Other wordings of a text: those that say something, trimmed. */
export function wordingsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((option): option is string => typeof option === 'string' && !!option.trim()).map((option) => option.trim()) : [];
}
