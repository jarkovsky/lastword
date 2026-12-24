/**
 * What a program the dev server starts for the person gets of the dev server's environment: all of it but what makes
 * it part of a Claude Code session. A dev server started from a Claude Code terminal has the variables that session
 * sets for what it runs, and a Claude Code started with them runs as a child of that session, at the effort the session
 * was given (`CLAUDE_EFFORT`) when the person chose none in the page. The hub's agent is a session of its own. What
 * sets Claude Code up for the person, such as `ANTHROPIC_*`, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_USE_BEDROCK` or
 * `CLAUDE_CODE_USE_VERTEX`, stays.
 */
export const SESSION_VARIABLES: readonly string[] = [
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

/** The environment of a program the dev server starts: its own, without the variables of a session it was started in. */
export function ownEnvironment(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...from };
  for (const name of SESSION_VARIABLES) delete env[name];
  return env;
}
