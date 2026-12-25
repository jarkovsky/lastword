import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { FILM_ADDRESS_MS } from '../dist/hub/routes.js';
import { startHub } from '../dist/hub/server.js';
import { CLIP_FILM_BYTES } from '../dist/shared/protocol.js';
import { FILM, FRAME as picture, PICTURE, clipOf, filmOf, folder, writeFiles } from './support.js';

// What the hub does with a clip a person recorded for a note: what it takes, where it keeps it, and when it lets it go.

let hub;
let root;

const call = async (method, path, body, token = hub.token) => {
  const response = await fetch(`http://127.0.0.1:${hub.port}${path}`, {
    method,
    headers: { 'x-lastword-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, type, body: type.startsWith('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer()) };
};
const editOf = async (id) => (await call('GET', '/api/state')).body.edits.find((edit) => edit.id === id);
/** Acts as an agent: takes what waits, and reports each of it done with `note`. */
const answerAll = async (note = 'Done.') => {
  const work = (await call('GET', '/agent/work?agent=a')).body;
  await call('POST', '/agent/results?agent=a', { results: work.edits.map((edit) => ({ id: edit.id, status: 'applied', note })) });
  return work;
};
const note = (id, extra = {}) => ({
  id,
  kind: 'note',
  page: '/',
  target: { parent: 'src/App.tsx:2:10', callers: [], tag: 'h1' },
  before: 'Old words',
  after: '',
  note: 'The heading jumps when the button is held',
  reach: 0,
  status: 'pending',
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});
const at = (file) => join(root, file);
/** A request for a path exactly as written, with the token: `fetch` would tidy the path first. */
const asWritten = (path) =>
  new Promise((resolve, reject) => {
    const sent = request({ host: '127.0.0.1', port: hub.port, path, headers: { 'x-lastword-token': hub.token } }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    sent.on('error', reject);
    sent.end();
  });

before(async () => {
  root = writeFiles(folder('clip'), { 'src/App.tsx': 'export function App() {\n  return <h1>Old words</h1>;\n}\n' });
  hub = await startHub(root);
});

after(async () => {
  await hub.close();
});

test('a clip is kept as pictures the hub names, in the project, for a note that waits to be sent, and goes with the note', async () => {
  await call('POST', '/api/edits', note('c1'));
  const first = (await call('PUT', '/api/edits/c1/clip', clipOf(3))).body.clip;
  assert.deepEqual(first, {
    seconds: 3.2,
    frames: [
      { file: '.lastword/clips/c1/1/1-0.00s.jpg', at: 0 },
      { file: '.lastword/clips/c1/1/2-1.50s.jpg', at: 1.5 },
      { file: '.lastword/clips/c1/1/3-3.00s.jpg', at: 3 },
    ],
  });
  for (const frame of first.frames) assert.deepEqual(readFileSync(at(frame.file)), picture);
  assert.deepEqual((await editOf('c1')).clip, first);
  // The page shows the pictures it sent from the hub, with the token, and only pictures the hub wrote.
  const shown = await call('GET', '/api/clips/c1/1/2-1.50s.jpg');
  assert.deepEqual([shown.status, shown.type], [200, 'image/jpeg']);
  assert.deepEqual(shown.body, picture);
  assert.equal((await call('GET', '/api/clips/c1/1/2-1.50s.jpg', undefined, 'wrong')).status, 401);
  // The token goes in a header only: an image's address can be opened in a tab, and a tab keeps it in its history.
  assert.equal((await fetch(`http://127.0.0.1:${hub.port}/api/clips/c1/1/2-1.50s.jpg?token=${hub.token}`)).status, 401);
  assert.equal((await fetch(`http://127.0.0.1:${hub.port}/api/state?token=${hub.token}`)).status, 401);
  // Nor do the routes of a note's versions: their pictures come with the token in a header, as everything else does.
  assert.equal((await fetch(`http://127.0.0.1:${hub.port}/api/edits/c1/versions/1?token=${hub.token}`)).status, 401);
  for (const route of ['try', 'use', 'keep']) {
    const asked = await fetch(`http://127.0.0.1:${hub.port}/api/versions/${route}?token=${hub.token}`, { method: 'POST', body: JSON.stringify({ id: 'c1', version: 1 }) });
    assert.equal(asked.status, 401, route);
  }
  for (const path of ['c1/1/../../../state.json', 'c1/1/notes.txt', '..%2F..%2Fstate.json', 'c1%2F1%2F..%2F..%2F..%2Fstate.json', 'c1/1/2-1.50s.jpg/']) {
    assert.equal(await asWritten(`/api/clips/${path}`), 404, path);
  }

  // Recorded again, the clip takes the place of the first.
  const second = (await call('PUT', '/api/edits/c1/clip', clipOf(1))).body.clip;
  assert.deepEqual(second.frames, [{ file: '.lastword/clips/c1/2/1-0.00s.jpg', at: 0 }]);
  assert.equal(existsSync(at('.lastword/clips/c1/1')), false);
  // Reworded, the note keeps it: the page does not say which clips there are.
  await call('POST', '/api/edits', note('c1', { note: 'The heading jumps', clip: first }));
  assert.deepEqual((await editOf('c1')).clip, second);
  // Taken off, it is gone from the files too.
  await call('DELETE', '/api/edits/c1/clip');
  assert.equal((await editOf('c1')).clip, undefined);
  assert.equal(existsSync(at('.lastword/clips/c1/2')), false);

  await call('PUT', '/api/edits/c1/clip', clipOf(2));
  await call('DELETE', '/api/edits/c1');
  assert.equal(existsSync(at('.lastword/clips/c1')), false);
});

test('the hub writes only pictures of the kinds and sizes a clip has, for a note that waits', async () => {
  await call('POST', '/api/edits', note('c2'));
  const refused = async (body, id = 'c2') => assert.equal((await call('PUT', `/api/edits/${encodeURIComponent(id)}/clip`, body)).status, 400, JSON.stringify(body).slice(0, 120));
  const png = (width, height) => {
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAAEklEQVR4nGM4QSJgGNUwKDQAAMV3UZCpNc7sAAAAAElFTkSuQmCC', 'base64');
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return `data:image/png;base64,${bytes.toString('base64')}`;
  };
  const one = (data, extra = {}) => ({ frames: [{ at: 0, data }], seconds: 1, ...extra });

  // A PNG is a picture too.
  assert.equal((await call('PUT', '/api/edits/c2/clip', one(png(16, 9)))).body.clip.frames[0].file, '.lastword/clips/c2/1/1-0.00s.png');
  await refused(one(png(4000, 9)));
  await refused(one(`data:image/jpeg;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`));
  await refused(one(png(16, 9).replace('image/png', 'image/jpeg')));
  await refused(one(PICTURE.replace('image/jpeg', 'image/svg+xml')));
  await refused(one(`data:image/jpeg;base64,${Buffer.concat([picture.subarray(0, -2)]).toString('base64')}`));
  await refused(one(`data:image/jpeg;base64,${Buffer.concat([picture, Buffer.alloc(600 * 1024)]).toString('base64')}`));
  await refused({ ...clipOf(9) });
  await refused({ frames: [], seconds: 1 });
  await refused({ frames: [{ at: 2, data: PICTURE }, { at: 1, data: PICTURE }], seconds: 3 });
  await refused(one(PICTURE, { seconds: 60 }));
  await refused(one(PICTURE, { frames: [{ at: -1, data: PICTURE }] }));
  await refused(clipOf(1), 'no-such-note');
  await refused(clipOf(1), '../state');
  await call('POST', '/api/edits', { ...note('c3'), kind: 'text', after: 'New words' });
  await refused(clipOf(1), 'c3');
  // A note an agent has is not given another clip: what it was sent with is what it is about.
  await call('POST', '/api/send', { ids: ['c2'] });
  await refused(clipOf(1));
  // Nothing was written for what was turned away.
  assert.deepEqual((await editOf('c2')).clip.frames.map((frame) => frame.file), ['.lastword/clips/c2/1/1-0.00s.png']);
  await answerAll();
  for (const id of ['c2', 'c3']) await call('DELETE', `/api/edits/${id}`);
});

test('a clip belongs to the turn it was sent with: answers bring their own, and earlier ones stay until the note is put back', async () => {
  await call('POST', '/api/edits', note('c4'));
  const asked = (await call('PUT', '/api/edits/c4/clip', clipOf(2))).body.clip;
  await call('POST', '/api/send', { ids: ['c4'] });
  const work = await answerAll('Made the row hold still.');
  assert.deepEqual(work.edits[0].clip, asked);

  // An answer with a clip of its own: the first goes into the conversation with what was asked then.
  const answered = (await call('POST', '/api/follow', { id: 'c4', note: 'It still jumps', clip: clipOf(1) })).body;
  assert.equal(answered.thread[0].text, 'The heading jumps when the button is held');
  assert.deepEqual(answered.thread[0].clip, asked);
  assert.deepEqual(answered.clip.frames, [{ file: '.lastword/clips/c4/2/1-0.00s.jpg', at: 0 }]);
  // Taken back, the answer's clip goes with it, and the note stands as it was answered.
  await call('POST', '/api/recall', { id: 'c4' });
  let kept = await editOf('c4');
  assert.deepEqual([kept.status, kept.clip, kept.thread], ['landed', asked, undefined]);
  assert.equal(existsSync(at('.lastword/clips/c4/2')), false);
  // An answer that is not a clip is not sent at all.
  assert.equal((await call('POST', '/api/follow', { id: 'c4', note: 'Still', clip: { frames: [], seconds: 1 } })).status, 400);
  assert.equal((await editOf('c4')).status, 'landed');

  // Many answers later, the latest clips are kept and the oldest let go.
  for (let turn = 0; turn < 5; turn++) {
    await call('POST', '/api/follow', { id: 'c4', note: `Answer ${turn}`, clip: clipOf(1) });
    await answerAll();
  }
  kept = await editOf('c4');
  const clips = [...kept.thread, kept].filter((one) => one.clip).map((one) => one.clip.frames[0].file);
  assert.equal(clips.length, 4);
  for (const file of clips) assert.ok(existsSync(at(file)), file);
  assert.equal(existsSync(at(asked.frames[0].file)), false);

  // Turned down and put back: what was recorded shows what is gone, and goes.
  await call('POST', '/api/reject', { id: 'c4' });
  await answerAll('Put back.');
  kept = await editOf('c4');
  assert.deepEqual([kept.undo, kept.clip, kept.thread.some((one) => one.clip)], [true, undefined, false]);
  assert.equal(existsSync(at('.lastword/clips/c4')), false);
  await call('DELETE', '/api/edits/c4');
});

test('a message about the page lets its clip go once it is answered, and a hub that starts again keeps none of a note that is gone', async () => {
  await call('POST', '/api/edits', note('c5', { target: { callers: [], tag: 'page' }, before: '' }));
  await call('PUT', '/api/edits/c5/clip', clipOf(2));
  await call('POST', '/api/send', { ids: ['c5'] });
  await answerAll();
  assert.equal(await editOf('c5'), undefined);
  assert.equal(existsSync(at('.lastword/clips/c5')), false);

  const other = folder('clip-again');
  mkdirSync(join(other, '.lastword/clips/gone/1'), { recursive: true });
  writeFileSync(join(other, '.lastword/clips/gone/1/1-0.00s.jpg'), picture);
  const again = await startHub(other);
  await again.close();
  assert.equal(existsSync(join(other, '.lastword/clips/gone')), false);
});

test('the film of a clip is kept beside its pictures, opened by an address without the token, served as a video in which nothing can run, and goes with the note', async (t) => {
  await call('POST', '/api/edits', note('c6'));
  const clip = (await call('PUT', '/api/edits/c6/clip', { ...clipOf(2), film: FILM })).body.clip;
  assert.equal(clip.film, '.lastword/clips/c6/1/film.webm');
  assert.deepEqual(readFileSync(at(clip.film)), filmOf());
  // A page asks, with the token, for an address of the film to open in a tab; a tab sends no headers.
  assert.equal((await call('POST', '/api/watch', { film: clip.film }, 'wrong')).status, 401);
  for (const film of [clip.frames[0].file, '.lastword/clips/c6/2/film.webm', 'c6/1/film.webm', '.lastword/clips/c6/1/../1/film.webm', 7]) {
    assert.equal((await call('POST', '/api/watch', { film })).status, 404, String(film));
  }
  const { url } = (await call('POST', '/api/watch', { film: clip.film })).body;
  assert.match(url, /^\/watch\/[\w-]{24}$/);
  assert.ok(!url.includes(hub.token));
  const film = `http://127.0.0.1:${hub.port}${url}`;
  const response = await fetch(film);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'video/webm');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('content-security-policy'), /^default-src 'none'; media-src 'self'/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), filmOf());
  // A player seeks by asking for a part of it.
  const part = await fetch(film, { headers: { range: 'bytes=4-9' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 4-9/${filmOf().length}`);
  assert.equal(part.headers.get('content-security-policy'), response.headers.get('content-security-policy'));
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), filmOf().subarray(4, 10));
  assert.deepEqual(Buffer.from(await (await fetch(film, { headers: { range: 'bytes=-3' } })).arrayBuffer()), filmOf().subarray(-3));
  assert.equal((await fetch(film, { headers: { range: `bytes=${filmOf().length}-` } })).status, 416);
  // An address that was not made, or has run out, opens nothing; nor does anything but a film the hub wrote.
  assert.equal((await fetch(`http://127.0.0.1:${hub.port}/watch/${'a'.repeat(24)}`)).status, 404);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(FILM_ADDRESS_MS + 1);
  assert.equal((await fetch(film)).status, 404);
  t.mock.timers.reset();
  assert.equal((await fetch(`http://127.0.0.1:${hub.port}/api/clips/c6/1/film.webm`)).status, 401);
  for (const path of ['c6/1/film.mp4', 'c6/1/film.webm.html', 'c6/film.webm', 'c6/1/film.webm/', 'c6/1/..%2Ffilm.webm']) assert.equal(await asWritten(`/api/clips/${path}`), 404, path);
  const again = `http://127.0.0.1:${hub.port}${(await call('POST', '/api/watch', { film: clip.film })).body.url}`;
  await call('DELETE', '/api/edits/c6');
  assert.equal(existsSync(at('.lastword/clips/c6')), false);
  assert.equal((await fetch(again)).status, 404);
});

test('a film over the limit, or one that is not a WebM video, is refused with its clip, and nothing of it is written', async () => {
  await call('POST', '/api/edits', note('c7'));
  const webm = (bytes) => `data:video/webm;base64,${bytes.toString('base64')}`;
  const refused = async (film, why) => {
    const answer = await call('PUT', '/api/edits/c7/clip', { ...clipOf(1), film });
    assert.equal(answer.status, 400, why);
    assert.equal(existsSync(at('.lastword/clips/c7')), false, why);
  };
  await refused(webm(filmOf(CLIP_FILM_BYTES + 1)), 'one byte over the limit');
  await refused(FILM.replace('video/webm', 'video/mp4'), 'another kind of film');
  await refused(webm(picture), 'a picture called a film');
  await refused(webm(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(100)])), 'an EBML file that does not say it is WebM');
  await refused(`${FILM}<script>`, 'something after the film');
  // At the limit exactly, it is kept.
  const kept = await call('PUT', '/api/edits/c7/clip', { ...clipOf(1), film: webm(filmOf(CLIP_FILM_BYTES)) });
  assert.equal(kept.status, 200);
  assert.equal(readFileSync(at(kept.body.clip.film)).length, CLIP_FILM_BYTES);
  await call('DELETE', '/api/edits/c7');
});

test('what moved is kept as numbers within the limits of a clip, and each picture keeps where the element stood', async () => {
  await call('POST', '/api/edits', note('c8'));
  const long = 'x'.repeat(500);
  const movement = (index) => ({
    kind: 'transition',
    property: 'transform',
    element: index ? `src/App.tsx:${index}:5` : 'noted',
    duration: 200,
    delay: 0,
    easing: 'ease-out',
    iterations: 1,
    keyframes: [
      { offset: 0, values: { transform: 'none' } },
      { offset: 1, values: { transform: 'translateY(4px)' } },
    ],
    startedAt: index / 10,
  });
  const upload = clipOf(2);
  upload.frames[0].element = { x: 10, y: 20.5, width: 300, height: 40, opacity: 1, transform: 'none', extra: 'dropped' };
  upload.frames[1].element = { x: 10, y: 60, width: 300, height: 40, opacity: 7, transform: long };
  upload.motion = {
    movements: [
      { ...movement(0), easing: long, keyframes: Array.from({ length: 9 }, (_, index) => ({ offset: index / 8, values: { opacity: String(index / 8), 'not a name': 'x' } })), script: 'alert(1)' },
      { kind: 'other', element: 'noted' },
      ...Array.from({ length: 14 }, (_, index) => movement(index + 1)),
    ],
  };
  const { clip } = (await call('PUT', '/api/edits/c8/clip', upload)).body;
  assert.deepEqual(clip.frames[0].element, { x: 10, y: 20.5, width: 300, height: 40, opacity: 1, transform: 'none' });
  assert.equal(clip.frames[1].element.opacity, 1);
  assert.equal(clip.frames[1].element.transform.length, 80);
  const [first] = clip.motion.movements;
  assert.equal(clip.motion.movements.length, 12);
  // Of sixteen, one was no movement at all, and three were over the limit.
  assert.equal(clip.motion.leftOut, 4);
  assert.equal(first.easing.length, 80);
  assert.equal(first.script, undefined);
  assert.equal(first.keyframes.length, 6);
  assert.equal(first.keyframesLeftOut, 3);
  assert.deepEqual(first.keyframes[1], { offset: 0.125, values: { opacity: '0.125' } });
  assert.deepEqual(clip.motion.movements[1], movement(1));
  await call('DELETE', '/api/edits/c8');
});

test('a film that cannot be read ends its own request and not the hub', async () => {
  await call('POST', '/api/edits', note('c20'));
  const clip = (await call('PUT', '/api/edits/c20/clip', { ...clipOf(1), film: FILM })).body.clip;
  const { url } = (await call('POST', '/api/watch', { film: clip.film })).body;
  chmodSync(at(clip.film), 0o000);
  await assert.rejects(fetch(`http://127.0.0.1:${hub.port}${url}`).then((response) => response.arrayBuffer()));
  assert.equal((await call('GET', '/health')).status, 200);
  await call('DELETE', '/api/edits/c20');
});
