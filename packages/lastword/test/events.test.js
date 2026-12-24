import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cancelsDefault } from '../dist/client/events.js';

test('a click on the page is cancelled, so links do not navigate and buttons do not fire', () => {
  for (const type of ['click', 'auxclick', 'submit', 'dragstart', 'mouseup', 'dblclick', 'contextmenu']) {
    assert.equal(cancelsDefault(type, false), true, type);
  }
});

test('what comes before mousedown is never cancelled, or a real mouse could not start an edit', () => {
  for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend']) {
    assert.equal(cancelsDefault(type, false), false, type);
    assert.equal(cancelsDefault(type, true), false, type);
  }
});

test('a drop is cancelled, in the text being typed as well: what was dragged never reaches the page', () => {
  assert.equal(cancelsDefault('drop', false), true);
  assert.equal(cancelsDefault('drop', true), true);
});

test('the text being typed keeps its caret, selection and context menu, but not its clicks', () => {
  for (const type of ['mouseup', 'dblclick', 'contextmenu']) assert.equal(cancelsDefault(type, true), false, type);
  assert.equal(cancelsDefault('click', true), true);
});
