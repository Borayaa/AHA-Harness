#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { run } from './main.ts';

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  out: (s) => process.stdout.write(s),
  err: (s) => process.stderr.write(s),
});
