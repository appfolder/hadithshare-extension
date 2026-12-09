import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions } from '../src/lib/update.js';

test('compareVersions compare les versions numéro par numéro', () => {
  assert.equal(compareVersions('1.2.2', '1.2.1'), 1);
  assert.equal(compareVersions('1.2.10', '1.2.9'), 1);
  assert.equal(compareVersions('1.2', '1.2.0'), 0);
  assert.equal(compareVersions('1.1.9', '1.2.0'), -1);
});
