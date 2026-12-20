import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quote, payout } from '../public/money.js';

const example = {
  locations: { count: 125, rate: 65 },
  lodging: { rooms: 3, nights: 1, rate: 200 },
  perDiem: { people: 4, days: 2, rate: 25 },
};
const q = quote(example);
const crew = (...xs) => xs.map(([name, weight, days]) => ({ name, weight, days }));

test('quote matches the example', () => {
  assert.equal(q.total, 8925);
  assert.deepEqual(q.lines.map((l) => l.amount), [8125, 600, 200]);
});

test('add-ons and travel add to the quote', () => {
  const q2 = quote({ ...example, addOns: [{ name: 'Extra monitor mount', count: 10, unitPrice: 15 }], travel: [{ name: 'Fuel', amount: 120 }] });
  assert.equal(q2.total, 8925 + 150 + 120);
});

test('quoted lodging, per diem and travel are not split', () => {
  const r = payout(q, crew(['A', 1, 2], ['B', 1, 2], ['C', 1, 2], ['D', 1, 2]));
  assert.equal(r.passThrough, 800);
  assert.equal(r.splitBase, 8125);
  assert.equal(r.pool, 4062.5);
  r.people.forEach((p) => assert.equal(p.pay, 1015.63));
});

test('add-ons are split, travel is not', () => {
  const q2 = quote({ ...example, addOns: [{ name: 'Mount', count: 10, unitPrice: 15 }], travel: [{ name: 'Fuel', amount: 120 }] });
  const r = payout(q2, crew(['A', 1, 1]));
  assert.equal(r.splitBase, 8275);
  assert.equal(r.passThrough, 920);
});

test('3 techs + 75% scribe', () => {
  const r = payout(q, crew(['A', 1, 2], ['B', 1, 2], ['C', 1, 2], ['S', 0.75, 2]));
  assert.equal(r.perUnit, 541.67);
  assert.deepEqual(r.people.map((p) => p.pay), [1083.33, 1083.33, 1083.33, 812.5]);
});

test('one tech works only 1 of 2 days', () => {
  const r = payout(q, crew(['A', 1, 2], ['B', 1, 2], ['C', 1, 1], ['S', 0.75, 2]), [], { totalDays: 2 });
  assert.deepEqual(r.people.map((p) => p.pay), [1250, 1250, 625, 937.5]);
});

test('crew share above 50%', () => {
  const r = payout(q, crew(['A', 1, 2]), [], { crewShare: 0.6 });
  assert.equal(r.pool, 4875);
  assert.equal(r.companyShare, 3250);
});

test('actual expenses only touch the company side', () => {
  const r = payout(q, crew(['A', 1, 2]), [{ category: 'lodging', amount: 540 }, { category: 'meals', amount: 310.25 }]);
  assert.equal(r.people[0].pay, 4062.5);
  assert.equal(r.expenseMargin, 800 - 850.25);
  assert.equal(r.netProfit, 4062.5 + 800 - 850.25);
});

test('rejects days beyond the job length', () => {
  assert.throws(() => payout(q, crew(['A', 1, 3]), [], { totalDays: 2 }));
});
