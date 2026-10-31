// Collector decoding tests: cPanel returns plain text, so hashing must use the real bytes.
// A regression here silently produced wrong "live" hashes for every allowlisted file.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { decodeFileContent } from './cpanel-collector.mjs';

const sha = (buffer) => createHash('sha256').update(buffer).digest('hex');
const COMPOSER = '{\n  "$schema": "https://getcomposer.org/schema.json"\n}\n';

test('plain text from UAPI is hashed as its own bytes, not base64-decoded', () => {
  const { buffer, encoding } = decodeFileContent(COMPOSER);
  assert.equal(encoding, 'utf8');
  assert.equal(buffer.length, Buffer.byteLength(COMPOSER));
  assert.equal(sha(buffer), sha(Buffer.from(COMPOSER, 'utf8')));
});

test('a base64 payload of text is decoded before hashing', () => {
  const encoded = Buffer.from(COMPOSER, 'utf8').toString('base64');
  const { buffer, encoding } = decodeFileContent(encoded, { charset: 'base64' });
  assert.equal(encoding, 'base64');
  assert.equal(buffer.toString('utf8'), COMPOSER);
});

test('binary content that arrives base64 is decoded, not treated as text', () => {
  const binary = Buffer.from(Array.from({ length: 48 }, (_, index) => (index * 37 + 11) % 256));
  const encoded = binary.toString('base64');
  const { buffer, encoding } = decodeFileContent(encoded, { charset: 'binary' });
  assert.equal(encoding, 'base64');
  assert.deepEqual(buffer, binary);
});

test('PHP source with newlines keeps exact bytes so its hash matches the manifest', () => {
  const php = '<?php\n\nreturn [\n    "app" => env("APP_VERSION", "1.1"),\n];\n';
  const { buffer, encoding } = decodeFileContent(php);
  assert.equal(encoding, 'utf8');
  assert.equal(sha(buffer), sha(Buffer.from(php, 'utf8')));
  assert.equal(buffer.toString('utf8').includes('\n'), true);
});

test('text with a declared charset is never base64-decoded, even if it looks like base64', () => {
  const base64ish = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU2Nzg5QUJDREVGR0g=';
  const { buffer, encoding } = decodeFileContent(base64ish, { charset: 'utf-8' });
  assert.equal(encoding, 'utf8');
  assert.equal(buffer.toString('utf8'), base64ish);
});

test('base64-looking text without charset is decoded only when it round-trips', () => {
  // Tanpa charset eksplisit, teks tidak pernah di-decode meski bentuknya seperti base64.
  const base64ish = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU2Nzg5QUJDREVGR0g=';
  const noCharset = decodeFileContent(base64ish);
  assert.equal(noCharset.encoding, 'utf8');
  assert.equal(noCharset.buffer.toString('utf8'), base64ish);
  const tokenish = decodeFileContent('abcdefghijklmnopqrstuvwxyz0123456789abcd');
  assert.equal(tokenish.encoding, 'utf8');
});
