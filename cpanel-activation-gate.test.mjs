// Activation gate tests: no network, no real token, no secrets in output.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runActivationGate, parseEnvFile, assertSecretPathSafe, summarize, defaultSecretPath } from './cpanel-activation-gate.mjs';

const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123456789';

function secretsDir() {
  const dir = mkdtempSync(join(tmpdir(), 'celms-secret-'));
  return { dir, file: join(dir, 'celms-cpanel.env'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function okFetch(calls = []) {
  return async (url) => {
    calls.push(url.pathname + url.search);
    if (url.pathname.endsWith('/DomainInfo/list_domains')) {
      return { ok: true, status: 200, json: async () => ({ status: 1, data: { main_domain: { documentroot: '/home/acct/public_html/app' } } }) };
    }
    return { ok: true, status: 200, json: async () => ({ status: 1, data: { content: Buffer.from('{"name":"celms"}').toString('base64') } }) };
  };
}

test('no token anywhere blocks activation and says why', async () => {
  const gate = await runActivationGate({ env: {}, secretPath: join(tmpdir(), 'definitely-missing-celms.env'), repoRoots: [] });
  assert.equal(gate.verdict, 'BLOCKED');
  assert.match(gate.reasons.join(' '), /belum ada|belum lengkap|Token/i);
});

test('a secret file inside the repository is refused outright', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'celms-repo-'));
  const file = join(dir, '.env.cpanel');
  writeFileSync(file, 'CELMS_CPANEL_TOKEN=x');
  const gate = await runActivationGate({ env: {}, secretPath: file, repoRoots: [dir] });
  assert.equal(gate.verdict, 'BLOCKED');
  assert.match(gate.reasons.join(' '), /repository/i);
  rmSync(dir, { recursive: true, force: true });
});

test('incomplete configuration lists the missing keys by name only', async () => {
  const s = secretsDir();
  writeFileSync(s.file, 'CELMS_CPANEL_HOST=https://cpanel.example.test:2083\n');
  try {
    const gate = await runActivationGate({ env: {}, secretPath: s.file, repoRoots: [] });
    assert.equal(gate.verdict, 'BLOCKED');
    assert.match(gate.reasons.join(' '), /CELMS_CPANEL_USER/);
    assert.match(gate.reasons.join(' '), /CELMS_CPANEL_TOKEN/);
  } finally {
    s.cleanup();
  }
});

test('a rejected token is BLOCKED and the token never appears in the result', async () => {
  const s = secretsDir();
  writeFileSync(s.file, `CELMS_CPANEL_HOST=https://cpanel.example.test:2083\nCELMS_CPANEL_USER=acct\nCELMS_CPANEL_TOKEN=${TOKEN}\n`);
  try {
    const gate = await runActivationGate({
      env: {}, secretPath: s.file, repoRoots: [],
      fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ status: 0, errors: ['bad token'] }) }),
    });
    assert.equal(gate.verdict, 'BLOCKED');
    assert.match(gate.reasons.join(' '), /401|403|ditawarkan|ditolak/i);
    assert.equal(JSON.stringify(gate).includes(TOKEN), false);
    assert.equal(summarize(gate, TOKEN).includes(TOKEN), false);
  } finally {
    s.cleanup();
  }
});

test('a working token passes once the founder risk acceptance is recorded', async () => {
  const s = secretsDir();
  writeFileSync(s.file, `CELMS_CPANEL_HOST=https://cpanel.example.test:2083\nCELMS_CPANEL_USER=acct\nCELMS_CPANEL_TOKEN=${TOKEN}\n`);
  const calls = [];
  try {
    const gate = await runActivationGate({ env: {}, secretPath: s.file, repoRoots: [], fetchImpl: okFetch(calls) });
    assert.equal(gate.verdict, 'PASS');
    assert.equal(gate.probes.length, 2);
    assert.equal(gate.probes.every((probe) => probe.ok), true);
    assert.equal(gate.blockAutomaticActivation, false);
    assert.equal(gate.riskAcceptance.recorded, true);
    assert.equal(gate.riskAcceptance.decisionId, 'CELMS-DEV-CENTER-CPANEL-TOKEN-2026-10-31');
    assert.match(gate.risks.join(' '), /account-scoped/);
    assert.equal(JSON.stringify(gate).includes(TOKEN), false);
    // only read endpoints were touched
    assert.equal(calls.every((call) => call.includes('DomainInfo') || call.includes('Fileman/get_file_content')), true);
    assert.equal(calls.some((call) => /delete|remove|write|mkdir|chmod|rename|copy/i.test(call)), false);
  } finally {
    s.cleanup();
  }
});

test('env file parsing strips quotes and ignores comments', () => {
  const parsed = parseEnvFile('# comment\nA=1\nB="two"\nC=\'three\'\ninvalid line\n');
  assert.deepEqual(parsed, { A: '1', B: 'two', C: 'three' });
});

test('secret path outside a repository is accepted when it exists', async () => {
  const s = secretsDir();
  writeFileSync(s.file, 'X=1');
  try {
    const result = await assertSecretPathSafe(s.file, { repoRoots: ['D:/Project/celms-dev-center'] });
    assert.equal(result.ok, true);
  } finally {
    s.cleanup();
  }
});

test('the default secret path lives outside every project directory', () => {
  const target = defaultSecretPath({ LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' });
  assert.equal(target.includes('celms-dev-center'), false);
  assert.match(target, /secrets[\\/]celms-cpanel\.env$/);
});

test('the same valid token is held when no risk acceptance is on record', async () => {
  const s = secretsDir();
  writeFileSync(s.file, `CELMS_CPANEL_HOST=https://cpanel.example.test:2083
CELMS_CPANEL_USER=acct
CELMS_CPANEL_TOKEN=${TOKEN}
`);
  try {
    const gate = await runActivationGate({
      env: {}, secretPath: s.file, repoRoots: [], fetchImpl: okFetch([]),
      approvalPath: join(tmpdir(), 'no-such-celms-approval.json'),
    });
    assert.equal(gate.verdict, 'PARTIAL');
    assert.equal(gate.blockAutomaticActivation, true);
    assert.equal(gate.riskAcceptance.recorded, false);
  } finally {
    s.cleanup();
  }
});

test('an acceptance that does not cover the cPanel token scope is rejected', async () => {
  const s = secretsDir();
  const approval = join(s.dir, 'approval.json');
  writeFileSync(s.file, `CELMS_CPANEL_HOST=https://cpanel.example.test:2083
CELMS_CPANEL_USER=acct
CELMS_CPANEL_TOKEN=${TOKEN}
`);
  writeFileSync(approval, JSON.stringify({ decision_id: 'X', approved_by: 'y', scope: ['something-else'], risk_accepted: { account_scoped_token: true, no_granular_read_only_scope: true } }));
  try {
    const gate = await runActivationGate({ env: {}, secretPath: s.file, repoRoots: [], fetchImpl: okFetch([]), approvalPath: approval });
    assert.equal(gate.verdict, 'PARTIAL');
    assert.equal(gate.blockAutomaticActivation, true);
  } finally {
    s.cleanup();
  }
});
