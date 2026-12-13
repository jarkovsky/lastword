import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { analyzeMarkdown } from '../dist/core/markdown.js';
import { ProjectIndex } from '../dist/core/project.js';

const texts = (code, file = 'post.md') => analyzeMarkdown(code, file).literals.map((literal) => literal.value);

test('splits a paragraph where a renderer splits it into text nodes', () => {
  assert.deepEqual(texts('Some **bold** words, a [link](https://example.com) and `code`.\n'), [
    'Some ',
    'bold',
    ' words, a ',
    'link',
    ' and ',
    'code',
    '.',
  ]);
});

test('joins the lines of a paragraph and keeps blocks apart', () => {
  assert.deepEqual(texts('# Get paid faster\n\nInvoices that send\nthemselves.\n\nSecond paragraph.\n'), [
    'Get paid faster',
    'Invoices that send themselves.',
    'Second paragraph.',
  ]);
});

test('reads lists, quotes, tables and closed headings', () => {
  const code = [
    '## Plans ##',
    '',
    '- Starter plan',
    '- [x] Growth plan',
    '1. First step',
    '',
    '> Loved by *finance* teams',
    '',
    '| Plan | Price |',
    '| --- | ---: |',
    '| Scale | $99 |',
    '',
  ].join('\n');
  assert.deepEqual(texts(code), [
    'Plans',
    'Starter plan',
    'Growth plan',
    'First step',
    'Loved by ',
    'finance',
    ' teams',
    'Plan',
    'Price',
    'Scale',
    '$99',
  ]);
});

test('leaves out what is not copy: code blocks, images, rules, imports and expressions', () => {
  const code = [
    "import { Chart } from './chart';",
    '',
    'Before the code.',
    '',
    '```js',
    'const text = "not copy";',
    '```',
    '',
    '![A screenshot](shot.png)',
    '',
    '---',
    '',
    '<Chart title="Revenue" /> Up {percent}% this month.',
    '',
    'snake_case stays whole, 5 * 3 does not matter.',
    '',
  ].join('\n');
  assert.deepEqual(texts(code, 'page.mdx'), [
    'Before the code.',
    ' Up ',
    '% this month.',
    'snake_case stays whole, 5 ',
    ' 3 does not matter.',
  ]);
});

test('reads front matter values, escapes and entities', () => {
  const code = '---\ntitle: "Pricing that scales"\ndescription: Simple plans\ntags:\n  - billing\ndraft: false\n---\n\nFish \\& chips &amp; peas \\*not bold\\*.\n';
  assert.deepEqual(texts(code), ['Pricing that scales', 'Simple plans', 'billing', 'false', 'Fish & chips & peas *not bold*.']);
});

test('says where each piece is written', () => {
  const code = '# Title\n\nSome **bold** words.\n';
  const { literals } = analyzeMarkdown(code, 'content/post.md');
  const bold = literals.find((literal) => literal.value === 'bold');
  assert.deepEqual(
    { line: bold.range.line, column: bold.range.column, text: code.slice(bold.range.start, bold.range.end) },
    { line: 3, column: 8, text: 'bold' },
  );
  const escaped = analyzeMarkdown('A \\* star\n', 'a.md').literals[0];
  assert.equal('A \\* star\n'.slice(escaped.range.start, escaped.range.end), 'A \\* star');
});

test('the project index finds rendered text in Markdown, also after a renderer curled its quotes', () => {
  const root = mkdtempSync(join(tmpdir(), 'be-md-'));
  mkdirSync(join(root, 'content'));
  writeFileSync(join(root, 'content/about.mdx'), '# About us\n\nWe\'re a "small" team -- and proud of it...\n');
  const index = new ProjectIndex(root);

  const heading = index.resolve({ text: 'About us' });
  assert.equal(heading.kind, 'literal');
  assert.equal(heading.confidence, 'search');
  assert.equal(`${heading.source.file}:${heading.source.line}`, 'content/about.mdx:1');

  const curled = index.resolve({ text: 'We’re a “small” team – and proud of it…' });
  assert.equal(curled.kind, 'literal');
  assert.equal(curled.source.line, 3);
  assert.equal(index.resolve({ text: 'Nothing like this' }).kind, 'data');
});
