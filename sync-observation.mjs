import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

const STATES = new Set(['fresh', 'stale', 'unknown', 'unavailable', 'blocked', 'error', 'loading']);
const SECRET_KEYS = ['password', 'passwd', 'secret', 'token', 'api_key', 'apikey', 'private_key', 'privatekey', 'app_key', 'appkey', 'cookie', 'session', 'credential'];
const DEFAULT_MAX_AGE_HOURS = 24;
const MAX_HASH_BYTES = 64 * 1024 * 1024;
// Hanya berkas arsip snapshot yang boleh diprobe. Apa pun yang bisa memuat
// kredensial atau dump ditolak sebelum statSync, supaya endpoint read-only
// tidak pernah menjadi oracle ukuran/checksum untuk rahasia.
const SNAPSHOT_EXTENSIONS = ['.tar.gz', '.tgz', '.tar', '.zip', '.7z'];
const BLOCKED_PATH = /(^|\/)\.|\.env|\.sql|\.sqlite|\.db|\.dump|\.pem|\.key|\.p12|\.pfx|\.crt|id_rsa|history\.json|release-.*\.json/i;

export function isAllowedSnapshotPath(filePath) {
  if (typeof filePath !== 'string' || filePath.trim() === '') return { allowed: false, reason: 'path snapshot tidak tercatat' };
  const normalized = filePath.replace(/\\/g, '/');
  if (BLOCKED_PATH.test(normalized)) return { allowed: false, reason: 'path snapshot menunjuk berkas yang tidak boleh dibaca dashboard' };
  const lower = normalized.toLowerCase();
  if (!SNAPSHOT_EXTENSIONS.some(extension => lower.endsWith(extension))) {
    return { allowed: false, reason: 'path snapshot bukan arsip snapshot yang dikenal' };
  }
  return { allowed: true };
}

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
  // null berarti "belum tercatat" — diperlakukan seperti tidak ada, supaya
  // berkas observasi setengah jadi tidak mematikan seluruh endpoint.
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} harus berupa objek metadata nonrahasia.`);
  return assertSafeValue(value, label);
}

/**
 * Catatan bebas tetap dibatasi: teks panjang bisa menyelundupkan pasangan
 * kunci=nilai rahasia ke payload read-only, jadi discan seperti field lain.
 */
function normalizeNotes(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new Error('notes harus berupa teks.');
  const text = value.slice(0, 2000);
  if (hasSecret(text)) throw new Error('notes menolak nilai yang tampak seperti rahasia.');
  if (/([A-Za-z_]*(?:password|passwd|secret|token|api[_-]?key|app_key|private_key)[A-Za-z_]*\s*[:=]\s*\S)/i.test(text)) {
    throw new Error('notes menolak nilai yang tampak seperti rahasia.');
  }
  return text;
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
  const gate = isAllowedSnapshotPath(filePath);
  if (!gate.allowed) return { present: false, bytes: null, sha256: null, reason: gate.reason };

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

const SEVERITY = { fresh: 0, stale: 1, unknown: 2, blocked: 2, unavailable: 2, error: 2, loading: 3 };

/**
 * Pilih state yang lebih buruk di antara hasil hitung dan yang ditulis berkas.
 * Mencegah observasi 400 jam menyamar sebagai `fresh`.
 */
function worseState(computed, declared) {
  const left = SEVERITY[computed] ?? 2;
  const right = SEVERITY[declared] ?? 2;
  return right > left ? declared : computed;
}

export function normalizeSyncObservation(input = {}, options = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Observasi sinkronisasi harus berupa objek.');
  if (typeof input.targetId !== 'string' || !input.targetId) throw new Error('targetId wajib diisi.');
  if (typeof input.source !== 'string' || !input.source) throw new Error('source wajib diisi.');
  // null/undefined tidak boleh jatuh ke epoch 1970 dan menyamar jadi "stale".
  if (typeof input.observedAt !== 'string' && !(input.observedAt instanceof Date)) throw new Error('observedAt harus tanggal valid.');
  const observedAt = new Date(input.observedAt);
  if (Number.isNaN(observedAt.getTime())) throw new Error('observedAt harus tanggal valid.');
  const now = options.now ? new Date(options.now) : new Date();
  const maxAgeHours = Number.isFinite(options.maxAgeHours) ? options.maxAgeHours : DEFAULT_MAX_AGE_HOURS;
  // Kesegaran selalu dihitung dari waktu. Berkas hanya boleh menyatakan
  // kondisi yang LEBIH BURUK (blocked/unavailable/error), bukan lebih baik.
  const computed = computeSyncState(observedAt, now, maxAgeHours);
  const declared = input.state === undefined ? null : input.state;
  if (declared !== null && !STATES.has(declared)) throw new Error('state tidak dikenal.');
  const state = declared === null ? computed : worseState(computed, declared);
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
    notes: normalizeNotes(input.notes),
  };
}
