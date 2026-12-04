import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { captureHostingBaseline } from './hosting-baseline.mjs';
test('hosting snapshot preserves binary bytes and never stores the environment', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hosting-base-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const publicKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({
    type: 'spki',
    format: 'pem',
  });
  const files = {
    'storage/app/installed-release.json': Buffer.from(JSON.stringify({version:'1.1.1'})),
    'app/Test.php': Buffer.from('<?php // é'),
    'config/version.php': Buffer.from("<?php return ['app' => env('APP_VERSION', '1.1')];"),
    'public/book.png': Buffer.from([0, 255, 128, 13, 10]),
    'composer.json': Buffer.from('{}'),
    'composer.lock': Buffer.from('{}'),
    'app/Services/SystemUpdateService.php': Buffer.from('baseline_files installed-release.json'),
  };
  const fake = async (url) => {
    const endpoint = url.pathname.split('/').at(-1),
      dir = url.searchParams.get('dir').replace('/application', '').replace(/^\//, ''),
      file = url.searchParams.get('file');
    let data;
    if (endpoint === 'list_files') {
      const seen = new Set();
      data = [];
      for (const [p, b] of Object.entries(files)) {
        if (!p.startsWith(dir + '/')) continue;
        const rest = p.slice(dir.length + 1),
          name = rest.split('/')[0];
        if (seen.has(name)) continue;
        seen.add(name);
        data.push({
          file: name,
          type: rest.includes('/') ? 'dir' : 'file',
          size: b.length,
          mtime: '1',
        });
      }
    } else {
      assert.equal(url.searchParams.get('update_html_document_encoding'), '0');
      data = {
        content:
          file === '.env'
            ? `APP_VERSION=1.1\nUPDATE_PUBLIC_KEY="${publicKey}"\nDB_PASSWORD=never-store-this`
            : files[(dir ? dir + '/' : '') + file]?.toString('latin1'),
      };
    }
    return {
      ok: true,
      json: async () => ({
        status: endpoint === 'get_file_content' && data?.content === undefined ? 0 : 1,
        data,
      }),
    };
  };
  const r = await captureHostingBaseline({
    config: {
      host: 'https://example.test:2083',
      user: 'u',
      token: 'secret',
      appRoot: '/application',
    },
    releaseRoot: path.join(root, 'releases'),
    baselineRoot: path.join(root, 'baselines'),
    id: 'fixture',
    fetchImpl: fake,
  });
  assert.equal(r.version, '1.1.1');
  assert.equal(r.evidence.keyConfigured, true);
  assert.deepEqual(
    await readFile(path.join(r.snapshotPath, 'public/book.png')),
    files['public/book.png'],
  );
  await assert.rejects(readFile(path.join(r.snapshotPath, '.env')));
  assert.equal(JSON.stringify(r).includes('never-store-this'), false);
});
