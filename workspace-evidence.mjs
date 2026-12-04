import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { inventory, loadBaseline } from './patch-builder.mjs';
import { validationEvidence } from './patch-validation.mjs';
export async function workspaceEvidence({ projectRoot, dataRoot, now = new Date() }) {
  const current = await inventory(projectRoot);
  const observed = [];
  try {
    for (const e of await readdir(path.join(dataRoot, 'baselines'), { withFileTypes: true })) {
      if (!e.isDirectory() || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(e.name)) continue;
      try {
        const b = await loadBaseline(path.join(dataRoot, 'baselines'), e.name);
        if (b.evidence?.source?.startsWith('cPanel read-only') && b.evidence?.observedAt)
          observed.push(b);
      } catch {}
    }
  } catch {}
  observed.sort((a, b) => b.evidence.observedAt.localeCompare(a.evidence.observedAt));
  const latest = observed[0];
  const age = latest ? now - Date.parse(latest.evidence.observedAt) : null;
  const stale = age === null || age < 0 || age > 24 * 60 * 60 * 1000;
  const tests = await validationEvidence(
    path.join(dataRoot, 'test-runs'),
    current.digest,
    projectRoot,
  );
  return {
    checkedAt: now.toISOString(),
    local: { digest: current.digest, fileCount: Object.keys(current.files).length },
    hosting: latest
      ? {
          id: latest.id,
          version: latest.version,
          digest: latest.digest,
          observedAt: latest.evidence.observedAt,
          source: latest.evidence.source,
          stale,
          keyConfigured: latest.evidence.keyConfigured,
        }
      : null,
    comparison: {
      state: !latest ? 'unknown' : current.digest === latest.digest ? 'match' : 'different',
      detail: !latest
        ? 'Ambil snapshot hosting untuk mulai membandingkan.'
        : current.digest === latest.digest
          ? 'Kode lokal identik dengan snapshot hosting.'
          : 'Ada perbedaan kode antara lokal dan snapshot hosting.',
    },
    tests: tests
      ? { status: tests.status, summary: tests.summary, finishedAt: tests.finishedAt }
      : null,
  };
}
