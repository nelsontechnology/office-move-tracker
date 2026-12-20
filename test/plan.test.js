import { test } from 'node:test';
import assert from 'node:assert/strict';
import { minCrew } from '../public/money.js';

test('125 setups, 15 min tear down in 4 h, 25 min set up in 8 h', () => {
  const r = minCrew({ setups: 125, teardownMinutes: 15, setupMinutes: 25, teardownHours: 4, setupHours: 8 });
  // tear down: 1875 min / (240 x 0.85 = 204) = 9.19 -> 10. set up: 3125 / 408 = 7.66 -> 8
  assert.equal(r.teardown.crew, 10);
  assert.equal(r.setup.crew, 8);
  assert.equal(r.crew, 10);
});

test('exact fit does not round up', () => {
  const r = minCrew({ setups: 10, teardownMinutes: 6, setupMinutes: 6, teardownHours: 1, setupHours: 1, efficiency: 1 });
  assert.equal(r.crew, 1);
});

test('missing hours gives no answer instead of a wrong one', () => {
  const r = minCrew({ setups: 10, teardownMinutes: 10, setupMinutes: 10, teardownHours: 0, setupHours: 2 });
  assert.equal(r.crew, null);
});
