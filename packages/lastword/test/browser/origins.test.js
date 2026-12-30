import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { startHub } from '../../dist/hub/server.js';
import { loaderSnippet } from '../../dist/inject.js';
import { folder, until } from '../support.js';
import { launch } from './support/demo.js';

/**
 * Which pages get the editor, in a real browser: it is the browser that says which site a page is from, and that keeps
 * a refusal from the page. The app here is one page with the loading script in it, and its hub runs no agent and
 * writes no file. The browser finds every name that ends in `.test` on this machine.
 */

const NO_BROWSER = 'No Chromium to drive: install Chrome, or run `pnpm --filter the-last-word exec playwright-core install --no-shell chromium`';

let browser;
let hub;
let app;
let started = null;

async function start() {
  browser = await launch(['--host-resolver-rules=MAP *.test 127.0.0.1']);
  if (!browser) return;
  hub = await startHub(folder('origins'), { origins: ['named.test'] });
  app = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html><head><title>App</title></head><body><h1>An app</h1><script>${loaderSnippet(hub)}</script></body></html>`);
  });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
}

after(async () => {
  await started?.catch(() => {});
  await browser?.close();
  app?.closeAllConnections();
  app?.close();
  await hub?.close();
});

/** Opens the app under `host`, and gives the page with what its console said and how the hub answered it. */
async function open(host) {
  const context = await browser.newContext();
  const page = await context.newPage();
  // The editor stays out of a browser that a program drives, unless it asks.
  await page.addInitScript(() => localStorage.setItem('lastword:driven', '1'));
  const said = [];
  const answers = [];
  page.on('console', (message) => said.push(message.text()));
  page.on('response', (response) => response.url().startsWith(`http://127.0.0.1:${hub.port}/`) && answers.push(response.status()));
  await page.goto(`http://${host}:${app.address().port}/`);
  return { page, said, answers, close: () => context.close() };
}

const notLoaded = (said) => said.filter((line) => line.startsWith('Last Word did not load'));

test('a page that this machine serves gets the editor, and one under a name nobody gave gets none and is told why', { timeout: 120_000 }, async (t) => {
  await (started ??= start());
  if (!browser) {
    if (process.env.LASTWORD_REQUIRE_BROWSER === '1') throw new Error(NO_BROWSER);
    return t.skip(NO_BROWSER);
  }

  for (const host of ['localhost', '127.0.0.1', 'app.localhost', 'named.test']) {
    const { page, said, answers, close } = await open(host);
    await page.locator('last-word-root .launcher').waitFor();
    // The button is there, and the page has heard of the hub's state: with the token, and on a stream.
    await until(() => answers.length > 3, `the page at ${host} to ask the hub`);
    assert.deepEqual(answers.filter((status) => status >= 400), [], host);
    assert.deepEqual(notLoaded(said), [], host);
    await close();
  }

  // The same app, opened under a name that no config gave: to the hub it is a page of another site that holds the token.
  const { page, said, answers, close } = await open('other.test');
  await until(() => notLoaded(said).length, 'the page to say that the editor did not load');
  assert.match(notLoaded(said)[0], /not opened as localhost needs its host in the "origins" option/);
  assert.equal(notLoaded(said).length, 1);
  assert.equal(await page.evaluate(() => window.__lastWordLoaded), undefined);
  assert.equal(await page.locator('last-word-root').count(), 0);
  // Nor does a script of that page get anything with the token, which it holds.
  const got = await page.evaluate(async ({ hub, token }) => {
    const asked = [fetch(`${hub}/api/state`, { headers: { 'x-lastword-token': token } }), fetch(`${hub}/api/ticket`, { method: 'POST', headers: { 'x-lastword-token': token } }), fetch(`${hub}/health`)];
    return (await Promise.allSettled(asked)).map((one) => one.status);
  }, await page.evaluate(() => window.__lastWord));
  assert.deepEqual(got, ['rejected', 'rejected', 'rejected']);
  assert.deepEqual(answers.filter((status) => status < 400), []);
  await close();
});
