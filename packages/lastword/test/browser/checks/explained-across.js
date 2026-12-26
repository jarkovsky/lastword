import assert from 'node:assert/strict';
import { until } from '../../support.js';
import { click, point } from '../support/input.js';
import { rect, typed, ui } from '../support/ui.js';

/**
 * Moves the real pointer from one part of the editor to another without passing over the page, and checks that a
 * button that explains itself is explained once the pointer is on it, and no longer once the pointer has moved on.
 * A pointer that goes from element to element inside a shadow root is heard in that root only. On a pin, a button
 * of the card beside a retyped text (`text`) is made to ask for the Live switch's explanation, since none there
 * asks for one of its own yet.
 */
export async function explainedAcross(page, text) {
  const tip = ui(page, '.tip');
  const shown = (yes, what) => until(async () => (await tip.isVisible()) === yes, what, 3000);
  const glide = async (from, to) => {
    const one = await point(from);
    const two = await point(to);
    await page.mouse.move(one.x, one.y, { steps: 2 });
    await page.mouse.move(two.x, two.y, { steps: 10 });
  };
  const live = ui(page, '.dock .switch');
  // From the card's first line down to the switch, then away to the box under it.
  await glide(ui(page, '.dock > .head .changes'), live);
  await shown(true, 'the switch to be explained, coming from the head of the card');
  await glide(live, ui(page, '.dock textarea[aria-label="Message for the agent"]'));
  await shown(false, 'the explanation to go, the pointer on the box for a message');
  // From the model's button across to the switch.
  await glide(ui(page, '.dock .picker .choice'), live);
  await shown(true, "the switch to be explained, coming from the model's button");
  await glide(live, ui(page, '.dock .picker .choice'));
  await shown(false, "the explanation to go, the pointer back on the model's button");

  // On a pin: the card beside a text that is being retyped.
  await click(page, text);
  await typed(page).waitFor();
  const asks = ui(page, '.sheet.edit .do > .go');
  await asks.evaluate((button) => button.setAttribute('data-explain', 'live'));
  await glide(ui(page, '.sheet.edit .field'), asks);
  await shown(true, 'a button on a pin to be explained');
  // Drawn with the card it is on, beside the button and not over it, and found by the button that it explains.
  const [over, beside] = await Promise.all([rect(asks), rect(tip)]);
  assert.ok(beside.bottom <= over.top || beside.top >= over.bottom, 'the explanation is above or below the button');
  assert.equal(await asks.evaluate((button) => button.getRootNode().getElementById(button.getAttribute('aria-describedby'))?.textContent.length > 0), true);
  await glide(asks, ui(page, '.sheet.edit .field'));
  await shown(false, 'the explanation to go, the pointer on the next button of the card');
  await page.keyboard.press('Escape');
}
