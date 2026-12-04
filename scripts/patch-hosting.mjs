#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseEnvFile, defaultSecretPath } from '../cpanel-activation-gate.mjs';
import { collectorConfigFromEnv } from '../cpanel-collector.mjs';
import { captureHostingBaseline } from '../hosting-baseline.mjs';
const options = {};
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 2) options[args[i].replace(/^--/, '')] = args[i + 1];
try {
  const config = collectorConfigFromEnv(
    parseEnvFile(
      await readFile(process.env.CELMS_CPANEL_ENV_FILE || defaultSecretPath(process.env), 'utf8'),
    ),
  );
  const root =
    options.data ||
    process.env.CELMS_PATCH_DATA ||
    path.join(process.env.LOCALAPPDATA, 'CELMS-Dev-Center', 'data', 'patches');
  const result = await captureHostingBaseline({
    config,
    releaseRoot: options.releases || 'D:/Project/celms-releases',
    baselineRoot: path.join(root, 'baselines'),
    id:
      options.id ||
      'hosting-' +
        new Date()
          .toISOString()
          .replace(/[-:.TZ]/g, '')
          .slice(0, 14),
    onProgress: (n, total) => console.error(`Snapshot ${n}/${total}`),
  });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
