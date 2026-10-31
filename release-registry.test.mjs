// Release Registry tests: approval, artifact checksum, file manifest, invalid snapshot evidence.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReleaseRegistry, sampledMatches, snapshotIsInvalid, readSnapshotInvalidations } from './release-registry.mjs';

const sha = (buffer) => createHash('sha256').update(buffer).digest('hex');

function releaseFixture({ releaseId = '20260101-000000', approved = true, approvedBy = 'Founder', approvedAt = '2026-01-02T00:00:00Z', commit = 'abcdef1', artifactName = 'artifact.zip', artifactContent = 'zip-bytes', declaredArtifactHash = null, fileOverrides = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'celms-rel-'));
  const dir = join(root, releaseId);
  const app = join(dir, 'application');
  mkdirSync(app, { recursive: true });
  const files = [];
  for (const [filePath, content] of Object.entries({ 'composer.json': '{"name":"celms"}', 'routes/web.php': '<?php // routes', ...fileOverrides })) {
    const target = join(app, filePath);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content);
    files.push({ path: filePath, sha256: sha(Buffer.from(content)), bytes: Buffer.byteLength(content) });
  }
  writeFileSync(join(dir, artifactName), artifactContent);
  writeFileSync(join(dir, 'release-manifest.json'), JSON.stringify({
    schema: 1,
    release_id: releaseId,
    version: '1.2',
    build: '1200',
    release_date: '2026-01-01',
    commit,
    approved,
    approved_at: approved ? approvedAt : null,
    approved_by: approved ? approvedBy : null,
    artifact: { name: artifactName, bytes: Buffer.byteLength(artifactContent), sha256: declaredArtifactHash ?? sha(Buffer.from(artifactContent)) },
    files,
  }));
  return { root, dir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('approved release with matching artifact and file manifest is APPROVED and verified', async () => {
  const fixture = releaseFixture();
  try {
    const approvals = mkdtempSync(join(tmpdir(), 'celms-appr-'));
    writeFileSync(join(approvals, '20260101-000000.json'), JSON.stringify({ release_id: '20260101-000000', founder_decision: { decision: 'APPROVED', decided_by: 'Founder', decided_at: '2026-01-02T00:00:00Z' } }));
    const registry = await buildReleaseRegistry({ releasesRoot: fixture.root, approvalsRoot: approvals });
    const entry = registry.releases[0];
    assert.equal(entry.approval.status, 'APPROVED');
    assert.equal(entry.approval.approvedBy, 'Founder');
    assert.equal(entry.artifact.status, 'verified');
    assert.equal(entry.fileManifest.status, 'verified');
    assert.equal(entry.fileManifest.matched, entry.fileManifest.expected);
    assert.equal(registry.counts.approved, 1);
  } finally {
    fixture.cleanup();
  }
});

test('approved flag without approver or timestamp stays UNVERIFIED', async () => {
  const fixture = releaseFixture({ approvedBy: null, approvedAt: null });
  try {
    const registry = await buildReleaseRegistry({ releasesRoot: fixture.root });
    assert.equal(registry.releases[0].approval.status, 'UNVERIFIED');
    assert.match(registry.releases[0].reasons.join(' '), /approval record/);
    assert.equal(registry.latestApproved, null);
  } finally {
    fixture.cleanup();
  }
});

test('artifact checksum mismatch is reported, not silently accepted', async () => {
  const fixture = releaseFixture({ declaredArtifactHash: 'f'.repeat(64) });
  try {
    const registry = await buildReleaseRegistry({ releasesRoot: fixture.root });
    const entry = registry.releases[0];
    assert.equal(entry.artifact.status, 'mismatch');
    assert.match(entry.reasons.join(' '), /sha256 artefak berbeda/);
  } finally {
    fixture.cleanup();
  }
});

test('tampered release file breaks the file manifest verdict', async () => {
  const fixture = releaseFixture();
  try {
    writeFileSync(join(fixture.dir, 'application/routes/web.php'), '<?php // changed after manifest');
    const registry = await buildReleaseRegistry({ releasesRoot: fixture.root });
    const entry = registry.releases[0];
    assert.equal(entry.fileManifest.status, 'partial');
    assert.equal(entry.fileManifest.mismatches[0].path, 'routes/web.php');
  } finally {
    fixture.cleanup();
  }
});

test('a directory without a manifest is inventoried but never approved', async () => {
  const root = mkdtempSync(join(tmpdir(), 'celms-rel-'));
  mkdirSync(join(root, '20260101-000000'), { recursive: true });
  try {
    const registry = await buildReleaseRegistry({ releasesRoot: root });
    assert.equal(registry.releases.length, 1);
    assert.equal(registry.releases[0].approval.status, 'UNVERIFIED');
    assert.equal(registry.releases[0].artifact.status, 'missing');
    assert.equal(registry.latestApproved, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('latest approved is chosen by approval time, not by version number or folder name', async () => {
  const older = releaseFixture({ releaseId: '20260101-000000', approvedAt: '2026-01-02T00:00:00Z' });
  const newer = releaseFixture({ releaseId: '20251231-000000', approvedAt: '2026-02-01T00:00:00Z' });
  try {
    const approvals = mkdtempSync(join(tmpdir(), 'celms-appr-'));
    writeFileSync(join(approvals, '20260101-000000.json'), JSON.stringify({ founder_decision: { decision: 'APPROVED', decided_by: 'Founder', decided_at: '2026-01-02T00:00:00Z' } }));
    writeFileSync(join(approvals, '20251231-000000.json'), JSON.stringify({ founder_decision: { decision: 'APPROVED', decided_by: 'Founder', decided_at: '2026-02-01T00:00:00Z' } }));
    const { cpSync } = await import('node:fs');
    cpSync(newer.dir, join(older.root, '20251231-000000'), { recursive: true });
    const merged = await buildReleaseRegistry({ releasesRoot: older.root, approvalsRoot: approvals });
    assert.equal(merged.counts.approved, 2);
    assert.equal(merged.latestApproved.releaseId, '20251231-000000');
    rmSync(approvals, { recursive: true, force: true });
  } finally {
    older.cleanup();
    newer.cleanup();
  }
});

test('sampledMatches only compares allowlisted files present on both sides', () => {
  const fingerprint = [{ path: 'composer.json', sha256: 'a' }, { path: 'routes/web.php', sha256: 'b' }, { path: 'not-allowlisted.txt', sha256: 'c' }];
  const live = [{ path: 'composer.json', sha256: 'a' }, { path: 'routes/web.php', sha256: 'x' }];
  const sample = sampledMatches(fingerprint, live);
  assert.equal(sample.compared, 2);
  assert.equal(sample.matched, 1);
  assert.equal(sample.details.some((item) => item.path === 'not-allowlisted.txt'), false);
});

test('an invalidated snapshot is recognised by its observation time', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'celms-inv-'));
  const target = join(dir, 'invalidations.json');
  writeFileSync(target, JSON.stringify({ invalidations: [{ observedAt: '2026-10-31T22:15:00+07:00', status: 'INVALID' }] }));
  try {
    const { invalidations, status } = await readSnapshotInvalidations(target);
    assert.equal(status, 'present');
    assert.equal(snapshotIsInvalid({ observedAt: '2026-10-31T22:15:00+07:00' }, invalidations), true);
    assert.equal(snapshotIsInvalid({ observedAt: '2026-10-31T16:09:11.996Z' }, invalidations), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('missing invalidation file does not crash and treats nothing as invalid', async () => {
  const { invalidations, status } = await readSnapshotInvalidations(join(tmpdir(), 'nope-celms.json'));
  assert.equal(status, 'missing');
  assert.deepEqual(invalidations, []);
});

test('approval needs an explicit founder decision, not a manifest flag', async () => {
  const fixture = releaseFixture();
  const approvals = mkdtempSync(join(tmpdir(), 'celms-appr-'));
  try {
    const registry = await buildReleaseRegistry({ releasesRoot: fixture.root, approvalsRoot: approvals });
    assert.equal(registry.releases[0].approval.recordStatus, 'missing');
    assert.equal(registry.releases[0].approval.status, 'UNVERIFIED');
    assert.match(registry.releases[0].reasons.join(' '), /approval record/);
  } finally {
    fixture.cleanup();
    rmSync(approvals, { recursive: true, force: true });
  }
});

test('an empty founder decision keeps the release UNVERIFIED even with verified metadata', async () => {
  const fixture = releaseFixture();
  const approvals = mkdtempSync(join(tmpdir(), 'celms-appr-'));
  try {
    writeFileSync(join(approvals, '20260101-000000.json'), JSON.stringify({
      release_id: '20260101-000000',
      metadata_verified: { artifact: { checksum: 'verified' } },
      founder_decision: { decision: null, decided_by: null, decided_at: null },
    }));
    const registry = await buildReleaseRegistry({ releasesRoot: fixture.root, approvalsRoot: approvals });
    const entry = registry.releases[0];
    assert.equal(entry.approval.status, 'UNVERIFIED');
    assert.equal(entry.approval.founderDecision, null);
    assert.equal(entry.metadataVerified.artifact.checksum, 'verified');
  } finally {
    fixture.cleanup();
    rmSync(approvals, { recursive: true, force: true });
  }
});

test('only a founder APPROVED decision with author and date marks the release approved', async () => {
  const fixture = releaseFixture();
  const approvals = mkdtempSync(join(tmpdir(), 'celms-appr-'));
  try {
    writeFileSync(join(approvals, '20260101-000000.json'), JSON.stringify({
      release_id: '20260101-000000',
      founder_decision: { decision: 'APPROVED', decided_by: 'Yusuf Wardana', decided_at: '2026-02-01T00:00:00Z' },
    }));
    const registry = await buildReleaseRegistry({ releasesRoot: fixture.root, approvalsRoot: approvals });
    assert.equal(registry.releases[0].approval.status, 'APPROVED');
    assert.equal(registry.releases[0].approval.approvedBy, 'Yusuf Wardana');
    assert.equal(registry.latestApproved.releaseId, '20260101-000000');
  } finally {
    fixture.cleanup();
    rmSync(approvals, { recursive: true, force: true });
  }
});
