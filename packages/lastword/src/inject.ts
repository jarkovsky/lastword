import { type HubInfo, hubUrl } from './hub/ensure.js';
import type { ClientConfig } from './shared/protocol.js';

/** The loading script, around the two values that change: where the hub is, and where the editor's code is. */
const script = (config: string, source: string): string =>
  `(function(){if(window.__lastWord)return;` +
  `window.__lastWord=${config};` +
  `var s=document.createElement("script");s.type="module";s.src=${source};` +
  `document.head.appendChild(s)})();`;

/** JSON that cannot end the script element it is written into. */
const inert = (json: string): string => json.replace(/</g, '\\u003c');

/**
 * The script that loads the editor into a page. It runs once per page load,
 * records where the hub is, and adds the editor as a module script.
 */
export function loaderSnippet(info: Pick<HubInfo, 'port' | 'token'>): string {
  const config: ClientConfig = { hub: hubUrl(info), token: info.token };
  return script(inert(JSON.stringify(config)), inert(JSON.stringify(`${config.hub}/client/editor.js`)));
}

/**
 * A JavaScript expression that gives the same script, for code that runs on the
 * server each time a page is rendered. It reads the hub's address from the hub's
 * file at that moment. A bundler that keeps compiled files between runs would
 * otherwise keep serving the address of a hub that is gone.
 *
 * Where the file cannot be read, such as outside Node.js or before the hub has
 * written it, it gives no script, and that render has no editor: an address
 * remembered from another run may name a hub that is gone, or someone else's.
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
    `${JSON.stringify(middle)}+j(h+"/client/editor.js")+${JSON.stringify(tail)}` +
    `}catch{return ""}})()`
  );
}
