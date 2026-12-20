import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quote, payout } from '../public/money.js';

const example = {
  locations: { count: 125, rate: 65 },
  lodging: { rooms: 3, nights: 1, rate: 200 },
  perDiem: { people: 4, days: 2, rate: 25 },
};

test('quote matches Michael\'s example', () => {
  const q = quote(example);
  assert.equal(q.total, 8925);
  assert.deepEqual(q.lines.map((l) => l.amount), [8125, 600, 200]);
});

test('add-ons and travel add to the quote', () => {
  const q = quote({ ...example, addOns: [{ name: 'Extra monitor mount', count: 10, unitPrice: 15 }], travel: [{ name: 'Fuel', amount: 120 }] });
  assert.equal(q.total, 8925 + 150 + 120);
});

test('4 full techs split the pool evenly', () => {
  const r = payout(8925, [1, 2, 3, 4].map((i) => ({ name: `T${i}`, weight: 1, days: 2 })));
  assert.equal(r.pool, 4462.5);
  assert.equal(r.totalUnits, 8);
  r.people.forEach((p) => assert.equal(p.pay, 1115.63));
});

test('3 techs + 75% scribe', () => {
  const crew = [
    { name: 'A', weight: 1, days: 2 }, { name: 'B', weight: 1, days: 2 }, { name: 'C', weight: 1, days: 2 },
    { name: 'Scribe', weight: 0.75, days: 2 },
  ];
  const r = payout(8925, crew);
  assert.equal(r.perUnit, 595);
  assert.deepEqual(r.people.map((p) => p.pay), [1190, 1190, 1190, 892.5]);
});

test('one tech works only 1 of 2 days', () => {
  const crew = [
    { name: 'A', weight: 1, days: 2 }, { name: 'B', weight: 1, days: 2 }, { name: 'C', weight: 1, days: 1 },
    { name: 'Scribe', weight: 0.75, days: 2 },
  ];
  const r = payout(8925, crew, [], { totalDays: 2 });
  assert.deepEqual(r.people.map((p) => p.pay), [1373.08, 1373.08, 686.54, 1029.81]);
});

test('expenses come out of the company half, not the pool', () => {
  const crew = [{ name: 'A', weight: 1, days: 2 }];
  const r = payout(8925, crew, [{ category: 'lodging', amount: 540 }, { category: 'meals', amount: 310.25 }]);
  assert.equal(r.people[0].pay, 4462.5);
  assert.equal(r.netProfit, 4462.5 - 850.25);
});

test('rejects days beyond the job length', () => {
  assert.throws(() => payout(1000, [{ name: 'A', weight: 1, days: 3 }], [], { totalDays: 2 }));
});
