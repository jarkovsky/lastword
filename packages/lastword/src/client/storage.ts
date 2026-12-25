/** What the editor remembers by a name of its own. Where the browser blocks storage it remembers nothing, and all else works. */
class Memory {
  constructor(private readonly storage: () => Storage) {}

  recall(name: string): string | null {
    try {
      return this.storage().getItem(`lastword:${name}`);
    } catch {
      return null;
    }
  }

  /** Remembers a value, or with null forgets it. Says whether it could. */
  remember(name: string, value: string | null): boolean {
    try {
      if (value === null) this.storage().removeItem(`lastword:${name}`);
      else this.storage().setItem(`lastword:${name}`, value);
      return true;
    } catch {
      return false;
    }
  }

  /** What was remembered, for the last time. */
  take(name: string): string | null {
    const value = this.recall(name);
    this.remember(name, null);
    return value;
  }
}

/** Kept from one visit to the next. */
export const thisBrowser = new Memory(() => localStorage);
/** Kept from page to page, for as long as the tab is open. */
export const thisTab = new Memory(() => sessionStorage);
