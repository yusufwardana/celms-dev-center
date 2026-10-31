// Release Identity V2 tests: state machine for identity, drift vs mismatch, update availability.

import test from 'node:test';
import assert from 'node:assert/strict';
import { identifyLiveRelease, compareReleaseIdentity, latestApprovedVersion, IDENTITY } from './release-identity.mjs';

const FILES = ['composer.json', 'composer.lock', 'config/version.php', 'public/index.php', 'routes/web.php'];

function fingerprint(prefix = 'a') {
  return FILES.map((path, index) => ({ path, sha256: `${prefix}${index}`.padEnd(8, '0') }));
}

function release({ releaseId = '20260101-000000', semver = '1.2', approved = true, commit = 'abcdef1', fp = 'a' } = {}) {
  return {
    releaseId,
    semver,
    build: '1200',
    buildTimestamp: '2026-01-01',
    commit,
    approval: { status: approved ? 'APPROVED' : 'UNVERIFIED', approvedAt: approved ? '2026-01-02T00:00:00Z' : null, approvedBy: approved ? 'Founder' : null },
    fingerprint: fingerprint(fp),
  };
}

function snapshot(fp = 'a', observedAt = new Date().toISOString()) {
  return { observedAt, files: fingerprint(fp).map((file) => ({ path: file.path, sha256: file.sha256 })) };
}

test('live 5/5 file match stays UNVERIFIED without independent deployment evidence', () => {
  const live = identifyLiveRelease({ snapshot: snapshot('a'), registry: { releases: [release()] } });
  assert.equal(live.status, IDENTITY.UNVERIFIED);
  assert.equal(live.candidate.matched, 5);
  assert.match(live.candidate.basis, /sampled-file/);
  assert.match(live.reason, /bukti independen|approved/);
});

test('live file mismatch reports sampled counts, never VERIFIED', () => {
  const live = identifyLiveRelease({ snapshot: snapshot('b'), registry: { releases: [release()] } });
  assert.equal(live.status, IDENTITY.UNVERIFIED);
  assert.equal(live.candidate.matched, 0);
  assert.equal(live.candidate.compared, 5);
});

test('an invalidated snapshot is STALE and never used for comparison', () => {
  const observedAt = '2026-10-31T22:15:00+07:00';
  const live = identifyLiveRelease({ snapshot: snapshot('a', observedAt), invalidations: [{ observedAt }], registry: { releases: [release()] } });
  assert.equal(live.status, IDENTITY.STALE);
  assert.equal(live.candidate, null);
  assert.match(live.reason, /INVALID/);
});

test('an aged snapshot is STALE by threshold', () => {
  const observedAt = '2026-10-31T10:00:00.000Z';
  const live = identifyLiveRelease({ snapshot: snapshot('a', observedAt), registry: { releases: [release()] }, now: Date.parse('2026-10-31T11:00:00.000Z') });
  assert.equal(live.status, IDENTITY.STALE);
  assert.match(live.reason, /lebih tua/);
});

test('no snapshot means UNKNOWN, not an empty success', () => {
  const live = identifyLiveRelease({ snapshot: null, registry: { releases: [] } });
  assert.equal(live.status, IDENTITY.UNKNOWN);
});

test('latest approved version ignores unapproved releases', () => {
  const registry = { releases: [release({ releaseId: 'x', semver: '9.9', approved: false }), release({ releaseId: 'y', semver: '1.2', approved: true })] };
  const latest = latestApprovedVersion(registry);
  assert.equal(latest.version, '1.2');
  assert.equal(latest.release.releaseId, 'y');
  assert.equal(latestApprovedVersion({ releases: [release({ approved: false })] }).version, null);
});

test('mismatch stays UNKNOWN and drift is reported separately', () => {
  const registry = { releases: [release()] };
  const local = { status: IDENTITY.UNVERIFIED, version: '1.1', build: '1000', commit: 'abcdef1', confidence: '2/5 berkas', reason: 'partial' };
  const live = identifyLiveRelease({ snapshot: snapshot('b'), registry });
  const comparison = compareReleaseIdentity({ registry, local, live });
  assert.equal(comparison.mismatch, IDENTITY.UNKNOWN);
  assert.equal(comparison.updateAvailable.local, IDENTITY.UNKNOWN);
  assert.equal(comparison.updateAvailable.live, IDENTITY.UNKNOWN);
  assert.equal(comparison.local.state, IDENTITY.UNVERIFIED);
});

test('verified local older than latest approved becomes OUTDATED with update available', () => {
  const registry = { releases: [release({ semver: '1.2' })] };
  const local = { status: IDENTITY.VERIFIED, version: '1.1', build: '1000', commit: 'abcdef1', confidence: '5/5 berkas' };
  const live = identifyLiveRelease({ snapshot: snapshot('a'), registry });
  const comparison = compareReleaseIdentity({ registry, local, live });
  assert.equal(comparison.local.state, IDENTITY.OUTDATED);
  assert.equal(comparison.updateAvailable.local, 'AVAILABLE');
});

test('verified local equal to latest approved is UP_TO_DATE', () => {
  const registry = { releases: [release({ semver: '1.2' })] };
  const local = { status: IDENTITY.VERIFIED, version: '1.2', build: '1200', commit: 'abcdef1', confidence: '5/5 berkas' };
  const comparison = compareReleaseIdentity({ registry, local, live: { status: IDENTITY.UNVERIFIED } });
  assert.equal(comparison.local.state, IDENTITY.UP_TO_DATE);
  assert.equal(comparison.updateAvailable.local, 'NONE');
});

test('no approved release means latest approved is UNKNOWN and no update claim is possible', () => {
  const registry = { releases: [release({ approved: false })] };
  const comparison = compareReleaseIdentity({ registry, local: { status: IDENTITY.UNVERIFIED }, live: { status: IDENTITY.UNKNOWN } });
  assert.equal(comparison.latestApproved.version, null);
  assert.equal(comparison.latestApproved.status, IDENTITY.UNKNOWN);
  assert.equal(comparison.updateAvailable.local, IDENTITY.UNKNOWN);
});

test('every declared status is part of the comparison vocabulary', () => {
  const comparison = compareReleaseIdentity({ registry: { releases: [] }, local: null, live: null });
  for (const state of ['VERIFIED', 'UNVERIFIED', 'DRIFT', 'OUTDATED', 'UP_TO_DATE', 'UNKNOWN', 'STALE']) {
    assert.equal(comparison.states.includes(state), true, `${state} missing`);
  }
});
