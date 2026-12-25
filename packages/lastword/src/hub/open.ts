import { execFileSync, spawn } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { OpenResult } from '../shared/protocol.js';
import { ownEnvironment } from './environment.js';

/**
 * Opens a place of the project's code in the person's code editor.
 *
 * Only editors with a window are started. One that runs in a terminal would
 * need the terminal the dev server runs in, which is not the hub's to take.
 */

interface Editor {
  name: string;
  /** The command that opens a file, as it is called on the PATH. */
  command: string;
  /** Part of the path of its running process on a Mac. */
  app?: string;
  /** Where its command sits inside the application on a Mac. */
  bundled?: string;
  /** Names its process goes by on Linux. */
  processes?: string[];
  style: 'goto' | 'plain' | 'jetbrains';
}

const jetbrains = (name: string, command: string): Editor => ({
  name,
  command,
  app: `/${name}.app/`,
  bundled: `Contents/MacOS/${command}`,
  processes: [command, `${command}.sh`],
  style: 'jetbrains',
});

/** In the order they are looked for: an editor made for working with agents is more likely the one in use. */
const EDITORS: Editor[] = [
  { name: 'Cursor', command: 'cursor', app: '/Cursor.app/', bundled: 'Contents/Resources/app/bin/cursor', processes: ['cursor'], style: 'goto' },
  { name: 'Windsurf', command: 'windsurf', app: '/Windsurf.app/', bundled: 'Contents/Resources/app/bin/windsurf', processes: ['windsurf'], style: 'goto' },
  { name: 'Zed', command: 'zed', app: '/Zed.app/', bundled: 'Contents/MacOS/cli', processes: ['zed', 'zed-editor'], style: 'plain' },
  { name: 'VS Code', command: 'code', app: '/Visual Studio Code.app/', bundled: 'Contents/Resources/app/bin/code', processes: ['code'], style: 'goto' },
  { name: 'VS Code Insiders', command: 'code-insiders', app: '/Visual Studio Code - Insiders.app/', bundled: 'Contents/Resources/app/bin/code', processes: ['code-insiders'], style: 'goto' },
  { name: 'VSCodium', command: 'codium', app: '/VSCodium.app/', bundled: 'Contents/Resources/app/bin/codium', processes: ['codium'], style: 'goto' },
  { name: 'Sublime Text', command: 'subl', app: '/Sublime Text.app/', bundled: 'Contents/SharedSupport/bin/subl', processes: ['sublime_text'], style: 'plain' },
  jetbrains('WebStorm', 'webstorm'),
  jetbrains('IntelliJ IDEA', 'idea'),
  jetbrains('PhpStorm', 'phpstorm'),
  jetbrains('PyCharm', 'pycharm'),
  jetbrains('RubyMine', 'rubymine'),
  jetbrains('GoLand', 'goland'),
  jetbrains('Rider', 'rider'),
];

const TERMINAL_EDITORS = new Set(['vi', 'vim', 'nvim', 'emacs', 'nano', 'hx', 'helix', 'micro', 'kak', 'pico', 'ed']);

interface Choice {
  name: string;
  command: string;
  style: Editor['style'];
}

const plainName = (command: string): string => basename(command).replace(/\.(cmd|exe|bat|sh)$/i, '').toLowerCase();

function onPath(command: string): string | null {
  const extensions = process.platform === 'win32' ? ['.cmd', '.exe', '.bat', ''] : [''];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const extension of extensions) {
      const file = join(dir, command + extension);
      try {
        if (statSync(file).isFile()) return file;
      } catch {
        // Not in this folder.
      }
    }
  }
  return null;
}

/** The command a person named, by an option or in the environment, without its arguments. Its path may hold spaces. */
function named(command: string): Choice | null {
  const words = command.trim().split(' ');
  const paths = words.map((_, index) => words.slice(0, words.length - index).join(' '));
  const first = paths.find((path) => statSync(path, { throwIfNoEntry: false })?.isFile()) ?? words[0];
  if (!first || TERMINAL_EDITORS.has(plainName(first))) return null;
  const known = EDITORS.find((editor) => editor.command === plainName(first));
  return { name: known?.name ?? basename(first), command: first, style: known?.style ?? 'plain' };
}

function running(): string[] {
  if (process.platform === 'win32') return [];
  try {
    return execFileSync('ps', ['x', '-o', 'comm='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).split('\n');
  } catch {
    return [];
  }
}

/** Editors that could open the file, best guess first. */
function choices(preferred?: string): Choice[] {
  const found: Choice[] = [];
  const add = (choice: Choice | null): void => {
    if (choice && !found.some((other) => other.command === choice.command)) found.push(choice);
  };
  for (const command of [preferred, process.env.LASTWORD_EDITOR, process.env.LAUNCH_EDITOR]) {
    if (command) add(named(command));
  }
  const processes = running();
  for (const editor of EDITORS) {
    if (process.platform === 'darwin' && editor.app) {
      const path = processes.find((line) => line.includes(editor.app as string));
      if (!path) continue;
      // The command inside the application works whether or not the person put it on their PATH.
      const inside = join(path.slice(0, path.indexOf('.app/') + 4), editor.bundled ?? '');
      add({ name: editor.name, command: editor.bundled && existsSync(inside) ? inside : editor.command, style: editor.style });
    } else if (editor.processes?.some((name) => processes.some((line) => basename(line.trim()) === name))) {
      add({ name: editor.name, command: editor.command, style: editor.style });
    }
  }
  // No editor is open: start one that is installed.
  for (const editor of EDITORS) {
    const file = onPath(editor.command);
    if (file) add({ name: editor.name, command: file, style: editor.style });
  }
  for (const command of [process.env.VISUAL, process.env.EDITOR]) {
    if (command) add(named(command));
  }
  return found;
}

function argumentsFor(style: Editor['style'], file: string, line: number, column: number): string[] {
  if (style === 'jetbrains') return ['--line', String(line), '--column', String(column), file];
  if (style === 'goto') return ['-g', `${file}:${line}:${column}`];
  return [`${file}:${line}:${column}`];
}

function start(choice: Choice, args: string[]): Promise<boolean> {
  return new Promise((done) => {
    let settled = false;
    const settle = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      done(ok);
    };
    try {
      const windows = process.platform === 'win32';
      // A command on Windows is often a .cmd file, which only a shell can run.
      if (windows && [choice.command, ...args].some((part) => /["%^&|<>!]/.test(part))) return settle(false);
      const child = windows
        ? spawn(`"${choice.command}" ${args.map((arg) => `"${arg}"`).join(' ')}`, { shell: true, stdio: 'ignore', detached: true, windowsHide: true, env: ownEnvironment() })
        : spawn(choice.command, args, { stdio: 'ignore', detached: true, env: ownEnvironment() });
      child.once('error', () => settle(false));
      child.once('exit', (code) => settle(code === 0));
      // An editor that is still running after a moment has taken the file.
      setTimeout(() => settle(true), 1500).unref();
      child.unref();
    } catch {
      settle(false);
    }
  });
}

/**
 * Opens `file:line:column` of the project. The file must be inside the project
 * folder: the page asks for this, and a page must not be able to open anything else.
 */
export async function openInEditor(root: string, place: string, preferred?: string): Promise<OpenResult> {
  const match = /^(.*?)(?::(\d+))?(?::(\d+))?$/.exec(place.trim());
  const asked = match?.[1] ?? '';
  const line = Math.max(1, Number(match?.[2] ?? 1) || 1);
  const column = Math.max(1, Number(match?.[3] ?? 1) || 1);
  const shown = `${asked}:${line}:${column}`;
  if (!asked) return { opened: false, place: shown, detail: 'No file was named.' };

  let file: string;
  try {
    const base = realpathSync(root);
    file = realpathSync(isAbsolute(asked) ? asked : resolve(root, asked));
    const inside = relative(base, file);
    if (!inside || inside.startsWith(`..${sep}`) || inside === '..' || isAbsolute(inside) || !statSync(file).isFile()) {
      return { opened: false, place: shown, detail: 'That file is not part of this project.' };
    }
  } catch {
    return { opened: false, place: shown, detail: 'That file is no longer there.' };
  }

  const found = choices(preferred);
  for (const choice of found) {
    if (await start(choice, argumentsFor(choice.style, file, line, column))) {
      return { opened: true, place: shown, detail: choice.name };
    }
  }
  return {
    opened: false,
    place: shown,
    detail: found.length
      ? `${found[0].name} did not start.`
      : 'No code editor was found. Name one with the "editor" option of the plugin, or in LASTWORD_EDITOR.',
  };
}
