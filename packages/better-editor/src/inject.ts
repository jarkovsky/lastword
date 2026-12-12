import { type HubInfo, hubUrl } from './hub/ensure.js';
import type { ClientConfig } from './shared/protocol.js';

/**
 * The script that loads the editor into a page. It runs once per page load,
 * records where the hub is, and adds the editor as a module script.
 */
export function loaderSnippet(info: Pick<HubInfo, 'port' | 'token'>): string {
  const config: ClientConfig = { hub: hubUrl(info), token: info.token };
  const source = `${config.hub}/client/editor.js`;
  return (
    `(function(){if(window.__betterEditor)return;` +
    `window.__betterEditor=${JSON.stringify(config)};` +
    `var s=document.createElement("script");s.type="module";s.src=${JSON.stringify(source)};` +
    `document.head.appendChild(s)})();`
  );
}
