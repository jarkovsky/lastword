import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStamp, stampSource } from '../dist/core/stamp.js';

const file = 'src/Hero.tsx';

test('stamps host elements with file, line and column', () => {
  const code = ['export function Hero() {', '  return (', '    <section>', '      <h1 className="big">Hello</h1>', '    </section>', '  );', '}'].join('\n');
  const result = stampSource(code, { file });
  assert.equal(result.count, 2);
  assert.match(result.code, /<section data-be="src\/Hero\.tsx:3:5">/);
  assert.match(result.code, /<h1 data-be="src\/Hero\.tsx:4:7" className="big">Hello<\/h1>/);
});

test('leaves components, fragments and member expressions alone', () => {
  const code = 'const a = <><Card title="x" /><ui.Button>Go</ui.Button><p>Text</p></>;';
  const result = stampSource(code, { file });
  assert.equal(result.count, 1);
  assert.match(result.code, /<Card title="x" \/>/);
  assert.match(result.code, /<ui\.Button>Go<\/ui\.Button>/);
  assert.match(result.code, /<p data-be="[^"]+">Text<\/p>/);
});

test('skips elements that cannot hold text', () => {
  const code = 'const a = <div><img src="a.png" /><br /><svg><path d="M0 0" /></svg></div>;';
  const result = stampSource(code, { file });
  assert.match(result.code, /<img src/);
  assert.match(result.code, /<br \/>/);
  assert.match(result.code, /<path d/);
  assert.match(result.code, /<div data-be=/);
});

test('does not stamp twice', () => {
  const once = stampSource('const a = <p>Hi</p>;', { file });
  assert.equal(stampSource(once.code, { file }), null);
});

test('handles TypeScript generics and type assertions', () => {
  const code = 'const id = <T,>(value: T) => value;\nconst n = id<number>(1) as number;\nexport const A = () => <span>{n}</span>;';
  const result = stampSource(code, { file });
  assert.equal(result.count, 1);
  assert.match(result.code, /<span data-be="src\/Hero\.tsx:3:24">/);
});

test('returns null for files without JSX or with syntax it cannot read', () => {
  assert.equal(stampSource('export const a = 1 < 2;', { file: 'src/a.ts' }), null);
  assert.equal(stampSource('export const a = 1;', { file }), null);
});

test('inserts a first child into body when asked', () => {
  const code = 'export default function Layout({ children }) {\n  return <html><body className="x">{children}</body></html>;\n}';
  const result = stampSource(code, { file: 'app/layout.jsx', bodyInsert: () => '<i id="probe" />' });
  assert.match(result.code, /<body data-be="app\/layout\.jsx:2:16" className="x"><i id="probe" \/>\{children\}<\/body>/);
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
