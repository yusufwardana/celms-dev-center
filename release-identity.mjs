// Release Identity V2 — identifikasi rilis tersedia, terpasang lokal, dan berjalan live.
//
// Prinsip:
// - VERIFIED hanya bila bukti independen mencukupi: rilis approved + seluruh berkas allowlist cocok
//   + identitas deployment (commit/manifest) terbukti. Selain itu UNVERIFIED.
// - FILE DRIFT tidak pernah otomatis menjadi RELEASE MISMATCH.
// - OUTDATED / UP_TO_DATE hanya bila kedua sisi punya identitas dan urutan versi yang dapat dibuktikan.
// - Snapshot yang pernah tercatat invalid tidak dipakai untuk perbandingan aktif.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { RELEASE_FILES, localDeployment } from './release-monitor.mjs';
import { sampledMatches, snapshotIsInvalid } from './release-registry.mjs';

export const IDENTITY = Object.freeze({
  VERIFIED: 'VERIFIED',
  UNVERIFIED: 'UNVERIFIED',
  DRIFT: 'DRIFT',
  OUTDATED: 'OUTDATED',
  UP_TO_DATE: 'UP_TO_DATE',
  UNKNOWN: 'UNKNOWN',
  STALE: 'STALE',
});

function compareSemver(a, b) {
  const parse = value => String(value || '').split(/[.+-]/).map(part => Number.parseInt(part, 10)).filter(Number.isFinite);
  const left = parse(a);
  const right = parse(b);
  if (!left.length || !right.length) return null;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const l = left[index] ?? 0;
    const r = right[index] ?? 0;
    if (l !== r) return l < r ? -1 : 1;
  }
  return 0;
}

/** Versi tertinggi dari rilis APPROVED saja; tanpa itu hasilnya null (bukan tebakan). */
export function latestApprovedVersion(registry) {
  const approved = (registry?.releases || []).filter(item => item.approval?.status === 'APPROVED' && item.semver);
  if (!approved.length) return { version: null, release: null, reason: 'tidak ada rilis approved yang dapat dibuktikan' };
  const ordered = approved.slice().sort((a, b) => {
    const semver = compareSemver(b.semver, a.semver);
    if (semver !== null && semver !== 0) return semver;
    return String(b.buildTimestamp || '').localeCompare(String(a.buildTimestamp || ''));
  });
  return { version: ordered[0].semver, release: ordered[0], reason: null };
}

/**
 * Identifikasi rilis yang benar-benar terpasang di produksi lokal.
 * Commit workspace bukan identitas rilis dengan sendirinya, jadi kecocokan dihitung per berkas.
 */
export async function identifyLocalRelease({ projectRoot, registry }) {
  const local = await localDeployment(projectRoot);
  const liveFiles = (local.fingerprint || []).map(entry => ({ path: entry.path, sha256: entry.sha256 }));
  const candidates = (registry?.releases || []).map(release => {
    const sample = sampledMatches(release.fingerprint, liveFiles);
    return { releaseId: release.releaseId, semver: release.semver, approval: release.approval.status, matched: sample.matched, compared: sample.compared, details: sample.details };
  }).sort((a, b) => b.matched - a.matched);

  const best = candidates[0] ?? null;
  const fullMatch = best && best.compared > 0 && best.matched === best.compared;
  const approvedRelease = best ? (registry.releases || []).find(item => item.releaseId === best.releaseId) : null;
  const commitProven = Boolean(approvedRelease?.commit) && Boolean(local.git?.commit) && (
    local.git.commit.startsWith(approvedRelease.commit) || approvedRelease.commit.startsWith(local.git.commit)
  );

  let status = IDENTITY.UNVERIFIED;
  let reason;
  if (!best || best.compared === 0) {
    reason = 'rilis tidak punya fingerprint berkas yang dapat dibandingkan';
  } else if (!fullMatch) {
    reason = `hanya ${best.matched}/${best.compared} berkas cocok dengan kandidat ${best.releaseId}`;
  } else if (approvedRelease?.approval?.status !== 'APPROVED') {
    reason = `berkas cocok dengan ${best.releaseId}, tetapi rilis itu tidak approved`;
  } else if (!commitProven) {
    reason = `berkas cocok dengan ${best.releaseId}, tetapi commit build tidak dapat dibuktikan`;
  } else {
    status = IDENTITY.VERIFIED;
    reason = `seluruh ${best.compared} berkas allowlist cocok dan commit build terbukti`;
  }

  return {
    root: projectRoot,
    version: local.version,
    build: local.build,
    releaseDate: local.releaseDate,
    versionSource: local.source,
    commit: local.git?.commit ?? null,
    branch: local.git?.branch ?? null,
    dirtyFiles: local.git?.dirty ?? null,
    fingerprint: local.fingerprint,
    fingerprintDigest: local.fingerprintDigest,
    status,
    reason,
    confidence: best && best.compared ? `${best.matched}/${best.compared} berkas` : 'tidak ada bukti',
    candidate: best ? { releaseId: best.releaseId, semver: best.semver, matched: best.matched, compared: best.compared } : null,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Identifikasi rilis yang berjalan di hosting live berdasarkan snapshot cPanel.
 * Snapshot invalid/stale tidak dipakai. Kecocokan 5/5 hanya "kandidat sampled-file match".
 */
export function identifyLiveRelease({ snapshot, invalidations = [], registry, stale = false, maxAgeMs = 3 * 5 * 60 * 1000, now = Date.now() }) {
  if (!snapshot?.observedAt) {
    return { status: IDENTITY.UNKNOWN, reason: 'belum ada snapshot live', candidate: null, confidence: 'tidak ada bukti', checkedAt: new Date().toISOString() };
  }
  if (snapshotIsInvalid(snapshot, invalidations)) {
    return {
      status: IDENTITY.STALE,
      reason: `snapshot ${snapshot.observedAt} ditandai INVALID (bukan bukti live) dan tidak dipakai`,
      candidate: null,
      confidence: 'tidak ada bukti',
      observedAt: snapshot.observedAt,
      checkedAt: new Date().toISOString(),
    };
  }
  const age = now - Date.parse(snapshot.observedAt);
  const expired = Number.isFinite(age) ? age > maxAgeMs : true;
  if (stale || expired) {
    return {
      status: IDENTITY.STALE,
      reason: `snapshot ${snapshot.observedAt} lebih tua dari ambang (${Math.round(maxAgeMs / 60000)} menit)`,
      candidate: null,
      confidence: 'tidak ada bukti',
      observedAt: snapshot.observedAt,
      checkedAt: new Date().toISOString(),
    };
  }

  const files = (snapshot.files || []).map(file => ({ path: file.path || file.file, sha256: file.sha256 }));
  const candidates = (registry?.releases || []).map(release => {
    const sample = sampledMatches(release.fingerprint, files);
    return { releaseId: release.releaseId, semver: release.semver, approval: release.approval.status, matched: sample.matched, compared: sample.compared, details: sample.details };
  }).sort((a, b) => b.matched - a.matched);

  const best = candidates[0] ?? null;
  const full = best && best.compared > 0 && best.matched === best.compared;
  const approved = best ? (registry.releases || []).find(item => item.releaseId === best.releaseId)?.approval.status === 'APPROVED' : false;

  let status = IDENTITY.UNVERIFIED;
  let reason;
  if (!best || best.compared === 0) reason = 'tidak ada fingerprint rilis yang dapat dibandingkan dengan berkas live';
  else if (!full) reason = `${best.matched}/${best.compared} berkas live cocok dengan kandidat ${best.releaseId}`;
  else if (!approved) reason = `5/5 berkas cocok dengan ${best.releaseId}, tetapi rilis itu tidak approved`;
  else reason = '5/5 berkas cocok dan rilis approved, namun identitas deployment live tetap butuh bukti independen (header/manifest)';

  return {
    status,
    reason,
    observedAt: snapshot.observedAt,
    sample: best,
    // Kandidat berbasis sampled-file, bukan bukti seluruh deployment identik.
    candidate: best && best.compared ? { releaseId: best.releaseId, semver: best.semver, matched: best.matched, compared: best.compared, basis: 'sampled-file match' } : null,
    confidence: best && best.compared ? `${best.matched}/${best.compared} berkas (sampled)` : 'tidak ada bukti',
    checkedAt: new Date().toISOString(),
  };
}

/** Mesin perbandingan: status dibedakan eksplisit, tidak ada tebakan. */
export function compareReleaseIdentity({ registry, local, live }) {
  const latest = latestApprovedVersion(registry);
  // Urutan versi hanya sah bila sisi itu sendiri sudah VERIFIED.
  const localOrder = local?.status === IDENTITY.VERIFIED && latest.version
    ? compareSemver(local.version, latest.version)
    : null;
  const liveOrder = live?.status === IDENTITY.VERIFIED && live?.version && latest.version
    ? compareSemver(live.version, latest.version)
    : null;

  const updateAvailable = {
    local: localOrder === null ? IDENTITY.UNKNOWN : (localOrder < 0 ? 'AVAILABLE' : 'NONE'),
    live: liveOrder === null ? IDENTITY.UNKNOWN : (liveOrder < 0 ? 'AVAILABLE' : 'NONE'),
  };

  const localState = local?.status === IDENTITY.VERIFIED
    ? (localOrder === null ? IDENTITY.UNKNOWN : localOrder < 0 ? IDENTITY.OUTDATED : localOrder === 0 ? IDENTITY.UP_TO_DATE : IDENTITY.UNKNOWN)
    : (local?.status ?? IDENTITY.UNKNOWN);
  const liveState = live?.status === IDENTITY.VERIFIED
    ? (liveOrder === null ? IDENTITY.UNKNOWN : liveOrder < 0 ? IDENTITY.OUTDATED : liveOrder === 0 ? IDENTITY.UP_TO_DATE : IDENTITY.UNKNOWN)
    : (live?.status ?? IDENTITY.UNKNOWN);

  const driftStatus = local?.status === IDENTITY.VERIFIED || live?.status === IDENTITY.VERIFIED
    ? IDENTITY.UNKNOWN
    : IDENTITY.DRIFT;

  return {
    latestApproved: latest.version ? { version: latest.version, releaseId: latest.release?.releaseId ?? null, approvedAt: latest.release?.approval?.approvedAt ?? null } : { version: null, status: IDENTITY.UNKNOWN, reason: latest.reason },
    local: { state: localState, identity: local?.status ?? IDENTITY.UNKNOWN, version: local?.version ?? null, build: local?.build ?? null, commit: local?.commit ?? null, reason: local?.reason ?? null, confidence: local?.confidence ?? 'tidak ada bukti' },
    live: { state: liveState, identity: live?.status ?? IDENTITY.UNKNOWN, version: null, candidate: live?.candidate ?? null, reason: live?.reason ?? null, confidence: live?.confidence ?? 'tidak ada bukti', observedAt: live?.observedAt ?? null },
    updateAvailable,
    // Tanpa dua identitas VERIFIED, mismatch tetap UNKNOWN. FILE DRIFT hanya dilaporkan sebagai drift.
    mismatch: IDENTITY.UNKNOWN,
    mismatchReason: 'release mismatch butuh identitas lokal dan live yang VERIFIED serta urutan rilis yang terbukti',
    fileDrift: live?.candidate ? IDENTITY.DRIFT : IDENTITY.UNKNOWN,
    deploymentConfidence: {
      local: local?.confidence ?? 'tidak ada bukti',
      live: live?.confidence ?? 'tidak ada bukti',
      independentEvidence: Boolean(live?.status === IDENTITY.VERIFIED),
    },
    lastVerification: {
      local: local?.checkedAt ?? null,
      live: live?.checkedAt ?? null,
      snapshot: live?.observedAt ?? null,
    },
    checkedAt: new Date().toISOString(),
    states: Object.values(IDENTITY),
  };
}

/** Orkestrasi: registry + lokal + live dari snapshot yang sudah divalidasi. */
export async function buildReleaseIdentity({ releasesRoot, projectRoot, snapshot, invalidations = [], stale = false, verifyArtifacts = false, registry = null, now = Date.now() }) {
  const { buildReleaseRegistry } = await import('./release-registry.mjs');
  const inventory = registry ?? await buildReleaseRegistry({ releasesRoot, verifyArtifacts });
  const local = await identifyLocalRelease({ projectRoot, registry: inventory });
  const live = identifyLiveRelease({ snapshot, invalidations, registry: inventory, stale, now });
  return { registry: inventory, local, live, comparison: compareReleaseIdentity({ registry: inventory, local, live }), checkedAt: new Date().toISOString() };
}

export async function readJsonFile(target) {
  try {
    return JSON.parse(await readFile(path.resolve(target), 'utf8'));
  } catch {
    return null;
  }
}

export { RELEASE_FILES };
