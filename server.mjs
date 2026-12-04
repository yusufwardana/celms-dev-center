import { resolveRuntimeCommand, classifyDiagnostic } from './runtime-command.mjs';
import { workspaceEvidence } from './workspace-evidence.mjs';
import { captureHostingBaseline } from './hosting-baseline.mjs';
import { patchRoutes } from './patch-api.mjs';
import { landingPackageRoutes } from './landing-package-api.mjs';
import { commitMonitor } from './git-monitor.mjs';
import http from 'node:http';
import { hostingUrl, versionReport, hostingInstalledVersion } from './versions.mjs';
import { normalizeSyncObservation, probeSnapshot } from './sync-observation.mjs';
import { observeLocalInstance } from './instance-connector.mjs';
import { InstanceRegistry } from './instance-registry.mjs';
import { buildDriftReport, collectFileManifest } from './drift.mjs';
import { HistoryStore } from './history.mjs';
import { buildReleaseReport, fileCpanelEvidenceProvider } from './release-monitor.mjs';
import { createReleaseRefresher, readSnapshot } from './release-refresh.mjs';
import { collectCpanelSnapshot, collectorConfigFromEnv } from './cpanel-collector.mjs';
import { buildReleaseIdentity } from './release-identity.mjs';
import { auditReleaseProvenance } from './release-provenance.mjs';
import { readManifest as readReleaseManifest } from './release-monitor.mjs';
import { readSnapshotInvalidations } from './release-registry.mjs';
import { parseEnvFile, defaultSecretPath } from './cpanel-activation-gate.mjs';
import { readFile as readSecretFile } from 'node:fs/promises';
import { ProcessRunner } from './process.mjs';
import { resolveWorkspaceSettings } from './settings.mjs';
import os from 'node:os';
import { readFile, access, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const root = path.dirname(fileURLToPath(import.meta.url));

// Credentials come from a local secret file outside the repository, never from the repo or the UI.
try {
  const secretPath = process.env.CELMS_CPANEL_ENV_FILE || defaultSecretPath(process.env);
  const secret = parseEnvFile(await readSecretFile(secretPath, 'utf8'));
  for (const [key, value] of Object.entries(secret)) {
    if (!key.startsWith('CELMS_CPANEL_')) continue;
    if (!value) continue;
    if (process.env[key]) continue;
    process.env[key] = value;
  }
  if (secret.CELMS_CPANEL_TOKEN) console.log(`cpanel secret dimuat dari ${secretPath}`);
} catch {
  console.log('cpanel secret belum tersedia; collector akan melaporkan not_configured');
}
const defaultProject = path.resolve(root, '../celms-prod');
const actions = [
  { id: 'diagnose', label: 'Periksa PHP', description: 'Versi PHP CLI dan extension yang tersedia.' },
  { id: 'routes', label: 'Daftar routes', description: 'Inspeksi routes Laravel; memerlukan vendor dan konfigurasi lokal.' },
  { id: 'schedule', label: 'Daftar scheduler', description: 'Daftar jadwal terdaftar, bukan menjalankan scheduler.' },
  { id: 'outdated', label: 'Cek update', description: 'Cek dependency Composer usang; perlu Composer dan internet. Tidak meng-upgrade.' },
  { id: 'audit', label: 'Audit dependency', description: 'Audit composer.lock; perlu Composer dan internet. Tidak mengubah paket.' },
  { id: 'tests', label: 'Test CELMS (dikunci)', description: 'Dikunci sampai keamanan database testing ditinjau. Gunakan terminal dan database testing terisolasi.' },
];
const commands = {
  diagnose: ['php', ['-m']],
  routes: ['php', ['artisan', 'route:list', '--json', '--no-interaction']],
  schedule: ['php', ['artisan', 'schedule:list', '--no-interaction']],
  outdated: ['composer', ['--no-plugins', '--no-scripts', 'outdated', '--direct', '--format=json', '--no-interaction']],
  audit: ['composer', ['--no-plugins', '--no-scripts', 'audit', '--locked', '--format=json', '--no-interaction']],
};

const NON_SECRET_ENV_KEYS = new Set([
  'APP_ENV', 'APP_DEBUG', 'APP_NAME', 'APP_URL', 'APP_LOCALE', 'APP_FALLBACK_LOCALE', 'APP_TIMEZONE',
  'DB_CONNECTION', 'DB_HOST', 'DB_PORT', 'DB_DATABASE', 'DB_COLLATION', 'DB_CHARSET',
  'CACHE_STORE', 'CACHE_PREFIX', 'QUEUE_CONNECTION', 'SESSION_DRIVER', 'SESSION_LIFETIME',
  'SESSION_ENCRYPT', 'SESSION_DOMAIN', 'SESSION_SECURE_COOKIE', 'BROADCAST_CONNECTION',
  'FILESYSTEM_DISK', 'LOG_CHANNEL', 'LOG_LEVEL', 'MAIL_MAILER', 'MAIL_HOST', 'MAIL_PORT',
  'MAIL_ENCRYPTION', 'MAIL_FROM_ADDRESS', 'MAIL_FROM_NAME', 'REDIS_HOST', 'REDIS_PORT',
  'VITE_APP_NAME',
]);

export function redact(input) {
  return String(input)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/(authorization\s*[:=]\s*)(?:bearer\s+|basic\s+)?[^\s,;]+/gi, '$1[REDACTED]')
    // Baris gaya .env: nilai dibuang kecuali kunci sudah dikenal tidak sensitif.
    // Ini menutup alias seperti DB_PASS, MAIL_PASS, AWS_ACCESS_KEY_ID.
    .replace(/^(\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)(.*)$/gm, (line, indent, key, sep, value) => {
      if (!value.trim()) return line;
      if (NON_SECRET_ENV_KEYS.has(key.toUpperCase())) return line;
      return `${indent}${key}${sep}[REDACTED]`;
    })
    .replace(/(["']?(?:[\w-]*(?:password|passwd|secret|token|api[_-]?key|app_key|private_key|access[_-]?key|credential|jwt|pass)[\w-]*)[\"']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}]+)/gi, '$1[REDACTED]')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[REDACTED]@');
}

async function exists(target) {
  try { await access(target); return true; } catch { return false; }
}

async function jsonFile(target, fallback = {}) {
  try { return JSON.parse(await readFile(target, 'utf8')); } catch { return fallback; }
}

function readBody(req, limit = 8192) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > limit) {
        const error = new Error('Request terlalu besar.');
        error.statusCode = 413;
        reject(error);
        req.destroy();
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function run(executable, args, cwd, timeout = 10000, php = 'php') {
  const resolved = resolveRuntimeCommand(executable, args, { php });
  executable = resolved.command; args = resolved.args;
  return new Promise(resolve => {
    let output = '';
    let done = false;
    const child = spawn(executable, args, { cwd, shell: false, windowsHide: true, env: { ...process.env, NO_COLOR: '1', COMPOSER_NO_INTERACTION: '1' } });
    const finish = (code, error = '') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: code === 0, code, output: redact(error || output).slice(0, 64000) });
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(-1, 'Batas waktu perintah terlampaui; proses dihentikan.');
    }, timeout);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
      output += chunk.toString();
      if (output.length > 128000) { child.kill(); finish(-1, output.slice(0, 64000) + '\n[Output dibatasi; proses dihentikan]'); }
    });
    child.on('error', error => finish(-1, error.code === 'ENOENT' ? `${executable} tidak ditemukan di PATH.` : 'Perintah tidak dapat dijalankan.'));
    child.on('close', code => finish(code));
  });
}

async function checkFilesystem(rootPath) {
  if (typeof rootPath !== 'string' || !rootPath) return { status: 'unknown', detail: 'root_path tidak tercatat.' };
  try {
    const info = await stat(rootPath);
    return info.isDirectory()
      ? { status: 'reachable', detail: 'Folder aplikasi dapat dibaca.' }
      : { status: 'error', detail: 'Path ada tetapi bukan folder.' };
  } catch {
    return { status: 'unreachable', detail: 'Folder tidak dapat dibaca.' };
  }
}

async function checkHttps(baseUrl) {
  if (typeof baseUrl !== 'string' || !/^https:\/\//i.test(baseUrl)) return { status: 'error', detail: 'base_url HTTPS tidak tersedia.' };
  try {
    const response = await fetch(baseUrl, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(6000), headers: { 'User-Agent': 'CELMS-Dev-Center/1.0' } });
    await response.body?.cancel();
    return { status: 'reachable', httpStatus: response.status, detail: `HTTPS merespons HTTP ${response.status}. Ini bukan bukti aplikasi sehat.` };
  } catch {
    return { status: 'unreachable', detail: 'Tidak dapat dihubungi dalam 6 detik.' };
  }
}

export async function snapshot(projectPath = defaultProject, runtimeSettings = {}) {
  const manifest = await jsonFile(path.join(projectPath, 'composer.json'));
  const lock = await jsonFile(path.join(projectPath, 'composer.lock'));
  const [git, branch, ...runtimeResults] = await Promise.all([
    run('git', ['status', '--short', '--untracked-files=normal'], projectPath),
    run('git', ['branch', '--show-current'], projectPath),
    ...[runtimeSettings.php || 'php', 'node', runtimeSettings.composer || 'composer', 'git'].map(tool => run(tool, ['--version'], projectPath, 10000, runtimeSettings.php || 'php')),
  ]);
  const checks = await Promise.all([
    ['Artisan', 'artisan'], ['Dependency PHP terpasang', 'vendor/autoload.php'],
    ['Konfigurasi lokal tersedia', '.env'], ['Manifest Composer', 'composer.json'],
    ['Direktori log', 'storage/logs'],
  ].map(async ([name, relative]) => {
    const ok = await exists(path.join(projectPath, relative));
    return { name, ok, detail: ok ? `${relative} tersedia${relative === '.env' ? ' (isi tidak dibaca)' : ''}` : `${relative} tidak ditemukan` };
  }));
  checks.push({ name: 'Git repository', ok: git.ok, detail: git.ok ? 'Status working tree berhasil dibaca; tanpa commit/pull.' : git.output });
  checks.push({ name: 'Database & queue', ok: null, detail: 'Belum diverifikasi. Dashboard tidak membaca kredensial atau menyambung database.' });
  checks.push({ name: 'Pengaman test', ok: true, detail: 'Validasi tersedia di Patch Update dengan pemeriksaan database tes terisolasi.' });
  const dependencies = [
    ...(lock.packages || []).map(item => ({ name: item.name, version: item.version, scope: manifest.require?.[item.name] ? 'Direct · lock' : 'Transitive · lock' })),
    ...(lock['packages-dev'] || []).map(item => ({ name: item.name, version: item.version, scope: manifest['require-dev']?.[item.name] ? 'Dev direct · lock' : 'Dev transitive · lock' })),
  ];
  if (!dependencies.length) {
    for (const [scope, values] of Object.entries({ 'Constraint': manifest.require, 'Dev constraint': manifest['require-dev'] })) {
      for (const [name, version] of Object.entries(values || {})) dependencies.push({ name, version, scope });
    }
  }
  return {
    name: 'CELMS', path: projectPath, branch: branch.ok ? branch.output.trim() || 'Detached / belum ada commit' : 'Tidak tersedia',
    changes: git.ok ? git.output.trimEnd().split(/\r?\n/).filter(Boolean) : [], dependencies, checks,
    runtime: runtimeResults.map((result, index) => ({ name: ['PHP', 'Node.js', 'Composer', 'Git'][index], ok: result.ok, detail: result.output.split(/\r?\n/)[0] })),
    scannedAt: new Date().toISOString(),
  };
}

export function createServer({ projectPath = defaultProject, dataDirectory = null, env = process.env, settingsOverride = null, historyOverride = null, captureHostingOverride = null, observationPath = path.join(root, 'sync-observation.json') } = {}) {
  const token = randomBytes(32).toString('hex');
  const settings = settingsOverride || resolveWorkspaceSettings(env, projectPath);
  const activeProject = settings.projectRoot;
  const store = historyOverride || (dataDirectory ? new HistoryStore(dataDirectory, redact) : null);
  let registry = null;
  let registryError = null;
  if (dataDirectory) {
    try {
      registry = new InstanceRegistry(dataDirectory);
      if (registry.instances.length === 0) {
        registry.add({
          instance_id: 'celms-local',
          instance_name: 'CELMS Local Production',
          environment: 'local',
          access_method: 'filesystem',
          root_path: activeProject,
        });
      }
    } catch (error) {
      registry = null;
      registryError = error.message;
    }
  }
  const authorized = req => {
    const provided = String(req.headers['x-dev-token'] || '');
    return Buffer.byteLength(provided) === Buffer.byteLength(token) && timingSafeEqual(Buffer.from(provided), Buffer.from(token));
  };
  const patchData = env.CELMS_PATCH_DATA || path.join(dataDirectory || path.join(os.tmpdir(), 'CELMS-Dev-Center'), 'patches');
  const handleLandingPackage = landingPackageRoutes({ projectRoot: activeProject, dataRoot: patchData, privateKeyPath: env.CELMS_PATCH_PRIVATE_KEY || path.join(patchData, 'keys', 'update-private.pem'), authorized, php: settings.php });
  const handlePatch = patchRoutes({ projectRoot: activeProject, dataRoot: patchData, privateKeyPath: env.CELMS_PATCH_PRIVATE_KEY || path.join(patchData, 'keys', 'update-private.pem'), baselineImportRoot: env.CELMS_RELEASES_PATH || path.resolve(root, '../celms-releases'), authorized, captureHosting: captureHostingOverride || (collectorConfigFromEnv().token ? (onProgress) => captureHostingBaseline({ config: collectorConfigFromEnv(), releaseRoot: env.CELMS_RELEASES_PATH || path.resolve(root, '../celms-releases'), baselineRoot: path.join(patchData, 'baselines'), id: 'hosting-' + new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0,17), onProgress }) : null) });
  const runner = new ProcessRunner(activeProject);
  const jobs = store ? store.jobs : [];
  const managedServers = [];
  let persistenceError = null;
  let lastTimeoutError = null;
  const audit = () => store ? store.audit : [];
  let versions;
  let versionPromise;
  const getVersions = () => {
    if (versions && Date.now() - Date.parse(versions.checkedAt) < 60000) return Promise.resolve(versions);
    if (!versionPromise) versionPromise = versionReport(activeProject, fetch, () => hostingInstalledVersion(collectorConfigFromEnv())).then(value => { versions = value; return value; }).finally(() => { versionPromise = null; });
    return versionPromise;
  };
  let cached;
  let cachedAt = 0;
  let pendingSnapshot;
  const getSnapshot = () => {
    if (cached && Date.now() - cachedAt < 10000) return Promise.resolve(cached);
    if (!pendingSnapshot) pendingSnapshot = snapshot(activeProject, settings).then(value => { cached = value; cachedAt = Date.now(); return value; }).finally(() => { pendingSnapshot = null; });
    return pendingSnapshot;
  };
  // Release Monitor v1 — read-only, tanpa refresh otomatis selama akses live belum terverifikasi.
  const releasesRoot = process.env.CELMS_RELEASES_PATH || path.resolve(root, '../celms-releases');
  const cpanelObservationPath = path.join(root, 'release-cpanel-observation.json');
  const provenanceCache = new Map();
  const releaseRefresher = createReleaseRefresher({
    collect: () => collectCpanelSnapshot({ config: collectorConfigFromEnv() }),
    snapshotPath: cpanelObservationPath,
    statePath: path.join(root, 'release-refresh-state.json'),
    configured: Boolean(collectorConfigFromEnv().token),
    log: (line, level) => { try { (level === 'warn' ? console.warn : console.log)(line); } catch {} },
  });
  releaseRefresher.loadState().catch(() => {});
  releaseRefresher.start();
  let releaseReport = null;
  let releasePromise = null;
  const getReleaseReport = (force = false) => {
    if (!force && releaseReport && Date.now() - Date.parse(releaseReport.checkedAt) < 60000) return Promise.resolve(releaseReport);
    if (!releasePromise) {
      releasePromise = buildReleaseReport({
        releasesRoot,
        projectRoot: activeProject,
        liveUrl: hostingUrl,
        cpanelProvider: fileCpanelEvidenceProvider(cpanelObservationPath),
      })
        .then(value => { releaseReport = value; return value; })
        .finally(() => { releasePromise = null; });
    }
    return releasePromise;
  };
  let workspaceCache = null;
  let workspacePending = null;
  const getWorkspace = () => {
    if (workspaceCache && Date.now() - Date.parse(workspaceCache.checkedAt) < 10000) return Promise.resolve(workspaceCache);
    if (!workspacePending) workspacePending = workspaceEvidence({ projectRoot: activeProject, dataRoot: patchData }).then(value => { workspaceCache = value; return value; }).finally(() => { workspacePending = null; });
    return workspacePending;
  };
  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    const send = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
    const authority = `127.0.0.1:${server.address().port}`;
    const allowedHosts = [authority, `localhost:${server.address().port}`];
    if (!allowedHosts.includes(req.headers.host) || (req.headers.origin && !allowedHosts.map(host => `http://${host}`).includes(req.headers.origin)) || req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: 'Akses hanya dari dashboard lokal.' });
    try {
      if (req.method === 'GET' && req.url === '/api/session') return send(200, { token });
      if (req.method === 'GET' && (req.url === '/api/git-monitor' || req.url.startsWith('/api/git-monitor?'))) {
        const query = new URL(req.url, 'http://127.0.0.1').searchParams;
        const repository = query.get('repository') || 'celms';
        if (!['celms', 'dev-center'].includes(repository)) return send(400, { error: 'Repositori tidak dikenal.' });
        try { return send(200, await commitMonitor(repository === 'celms' ? activeProject : root, query.get('commit'))); }
        catch { return send(400, { error: 'Git belum dapat dibaca. Periksa repositori dan ID commit, lalu coba lagi.' }); }
      }
      if (req.method === 'GET' && (req.url === '/api/status' || req.url.startsWith('/api/status?'))) return send(200, { project: await getSnapshot(), settings: { projectRoot: settings.projectRoot, php: settings.php, composer: settings.composer, sources: settings.sources, warnings: settings.warnings }, jobs, actions, servers: managedServers, active: runner.active() });
      if (await handlePatch(req, res, send)) return;
      if (await handleLandingPackage(req, res, send)) return;
      if (req.method === 'GET' && req.url === '/api/jobs') return send(200, jobs);
      if (req.method === 'GET' && req.url === '/api/audit') return send(200, audit());
      if (req.method === 'GET' && req.url === '/api/servers') return send(200, { servers: managedServers, active: runner.active(), lastTimeoutError });
      if (req.method === 'GET' && req.url === '/api/workspace') return send(200, await getWorkspace());
      if (req.method === 'GET' && req.url === '/api/versions') {
        const report = await getVersions(); const workspace = await getWorkspace();
        const hosting = workspace.hosting && !report.hosting.verified ? { ...report.hosting, version: workspace.hosting.version, verified: false, source: 'Snapshot versi terpasang di hosting', detail: 'Snapshot diambil ' + workspace.hosting.observedAt + '; bukan pemeriksaan runtime saat ini.' } : report.hosting;
        return send(200, { ...report, hosting, workspace });
      }
      if (req.method === 'GET' && (req.url === '/api/release-monitor' || req.url.startsWith('/api/release-monitor?'))) {
        const force = new URL(req.url, 'http://127.0.0.1').searchParams.get('force') === '1';
        if (force && !authorized(req)) return send(403, { error: 'Pemeriksaan paksa membutuhkan token sesi.' });
        const report = await getReleaseReport(force);
        return send(200, { ...report, refresh: releaseRefresher.state() });
      }
      if (req.method === 'GET' && req.url === '/api/release-identity') {
        const invalidations = await readSnapshotInvalidations(path.join(root, 'release-snapshot-invalidations.json'));
        const snapshot = await readSnapshot(cpanelObservationPath);
        const identity = await buildReleaseIdentity({
          releasesRoot: process.env.CELMS_RELEASES_ROOT || path.resolve(root, '..', 'celms-releases'),
          projectRoot: settings.projectRoot,
          snapshot,
          invalidations: invalidations.invalidations,
          stale: Boolean(releaseRefresher.state().stale),
          verifyArtifacts: false,
        });
        const target = identity.registry?.releases?.[0] ?? null;
        let provenance = null;
        if (target?.artifact?.name) {
          const cacheKey = `${target.releaseId}:${target.artifact.sha256}`;
          if (!provenanceCache.has(cacheKey) || Date.now() - provenanceCache.get(cacheKey).at > 5 * 60 * 1000) {
            const audit = await auditReleaseProvenance({
              releaseDir: target.path,
              repoPath: settings.projectRoot,
              manifest: (await readReleaseManifest(target.path)).manifest,
            });
            provenanceCache.set(cacheKey, { at: Date.now(), audit });
          }
          provenance = provenanceCache.get(cacheKey).audit;
        }
        return send(200, { ...identity, provenance, invalidations: invalidations.status });
      }
      if (req.method === 'GET' && req.url === '/api/release-refresh') return send(200, releaseRefresher.state());
      if (req.method === 'POST' && req.url === '/api/release-refresh') {
        if (!authorized(req)) return send(403, { error: 'Refresh manual membutuhkan token sesi.' });
        return send(200, await releaseRefresher.runOnce({ trigger: 'manual' }));
      }
      if (req.method === 'GET' && req.url === '/api/sync-observation') {
        try {
          const observation = JSON.parse(await readFile(observationPath, 'utf8'));
          const probe = probeSnapshot(observation.codeSnapshot?.path);
          return send(200, normalizeSyncObservation({
            ...observation,
            codeSnapshot: {
              ...observation.codeSnapshot,
              present: probe.present,
              bytes: probe.bytes,
              sha256: probe.sha256 ?? null,
              modifiedAt: probe.modifiedAt ?? null,
              download: probe.present
                ? `ada di disk · ${probe.bytes} byte · diubah ${probe.modifiedAt}`
                : (probe.reason || 'tidak tersedia di disk'),
            },
          }));
        } catch (error) { return send(503, { error: error.message || 'Observasi sinkronisasi gagal dimuat.' }); }
      }
      if (req.url.startsWith('/api/instances')) {
        const pathname = req.url.split('?')[0];
        if (!registry) return send(503, { error: registryError || 'Registry instance membutuhkan data directory dashboard.' });

        if (req.method === 'GET' && pathname === '/api/instances') {
          const summary = registry.summary();
          return send(200, {
            instances: summary.instances,
            counts: summary.counts,
            connectors: {
              filesystem: 'aktif',
              'https-health': 'belum diimplementasikan',
              'ssh-readonly': 'belum diimplementasikan',
              agent: 'belum diimplementasikan',
            },
          });
        }

        if (!authorized(req)) return send(403, { error: 'Token sesi tidak valid. Muat ulang dashboard.' });

        if (pathname === '/api/instances') {
          if (req.method !== 'POST') return send(405, { error: 'Gunakan POST untuk menambah instance.' });
          if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'Gunakan JSON.' });
          let payload;
          try { payload = JSON.parse(await readBody(req) || '{}'); }
          catch (error) { return send(error.statusCode || 400, { error: error.statusCode ? error.message : 'JSON tidak valid.' }); }
          try { return send(201, registry.add(payload)); }
          catch (error) { return send(400, { error: error.message }); }
        }

        const match = pathname.match(/^\/api\/instances\/([a-z0-9-]{2,41})(?:\/(observe|check|drift))?$/);
        if (!match) return send(400, { error: 'ID instance tidak valid.' });
        const instanceId = match[1];
        const action = match[2] || null;
        const instance = registry.get(instanceId);
        if (!instance) return send(404, { error: 'Instance tidak terdaftar.' });

        if (req.method === 'DELETE' && action === null) {
          registry.remove(instanceId);
          return send(200, { removed: instanceId });
        }

        if (req.method === 'PATCH' && action === null) {
          if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'Gunakan JSON.' });
          let payload;
          try { payload = JSON.parse(await readBody(req) || '{}'); }
          catch (error) { return send(error.statusCode || 400, { error: error.statusCode ? error.message : 'JSON tidak valid.' }); }
          try { return send(200, registry.update(instanceId, payload)); }
          catch (error) { return send(400, { error: error.message }); }
        }

        if (req.method === 'POST' && action === 'observe') {
          if (!instance.enabled) return send(409, { error: 'Instance dinonaktifkan.' });
          if (instance.access_method !== 'filesystem') {
            return send(409, { error: `Konektor ${instance.access_method} belum diimplementasikan. Tidak ada observasi sintetis.` });
          }
          const observation = await observeLocalInstance(instance.root_path);
          const updated = registry.recordObservation(instanceId, observation);
          return send(200, { instance: updated, observation });
        }

        if (req.method === 'POST' && action === 'check') {
          const result = instance.access_method === 'filesystem'
            ? await checkFilesystem(instance.root_path)
            : instance.access_method === 'https-health'
              ? await checkHttps(instance.base_url)
              : { status: 'unknown', detail: `Konektor ${instance.access_method} belum diimplementasikan.` };

          if (result.status !== 'unknown') registry.recordConnection(instanceId, { status: result.status });
          return send(200, { instance: registry.get(instanceId), connection: result });
        }

        if (req.method === 'POST' && action === 'drift') {
          let payload;
          try { payload = JSON.parse(await readBody(req) || '{}'); }
          catch (error) { return send(error.statusCode || 400, { error: error.statusCode ? error.message : 'JSON tidak valid.' }); }

          const baselineId = String(payload.baseline_id || 'celms-local');
          if (baselineId === instanceId) return send(400, { error: 'Baseline dan target tidak boleh instance yang sama.' });
          const baseline = registry.get(baselineId);
          if (!baseline) return send(404, { error: 'Instance baseline tidak terdaftar.' });
          if (baseline.access_method !== 'filesystem' || instance.access_method !== 'filesystem') {
            return send(409, { error: 'Perbandingan drift hanya tersedia untuk instance filesystem. Konektor live belum diimplementasikan.' });
          }

          const [baselineObservation, targetObservation, baselineFiles, targetFiles] = await Promise.all([
            observeLocalInstance(baseline.root_path),
            observeLocalInstance(instance.root_path),
            collectFileManifest(baseline.root_path),
            collectFileManifest(instance.root_path),
          ]);

          return send(200, buildDriftReport({
            baselineId,
            targetId: instanceId,
            baseline: baselineObservation,
            target: targetObservation,
            baselineFiles,
            targetFiles,
          }));
        }

        return send(405, { error: 'Aksi instance tidak didukung.' });
      }
      if (req.method === 'POST' && req.url === '/api/jobs') {
        const provided = String(req.headers['x-dev-token'] || '');
        if (Buffer.byteLength(provided) !== Buffer.byteLength(token) || !timingSafeEqual(Buffer.from(provided), Buffer.from(token))) return send(403, { error: 'Token sesi tidak valid. Muat ulang dashboard.' });
        if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'Gunakan JSON.' });
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 8192) return send(413, { error: 'Request terlalu besar.' });
        }
        let payload;
        try { payload = JSON.parse(body); } catch { return send(400, { error: 'JSON tidak valid.' }); }
        if (!payload || typeof payload !== 'object' || typeof payload.action !== 'string') return send(400, { error: 'Action wajib diisi.' });
        if (payload.action === 'tests') return send(409, { error: 'Test dikunci. Pastikan database testing terisolasi sebelum menjalankannya lewat terminal.' });
        if (!Object.hasOwn(commands, payload.action)) return send(400, { error: 'Perintah tidak diizinkan.' });
        if (jobs.some(job => job.status === 'running')) return send(409, { error: 'Tunggu task aktif selesai.' });
        const job = { id: randomBytes(8).toString('hex'), action: payload.action, status: 'running', output: 'Perintah berjalan…', startedAt: new Date().toISOString(), exitCode: null };
        if (persistenceError) return send(503, { error: persistenceError });
        job.target = activeProject;
        try { store?.record(job, 'started'); }
        catch { return send(503, { error: 'Riwayat tidak dapat disimpan. Perintah belum dijalankan; periksa ruang dan izin data lokal.' }); }
        jobs.unshift(job);
        const [executable, args] = commands[payload.action];
        const resolvedExecutable = executable === 'php' ? settings.php : executable === 'composer' ? settings.composer : executable;
        const resolved = resolveRuntimeCommand(resolvedExecutable, args, { php: settings.php });
        const handle = runner.start({ command: resolved.command, args: resolved.args, timeoutMs: 90000, category: 'diagnostic', label: payload.action });
        handle.child.stdout.on('data', chunk => { job.output = redact(`${job.output}\n${chunk}`).slice(-64000); });
        handle.child.stderr.on('data', chunk => { job.output = redact(`${job.output}\n${chunk}`).slice(-64000); });
        handle.child.on('error', error => {
          Object.assign(job, { status: 'failed', output: error.code === 'ENOENT' ? `${resolvedExecutable} tidak ditemukan di PATH atau lokasi settings.` : 'Perintah tidak dapat dijalankan.', exitCode: -1, finishedAt: new Date().toISOString() });
          try { store?.record(job, 'finished'); } catch {}
        });
        handle.child.on('close', code => {
          if (job.status !== 'running') return;
          Object.assign(job, { ...classifyDiagnostic(payload.action, code, job.output || ''), output: redact(job.output || '(Tidak ada output)').slice(0, 64000), exitCode: code, finishedAt: new Date().toISOString() });
          try { store?.record(job, 'finished'); }
          catch {
            persistenceError = 'Penyimpanan riwayat gagal. Restart setelah memperbaiki ruang/izin data lokal; jangan mengulang task sebelum memeriksa hasilnya.';
            job.persistenceWarning = persistenceError;
          }
        });
        return send(202, job);
      }
      if (req.method === 'POST' && ['/api/servers/start', '/api/servers/stop', '/api/servers/restart'].includes(req.url)) {
        const provided = String(req.headers['x-dev-token'] || '');
        if (Buffer.byteLength(provided) !== Buffer.byteLength(token) || !timingSafeEqual(Buffer.from(provided), Buffer.from(token))) return send(403, { error: 'Token sesi tidak valid. Muat ulang dashboard.' });
        if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'Gunakan JSON.' });
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 8192) return send(413, { error: 'Request terlalu besar.' });
        }
        let payload;
        try { payload = JSON.parse(body || '{}'); } catch { return send(400, { error: 'JSON tidak valid.' }); }
        const preset = payload?.preset === 'artisan' ? 'artisan' : null;
        if (!preset || !Number.isInteger(payload?.port) || payload.port < 1 || payload.port > 65535) return send(400, { error: 'Hanya preset server artisan dan port 1-65535 yang diizinkan.' });
        const port = payload.port;
        const host = payload?.host === 'localhost' ? 'localhost' : '127.0.0.1';
        if (jobs.some(job => job.status === 'running')) return send(409, { error: 'Tunggu task aktif selesai.' });
        const target = activeProject;
        const removeManaged = id => {
          const index = managedServers.findIndex(item => item.id === id);
          if (index >= 0) managedServers.splice(index, 1);
        };
        if (req.url !== '/api/servers/start') {
          const targetServer = managedServers.find(item => item.port === port && item.host === host);
          if (!targetServer) return send(404, { error: `Tidak ada server terkelola pada ${host}:${port}. Dashboard tidak menyentuh proses asing.` });
          await runner.cancel(targetServer.id, req.url === '/api/servers/stop' ? 'stop' : 'restart');
          removeManaged(targetServer.id);
          try { store?.record({ id: targetServer.id, action: 'managed-server', status: 'cancelled', output: `Server ${host}:${port} dihentikan.`, target, startedAt: targetServer.startedAt, finishedAt: new Date().toISOString(), exitCode: null }, req.url === '/api/servers/stop' ? 'finished' : 'restart'); } catch {}
          if (req.url === '/api/servers/stop') return send(200, { stopped: true, port, host });
        }
        const started = await runner.startManagedServer(port, host, settings.php, ['artisan', 'serve', `--host=${host}`, `--port=${String(port)}`, '--no-interaction']);
        if (started.status === 'port_busy') return send(409, { error: started.detail });
        if (started.status === 'busy') return send(409, { error: started.detail });
        managedServers.unshift({ ...started.job, preset, status: 'running' });
        try { store?.record({ id: started.job.id, action: 'managed-server', status: 'running', output: `Server ${host}:${port} dimulai (PID ${started.job.pid}). Queue worker/scheduler tetap nonaktif.`, target, startedAt: started.job.startedAt, exitCode: null }, 'started'); } catch { return send(503, { error: 'Riwayat tidak dapat disimpan. Server mungkin sudah berjalan; periksa status server sebelum mengulang.' }); }
        return send(202, { ...started.job, preset });
      }
      if (req.method === 'POST' && req.url === '/api/processes/cancel') {
        const provided = String(req.headers['x-dev-token'] || '');
        if (Buffer.byteLength(provided) !== Buffer.byteLength(token) || !timingSafeEqual(Buffer.from(provided), Buffer.from(token))) return send(403, { error: 'Token sesi tidak valid. Muat ulang dashboard.' });
        if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'Gunakan JSON.' });
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 2048) return send(413, { error: 'Request terlalu besar.' });
        }
        let payload;
        try { payload = JSON.parse(body); } catch { return send(400, { error: 'JSON tidak valid.' }); }
        if (!payload || typeof payload.id !== 'string') return send(400, { error: 'ID proses wajib diisi.' });
        const result = await runner.cancel(payload.id, typeof payload.reason === 'string' && payload.reason ? payload.reason.slice(0, 120) : 'user');
        if (!result.killed) return send(404, { error: result.detail || 'Proses tidak ditemukan.' });
        return send(200, result);
      }
      const assets = { '/': ['index.html', 'text/html'], '/app.css': ['app.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'], '/git-monitor.js': ['git-monitor.js', 'text/javascript'], '/update-notification.js': ['update-notification.js', 'text/javascript'], '/landing-package.js': ['landing-package.js', 'text/javascript'] };
      if (req.method === 'GET' && Object.hasOwn(assets, req.url)) {
        const [name, type] = assets[req.url];
        const content = await readFile(path.join(root, 'public', name));
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
        return res.end(content);
      }
      return send(404, { error: 'Tidak ditemukan.' });
    } catch { return send(500, { error: 'Pemeriksaan gagal. Pastikan direktori proyek tersedia.' }); }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const projectPath = path.resolve(process.env.CELMS_PROJECT_PATH || defaultProject);
  if (!await exists(path.join(projectPath, 'composer.json'))) throw new Error('Folder CELMS tidak valid: composer.json tidak ditemukan. Atur CELMS_PROJECT_PATH.');
  const dataDirectory = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'CELMS-Dev-Center', 'data');
  const server = createServer({ projectPath, dataDirectory });
  server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? 'Port 4310 sudah dipakai. Tutup instance Dev Center sebelumnya.' : 'Server gagal berjalan.'); process.exitCode = 1; });
  server.listen(4310, '127.0.0.1', () => console.log(`CELMS Dev Center berjalan di http://127.0.0.1:4310 · proyek ${projectPath}`));
}
