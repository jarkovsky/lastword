import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { until } from '../support.js';
import { viteDemo } from './support/demo.js';
import { status, ui } from './support/ui.js';

/** The page's line to the dev server, which can go away and come back. */

const demo = viteDemo();
const { api, read, test } = demo;

describe('the stream of events', () => {
  test('the page opens its stream with a ticket, never with the token in an address, and comes back by itself when the dev server does, with one stream', { mode: 'off' }, async (page) => {
    const { token } = JSON.parse(read('.lastword/hub.json'));
    // Every address the page asks for, and every stream it opens with how it stands: 0 opening, 1 open, 2 closed.
    const addresses = [];
    page.on('request', (request) => addresses.push(request.url()));
    await page.addInitScript(() => {
      window.__streams = [];
      window.EventSource = class extends window.EventSource {
        constructor(...given) {
          super(...given);
          window.__streams.push(this);
        }
      };
    });
    await page.reload();
    await ui(page, '.rail').waitFor();
    const streams = () => page.evaluate(() => window.__streams.map((stream) => stream.readyState));
    const tickets = () => addresses.filter((address) => address.endsWith('/api/ticket')).length;
    const says = () => ui(page, '.dock .agent').getAttribute('title');
    const away = async () => (await says()).startsWith('Dev server unreachable');
    await until(async () => !(await away()), 'the page to reach the dev server');
    assert.deepEqual(await streams(), [1]);

    // The dev server goes: the page says so, keeps no stream open, and asks again only now and then.
    await demo.stopHub();
    await until(away, 'the page to say the dev server is away');
    const before = tickets();
    await page.waitForTimeout(4000);
    assert.ok((await streams()).every((state) => state === 2), `no stream is left open: ${await streams()}`);
    assert.ok(tickets() - before <= 5, `asked for ${tickets() - before} tickets in four seconds`);

    // Back, the page is online again with one stream, and does not go on asking.
    await demo.startHub();
    await until(async () => !(await away()), 'the page to be back', 20_000);
    const opened = (await streams()).filter((state) => state !== 2).length;
    assert.equal(opened, 1);
    const asked = tickets();
    await page.waitForTimeout(2000);
    assert.equal(tickets(), asked);
    assert.equal((await streams()).filter((state) => state !== 2).length, 1);

    // The stream works: what changes in the dev server reaches the page.
    const now = Date.now();
    const change = { id: `back-${now}`, kind: 'text', page: '/elsewhere', target: { parent: 'src/App.tsx:1:1', callers: [], tag: 'h1' }, before: 'Old', after: 'New', reach: 0, status: 'pending', createdAt: now, updatedAt: now };
    await api('/api/edits', { method: 'POST', body: JSON.stringify(change) });
    await until(async () => (await status(page)).includes('1 to send'), 'the page to hear of the change');

    // No address held the token: each stream was opened with a ticket of its own.
    const opens = addresses.filter((address) => address.includes('/api/events'));
    assert.ok(opens.length >= 2);
    for (const address of addresses) assert.ok(!address.includes(token), address);
    const used = opens.map((address) => new URL(address).searchParams.get('ticket'));
    assert.ok(used.every(Boolean));
    assert.equal(new Set(used).size, used.length);
  });
});
