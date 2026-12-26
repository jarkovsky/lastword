import { REPORT_DESCRIPTION, VARIATIONS_DESCRIPTION, WAIT_DESCRIPTION } from '../agent/guide.js';

/** A waiting tool call must come back before the agent's app gives up on it or moves it aside (two minutes in Claude Code). */
export const MAX_WAIT_SECONDS = 110;
export const DEFAULT_WAIT_SECONDS = 100;

/** The tools as the bridge lists them. `server.ts` answers them. */
export const TOOLS = [
  {
    name: 'wait_for_edits',
    description: WAIT_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        timeout_seconds: {
          type: 'number',
          description: `How long to wait when nothing is there yet, 0 to ${MAX_WAIT_SECONDS}. Default ${DEFAULT_WAIT_SECONDS}. Use 0 to only check.`,
        },
      },
    },
  },
  {
    name: 'report_edits',
    description: REPORT_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'The id of the edit.' },
              status: { type: 'string', enum: ['applied', 'failed'] },
              note: { type: 'string', description: 'Why it failed, or one sentence the person should know.' },
              versions: {
                type: 'array',
                description: 'Only for a note that asks for versions: the versions, said as changes. No file is changed for them.',
                items: {
                  type: 'object',
                  properties: {
                    says: { type: 'string', description: 'At most eight words that tell what this version is.' },
                    changes: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          file: { type: 'string' },
                          from: { type: 'string', description: 'Text that stands in the file exactly once. Empty for a new file.' },
                          to: { type: 'string' },
                        },
                        required: ['file', 'from', 'to'],
                      },
                    },
                  },
                  required: ['says', 'changes'],
                },
              },
            },
            required: ['id', 'status'],
          },
        },
      },
      required: ['results'],
    },
  },
  {
    name: 'submit_variations',
    description: VARIATIONS_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id of the request.' },
        options: { type: 'array', items: { type: 'string' }, description: 'The wordings, best first.' },
        failed: { type: 'string', description: 'Why no options could be written. Leave out when options are given.' },
      },
      required: ['id'],
    },
  },
];
