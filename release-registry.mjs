// Release Registry — inventaris rilis CELMS dari artefak di disk.
//
// Aturan bukti:
// - ZIP, tag, nama folder, atau versi tertinggi TIDAK otomatis berarti release approved.
// - Approved hanya bila manifest menyatakan approved + ada approved_by + approved_at.
// - Checksum artefak dan hash berkas hanya dinyatakan verified bila dihitung ulang dari disk.
// - Field yang tidak dapat dibuktikan dibiarkan null dengan alasan eksplisit.

import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { RELEASE_FILES, MANIFEST_NAME, readManifest, listReleases } from './release-monitor.mjs';

export const APPROVAL = Object.freeze({ APPROVED: 'APPROVED', UNVERIFIED: 'UNVERIFIED' });
export const REGISTRY_CHANNEL_UNKNOWN = 'unverified';
export const DEFAULT_APPROVALS_ROOT = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'docs', 'approvals', 'releases');

/**
 * Approval record memisahkan metadata terverifikasi (hasil audit) dari keputusan founder.
 * Rilis hanya APPROVED bila founder_decision.decision === 'APPROVED' dan ada decided_by/decided_at.
 * Manifest `approved: true` saja TIDAK cukup.
 */
export async function loadApprovalRecord(approvalsRoot, releaseId) {
  const target = path.join(approvalsRoot || DEFAULT_APPROVALS_ROOT, releaseId + '.json');
  try {
    const record = JSON.parse(await readFile(target, 'utf8'));
    const decision = record?.founder_decision ?? null;
    const approved = decision?.decision === 'APPROVED' && Boolean(decision.decided_by) && Boolean(decision.decided_at);
    return { status: 'present', path: target, record, approved, decision };
  } catch {
    return { status: 'missing', path: target, record: null, approved: false, decision: null };
  }
}

async function sha256(target) {
  const content = await readFile(target);
  return { sha256: createHash('sha256').update(content).digest('hex'), bytes: content.length };
}

function exists(target) {
  return stat(target).then(() => true).catch(() => false);
}

/** Bandingkan hash berkas aplikasi rilis dengan manifest-nya sendiri. */
async function verifyFileManifest(entry) {
  const declared = Array.isArray(entry.manifest?.files) ? entry.manifest.files : [];
  if (!declared.length) {
    return { status: 'missing', checked: 0, matched: 0, mismatches: [], reason: 'manifest tidak memuat daftar hash berkas' };
  }
  const appRoot = path.join(entry.path, 'application');
  const mismatches = [];
  let matched = 0;
  let checked = 0;
  for (const file of declared) {
    if (!file?.path || !file?.sha256) continue;
    const target = path.join(appRoot, file.path);
    if (!(await exists(target))) {
      mismatches.push({ path: file.path, reason: 'file_absent' });
      continue;
    }
    checked += 1;
    const actual = (await sha256(target)).sha256;
    if (actual === file.sha256) matched += 1;
    else mismatches.push({ path: file.path, reason: 'hash_mismatch', declared: file.sha256.slice(0, 12), actual: actual.slice(0, 12) });
  }
  const expected = declared.filter(file => file?.path && file?.sha256).length;
  return {
    status: checked === expected && !mismatches.length ? 'verified' : 'partial',
    checked,
    matched,
    expected,
    mismatches,
    reason: mismatches.length ? 'sebagian berkas tidak cocok dengan manifest rilis' : null,
  };
}

async function verifyArtifact(entry, verifyArtifacts) {
  const artifact = entry.manifest?.artifact;
  if (!artifact?.name) return { status: 'missing', reason: 'manifest tidak mencatat artefak' };
  const target = path.join(entry.path, artifact.name);
  if (!(await exists(target))) return { status: 'missing', reason: `artefak ${artifact.name} tidak ada di direktori rilis` };
  if (!verifyArtifacts) return { status: 'declared', name: artifact.name, sha256: artifact.sha256 ?? null, bytes: artifact.bytes ?? null, reason: null };
  const actual = await sha256(target);
  const ok = artifact.sha256 ? actual.sha256 === artifact.sha256 : null;
  return {
    status: ok === null ? 'unverified' : ok ? 'verified' : 'mismatch',
    name: artifact.name,
    declared: artifact.sha256 ?? null,
    actual: actual.sha256,
    bytes: actual.bytes,
    reason: ok === null ? 'manifest tidak mencatat sha256 artefak' : ok ? null : 'sha256 artefak berbeda dari manifest',
  };
}

/** Satu entri registry dari satu direktori rilis. */
export async function buildRegistryEntry(entry, { verifyArtifacts = true, approvalRecord = null } = {}) {
  const manifest = entry.manifest;
  const reasons = [];

  if (entry.manifestStatus !== 'present' || !manifest) {
    return {
      releaseId: entry.releaseId,
      path: entry.path,
      semver: null,
      build: null,
      commit: null,
      buildTimestamp: null,
      artifact: { status: 'missing', reason: 'manifest rilis tidak ada atau tidak valid' },
      fileManifest: { status: 'missing', checked: 0, matched: 0, mismatches: [] },
      approval: { status: APPROVAL.UNVERIFIED, approvedAt: null, approvedBy: null },
      classification: 'UNKNOWN',
      commitOrigin: 'UNVERIFIED',
      deferral: null,
      channel: REGISTRY_CHANNEL_UNKNOWN,
      compatibility: null,
      reasons: [entry.reason || 'manifest rilis tidak ada'],
    };
  }

  const recordApproved = approvalRecord?.approved === true;
  const approved = recordApproved;
  const deferral = approvalRecord?.record?.deferral ?? null;
  const commitOrigin = approvalRecord?.record?.commit_origin === 'VERIFIED' && manifest.commit ? 'VERIFIED' : 'UNVERIFIED';
  const classification = approved
    ? 'APPROVED_RELEASE'
    : deferral?.decision === 'DEFERRED'
      ? 'HISTORICAL_RELEASE_CANDIDATE'
      : 'UNAPPROVED';
  if (!approved) {
    if (approvalRecord?.status === 'missing') reasons.push('belum ada approval record; status approval tidak dapat diklaim');
    else if (approvalRecord?.decision?.decision === 'REJECTED') reasons.push('founder menolak rilis ini pada approval record');
    else if (approvalRecord?.decision?.decision == null) reasons.push('approval record ada tetapi keputusan founder masih kosong');
    else reasons.push('approval record tidak memenuhi syarat decided_by/decided_at');
  }

  const artifact = await verifyArtifact({ ...entry, manifest }, verifyArtifacts);
  if (artifact.status === 'mismatch') reasons.push(artifact.reason);
  const fileManifest = await verifyFileManifest({ ...entry, manifest });
  if (fileManifest.mismatches.length) reasons.push(`${fileManifest.mismatches.length} berkas rilis tidak cocok dengan manifest`);
  if (!manifest.commit) reasons.push('commit asal rilis tidak tercatat pada manifest');

  return {
    releaseId: entry.releaseId,
    path: entry.path,
    semver: manifest.version ?? null,
    build: manifest.build ?? null,
    commit: manifest.commit ?? null,
    buildTimestamp: manifest.releaseDate ?? null,
    buildTimestampSource: manifest.releaseDate ? 'manifest.release_date' : null,
    artifact,
    fileManifest,
    classification,
    commitOrigin,
    deferral,
    approval: {
      status: approved ? APPROVAL.APPROVED : APPROVAL.UNVERIFIED,
      approvedAt: recordApproved ? approvalRecord.decision.decided_at : null,
      approvedBy: recordApproved ? approvalRecord.decision.decided_by : null,
      recordPath: approvalRecord?.path ?? null,
      recordStatus: approvalRecord?.status ?? 'missing',
      founderDecision: approvalRecord?.decision?.decision ?? null,
      manifestSelfApproved: manifest.approved === true,
    },
    metadataVerified: approvalRecord?.record?.metadata_verified ?? null,
    channel: typeof manifest.channel === 'string' && manifest.channel.trim() ? manifest.channel : REGISTRY_CHANNEL_UNKNOWN,
    compatibility: manifest.compatibility ?? null,
    fingerprint: Array.isArray(manifest.files)
      ? manifest.files.filter(file => file?.path && file?.sha256).map(file => ({ path: file.path, sha256: file.sha256 }))
      : [],
    reasons,
    evidence: {
      manifestPath: path.join(entry.path, MANIFEST_NAME),
      artifactChecked: artifact.status,
      fileManifestChecked: fileManifest.status,
    },
  };
}

/** Inventaris lengkap + ringkasan. Rilis terbaru TIDAK otomatis dianggap approved. */
export async function buildReleaseRegistry({ releasesRoot, verifyArtifacts = true, approvalsRoot = DEFAULT_APPROVALS_ROOT } = {}) {
  const listing = await listReleases(releasesRoot);
  if (listing.status !== 'present') {
    return {
      root: releasesRoot,
      status: listing.status,
      reason: listing.reason,
      releases: [],
      latestApproved: null,
      counts: { total: 0, approved: 0, unverified: 0 },
    };
  }
  const releases = [];
  for (const entry of listing.releases) {
    const approvalRecord = await loadApprovalRecord(approvalsRoot, entry.releaseId);
    releases.push(await buildRegistryEntry(entry, { verifyArtifacts, approvalRecord }));
  }
  const approved = releases
    .filter(item => item.approval.status === APPROVAL.APPROVED)
    .sort((a, b) => String(b.approval.approvedAt || '').localeCompare(String(a.approval.approvedAt || '')));
  return {
    root: releasesRoot,
    status: 'present',
    reason: null,
    releases,
    latestApproved: approved[0] ?? null,
    counts: {
      total: releases.length,
      approved: releases.filter(item => item.approval.status === APPROVAL.APPROVED).length,
      unverified: releases.filter(item => item.approval.status !== APPROVAL.APPROVED).length,
    },
    checkedAt: new Date().toISOString(),
    allowlist: RELEASE_FILES,
  };
}

/** Snapshot historis yang pernah dipakai sebagai bukti live padahal berasal dari disk lokal. */
export async function readSnapshotInvalidations(target) {
  try {
    const parsed = JSON.parse(await readFile(target, 'utf8'));
    const list = Array.isArray(parsed?.invalidations) ? parsed.invalidations : [];
    return { status: 'present', invalidations: list, path: target };
  } catch {
    return { status: 'missing', invalidations: [], path: target };
  }
}

export function snapshotIsInvalid(snapshot, invalidations = []) {
  if (!snapshot?.observedAt) return false;
  return invalidations.some(item => item?.observedAt === snapshot.observedAt);
}

/** Hitung berapa berkas allowlist yang cocok antara fingerprint rilis dan bukti live. */
export function sampledMatches(fingerprint = [], liveFiles = []) {
  const expected = new Map((fingerprint || []).filter(file => file?.path && file?.sha256).map(file => [file.path, file.sha256]));
  const actual = new Map((liveFiles || []).filter(file => file?.path && file?.sha256).map(file => [file.path, file.sha256]));
  const details = [];
  for (const file of RELEASE_FILES) {
    if (!expected.has(file) || !actual.has(file)) continue;
    details.push({ path: file, match: expected.get(file) === actual.get(file) });
  }
  return { matched: details.filter(item => item.match).length, compared: details.length, details };
}

export async function listReleaseDirNames(root) {
  try {
    return (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
  } catch {
    return [];
  }
}
