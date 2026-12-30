import assert from 'node:assert/strict';
import test from 'node:test';
import { firstWords } from '../dist/hub/work.js';

test('the first words of a piece of markup are those of its first text', () => {
  assert.equal(firstWords('<li>Recurring invoices that send themselves</li>'), 'Recurring invoices that send themselves');
  assert.equal(firstWords('<div>\n  <span></span>\n  <h1> Title &amp; more </h1></div>'), 'Title & more');
  assert.equal(firstWords('<p>\u00a0Hello <b>world</b></p>'), 'Hello');
  assert.equal(firstWords('<a> </a><b>second</b>'), 'second');
  assert.equal(firstWords('<p></p>'), '');
  assert.equal(firstWords('no tags'), '');
});

test('a long text with no tag after it is read in one pass', () => {
  // The page sends the markup, two megabytes at most. Read in the way it was, this much took the hub hours.
  const started = performance.now();
  assert.equal(firstWords(`<p>${'word '.repeat(400_000)}`), '');
  assert.equal(firstWords(`>${' '.repeat(1_000_000)}>${'a'.repeat(1_000_000)}`), '');
  assert.ok(performance.now() - started < 2_000);
});
