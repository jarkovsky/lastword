import assert from 'node:assert/strict';
import test from 'node:test';
import { secretLike } from '../dist/hub/secrets.js';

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
