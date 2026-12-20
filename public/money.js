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
  lines.push({ type: 'locations', label: 'Setups (tear down + set up)', qty: loc.count, unit: loc.rate, amount: loc.count * loc.rate });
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

// Quote lines that are pass-through costs: they cover our expenses and are not split.
export const PASS_THROUGH = ['travel', 'lodging', 'perDiem'];

/**
 * Internal split. q = quote() result, crew = [{ name, weight, days }],
 * expenses = actual spend [{ category, amount }].
 * Split base = client total minus the quoted pass-through costs (travel, lodging, per diem).
 * Pool = split base x crewShare (default 50%). Units = weight x days. Pay = pool x units / total units.
 * Company keeps the rest of the split base, plus the quoted pass-through money, minus actual expenses.
 */
export function payout(q, crew, expenses = [], { totalDays, crewShare = 0.5 } = {}) {
  if (!(crewShare >= 0 && crewShare <= 1)) throw new Error('Crew share must be between 0% and 100%');
  for (const c of crew) {
    if (!(c.weight >= 0 && c.weight <= 1)) throw new Error(`Weight for ${c.name} must be between 0 and 1`);
    if (!(c.days >= 0)) throw new Error(`Days for ${c.name} must be 0 or more`);
    if (totalDays != null && c.days > totalDays) throw new Error(`${c.name} cannot work more than ${totalDays} days`);
  }
  const passThrough = q.lines.filter((l) => PASS_THROUGH.includes(l.type)).reduce((s, l) => s + l.amount, 0);
  const splitBase = q.total - passThrough;
  const pool = splitBase * crewShare;
  const totalUnits = crew.reduce((s, c) => s + c.weight * c.days, 0);
  const perUnit = totalUnits > 0 ? pool / totalUnits : 0;
  const people = crew.map((c) => {
    const units = c.weight * c.days;
    return { ...c, units, pay: round2(units * perUnit) };
  });
  const paidOut = round2(people.reduce((s, x) => s + x.pay, 0));
  const expenseTotal = round2(expenses.reduce((s, e) => s + e.amount, 0));
  // Rounding difference (a few cents either way) is absorbed by the company side.
  const companyShare = round2(splitBase - paidOut);
  return {
    clientTotal: round2(q.total),
    passThrough: round2(passThrough),
    splitBase: round2(splitBase),
    crewShare,
    pool: round2(pool),
    totalUnits,
    perUnit: round2(perUnit),
    people,
    paidOut,
    companyShare,
    expenseTotal,
    expenseMargin: round2(passThrough - expenseTotal),
    netProfit: round2(companyShare + passThrough - expenseTotal),
  };
}

/**
 * Minimum crew to finish the work in the time available.
 * plan = {
 *   setups,            // number of workstations (each is one tear down + one set up)
 *   teardownMinutes,   // minutes for one tech to tear down one workstation
 *   setupMinutes,      // minutes for one tech to set up one workstation
 *   teardownHours,     // hours available for tear down (the window, e.g. Friday 5 PM to 9 PM = 4)
 *   setupHours,        // hours available for set up
 *   efficiency,        // share of the window spent working, 0-1. Default 1 (measured times already include walking)
 *   plannedCrew,       // optional: crew size we intend to bring; gives estimated hours per phase
 * }
 * Each phase needs ceil(work minutes / usable minutes per person). Crew = the larger phase.
 */
export function minCrew(plan = {}) {
  const setups = Number(plan.setups) || 0;
  const eff = plan.efficiency > 0 && plan.efficiency <= 1 ? Number(plan.efficiency) : 1;
  const phase = (minutesEach, hours) => {
    const work = setups * (Number(minutesEach) || 0);
    const usable = (Number(hours) || 0) * 60 * eff;
    if (!work) return { workHours: 0, crew: 0 };
    if (!usable) return { workHours: work / 60, crew: null };
    return { workHours: work / 60, crew: Math.ceil(work / usable - 1e-9) };
  };
  const teardown = phase(plan.teardownMinutes, plan.teardownHours);
  const setup = phase(plan.setupMinutes, plan.setupHours);
  const crew = teardown.crew == null || setup.crew == null ? null : Math.max(teardown.crew, setup.crew);
  // With a planned crew size, how long each phase should take.
  const planned = Number(plan.plannedCrew) || 0;
  const est = (workHours) => (planned && workHours ? workHours / (planned * eff) : null);
  teardown.estHours = est(teardown.workHours);
  setup.estHours = est(setup.workHours);
  return { efficiency: eff, teardown, setup, crew, plannedCrew: planned };
}
