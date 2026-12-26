import { randomId } from './dom.js';
import { thisTab } from './storage.js';

/**
 * The name of the tab this page is in: a trial belongs to a tab. The tab's own copy of it is there only between two pages,
 * since a tab that is duplicated starts with a copy of what is stored.
 */
export function tabName(): string {
  const name = thisTab.take('tab') ?? randomId();
  window.addEventListener('pagehide', () => thisTab.remember('tab', name));
  // Back from the browser's cache of pages it left, the page is alive again.
  window.addEventListener('pageshow', (event) => event.persisted && thisTab.take('tab'));
  return name;
}
