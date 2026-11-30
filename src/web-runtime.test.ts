import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { integrityMatches, validateManifest } from './web-runtime';

const sri = (data: Uint8Array) => `sha512-${createHash('sha512').update(data).digest('base64')}`;
const entry = (path: string, url = 'https://registry.npmjs.org/x/-/x-1.0.0.tgz', integrity = 'sha512-abc=') => ({ path, name: 'x', version: '1.0.0', url, integrity });

test('a downloaded package is accepted only when it matches its lockfile SHA-512', () => {
  const data = new TextEncoder().encode('tarball bytes');
  assert.equal(integrityMatches(data, sri(data)), true);
  assert.equal(integrityMatches(new TextEncoder().encode('tampered'), sri(data)), false);
  assert.equal(integrityMatches(data, 'sha1-abc'), false, 'weaker or malformed hashes are refused');
});

test('the manifest can only place packages below node_modules and only from the npm registry', () => {
  validateManifest({ packages: [entry('typescript'), entry('@vue/language-core'), entry('a/node_modules/b')], bundled: ['@emmetio/css-parser'] });
  for (const bad of ['../evil', 'a/../../evil', '/abs', 'C:/x', 'a//b', './a', '']) {
    assert.throws(() => validateManifest({ packages: [entry(bad)], bundled: [] }), /Invalid/, bad);
    assert.throws(() => validateManifest({ packages: [], bundled: [bad] }), /Invalid/, bad);
  }
  assert.throws(() => validateManifest({ packages: [entry('x', 'https://evil.example/x.tgz')], bundled: [] }), /Invalid/);
  assert.throws(() => validateManifest({ packages: [entry('x', 'http://registry.npmjs.org/x.tgz')], bundled: [] }), /Invalid/);
  assert.throws(() => validateManifest({ packages: [entry('x', undefined, 'sha1-abc')], bundled: [] }), /Invalid/);
});
