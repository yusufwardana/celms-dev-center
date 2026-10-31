#!/usr/bin/env node
// Read-only baseline readiness for a source tree that should produce a release.
// Writes nothing into the audited project. Output goes to Dev Center evidence only.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { readBuildState, buildFileManifest, manifestHash } from '../build-provenance.mjs';

const projectRoot = resolve(process.argv[2] ?? 'D:/Project/celms-prod');
const json = process.argv.includes('--json');

function phpVersion() {
  try {
    return execFileSync('php', ['-r', 'echo PHP_VERSION;'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

const state = readBuildState(projectRoot);
const files = buildFileManifest(projectRoot);
const php = phpVersion();
const checks = [];
const add = (id, ok, detail, severity = 'blocker') => checks.push({ id, ok, severity: ok ? 'ok' : severity, detail });

add('source_commit', Boolean(state.commit), state.commit ? `HEAD ${state.commit}` : 'tidak ada commit');
add('working_tree_clean', state.workingTreeClean, state.workingTreeClean ? 'tree bersih' : `${state.workingTreeChanges ?? '?'} perubahan belum di-commit`);
add('remote_configured', Boolean(state.remote), state.remote ?? 'tidak ada remote; commit tidak dapat direproduksi dari sumber lain');
add('release_tag', Boolean(state.tagsAtHead), state.tagsAtHead || 'tidak ada tag di HEAD; identitas rilis hanya dari manifest build');
add('composer_lock', Boolean(state.composerLock), state.composerLock ? `sha256 ${state.composerLock.slice(0, 12)}` : 'composer.lock tidak ada');
add('vendor_installed', state.vendorPresent, state.vendorPresent ? 'vendor/autoload.php ada' : 'vendor belum di-install (composer install wajib saat build)', 'warning');
add('php_available', Boolean(php), php ? `PHP ${php}` : 'php CLI tidak ada di PATH');
add('php_constraint', Boolean(state.phpRequirement), state.phpRequirement ? `require ${state.phpRequirement}` : 'composer.json tidak menyatakan versi PHP');
add('identity_files', files.length === 5, `${files.length}/5 berkas identitas ada`);
add('artifact_exists', false, 'belum ada artefak build untuk calon baseline ini');

const blockers = checks.filter(c => !c.ok && c.severity === 'blocker').map(c => c.id);
const warnings = checks.filter(c => !c.ok && c.severity === 'warning').map(c => c.id);

const result = {
  schema: 1,
  generated_at: new Date().toISOString(),
  project_root: projectRoot,
  commit: state.commit,
  branch: state.branch,
  version_config: files.find(f => f.path === 'config/version.php')?.sha256 ?? null,
  file_manifest_sha256: manifestHash(files),
  files,
  checks,
  blockers,
  warnings,
  verdict: blockers.length === 0 ? 'READY_FOR_BUILD' : 'BLOCKED',
  next_steps: blockers.length
    ? ['selesaikan blocker di atas', 'jalankan build dari commit bersih', 'hasilkan manifest build lewat build-provenance.mjs', 'minta approval founder atas artefak']
    : ['jalankan build reproducible dari commit ini', 'hasilkan manifest build', 'review artefak', 'approval founder'],
};

if (json) {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} else {
  console.log(`BASELINE READINESS: ${result.verdict}`);
  console.log(`project ${projectRoot} @ ${state.commit ?? 'unknown'}`);
  for (const check of checks) console.log(`${check.ok ? 'OK  ' : check.severity === 'warning' ? 'WARN' : 'STOP'} ${check.id.padEnd(20)} ${check.detail}`);
  if (blockers.length) console.log(`blockers: ${blockers.join(', ')}`);
}
process.exit(result.verdict === 'READY_FOR_BUILD' ? 0 : 2);
