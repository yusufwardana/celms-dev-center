#!/usr/bin/env node
import { validateCandidate } from '../patch-validation.mjs';
import { captureBaseline, loadBaseline, inspectPatch, buildPatch } from '../patch-builder.mjs';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { generateKeyPairSync } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
const args = process.argv.slice(2),
  command = args.shift(),
  options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!args[i]?.startsWith('--') || args[i + 1] === undefined)
    throw new Error('Gunakan --nama nilai.');
  options[args[i].slice(2)] = args[i + 1];
}
const data =
  options.data ||
  process.env.CELMS_PATCH_DATA ||
  path.join(process.env.LOCALAPPDATA || os.homedir(), 'CELMS-Dev-Center', 'data', 'patches');
const baselineRoot = path.join(data, 'baselines');
const key =
  options.key ||
  process.env.CELMS_PATCH_PRIVATE_KEY ||
  path.join(data, 'keys', 'update-private.pem');
try {
  if (command === 'keygen') {
    await mkdir(path.dirname(key), { recursive: true });
    const pair = generateKeyPairSync('rsa', { modulusLength: 3072 });
    await writeFile(key, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), {
      flag: 'wx',
      mode: 0o600,
    });
    await writeFile(key + '.public.pem', pair.publicKey.export({ type: 'spki', format: 'pem' }), {
      flag: 'wx',
      mode: 0o644,
    });
    console.log(JSON.stringify({ publicKeyPath: key + '.public.pem' }));
  } else if (command === 'validate') {
    console.log(
      JSON.stringify(
        await validateCandidate({
          sourceRoot: options.source,
          outputRoot: path.join(data, 'test-runs'),
        }),
      ),
    );
  } else if (command === 'baseline') {
    console.log(
      JSON.stringify(
        await captureBaseline({
          sourceRoot: options.source,
          outputRoot: baselineRoot,
          id: options.id,
          version: options.version,
          origin: options.origin || 'manual filesystem snapshot',
        }),
      ),
    );
  } else if (command === 'inspect' || command === 'build') {
    const baseline = await loadBaseline(baselineRoot, options.baseline);
    const settings = { sourceRoot: options.source, baseline };
    if (command === 'inspect') console.log(JSON.stringify(await inspectPatch(settings)));
    else {
      const result = await buildPatch({
        ...settings,
        version: options.version,
        description: options.description || '',
        privateKeyPath: key,
        outputRoot: options.output || path.join(data, 'packages'),
        expectedDigest: options.digest || null,
        evidenceRoot: path.join(data, 'test-runs'),
        requireTests: options['allow-untested'] !== 'yes',
      });
      delete result.signature;
      delete result.manifest;
      console.log(JSON.stringify(result));
    }
  } else
    throw new Error(
      'Perintah: keygen | validate --source PATH | baseline --source PATH --id ID --version X.Y.Z | inspect --source PATH --baseline ID | build --source PATH --baseline ID --version X.Y.Z. Opsi umum: --data PATH --key PATH --output PATH.',
    );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
