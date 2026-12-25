import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStamp, stampSource } from '../dist/core/stamp.js';

const file = 'src/Hero.tsx';

test('stamps host elements with file, line and column', () => {
  const code = ['export function Hero() {', '  return (', '    <section>', '      <h1 className="big">Hello</h1>', '    </section>', '  );', '}'].join('\n');
  const result = stampSource(code, { file });
  assert.equal(result.code.match(/ data-lw=/g).length, 2);
  assert.match(result.code, /<section data-lw="src\/Hero\.tsx:3:5">/);
  assert.match(result.code, /<h1 data-lw="src\/Hero\.tsx:4:7" className="big">Hello<\/h1>/);
});

test('stamps components and member expressions at their call site, and leaves fragments alone', () => {
  const code = 'const a = <><Card title="x" /><ui.Button>Go</ui.Button><Fragment><p>Text</p></Fragment></>;';
  const result = stampSource(code, { file });
  assert.equal(result.code.match(/ data-lw=/g).length, 3);
  assert.match(result.code, /<Card data-lw="src\/Hero\.tsx:1:13" title="x" \/>/);
  assert.match(result.code, /<ui\.Button data-lw="[^"]+">Go<\/ui\.Button>/);
  assert.match(result.code, /<Fragment><p data-lw="[^"]+">Text<\/p><\/Fragment>/);
});

test('leaves a component alone that is told to render a fragment: it would hand the stamp on to it', () => {
  const code = [
    "import { Fragment } from 'react';",
    'const OPTIONS = { forceBlock: true, wrapper: Fragment };',
    'const plain = { forceBlock: true };',
    'export const a = <Markdown options={{ wrapper: Fragment }}>one</Markdown>;',
    'export const b = <Markdown options={OPTIONS}>two</Markdown>;',
    'export const c = <Transition as={React.Fragment} show><p>three</p></Transition>;',
    'export const d = <Markdown options={plain} title="Fragment">four</Markdown>;',
    "const Tag = bare ? Fragment : 'div';",
    'export const e = <Tag><p>five</p></Tag>;',
    'const Row = () => <Fragment><p>six</p></Fragment>;',
    'const Cell = function () { return React.createElement(Fragment); };',
    'export const f = <Row /> ?? <Cell />;',
  ].join('\n');
  const result = stampSource(code, { file: 'src/Answer.tsx' });
  assert.match(result.code, /<Markdown options=\{\{ wrapper: Fragment \}\}>one/);
  assert.match(result.code, /<Markdown options=\{OPTIONS\}>two/);
  assert.match(result.code, /<Transition as=\{React\.Fragment\} show><p data-lw="src\/Answer\.tsx:6:\d+">three/);
  // The nearest case that is stamped: its options name no fragment, and a word in a text is not a name.
  assert.match(result.code, /<Markdown data-lw="src\/Answer\.tsx:7:\d+" options=\{plain\} title="Fragment">four/);
  // A name that may be the fragment itself takes none either; a component that renders one inside is a component.
  assert.match(result.code, /<Tag><p data-lw="src\/Answer\.tsx:9:\d+">five/);
  assert.match(result.code, /<Row data-lw="src\/Answer\.tsx:12:\d+" \/> \?\? <Cell data-lw="src\/Answer\.tsx:12:\d+" \/>/);
});

test('knows the fragment under the name a file imports it by', () => {
  const code = "import { Fragment as F, Suspense as Wait } from 'react';\nexport const a = <F><p>one</p></F>;\nexport const b = <Menu as={F}><Row /></Menu>;";
  const { code: stamped } = stampSource(code, { file });
  assert.match(stamped, /<F><p data-lw="[^"]+">one<\/p><\/F>/);
  assert.match(stamped, /<Menu as=\{F\}><Row data-lw=/);
});

test('stamps a generic component after its type arguments', () => {
  const result = stampSource('const a = <Select<Option> value={v} />;', { file });
  assert.match(result.code, /<Select<Option> data-lw="[^"]+" value=\{v\} \/>/);
});

test('adds the loader to the body when asked', () => {
  const code = 'export default function Layout({ children }) { return <html><body className="x">{children}</body></html>; }';
  const result = stampSource(code, { file, bodyInsert: () => '<script id="be" />' });
  assert.match(result.code, /<body data-lw="[^"]+" className="x"><script id="be" \/>\{children\}<\/body>/);
});

test('skips elements that cannot hold text', () => {
  const code = 'const a = <div><img src="a.png" /><br /><svg><path d="M0 0" /></svg></div>;';
  const result = stampSource(code, { file });
  assert.match(result.code, /<img src/);
  assert.match(result.code, /<br \/>/);
  assert.match(result.code, /<path d/);
  assert.match(result.code, /<div data-lw=/);
});

test('does not stamp twice', () => {
  const once = stampSource('const a = <p>Hi</p>;', { file });
  assert.equal(stampSource(once.code, { file }), null);
});

test('handles TypeScript generics and type assertions', () => {
  const code = 'const id = <T,>(value: T) => value;\nconst n = id<number>(1) as number;\nexport const A = () => <span>{n}</span>;';
  const result = stampSource(code, { file });
  assert.equal(result.code.match(/ data-lw=/g).length, 1);
  assert.match(result.code, /<span data-lw="src\/Hero\.tsx:3:24">/);
});

test('returns null for files without JSX or with syntax it cannot read', () => {
  assert.equal(stampSource('export const a = 1 < 2;', { file: 'src/a.ts' }), null);
  assert.equal(stampSource('export const a = 1;', { file }), null);
});

test('inserts a first child into body when asked', () => {
  const code = 'export default function Layout({ children }) {\n  return <html><body className="x">{children}</body></html>;\n}';
  const result = stampSource(code, { file: 'app/layout.jsx', bodyInsert: () => '<i id="probe" />' });
  assert.match(result.code, /<body data-lw="app\/layout\.jsx:2:16" className="x"><i id="probe" \/>\{children\}<\/body>/);
});

test('produces a source map', () => {
  const result = stampSource('const a = <p>Hi</p>;', { file });
  assert.equal(result.map.sources[0], file);
  assert.ok(result.map.mappings.length > 0);
});

test('parses a stamp back into its parts', () => {
  assert.deepEqual(parseStamp('src/app/(marketing)/page.tsx:12:7'), { file: 'src/app/(marketing)/page.tsx', line: 12, column: 7 });
  assert.equal(parseStamp('nonsense'), null);
});
