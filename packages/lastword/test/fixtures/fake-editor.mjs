#!/usr/bin/env node
// A stand-in for a code editor, so that tests never open the real one.
// It writes what it was asked to open to the file named in FAKE_EDITOR_LOG.
import { appendFileSync } from 'node:fs';

if (process.env.FAKE_EDITOR_LOG) appendFileSync(process.env.FAKE_EDITOR_LOG, `${JSON.stringify(process.argv.slice(2))}\n`);
