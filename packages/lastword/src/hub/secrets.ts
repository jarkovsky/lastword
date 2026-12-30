/**
 * Files that may hold secrets, by their names in lower case: the one list. No census reads such a file, no record of
 * whole files holds it, and the hub never writes it.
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

/** Whether a file may hold secrets, by its name. `file` may be a path, with `/` between its parts. */
export function secretLike(file: string): boolean {
  const name = file.slice(file.lastIndexOf('/') + 1).toLowerCase();
  return !NOT_SECRET.test(name) && SECRET_LIKE.some((names) => names.test(name));
}
