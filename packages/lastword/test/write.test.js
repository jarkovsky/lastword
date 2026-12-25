import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeSource } from '../dist/core/analyze.js';
import { analyzeMarkdown } from '../dist/core/markdown.js';
import { rewriteText } from '../dist/core/write.js';

const flat = (text) => text.replace(/\s+/g, ' ').trim();
const literals = (code, file) => (/\.mdx?$/.test(file) ? analyzeMarkdown(code, file) : analyzeSource(code, file)).literals;

/** Where a text is written in a file. There must be exactly one such place. */
const place = (code, file, text) => {
  const found = literals(code, file).filter((literal) => flat(literal.value) === flat(text));
  assert.equal(found.length, 1, `one place for "${text}"`);
  return found[0].range;
};
const change = (code, file, before, after, guessed = false) => rewriteText(code, file, place(code, file, before), before, after, guessed);
/** The changed file, after checking that it reads `after` where it read `before`. */
const changed = (code, file, before, after, guessed = false) => {
  const result = change(code, file, before, after, guessed);
  assert.equal(result.ok, true, result.why);
  assert.ok(
    literals(result.code, file).some((literal) => literal.value.replace(/[ \t\r\n]+/g, ' ').trim() === after.replace(/[ \t\r\n]+/g, ' ').trim()),
    `the file reads "${after}"`,
  );
  return result.code;
};
const refused = (code, file, before, after, guessed = false) => {
  const result = change(code, file, before, after, guessed);
  assert.equal(result.ok, false, 'the change is turned down');
  return result.why;
};

// ---- Text between tags ----

test('text between tags is replaced, and nothing around it', () => {
  const code = 'export const A = () => <h1 className="big">Old words</h1>;\n';
  assert.equal(changed(code, 'a.tsx', 'Old words', 'New words'), 'export const A = () => <h1 className="big">New words</h1>;\n');
});

test('text over several lines keeps its lines and its indentation when there are words enough', () => {
  const code = ['<p>', '  One two three', '  four five six', '</p>', ''].join('\n');
  const next = changed(code, 'a.jsx', 'One two three four five six', 'Seven eight nine ten eleven twelve');
  assert.equal(next.split('\n').length, code.split('\n').length);
  assert.match(next, /^<p>\n  Seven eight/);
  assert.match(next, /\n  \S.*twelve\n<\/p>\n$/);
});

test('a file with Windows line ends keeps them', () => {
  const code = ['<p>', '  One two three', '  four five six', '</p>', ''].join('\r\n');
  const next = changed(code, 'a.jsx', 'One two three four five six', 'Seven eight nine ten eleven twelve');
  assert.equal(next.split('\r\n').length, code.split('\r\n').length);
  assert.doesNotMatch(next, /[^\r]\n/, 'no line ends on a bare newline');
  assert.match(next, /^<p>\r\n  Seven eight/);
});

test('text over several lines goes on one line when the new text is shorter than that', () => {
  const code = ['<p>', '  One two three', '  four five six', '</p>', ''].join('\n');
  assert.equal(changed(code, 'a.jsx', 'One two three four five six', 'Short'), '<p>\n  Short\n</p>\n');
});

test('a space that separates the text from what follows it stays', () => {
  const code = 'const a = <p>Hello <b>big</b> world</p>;';
  assert.equal(changed(code, 'a.tsx', 'Hello ', 'Hi there '), 'const a = <p>Hi there <b>big</b> world</p>;');
  assert.equal(changed(code, 'a.tsx', ' world', ' planet'), 'const a = <p>Hello <b>big</b> planet</p>;');
});

test('what JSX would read as code is written so that it is text', () => {
  const code = 'const a = <p>Plain</p>;';
  const next = changed(code, 'a.tsx', 'Plain', 'Use {curly} and <b> & more &amp; so on');
  assert.ok(!/<p>[^<]*\{/.test(next), 'no brace is left open');
  // Read back, it is what was typed, character for character.
  assert.equal(analyzeSource(next, 'a.tsx').literals[0].value, 'Use {curly} and <b> & more &amp; so on');
});

test('a character the text wrote as an entity is written as one again', () => {
  const code = 'const a = <p>Fish &amp; chips&nbsp;now</p>;';
  assert.equal(changed(code, 'a.tsx', 'Fish & chips\u00a0now', 'Fish & chips\u00a0later'), 'const a = <p>Fish &amp; chips&nbsp;later</p>;');
  // As `react/no-unescaped-entities` asks for it, by name or by number, in a text and in an attribute.
  assert.equal(changed('const a = <p>Don&apos;t wait</p>;', 'a.tsx', "Don't wait", "Don't you dare, it's 5 > 4"), 'const a = <p>Don&apos;t you dare, it&apos;s 5 &gt; 4</p>;');
  assert.equal(changed('const a = <p>\n  He said &#8220;hi&rdquo;\n  and left\n</p>;', 'a.tsx', 'He said “hi” and left', 'She said “no” and stayed'), 'const a = <p>\n  She said\n  &#8220;no&rdquo; and stayed\n</p>;');
  assert.equal(changed('const a = <Card title="Don&apos;t" />;', 'a.tsx', "Don't", `Don't "ask"`), 'const a = <Card title="Don&apos;t &quot;ask&quot;" />;');
  // A text without them, or with something that only looks like one, gets none.
  assert.equal(changed('const a = <p>Plain &so; so</p>;', 'a.tsx', 'Plain &so; so', "It's & that"), "const a = <p>It's & that</p>;");
});

test('words in any script are counted right', () => {
  const code = 'const a = <p>😀 Žluťoučký kůň</p>;\nconst b = <i>after</i>;';
  assert.equal(changed(code, 'a.tsx', '😀 Žluťoučký kůň', '日本語 😀😀'), 'const a = <p>日本語 😀😀</p>;\nconst b = <i>after</i>;');
});

// ---- Strings ----

test('a string keeps its quotes, and what cannot stand in it is escaped', () => {
  assert.equal(changed("const t = 'Old';", 'a.ts', 'Old', "It's new"), "const t = 'It\\'s new';");
  assert.equal(changed('const t = "Old";', 'a.ts', 'Old', 'Say "hi" \\ bye'), 'const t = "Say \\"hi\\" \\\\ bye";');
  assert.equal(changed('const t = `Old`;', 'a.ts', 'Old', 'Costs ${5} `now`'), 'const t = `Costs \\${5} \\`now\\``;');
});

test('the value of an attribute knows entities, not backslashes', () => {
  const code = 'const a = <Card title="Old title" />;';
  assert.equal(changed(code, 'a.tsx', 'Old title', 'The "new" title'), 'const a = <Card title="The &quot;new&quot; title" />;');
  const single = "const a = <Card title='Old title' />;";
  assert.equal(changed(single, 'a.tsx', 'Old title', "It's new"), "const a = <Card title='It&#39;s new' />;");
});

test('a string found by its words alone is changed only where copy is kept', () => {
  const list = "export const items = ['First thing', 'Second thing'];";
  assert.equal(changed(list, 'a.ts', 'First thing', 'Number one', true), "export const items = ['Number one', 'Second thing'];");
  const object = "export const copy = { title: 'Welcome back' };";
  assert.equal(changed(object, 'a.ts', 'Welcome back', 'Hello again', true), "export const copy = { title: 'Hello again' };");

  // The same words in a comparison, in a call, or as a key are part of the program.
  assert.match(refused("if (state === 'active') run();", 'a.ts', 'active', 'Active now', true), /code, not copy/);
  assert.match(refused("track('Signed up');", 'a.ts', 'Signed up', 'Joined', true), /code, not copy/);
  // Reached through the element that shows it, a string is copy wherever it stands.
  assert.equal(changed("label(cond ? 'Yes' : 'No');", 'a.ts', 'Yes', 'Sure'), "label(cond ? 'Sure' : 'No');");
});

test('a string in a list of objects, where the element that shows it was followed to, keeps everything around it', () => {
  const code = [
    'const pains = [',
    "  { before: 'Manual exports.', after: 'Data that updates automatically.' },",
    "  { before: 'Unsure figures.', after: 'Numbers you can trust.' },",
    '] as const;',
    '',
  ].join('\n');
  // Followed there, the place is known to be copy: it is written as if found in the element itself.
  assert.equal(
    changed(code, 'home-page.tsx', 'Data that updates automatically.', "It's automatic now"),
    code.replace("'Data that updates automatically.'", "'It\\'s automatic now'"),
  );
  // The file moved on since: the words at that place are not the ones the page showed.
  const range = place(code, 'home-page.tsx', 'Numbers you can trust.');
  const moved = code.replace('Numbers you can trust.', 'Figures you can trust.');
  assert.match(rewriteText(moved, 'home-page.tsx', range, 'Numbers you can trust.', 'Figures').why, /no longer/);
});

// ---- When it says no ----

test('nothing is written when the code is not what the page showed', () => {
  const code = 'const a = <h1>Old words</h1>;';
  const range = place(code, 'a.tsx', 'Old words');
  // The file moved on: other words stand there now.
  assert.equal(rewriteText(code, 'a.tsx', range, 'Older words', 'New').ok, false);
  // The place is not a text at all.
  assert.equal(rewriteText(code, 'a.tsx', { start: 0, end: 5 }, 'const', 'let').ok, false);
  assert.equal(rewriteText(code, 'a.tsx', { start: 5, end: 500 }, 'Old words', 'New').ok, false);
  // An emptied text is not a text to place.
  assert.equal(rewriteText(code, 'a.tsx', range, 'Old words', '   ').ok, false);
});

test('a file that does not parse is left alone', () => {
  const code = 'const a = <h1>Old words</h1>;\nconst b = ;';
  const start = code.indexOf('Old words');
  assert.match(rewriteText(code, 'a.tsx', { start, end: start + 9 }, 'Old words', 'New').why, /does not parse/);
});

// ---- Markdown ----

test('a run of words in Markdown is replaced between its marks', () => {
  const code = '# Title\n\nSome **bold** words here.\n';
  assert.equal(changed(code, 'a.md', 'Some ', 'A few '), '# Title\n\nA few **bold** words here.\n');
  assert.equal(changed(code, 'a.md', 'bold', 'strong'), '# Title\n\nSome **strong** words here.\n');
  assert.equal(changed(code, 'a.md', 'Title', 'A better title'), '# A better title\n\nSome **bold** words here.\n');
});

test('marks typed into Markdown are text, in MDX too', () => {
  const code = 'Intro.\n\nPlain words.\n';
  const typed = 'Use *stars*, _lines_, [brackets], <tags>, {braces} and a | bar';
  const next = changed(code, 'a.mdx', 'Plain words.', typed);
  assert.equal(literals(next, 'a.mdx').length, 2, 'still two runs of words');
  assert.ok(next.includes('\\*stars\\*'));
});

test('a paragraph wrapped over lines becomes one line of new words', () => {
  const code = 'First line of it\nand the second.\n\nNext paragraph.\n';
  assert.equal(changed(code, 'a.md', 'First line of it and the second.', 'All new.'), 'All new.\n\nNext paragraph.\n');
});

test('Markdown that would change shape is left to an agent', () => {
  const code = '---\ntitle: Old title\n---\n\nA paragraph.\n\n| Cell one | Cell two |\n| --- | --- |\n';
  assert.equal(changed(code, 'a.md', 'Old title', 'New title'), code.replace('Old title', 'New title'));
  // A colon would end the value in front matter.
  assert.match(refused(code, 'a.md', 'Old title', 'New: title'), /front matter/);
  // Words that would open a list or a quote where they stand.
  assert.match(refused(code, 'a.md', 'A paragraph.', '- a list now'), /block of another kind/);
  assert.match(refused(code, 'a.md', 'A paragraph.', '> quoted'), /block of another kind/);
  // A table cell takes new words, but not a bar: that could make two cells of it.
  assert.ok(changed(code, 'a.md', 'Cell one', 'The first').includes('| The first | Cell two |'));
  assert.match(refused(code, 'a.md', 'Cell one', 'One | 1'), /more than the text/);
});

test('a text the page shows with other typography than the file is left to an agent', () => {
  const code = 'It\'s "quoted" here.\n';
  const range = literals(code, 'a.md')[0].range;
  // The renderer curled the quotes. Written back as shown, the file would change its style.
  assert.match(rewriteText(code, 'a.md', range, 'It’s “quoted” here.', 'It’s “quoted” there.').why, /differently/);
});

test('code in Markdown keeps its own characters', () => {
  const code = 'Run `npm start` now.\n';
  assert.equal(changed(code, 'a.md', 'npm start', 'npm run dev_server'), 'Run `npm run dev_server` now.\n');
});
