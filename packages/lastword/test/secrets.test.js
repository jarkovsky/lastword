import assert from 'node:assert/strict';
import test from 'node:test';
import { refusedToClaude, secretLike } from '../dist/hub/secrets.js';

// The names of files Last Word keeps no copy of, as it is a list of names: each kind with one it leaves alone.
test('files that may hold secrets are known by name, and their examples are not', () => {
  const secret = [
    '.env', '.env.local', '.env.production.local', 'apps/web/.ENV.Development', 'docker/app.env', '.envrc', '.dev.vars', '.dev.vars.staging',
    'certs/server.pem', 'certs/server.KEY', 'AuthKey_ABC123.p8', 'cert.p12', 'cert.pfx', 'android/app/release.keystore', 'release.jks',
    'id_rsa', 'id_rsa.pub', 'deploy/id_ed25519', 'id_ecdsa_sk', 'id_dsa', '.npmrc', 'packages/ui/.npmrc', '.netrc', '.git-credentials', '.pgpass',
    'credentials.json', 'Credentials.JSON', 'my-project-service-account.json', 'serviceAccountKey.json', 'app-firebase-adminsdk-x1y2z.json',
    '.env-production', '.env_local', '.yarnrc.yml', '.pypirc', '.htpasswd', 'infra/prod.tfvars', 'infra/prod.auto.tfvars.json', '.aws/credentials',
  ];
  const plain = [
    '.env.example', '.env.sample', '.env.template', 'apps/web/.ENV.EXAMPLE', 'src/env.ts', 'src/environment.tsx', 'docs/.envrc.md', 'src/keys.ts',
    'src/keyboard.tsx', 'monkey.png', 'public/id_card.svg', 'src/npmrc.ts', 'package.json', 'credentials.ts', 'src/credentials/form.tsx', 'tsconfig.json',
    '.env-example', '.yarnrc', 'src/yarnrc.yml.ts', 'infra/main.tf', 'src/credentials.tsx', '.envoy.yaml',
  ];
  for (const file of secret) assert.equal(secretLike(file), true, file);
  for (const file of plain) assert.equal(secretLike(file), false, file);
});

// The Claude Code that the hub starts gets the list as rules of its own, which name files in another way. A name
// that is added to the one and not to the other shows here.
test('Claude Code is refused the same files, to read and to write, in the project and in the home folder', () => {
  const rules = refusedToClaude();
  const below = (tool, start) => rules.filter((rule) => rule.startsWith(`${tool}(${start}`)).map((rule) => rule.slice(tool.length + 1 + start.length, -1));
  // A rule is read as a line of a `.gitignore` is: `*` stands for any run of characters of one name, and a rule that
  // fits a folder closes all that is in it.
  const fits = (rule, path) => new RegExp(`(^|/)${rule.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`, 'i').test(path);
  const refuses = (names, file) => {
    const parts = file.split('/');
    return parts.some((_, index) => names.some((rule) => fits(rule, parts.slice(0, index + 1).join('/'))));
  };
  const inProject = below('Read', '**/');
  const secret = [
    '.env', '.env.local', '.env.production.local', 'apps/web/.ENV.Development', 'docker/app.env', '.envrc', '.dev.vars', '.dev.vars.staging',
    'certs/server.pem', 'certs/server.KEY', 'AuthKey_ABC123.p8', 'cert.p12', 'cert.pfx', 'android/app/release.keystore', 'release.jks',
    'id_rsa', 'id_rsa.pub', 'deploy/id_ed25519', 'id_ecdsa_sk', 'id_dsa', '.npmrc', 'packages/ui/.npmrc', '.netrc', '.git-credentials', '.pgpass',
    'credentials.json', 'Credentials.JSON', 'my-project-service-account.json', 'serviceAccountKey.json', 'app-firebase-adminsdk-x1y2z.json',
    '.env-production', '.env_local', '.yarnrc.yml', '.pypirc', '.htpasswd', 'infra/prod.tfvars', 'infra/prod.auto.tfvars.json', '.aws/credentials',
  ];
  const plain = [
    'src/env.ts', 'src/environment.tsx', 'docs/.envrc.md', 'src/keys.ts', 'src/keyboard.tsx', 'monkey.png', 'public/id_card.svg', 'src/npmrc.ts',
    'package.json', 'credentials.ts', 'src/credentials/form.tsx', 'tsconfig.json', '.yarnrc', 'src/yarnrc.yml.ts', 'infra/main.tf', 'src/credentials.tsx',
    '.envoy.yaml', 'vite.config.ts', 'src/App.tsx', 'src/styles.css', 'app/credentials/page.tsx', 'src/keys/list.tsx', 'app/env/page.tsx',
  ];
  for (const file of secret) assert.equal(refuses(inProject, file) && secretLike(file), true, file);
  for (const file of plain) assert.equal(refuses(inProject, file) || secretLike(file), false, file);
  // A rule knows no exception: the files that hold only the names of the environment are refused with it.
  for (const file of ['.env.example', '.env-sample']) assert.equal(refuses(inProject, file) && !secretLike(file), true, file);
  // A file named `credentials` is one the hub never writes. A rule for the name would close a folder of it too.
  assert.equal(secretLike('deploy/credentials') && !refuses(inProject, 'deploy/credentials'), true);

  // The same names anywhere below the home folder, and what is refused to read is refused to write.
  assert.deepEqual(below('Read', '~/**/'), inProject);
  assert.deepEqual(below('Edit', '**/'), inProject);
  assert.deepEqual(below('Edit', '~/'), below('Read', '~/'));
  // Where keys and logins are kept under names of any kind.
  for (const folder of ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.config/gh']) assert.ok(rules.includes(`Read(~/${folder}/**)`), folder);
  assert.equal(rules.length, new Set(rules).size);
});
