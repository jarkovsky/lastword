import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { ProjectIndex } from '../dist/core/project.js';
import { reachOf } from '../dist/hub/reach.js';
import { filesOf } from '../dist/hub/said.js';
import { folder, stampOf, writeFiles } from './support.js';

// A version may change a component that the app also uses away from the element it was asked for.
const CARD = `export function Card({ title }) {
  return <article className="card"><h3>{title}</h3><Mark /></article>;
}

export function Mark() {
  return <i>new</i>;
}
`;
const APP = `import { Card } from './Card';
import { Footer } from './parts';

export function App() {
  return (
    <main>
      <h1>Plans</h1>
      <section className="plans">
        <Card title="One" />
        <Card title="Two" />
      </section>
      <Footer />
    </main>
  );
}
`;
const FILES = {
  'src/main.tsx': "import { App } from './App';\nrender(<App />);\n",
  'src/App.tsx': APP,
  'src/Card.tsx': CARD,
  'src/parts/index.ts': "export { Footer } from './Footer';\n",
  'src/parts/Footer.tsx': 'export const Footer = () => <footer><b>Made by hand</b></footer>;\n',
  'src/Team.tsx': "import { Card } from './Card';\nexport const Team = () => <aside><Card title=\"Team\" /></aside>;\n",
  'src/Card.test.tsx': "import { Card } from './Card';\nrender(<Card title=\"Test\" />);\n",
};

const root = writeFiles(folder('reach'), FILES);
const index = new ProjectIndex(root);
// Reading ahead does not keep a process going by itself.
const going = setInterval(() => undefined, 1000);
after(() => clearInterval(going));
const main = 'src/main.tsx:2:8';
const plans = { parent: stampOf(APP, 'src/App.tsx', '<section'), callers: [main], tag: 'section' };
const reach = (target, ...changes) => reachOf(index, filesOf(root, changes).files, () => target, () => undefined);
const change = (file, from, to) => ({ file, from, to });

test('a component that is used outside the element is named, with the number of places', async () => {
  const lifts = change('src/Card.tsx', '<article className="card">', '<article className="card lifts">');
  // Twice in the element itself, once in another file, and once in a test, which no one looks at.
  assert.deepEqual(await reach(plans, lifts), [{ component: 'Card', places: 1 }]);
  // The element is in the component: the use the page named is the one on show, and the other two are not.
  const title = { parent: stampOf(CARD, 'src/Card.tsx', '<h3'), callers: [stampOf(APP, 'src/App.tsx', '<Card'), main], tag: 'h3' };
  assert.deepEqual(await reach(title, lifts), [{ component: 'Card', places: 2 }]);
  assert.deepEqual(await reach({ ...title, callers: [] }, lifts), [{ component: 'Card', places: 2 }]);
  // One used by the component, wherever that is used.
  assert.deepEqual(await reach(plans, change('src/Card.tsx', '<i>new</i>', '<b>new</b>')), [{ component: 'Mark', places: 1 }]);
  // What an agent names of the component before it, to find the place, is not changed.
  const around = '</article>;\n}\n\nexport function Mark() {\n  return ';
  assert.deepEqual(await reach(plans, change('src/Card.tsx', `${around}<i>new</i>`, `${around}<b>new</b>`)), [{ component: 'Mark', places: 1 }]);
  // By way of an index file.
  assert.deepEqual(await reach(plans, change('src/parts/Footer.tsx', '<b>Made', '<b className="big">Made')), [{ component: 'Footer', places: 1 }]);
});

test('nothing is said of a version that stays with the element', async () => {
  // The component around the element is used once, on the way to it.
  assert.deepEqual(await reach(plans, change('src/App.tsx', '<section className="plans">', '<section className="plans wide">')), []);
  assert.deepEqual(await reach(plans, change('src/New.tsx', '', 'export const New = () => <b />;\n')), []);
  // A component that only the element uses, also through another one.
  const mark = { parent: stampOf(APP, 'src/App.tsx', '<main'), callers: [main], tag: 'main' };
  assert.deepEqual(await reach(mark, change('src/parts/Footer.tsx', '<b>Made', '<b className="big">Made')), []);
});

test('a place is counted only when it shows something else', async () => {
  // Card is used twice in the element, and once in `Team`, which gives it a title.
  const inPlans = change('src/App.tsx', '<Card title="Two" />', '<Card title="Two" featured tone="loud" />');
  const reachWith = (pattern, ...changes) => reach(plans, inPlans, change('src/Card.tsx', '{ title }', pattern), ...changes.map(([from, to]) => change('src/Card.tsx', from, to)));
  const card = [{ component: 'Card', places: 1 }];
  const classes = 'className="card"';
  const heading = '<h3>{title}</h3>';
  // Each of these is as before for a card that is not featured.
  for (const [pattern, ...changes] of [
    ['{ title, featured = false }', [classes, "className={featured ? 'card featured' : 'card'}"]],
    ['{ title, featured }', [classes, "className={`card ${featured ? 'featured' : ''}`}"], [heading, `{featured && <b>New</b>}${heading}`]],
    ['{ title, featured }', [classes, "className={cn('card', featured && 'featured')} aria-current={featured ? 'true' : undefined}"]],
    ['{ title, featured }', [classes, "className={['card', featured && 'featured'].filter(Boolean).join(' ')}"]],
    ['{ title, ...rest }', [classes, `${classes} {...rest}`]],
    ["{ title, tone = 'plain' }", [classes, "className={{ plain: 'card', loud: 'card loud' }[tone]}"]],
    ["{ title, tone = 'plain' }", ['  return <article', "  const loud = tone === 'loud';\n  const style = loud ? { padding: 32 } : undefined;\n  if (loud) return <b>{title}</b>;\n  return <article style={style}"]],
    ["{ title, as: Tag = 'h3' }", [heading, '<Tag>{title}</Tag>']],
    ["{ title, featured }: { title: string; featured?: boolean }"],
  ]) {
    assert.deepEqual(await reachWith(pattern, ...changes), [], `${pattern} ${changes}`);
  }
  // And each of these is not.
  for (const [pattern, ...changes] of [
    ['{ title, featured = true }', [classes, "className={featured ? 'card featured' : 'card'}"]],
    ['{ title, featured }', [classes, "className={featured ? 'card featured' : 'card plain'}"]],
    ['{ title, featured }', [classes, "className={`card ${title ? 'titled' : ''}`}"]],
    ['{ title, featured }', [heading, `${heading}{featured === undefined && <b>Old</b>}`]],
    ['{ title, featured }', [classes, `${classes} data-featured={featured === true}`]],
    ["{ title = 'Card', featured }", [heading, '<h3>{title.trim()}</h3>']],
  ]) {
    assert.deepEqual(await reachWith(pattern, ...changes), card, `${pattern} ${changes}`);
  }

  // The other place gets the new prop too, or something no one can tell.
  const lifts = [change('src/Card.tsx', '{ title }', '{ title, lifts }'), change('src/Card.tsx', classes, "className={lifts ? 'card lifts' : 'card'}")];
  assert.deepEqual(await reach(plans, ...lifts), []);
  for (const props of ['title="Team" lifts', '{...team}']) assert.deepEqual(await reach(plans, ...lifts, change('src/Team.tsx', 'title="Team"', props)), card, props);
  // What the component takes from its file counts as its own.
  const tones = "const TONES = { plain: ['card'] };\n";
  const used = [change('src/Card.tsx', classes, 'className={TONES.plain[0]}')];
  assert.deepEqual(await reach(plans, change('src/Card.tsx', 'export function Card', `${tones}export function Card`), ...used), card);
});
