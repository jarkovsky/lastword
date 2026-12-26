import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addToNextConfig, addToViteConfig } from '../dist/commands/config.js';
import { folder, writeFiles } from './support.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

test('adds the plugin to a Vite config', () => {
  const change = addToViteConfig(
    "import react from '@vitejs/plugin-react';\nimport { defineConfig } from 'vite';\n\nexport default defineConfig({\n  plugins: [react()],\n});\n",
  );
  assert.equal(change.status, 'changed');
  assert.equal(
    change.code,
    "import react from '@vitejs/plugin-react';\nimport { defineConfig } from 'vite';\nimport lastWord from 'lastword/vite';\n\nexport default defineConfig({\n  plugins: [lastWord(), react()],\n});\n",
  );
});

test('handles Vite configs without plugins, with a function, and with a type check', () => {
  assert.match(addToViteConfig("export default { server: { port: 3000 } };\n", 'vite.config.js').code, /plugins: \[lastWord\(\)\],/);
  assert.match(addToViteConfig('export default {};\n', 'vite.config.js').code, /\{ plugins: \[lastWord\(\)\] \}/);
  assert.match(
    addToViteConfig("import { defineConfig } from 'vite';\nexport default defineConfig(({ mode }) => ({ plugins: [] }));\n").code,
    /plugins: \[lastWord\(\)\]/,
  );
  assert.match(
    addToViteConfig("import type { UserConfig } from 'vite';\nexport default { plugins: [] } satisfies UserConfig;\n").code,
    /plugins: \[lastWord\(\)\] \} satisfies UserConfig/,
  );
});

test('writes the change the way the file is written', () => {
  const change = addToViteConfig(
    'import { defineConfig } from "vite"\nimport react from "@vitejs/plugin-react"\n\nexport default defineConfig({\n  plugins: [\n    router({\n      target: "react",\n    }),\n    react(),\n  ],\n})\n',
  );
  assert.equal(
    change.code,
    'import { defineConfig } from "vite"\nimport react from "@vitejs/plugin-react"\nimport lastWord from "lastword/vite"\n\nexport default defineConfig({\n  plugins: [\n    lastWord(),\n    router({\n      target: "react",\n    }),\n    react(),\n  ],\n})\n',
  );
});

test('leaves a Vite config alone when it is already set up or not understood', () => {
  assert.equal(addToViteConfig("import lastWord from 'lastword/vite';\nexport default { plugins: [lastWord()] };\n").status, 'present');
  assert.equal(addToViteConfig('module.exports = { plugins: [] };\n', 'vite.config.js').status, 'unknown');
  assert.equal(addToViteConfig('export default { plugins: plugins() };\n').status, 'unknown');
  assert.equal(addToViteConfig('export default defineConfig(() => { return { plugins: [] }; });\n').status, 'unknown');
  assert.equal(addToViteConfig('export default {{;\n').status, 'unknown');
});

test('wraps a Next.js config', () => {
  const change = addToNextConfig("import type { NextConfig } from 'next';\n\nconst nextConfig: NextConfig = {};\n\nexport default nextConfig;\n");
  assert.equal(
    change.code,
    "import type { NextConfig } from 'next';\nimport { withLastWord } from 'lastword/next';\n\nconst nextConfig: NextConfig = {};\n\nexport default withLastWord(nextConfig);\n",
  );
  assert.match(addToNextConfig('export default withMDX({ pageExtensions: ["mdx"] });\n', 'next.config.mjs').code, /export default withLastWord\(withMDX\(\{ pageExtensions: \["mdx"\] \}\)\);/);
  assert.match(addToNextConfig('export default { reactStrictMode: true };\n', 'next.config.mjs').code, /export default withLastWord\(\{ reactStrictMode: true \}\);/);
  assert.equal(addToNextConfig('module.exports = {};\n', 'next.config.js').status, 'unknown');
  assert.equal(addToNextConfig("import { withLastWord } from 'lastword/next';\nexport default withLastWord({});\n").status, 'present');
});

test('setup wires a project in one command, and running it twice changes nothing', () => {
  const root = folder('setup');
  const app = join(root, 'apps', 'web');
  mkdirSync(join(app, 'node_modules/lastword/dist'), { recursive: true });
  writeFileSync(join(app, 'node_modules/lastword/dist/cli.js'), '');
  writeFileSync(join(app, 'vite.config.ts'), "import react from '@vitejs/plugin-react';\nexport default { plugins: [react()] };\n");
  const others = '{\n  "mcpServers": {\n    "other": { "command": "other" }\n  }\n}\n';
  writeFileSync(join(root, '.mcp.json'), others);
  execFileSync('git', ['init', '-q'], { cwd: root });

  // The dev server runs the agent itself, so there is nothing to connect.
  const first = execFileSync(process.execPath, [cli, 'setup'], { cwd: app, encoding: 'utf8' });
  assert.match(first, /Added Last Word to vite\.config\.ts\./);
  assert.match(first, /The dev server runs Claude Code for you/);
  assert.match(readFileSync(join(app, 'vite.config.ts'), 'utf8'), /plugins: \[lastWord\(\), react\(\)\]/);
  assert.equal(readFileSync(join(root, '.mcp.json'), 'utf8'), others);
  assert.match(execFileSync(process.execPath, [cli, 'setup'], { cwd: app, encoding: 'utf8' }), /vite\.config\.ts already has Last Word\./);

  // A session of the person's own is connected when they ask for it.
  const own = execFileSync(process.execPath, [cli, 'setup', '--mcp'], { cwd: app, encoding: 'utf8' });
  assert.match(own, /Wrote \.\.\/\.\.\/\.mcp\.json|Updated \.\.\/\.\.\/\.mcp\.json/);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.mcp.json'), 'utf8')), {
    mcpServers: {
      other: { command: 'other' },
      // Started from the top of the repository, where the agent runs.
      'lastword': { command: 'node', args: ['./apps/web/node_modules/lastword/dist/cli.js', 'mcp'] },
    },
  });
  assert.match(execFileSync(process.execPath, [cli, 'setup', '--mcp'], { cwd: app, encoding: 'utf8' }), /already connects your agent\./);
});

test('setup --channel connects an agent that an edit wakes, and says how to start it', () => {
  const app = folder('setup-channel');
  writeFiles(app, { 'node_modules/lastword/dist/cli.js': '', 'vite.config.js': 'export default { plugins: [] };\n' });
  const setup = (...args) => execFileSync(process.execPath, [cli, 'setup', ...args], { cwd: app, encoding: 'utf8' });
  const connected = () => JSON.parse(readFileSync(join(app, '.mcp.json'), 'utf8')).mcpServers.lastword;
  const bridge = ['./node_modules/lastword/dist/cli.js', 'mcp'];

  assert.match(setup('--channel'), /claude --dangerously-load-development-channels server:lastword/);
  assert.deepEqual(connected(), { command: 'node', args: [...bridge, '--channel'] });
  assert.match(setup('--channel'), /already connects your agent\./);

  // Without the channel, the bridge that was connected gives way to one that is asked for work.
  assert.doesNotMatch(setup('--mcp'), /--dangerously-load-development-channels/);
  assert.deepEqual(connected(), { command: 'node', args: bridge });
});

test('setup connects an agent in an .mcp.json that lists no server yet, and leaves one it cannot read alone', () => {
  const app = folder('setup-mcp');
  mkdirSync(join(app, 'node_modules/lastword/dist'), { recursive: true });
  writeFileSync(join(app, 'node_modules/lastword/dist/cli.js'), '');
  writeFileSync(join(app, 'vite.config.js'), 'export default { plugins: [] };\n');
  const file = join(app, '.mcp.json');
  const setup = () => execFileSync(process.execPath, [cli, 'setup', '--mcp'], { cwd: app, encoding: 'utf8' });
  const server = { command: 'node', args: ['./node_modules/lastword/dist/cli.js', 'mcp'] };

  writeFileSync(file, '{ "note": "mine" }');
  assert.match(setup(), /Wrote \.mcp\.json/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { note: 'mine', mcpServers: { lastword: server } });

  for (const broken of ['{ "mcpServers": {', '[]', '{ "mcpServers": [] }']) {
    writeFileSync(file, broken);
    assert.match(setup(), /could not be read as a list of servers, so it was left alone/, broken);
    assert.equal(readFileSync(file, 'utf8'), broken);
  }
});

test('setup adds Last Word to a Next.js app that has a Vite config for its tests', () => {
  const app = folder('setup-both');
  const setup = () => execFileSync(process.execPath, [cli, 'setup'], { cwd: app, encoding: 'utf8' });
  const vite = 'export default { plugins: [] };\n';
  writeFileSync(join(app, 'package.json'), '{"dependencies":{"next":"^16.0.0"},"devDependencies":{"vitest":"^4.0.0"}}');
  writeFileSync(join(app, 'vite.config.js'), vite);
  assert.match(setup(), /Created next\.config\.mjs/);

  // A CommonJS config is the person's to change, with lines that work in one.
  rmSync(join(app, 'next.config.mjs'));
  writeFileSync(join(app, 'next.config.js'), 'module.exports = {};\n');
  assert.match(setup(), /Could not add Last Word to next\.config\.js safely[^]*const \{ withLastWord \} = require\('lastword\/next'\);[^]*module\.exports = withLastWord\(nextConfig\);/);
  assert.equal(readFileSync(join(app, 'vite.config.js'), 'utf8'), vite);
});

test('a command that is not understood changes nothing', () => {
  const app = folder('setup-wrong');
  writeFileSync(join(app, 'vite.config.js'), 'export default { plugins: [] };\n');
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: app, encoding: 'utf8' });
  // `--mcp` is no folder: it was meant as an option.
  for (const args of [['setup', '--root', '--mcp'], ['setup', '--other'], ['other']]) assert.equal(run(...args).status, 1, args.join(' '));
  assert.match(run('setup', '--help').stdout, /^lastword: edit the copy/);
  assert.equal(readFileSync(join(app, 'vite.config.js'), 'utf8'), 'export default { plugins: [] };\n');
});

test('setup installs nothing by itself, and connects no agent to a package that is not there', () => {
  // Stand-ins for the package managers, first on the PATH: each would write down how it was called.
  const bin = folder('setup-bin');
  const calls = join(bin, 'calls.txt');
  for (const name of ['npm', 'npx', 'pnpm', 'yarn', 'bun']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${calls}"\n`, { mode: 0o755 });
  }
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const app = folder('setup-bare');
  writeFileSync(join(app, 'package.json'), '{"devDependencies":{"vite":"^8.0.0"}}');
  writeFileSync(join(app, 'vite.config.js'), 'export default { plugins: [] };\n');

  const said = execFileSync(process.execPath, [cli, 'setup', '--mcp'], { cwd: app, encoding: 'utf8', env });
  assert.match(said, /Last Word is not installed in this project yet\./);
  assert.match(said, /1\. Add Last Word to the dev dependencies of this project, then run this again\./);
  // A bridge fetched by name would run whatever a registry holds under that name.
  assert.match(said, /\.mcp\.json was left alone/);
  assert.equal(existsSync(join(app, '.mcp.json')), false);
  assert.equal(existsSync(calls), false);
});

test('setup gives a Next.js app without a config file one, and nothing else gets one', () => {
  const app = folder('setup-next');
  writeFileSync(join(app, 'package.json'), '{"dependencies":{"next":"^16.0.0","react":"^19.0.0"}}');
  const first = execFileSync(process.execPath, [cli, 'setup'], { cwd: app, encoding: 'utf8' });
  assert.match(first, /Created next\.config\.mjs/);
  assert.equal(
    readFileSync(join(app, 'next.config.mjs'), 'utf8'),
    "import { withLastWord } from 'lastword/next';\n\nexport default withLastWord({});\n",
  );
  assert.match(execFileSync(process.execPath, [cli, 'setup'], { cwd: app, encoding: 'utf8' }), /next\.config\.mjs already has Last Word\./);

  const other = folder('setup-other');
  writeFileSync(join(other, 'package.json'), '{"dependencies":{"express":"^5.0.0"}}');
  assert.match(execFileSync(process.execPath, [cli, 'setup'], { cwd: other, encoding: 'utf8' }), /No vite\.config or next\.config found/);
  assert.throws(() => readFileSync(join(other, 'next.config.mjs')));
});
