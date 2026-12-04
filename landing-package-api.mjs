import { mkdir, readdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
export function landingPackageRoutes({ projectRoot, dataRoot, privateKeyPath, authorized, php = 'php', run = execute }) {
  let job = { running: false, error: null, result: null };
  const directory = path.join(dataRoot, 'landing-packages');
  return async (req, res, send) => {
    if (!req.url.startsWith('/api/landing-package')) return false;
    try {
      await mkdir(directory, { recursive: true });
      if (req.method === 'GET' && req.url === '/api/landing-package') {
        const packages = [];
        for (const entry of await readdir(directory, { withFileTypes: true })) {
          if (!entry.isDirectory() || !/^landing-\d+-[a-f0-9]{8}$/.test(entry.name)) continue;
          try { packages.push(JSON.parse(await readFile(path.join(directory, entry.name, 'summary.json'), 'utf8'))); } catch {}
        }
        let keyConfigured = false;
        try { await access(privateKeyPath); keyConfigured = true; } catch {}
        send(200, { job, keyConfigured, packages: packages.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
        return true;
      }
      const download = req.url.match(/^\/api\/landing-package\/download\/(landing-\d+-[a-f0-9]{8})$/);
      if (req.method === 'GET' && download) {
        const file = await readFile(path.join(directory, download[1], 'landing-content.zip'));
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${download[1]}.zip"` });
        res.end(file); return true;
      }
      if (req.method !== 'POST' || req.url !== '/api/landing-package/build') { send(404, { error: 'Tidak ditemukan.' }); return true; }
      if (!authorized(req)) { send(403, { error: 'Token sesi diperlukan.' }); return true; }
      if (job.running) { send(409, { error: 'Paket konten sedang dibuat.' }); return true; }
      if (!req.headers['content-type']?.startsWith('application/json')) throw new Error('Gunakan JSON.');
      let input = '';
      for await (const chunk of req) { input += chunk; if (input.length > 8192) throw new Error('Request terlalu besar.'); }
      const body = JSON.parse(input);
      if (body.description !== undefined && (typeof body.description !== 'string' || body.description.length > 1000)) throw new Error('Deskripsi maksimal 1000 karakter.');
      job = { running: true, error: null, result: null };
      const id = 'landing-' + Date.now() + '-' + randomBytes(4).toString('hex');
      Promise.resolve().then(async () => {
        const target = path.join(directory, id);
        await mkdir(target);
        const { stdout } = await run(php, ['-d', 'memory_limit=512M', 'artisan', 'landing:export-content', '--output=' + path.join(target, 'landing-content.zip'), '--key=' + privateKeyPath, '--description=' + (body.description || ''), '--no-interaction'], { cwd: projectRoot, windowsHide: true, shell: false, timeout: 180000, maxBuffer: 1024 * 1024 });
        const summary = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
        const result = { ...summary, id, status: 'built_not_imported', description: body.description || '' };
        await writeFile(path.join(target, 'summary.json'), JSON.stringify(result, null, 2));
        job = { running: false, error: null, result };
      }).catch(error => {
        const message = error.stdout?.trim().slice(-800) || error.message;
        job = { running: false, error: message, result: null };
      });
      send(202, { started: true }); return true;
    } catch (error) { send(400, { error: error.code ? 'Paket konten tidak tersedia. Periksa file dan konfigurasi lokal.' : error.message }); return true; }
  };
}
