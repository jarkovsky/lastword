/**
 * What makes a process part of a Claude Code session. A dev server started in such a session has these, and a Claude
 * Code that inherits them runs as a child of it, at its effort. What sets Claude Code up for the person stays.
 */
const SESSION_VARIABLES: readonly string[] = [
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_PID',
  'AI_AGENT',
  'CLAUDE_EFFORT',
];

/** The environment for a program the dev server starts. */
export function ownEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of SESSION_VARIABLES) delete env[name];
  return env;
}
