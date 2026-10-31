// cPanel read-only collector for Release Monitor.
//
// Uses a cPanel API token (never a browser session, never a password). Every call is a read:
// Fileman::get_file_content for the allowlisted release files, plus DomainInfo for docroot.
// The token is never logged, never returned, and never written to the snapshot.
//
// Status contract:
//   not_configured – no host/user/token; automatic refresh is unavailable, manual snapshot stays
//   auth_failed    – 401/403 from cPanel; token invalid or revoked
//   timeout        – the request exceeded its deadline
//   network        – DNS/TLS/connection failure
//   http_error     – unexpected status
//   present        – a complete snapshot was read

import { createHash } from 'node:crypto';

export const COLLECTOR_FILES = [
  'composer.json',
  'composer.lock',
  'config/version.php',
  'public/index.php',
  'routes/web.php',
];


/**
 * cPanel Fileman mengembalikan isi berkas sebagai teks (bukan base64) untuk berkas teks.
 * Decoder ini memakai teks apa adanya dan hanya men-decode base64 bila isinya memang base64
 * (mis. berkas biner yang di-encode), supaya hash tidak dihitung dari byte yang salah.
 */
export function decodeFileContent(content, { charset = null } = {}) {
  const raw = Buffer.from(content, 'utf8');
  const normalizedCharset = String(charset || '').trim().toLowerCase();
  // Kontrak encoding: isi diperlakukan sebagai teks apa adanya KECUALI cPanel menyatakan
  // payload-nya base64/binary. Teks yang kebetulan tampak base64 tidak boleh di-decode.
  const encoded = normalizedCharset === 'base64' || normalizedCharset === 'binary';
  if (!encoded) return { buffer: raw, encoding: 'utf8', charset: normalizedCharset || null };
  const compact = content.replace(/\s+/g, '');
  if (compact.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    const decoded = Buffer.from(compact, 'base64');
    if (decoded.length && decoded.toString('base64').replace(/=+$/, '') === compact.replace(/=+$/, '')) {
      return { buffer: decoded, encoding: 'base64', charset: normalizedCharset };
    }
  }
  return { buffer: raw, encoding: 'utf8', charset: normalizedCharset };
}

export const DEFAULT_TIMEOUT_MS = 8000;

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/** Redacts anything that could carry the token or a password out of an error path. */
export function redact(value) {
  return String(value ?? '')
    .replace(/cpanel\s+[^\s:]+:[^\s]+/gi, 'cpanel [REDACTED]')
    .replace(/Authorization[^,;]*/gi, 'authorization=[REDACTED]')
    .replace(/\b[A-Z0-9]{32,}\b/g, '[REDACTED]')
    .slice(0, 400);
}

export function collectorConfigFromEnv(env = process.env) {
  return {
    host: String(env.CELMS_CPANEL_HOST || '').trim(),
    user: String(env.CELMS_CPANEL_USER || '').trim(),
    token: String(env.CELMS_CPANEL_TOKEN || '').trim(),
    appRoot: String(env.CELMS_CPANEL_APP_ROOT || '').trim(),
    timeoutMs: Number(env.CELMS_CPANEL_TIMEOUT_MS || DEFAULT_TIMEOUT_MS),
  };
}

function failure(code, detail) {
  return { status: 'error', code, detail: redact(detail) };
}

async function uapiFetch({ host, user, token, endpoint, params, fetchImpl, timeoutMs, retries }) {
  const url = new URL(`/execute/${endpoint}`, host);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Authorization: `cpanel ${user}:${token}`,
          Accept: 'application/json',
          'User-Agent': 'CELMS-Release-Monitor/1.0',
        },
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) {
        return { ok: false, ...failure('auth_failed', `cPanel menolak token (HTTP ${response.status}).`) };
      }
      if (!response.ok) {
        lastError = failure('http_error', `cPanel HTTP ${response.status}.`);
        if (response.status < 500) return { ok: false, ...lastError };
        continue;
      }
      const body = await response.json();
      if (body?.status !== 1) {
        return { ok: false, ...failure('http_error', `UAPI menolak permintaan: ${body?.errors?.[0] || 'tanpa keterangan'}.`) };
      }
      return { ok: true, data: body.data };
    } catch (error) {
      const aborted = error?.name === 'AbortError' || error?.name === 'TimeoutError';
      lastError = failure(aborted ? 'timeout' : 'network', aborted ? 'Permintaan melewati batas waktu.' : error?.message || 'Gangguan koneksi.');
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, ...lastError };
}

/**
 * Reads a complete read-only snapshot. Returns status 'present' only when every allowlisted file
 * was read; a partial read is an error, never a snapshot.
 */
export async function collectCpanelSnapshot({
  config,
  fetchImpl = fetch,
  now = () => new Date(),
  retries = 1,
  files = COLLECTOR_FILES,
} = {}) {
  if (!config?.host || !config?.user || !config?.token) {
    return {
      status: 'not_configured',
      detail: 'Token cPanel belum tersedia. Refresh live otomatis tidak aktif; snapshot manual terakhir tetap dipakai.',
    };
  }
  let host;
  try {
    host = new URL(config.host).origin;
  } catch {
    return failure('network', 'CELMS_CPANEL_HOST bukan URL yang sah.');
  }

  const domain = await uapiFetch({
    host, user: config.user, token: config.token, endpoint: 'DomainInfo/list_domains',
    params: {}, fetchImpl, timeoutMs: config.timeoutMs, retries,
  });

  const appRoot = config.appRoot || domain?.data?.main_domain?.documentroot || null;
  if (!appRoot) {
    return failure('http_error', 'Docroot tidak dapat ditentukan dari DomainInfo.');
  }

  const files_ = [];
  for (const path of files) {
    const result = await uapiFetch({
      host, user: config.user, token: config.token, endpoint: 'Fileman/get_file_content',
      params: { dir: `${appRoot}/${path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''}`, file: path.split('/').pop() },
      fetchImpl, timeoutMs: config.timeoutMs, retries,
    });
    if (!result.ok) return result;
    const content = result.data?.content;
    if (typeof content !== 'string') return failure('http_error', `Isi ${path} tidak dikembalikan.`);
    const { buffer, encoding, charset } = decodeFileContent(content, { charset: result.data?.from_charset });
    files_.push({ path, bytes: buffer.length, sha256: sha256(buffer), encoding, charset: charset ?? null });
  }

  return {
    status: 'present',
    snapshot: {
      observedAt: now().toISOString(),
      source: 'cPanel UAPI token read-only (Fileman + DomainInfo)',
      host,
      account: config.user,
      docroot: appRoot,
      identityVerified: false,
      releaseManifestPresent: false,
      files: files_,
    },
  };
}
