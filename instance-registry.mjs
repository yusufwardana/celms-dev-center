import { mkdirSync, readFileSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { computeSyncState } from './sync-observation.mjs';

const ENVIRONMENTS = new Set(['local', 'staging', 'production']);
const ACCESS_METHODS = new Set(['filesystem', 'https-health', 'ssh-readonly', 'agent']);
const OBSERVATION_STATES = new Set(['unknown', 'ok', 'missing', 'error', 'stale']);
const CONNECTION_STATES = new Set(['unknown', 'reachable', 'unreachable', 'error']);
const SECRET_KEYS = ['password', 'passwd', 'secret', 'token', 'api_key', 'apikey', 'private_key', 'app_key', 'cookie', 'credential', 'authorization'];
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}$/;

function assertNoSecrets(value, label, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    value.forEach(entry => assertNoSecrets(entry, label, depth + 1));
    return;
  }
  if (typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (SECRET_KEYS.some(secret => key.toLowerCase().includes(secret))) {
        throw new Error(`${label} tidak boleh menyimpan field rahasia (${key}).`);
      }
      assertNoSecrets(entry, label, depth + 1);
    }
  }
}

const FORBIDDEN_ROOT_PREFIXES = [
  'C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData',
  'C:\\Users\\Default', 'C:\\$Recycle.Bin', 'C:\\System Volume Information',
];
const SENSITIVE_ROOT_SEGMENTS = [
  '\\drivers\\etc', '\\system32', '\\.ssh', '\\.aws', '\\.gnupg',
  '\\appdata\\local\\hermes', '\\hermes\\secrets', '\\secrets',
];

/**
 * root_path hanya boleh menunjuk ke folder proyek yang wajar diperiksa.
 * Menolak path sistem, folder rahasia, dotfile tersembunyi, dan path yang
 * bukan absolut — supaya registry tidak bisa dipakai membaca isi disk lain.
 */
function assertSafeRootPath(rootPath) {
  if (rootPath.includes('..')) throw new Error('root_path tidak boleh mengandung ..');
  if (!path.isAbsolute(rootPath)) throw new Error('root_path harus path absolut.');
  const normalized = path.resolve(rootPath);
  const lower = normalized.toLowerCase();
  if (lower === path.parse(normalized).root.toLowerCase()) throw new Error('root_path tidak boleh menunjuk root drive.');
  if (FORBIDDEN_ROOT_PREFIXES.some(prefix => lower === prefix.toLowerCase() || lower.startsWith(prefix.toLowerCase() + '\\'))) {
    throw new Error('root_path menunjuk folder sistem yang tidak diperiksa dashboard.');
  }
  if (SENSITIVE_ROOT_SEGMENTS.some(segment => lower.includes(segment.toLowerCase()))) {
    throw new Error('root_path menunjuk folder sensitif yang tidak diperiksa dashboard.');
  }
  if (normalized.split(/[\\/]/).some(part => part.startsWith('.') && part.length > 1)) {
    throw new Error('root_path tidak boleh berada di dalam folder tersembunyi.');
  }
  return normalized;
}

function normalizeInstance(input) {
  if (!input || typeof input !== 'object') throw new Error('Instance harus berupa objek.');
  assertNoSecrets(input, 'Instance');

  const instanceId = String(input.instance_id || '').trim();
  if (!ID_PATTERN.test(instanceId)) throw new Error('instance_id harus huruf kecil, angka, atau tanda hubung (2-41 karakter).');

  const instanceName = String(input.instance_name || '').trim();
  if (!instanceName || instanceName.length > 80) throw new Error('instance_name wajib diisi (maksimal 80 karakter).');

  const environment = String(input.environment || '').trim();
  if (!ENVIRONMENTS.has(environment)) throw new Error('environment harus local, staging, atau production.');

  const accessMethod = String(input.access_method || '').trim();
  if (!ACCESS_METHODS.has(accessMethod)) throw new Error('access_method harus filesystem, https-health, ssh-readonly, atau agent.');

  const baseUrl = input.base_url === undefined || input.base_url === null ? null : String(input.base_url).trim();
  if (baseUrl && !/^https:\/\/[^\s]+$/i.test(baseUrl)) throw new Error('base_url harus HTTPS.');

  const rootPath = input.root_path === undefined || input.root_path === null ? null : String(input.root_path).trim();
  if (!rootPath && accessMethod === 'filesystem') throw new Error('root_path wajib untuk access_method filesystem.');
  if (rootPath) assertSafeRootPath(rootPath);

  if (!rootPath && !baseUrl) throw new Error('Isi root_path atau base_url agar instance dapat diperiksa.');

  return {
    instance_id: instanceId,
    instance_name: instanceName,
    environment,
    base_url: baseUrl,
    access_method: accessMethod,
    root_path: rootPath,
    application_version: input.application_version ? String(input.application_version).slice(0, 40) : null,
    last_observed_at: null,
    observation_status: 'unknown',
    connection_status: 'unknown',
    enabled: input.enabled === undefined ? true : Boolean(input.enabled),
  };
}

export class InstanceRegistry {
  #file;
  #state;

  constructor(directory) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.#file = path.join(directory, 'instances.json');
    try {
      this.#state = JSON.parse(readFileSync(this.#file, 'utf8'));
      if (this.#state.schemaVersion !== 1 || !Array.isArray(this.#state.instances)) throw new Error('invalid');
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Registry instance tidak valid. File asli dipertahankan; perbaiki sebelum memulai.');
      this.#state = { schemaVersion: 1, instances: [] };
      this.#commit(this.#state);
    }
  }

  get instances() {
    return structuredClone(this.#state.instances);
  }

  get(instanceId) {
    const found = this.#state.instances.find(item => item.instance_id === instanceId);
    return found ? structuredClone(found) : null;
  }

  add(input) {
    const instance = normalizeInstance(input);
    if (this.get(instance.instance_id)) throw new Error(`Instance ${instance.instance_id} sudah terdaftar.`);
    const next = structuredClone(this.#state);
    next.instances.push(instance);
    this.#commit(next);
    return this.get(instance.instance_id);
  }

  update(instanceId, patch) {
    const current = this.get(instanceId);
    if (!current) throw new Error('Instance tidak ditemukan.');
    if (patch && typeof patch !== 'object') throw new Error('Patch harus berupa objek.');
    assertNoSecrets(patch || {}, 'Patch');

    const merged = normalizeInstance({ ...current, ...patch, instance_id: instanceId });
    merged.last_observed_at = current.last_observed_at;
    merged.observation_status = current.observation_status;
    merged.connection_status = current.connection_status;
    merged.observations = current.observations ?? [];
    merged.application_version = patch?.application_version ?? current.application_version;

    const next = structuredClone(this.#state);
    const index = next.instances.findIndex(item => item.instance_id === instanceId);
    next.instances[index] = merged;
    this.#commit(next);
    return this.get(instanceId);
  }

  remove(instanceId) {
    const next = structuredClone(this.#state);
    const index = next.instances.findIndex(item => item.instance_id === instanceId);
    if (index < 0) throw new Error('Instance tidak ditemukan.');
    next.instances.splice(index, 1);
    this.#commit(next);
    return { removed: instanceId };
  }

  recordObservation(instanceId, observation) {
    const current = this.get(instanceId);
    if (!current) throw new Error('Instance tidak ditemukan.');
    if (!OBSERVATION_STATES.has(observation?.status)) throw new Error('Status observasi tidak dikenal.');

    const next = structuredClone(this.#state);
    const index = next.instances.findIndex(item => item.instance_id === instanceId);
    next.instances[index] = {
      ...next.instances[index],
      last_observed_at: observation.observedAt,
      observation_status: observation.status,
      application_version: observation.app?.version ?? next.instances[index].application_version,
      observations: [
        ...(next.instances[index].observations ?? []),
        {
          observedAt: observation.observedAt,
          status: observation.status,
          application_version: observation.app?.version ?? null,
          commit: observation.git?.commit ?? null,
        },
      ].slice(-20),
    };
    this.#commit(next);
    return this.get(instanceId);
  }

  recordConnection(instanceId, connection) {
    if (!CONNECTION_STATES.has(connection?.status)) throw new Error('Status koneksi tidak dikenal.');
    const next = structuredClone(this.#state);
    const index = next.instances.findIndex(item => item.instance_id === instanceId);
    if (index < 0) throw new Error('Instance tidak ditemukan.');
    next.instances[index] = { ...next.instances[index], connection_status: connection.status };
    this.#commit(next);
    return this.get(instanceId);
  }

  /**
   * Ringkasan untuk dashboard: instance tanpa observasi terbaru ditandai
   * stale/unknown, tidak pernah dianggap sehat.
   */
  summary(now = new Date()) {
    const instances = this.instances.map(instance => {
      const fresh = instance.last_observed_at ? computeSyncState(instance.last_observed_at, now) : 'unknown';
      return {
        ...instance,
        observation_age: instance.last_observed_at
          ? Number(((now.getTime() - Date.parse(instance.last_observed_at)) / 3_600_000).toFixed(1))
          : null,
        observation_freshness: fresh,
      };
    });

    return {
      instances,
      counts: {
        total: instances.length,
        ok: instances.filter(item => item.observation_status === 'ok' && item.observation_freshness === 'fresh').length,
        attention: instances.filter(item => ['missing', 'error'].includes(item.observation_status)).length,
        unknown: instances.filter(item => item.observation_status === 'unknown').length,
        unreachable: instances.filter(item => item.connection_status === 'unreachable').length,
        disabled: instances.filter(item => !item.enabled).length,
      },
    };
  }

  #commit(next) {
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    let descriptor;
    try {
      descriptor = openSync(temporary, 'wx', 0o600);
      writeFileSync(descriptor, JSON.stringify(next, null, 2), 'utf8');
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;
      renameSync(temporary, this.#file);
      this.#state = next;
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
      rmSync(temporary, { force: true });
    }
  }
}
