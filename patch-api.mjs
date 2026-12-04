import { validateCandidate, validationEvidence } from './patch-validation.mjs';
import { availableUpdates } from './update-notification.mjs';
import { mkdir, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { captureBaseline, loadBaseline, inspectPatch, buildPatch } from './patch-builder.mjs';

export function patchRoutes({
  projectRoot,
  dataRoot,
  privateKeyPath,
  baselineImportRoot,
  authorized,
  captureHosting = null,
}) {
  let hostingCapture = { running: false, progress: null, result: null, error: null };
  let building = false;
  let validation = { running: false, result: null, error: null };
  const baselines = path.join(dataRoot, 'baselines'),
    packages = path.join(dataRoot, 'packages'),
    evidenceRoot = path.join(dataRoot, 'test-runs');
  const safeId = (value) =>
    typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value);
  async function jsonBody(req) {
    if (!req.headers['content-type']?.startsWith('application/json'))
      throw new Error('Gunakan JSON.');
    let text = '';
    for await (const chunk of req) {
      text += chunk;
      if (text.length > 8192) throw new Error('Request terlalu besar.');
    }
    return JSON.parse(text);
  }
  return async function handle(req, res, send) {
    if (!req.url.startsWith('/api/patch')) return false;
    try {
      if (req.method === 'GET' && req.url === '/api/patch') {
        await mkdir(baselines, { recursive: true });
        await mkdir(packages, { recursive: true });
        const items = [];
        const observations = [];
        for (const e of await readdir(baselines, { withFileTypes: true })) {
          if (!e.isDirectory() || !safeId(e.name)) continue;
          try {
            const b = await loadBaseline(baselines, e.name);
            if (
              b.evidence?.source?.startsWith('cPanel read-only') &&
              b.evidence.observedAt &&
              b.evidence.baselineVerification &&
              b.evidence.persistentVersion
            )
              observations.push(b);
            items.push({
              id: b.id,
              version: b.version,
              origin: b.origin,
              source: b.evidence?.source?.startsWith('cPanel read-only') ? 'hosting' : 'local',
              createdAt: b.createdAt,
              digest: b.digest,
            });
          } catch {}
        }
        const outputs = [];
        for (const e of await readdir(packages, { withFileTypes: true })) {
          if (!e.isDirectory() || !safeId(e.name)) continue;
          try {
            outputs.push(
              JSON.parse(await readFile(path.join(packages, e.name, 'summary.json'), 'utf8')),
            );
          } catch {}
        }
        for (const output of outputs) {
          const match = observations.find(
            (b) => b.version === output.version && b.digest === output.candidateDigest,
          );
          if (match) {
            output.status = 'installed_verified';
            output.installation = { baselineId: match.id, verifiedAt: match.evidence.observedAt };
          }
        }
        let keyConfigured = false;
        try {
          await readFile(privateKeyPath);
          keyConfigured = true;
        } catch {}
        send(200, {
          updates: availableUpdates(outputs, items),
          baselines: items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          packages: outputs,
          keyConfigured,
          building,
          hostingCapture,
          hostingConfigured: Boolean(captureHosting),
          validation,
          baselineImportRoot,
        });
        return true;
      }
      const download = req.url.match(/^\/api\/patch\/download\/([A-Za-z0-9_-]+)$/);
      if (req.method === 'GET' && download) {
        const packageId = download[1];
        if (!safeId(packageId)) throw new Error('ID tidak valid.');
        const bytes = await readFile(path.join(packages, packageId, packageId + '.zip'));
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${packageId}.zip"`,
        });
        res.end(bytes);
        return true;
      }
      if (req.method !== 'POST') {
        send(404, { error: 'Tidak ditemukan.' });
        return true;
      }
      if (!authorized(req)) {
        send(403, { error: 'Token sesi diperlukan.' });
        return true;
      }
      const body = await jsonBody(req);
      if (req.url === '/api/patch/capture-hosting') {
        if (!captureHosting) throw new Error('Konektor cPanel belum dikonfigurasi.');
        if (hostingCapture.running) {
          send(409, { error: 'Pengambilan snapshot sedang berjalan.' });
          return true;
        }
        hostingCapture = { running: true, progress: null, result: null, error: null };
        Promise.resolve()
          .then(() =>
            captureHosting((done, total) => {
              hostingCapture.progress = { done, total };
            }),
          )
          .then((result) => {
            hostingCapture = { running: false, progress: null, result, error: null };
          })
          .catch((error) => {
            hostingCapture = { running: false, progress: null, result: null, error: error.message };
          });
        send(202, { started: true });
        return true;
      }
      if (req.url === '/api/patch/validate') {
        if (validation.running) {
          send(409, { error: 'Validasi sedang berjalan.' });
          return true;
        }
        validation = { running: true, phase: 'Memeriksa kesiapan MySQL tes…', result: null, error: null };
        validateCandidate({ sourceRoot: projectRoot, outputRoot: evidenceRoot, onProgress: phase => { validation.phase = phase; } })
          .then((result) => {
            validation = { running: false, result, error: null };
          })
          .catch((error) => {
            validation = { running: false, result: null, error: error.message };
          });
        send(202, { started: true });
        return true;
      }
      if (req.url === '/api/patch/baseline') {
        if (!safeId(body.id)) throw new Error('ID baseline tidak valid.');
        const allowed = await realpath(baselineImportRoot),
          source = await realpath(String(body.source || ''));
        if (!source.startsWith(allowed + path.sep))
          throw new Error('Snapshot harus berada di folder rilis yang ditampilkan.');
        const b = await captureBaseline({
          sourceRoot: source,
          outputRoot: baselines,
          id: body.id,
          version: body.version,
          origin: 'manual release snapshot; live belum dikonfirmasi',
        });
        send(201, { id: b.id, version: b.version });
        return true;
      }
      if (req.url === '/api/patch/inspect' || req.url === '/api/patch/build') {
        const baseline = await loadBaseline(baselines, body.baselineId);
        if (req.url.endsWith('/inspect')) {
          const report = await inspectPatch({
            sourceRoot: projectRoot,
            baseline,
          });
          delete report.current;
          const evidence = await validationEvidence(evidenceRoot, report.candidateDigest);
          if (evidence) report.tests = evidence;
          send(200, report);
          return true;
        }
        if (building) {
          send(409, { error: 'Build lain sedang berjalan.' });
          return true;
        }
        if (!/^[a-f0-9]{64}$/.test(body.expectedDigest || ''))
          throw new Error('Periksa perubahan sebelum membuat ZIP.');
        building = true;
        try {
          const result = await buildPatch({
            sourceRoot: projectRoot,
            baseline,
            version: body.version,
            description: body.description,
            expectedDigest: body.expectedDigest,
            privateKeyPath,
            outputRoot: packages,
            evidenceRoot,
            requireTests: true,
          });
          delete result.manifest;
          delete result.signature;
          delete result.zipPath;
          send(201, result);
        } finally {
          building = false;
        }
        return true;
      }
      send(404, { error: 'Tidak ditemukan.' });
      return true;
    } catch (error) {
      send(400, {
        error: ['ENOENT', 'EACCES'].includes(error.code)
          ? 'Baseline, key, atau file belum tersedia. Periksa konfigurasi patch lokal.'
          : error.message,
      });
      return true;
    }
  };
}
