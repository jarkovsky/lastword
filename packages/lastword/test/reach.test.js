import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProjectIndex } from '../dist/core/project.js';
import { reachOf } from '../dist/hub/reach.js';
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
const main = 'src/main.tsx:2:8';
const plans = { parent: stampOf(APP, 'src/App.tsx', '<section'), callers: [main], tag: 'section' };
const reach = (target, ...changes) => reachOf(index, changes, target, (file) => (changes.some((change) => change.file === file) ? (FILES[file] ?? null) : undefined));
const change = (file, from, to) => ({ file, from, to });

test('a component that is used outside the element is named, with the number of places', () => {
  const lifts = change('src/Card.tsx', '<article className="card">', '<article className="card lifts">');
  // Twice in the element itself, once in another file, and once in a test, which no one looks at.
  assert.deepEqual(reach(plans, lifts), [{ component: 'Card', places: 1 }]);
  // The element is in the component: the use the page named is the one on show, and the other two are not.
  const title = { parent: stampOf(CARD, 'src/Card.tsx', '<h3'), callers: [stampOf(APP, 'src/App.tsx', '<Card'), main], tag: 'h3' };
  assert.deepEqual(reach(title, lifts), [{ component: 'Card', places: 2 }]);
  assert.deepEqual(reach({ ...title, callers: [] }, lifts), [{ component: 'Card', places: 2 }]);
  // One used by the component, wherever that is used.
  assert.deepEqual(reach(plans, change('src/Card.tsx', '<i>new</i>', '<b>new</b>')), [{ component: 'Mark', places: 1 }]);
  // What an agent names of the component before it, to find the place, is not changed.
  const around = '</article>;\n}\n\nexport function Mark() {\n  return ';
  assert.deepEqual(reach(plans, change('src/Card.tsx', `${around}<i>new</i>`, `${around}<b>new</b>`)), [{ component: 'Mark', places: 1 }]);
  // By way of an index file.
  assert.deepEqual(reach(plans, change('src/parts/Footer.tsx', '<b>Made', '<b className="big">Made')), [{ component: 'Footer', places: 1 }]);
});

test('nothing is said of a version that stays with the element', () => {
  // The component around the element is used once, on the way to it.
  assert.deepEqual(reach(plans, change('src/App.tsx', '<section className="plans">', '<section className="plans wide">')), []);
  assert.deepEqual(reach(plans, change('src/New.tsx', '', 'export const New = () => <b />;\n')), []);
  // A component that only the element uses, also through another one.
  const mark = { parent: stampOf(APP, 'src/App.tsx', '<main'), callers: [main], tag: 'main' };
  assert.deepEqual(reach(mark, change('src/parts/Footer.tsx', '<b>Made', '<b className="big">Made')), []);
});
