// Core pricing and crew pay rules for office move jobs.
// All amounts are in dollars; rounding to cents happens only on outputs.

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Client quote.
 * job = {
 *   locations: { count, rate },
 *   addOns: [{ name, count, unitPrice }],
 *   travel: [{ name, amount }],
 *   lodging: { rooms, nights, rate },
 *   perDiem: { people, days, rate },
 * }
 */
export function quote(job) {
  const lines = [];
  const loc = job.locations ?? { count: 0, rate: 0 };
  lines.push({ type: 'locations', label: 'Locations', qty: loc.count, unit: loc.rate, amount: loc.count * loc.rate });
  for (const a of job.addOns ?? []) {
    lines.push({ type: 'addon', label: a.name, qty: a.count, unit: a.unitPrice, amount: a.count * a.unitPrice });
  }
  for (const t of job.travel ?? []) {
    lines.push({ type: 'travel', label: t.name, qty: 1, unit: t.amount, amount: t.amount });
  }
  const l = job.lodging;
  if (l && l.rooms && l.nights) {
    lines.push({ type: 'lodging', label: 'Lodging', qty: l.rooms * l.nights, unit: l.rate, amount: l.rooms * l.nights * l.rate });
  }
  const p = job.perDiem;
  if (p && p.people && p.days) {
    lines.push({ type: 'perDiem', label: 'Per diem', qty: p.people * p.days, unit: p.rate, amount: p.people * p.days * p.rate });
  }
  for (const line of lines) line.amount = round2(line.amount);
  const total = round2(lines.reduce((s, x) => s + x.amount, 0));
  return { lines, total };
}

/**
 * Internal split. crew = [{ name, weight, days }], expenses = [{ category, amount }].
 * Pool = half of client total. Units = weight x days. Pay = pool x units / total units.
 * Expenses come out of the company half only.
 */
export function payout(clientTotal, crew, expenses = [], { totalDays } = {}) {
  for (const c of crew) {
    if (!(c.weight >= 0 && c.weight <= 1)) throw new Error(`Weight for ${c.name} must be between 0 and 1`);
    if (!(c.days >= 0)) throw new Error(`Days for ${c.name} must be 0 or more`);
    if (totalDays != null && c.days > totalDays) throw new Error(`${c.name} cannot work more than ${totalDays} days`);
  }
  const pool = clientTotal / 2;
  const companyGross = clientTotal - pool;
  const totalUnits = crew.reduce((s, c) => s + c.weight * c.days, 0);
  const perUnit = totalUnits > 0 ? pool / totalUnits : 0;
  const people = crew.map((c) => {
    const units = c.weight * c.days;
    return { ...c, units, pay: round2(units * perUnit) };
  });
  const paidOut = round2(people.reduce((s, x) => s + x.pay, 0));
  const expenseTotal = round2(expenses.reduce((s, e) => s + e.amount, 0));
  // Rounding difference (a few cents either way) is absorbed by the company side.
  const rounding = round2(pool - paidOut);
  return {
    clientTotal: round2(clientTotal),
    pool: round2(pool),
    totalUnits,
    perUnit: round2(perUnit),
    people,
    paidOut,
    companyGross: round2(companyGross + rounding),
    expenseTotal,
    netProfit: round2(companyGross + rounding - expenseTotal),
  };
}
