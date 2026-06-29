import assert from 'node:assert/strict';
import test from 'node:test';

import { buildOsc } from './osc';

test('buildOsc rejects missing arguments', () => {
  assert.throws(() => buildOsc('/Foo', 'ii', [1]), /typetag count/);
});

test('buildOsc rejects extra arguments', () => {
  assert.throws(() => buildOsc('/Foo', 'i', [1, 2]), /typetag count/);
});

test('buildOsc allows boolean typetags with argument placeholders', () => {
  const msg = buildOsc('/Bool', 'iTFi', [1, true, false, 2]);
  assert.equal(msg.length, 24);
  assert.equal(msg.readInt32BE(16), 1);
  assert.equal(msg.readInt32BE(20), 2);
});
