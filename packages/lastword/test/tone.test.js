import assert from 'node:assert/strict';
import test from 'node:test';
import { shadeOf } from '../dist/client/tone.js';

/** A shade with its luminance rounded, so that a test says what it means and not the last digits. */
const shade = (value) => {
  const read = shadeOf(value);
  return read && { luminance: Math.round(read.luminance * 1000) / 1000, alpha: read.alpha };
};

test('a colour in rgb() is read for how light it is, with or without commas', () => {
  assert.deepEqual(shade('rgb(255, 255, 255)'), { luminance: 1, alpha: 1 });
  assert.deepEqual(shade('rgb(0 0 0)'), { luminance: 0, alpha: 1 });
  // The near black of a dark app, and a middle grey, on either side of where white text starts to read better.
  assert.deepEqual(shade('rgb(14, 15, 17)'), { luminance: 0.005, alpha: 1 });
  assert.deepEqual(shade('rgb(128, 128, 128)'), { luminance: 0.216, alpha: 1 });
});

test('a colour that lets the page through says how much of it covers what is behind', () => {
  assert.deepEqual(shade('rgba(0, 0, 0, 0.25)'), { luminance: 0, alpha: 0.25 });
  assert.deepEqual(shade('rgb(255 255 255 / 0.5)'), { luminance: 1, alpha: 0.5 });
  assert.deepEqual(shade('rgb(255 255 255 / 40%)'), { luminance: 1, alpha: 0.4 });
  // Written with a slash, the alpha is the one after it, in rgba() as in rgb().
  assert.deepEqual(shade('rgba(0 0 0 / 0.5)'), { luminance: 0, alpha: 0.5 });
});

test('a colour a browser keeps in another space is read in that space', () => {
  assert.deepEqual(shade('color(srgb 1 1 1)'), { luminance: 1, alpha: 1 });
  assert.deepEqual(shade('color(srgb 0.1 0.1 0.1 / 0.4)'), { luminance: 0.01, alpha: 0.4 });
  // Lightness in OKLCH and OKLab is close to the cube root of the luminance; in Lab it follows CIE's curve.
  assert.deepEqual(shade('oklch(0.2 0.02 260)'), { luminance: 0.008, alpha: 1 });
  assert.deepEqual(shade('oklch(95% 0 0)'), { luminance: 0.857, alpha: 1 });
  assert.deepEqual(shade('oklab(0.5 0 0 / 0.3)'), { luminance: 0.125, alpha: 0.3 });
  assert.deepEqual(shade('lab(50 0 0)'), { luminance: 0.184, alpha: 1 });
  assert.deepEqual(shade('lab(5 0 0)'), { luminance: 0.006, alpha: 1 });
  assert.deepEqual(shade('lch(100 0 0)'), { luminance: 1, alpha: 1 });
});

test('what it cannot read is said to be nothing, so the tone is read from somewhere else', () => {
  for (const value of ['', 'transparent', 'currentcolor', 'hsl(0 0% 50%)', 'rgb(a b c)', 'not a colour']) assert.equal(shadeOf(value), null, value);
});
