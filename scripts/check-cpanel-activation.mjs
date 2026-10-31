#!/usr/bin/env node
// CLI: audit the cPanel collector configuration and decide the activation gate.
//
// Safe by design: prints verdict, probe status, and risks. Never prints the token, the user's
// password, or file contents. Exit code 0 = PASS, 2 = PARTIAL (needs founder decision), 1 = BLOCKED.

import { runActivationGate, summarize, defaultSecretPath } from '../cpanel-activation-gate.mjs';

const args = new Set(process.argv.slice(2));
const json = args.has('--json');
const noProbes = args.has('--offline');

const gate = await runActivationGate({
  env: process.env,
  secretPath: process.env.CELMS_CPANEL_ENV_FILE || defaultSecretPath(process.env),
  repoRoots: [process.cwd()],
  probes: !noProbes,
});

if (json) {
  process.stdout.write(`${JSON.stringify(gate, null, 2)}\n`);
} else {
  console.log(summarize(gate, process.env.CELMS_CPANEL_TOKEN));
  if (gate.risks.length) console.log(`risks:\n- ${gate.risks.join('\n- ')}`);
  if (gate.blockAutomaticActivation || gate.verdict !== 'PASS') console.log('activation: scheduler 5 menit DITAHAN — persetujuan risiko belum tercatat atau probe gagal.');
  else console.log('activation: gate terbuka, scheduler 5 menit boleh berjalan.');
}

process.exit(gate.verdict === 'PASS' ? 0 : gate.verdict === 'PARTIAL' ? 2 : 1);
