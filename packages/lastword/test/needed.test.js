import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leftWanting } from '../dist/hub/needed.js';

/** What stays may need what goes with a note: a name that only the note brought. */

const moments = (file, before, now, then) => ({ file, before, now, then });

test('a change that uses a name only the note brought keeps the note in', () => {
  const page = (imports, body) => `${imports}\nexport const Page = () => <main>${body}</main>;\n`;
  // The import goes with the note, and another change uses it.
  const before = page('', 'Hi');
  const now = page("import { Star } from './Star';", '<Star />Hi<Star />');
  assert.equal(leftWanting([moments('src/Page.tsx', before, now, page('', 'Hi<Star />'))]), 'src/Page.tsx');
  // The nearest case that goes: the only use was the note's own.
  assert.equal(leftWanting([moments('src/Page.tsx', before, page("import { Star } from './Star';", '<Star />Hi!'), page('', 'Hi!'))]), undefined);
  // A name of its own that both brought is not missing, and neither is one the browser gives.
  assert.equal(leftWanting([moments('src/Page.tsx', before, page('const open = true;', 'Hi {String(open)}{window.name}'), page('', 'Hi{window.name}'))]), undefined);
  // A state that is not JavaScript any more is nothing to go back to.
  assert.equal(leftWanting([moments('src/Page.tsx', before, now, page('', 'Hi</b>'))]), 'src/Page.tsx');
});

test('a file that uses what another brought keeps it in, unless it did so before', () => {
  const css = '.card { margin: 0; }\n';
  const more = `${css}.badge { color: var(--accent); }\n:root { --accent: teal; }\n@keyframes pulse { to { opacity: 0; } }\n`;
  const App = (names) => `export const App = () => <p className="${names}" />;\n`;
  const styles = moments('src/styles.css', css, more, css);
  assert.equal(leftWanting([styles, moments('src/App.tsx', App('card'), App('card badge'), App('card badge'))]), 'src/App.tsx');
  for (const line of ['.b { color: var(--accent); }\n', '.b { animation: pulse 1s; }\n']) assert.equal(leftWanting([styles, moments('src/b.css', '', line, line)]), 'src/b.css');
  // It named the class before the note gave it a look: that is how it was.
  assert.equal(leftWanting([styles, moments('src/App.tsx', App('card badge'), App('card badge wide'), App('card badge wide'))]), undefined);
  // Words that only hold the name are others.
  assert.equal(leftWanting([styles, moments('src/App.tsx', App('card'), App('card badge-row'), App('card badge-row'))]), undefined);

  // A file the note made, and what a script exports.
  const made = moments('src/parts/Badge.tsx', null, 'export default () => <b />;\n', null);
  const uses = "import Badge from './parts/Badge';\nexport const App = () => <Badge />;\n";
  assert.equal(leftWanting([made, moments('src/App.tsx', App('card'), uses, uses)]), 'src/App.tsx');
  const list = (names) => `const one = 1;\nconst two = 2;\nexport { ${names} };\n`;
  const reads = "import { second } from './list';\nconsole.log(second);\n";
  assert.equal(leftWanting([moments('src/list.ts', list('one'), list('one, two as second'), list('one')), moments('src/use.ts', '', reads, reads)]), 'src/use.ts');
});

/** A file that only the note changed, and one that was changed since. Gives whether the second needs what the first brought. */
const needs = ([file, before, now], [other, was, is]) => leftWanting([moments(file, before, now, before), moments(other, was, is, is)]) === other;

test('words of a stylesheet that name nothing are no names', () => {
  const css = (line) => `.card { margin: 0; }\n${line}\n`;
  const icon = ["src/Icon.tsx", 'export const Icon = () => <i />;\n', 'export const Icon = () => <svg className="svg star" viewBox="0 0 1 1" />;\n'];
  for (const line of ['.card { background: url(/star.svg); }', '.card { background: url("/star.svg"); }', '/* .star.svg */', '@import "./star.svg.css";']) assert.equal(needs(['src/a.css', css(''), css(line)], icon), false, line);
  // A colour is no element with that id.
  const colour = ['src/B.tsx', 'export const B = () => <b />;\n', "export const B = () => <b style={{ color: '#fff' }} />;\n"];
  assert.equal(needs(['src/a.css', css(''), css('.card { color: #fff; }')], colour), false);
  // A class that has the name of a value.
  assert.equal(needs(['src/a.css', css(''), css('.center { margin: auto; }')], ['src/b.css', '', '.b { text-align: center; }\n']), false);
  assert.equal(needs(['src/a.css', css(''), css('.center { margin: auto; }')], ['src/b.css', '', '.b { @apply center; }\n']), true);
});

test('a word on the page is no use of a class with that name', () => {
  const styles = ['src/a.css', '', '.new { color: red; }\n'];
  const App = (inside, more = '') => `const text = 'Hi';\nexport const App = () => <p title="A">${inside}</p>;\n${more}`;
  assert.equal(needs(styles, ['src/App.tsx', App('Hi'), App('What is new')]), false);
  assert.equal(needs(styles, ['src/App.tsx', App('Hi'), App('Hi').replace('title="A"', 'title="A new one"')]), false);
  assert.equal(needs(styles, ['src/App.tsx', App('Hi'), App('Hi', '// a new line\n')]), false);
  assert.equal(needs(styles, ['src/about.md', '# Hi\n', '# What is new\n']), false);
  for (const use of ['<b className="big new" />', '<b className={`big ${open ? "new" : ""}`} />', '<b className={clsx({ new: open })} />']) assert.equal(needs(styles, ['src/App.tsx', App('Hi'), App(use)]), true, use);
  assert.equal(needs(styles, ['src/about.md', '# Hi\n', '# Hi\n\n<b class="new">!</b>\n']), true);
  assert.equal(needs(['src/a.module.css', '', '.new { color: red; }\n'], ['src/App.tsx', App('Hi'), App('<b className={styles.new} />')]), true);
});

test('what an object, a component, a type or a file of texts holds is looked for where it is read', () => {
  const site = (more) => `export const site = { title: 'Hi', hero: { lead: 'Read on' }${more} };\n`;
  const page = (inside) => ['src/Page.tsx', '', `import { site } from './site';\nexport const Page = () => <p>${inside}</p>;\n`];
  const more = ['src/site.ts', site(''), site(", subtitle: 'There'")];
  for (const use of ['{site.subtitle}', "{site['subtitle']}", '{(({ subtitle }) => subtitle)(site)}']) assert.equal(needs(more, page(use)), true, use);
  assert.equal(needs(more, page('{site.title}')), false);
  // It has the name elsewhere, but not there.
  assert.equal(needs(['src/site.ts', site(''), site('').replace("lead: 'Read on'", "lead: 'Read on', title: 'There'")], page('{site.hero.title}')), true);
  assert.equal(needs(['src/en.json', '{ "hero": { "lead": "Hi" } }', '{ "hero": { "lead": "Hi", "more": "There" } }'], page("{t('hero.more')}")), true);

  const card = (props, type) => `type Props = { title: string${type} };\nexport const Card = ({ title${props} }: Props) => <b>{title}</b>;\n`;
  const tone = ['src/Card.tsx', card('', ''), card(', tone', '')];
  assert.equal(needs(tone, page('<Card title="A" tone="dark" />')), true);
  assert.equal(needs(tone, page('<Badge tone="dark" />')), false);
  assert.equal(needs(['src/Card.tsx', card('', ''), card('', '; tone?: string')], page('<Card title="A" tone="dark" />')), true);
  // A component that goes whole is missed by its own name, not by those of what it took.
  assert.equal(needs(['src/Badge.tsx', null, 'export const Badge = ({ title }) => <b>{title}</b>;\n'], page('<Card title="A" />')), false);

  // A type that the file itself uses is no name in code that runs.
  const typed = (type, use) => `${type}export const App = () => null;\n${use}`;
  const [before, uses] = [typed('', ''), "const one: Tone = 'dark';\n"];
  const now = typed("type Tone = 'dark';\n", uses);
  assert.equal(leftWanting([moments('src/App.tsx', before, now, typed('', uses))]), 'src/App.tsx');
});

test("'use client' is needed by a handler or a hook that was added since", () => {
  const App = (first, inside, attribute = '') => `${first}export function App() {\n  ${inside}\n  return <p${attribute}>Hi</p>;\n}\n`;
  const client = (inside, attribute) => leftWanting([moments('app/App.tsx', App('', ''), App("'use client';\n", inside, attribute), App('', inside, attribute))]);
  assert.equal(client('', ' onClick={() => 1}'), 'app/App.tsx');
  assert.equal(client('const [open] = React.useState(false);', ''), 'app/App.tsx');
  assert.equal(client('const one = 1;', ' title="A"'), undefined);
});

test('a colour that Tailwind makes a class of, a package, and a file that is imported', () => {
  const App = (names) => ['src/App.tsx', '', `export const App = () => <p className="${names}" />;\n`];
  const theme = ['src/a.css', '@theme { --font-body: serif; }\n', '@theme { --font-body: serif; --color-brand-500: teal; }\n'];
  assert.equal(needs(theme, App('hover:text-brand-500/50')), true);
  assert.equal(needs(theme, App('text-other-500')), false);
  const scss = ['src/a.scss', '.card { margin: 0; }\n', '.card { margin: 0;\n  // .loud\n  &__title { margin: 0; } }\n'];
  assert.deepEqual([needs(scss, App('card__title')), needs(scss, App('loud'))], [true, false]);
  const json = (more) => JSON.stringify({ dependencies: { react: '1', ...more } });
  assert.equal(needs(['package.json', json({}), json({ 'next-themes': '1' })], ['src/App.tsx', '', "import { useTheme } from 'next-themes';\n"]), true);
  for (const use of ["import './badge.css';\n", "const Badge = lazy(() => import('@/parts/badge'));\n", "export * from './parts/badge';\n"]) {
    assert.equal(needs([`src/parts/badge${use.includes('css') ? '.css' : '/index.tsx'}`, null, '\n'], ['src/App.tsx', '', use]), true, use);
  }
});

test('a file that nobody told of is looked at only when a name goes, and any use in it counts', () => {
  const [css, more] = ['.card { margin: 0; }\n', '.card { margin: 0; }\n.badge { margin: 0; }\n'];
  const text = '<b class="badge">Hi</b>\n';
  const touched = () => [moments('index.html', null, text, text)];
  assert.equal(leftWanting([moments('src/a.css', css, more, css)], touched), 'index.html');
  assert.equal(leftWanting([moments('src/a.css', css, css.replace('0', '4px'), css)], () => assert.fail('no name goes')), undefined);
  // What a file brought that does not read as code is not known.
  const broken = moments('src/A.tsx', 'export const A = 1;\n', 'export const A = ;\n', 'export const A = 1;\n');
  assert.equal(leftWanting([broken], touched), 'src/A.tsx');
  assert.equal(leftWanting([broken]), undefined);
});
