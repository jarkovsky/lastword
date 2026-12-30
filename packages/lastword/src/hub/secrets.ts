/**
 * Files that may hold secrets, by their names in lower case: the one list. No census reads such a file, no record of
 * whole files holds it, and the hub never writes it. `SECRET_NAMES` below says the same to Claude Code: a name that
 * is added here is added there.
 */
const SECRET_LIKE: RegExp[] = [
  // The values of the environment: keys, tokens and database passwords. `.env`, `.env.local`, `.env.production` and
  // the like, and the same under another name, as Docker Compose's `env_file` often has it.
  /^\.env[._-].+/,
  /\.env$/,
  // direnv's file, which exports the same values into the shell.
  /^\.envrc$/,
  // Cloudflare's secrets for a worker in development, which its Vite plugin reads as well.
  /^\.dev\.vars(\..+)?$/,
  // Private keys, and certificates kept with theirs.
  /\.(pem|key|p8|p12|pfx)$/,
  // Java and Android key stores.
  /\.(jks|keystore)$/,
  // SSH keys. The public half, `.pub`, goes with them: it costs nothing.
  /^id_(rsa|dsa|ecdsa|ed25519)/,
  // A token for a package registry.
  /^\.npmrc$/,
  /^\.yarnrc\.yml$/,
  /^\.pypirc$/,
  // Logins for hosts, as git and curl read them.
  /^\.netrc$/,
  /^\.git-credentials$/,
  // Postgres passwords.
  /^\.pgpass$/,
  // Passwords of a web server.
  /^\.htpasswd$/,
  // The values Terraform is run with.
  /\.tfvars(\.json)?$/,
  // The keys of a cloud account, as the AWS tools keep them in `.aws`.
  /^credentials$/,
  // Keys of a Google service account or OAuth client, by their usual names.
  /^credentials\.json$/,
  /(service[-_]?account|firebase-adminsdk).*\.json$/,
];

/** Files of the environment that hold its names, not its values: meant to be committed, and often edited. */
const NOT_SECRET = /^\.env[._-](example|sample|template)$/;

/**
 * The same names as Claude Code's permission rules write them, in the order of the list above. A rule knows no
 * exception, so a file of the environment that holds only its names (`.env.example`) is refused with the rest.
 *
 * A rule that fits the name of a folder closes all that is in it. So no name here may be one that an app gives a
 * folder: `credentials` is refused in an `.aws` folder only, since a page of that name has a folder of it.
 */
const SECRET_NAMES = [
  '.env',
  '.env.*',
  '.env-*',
  '.env_*',
  '*.env',
  '.envrc',
  '.dev.vars',
  '.dev.vars.*',
  ...['pem', 'key', 'p8', 'p12', 'pfx', 'jks', 'keystore'].map((ending) => `*.${ending}`),
  ...['rsa', 'dsa', 'ecdsa', 'ed25519'].map((kind) => `id_${kind}*`),
  '.npmrc',
  '.yarnrc.yml',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  '.pgpass',
  '.htpasswd',
  '*.tfvars',
  '*.tfvars.json',
  '.aws/credentials',
  'credentials.json',
  ...['service-account', 'service_account', 'serviceaccount', 'firebase-adminsdk'].map((part) => `*${part}*.json`),
];

/** Folders of a person's home folder that hold keys and logins, whatever the files in them are called. */
const SECRET_FOLDERS = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.config/gh', '.config/gcloud'];

/**
 * The rules that keep the Claude Code that the hub starts away from files that may hold secrets, in the project and
 * in the person's home folder: it may not read one, find one or search in one, nor write one. In a mode that asks
 * nothing, Claude Code reads any file that the person can read, also outside the project, unless a rule says no.
 */
export function refusedToClaude(): string[] {
  const places = [...SECRET_NAMES.flatMap((name) => [`**/${name}`, `~/**/${name}`]), ...SECRET_FOLDERS.map((folder) => `~/${folder}/**`)];
  return places.flatMap((place) => [`Read(${place})`, `Edit(${place})`]);
}

/** Whether a file may hold secrets, by its name. `file` may be a path, with `/` between its parts. */
export function secretLike(file: string): boolean {
  const name = file.slice(file.lastIndexOf('/') + 1).toLowerCase();
  return !NOT_SECRET.test(name) && SECRET_LIKE.some((names) => names.test(name));
}
