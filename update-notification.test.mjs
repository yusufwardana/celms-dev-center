import test from 'node:test';
import assert from 'node:assert/strict';
import { availableUpdates } from './update-notification.mjs';
test('notifies only newer packages compatible with the latest hosting snapshot', () => {
  const base = { id: 'host', source: 'hosting', version: '1.1.2', digest: 'abc', createdAt: '2026-11-06' };
  const pkg = { id: 'patch', version: '1.1.3', previousVersion: '1.1.2', baselineId: 'host' };
  assert.equal(availableUpdates([pkg], [base]).state, 'available');
  assert.equal(availableUpdates([{ ...pkg, status: 'installed_verified' }], [base]).state, 'current');
  assert.equal(availableUpdates([{ ...pkg, previousVersion: '1.1.1' }], [base]).state, 'current');
  assert.equal(availableUpdates([{ ...pkg, version: '1.1.2' }], [base]).state, 'current');
  assert.equal(availableUpdates([pkg], []).state, 'unknown');
  assert.equal(availableUpdates([pkg], [base, { ...base, id: 'new', digest: 'changed', createdAt: '2026-11-07' }]).state, 'current');
});
