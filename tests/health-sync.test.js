import test from 'node:test';
import assert from 'node:assert/strict';
import { matchHealthRevision } from '../src/services/health-sync.js';

test('health snapshots require an explicit precondition matching the current revision', () => {
  const current = '"' + 'a'.repeat(64) + '"';
  const stale = '"' + 'b'.repeat(64) + '"';
  assert.equal(matchHealthRevision({ 'if-none-match': '*' }, undefined), true);
  assert.equal(matchHealthRevision({ 'if-none-match': '*' }, current), false);
  assert.equal(matchHealthRevision({ 'if-match': current }, current), true);
  assert.equal(matchHealthRevision({ 'if-match': stale }, current), false);
  assert.equal(matchHealthRevision({ 'if-match': '*' }, current), false);
  assert.equal(matchHealthRevision({ 'if-match': current, 'if-none-match': '*' }, current), false);
  assert.equal(matchHealthRevision({}, current), false);
});
