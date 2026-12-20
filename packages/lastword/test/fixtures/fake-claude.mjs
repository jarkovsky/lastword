#!/usr/bin/env node
// A stand-in for Claude Code, so that tests never start the real one. It does what
// the hub's own agent asks of Claude Code: reads the edits from the prompt, makes
// the text changes in the files they name, and prints what it did in the same form.
//
// FAKE_CLAUDE_LOG   a file that gets one JSON line per run: its arguments and prompt
// FAKE_CLAUDE_PLAN  a JSON file read at each run: { "mode": "apply" | "hang" | "fail", "delay": ms, "reply": "...",
//                   "changes": [{ "file", "from", "to" }] }, where "changes" is what it replaces in the code for a note
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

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
if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ args, prompt })}\n`);

let plan = {};
try {
  plan = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_PLAN, 'utf8'));
} catch {
  // No plan: do the work.
}
const delay = plan.delay ?? 0;
const data = JSON.parse(prompt.slice(prompt.lastIndexOf('\n{\n') + 1));

if (plan.mode === 'fail') {
  process.stderr.write('Invalid API key · Please run /login\n');
  process.exit(1);
}

if (argument('--output-format') === 'json') {
  // Other wordings for one text.
  await pause(delay);
  const options = Array.from({ length: data.count }, (_, index) => `${data.instruction ? `${data.instruction}: ` : ''}${data.text}, take ${index + 1}`);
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
  process.on('SIGTERM', () => process.exit(143));
  await pause(600_000);
}

const results = [];
let step = 0;
const replace = async (file, from, to) => {
  await pause(delay);
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `e${++step}`, name: 'Edit', input: { file_path: file, old_string: from, new_string: to } }] } });
  writeFileSync(file, readFileSync(file, 'utf8').replace(from, () => to));
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `e${step}`, content: 'changed' }] } });
};
for (const edit of data.edits) {
  if (edit.undo) {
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
    results.push({ id: edit.id, status: 'applied', note: edit.kind === 'note' ? `Looked at: ${edit.note}` : undefined });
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
await pause(delay);
say({ type: 'result', subtype: 'success', is_error: false, num_turns: step + 1, structured_output: { results, reply: plan.reply } });
