// cPanel activation gate for Release Monitor v1.1.
//
// Purpose: decide whether the existing cPanel API token may power the 5-minute live collector,
// WITHOUT ever printing, logging, or committing the token.
//
// The token is read from a local secret file outside the repository (default:
// %LOCALAPPDATA%\hermes\secrets\celms-cpanel.env). Chat is never a token channel.
//
// Two checks happen here:
//   1. mechanical  — token present, host reachable, UAPI accepts it (read-only calls only)
//   2. privilege   — cPanel API tokens are account-scoped: they are not read-only by construction.
//                    The gate reports that risk explicitly instead of assuming "collector only reads".
//
// Read-only probes used: DomainInfo::list_domains, Fileman::get_file_content.
// No write endpoint is ever called.

import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export const SECRET_ENV_KEYS = ['CELMS_CPANEL_HOST', 'CELMS_CPANEL_USER', 'CELMS_CPANEL_TOKEN', 'CELMS_CPANEL_APP_ROOT'];

export const DEFAULT_APPROVAL_PATH = 'docs/approvals/cpanel-token-risk.json';

/** Loads the founder risk acceptance that allows an account-scoped cPanel token. */
export async function loadRiskAcceptance(approvalPath = DEFAULT_APPROVAL_PATH) {
  try {
    const raw = await readFile(approvalPath, 'utf8');
    const approval = JSON.parse(raw);
    const scopeOk = Array.isArray(approval.scope) && approval.scope.includes('cpanel-api-token');
    const riskOk = approval.risk_accepted?.account_scoped_token === true
      && approval.risk_accepted?.no_granular_read_only_scope === true;
    if (!approval.decision_id || !approval.approved_by || !scopeOk || !riskOk) {
      return { ok: false, reason: 'risk_acceptance_incomplete', approval: null };
    }
    return { ok: true, approval };
  } catch {
    return { ok: false, reason: 'risk_acceptance_missing', approval: null };
  }
}

export function defaultSecretPath(env = process.env) {
  const base = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'hermes', 'secrets', 'celms-cpanel.env');
}

/** Minimal .env reader: KEY=VALUE, ignores comments, never logs values. */
export function parseEnvFile(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function redactToken(value, token) {
  let text = String(value ?? '');
  if (token) text = text.split(token).join('[REDACTED]');
  return text.replace(/\b[A-Z0-9]{32,}\b/g, '[REDACTED]').slice(0, 400);
}

/** Refuses secret material that lives inside a Git working tree. */
export async function assertSecretPathSafe(secretPath, { repoRoots = [] } = {}) {
  const resolved = path.resolve(secretPath);
  for (const repo of repoRoots) {
    const repoResolved = path.resolve(repo);
    if (resolved === repoResolved || resolved.startsWith(`${repoResolved}${path.sep}`)) {
      return { ok: false, reason: 'secret_file_inside_repository', detail: `${resolved} berada di dalam repository; pindahkan ke direktori rahasia lokal.` };
    }
  }
  try {
    const info = await stat(resolved);
    if (!info.isFile()) return { ok: false, reason: 'secret_path_not_file', detail: 'Path rahasia bukan berkas.' };
  } catch {
    return { ok: false, reason: 'secret_file_missing', detail: `Berkas rahasia belum ada di ${resolved}.` };
  }
  return { ok: true, path: resolved };
}

async function uapi({ host, user, token, endpoint, params = {}, fetchImpl, timeoutMs = 8000 }) {
  const url = new URL(`/execute/${endpoint}`, host);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { Authorization: `cpanel ${user}:${token}`, Accept: 'application/json', 'User-Agent': 'CELMS-Activation-Gate/1.0' },
      signal: controller.signal,
    });
    let body = null;
    try { body = await response.json(); } catch {}
    return { httpStatus: response.status, ok: response.ok, uapiStatus: body?.status ?? null, data: body?.data ?? null, errors: body?.errors ?? null };
  } catch (error) {
    return { httpStatus: null, ok: false, uapiStatus: null, data: null, errors: [error?.name === 'AbortError' ? 'timeout' : 'network'] };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs the gate. Returns a verdict object that never contains the token.
 *
 * @returns {Promise<{verdict:'PASS'|'PARTIAL'|'BLOCKED', reasons:string[], probes:object[], risks:string[]}>}
 */
export async function runActivationGate({
  env = {},
  secretPath = defaultSecretPath(env),
  repoRoots = [],
  fetchImpl = fetch,
  probes = true,
  approvalPath = DEFAULT_APPROVAL_PATH,
} = {}) {
  const reasons = [];
  const risks = [];
  const probeResults = [];

  // Token may come from the secret file or from an already-exported process env.
  let values = {
    host: env.CELMS_CPANEL_HOST || '',
    user: env.CELMS_CPANEL_USER || '',
    token: env.CELMS_CPANEL_TOKEN || '',
    appRoot: env.CELMS_CPANEL_APP_ROOT || '',
  };
  let source = 'process-env';

  if (!values.token) {
    const safe = await assertSecretPathSafe(secretPath, { repoRoots });
    if (!safe.ok) {
      return {
        verdict: 'BLOCKED',
        source: 'none',
        secretPath,
        reasons: [safe.detail],
        probes: [],
        risks: ['Token tidak tersedia sehingga compatibility dan privilege tidak dapat dinilai.'],
      };
    }
    const parsed = parseEnvFile(await readFile(safe.path, 'utf8'));
    values = {
      host: values.host || parsed.CELMS_CPANEL_HOST || '',
      user: values.user || parsed.CELMS_CPANEL_USER || '',
      token: parsed.CELMS_CPANEL_TOKEN || '',
      appRoot: values.appRoot || parsed.CELMS_CPANEL_APP_ROOT || '',
    };
    source = safe.path;
  }

  const missing = [];
  if (!values.host) missing.push('CELMS_CPANEL_HOST');
  if (!values.user) missing.push('CELMS_CPANEL_USER');
  if (!values.token) missing.push('CELMS_CPANEL_TOKEN');
  if (missing.length) {
    return {
      verdict: 'BLOCKED',
      blockAutomaticActivation: true,
      source,
      secretPath,
      reasons: [`Konfigurasi belum lengkap: ${missing.join(', ')} tidak diisi.`],
      probes: [],
      risks: ['Aktivasi otomatis tidak boleh dinyalakan tanpa token; mode manual tetap berjalan.'],
    };
  }

  let host;
  try {
    host = new URL(values.host).origin;
  } catch {
    return { verdict: 'BLOCKED', blockAutomaticActivation: true, source, secretPath, reasons: ['CELMS_CPANEL_HOST bukan URL yang sah.'], probes: [], risks: [] };
  }

  if (probes) {
    const domainInfo = await uapi({ host, user: values.user, token: values.token, endpoint: 'DomainInfo/list_domains', fetchImpl });
    probeResults.push({
      probe: 'DomainInfo::list_domains',
      httpStatus: domainInfo.httpStatus,
      uapiStatus: domainInfo.uapiStatus,
      ok: domainInfo.httpStatus === 200 && domainInfo.uapiStatus === 1,
      detail: domainInfo.httpStatus === 401 || domainInfo.httpStatus === 403 ? 'token ditolak' : null,
    });

    if (probeResults[0].ok) {
      const fileman = await uapi({
        host, user: values.user, token: values.token, endpoint: 'Fileman/get_file_content',
        params: { dir: values.appRoot || domainInfo.data?.main_domain?.documentroot || '', file: 'composer.json' },
        fetchImpl,
      });
      probeResults.push({
        probe: 'Fileman::get_file_content(composer.json)',
        httpStatus: fileman.httpStatus,
        uapiStatus: fileman.uapiStatus,
        ok: fileman.httpStatus === 200 && fileman.uapiStatus === 1 && typeof fileman.data?.content === 'string',
        detail: fileman.httpStatus === 401 || fileman.httpStatus === 403 ? 'token tidak berhak membaca berkas' : null,
      });
    }
  }

  const failed = probeResults.filter((probe) => !probe.ok);
  if (failed.length) {
    const denied = failed.some((probe) => probe.httpStatus === 401 || probe.httpStatus === 403);
    return {
      verdict: 'BLOCKED',
      blockAutomaticActivation: true,
      source,
      secretPath,
      reasons: [denied ? 'cPanel menolak token (401/403). Token bukan API token UAPI yang sah, atau sudah dicabut.' : 'Probe read-only gagal; token belum dapat dipakai.'],
      probes: probeResults,
      risks: [],
    };
  }

  // Privilege reality: cPanel API tokens act as the account, not as a scoped read-only key.
  const accountScopedRisk = 'cPanel API token bersifat account-scoped: token ini juga dapat dipakai untuk operasi tulis oleh siapa pun yang memegangnya. Collector hanya memanggil endpoint baca, tetapi tokennya sendiri tidak read-only.';
  const acceptance = await loadRiskAcceptance(approvalPath);

  if (!acceptance.ok) {
    return {
      verdict: 'PARTIAL',
      source,
      secretPath,
      reasons: [
        'Token valid dan probe read-only berhasil (DomainInfo + Fileman).',
        'Persetujuan risiko founder belum tercatat, sehingga token account-scoped belum boleh mengaktifkan scheduler otomatis.',
      ],
      probes: probeResults,
      risks: [accountScopedRisk],
      riskAcceptance: { recorded: false, reason: acceptance.reason },
      blockAutomaticActivation: true,
    };
  }

  return {
    verdict: 'PASS',
    source,
    secretPath,
    reasons: [
      'Token valid: DomainInfo::list_domains dan Fileman::get_file_content berhasil (read-only).',
      `Risiko account-scoped diterima founder secara eksplisit melalui ${acceptance.approval.decision_id}.`,
    ],
    probes: probeResults,
    risks: [
      accountScopedRisk,
      'Simpan token hanya di secret file lokal dengan izin ketat; rotasi/cabut bila pernah terekspos.',
    ],
    riskAcceptance: {
      recorded: true,
      decisionId: acceptance.approval.decision_id,
      decidedAt: acceptance.approval.decided_at,
      approvedBy: acceptance.approval.approved_by,
      mitigations: acceptance.approval.mitigations?.length ?? 0,
    },
    blockAutomaticActivation: false,
  };
}

/** Human summary that is safe to paste into a report: no secret material. */
export function summarize(gate, token) {
  const lines = [
    `verdict: ${gate.verdict}`,
    `source: ${gate.source}`,
    `probes: ${gate.probes.map((probe) => `${probe.probe}=${probe.ok ? 'ok' : 'fail'}(${probe.httpStatus ?? 'n/a'}/uapi=${probe.uapiStatus ?? 'n/a'})`).join(' | ') || 'none'}`,
    `risk acceptance: ${gate.riskAcceptance?.recorded ? `${gate.riskAcceptance.decisionId} (${gate.riskAcceptance.decidedAt})` : `not recorded (${gate.riskAcceptance?.reason ?? 'n/a'})`}`,
    `reasons: ${gate.reasons.map((line) => redactToken(line, token)).join(' ')}`,
  ];
  return lines.join('\n');
}
