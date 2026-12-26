import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Demo, click, clickMarker, noteField, pictures, point, switchOn, ui, until, viteDev } from './support.js';

/**
 * A clip of the page for the agent, recorded in a real browser with the real mouse and keyboard. The browser
 * here answers its own question about recording the tab (`test/browser/support.js`); the question itself,
 * as a person sees it, is the browser's and is not shown in a browser that a program drives.
 */

const root = resolve(fileURLToPath(new URL('../../../../examples/vite-demo/', import.meta.url)));
const source = 'src/App.tsx';
const demo = await Demo.prepare(root, [source]);
const { skip, edits, recorded, plan, lines, open, tidy } = demo;
const TIMEOUT = 60_000;

before(() => demo.start(viteDev, '', { LASTWORD_DIRECT: 'off' }));
after(() => demo.stop());

const visible = (page, selector) => ui(page, selector).isVisible();
const stop = (page) => ui(page, '.recording');
/** Keeps every stream the page is given, so that a test can see whether its tracks were stopped. */
const watchStreams = (page) =>
  page.evaluate(() => {
    const ask = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    window.__streams = [];
    navigator.mediaDevices.getDisplayMedia = async (options) => {
      const stream = await ask(options);
      window.__streams.push(stream);
      return stream;
    };
  });
const tracks = (page) => page.evaluate(() => window.__streams.flatMap((stream) => stream.getTracks().map((track) => track.readyState)));
/** Writes a note on the heading and leaves its box open. */
const startNote = async (page, words) => {
  const heading = page.locator('h1');
  await switchOn(page, 'note');
  await click(page, heading);
  await noteField(page).waitFor();
  await page.keyboard.type(words);
};

test('a clip is recorded from a note while the page is used as it is, and the agent gets the pictures that are shown', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  let id = '';
  try {
    await watchStreams(page);
    await startNote(page, 'The dialog covers the table');
    await click(page, ui(page, '.sheet.note .rec'));

    // Recording: of the editor, only the control that stops it is there, and the page hears the mouse.
    await stop(page).waitFor();
    for (const part of ['.rail', '.dock', '.launcher', '.sheet.note']) assert.equal(await visible(page, part), false, part);
    assert.match(await stop(page).innerText(), /0:0\d \/ 0:10/);
    const button = page.getByRole('button', { name: 'Send reminders' });
    await button.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(800);
    await click(page, button);
    await page.getByRole('dialog').waitFor();
    await page.waitForTimeout(1200);
    await page.keyboard.press('Escape');

    // Stopped: the capture ends with it, and the box comes back as it was, with the pictures in it.
    await stop(page).waitFor({ state: 'hidden' });
    await until(async () => (await tracks(page)).every((state) => state === 'ended') || null, 'every track to be stopped');
    assert.equal((await tracks(page)).length, 1);
    await noteField(page).waitFor();
    assert.equal(await noteField(page).inputValue(), 'The dialog covers the table');
    assert.ok(await visible(page, '.rail'));
    // Escape went to the editor alone: the page's dialog is still open.
    assert.ok(await page.getByRole('dialog').isVisible());
    const widths = await pictures(page, '.sheet.note');
    assert.ok(widths.length >= 2 && widths.length <= 8, `${widths.length} pictures`);
    assert.ok(widths.every((width) => width === 1024), `pictures ${widths} wide`);
    const caption = await ui(page, '.sheet.note .clip .cap').innerText();
    // A note on an element: the agent gets how it moved as well, as numbers.
    assert.match(caption, new RegExp(`^Clip, \\d+\\.\\d s: the agent gets these ${widths.length} pictures, and how the element moved in numbers$`));
    const times = await ui(page, '.sheet.note .clip figcaption').allInnerTexts();
    assert.equal(times[0], '0.00 s');

    await click(page, ui(page, '.sheet.note .btn:has-text("Add note")'));
    const [note] = await recorded();
    id = note.id;
    const clip = await until(async () => (await edits())[0].clip, 'the clip to be kept');
    assert.deepEqual(clip.frames.map((frame) => `${frame.at.toFixed(2)} s`), times);
    for (const frame of clip.frames) {
      assert.match(frame.file, new RegExp(`^\\.lastword/clips/${note.id}/1/\\d-\\d+\\.\\d{2}s\\.jpg$`));
      // What the agent opens is what the page showed: a JPEG the browser made.
      assert.deepEqual([...readFileSync(join(root, frame.file)).subarray(0, 3)], [0xff, 0xd8, 0xff]);
    }
    // With no mode on, the page has its clicks again, and the dialog is closed as the person would.
    await page.keyboard.press('Escape');
    await ui(page, '.rail .tool.on[data-mode="note"]').waitFor({ state: 'detached' });
    await click(page, page.getByRole('dialog').getByRole('button', { name: 'Cancel' }));
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    // On the note's card, the same pictures, fetched from the hub.
    await clickMarker(page, page.locator('h1'), 'A note');
    assert.equal((await pictures(page, '.popover .item')).length, clip.frames.length);

    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    const run = lines('claude.jsonl').at(-1);
    assert.match(run.prompt, /A "clip" is what the person recorded of the page/);
    assert.ok(clip.frames.every((frame) => run.prompt.includes(`"file": "${frame.file}"`)));
  } finally {
    await tidy(page);
  }
  // Taken away with its note, the clip is gone from the disk.
  assert.equal(existsSync(join(root, '.lastword/clips', id)), false);
});

/**
 * How light each picture of the strip in a box is at a point of the window, from 0 to 255. The pictures there are
 * the page's own, before they are sent, so the page can read them.
 */
const lightAt = (page, within, at) =>
  ui(page, `${within} .clip img`).evaluateAll(async (images, at) => {
    const light = [];
    for (const image of images) {
      await image.decode().catch(() => {});
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const scale = image.naturalWidth / innerWidth;
      const [r, g, b] = context.getImageData(Math.round(at.x * scale), Math.round(at.y * scale), 1, 1).data;
      light.push(Math.round((r + g + b) / 3));
    }
    return light;
  }, at);

test('a change that lasts a single frame is in the pictures, with the frame after it that shows it gone', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    await startNote(page, 'The button flickers');
    await click(page, ui(page, '.sheet.note .rec'));
    await stop(page).waitFor();
    // A square over the page, white, then black for exactly one frame the page draws, then white again.
    await page.evaluate(async () => {
      const square = document.createElement('div');
      square.id = 'flash';
      square.style.cssText = 'position:fixed;left:300px;top:300px;width:240px;height:240px;background:#fff;z-index:9999;pointer-events:none';
      document.body.append(square);
      await new Promise((resolve) => setTimeout(resolve, 500));
      await new Promise((resolve) =>
        requestAnimationFrame(() => {
          square.style.background = '#000';
          requestAnimationFrame(() => {
            square.style.background = '#fff';
            resolve();
          });
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    await page.keyboard.press('Escape');
    await stop(page).waitFor({ state: 'hidden' });
    await pictures(page, '.sheet.note');
    const light = await lightAt(page, '.sheet.note', { x: 420, y: 420 });
    const dark = light.findIndex((value) => value < 60);
    assert.ok(dark > 0, `a picture shows the square black: ${light}`);
    assert.ok(light.slice(dark + 1).some((value) => value > 200), `a later picture shows it white again: ${light}`);
    assert.ok(light.at(-1) > 200, `it ends white: ${light}`);
    await click(page, ui(page, '.sheet.note .btn:has-text("Cancel")'));
  } finally {
    await page.evaluate(() => document.querySelector('#flash')?.remove()).catch(() => {});
    await tidy(page);
  }
});

test('a clip on an element hands the agent how it moved, as numbers: its transitions, and where it stood in each picture', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  try {
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'moves';
      style.textContent = 'h1 { transition: opacity 300ms ease-out; }';
      document.head.append(style);
    });
    await startNote(page, 'The heading should settle more softly');
    await click(page, ui(page, '.sheet.note .rec'));
    await stop(page).waitFor();
    await page.evaluate(async () => {
      const heading = document.querySelector('h1');
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      await wait(300);
      // A transition the page's style makes, then a jump that nothing animates.
      heading.style.opacity = '0.3';
      await wait(700);
      heading.style.transform = 'translateY(40px)';
      await wait(400);
      heading.style.transform = '';
      await wait(400);
    });
    await page.keyboard.press('Escape');
    await stop(page).waitFor({ state: 'hidden' });
    await pictures(page, '.sheet.note');
    await click(page, ui(page, '.sheet.note .btn:has-text("Add note")'));
    const clip = await until(async () => (await edits())[0]?.clip, 'the clip to be kept');
    const faded = clip.motion.movements.find((movement) => movement.property === 'opacity');
    assert.deepEqual(
      { kind: faded.kind, element: faded.element, duration: faded.duration, easing: faded.easing, iterations: faded.iterations },
      { kind: 'transition', element: 'noted', duration: 300, easing: 'ease-out', iterations: 1 },
    );
    assert.deepEqual(faded.keyframes.map((frame) => frame.values.opacity), ['1', '0.3']);
    assert.ok(faded.startedAt > 0.1 && faded.startedAt < 1, `started at ${faded.startedAt} s`);
    // The jump shows in where the heading stood: lower by 40 pixels in one picture, and back.
    const tops = clip.frames.map((frame) => frame.element.y);
    assert.ok(tops.some((top) => Math.round(top - tops[0]) === 40), `the heading's top in each picture: ${tops}`);
    assert.ok(clip.frames.some((frame) => frame.element.opacity < 1 && frame.element.opacity > 0.25));
    assert.ok(clip.frames.some((frame) => frame.element.transform.startsWith('matrix(1, 0, 0, 1, 0, 40)')));

    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    const run = lines('claude.jsonl').at(-1);
    assert.match(run.prompt, /the person judges the movement/);
    assert.match(run.prompt, /"durationMs": 300/);

    // The heading looks at rest as it did. The note was about how it moves, so the card does not offer a reload for that.
    await clickMarker(page, page.locator('h1'), 'A note');
    const meta = () => ui(page, '.popover .meta').textContent();
    await until(async () => /looks the same at rest/.test(await meta()), 'the card to say what may have changed', 12_000);
    assert.match(await meta(), /What changed may be in how it moves\./);
    assert.equal(await ui(page, '.popover .btn:has-text("Reload the page")').count(), 0);
  } finally {
    await page.evaluate(() => {
      document.querySelector('#moves')?.remove();
      document.querySelector('h1')?.removeAttribute('style');
    }).catch(() => {});
    await tidy(page);
  }
});

test('the card of a note opens the recording in a tab of its own, at an address without the token, where it plays and seeks, and no agent is handed it', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  try {
    await startNote(page, 'The dialog covers the table');
    await click(page, ui(page, '.sheet.note .rec'));
    await stop(page).waitFor();
    const button = page.getByRole('button', { name: 'Send reminders' });
    await click(page, button);
    await page.getByRole('dialog').waitFor();
    await page.waitForTimeout(800);
    await click(page, stop(page));
    await stop(page).waitFor({ state: 'hidden' });
    await pictures(page, '.sheet.note');
    await click(page, ui(page, '.sheet.note .btn:has-text("Add note")'));
    const clip = await until(async () => (await edits())[0]?.clip, 'the clip to be kept');
    assert.match(clip.film, /^\.lastword\/clips\/[\w-]+\/1\/film\.webm$/);
    await page.keyboard.press('Escape');
    await click(page, page.getByRole('dialog').getByRole('button', { name: 'Cancel' }));
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    await clickMarker(page, page.locator('h1'), 'A note');
    const watch = ui(page, '.popover .clip .btn:has-text("Watch the recording")');
    await watch.waitFor();
    const opened = page.context().waitForEvent('page');
    await click(page, watch);
    const tab = await opened;
    await tab.waitForLoadState();
    // The tab's address is one the hub made for this film alone; the token is in nothing the tab holds or keeps.
    const { token, hub } = await page.evaluate(() => window.__lastWord);
    assert.match(tab.url(), /^http:\/\/127\.0\.0\.1:\d+\/watch\/[\w-]{24}$/);
    const kept = await tab.evaluate(() => ({ href: location.href, history: history.length, referrer: document.referrer, type: document.contentType, scripts: document.scripts.length }));
    assert.deepEqual(kept, { href: tab.url(), history: 1, referrer: '', type: 'video/webm', scripts: 0 });
    assert.ok(!JSON.stringify(kept).includes(token) && !tab.url().includes('token'));
    // It is served as a video with nothing allowed to run, from the hub's own address, not the page's.
    const served = await fetch(tab.url(), { headers: { range: 'bytes=0-15' } });
    assert.equal(served.status, 206);
    assert.equal(served.headers.get('content-type'), 'video/webm');
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
    assert.match(served.headers.get('content-security-policy'), /^default-src 'none'; media-src 'self'/);
    assert.equal(new URL(tab.url()).origin, new URL(hub).origin);
    assert.notEqual(new URL(tab.url()).origin, new URL(page.url()).origin);
    // The browser shows the film with its own player: it plays, and moves to its middle when asked.
    const played = await tab.evaluate(async () => {
      const video = document.querySelector('video');
      if (!video) return 'no video';
      video.muted = true;
      await video.play().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 600));
      const playing = { width: video.videoWidth, time: video.currentTime, duration: video.duration, error: video.error?.code ?? null };
      video.pause();
      const middle = video.duration / 2;
      const sought = new Promise((resolve) => video.addEventListener('seeked', resolve, { once: true }));
      video.currentTime = middle;
      await sought;
      return { ...playing, middle, after: video.currentTime };
    });
    assert.equal(played.error, null, JSON.stringify(played));
    assert.ok(played.width > 0 && played.time > 0.2 && Number.isFinite(played.duration), JSON.stringify(played));
    assert.ok(Math.abs(played.after - played.middle) < 0.1, JSON.stringify(played));
    // The page that opened it is not reachable from the tab.
    assert.equal(await tab.evaluate(() => window.opener), null);
    await tab.close();

    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');
    assert.doesNotMatch(lines('claude.jsonl').at(-1).prompt, /film|webm/i);
  } finally {
    await tidy(page);
  }
});

test('the pictures of a kept clip are got with the token in a header, shown from addresses of the page, got once while on show, and let go when their strip goes', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply', delay: 1500 });
  const page = await open();
  const asked = [];
  page.on('request', (request) => {
    if (/\/api\/clips\/.*\.(jpg|png)/.test(request.url())) asked.push(request.url());
  });
  try {
    await startNote(page, 'The heading moves');
    await click(page, ui(page, '.sheet.note .rec'));
    await stop(page).waitFor();
    await page.evaluate(() => {
      document.querySelector('h1').style.transform = 'translateY(30px)';
    });
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await stop(page).waitFor({ state: 'hidden' });
    await pictures(page, '.sheet.note');
    await click(page, ui(page, '.sheet.note .btn:has-text("Add note")'));
    const clip = await until(async () => (await edits())[0]?.clip, 'the clip to be kept');
    await page.keyboard.press('Escape');

    await clickMarker(page, page.locator('h1'), 'A note');
    await pictures(page, '.popover');
    const { token } = await page.evaluate(() => window.__lastWord);
    const shown = await ui(page, '.popover .clip img').evaluateAll((images) => images.map((image) => image.src));
    assert.equal(shown.length, clip.frames.length);
    assert.ok(shown.every((src) => src.startsWith('blob:') && !src.includes(token)), JSON.stringify(shown));
    assert.equal(asked.length, clip.frames.length);
    assert.ok(asked.every((url) => !url.includes('token')), JSON.stringify(asked));

    // Sent, the card is drawn again with its new state: its strip is new, and shows the pictures already got.
    await ui(page, '.popover .clip img').evaluateAll((images) => images.forEach((image) => image.setAttribute('data-was', '')));
    await click(page, ui(page, '.popover .btn:has-text("Send")'));
    await ui(page, '.popover .clip img:not([data-was])').first().waitFor();
    await pictures(page, '.popover');
    assert.deepEqual(await ui(page, '.popover .clip img').evaluateAll((images) => images.map((image) => image.src)), shown);
    assert.equal(asked.length, clip.frames.length, 'no picture is got again');

    // Closed, the card's pictures are let go a moment later.
    await page.keyboard.press('Escape');
    await ui(page, '.popover .clip').waitFor({ state: 'detached' });
    const gone = () => page.evaluate((src) => fetch(src).then(() => false, () => true), shown[0]);
    await until(gone, 'the pictures to be let go', 5000);
  } finally {
    await page.evaluate(() => document.querySelector('h1')?.removeAttribute('style')).catch(() => {});
    await tidy(page);
  }
});

test('a picture of a kept clip that did not come is asked for once more when the dev server is back, and then shows on the card that is open', { skip, timeout: TIMEOUT }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  // Each picture fails the first time the page asks for it, as when the dev server is away.
  const asked = new Map();
  await page.route(/\/api\/clips\/.*\.(jpg|png)$/, (route) => {
    const file = new URL(route.request().url()).pathname;
    asked.set(file, (asked.get(file) ?? 0) + 1);
    return asked.get(file) === 1 ? route.abort() : route.continue();
  });
  try {
    await startNote(page, 'The heading moves');
    await click(page, ui(page, '.sheet.note .rec'));
    await stop(page).waitFor();
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await stop(page).waitFor({ state: 'hidden' });
    await pictures(page, '.sheet.note');
    await click(page, ui(page, '.sheet.note .btn:has-text("Add note")'));
    const clip = await until(async () => (await edits())[0]?.clip, 'the clip to be kept');
    await page.keyboard.press('Escape');
    await ui(page, '.rail .tool.on[data-mode="note"]').waitFor({ state: 'detached' });

    await clickMarker(page, page.locator('h1'), 'A note');
    await until(() => (asked.size === clip.frames.length && [...asked.values()].every((count) => count === 1)) || null, 'every picture to be asked for');
    await until(async () => (await ui(page, '.popover .item .clip img').evaluateAll((images) => images.every((image) => image.complete && !image.naturalWidth))) || null, 'the card to show that none came');

    // The dev server is back: each picture is asked for once more, and the card that stayed open shows it.
    await demo.stopHub();
    await demo.startHub();
    assert.equal((await pictures(page, '.popover .item')).length, clip.frames.length);
    assert.deepEqual([...asked.values()], clip.frames.map(() => 2));
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await tidy(page);
  }
});

test('a message about the page and an answer to a note record a clip too, and a recording stops at its limit', { skip, timeout: TIMEOUT * 2 }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  try {
    await watchStreams(page);
    // The message about the page, stopped with the mouse.
    const composer = ui(page, '.composer textarea');
    if (!(await composer.isVisible())) await click(page, ui(page, '.dock .head'));
    await click(page, composer);
    await page.keyboard.type('The page is slow to settle');
    // Another tool's round button in the corner, as devtools put one: the control that stops steps aside for it, as the editor's round button does.
    await page.evaluate(() => {
      const other = document.createElement('button');
      other.id = 'other-tool';
      other.style.cssText = 'position:fixed;right:12px;bottom:12px;width:48px;height:48px;border-radius:50%;z-index:99999';
      document.body.append(other);
    });
    await click(page, ui(page, '.composer .rec'));
    await stop(page).waitFor();
    const other = await page.locator('#other-tool').boundingBox();
    const stopAt = await stop(page).boundingBox();
    assert.ok(stopAt.x + stopAt.width <= other.x, `the control that stops (${JSON.stringify(stopAt)}) is clear of the other button (${JSON.stringify(other)})`);
    await page.evaluate(() => document.querySelector('#other-tool').remove());
    await page.waitForTimeout(1000);
    await click(page, stop(page));
    // Stopped by the press, long before the limit.
    await stop(page).waitFor({ state: 'hidden', timeout: 4000 });
    assert.ok((await pictures(page, '.composer')).length >= 1);
    assert.match(await ui(page, '.composer .clip .cap').innerText(), /^Clip, [0-4]\.\d s:/);
    assert.equal(await composer.inputValue(), 'The page is slow to settle');
    // Taken out again, and recorded again.
    await click(page, ui(page, '.composer .btn:has-text("Remove the clip")'));
    assert.equal(await ui(page, '.composer .clip').count(), 0);
    await click(page, ui(page, '.composer .rec'));
    await stop(page).waitFor();
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
    await stop(page).waitFor({ state: 'hidden' });
    await pictures(page, '.composer');
    await click(page, ui(page, '.composer .plane'));
    await until(async () => lines('claude.jsonl').some((run) => run.prompt.includes('The page is slow to settle')), 'the message to reach the agent');
    const message = lines('claude.jsonl').find((run) => run.prompt.includes('The page is slow to settle'));
    assert.match(message.prompt, /"clip": \{/);

    // An answer to a note: the card comes back with the pictures beside what is typed, and goes on the next turn.
    await startNote(page, 'Make this warmer');
    await page.keyboard.press('ControlOrMeta+Enter');
    await until(async () => (await edits()).find((edit) => edit.note === 'Make this warmer')?.status === 'landed', 'the note to be answered');
    await page.keyboard.press('Escape');
    await clickMarker(page, page.locator('h1'), 'A note');
    const field = ui(page, '.popover textarea[aria-label="Answer to the agent"]');
    await click(page, field);
    await page.keyboard.type('Warmer still, see the clip');
    await click(page, ui(page, '.popover .answering .rec'));
    await stop(page).waitFor();
    // Left alone, it stops itself at the limit and says so.
    await stop(page).waitFor({ state: 'hidden', timeout: 14_000 });
    await field.waitFor();
    assert.equal(await field.inputValue(), 'Warmer still, see the clip');
    assert.match(await ui(page, '.popover .answering .clip .said').innerText(), /Stopped at the 10-second limit/);
    assert.ok((await ui(page, '.popover .answering .clip .cap').innerText()).startsWith('Clip, 10.0 s'));
    assert.ok((await tracks(page)).every((state) => state === 'ended'));
    await click(page, field);
    await page.keyboard.press('Enter');
    const answered = await until(async () => {
      const note = (await edits()).find((edit) => edit.thread?.length);
      return note?.status === 'landed' ? note : null;
    }, 'the answer to be answered');
    assert.equal(answered.thread[0].clip, undefined);
    assert.equal(answered.clip.seconds, 10);
    assert.equal(await ui(page, '.popover .answering .clip').count(), 0);
  } finally {
    await tidy(page);
  }
});

test('a card that holds a clip of the note keeps its box to answer in, and the buttons under it, in view when a clip is recorded for the answer', { skip, timeout: TIMEOUT * 2 }, async () => {
  plan({ mode: 'apply' });
  const page = await open();
  try {
    // A note on a section in the middle of the page: the card has the room beside it, and no more.
    const section = page.locator('section.dashboard');
    await section.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const reminders = section.locator('button:has-text("Send reminders")');
    // What is recorded: the dialog the section opens, opened and closed again, so that the clip keeps several pictures.
    const show = async () => {
      for (let round = 0; round < 2; round++) {
        await page.waitForTimeout(500);
        await click(page, reminders);
        await page.locator('.dialog').waitFor();
        await page.waitForTimeout(700);
        await click(page, page.locator('.dialog button:has-text("Cancel")'));
        await page.locator('.dialog').waitFor({ state: 'hidden' });
      }
      await page.waitForTimeout(500);
    };
    await switchOn(page, 'note');
    await click(page, section, 0.97, 0.985);
    await noteField(page).waitFor();
    await page.keyboard.type('The dialog just pops in');
    await click(page, ui(page, '.sheet.note .rec'));
    await stop(page).waitFor();
    await show();
    await page.keyboard.press('Escape');
    await stop(page).waitFor({ state: 'hidden' });
    await pictures(page, '.sheet.note');
    await click(page, ui(page, '.sheet.note .btn:has-text("Add note")'));
    const [note] = await recorded();
    assert.equal(note.target.tag, 'section');
    await page.keyboard.press('Escape');
    await click(page, ui(page, '.dock .send'));
    await until(async () => (await edits())[0].status === 'landed', 'the note to be answered');

    // Its card, answered, with the clip's pictures; then a clip for the answer, a second strip on the card.
    await clickMarker(page, section, 'A note');
    await pictures(page, '.popover .item');
    const field = ui(page, '.popover textarea[aria-label="Answer to the agent"]');
    await click(page, field);
    await page.keyboard.type('Quicker still, see the clip');
    await click(page, ui(page, '.popover .answering .rec'));
    await stop(page).waitFor();
    await show();
    // On a busy machine the pictures of the new clip come a moment after their strip, and the strip grows when they do.
    // Here they always do: each image first waits on an address that does not answer, then gets its picture.
    await page.route('**/held-picture', () => {});
    await page.evaluate(() => {
      const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      Object.defineProperty(HTMLImageElement.prototype, 'src', {
        configurable: true,
        get() {
          return source.get.call(this);
        },
        set(value) {
          if (!String(value).startsWith('blob:')) return source.set.call(this, value);
          source.set.call(this, `${location.origin}/held-picture`);
          setTimeout(() => source.set.call(this, value), 800);
        },
      });
    });
    await page.keyboard.press('Escape');
    await stop(page).waitFor({ state: 'hidden' });
    await pictures(page, '.popover .answering');
    assert.equal(await ui(page, '.popover .clip').count(), 2);

    // Once the card has settled, what the person goes on with is in view: the box, its send button, Reject and Resolve.
    let last = '';
    const seen = await until(async () => {
      const now = await page.evaluate(() => {
        const card = [...document.querySelectorAll('last-word-pin')].map((pin) => pin.shadowRoot?.querySelector('.popover')).find(Boolean);
        const list = card.querySelector('.items');
        const top = list.getBoundingClientRect().top + list.clientTop;
        const bottom = top + list.clientHeight;
        const inSight = (element) => {
          const box = element.getBoundingClientRect();
          return box.top >= top && box.bottom <= bottom;
        };
        const button = (words) => [...card.querySelectorAll('.btn')].find((one) => one.textContent.trim() === words);
        return {
          scrolls: list.scrollHeight > list.clientHeight,
          box: inSight(card.querySelector('.answer')),
          send: inSight(card.querySelector('.answer .plane')),
          Reject: inSight(button('Reject')),
          Resolve: inSight(button('Resolve')),
        };
      });
      // Twice the same: the card has settled.
      const still = JSON.stringify(now) === last;
      last = JSON.stringify(now);
      return still && now;
    }, 'the card to settle');
    assert.deepEqual(seen, { scrolls: true, box: true, send: true, Reject: true, Resolve: true });
    assert.equal(await field.inputValue(), 'Quicker still, see the clip');
  } finally {
    await tidy(page);
  }
});

test('the note box holds every one of its buttons, with a clip and without, with Live off and on; and the control that records is quiet, and named on the agent card', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  /** The buttons of the note box that are shown, and whether each lies inside the box. */
  const outside = async () => {
    const sheet = ui(page, '.sheet.note');
    await sheet.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).filter((one) => one.effect.getTiming().iterations !== Infinity).map((one) => one.finished.catch(() => {}))));
    // Measured in one go: the box may move between two questions to the page.
    return sheet.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const buttons = [...element.querySelectorAll('button')].filter((button) => button.checkVisibility() && button.getClientRects().length);
      const lies = (at) => at.left >= box.left && at.top >= box.top && at.right <= box.right && at.bottom <= box.bottom;
      return { count: buttons.length, out: buttons.filter((button) => !lies(button.getBoundingClientRect())).map((button) => button.innerText) };
    });
  };
  const control = ui(page, '.sheet.note .rec');
  try {
    for (const live of [false, true]) {
      if (live) {
        await click(page, ui(page, '.dock .switch'));
        await ui(page, '.dock .switch.on').waitFor();
      }
      await startNote(page, 'The dialog covers the table');
      // Without a clip: the control is in the row, without a word or a colour of its own.
      assert.ok(await control.isVisible());
      assert.equal(await control.innerText(), '');
      assert.equal(await control.evaluate((element) => getComputedStyle(element.querySelector('svg circle')).fill), 'none');
      assert.deepEqual((await outside()).out, [], `buttons outside the box, Live ${live ? 'on' : 'off'}, without a clip`);
      if (!live) {
        // On the agent's card the same control has its name, and the editor's own explanation for the pointer that rests on it.
        const worded = ui(page, '.composer .rec');
        assert.equal(await worded.innerText(), 'Clip');
        const at = await point(worded);
        await page.mouse.move(at.x, at.y);
        await until(async () => (await ui(page, '.tip:visible').count()) || null, 'the explanation');
        assert.match(await ui(page, '.tip').innerText(), /^Record a clip/);
      }
      await click(page, control);
      await stop(page).waitFor();
      await page.waitForTimeout(500);
      await page.keyboard.press('Escape');
      await pictures(page, '.sheet.note');
      // With one: the strip offers to record again, and the row is what it was before.
      assert.equal(await control.isVisible(), false);
      const shown = await outside();
      assert.deepEqual(shown.out, [], `buttons outside the box, Live ${live ? 'on' : 'off'}, with a clip`);
      // The ways on, Cancel, the clip's two, and the line that asks for versions with its count.
      assert.equal(shown.count, live ? 7 : 8);
      await click(page, ui(page, '.sheet.note .btn:has-text("Cancel")'));
      await noteField(page).waitFor({ state: 'detached' });
    }
  } finally {
    await tidy(page);
  }
});

test('a browser that does not let the page be recorded leaves the note as it was, with one quiet line', { skip, timeout: TIMEOUT }, async () => {
  const page = await open();
  try {
    await watchStreams(page);
    // The browser's own no, as when the person turns its question down: what it answers is a NotAllowedError.
    await page.evaluate(() => {
      navigator.mediaDevices.getDisplayMedia = () => Promise.reject(new DOMException('Permission denied by user', 'NotAllowedError'));
    });
    await startNote(page, 'Too slow');
    await click(page, ui(page, '.sheet.note .rec'));
    await until(async () => (await ui(page, '.sheet.note .clip-note').count()) || null, 'the line that says why');
    assert.equal(await ui(page, '.sheet.note .clip-note').innerText(), 'Not recorded: the browser was not allowed to record this tab.');
    assert.equal(await visible(page, '.recording'), false);
    assert.ok(await visible(page, '.rail'));
    assert.equal(await noteField(page).inputValue(), 'Too slow');
    assert.equal(await ui(page, '.sheet.note .clip').count(), 0);
    assert.deepEqual(await tracks(page), []);
    await page.keyboard.press('Enter');
    const [note] = await recorded();
    assert.equal(note.clip, undefined);
    assert.equal(existsSync(join(root, '.lastword/clips', note.id)), false);
  } finally {
    await tidy(page);
  }
});

test('the note box that asks for versions and holds a clip keeps every button inside it, wide and at 375 px, light and dark, its pictures no taller than a wide window\'s, and nothing in it moves under the pointer', { skip, timeout: TIMEOUT * 2 }, async () => {
  const page = await open();
  /** The height of each picture of the strip. */
  const heightsOf = () => ui(page, '.sheet.note .clip .shots figure').evaluateAll((figures) => figures.map((figure) => figure.getBoundingClientRect().height));
  let wide = 0;
  /** Where each button of the note box that is shown lies, by what it says or is named. */
  const buttons = async () => {
    const found = [];
    for (const button of await ui(page, '.sheet.note button:visible').all()) {
      const name = (await button.innerText()) || (await button.getAttribute('aria-label')) || (await button.getAttribute('title')) || '?';
      found.push({ name, at: await button.boundingBox() });
    }
    return found;
  };
  try {
    for (const [width, dark] of [[1280, false], [1280, true], [375, false], [375, true]]) {
      const shown = `${width} px, ${dark ? 'dark' : 'light'}`;
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate((dark) => (dark ? (document.body.style.background = '#0e0f11') : document.body.style.removeProperty('background')), dark);
      await until(async () => (await page.locator('last-word-root').evaluate((root) => root.hasAttribute('data-lw-dark'))) === dark, `the ${shown} tone`);
      await startNote(page, 'The dialog covers the table');
      await click(page, ui(page, '.sheet.note .ask .go'));
      await click(page, ui(page, '.sheet.note .ask .stepper button[aria-label="More"]'));
      await click(page, ui(page, '.sheet.note .rec'));
      await stop(page).waitFor();
      await page.waitForTimeout(500);
      await page.keyboard.press('Escape');
      await pictures(page, '.sheet.note');
      // Back from the recording, the box asks for what it asked before, and holds the clip as well.
      assert.equal(await ui(page, '.sheet.note .ask .go').getAttribute('aria-pressed'), 'true', shown);
      assert.equal(await ui(page, '.sheet.note .ask .stepper > span').textContent(), '4', shown);
      assert.equal(await noteField(page).inputValue(), 'The dialog covers the table');
      // Once the box has come in: it grows into place.
      let last = '';
      await until(async () => {
        await page.waitForTimeout(150);
        const now = JSON.stringify(await buttons());
        const still = now === last;
        last = now;
        return still;
      }, 'the box to settle');
      const box = await ui(page, '.sheet.note').boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, `the box lies in the window at ${shown}: ${JSON.stringify(box)}`);
      const before = await buttons();
      for (const one of ['Ask for versions', 'Record again', 'Remove the clip', 'Cancel']) assert.ok(before.some((button) => button.name.includes(one)), `${one} at ${shown}: ${before.map((button) => button.name)}`);
      const out = before.filter(({ at }) => at.x < box.x || at.y < box.y || at.x + at.width > box.x + box.width + 0.5 || at.y + at.height > box.y + box.height + 0.5);
      assert.deepEqual(out.map((button) => button.name), [], `buttons outside the box at ${shown}`);
      // A picture of a phone's window is shown no taller than one of a wide window, so that a strip of them stays low.
      await pictures(page, '.sheet.note');
      const heights = await heightsOf();
      if (width === 1280) wide = Math.max(wide, ...heights);
      else assert.ok(Math.max(...heights) <= wide + 0.5, `the pictures at ${shown} are ${heights.join(', ')} px high, a wide window's ${wide}`);
      // The pointer on each button in turn moves none of them.
      for (const { at } of before) {
        await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 2 });
        await page.waitForTimeout(150);
        assert.deepEqual((await buttons()).map((button) => button.at), before.map((button) => button.at), `nothing moves under the pointer at ${shown}`);
      }
      await click(page, ui(page, '.sheet.note .btn:has-text("Cancel")'));
      await noteField(page).waitFor({ state: 'detached' });
      await page.keyboard.press('Escape');
    }
  } finally {
    await tidy(page);
  }
});
