import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addToNextConfig, addToViteConfig } from '../dist/setup/config.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

test('adds the plugin to a Vite config', () => {
  const change = addToViteConfig(
    "import react from '@vitejs/plugin-react';\nimport { defineConfig } from 'vite';\n\nexport default defineConfig({\n  plugins: [react()],\n});\n",
  );
  assert.equal(change.status, 'changed');
  assert.equal(
    change.code,
    "import react from '@vitejs/plugin-react';\nimport { defineConfig } from 'vite';\nimport betterEditor from 'better-editor/vite';\n\nexport default defineConfig({\n  plugins: [betterEditor(), react()],\n});\n",
  );
});

test('handles Vite configs without plugins, with a function, and with a type check', () => {
  assert.match(addToViteConfig("export default { server: { port: 3000 } };\n", 'vite.config.js').code, /plugins: \[betterEditor\(\)\],/);
  assert.match(addToViteConfig('export default {};\n', 'vite.config.js').code, /\{ plugins: \[betterEditor\(\)\] \}/);
  assert.match(
    addToViteConfig("import { defineConfig } from 'vite';\nexport default defineConfig(({ mode }) => ({ plugins: [] }));\n").code,
    /plugins: \[betterEditor\(\)\]/,
  );
  assert.match(
    addToViteConfig("import type { UserConfig } from 'vite';\nexport default { plugins: [] } satisfies UserConfig;\n").code,
    /plugins: \[betterEditor\(\)\] \} satisfies UserConfig/,
  );
});

test('writes the change the way the file is written', () => {
  const change = addToViteConfig(
    'import { defineConfig } from "vite"\nimport react from "@vitejs/plugin-react"\n\nexport default defineConfig({\n  plugins: [\n    router({\n      target: "react",\n    }),\n    react(),\n  ],\n})\n',
  );
  assert.equal(
    change.code,
    'import { defineConfig } from "vite"\nimport react from "@vitejs/plugin-react"\nimport betterEditor from "better-editor/vite"\n\nexport default defineConfig({\n  plugins: [\n    betterEditor(),\n    router({\n      target: "react",\n    }),\n    react(),\n  ],\n})\n',
  );
});

test('leaves a Vite config alone when it is already set up or not understood', () => {
  assert.equal(addToViteConfig("import betterEditor from 'better-editor/vite';\nexport default { plugins: [betterEditor()] };\n").status, 'present');
  assert.equal(addToViteConfig('module.exports = { plugins: [] };\n', 'vite.config.js').status, 'unknown');
  assert.equal(addToViteConfig('export default { plugins: plugins() };\n').status, 'unknown');
  assert.equal(addToViteConfig('export default defineConfig(() => { return { plugins: [] }; });\n').status, 'unknown');
  assert.equal(addToViteConfig('export default {{;\n').status, 'unknown');
});

test('wraps a Next.js config', () => {
  const change = addToNextConfig("import type { NextConfig } from 'next';\n\nconst nextConfig: NextConfig = {};\n\nexport default nextConfig;\n");
  assert.equal(
    change.code,
    "import type { NextConfig } from 'next';\nimport { withBetterEditor } from 'better-editor/next';\n\nconst nextConfig: NextConfig = {};\n\nexport default withBetterEditor(nextConfig);\n",
  );
  assert.match(addToNextConfig('export default withMDX({ pageExtensions: ["mdx"] });\n', 'next.config.mjs').code, /export default withBetterEditor\(withMDX\(\{ pageExtensions: \["mdx"\] \}\)\);/);
  assert.match(addToNextConfig('export default { reactStrictMode: true };\n', 'next.config.mjs').code, /export default withBetterEditor\(\{ reactStrictMode: true \}\);/);
  assert.equal(addToNextConfig('module.exports = {};\n', 'next.config.js').status, 'unknown');
  assert.equal(addToNextConfig("import { withBetterEditor } from 'better-editor/next';\nexport default withBetterEditor({});\n").status, 'present');
});

test('setup wires a project in one command, and running it twice changes nothing', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'be-setup-')));
  const app = join(root, 'apps', 'web');
  mkdirSync(join(app, 'node_modules/better-editor/dist'), { recursive: true });
  writeFileSync(join(app, 'node_modules/better-editor/dist/cli.js'), '');
  writeFileSync(join(app, 'vite.config.ts'), "import react from '@vitejs/plugin-react';\nexport default { plugins: [react()] };\n");
  const others = '{\n  "mcpServers": {\n    "other": { "command": "other" }\n  }\n}\n';
  writeFileSync(join(root, '.mcp.json'), others);
  execFileSync('git', ['init', '-q'], { cwd: root });

  // The dev server runs the agent itself, so there is nothing to connect.
  const first = execFileSync(process.execPath, [cli, 'setup'], { cwd: app, encoding: 'utf8' });
  assert.match(first, /Added Better Editor to vite\.config\.ts\./);
  assert.match(first, /The dev server runs Claude Code for you/);
  assert.match(readFileSync(join(app, 'vite.config.ts'), 'utf8'), /plugins: \[betterEditor\(\), react\(\)\]/);
  assert.equal(readFileSync(join(root, '.mcp.json'), 'utf8'), others);
  assert.match(execFileSync(process.execPath, [cli, 'setup'], { cwd: app, encoding: 'utf8' }), /vite\.config\.ts already has Better Editor\./);

  // A session of the person's own is connected when they ask for it.
  const own = execFileSync(process.execPath, [cli, 'setup', '--mcp'], { cwd: app, encoding: 'utf8' });
  assert.match(own, /Wrote \.\.\/\.\.\/\.mcp\.json|Updated \.\.\/\.\.\/\.mcp\.json/);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.mcp.json'), 'utf8')), {
    mcpServers: {
      other: { command: 'other' },
      // Started from the top of the repository, where the agent runs.
      'better-editor': { command: 'node', args: ['./apps/web/node_modules/better-editor/dist/cli.js', 'mcp'] },
    },
  });
  assert.match(execFileSync(process.execPath, [cli, 'setup', '--mcp'], { cwd: app, encoding: 'utf8' }), /already connects your agent\./);
});

test('setup installs nothing by itself, and connects no agent to a package that is not there', () => {
  // Stand-ins for the package managers, first on the PATH: each would write down how it was called.
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'be-setup-bin-')));
  const calls = join(bin, 'calls.txt');
  for (const name of ['npm', 'npx', 'pnpm', 'yarn', 'bun']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${calls}"\n`, { mode: 0o755 });
  }
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const app = realpathSync(mkdtempSync(join(tmpdir(), 'be-setup-bare-')));
  writeFileSync(join(app, 'package.json'), '{"devDependencies":{"vite":"^8.0.0"}}');
  writeFileSync(join(app, 'vite.config.js'), 'export default { plugins: [] };\n');

  const said = execFileSync(process.execPath, [cli, 'setup', '--mcp'], { cwd: app, encoding: 'utf8', env });
  assert.match(said, /Better Editor is not installed in this project yet\./);
  assert.match(said, /1\. Add Better Editor to the dev dependencies of this project, then run this again\./);
  // A bridge fetched by name would run whatever a registry holds under that name.
  assert.match(said, /\.mcp\.json was left alone/);
  assert.equal(existsSync(join(app, '.mcp.json')), false);
  assert.equal(existsSync(calls), false);
});

test('setup gives a Next.js app without a config file one, and nothing else gets one', () => {
  const app = realpathSync(mkdtempSync(join(tmpdir(), 'be-setup-next-')));
  writeFileSync(join(app, 'package.json'), '{"dependencies":{"next":"^16.0.0","react":"^19.0.0"}}');
  const first = execFileSync(process.execPath, [cli, 'setup'], { cwd: app, encoding: 'utf8' });
  assert.match(first, /Created next\.config\.mjs/);
  assert.equal(
    readFileSync(join(app, 'next.config.mjs'), 'utf8'),
    "import { withBetterEditor } from 'better-editor/next';\n\nexport default withBetterEditor({});\n",
  );
  assert.match(execFileSync(process.execPath, [cli, 'setup'], { cwd: app, encoding: 'utf8' }), /next\.config\.mjs already has Better Editor\./);

  const other = realpathSync(mkdtempSync(join(tmpdir(), 'be-setup-other-')));
  writeFileSync(join(other, 'package.json'), '{"dependencies":{"express":"^5.0.0"}}');
  assert.match(execFileSync(process.execPath, [cli, 'setup'], { cwd: other, encoding: 'utf8' }), /No vite\.config or next\.config found/);
  assert.throws(() => readFileSync(join(other, 'next.config.mjs')));
});
