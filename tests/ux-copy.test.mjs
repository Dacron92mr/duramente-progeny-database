import test from 'node:test';
import assert from 'node:assert/strict';
import { conceptIntro } from '../src/ux-copy.mjs';

test('dosage explanation cites BRISnet as a concept reference', () => {
  assert.match(conceptIntro('dosage'), /BRISnet/);
  assert(!conceptIntro('dosage').includes('数据来源'));
});
