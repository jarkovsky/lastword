/**
 * Files that may hold secrets, by their names. Last Word keeps no whole copy of one: the census before a run of
 * its own agent does not read it, no record of a run or of a version holds it, and the hub never writes it
 * (`restore.ts`). What an agent replaced in one is kept like any other replacement (`Made`), for the agent that puts
 * it back: a run that changed one is put back by an agent, which can read the file where it is, and a version whose
 * build changed one cannot be tried. This is the one list; a name is matched without regard to case.
 */

const SECRET_LIKE: RegExp[] = [
  // The values of the environment: keys, tokens and database passwords. `.env`, `.env.local`, `.env.production` and
  // the like, and the same under another name, as Docker Compose's `env_file` often has it.
  /^\.env\..+/,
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
  // Logins for hosts, as git and curl read them.
  /^\.netrc$/,
  /^\.git-credentials$/,
  // Postgres passwords.
  /^\.pgpass$/,
  // Keys of a Google service account or OAuth client, by their usual names.
  /^credentials\.json$/,
  /(service[-_]?account|firebase-adminsdk).*\.json$/,
];

/** Files of the environment that hold its names, not its values: meant to be committed, and often edited. */
const NOT_SECRET = /^\.env\.(example|sample|template)$/;

/** Whether a file may hold secrets, by its name. `file` may be a path, with `/` between its parts. */
export function secretLike(file: string): boolean {
  const name = file.slice(file.lastIndexOf('/') + 1).toLowerCase();
  return !NOT_SECRET.test(name) && SECRET_LIKE.some((names) => names.test(name));
}
