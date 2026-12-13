import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanJsxText } from '../dist/core/ast.js';
import { analyzeSource } from '../dist/core/analyze.js';

test('cleans JSX text the way React renders it', () => {
  assert.equal(cleanJsxText('\n  Welcome back, '), 'Welcome back, ');
  assert.equal(cleanJsxText('\n      Ship faster\n      with less\n    '), 'Ship faster with less');
  assert.equal(cleanJsxText('  one  '), '  one  ');
  assert.equal(cleanJsxText('\n   \n'), '');
});

test('records the children of each host element', () => {
  const code = ['export const A = ({ name }) => (', '  <p>', '    Welcome back, {name}! <b>Now</b>', '  </p>', ');'].join('\n');
  const analysis = analyzeSource(code, 'src/A.jsx');
  const p = analysis.elements.get('2:3');
  assert.equal(p.tag, 'p');
  assert.deepEqual(
    p.children.map((child) => [child.kind, child.value]),
    [['text', 'Welcome back, '], ['expression', undefined], ['text', '! '], ['element', undefined]],
  );
  assert.equal(code.slice(p.children[0].range.start, p.children[0].range.end), '\n    Welcome back, ');
});

test('collects fixed text and skips strings that are code', () => {
  const code = [
    "import { Card } from './card';",
    "'use client';",
    "type Size = 'small' | 'large';",
    "const features = [{ title: 'Fast by default', 'data-id': 'a' }];",
    'const label = `Learn more`;',
    'export const A = () => <Card title="Accounts Receivable" className="p-4" href="/x" aria-label="Open card">Body text</Card>;',
  ].join('\n');
  const analysis = analyzeSource(code, 'src/A.tsx');
  const values = analysis.literals.map((literal) => literal.value).sort();
  assert.deepEqual(values, ['Accounts Receivable', 'Body text', 'Fast by default', 'Learn more', 'Open card', 'a']);
  const title = analysis.literals.find((literal) => literal.value === 'Accounts Receivable');
  assert.equal(title.attribute, 'title');
  assert.equal(title.range.line, 6);
});

test('records template literals with holes', () => {
  const analysis = analyzeSource('const a = `${count} projects in ${team}`;', 'src/a.ts');
  assert.deepEqual(analysis.templates[0].quasis, ['', ' projects in ', '']);
  assert.equal(analysis.literals.length, 0);
});
