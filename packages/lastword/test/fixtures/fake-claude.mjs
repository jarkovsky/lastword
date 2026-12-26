#!/usr/bin/env node
// A stand-in for Claude Code, so that tests never start the real one. It does what
// the hub's own agent asks of Claude Code: reads the edits from the prompt, makes
// the text changes in the files they name, and prints what it did in the same form.
//
// FAKE_CLAUDE_LOG   a file that gets one JSON line per run: its arguments, its prompt, and the names of the variables
//                   of its environment
// FAKE_CLAUDE_PLAN  a JSON file read at each run: { "mode": "apply" | "hang" | "fail", "delay": ms, "reply": "...",
//                   "changes": [{ "file", "from", "to" }], "writes": [{ "file", "content" }], "sneaks": [{ "file", "from", "to" }] },
//                   where "changes" is what it replaces in the code for a note, "writes" the files it writes whole, and
//                   "sneaks" what changes in the code while it works without a tool call that says so, as when the
//                   person saves a file in their editor meanwhile.
//                   For a note that asks for versions: "versions": [{ "says", "changes" }], one for each version it
//                   builds, and "breakAt" or "hangAt": the version it makes its changes for and then fails or hangs on.
//                   "failBack": true fails to put a version back.
//                   "notes": { "<the words of a note>": { ... } } is what differs from all of this in the run for that note.
//                   "options": [...] are the versions of a text it answers with, in place of its own.
//                   "hangAfter": true makes the changes for a note and then hangs, as an agent that is stopped half way.
//                   "breaksOff": true makes them and then ends with an error, and "gaveUp": "..." makes them and says that
//                   it could not do it, and why.
//                   "stubborn": true does not end when it is asked to while it hangs, but after 15 seconds.
//                   "split": true prints its answer in two pieces that part a character, as a pipe may.
//                   "holds": ms is how long after it read a file it writes it again.
//                   "lingers": ms is how long it goes on after its last change before it answers, as the real one does.
// A note that comes with a clip has the pictures of the clip read first, each with a Read call, as the agent is
// told to, whatever the turn is for; a picture that is not there fails the note.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  process.stdout.write('0.0.0 (stand-in for tests)\n');
  process.exit(0);
}

const argument = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ args, prompt, env: Object.keys(process.env) })}\n`);

let plan = {};
try {
  plan = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_PLAN, 'utf8'));
} catch {
  // No plan: do the work.
}
const data = JSON.parse(prompt.slice(prompt.lastIndexOf('\n{\n') + 1));
Object.assign(plan, plan.notes?.[data.edits?.[0]?.note]);
const delay = plan.delay ?? 0;

if (plan.mode === 'fail') {
  process.stderr.write('Invalid API key · Please run /login\n');
  process.exit(1);
}

if (argument('--output-format') === 'json') {
  // Other wordings for one text.
  await pause(delay);
  const options = plan.options ?? Array.from({ length: data.count }, (_, index) => `${data.instruction ? `${data.instruction}: ` : ''}${data.text}, take ${index + 1}`);
  process.stdout.write(JSON.stringify({ type: 'result', is_error: false, structured_output: { options } }));
  process.exit(0);
}

const session = argument('--resume') ?? 'stand-in-session';
say({ type: 'system', subtype: 'init', session_id: session, model: argument('--model') ?? 'stand-in', tools: (argument('--tools') ?? '').split(',') });
const fileOf = (place) => {
  const file = String(place).replace(/:\d+:\d+$/, '');
  return isAbsolute(file) ? file : join(process.cwd(), file);
};

if (plan.mode === 'hang') {
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'r0', name: 'Read', input: { file_path: join(process.cwd(), 'src/App.tsx') } }] } });
  process.on('SIGTERM', () => plan.stubborn || process.exit(143));
  await pause(plan.stubborn ? 15_000 : 600_000);
}

const results = [];
let step = 0;
const replace = async (file, from, to) => {
  await pause(delay);
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `e${++step}`, name: 'Edit', input: { file_path: file, old_string: from, new_string: to } }] } });
  const code = readFileSync(file, 'utf8');
  // As Claude Code's own tool does, an edit whose old text is not in the file fails and changes nothing.
  if (!code.includes(from)) {
    say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `e${step}`, content: 'String to replace not found in file.', is_error: true }] } });
    return;
  }
  if (plan.holds) await pause(plan.holds);
  writeFileSync(file, code.replace(from, () => to));
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `e${step}`, content: 'changed' }] } });
};
const write = async (file, content) => {
  await pause(delay);
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `w${++step}`, name: 'Write', input: { file_path: file, content } }] } });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `w${step}`, content: 'written' }] } });
};
for (const edit of data.edits) {
  if (edit.clip) {
    // The pictures of a clip are read first, as the agent is told, from the folder it works in.
    const missing = edit.clip.frames.find((frame) => !existsSync(fileOf(frame.file)));
    for (const frame of edit.clip.frames) {
      say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `r${++step}`, name: 'Read', input: { file_path: fileOf(frame.file) } }] } });
      say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `r${step}`, content: 'a picture' }] } });
    }
    if (missing) {
      results.push({ id: edit.id, status: 'failed', note: `A picture of the clip is not there: ${missing.file}` });
      continue;
    }
  }
  const build = edit.versions?.build ?? edit.versions?.use;
  if (build) {
    // One version of a note: its changes, and a line that says what it is.
    const version = plan.versions?.[build - 1] ?? { says: `Version ${build}`, changes: [] };
    for (const change of version.changes ?? []) await replace(fileOf(change.file), change.from, change.to);
    if (edit.versions.build && plan.hangAt === build) {
      process.on('SIGTERM', () => process.exit(143));
      await pause(600_000);
    }
    if (edit.versions.build && plan.breakAt === build) {
      results.push({ id: edit.id, status: 'failed', note: 'It did not hold together.' });
      continue;
    }
    results.push({ id: edit.id, status: 'applied', note: edit.versions.use ? `Built version ${build} for good.` : version.says });
    continue;
  }
  if (edit.versions?.putBack && plan.failBack) {
    say({ type: 'assistant', message: { content: [{ type: 'text', text: 'The file was changed since.' }] } });
    results.push({ id: edit.id, status: 'failed', note: 'The file was changed since.' });
    continue;
  }
  if (edit.undo || edit.versions?.putBack) {
    // A note that was turned down: what was replaced for it is put back, the last replacement first.
    const made = [...(edit.made ?? [])].reverse();
    if (!made.length || made.some((one) => one.replaced === undefined)) {
      results.push({ id: edit.id, status: 'failed', note: 'It is not known what was changed for this.' });
      continue;
    }
    for (const one of made) await replace(fileOf(one.file), one.with, one.replaced);
    results.push({ id: edit.id, status: 'applied', note: 'Put back as it was.' });
    continue;
  }
  if (edit.kind !== 'text') {
    // What a note asks for is more than words: the plan says what the stand-in changes in the code for it.
    for (const change of plan.changes ?? []) await replace(fileOf(change.file), change.from, change.to);
    for (const one of plan.writes ?? []) await write(fileOf(one.file), one.content);
    for (const one of plan.sneaks ?? []) writeFileSync(fileOf(one.file), readFileSync(fileOf(one.file), 'utf8').replace(one.from, () => one.to));
    if (plan.hangAfter) {
      process.on('SIGTERM', () => process.exit(143));
      await pause(600_000);
    }
    if (plan.breaksOff) {
      process.stderr.write('API Error: 529 Overloaded\n');
      process.exit(1);
    }
    if (plan.gaveUp) results.push({ id: edit.id, status: 'failed', note: plan.gaveUp });
    else results.push({ id: edit.id, status: 'applied', note: edit.kind === 'note' ? `Looked at: ${edit.note}` : undefined });
    continue;
  }
  const place = edit.source ?? edit.candidates?.[0] ?? edit.element?.at;
  let file;
  let code;
  try {
    file = fileOf(place);
    code = readFileSync(file, 'utf8');
  } catch {
    results.push({ id: edit.id, status: 'failed', note: 'The file these words are in could not be read.' });
    continue;
  }
  await pause(delay);
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `r${++step}`, name: 'Read', input: { file_path: file } }] } });
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `r${step}`, content: 'read' }] } });
  if (!code.includes(edit.from)) {
    results.push({ id: edit.id, status: 'failed', note: 'Those words are not in the code.' });
    continue;
  }
  await pause(delay);
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `e${step}`, name: 'Edit', input: { file_path: file, old_string: edit.from, new_string: edit.to } }] } });
  writeFileSync(file, code.replace(edit.from, () => edit.to));
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `e${step}`, content: 'changed' }] } });
  results.push({ id: edit.id, status: 'applied' });
}
await pause(delay + (plan.lingers ?? 0));
const answer = Buffer.from(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: step + 1, structured_output: { results, reply: plan.reply } })}\n`);
const cut = plan.split ? answer.findIndex((byte) => byte > 127) + 1 : answer.length;
process.stdout.write(answer.subarray(0, cut));
await pause(plan.split ? 100 : 0);
process.stdout.write(answer.subarray(cut));
