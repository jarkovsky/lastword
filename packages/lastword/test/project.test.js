import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { ProjectIndex } from '../dist/core/project.js';
import { matchTemplate } from '../dist/core/templates.js';
import { BEFORE_AFTER, folder, stampOf, writeFiles } from './support.js';

/** The index of a project of these files, on disk. */
const project = (files) => new ProjectIndex(writeFiles(folder('project'), files));
/** What the code holds at a place that was found. */
const written = (index, { file, start, end }) => readFileSync(join(index.root, file), 'utf8').slice(start, end);

const files = {
  'src/App.tsx': [
    "import { Button } from './Button';",
    "import { items } from './data';",
    'export function App({ user, count }) {',
    '  return (',
    '    <main>',
    '      <h1>Get paid faster</h1>',
    '      <Button>Start now</Button>',
    '      <Button label="Read the docs" />',
    '      <p>Welcome back, {user.name}</p>',
    '      <p>{`${count} invoices are due`}</p>',
    '      {items.map((item) => <li key={item}>{item}</li>)}',
    '    </main>',
    '  );',
    '}',
  ].join('\n'),
  'src/Button.tsx': 'export function Button({ children, label }) {\n  return <button>{children ?? label}</button>;\n}\n',
  'src/data.ts': "export const items = ['First thing', 'Second thing'];\nexport const again = 'Second thing';\n",
  'node_modules/pkg/index.js': "export const hidden = 'Get paid faster';\n",
};

test('finds text written between the tags of the element that shows it', () => {
  const index = project(files);
  const found = index.resolve({ text: 'Get paid faster', parent: 'src/App.tsx:6:7' });
  assert.equal(found.kind, 'literal');
  assert.equal(found.confidence, 'exact');
  assert.equal(found.source.file, 'src/App.tsx');
  assert.equal(found.source.line, 6);
  assert.equal(written(index, found.source), 'Get paid faster');
});

test('follows text passed to a component back to where the component is used', () => {
  const index = project(files);
  const children = index.resolve({ text: 'Start now', parent: 'src/Button.tsx:2:10', callers: ['src/App.tsx:7:7'] });
  assert.equal(children.kind, 'literal');
  assert.equal(children.confidence, 'exact');
  assert.equal(children.source.line, 7);

  const prop = index.resolve({ text: 'Read the docs', parent: 'src/Button.tsx:2:10', callers: ['src/App.tsx:8:7'] });
  assert.equal(prop.kind, 'literal');
  assert.equal(prop.attribute, 'label');
  // The place of a string is the whole string as written, quotes included.
  assert.equal(written(index, prop.source), '"Read the docs"');
});

test('finds text that lives in a plain string elsewhere', () => {
  const index = project(files);
  const found = index.resolve({ text: 'First thing', parent: 'src/App.tsx:11:28' });
  assert.equal(found.kind, 'literal');
  assert.equal(found.confidence, 'search');
  assert.equal(found.source.file, 'src/data.ts');
});

test('says so when the same words are written in several places', () => {
  const index = project(files);
  const found = index.resolve({ text: 'Second thing', parent: 'src/App.tsx:11:28' });
  assert.equal(found.kind, 'ambiguous');
  assert.equal(found.candidates.length, 2);
});

test('splits a template into written words and data', () => {
  const index = project(files);
  const found = index.resolve({ text: '7 invoices are due', parent: 'src/App.tsx:10:7' });
  assert.equal(found.kind, 'mixed');
  assert.deepEqual(found.parts, [
    { text: '7', fixed: false },
    { text: ' invoices are due', fixed: true },
  ]);
});

test('calls text that is written nowhere data', () => {
  const index = project(files);
  assert.equal(index.resolve({ text: 'Dana', parent: 'src/App.tsx:9:7' }).kind, 'data');
  assert.equal(index.resolve({ text: 'Welcome back, ', parent: 'src/App.tsx:9:7' }).kind, 'literal');
});

test('does not look inside node_modules', () => {
  const index = project(files);
  index.refresh();
  assert.equal(index.count('Get paid faster'), 1);
});

test('reads a page in a folder named build, and no output folder of a package', () => {
  const index = project({
    'app/build/page.tsx': 'export default () => <h1>Build it</h1>;\n',
    'app/public/page.tsx': 'export default () => <h1>Open to all</h1>;\n',
    'dist/page.js': "export const title = 'Build it';\n",
    'packages/ui/package.json': { name: 'ui' },
    'packages/ui/build/index.js': "export const title = 'Build it';\n",
    'app/.next/page.js': "export const title = 'Build it';\n",
  });
  assert.equal(index.resolve({ text: 'Build it', parent: 'app/build/page.tsx:1:22' }).confidence, 'exact');
  assert.deepEqual([index.count('Build it'), index.count('Open to all')], [1, 1]);
});

// ---- Following the code from the element to the string ----

/** The stamp of the element that opens with `opening` in a file of `source`, the `nth` one of them. */
const stampIn = (source, file, opening, nth = 0) => stampOf(source[file], file, opening, nth);

const traced = {
  'src/before-after.tsx': BEFORE_AFTER,
  'src/home-page.tsx': [
    "import { BeforeAfter } from './before-after';",
    'const pains = [',
    "  { before: 'Every month starts with the same manual exports.', after: 'Data that updates automatically.' },",
    "  { before: 'Nobody is quite sure the figures are correct.', after: 'Numbers you can trust.' },",
    '];',
    'export function HomePage() {',
    '  return <main><BeforeAfter rows={pains} afterLabel="After" /></main>;',
    '}',
    '',
  ].join('\n'),
  // The same words in another file of the project, for another page.
  'src/brochure.ts': "export const brochure = ['Data that updates automatically.'];\n",
  'src/features.tsx': [
    "const features = ['Set up in minutes', 'Works offline'] as const;",
    "const copy = { title: `Everything in one place`, lead: 'For teams of any size' };",
    'export function Features() {',
    '  return (',
    '    <section aria-label={copy.lead}>',
    '      <h2>{copy.title}</h2>',
    '      <ul>{features.map((feature) => <li key={feature}>{feature}</li>)}</ul>',
    '    </section>',
    '  );',
    '}',
    '',
  ].join('\n'),
  'tsconfig.json': '{\n  // Paths as Next.js sets them up.\n  "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./src/*"], }, },\n}\n',
  'src/plan-card.tsx': 'export default function PlanCard(props) {\n  return <div><h3>{props.plan.name}</h3></div>;\n}\n',
  'src/pricing.tsx': [
    "import PlanCard from '@/plan-card';",
    "const plans = [{ name: 'Starter plan' }, { name: 'Team plan' }];",
    'export function Pricing() {',
    '  return <section>{plans.map((plan) => <PlanCard key={plan.name} plan={plan} />)}</section>;',
    '}',
    '',
  ].join('\n'),
};

/** What the page tells the hub about a row of BeforeAfter, rendered by the element that opens with `opening` in `file`. */
const row = (source, text, file, opening) => ({
  text,
  parent: stampIn(source, 'src/before-after.tsx', '<span>'),
  callers: [stampIn(source, 'src/before-after.tsx', '<p '), stampIn(source, file, opening)],
});

test('follows a text back to the list its caller wrote out and handed over', () => {
  const index = project(traced);
  const found = index.resolve(row(traced, 'Data that updates automatically.', 'src/home-page.tsx', '<BeforeAfter'));
  assert.equal(found.kind, 'literal');
  assert.equal(found.confidence, 'traced');
  assert.equal(found.source.file, 'src/home-page.tsx');
  assert.equal(found.source.line, 3);
  assert.equal(written(index, found.source), "'Data that updates automatically.'");
  // The other row is found the same way, in its own place.
  assert.equal(index.resolve(row(traced, 'Numbers you can trust.', 'src/home-page.tsx', '<BeforeAfter')).source.line, 4);
});

test('follows a list mapped where it is written, and a prop read by an alias', () => {
  const index = project(traced);
  const at = (file, opening) => stampIn(traced, file, opening);
  const item = index.resolve({ text: 'Works offline', parent: at('src/features.tsx', '<li '), callers: [at('src/features.tsx', '<ul>'), at('src/features.tsx', '<section')] });
  assert.deepEqual([item.confidence, written(index, item.source)], ['traced', "'Works offline'"]);
  const title = index.resolve({ text: 'Everything in one place', parent: at('src/features.tsx', '<h2>'), callers: [at('src/features.tsx', '<section')] });
  assert.deepEqual([title.confidence, written(index, title.source)], ['traced', '`Everything in one place`']);

  // `@/plan-card` is `src/plan-card.tsx` by the project's tsconfig.json, and `props.plan` is what `<PlanCard plan={plan}>` gave.
  const plan = index.resolve({
    text: 'Team plan',
    parent: at('src/plan-card.tsx', '<h3>'),
    callers: [at('src/plan-card.tsx', '<div>'), at('src/pricing.tsx', '<PlanCard'), at('src/pricing.tsx', '<section>')],
  });
  assert.deepEqual([plan.confidence, plan.source.file, written(index, plan.source)], ['traced', 'src/pricing.tsx', "'Team plan'"]);
});

/** Asserts that a text was not traced: it is left to the search, which finds what it finds. */
const notTraced = (index, query, why) => {
  const found = index.resolve(query);
  assert.notEqual(found.confidence, 'traced', why);
  return found;
};

test('does not follow a list that may hold other than what is written', () => {
  const source = {
    'src/before-after.tsx': BEFORE_AFTER,
    'src/data.ts': "export const imported = [{ after: 'Imported words' }];\n",
    'src/lists.tsx': [
      "import { BeforeAfter } from './before-after';",
      "import { imported } from './data';",
      "let reassigned = [{ after: 'Reassigned words' }];",
      "reassigned = [{ after: 'Something else' }];",
      "export const exported = [{ after: 'Exported words' }];",
      "const base = [{ after: 'Base words' }];",
      "const spread = [...base, { after: 'Spread words' }];",
      "const common = { before: 'Before' };",
      "const spreadItem = [{ ...common, after: 'Spread item words' }];",
      "const built = ['Built words'].map((after) => ({ after }));",
      "const translated = [{ after: t('Translated words') }];",
      "const twice = [{ after: 'Twice words' }, { after: 'Twice words' }];",
      "const pushed = [{ after: 'Pushed words' }];",
      "pushed.push(more);",
      "const getter = [{ after: 'Getter words', get before() { return load(); } }];",
      "const doubled = [{ after: 'Old key words', after: 'New key words' }];",
      "const keyed = [{ id: 'starter-plan', after: 'Keyed words' }];",
      "const changed = [{ after: 'Changed words' }];",
      'changed[0].after = load();',
      'export function Lists() {',
      '  return (',
      '    <div>',
      '      <BeforeAfter rows={imported} />',
      '      <BeforeAfter rows={reassigned} />',
      '      <BeforeAfter rows={exported} />',
      '      <BeforeAfter rows={spread} />',
      '      <BeforeAfter rows={spreadItem} />',
      '      <BeforeAfter rows={built} />',
      '      <BeforeAfter rows={translated} />',
      '      <BeforeAfter rows={twice} />',
      '      <BeforeAfter rows={pushed} />',
      '      <BeforeAfter rows={getter} />',
      '      <BeforeAfter rows={doubled} />',
      '      <BeforeAfter rows={keyed} />',
      '      <BeforeAfter rows={changed} />',
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n'),
  };
  const index = project(source);
  const cases = [
    ['Imported words', 'rows={imported}', 'it is imported: nothing in this file shows what it holds'],
    ['Reassigned words', 'rows={reassigned}', 'it is declared with let and given another value'],
    ['Exported words', 'rows={exported}', 'it is exported, and another module could change it'],
    ['Spread words', 'rows={spread}', 'it is built with a spread'],
    ['Spread item words', 'rows={spreadItem}', 'an item is built with a spread'],
    ['Built words', 'rows={built}', 'it is built by a call'],
    ['Translated words', 'rows={translated}', 'its words go through a call'],
    ['Twice words', 'rows={twice}', 'it holds the same words twice'],
    ['Pushed words', 'rows={pushed}', 'a method is called on it'],
    ['Getter words', 'rows={getter}', 'an item has a getter'],
    ['New key words', 'rows={doubled}', 'an item names the same key twice'],
    ['Changed words', 'rows={changed}', 'an item is given another value'],
  ];
  for (const [text, opening, why] of cases) {
    notTraced(index, { ...row(source, text, 'src/lists.tsx', `<BeforeAfter ${opening}`), text }, `${text}: ${why}`);
  }
  // A string that names something is not copy, even when the page shows it.
  const id = project({ ...source, 'src/before-after.tsx': BEFORE_AFTER.replace('{row.after}', '{row.id}') });
  notTraced(id, row(source, 'starter-plan', 'src/lists.tsx', '<BeforeAfter rows={keyed}'), 'an id');
  // Without the call that may change it, the same list is followed. The line stays, empty, so the stamps hold.
  const plain = project({ ...source, 'src/lists.tsx': source['src/lists.tsx'].replace('pushed.push(more);', '') });
  assert.equal(plain.resolve(row(source, 'Pushed words', 'src/lists.tsx', '<BeforeAfter rows={pushed}')).confidence, 'traced');
});

test('does not follow a name that may stand for something else where it is used', () => {
  const source = {
    'src/before-after.tsx': BEFORE_AFTER,
    'src/shadow.tsx': [
      "import { BeforeAfter } from './before-after';",
      "const rows = [{ after: 'Shadowed words' }];",
      'export function ByProp({ rows }) {',
      '  return <BeforeAfter rows={rows} />;',
      '}',
      'export function ByInner() {',
      '  const rows = load();',
      '  return <BeforeAfter rows={rows} />;',
      '}',
      '',
    ].join('\n'),
    'src/inner.tsx': [
      "const items = [{ label: 'Item words' }];",
      "const listed = [{ label: 'Item words' }];",
      "const handed = [{ label: 'Item words' }];",
      'export function ByParam({ items }) {',
      '  return <ul>{items.map((item) => <li key={item.label}>{item.label}</li>)}</ul>;',
      '}',
      'export function ByBlock() {',
      '  return <ul>{listed.map((item) => { { const item = pick(); return <li>{item.label}</li>; } })}</ul>;',
      '}',
      'export function Handed() {',
      '  return <ul>{handed.map((item) => { track(item); return <li key={item.label}>{item.label}</li>; })}</ul>;',
      '}',
      '',
    ].join('\n'),
  };
  const index = project(source);
  // `rows` in the element is the component's own prop, and nothing says who gave it.
  const byProp = row(source, 'Shadowed words', 'src/shadow.tsx', '<BeforeAfter');
  notTraced(index, { ...byProp, callers: [...byProp.callers, 'src/app.tsx:3:10'] }, 'a parameter of the same name');
  const second = stampIn(source, 'src/shadow.tsx', '<BeforeAfter', 1);
  notTraced(index, { ...byProp, callers: [byProp.callers[0], second] }, 'an inner const of the same name');
  const at = (opening, nth) => stampIn(source, 'src/inner.tsx', opening, nth);
  notTraced(index, { text: 'Item words', parent: at('<li ', 0), callers: [at('<ul>', 0)] }, 'a prop of the same name');
  notTraced(index, { text: 'Item words', parent: at('<li>', 0), callers: [at('<ul>', 1)] }, 'an inner const of the same name');
  // An item that is handed to a function may come back changed.
  notTraced(index, { text: 'Item words', parent: at('<li ', 1), callers: [at('<ul>', 2)] }, 'the item is handed to a function');
  const left = { ...source, 'src/inner.tsx': source['src/inner.tsx'].replace('track(item); ', '') };
  const again = (opening, nth) => stampIn(left, 'src/inner.tsx', opening, nth);
  assert.equal(project(left).resolve({ text: 'Item words', parent: again('<li ', 1), callers: [again('<ul>', 2)] }).confidence, 'traced');
});

test('follows a prop only when the element in the chain rendered the component', () => {
  const card = 'export function Card({ children }) {\n  return <div className="card">{children}</div>;\n}\n';
  const source = {
    'src/before-after.tsx': BEFORE_AFTER,
    'src/card.tsx': card,
    'src/carded.tsx': [
      "import { Card } from './card';",
      'export function Carded({ rows }) {',
      '  return rows.map((row) => <Card key={row.after}><p>{row.after}</p></Card>);',
      '}',
      '',
    ].join('\n'),
    'src/wraps.tsx': [
      'export function Wraps({ rows, children }) {',
      '  return <div>{children}{rows.map((row) => <p key={row.after}>{row.after}</p>)}</div>;',
      '}',
      '',
    ].join('\n'),
    'src/nested.tsx': [
      'export function Nested({ rows }) {',
      '  return <ul>{rows.map((row) => <li key={row.label}>{row.label}<Nested rows={row.rows} /></li>)}</ul>;',
      '}',
      '',
    ].join('\n'),
    'src/other-before-after.tsx': BEFORE_AFTER,
    'src/page.tsx': [
      "import { BeforeAfter } from './before-after';",
      "import { BeforeAfter as Another } from './other-before-after';",
      "import { BeforeAfter as Shared } from '@acme/ui';",
      "import { Carded } from './carded';",
      "import { Wraps } from './wraps';",
      "import { Nested } from './nested';",
      // A list handed to two elements could be changed by either: each element gets its own.
      "const toAnother = [{ after: 'Handed words' }];",
      "const toShared = [{ after: 'Handed words' }];",
      "const spread = [{ after: 'Handed words' }];",
      "const carded = [{ after: 'Handed words' }];",
      "const wraps = [{ after: 'Handed words' }];",
      "const nested = [{ label: 'Handed words', rows: [] }];",
      'export function Page(rest) {',
      '  return (',
      '    <main>',
      '      <Another rows={toAnother} />',
      '      <Shared rows={toShared} />',
      '      <BeforeAfter rows={spread} {...rest} />',
      '      <Carded rows={carded} />',
      '      <Wraps rows={wraps} />',
      '      <Nested rows={nested} />',
      '    </main>',
      '  );',
      '}',
      '',
    ].join('\n'),
  };
  const index = project(source);
  const at = (file, opening) => stampIn(source, file, opening);
  const words = 'Handed words';
  const shown = row(source, words, 'src/page.tsx', '<BeforeAfter');
  // The element is a component of the same name, from another file or from a package.
  notTraced(index, { ...shown, callers: [shown.callers[0], at('src/page.tsx', '<Another')] }, 'another file');
  notTraced(index, { ...shown, callers: [shown.callers[0], at('src/page.tsx', '<Shared')] }, 'a package');
  // A spread may bring the prop, or replace it.
  notTraced(index, shown, 'a spread');
  // The chain ends before an element that rendered the component, or goes through a package.
  notTraced(index, { ...shown, callers: [shown.callers[0]] }, 'no element rendered it');
  notTraced(index, { ...shown, callers: [shown.callers[0], '../packages/ui/src/List.tsx:3:10', at('src/page.tsx', '<Another')] }, 'a package');
  // The first element outside the component is the card's own, not the one that rendered the component.
  notTraced(index, { text: words, parent: at('src/carded.tsx', '<p>'), callers: [at('src/card.tsx', '<div'), at('src/carded.tsx', '<Card'), at('src/page.tsx', '<Carded')] }, 'inside a card');
  // A component that renders its children, or itself, may hold another of itself.
  notTraced(index, { text: words, parent: at('src/wraps.tsx', '<p '), callers: [at('src/wraps.tsx', '<div>'), at('src/page.tsx', '<Wraps')] }, 'children');
  notTraced(index, { text: words, parent: at('src/nested.tsx', '<li '), callers: [at('src/nested.tsx', '<ul>'), at('src/page.tsx', '<Nested')] }, 'itself');
  // The same element, rendered by the element that holds the list, is followed.
  const direct = project({ ...source, 'src/page.tsx': source['src/page.tsx'].replace(' {...rest}', '') });
  assert.equal(direct.resolve(shown).confidence, 'traced');
});

test('does not follow an element that may show text from somewhere else as well', () => {
  const source = {
    'src/before-after.tsx': BEFORE_AFTER,
    'src/beside.tsx': [
      "import { Icon } from './icon';",
      "import { title } from '@acme/ui/copy';",
      "const links = [{ label: 'Settings' }];",
      "const menu = [{ label: 'Settings' }, { label: 'Billing' }];",
      'export function Beside() {',
      '  return <ul>{links.map((link) => <li key={link.label}><Icon />{link.label}</li>)}</ul>;',
      '}',
      'export function Shell({ menu }) {',
      '  return <div><nav>{menu.map((item) => <a key={item.label}>{item.label}</a>)}</nav><h2>{title}</h2></div>;',
      '}',
      'export function App() {',
      '  return <Shell menu={menu} />;',
      '}',
      '',
    ].join('\n'),
  };
  const index = project(source);
  const at = (opening) => stampIn(source, 'src/beside.tsx', opening);
  // A component beside the text can put text into the same element.
  notTraced(index, { text: 'Settings', parent: at('<li '), callers: [at('<ul>')] }, 'a component beside it');
  // The heading shows a title from a package; the layout around it was handed a menu with the same word.
  // That the menu holds the word says nothing about where the heading got it.
  notTraced(index, { text: 'Settings', parent: at('<h2>'), callers: [at('<div>'), at('<Shell')] }, 'a title from a package');
  // A shared component's own element carries no stamp: the page names no parent, only what is around it.
  notTraced(index, { text: 'Settings', callers: [at('<div>'), at('<Shell')] }, 'no parent');
  // The menu itself is followed.
  assert.equal(index.resolve({ text: 'Settings', parent: at('<a '), callers: [at('<nav>'), at('<div>'), at('<Shell')] }).confidence, 'traced');
});

test('does not follow words that the code uses for more than showing them', () => {
  const source = {
    // The tab's label is also the value of the state, and the page compares that with words of its own.
    'src/tabs.tsx': [
      "const tabs = ['Overview', 'Settings'];",
      'export function Tabs() {',
      "  const [tab, setTab] = useState('Overview');",
      '  return (',
      '    <div>',
      '      <nav>{tabs.map((name) => <button key={name} onClick={() => setTab(name)}>{name}</button>)}</nav>',
      "      {tab === 'Settings' ? <p>Change things</p> : <p>All is well</p>}",
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n'),
    'src/words.tsx': [
      "const ACTIVE = 'Active';",
      "const SAVE = 'Save changes';",
      "const SENT = 'Sent';",
      "const SIZES = ['Small', 'Large'] as const;",
      'type Size = (typeof SIZES)[number];',
      "export const fallback: Size = 'Small';",
      "const nav = [{ label: 'Pricing' }, { label: 'About' }];",
      'export { SAVE };',
      'export default SENT;',
      'export function Words({ rows }) {',
      '  const shown = rows.filter((row) => row.status === ACTIVE);',
      '  return (',
      '    <section>',
      '      <span>{ACTIVE}</span>',
      '      <b>{SAVE}</b>',
      '      <i>{SENT}</i>',
      '      <ul>{SIZES.map((size) => <li key={size}>{size}</li>)}</ul>',
      "      <nav>{nav.map((item) => <a key={item.label} href={'/' + item.label.toLowerCase()}>{item.label}</a>)}</nav>",
      '    </section>',
      '  );',
      '}',
      '',
    ].join('\n'),
    'src/card.tsx': [
      'export function Card({ title, active }) {',
      '  return <div><h2>{title}</h2><Mark on={active === title} /></div>;',
      '}',
      'function Mark({ on }) {',
      '  return on ? <i /> : null;',
      '}',
      '',
    ].join('\n'),
    'src/page.tsx': [
      "import { Card } from './card';",
      "const HOME = 'Home';",
      "const CURRENT = 'Home';",
      'export function Page() {',
      '  return <main><Card title={HOME} active={CURRENT} /></main>;',
      '}',
      '',
    ].join('\n'),
  };
  const index = project(source);
  const at = (file, opening) => stampIn(source, file, opening);
  const tab = { text: 'Settings', parent: at('src/tabs.tsx', '<button'), callers: [at('src/tabs.tsx', '<nav>'), at('src/tabs.tsx', '<div>')] };
  notTraced(index, tab, 'the label is the state that is compared with other words');
  const words = (text, opening, ...callers) => ({ text, parent: at('src/words.tsx', opening), callers: [...callers.map((one) => at('src/words.tsx', one)), at('src/words.tsx', '<section>')] });
  notTraced(index, words('Active', '<span>'), 'compared in a filter');
  notTraced(index, words('Save changes', '<b>'), 'exported by name');
  notTraced(index, words('Sent', '<i>'), 'exported as the default');
  notTraced(index, words('Large', '<li ', '<ul>'), 'its words make a type');
  notTraced(index, words('Pricing', '<a ', '<nav>'), 'it builds the link as well');
  const card = { text: 'Home', parent: at('src/card.tsx', '<h2>'), callers: [at('src/card.tsx', '<div>'), at('src/page.tsx', '<Card'), at('src/page.tsx', '<main>')] };
  notTraced(index, card, 'the prop is compared inside the component');

  // Shown in more than one place, as a key, in another copy attribute, or beside what is used for something else: followed.
  const shownOnly = {
    'src/tabs.tsx': source['src/tabs.tsx']
      .replace(' onClick={() => setTab(name)}', ' title={name} aria-label={`Open ${name}`}')
      .replace("{tab === 'Settings' ? <p>Change things</p> : <p>All is well</p>}", '<h1>{tabs[0]}</h1>'),
    'src/words.tsx': source['src/words.tsx'].replace("href={'/' + item.label.toLowerCase()}", 'onClick={() => go(item.href)}'),
  };
  const shown = project({ ...source, ...shownOnly });
  assert.equal(shown.resolve(tab).confidence, 'traced');
  const link = shown.resolve({ ...words('Pricing', '<a ', '<nav>') });
  assert.deepEqual([link.confidence, written(shown, link.source)], ['traced', "'Pricing'"]);
  const titled = project({ ...source, 'src/card.tsx': source['src/card.tsx'].replace('<h2>{title}</h2><Mark on={active === title} />', '<h2 title={title}>{title}</h2><Mark on={active} />') });
  assert.equal(titled.resolve(card).confidence, 'traced');
});

test('does not follow a list whose items can be reached another way', () => {
  const list = (before, map = '(item) => <li>{item.label}</li>') =>
    ["const items = [{ label: 'Save' }, { label: 'Cancel' }];", before, 'export function List() {', `  return <ul>{items.map(${map})}</ul>;`, '}', ''].join('\n');
  const query = (source) => ({ text: 'Save', parent: stampIn(source, 'src/list.tsx', '<li'), callers: [stampIn(source, 'src/list.tsx', '<ul>')] });
  const cases = [
    // The second item is given the first one's words where the file shows no assignment to the list.
    ["const second = items[1];\nsecond.label = 'Save';", undefined, 'an item kept in a variable'],
    ["Object.assign(items[1], { label: 'Save' });", undefined, 'an item handed to a function'],
    ['', "(item, at, all) => { if (at === 0) all[1].label = 'Save'; return <li>{item.label}</li>; }", 'the list handed to the callback'],
    ['', "function (item) { arguments[2][1].label = 'Save'; return <li>{item.label}</li>; }", 'the list handed to the callback'],
  ];
  for (const [before, map, why] of cases) {
    const source = { 'src/list.tsx': list(before, map) };
    notTraced(project(source), query(source), why);
  }
  // Read for its length, or mapped with the item's place, the list is followed.
  const read = { 'src/list.tsx': list('export const count = items.length;', '(item, at) => <li key={at}>{item.label}</li>') };
  const found = project(read).resolve(query(read));
  assert.deepEqual([found.confidence, found.source.line], ['traced', 1]);
});

test('does not follow a name inside a namespace, or one given another value', () => {
  const source = {
    'src/forms.tsx': [
      "const label = 'Send';",
      'export namespace Forms {',
      "  const label = 'Send';",
      '  export function Submit() {',
      '    return <button>{label}</button>;',
      '  }',
      '}',
      'export function Outside() {',
      '  return <button>{label}</button>;',
      '}',
      '',
    ].join('\n'),
    'src/title.tsx': [
      'function Title({ text }) {',
      '  return <h1>{text}</h1>;',
      '}',
      'const Plain = Title;',
      "Title = () => createElement(Plain, { text: 'Welcome' });",
      'export { Title };',
      '',
    ].join('\n'),
    'src/page.tsx': ["import { Title } from './title';", "const WELCOME = 'Welcome';", 'export function Page() {', '  return <main><Title text={WELCOME} /></main>;', '}', ''].join('\n'),
  };
  const index = project(source);
  const at = (file, opening, nth) => stampIn(source, file, opening, nth);
  // The button in the namespace shows the namespace's own words; neither is followed in such a file.
  notTraced(index, { text: 'Send', parent: at('src/forms.tsx', '<button>', 0), callers: [] }, 'a namespace is a scope of its own');
  notTraced(index, { text: 'Send', parent: at('src/forms.tsx', '<button>', 1), callers: [] }, 'a file with a namespace');
  const plain = { 'src/forms.tsx': source['src/forms.tsx'].replace(/export namespace[^]*?\n}\n/, '') };
  assert.deepEqual(project(plain).resolve({ text: 'Send', parent: stampIn(plain, 'src/forms.tsx', '<button>'), callers: [] }).source.line, 1);
  const title = { text: 'Welcome', parent: at('src/title.tsx', '<h1>'), callers: [at('src/page.tsx', '<Title'), at('src/page.tsx', '<main>')] };
  notTraced(index, title, 'the element named Title renders what Title was given later');
  const kept = project({ ...source, 'src/title.tsx': source['src/title.tsx'].replace("Title = () => createElement(Plain, { text: 'Welcome' });", '') });
  assert.deepEqual(kept.resolve(title).source.file, 'src/page.tsx');
});

test('does not follow a prop when an element without a stamp may show the text', () => {
  const card = (body) => ['export function Card({ title, extra, Inner }) {', `  return ${body};`, '}', "const NESTED = 'Details';", ''].join('\n');
  const page = (extra) =>
    ["import { Card } from './card';", "const OUTER = 'Details';", "const INNER = 'Details';", 'export function Page() {', `  return <main><Card title={OUTER} ${extra} /></main>;`, '}', ''].join('\n');
  const check = (cardBody, extra, why, more = {}) => {
    const source = { 'src/card.tsx': card(cardBody), 'src/page.tsx': (more.imports ?? '') + page(extra), ...more };
    delete source.imports;
    // The inner card's heading. The page drops a stamp it has already named, so the inner card's own
    // elements and the outer one's read as one, and an inner card made without a stamp leaves none.
    const between = more.between ? [stampIn(source, 'src/card.tsx', more.between)] : [];
    delete source.between;
    const query = { text: 'Details', parent: stampIn(source, 'src/card.tsx', '<h2>'), callers: [stampIn(source, 'src/card.tsx', '<div>'), ...between, stampIn(source, 'src/page.tsx', '<Card'), stampIn(source, 'src/page.tsx', '<main>')] };
    const found = project(source).resolve(query);
    if (why) assert.notEqual(found.confidence, 'traced', why);
    return found;
  };
  const slot = '<div><h2>{title}</h2>{extra}</div>';
  check(slot, 'extra={createElement(Card, { title: INNER })}', 'a slot holding a card made by a call');
  check(slot, 'extra={Card({ title: INNER })}', 'a slot holding a card called as a function');
  check(slot, 'extra={<Card title={INNER} as={Fragment} />}', 'a slot holding a card that is not stamped');
  check(slot, 'extra={<Card title={INNER} as={F} />}', 'a slot holding a card that is not stamped, under another name', {
    imports: "import { Fragment as F } from 'react';\n",
  });
  check('<div><h2>{title}</h2>{Inner ? <Inner title={NESTED} /> : null}</div>', 'Inner={Card}', 'the card handed itself under another name', { between: '<Inner' });
  check(
    '<div><h2>{title}</h2>{Inner ? null : <Wrap as={Fragment} />}</div>',
    '',
    'an element of the card left unstamped, which renders another card',
    { 'src/wrap.tsx': "import { Card } from './card';\nexport function Wrap() {\n  return createElement(Card, { title: 'Details', Inner: true });\n}\n" },
  );
  // A slot the caller leaves out may still be filled: `defaultProps` can be set in any file that imports the card.
  check(slot, '', 'a slot the caller leaves out');
  // A slot that holds words, a number, nothing, or an element with a stamp of its own, which would be in the
  // chain of anything it renders, beside an element of the card's own: followed.
  for (const extra of ["extra={INNER + '!'}", 'extra={3}', 'extra={null}', 'extra={<Badge />}']) {
    const found = check(`<div><h2>{title}</h2>{extra}{Inner ? <b>{NESTED}</b> : null}<Badge /></div>`, extra);
    assert.deepEqual([found.confidence, found.source.line], ['traced', 2], extra);
  }
});

test('does not follow a prop when other code than React may read the element', () => {
  const card = 'export function Card({ title }) {\n  return <div><h2>{title}</h2></div>;\n}\n';
  const page = (body, before = '') =>
    ["import { Card } from './card';", "const TITLES = ['Overview', 'Settings'];", before, 'export function Page() {', `  return ${body};`, '}', ''].join('\n');
  const check = (body, before, why) => {
    const source = { 'src/card.tsx': card, 'src/page.tsx': page(body, before) };
    const query = { text: 'Overview', parent: stampIn(source, 'src/card.tsx', '<h2>'), callers: [stampIn(source, 'src/card.tsx', '<div>'), stampIn(source, 'src/page.tsx', '<Card')] };
    const found = project(source).resolve(query);
    if (why) assert.notEqual(found.confidence, 'traced', why);
    return found;
  };
  const cards = 'TITLES.map((title) => <Card key={title} title={title} />)';
  // A component the element is written in may read its props, and compare them, or replace them.
  check(`<Tabs initial="Overview">{${cards}}</Tabs>`, '', 'a parent that reads its children');
  check(`<Layout aside={${cards}} />`, '', 'elements handed to a component in an attribute');
  // Kept in a name, or handed to a function, an element may be read wherever it goes.
  check("<main>{cards}{cards[0].props.title === 'Overview' ? <i /> : null}</main>", `const cards = ${cards};`, 'elements kept in a name');
  check(`<main>{wrap(${cards})}</main>`, '', 'elements handed to a function');
  const grid = (inside) => `function Grid({ children, aside }) {\n  return <div>${inside}</div>;\n}`;
  check(`<Grid>{${cards}}</Grid>`, grid('{Children.map(children, (child) => child)}'), 'a wrapper that reads what it wraps');
  check(`<Grid>{${cards}}</Grid>`, grid('<Frame>{children}</Frame>'), 'a wrapper that hands what it wraps to another');
  check(`<Grid>{${cards}}</Grid>`, `${grid('{children}')}\nGrid = Tabs;`, 'a wrapper given another value under its name');
  // Written straight into what the page returns, among its own elements, a fragment, a condition and a map,
  // or handed to a wrapper of the project that only puts what it is handed on the page: followed.
  const followed = [
    [`<main><>{${cards}}</></main>`, ''],
    [`<main>{TITLES.length ? <section>{${cards}}</section> : null}</main>`, ''],
    [`(${cards})`, ''],
    [`<Grid>{${cards}}</Grid>`, grid('{children}')],
    [`<Grid aside={<b>{${cards}}</b>} />`, grid('<section>{aside}</section>')],
  ];
  for (const [body, before] of followed) {
    const found = check(body, before);
    assert.deepEqual([found.confidence, found.source.line], ['traced', 2], body);
  }
});

test('does not follow words when a method is called on what holds them', () => {
  const nav = (extra) =>
    ["const NAV = { tabs: ['Overview', 'Settings'] };", 'export function Nav({ active }) {', `  ${extra}`, '  return <nav>{NAV.tabs.map((tab) => <button key={tab}>{tab}</button>)}</nav>;', '}', ''].join('\n');
  const query = (source) => ({ text: 'Overview', parent: stampIn(source, 'src/nav.tsx', '<button'), callers: [stampIn(source, 'src/nav.tsx', '<nav>')] });
  const cases = [
    // The label is also what the active tab is compared with, one level down: retyped, no tab is active.
    ['const on = NAV.tabs.includes(active);', 'compared by a method of the list that holds it'],
    ["NAV.tabs.push('Overview');", 'the list given another item with these words'],
    ["NAV?.tabs?.unshift?.('Overview');", 'a method called through optional chaining'],
    ["(NAV.tabs as string[]).push('Overview');", 'a method called through a type'],
    ["NAV.tabs['includes'](active);", 'a method read by its name written as a string'],
    ['const slugs = NAV.tabs.map((tab) => tab.toLowerCase());', 'a second map that makes something of them'],
    ['const n = NAV.tabs.map((tab, at, all) => all.length);', 'a second map whose callback is handed the list'],
    ['NAV.tabs.forEach((tab) => track(tab));', 'a method that hands them to a callback'],
  ];
  for (const [extra, why] of cases) {
    const source = { 'src/nav.tsx': nav(extra) };
    notTraced(project(source), query(source), why);
  }
  // Read for its length, or mapped again to show them, the list is followed.
  for (const extra of ['const many = NAV.tabs.length > 1;', 'const menu = <ul>{NAV.tabs.map((tab) => <li key={tab}>{tab}</li>)}</ul>;']) {
    const source = { 'src/nav.tsx': nav(extra) };
    const found = project(source).resolve(query(source));
    assert.deepEqual([found.confidence, found.source.line], ['traced', 1], extra);
  }
});

test('does not follow a text when what holds it is handed on', () => {
  const hero = (extra, inner = "{ title: 'Goodbye' }") =>
    ["const A = { title: 'Welcome' };", `const B = { inner: ${inner} };`, extra, 'export function Hero({ flag }) {', '  return <h1>{flag ? A.title : B.inner.title}</h1>;', '}', ''].join('\n');
  const query = (source) => ({ text: 'Welcome', parent: stampIn(source, 'src/hero.tsx', '<h1>'), callers: [] });
  const cases = [
    // Without `flag` the page shows B's words, which this code can make 'Welcome': then A's are not what it shows.
    ["Object.assign(B.inner, { title: 'Welcome' });", undefined, 'what holds the other string handed to Object.assign'],
    ['rename(B.inner);', undefined, 'what holds it handed to a function'],
    ["const inner = B.inner;\ninner.title = 'Welcome';", undefined, 'what holds it kept in another name'],
    ["function reset(to = B.inner) { to.title = 'Welcome'; }", undefined, 'what holds it the default of a parameter'],
    ['export const Edit = () => <Form value={B.inner} />;', undefined, 'what holds it handed to a component'],
    ["Object.assign(B.inner, { title: 'Welcome' });", '{}', 'a property that is not written, given the words'],
  ];
  for (const [extra, inner, why] of cases) {
    const source = { 'src/hero.tsx': hero(extra, inner) };
    notTraced(project(source), query(source), why);
  }
  // Read, tested, compared or shown elsewhere, the other string stays as it is written, and so does nothing: followed.
  const followed = [
    ['const has = B.inner ? B.inner === saved : B.inner.title.length > 0;', undefined],
    ['export const line = () => `${B.inner.title}!`;', undefined],
    ['for (const key in B.inner) track(key);', undefined],
    ['', '{}'],
  ];
  for (const [extra, inner] of followed) {
    const source = { 'src/hero.tsx': hero(extra, inner) };
    const found = project(source).resolve(query(source));
    assert.deepEqual([found.confidence, found.source.line], ['traced', 1], extra || inner);
  }
});

test('does not follow a prop of a component that reads its arguments', () => {
  const tab = (extra) => ['export function Tab({ label }) {', `  ${extra}`, '  return <button>{label}</button>;', '}', ''].join('\n');
  const page = ["import { Tab } from './tab';", "const OVERVIEW = 'Overview';", 'export function Page() {', '  return <main><Tab label={OVERVIEW} /></main>;', '}', ''].join('\n');
  const query = (source) => ({ text: 'Overview', parent: stampIn(source, 'src/tab.tsx', '<button>'), callers: [stampIn(source, 'src/page.tsx', '<Tab '), stampIn(source, 'src/page.tsx', '<main>')] });
  // Through `arguments` the label is compared with the active tab under no name of its own.
  for (const [extra, why] of [
    ['const on = useActive() === arguments[0].label;', 'the props read through arguments'],
    ['const props = () => arguments[0];', 'arguments read in an arrow function inside it'],
  ]) {
    const source = { 'src/tab.tsx': tab(extra), 'src/page.tsx': page };
    notTraced(project(source), query(source), why);
  }
  const plain = { 'src/tab.tsx': tab('const on = useActive();'), 'src/page.tsx': page };
  const found = project(plain).resolve(query(plain));
  assert.deepEqual([found.confidence, found.source.file, found.source.line], ['traced', 'src/page.tsx', 2]);
});

test('does not follow a prop when the element is handed one component further', () => {
  const shared = {
    'src/card.tsx': 'export function Card({ title }) {\n  return <div><h2>{title}</h2></div>;\n}\n',
    // Clones the element inside the one it is handed, with words of its own.
    'src/slot.tsx': "import { Children, cloneElement } from 'react';\nexport function Slot({ children }) {\n  return cloneElement(Children.only(children).props.children, { title: 'Welcome' });\n}\n",
    'src/box.tsx': 'export function Box({ children }) {\n  return <section>{children}</section>;\n}\n',
  };
  const frame = (prop, body) => ["import { Slot } from './slot';", "import { Box } from './box';", `export function Frame({ ${prop} }) {`, `  return ${body};`, '}', ''].join('\n');
  const page = (body) => ["import { Frame } from './frame';", "import { Card } from './card';", "const TITLE = 'Welcome';", 'export function Page() {', `  return <main>${body}</main>;`, '}', ''].join('\n');
  const check = (files, why) => {
    const source = { ...shared, ...files };
    const query = { text: 'Welcome', parent: stampIn(source, 'src/card.tsx', '<h2>'), callers: [stampIn(source, 'src/card.tsx', '<div>'), stampIn(source, 'src/page.tsx', '<Card '), stampIn(source, 'src/page.tsx', '<main>')] };
    const found = project(source).resolve(query);
    if (why) assert.notEqual(found.confidence, 'traced', why);
    return found;
  };
  const framed = page('<Frame><Card title={TITLE} /></Frame>');
  check({ 'src/frame.tsx': frame('children', '<Slot><div>{children}</div></Slot>'), 'src/page.tsx': framed }, 'put in an element that is handed to a component that clones it');
  check({ 'src/frame.tsx': frame('children', '<Slot><>{children}</></Slot>'), 'src/page.tsx': framed }, 'put in a fragment that is handed on');
  check({ 'src/frame.tsx': frame('header', '<Slot><div>{header}</div></Slot>'), 'src/page.tsx': page('<Frame header={<Card title={TITLE} />} />') }, 'handed in an attribute, then on');
  // Two components that hand it to each other: there is no end to follow.
  const circle = (name, other, tag) => [`import { ${other} } from './${other.toLowerCase()}';`, `export function ${name}({ children }) {`, `  return <${other}><${tag}>{children}</${tag}></${other}>;`, '}', ''].join('\n');
  const circled = page('<Frame><Card title={TITLE} /></Frame>').replace("from './frame'", "from './one'").replaceAll('Frame', 'One');
  check({ 'src/one.tsx': circle('One', 'Two', 'div'), 'src/two.tsx': circle('Two', 'One', 'span'), 'src/page.tsx': circled }, 'handed round in a circle');
  // Put in an element that is handed to a component that only puts it on the page: followed.
  const found = check({ 'src/frame.tsx': frame('children', '<Box><div>{children}</div></Box>'), 'src/page.tsx': framed });
  assert.deepEqual([found.confidence, found.source.file, found.source.line], ['traced', 'src/page.tsx', 3]);
});

test('sees a component given another value when a var inside it has the same name', () => {
  const frame = (after) =>
    ["import { Slot } from './slot';", 'export function Frame({ children }) {', '  if (!children) { var Frame; }', '  return <section>{children}</section>;', '}', after, ''].join('\n');
  const source = (after) => ({
    'src/card.tsx': 'export function Card({ title }) {\n  return <div><h2>{title}</h2></div>;\n}\n',
    'src/slot.tsx': "import { Children, cloneElement } from 'react';\nexport function Slot({ children }) {\n  return <section>{cloneElement(Children.only(children), { title: 'Welcome' })}</section>;\n}\n",
    'src/frame.tsx': frame(after),
    'src/page.tsx': ["import { Frame } from './frame';", "import { Card } from './card';", "const TITLE = 'Welcome';", 'export function Page() {', '  return <main><Frame><Card title={TITLE} /></Frame></main>;', '}', ''].join('\n'),
  });
  const query = (files) => ({ text: 'Welcome', parent: stampIn(files, 'src/card.tsx', '<h2>'), callers: [stampIn(files, 'src/card.tsx', '<div>'), stampIn(files, 'src/page.tsx', '<Card '), stampIn(files, 'src/page.tsx', '<main>')] });
  // The element named Frame renders Slot, which gives the card words of its own; the `var` inside Frame is another name.
  const given = source('Frame = Slot;');
  notTraced(project(given), query(given), 'the component is given another value outside it');
  const kept = source('');
  assert.deepEqual(project(kept).resolve(query(kept)).source.file, 'src/page.tsx');
});

test('does not follow code from a file that changed since it was last looked at', () => {
  const before = { 'src/p.tsx': ["const A = 'Hello';", "const B = 'Hello';", 'export function P() {', '  return <div><p>{A}</p></div>;', '}', ''].join('\n') };
  const after = before['src/p.tsx'].replace('<p>{A}</p>', '<p>{B}</p>') + '// Changed.\n';
  const query = { text: 'Hello', parent: stampIn(before, 'src/p.tsx', '<p>'), callers: [stampIn(before, 'src/p.tsx', '<div>')] };
  const index = project(before);
  // The index looks at the files, and reads no code to follow yet.
  index.refresh();
  const seen = index.modifiedAt('src/p.tsx');
  writeFiles(index.root, { 'src/p.tsx': after });
  // For a moment after it looks, the index does not look again; held off longer here, so the test does not race it.
  index.lastRefresh = Date.now() + 60_000;
  // The page's stamps are checked against when the index saw the file change: code read now is code it has not seen.
  notTraced(index, query, 'the file changed after the index looked at it');
  assert.equal(index.modifiedAt('src/p.tsx'), seen);
  // Looked at again, the file is followed as it is now, and the index knows when it changed.
  index.refresh(true);
  const found = index.resolve(query);
  assert.deepEqual([found.confidence, found.source.line], ['traced', 2]);
  assert.notEqual(index.modifiedAt('src/p.tsx'), seen);
});

test('reads only the files that were just written again, and looks at all of them for one it does not know', () => {
  const page = (words) => `export const Page = () => <p>${words}</p>;\n`;
  const index = project({ 'src/a.tsx': page('One'), 'src/b.tsx': page('Two'), 'src/styles.css': 'p {}\n' });
  index.refresh(true);
  const counts = (...texts) => texts.map((text) => index.count(text));
  writeFiles(index.root, { 'src/a.tsx': page('First of all'), 'src/b.tsx': page('Second of all') });
  index.reread(['src/a.tsx', 'src/styles.css']);
  // The other file changed as well, and is not looked at: whoever wrote it says so, or the next look finds it.
  assert.deepEqual(counts('One', 'First of all', 'Two', 'Second of all'), [0, 1, 1, 0]);
  // One that is gone is forgotten.
  rmSync(join(index.root, 'src/a.tsx'));
  index.reread(['src/a.tsx']);
  assert.deepEqual([index.has('src/a.tsx'), ...counts('First of all', 'Two')], [false, 0, 1]);
  // A new file may lie in a folder that is not the project's own code, so all are looked at.
  writeFiles(index.root, { 'src/c.tsx': page('Third of all'), 'dist/c.js': page('Third of all') });
  index.reread(['src/c.tsx', 'dist/c.js']);
  assert.deepEqual(counts('Third of all', 'Second of all'), [1, 1]);
});

test('does not follow names in a file that uses eval', () => {
  const nav = (extra) => ["const NAV = ['Overview', 'Settings'];", 'export function Nav() {', `  ${extra}`, '  return <nav>{NAV.map((tab) => <b key={tab}>{tab}</b>)}</nav>;', '}', ''].join('\n');
  const query = (source) => ({ text: 'Overview', parent: stampIn(source, 'src/nav.tsx', '<b '), callers: [stampIn(source, 'src/nav.tsx', '<nav>')] });
  // The code eval runs reaches the list by its name, written in a string.
  const evaluated = { 'src/nav.tsx': nav("eval('NAV.push(\"Overview\")');") };
  notTraced(project(evaluated), query(evaluated), 'a file that uses eval');
  const plain = { 'src/nav.tsx': nav("track('NAV.push(\"Overview\")');") };
  assert.deepEqual(project(plain).resolve(query(plain)).confidence, 'traced');
});

test('does not follow a prop that may be given undefined, which defaultProps replace', () => {
  const card = 'export function Card({ title }) {\n  return <div><h2>{title}</h2></div>;\n}\nCard.defaultProps = { title: \'Welcome\' };\n';
  const page = (other) => ["import { Card } from './card';", "const COPY = { title: 'Welcome' };", 'export function Page({ flag }) {', `  return <main><Card title={flag ? COPY.title : ${other}} /></main>;`, '}', ''].join('\n');
  const query = (source) => ({ text: 'Welcome', parent: stampIn(source, 'src/card.tsx', '<h2>'), callers: [stampIn(source, 'src/card.tsx', '<div>'), stampIn(source, 'src/page.tsx', '<Card '), stampIn(source, 'src/page.tsx', '<main>')] });
  // COPY has no subtitle: without `flag` the card is given undefined, and shows the words of its defaultProps.
  const missing = { 'src/card.tsx': card, 'src/page.tsx': page('COPY.subtitle') };
  notTraced(project(missing), query(missing), 'a property that is not written, which defaultProps replace');
  // Given null, the card shows nothing.
  const none = { 'src/card.tsx': card, 'src/page.tsx': page('null') };
  const found = project(none).resolve(query(none));
  assert.deepEqual([found.confidence, found.source.file, found.source.line], ['traced', 'src/page.tsx', 2]);
});

test('takes the type arguments of a superclass for types, not for uses of a name', () => {
  const hero = (types) =>
    ["import { Component } from 'react';", 'type Copy = { title: string };', "const Copy: Copy = { title: 'Welcome' };", `class Banner extends Component<${types}> {}`, 'export function Hero() {', '  return <h2>{Copy.title}</h2>;', '}', ''].join('\n');
  const query = (source) => ({ text: 'Welcome', parent: stampIn(source, 'src/hero.tsx', '<h2>'), callers: [] });
  // `Copy` there is the type: the object is only read.
  const typed = { 'src/hero.tsx': hero('Copy') };
  assert.deepEqual([project(typed).resolve(query(typed)).confidence, project(typed).resolve(query(typed)).source.line], ['traced', 3]);
  // A type made of the object's own words is checked against them.
  const made = { 'src/hero.tsx': hero('typeof Copy') };
  notTraced(project(made), query(made), 'a type made of the object');
});

// ---- A fixed prop of a component ----

test('takes no prop of a component that is only around the text', () => {
  const source = {
    'src/layout.tsx': 'export function Layout({ title, children }) {\n  return <div><header>{title}</header><main>{children}</main></div>;\n}\n',
    'src/tabs.tsx': 'export function Tabs({ active, children }) {\n  return <nav data-active={active}>{children}</nav>;\n}\n',
    'src/settings.tsx': "const COPY = { heading: 'Settings' };\nexport function Settings() {\n  return <section><h2>{COPY.heading}</h2></section>;\n}\n",
    'src/page.tsx': [
      "import { Card } from 'ui-kit';",
      "import { Layout } from './layout';",
      "import { Settings } from './settings';",
      "import { Tabs } from './tabs';",
      "const PAGE = { heading: 'Settings' };",
      "const TABS = ['Home', 'Billing'];",
      "const COPY = { title: 'Pricing' };",
      'export function Page() {',
      '  return (',
      '    <Layout title="Settings">',
      '      <h1>{PAGE.heading}</h1>',
      '      <Tabs active="Home">{TABS.map((tab) => <button key={tab}>{tab}</button>)}</Tabs>',
      '      <Card aria-label="Pricing"><h2>{COPY.title}</h2></Card>',
      '      <Settings />',
      '    </Layout>',
      '  );',
      '}',
      '',
    ].join('\n'),
  };
  const index = project(source);
  const at = (file, opening) => stampIn(source, file, opening);
  const layout = [at('src/layout.tsx', '<main>'), at('src/layout.tsx', '<div>'), at('src/page.tsx', '<Layout')];
  const where = (query) => {
    const found = index.resolve(query);
    return [found.confidence, found.source?.file, found.source?.line];
  };
  // The page's heading shows data, inside a layout handed the same words for its own header.
  assert.deepEqual(where({ text: 'Settings', parent: at('src/page.tsx', '<h1>'), callers: layout }), ['traced', 'src/page.tsx', 5]);
  // A tab's label, inside a tab bar told which tab is active: rewriting `active` would leave no tab active.
  const tab = { text: 'Home', parent: at('src/page.tsx', '<button'), callers: [at('src/tabs.tsx', '<nav'), at('src/page.tsx', '<Tabs'), ...layout] };
  assert.deepEqual(where(tab), ['traced', 'src/page.tsx', 6]);
  // A heading inside an installed card whose `aria-label` holds the same words.
  assert.deepEqual(where({ text: 'Pricing', parent: at('src/page.tsx', '<h2>'), callers: [at('src/page.tsx', '<Card'), ...layout] }), ['traced', 'src/page.tsx', 7]);
  // The layout two components up.
  const settings = { text: 'Settings', parent: at('src/settings.tsx', '<h2>'), callers: [at('src/settings.tsx', '<section>'), at('src/page.tsx', '<Settings'), ...layout] };
  assert.deepEqual(where(settings), ['traced', 'src/settings.tsx', 1]);

  // The layout's own header shows its title. A component that takes children is not followed (another copy of it may
  // be among them), so the place is the one the search finds: the only one that holds the words.
  const plain = { 'src/layout.tsx': source['src/layout.tsx'], 'src/page.tsx': 'import { Layout } from \'./layout\';\nexport const Page = () => <Layout title="Account"><h1>Settings</h1></Layout>;\n' };
  const header = project(plain).resolve({ text: 'Account', parent: stampIn(plain, 'src/layout.tsx', '<header>'), callers: [stampIn(plain, 'src/layout.tsx', '<div>'), stampIn(plain, 'src/page.tsx', '<Layout')] });
  assert.deepEqual([header.confidence, header.source.line, header.attribute], ['search', 2, 'title']);
});

test('takes a prop only when it is copy, and nothing else could be the words', () => {
  const page = (body, before = '') => ["import { Banner, Button, Chip, Dialog, Tab, Tabs, Toggle } from 'ui-kit';", "const DATA = { tab: 'Home', label: 'Primary', sale: 'Sale', on: 'On' };", before, 'export function Page({ more }) {', `  return <main>${body}</main>;`, '}', ''].join('\n');
  // The same words in another file, so that a search alone could not tell which place the page shows.
  const other = "export const Other = () => <aside><Button label=\"Save\" /><Dialog title=\"Delete invoice\" /></aside>;\n";
  const ask = (body, text, opening, before) => {
    const source = { 'src/page.tsx': page(body, before), 'src/other.tsx': other };
    // An installed component shows its props in elements no file of the project writes: the page names the component first.
    return project(source).resolve({ text, callers: [stampIn(source, 'src/page.tsx', opening), stampIn(source, 'src/page.tsx', '<main>')] });
  };
  const refused = [
    // A tab bar's `value`, and the label of the tab inside it.
    ['<Tabs value="Home"><Tab label={DATA.tab} /></Tabs>', 'Home', '<Tab '],
    // A prop that is not copy, beside words handed between its tags or in a prop that is.
    ['<Button variant="Primary">{DATA.label}</Button>', 'Primary', '<Button'],
    ['<Toggle value="On" label={DATA.on} />', 'On', '<Toggle'],
    // Copy, beside an expression that may hold the same words.
    ['<Banner title="Sale">{DATA.sale}</Banner>', 'Sale', '<Banner'],
    ['<Banner title="Sale" subtitle={DATA.sale} />', 'Sale', '<Banner'],
    // The same words given twice, and props spread in that may hold them.
    ['<Chip label="New" title="New" />', 'New', '<Chip'],
    ['<Button {...more} label="Save" />', 'Save', '<Button'],
  ];
  for (const [body, text, opening] of refused) {
    const found = ask(body, text, opening);
    assert.notEqual(found.confidence, 'exact', body);
  }
  // A copy prop of an installed component, with elements of its own, a key or a handler beside it: the place,
  // though the project holds the same words elsewhere.
  for (const body of ['<Button key="save" label="Save" onClick={more} />', '<Dialog title="Delete invoice"><p>It cannot be undone.</p></Dialog>']) {
    const text = body.includes('Save') ? 'Save' : 'Delete invoice';
    const found = ask(body, text, body.slice(0, body.indexOf(' ')));
    assert.deepEqual([found.confidence, found.source.file, found.source.line], ['exact', 'src/page.tsx', 5], body);
  }
  // An installed component that puts its props on the element that shows the text: the page names it as the parent.
  const source = { 'src/page.tsx': page('<Button label="Save" />'), 'src/other.tsx': other };
  const own = project(source).resolve({ text: 'Save', parent: stampIn(source, 'src/page.tsx', '<Button'), callers: [stampIn(source, 'src/page.tsx', '<main>')] });
  assert.deepEqual([own.confidence, own.attribute], ['exact', 'label']);
});

test('leaves a prop of a component declared in the project to the tracer', () => {
  const button = (shown) => `export function Button({ ${shown.includes('children') ? 'children, ' : ''}label }) {\n  return <button>${shown}</button>;\n}\n`;
  const page = (file) => `import { Button } from './button';\nexport const ${file} = () => <main><Button label="Save" /></main>;\n`;
  const ask = (shown) => {
    const source = { 'src/button.tsx': button(shown), 'src/page.tsx': page('Page'), 'src/other.tsx': page('Other') };
    return project(source).resolve({ text: 'Save', parent: stampIn(source, 'src/button.tsx', '<button>'), callers: [stampIn(source, 'src/page.tsx', '<Button'), stampIn(source, 'src/page.tsx', '<main>')] });
  };
  // Followed from the button to the label its caller wrote, though another page holds the same words.
  const label = ask('{label}');
  assert.deepEqual([label.confidence, label.source.file, label.source.line], ['traced', 'src/page.tsx', 2]);
  // What is written between the tags may be given anywhere the component is imported: the label is not followed,
  // and the two places that hold the words are the agent's to choose from.
  assert.equal(ask('{children ?? label}').kind, 'ambiguous');
});

test('matchTemplate needs some written words to hold on to', () => {
  assert.equal(matchTemplate(['', ''], 'anything'), null);
  assert.deepEqual(matchTemplate(['Hello ', '!'], 'Hello Sam!'), [
    { text: 'Hello ', fixed: true },
    { text: 'Sam', fixed: false },
    { text: '!', fixed: true },
  ]);
});

test('the project is read ahead of the first question, in turns with other work', async () => {
  const words = (page) => Array.from({ length: 200 }, (_, i) => `<p>Text ${i} of page ${page}</p>`).join('');
  const pages = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`src/Page${i}.tsx`, `export const Page = () => <main>${words(i)}</main>;`]));
  const index = project(pages);
  let done = false;
  const warming = index.warm().then(() => (done = true));
  let turns = 0;
  while (!done) {
    await setImmediate();
    turns++;
  }
  await warming;
  assert.ok(Object.keys(pages).every((file) => index.knows(file)));
  assert.ok(turns > 3, `others had ${turns} turns`);
  // And with the code of the files that use an element.
  [done, turns] = [false, 0];
  index.warm(['main']).then(() => (done = true));
  while (!done) {
    await setImmediate();
    turns++;
  }
  assert.ok(turns > 3, `others had ${turns} turns`);
});
