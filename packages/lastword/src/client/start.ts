import type { ClientConfig } from '../shared/protocol.js';
import { Standby } from './standby.js';
import { thisBrowser } from './storage.js';

declare global {
  interface Window {
    __lastWord?: ClientConfig;
    __lastWordLoaded?: boolean;
  }
}

/**
 * Whether a program drives this browser, as an end-to-end test does, or an agent that takes a screenshot. Both should
 * meet the app as it is, so such a browser gets the editor only when it asks for it.
 */
const driven = (): boolean => navigator.webdriver && thisBrowser.recall('driven') !== '1';

function start(): void {
  const config = window.__lastWord;
  if (!config || window.__lastWordLoaded || !document.body) return;
  window.__lastWordLoaded = true;
  if (driven()) {
    console.info("Last Word stays out of a browser that a program drives. To have it there, run localStorage.setItem('lastword:driven', '1') and load the page again.");
    return;
  }
  new Standby(config);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
