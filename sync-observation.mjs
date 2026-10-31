import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

const STATES = new Set(['fresh', 'stale', 'unknown', 'unavailable', 'blocked', 'error', 'loading']);
const SECRET_KEYS = ['password', 'passwd', 'secret', 'token', 'api_key', 'apikey', 'private_key', 'privatekey', 'app_key', 'appkey', 'cookie', 'session', 'credential'];
const DEFAULT_MAX_AGE_HOURS = 24;
const MAX_HASH_BYTES = 64 * 1024 * 1024;

function hasSecret(value) {
  if (typeof value !== 'string') return false;
  return SECRET_KEYS.some(key => value.toLowerCase().includes(key));
}

function assertSafeValue(value, label, depth = 0) {
  if (depth > 5) throw new Error(`${label} terlalu dalam untuk diperiksa.`);
  if (value === null || value === undefined) return value;

  if (Array.isArray(value)) {
    value.forEach(entry => assertSafeValue(entry, label, depth + 1));
    return value;
  }

  if (typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (hasSecret(key)) throw new Error(`${label} menolak field yang tampak seperti rahasia.`);
      assertSafeValue(entry, label, depth + 1);
    }
    return value;
  }

  if (hasSecret(value)) throw new Error(`${label} menolak nilai yang tampak seperti rahasia.`);
  return value;
}

function assertSafeObject(value, label) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} harus berupa objek metadata nonrahasia.`);
  return assertSafeValue(value, label);
}

/**
 * Hitung kesegaran observasi dari waktu, bukan dari nilai yang ditulis tangan.
 * Timestamp masa depan dianggap unknown: jam mesin tidak dapat dipercaya.
 */
export function computeSyncState(observedAt, now = new Date(), maxAgeHours = DEFAULT_MAX_AGE_HOURS) {
  const observed = observedAt instanceof Date ? observedAt : new Date(observedAt);
  if (Number.isNaN(observed.getTime())) return 'unknown';
  const ageMs = now.getTime() - observed.getTime();
  if (ageMs < 0) return 'unknown';
  return ageMs <= maxAgeHours * 3_600_000 ? 'fresh' : 'stale';
}

/**
 * Periksa file snapshot di disk. Tidak pernah melempar: kegagalan menjadi
 * `present: false` beserta alasannya, supaya dashboard tidak mengarang status.
 */
export function probeSnapshot(filePath) {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    return { present: false, bytes: null, reason: 'path snapshot tidak tercatat' };
  }

  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) return { present: false, bytes: null, reason: 'bukan file biasa' };

    const base = { present: true, bytes: stat.size, modifiedAt: stat.mtime.toISOString() };
    if (stat.size > MAX_HASH_BYTES) {
      return { ...base, sha256: null, reason: 'checksum dilewati: file terlalu besar' };
    }

    return { ...base, sha256: createHash('sha256').update(readFileSync(filePath)).digest('hex') };
  } catch (error) {
    return {
      present: false,
      bytes: null,
      reason: error.code === 'ENOENT' ? 'file snapshot tidak ditemukan di disk lokal' : 'file snapshot tidak dapat dibaca',
    };
  }
}

export function normalizeSyncObservation(input = {}, options = {}) {
  if (!input || typeof input !== 'object') throw new Error('Observasi sinkronisasi harus berupa objek.');
  if (typeof input.targetId !== 'string' || !input.targetId) throw new Error('targetId wajib diisi.');
  if (typeof input.source !== 'string' || !input.source) throw new Error('source wajib diisi.');
  const observedAt = new Date(input.observedAt);
  if (Number.isNaN(observedAt.getTime())) throw new Error('observedAt harus tanggal valid.');
  const now = options.now ? new Date(options.now) : new Date();
  const maxAgeHours = Number.isFinite(options.maxAgeHours) ? options.maxAgeHours : DEFAULT_MAX_AGE_HOURS;
  const state = input.state === undefined ? computeSyncState(observedAt, now, maxAgeHours) : input.state;
  if (!STATES.has(state)) throw new Error('state tidak dikenal.');
  return {
    targetId: input.targetId,
    source: input.source,
    observedAt: observedAt.toISOString(),
    ageHours: Number(((now.getTime() - observedAt.getTime()) / 3_600_000).toFixed(1)),
    state,
    evidenceLevel: 'snapshot',
    codeSnapshot: assertSafeObject(input.codeSnapshot, 'codeSnapshot'),
    databaseExport: assertSafeObject(input.databaseExport, 'databaseExport'),
    localClone: assertSafeObject(input.localClone, 'localClone'),
    notes: typeof input.notes === 'string' ? input.notes.slice(0, 2000) : null,
  };
}
