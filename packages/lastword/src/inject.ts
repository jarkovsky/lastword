import { type HubInfo, hubUrl } from './hub/ensure.js';
import type { ClientConfig } from './shared/protocol.js';

/**
 * What the page's console says when the editor's script did not come. The hub refuses a page that this machine does
 * not serve, and the browser keeps its answer from the page, so the reason is said here. It is the same for every run:
 * Next.js keeps the compiled layout it is written into.
 */
export const NOT_LOADED =
  'Last Word did not load: its local server did not answer this page. A page that is not opened as localhost needs its host in the "origins" option of Last Word.';

/** The loading script, around the two values that change: where the hub is, and where the editor's code is. */
const script = (config: string, source: string): string =>
  `(function(){if(window.__lastWord)return;` +
  `window.__lastWord=${config};` +
  `var s=document.createElement("script");s.type="module";s.src=${source};` +
  `s.onerror=function(){console.warn(${JSON.stringify(NOT_LOADED)})};` +
  `document.head.appendChild(s)})();`;

/** JSON that cannot end the script element it is written into. */
const inert = (json: string): string => json.replace(/</g, '\\u003c');

/** The script that loads the editor into a page. */
export function loaderSnippet(info: Pick<HubInfo, 'port' | 'token'>): string {
  const config: ClientConfig = { hub: hubUrl(info), token: info.token };
  return script(inert(JSON.stringify(config)), inert(JSON.stringify(`${config.hub}/client/start.js`)));
}

/**
 * A JavaScript expression that gives the same script, worked out by the app's server each time it renders a page:
 * a compiled file outlives the hub, so it must not hold the hub's address. Without a hub file it gives no script.
 */
export function loaderExpression(hubFile: string): string {
  const [head, middle, tail] = script('\u0000', '\u0001').split(/[\u0000\u0001]/);
  const hub = hubUrl({ port: 0 }).replace(/0$/, '');
  return (
    `(()=>{try{` +
    `const i=JSON.parse(process.getBuiltinModule("node:fs").readFileSync(${JSON.stringify(hubFile)},"utf8"));` +
    `const h=${JSON.stringify(hub)}+Number(i.port);` +
    `const j=(v)=>JSON.stringify(v).replace(/</g,"\\\\u003c");` +
    `return ${JSON.stringify(head)}+j({hub:h,token:String(i.token)})+` +
    `${JSON.stringify(middle)}+j(h+"/client/start.js")+${JSON.stringify(tail)}` +
    `}catch{return ""}})()`
  );
}
