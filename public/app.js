import { quote, payout, minCrew } from '/money.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (Number(n) || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

async function call(method, path, body) {
  const r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `Error ${r.status}`), { status: r.status });
  return data;
}

let me = null;

async function boot() {
  try {
    me = await call('GET', '/api/me');
  } catch {
    me = null;
  }
  document.getElementById('who').textContent = me ? me.name : '';
  document.getElementById('logout').hidden = !me;
  route();
}

document.getElementById('logout').onclick = async () => {
  await call('POST', '/api/logout');
  me = null;
  location.hash = '#/';
  boot();
};
window.addEventListener('hashchange', route);

async function route() {
  const h = location.hash || '#/';
  if (!me) {
    const { needed } = await call('GET', '/api/setup');
    return needed ? viewSetup() : viewLogin();
  }
  if (me.role !== 'management') {
    app.innerHTML = `<div class="card"><h2>Welcome, ${esc(me.name)}</h2><p>The move tracker is coming next. Nothing here yet for your role.</p></div>`;
    return;
  }
  let m;
  if (h === '#/' || h === '#/jobs') return viewJobs();
  if (h === '#/jobs/new') return viewJob(null);
  if (h === '#/users') return viewUsers();
  if ((m = h.match(/^#\/jobs\/(\d+)\/quote$/))) return viewQuote(Number(m[1]));
  if ((m = h.match(/^#\/jobs\/(\d+)$/))) return viewJob(Number(m[1]));
  app.innerHTML = '<p>Page not found. <a href="#/">Back to jobs</a></p>';
}

// ---------- auth views ----------
function viewSetup() {
  app.innerHTML = `
  <div class="card auth">
    <h2>First-time setup</h2>
    <p class="muted">Create the first Management account. You need the setup code you were given.</p>
    <form id="f">
      <label>Setup code</label><input name="token" required autocomplete="off">
      <label style="margin-top:10px">Your name</label><input name="name" required>
      <label style="margin-top:10px">Email</label><input name="email" type="email" required autocomplete="username">
      <label style="margin-top:10px">Password (10+ characters)</label><input name="password" type="password" minlength="10" required autocomplete="new-password">
      <div class="err" id="e"></div>
      <button style="width:100%">Create account</button>
    </form>
  </div>`;
  document.getElementById('f').onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await call('POST', '/api/setup', Object.fromEntries(new FormData(ev.target)));
      boot();
    } catch (e) {
      document.getElementById('e').textContent = e.message;
    }
  };
}

function viewLogin() {
  app.innerHTML = `
  <div class="card auth">
    <h2>Sign in</h2>
    <form id="f">
      <label>Email</label><input name="email" type="email" required autocomplete="username">
      <label style="margin-top:10px">Password</label><input name="password" type="password" required autocomplete="current-password">
      <div class="err" id="e"></div>
      <button style="width:100%">Sign in</button>
    </form>
  </div>`;
  document.getElementById('f').onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await call('POST', '/api/login', Object.fromEntries(new FormData(ev.target)));
      boot();
    } catch (e) {
      document.getElementById('e').textContent = e.message;
    }
  };
}

// ---------- jobs list ----------
async function viewJobs() {
  const jobs = await call('GET', '/api/jobs');
  app.innerHTML = `
  <div class="row-actions" style="margin-bottom:16px">
    <button id="newjob">New job</button>
    <button class="secondary" id="people">People and logins</button>
  </div>
  <div class="card joblist" style="padding:0">
    ${jobs.length ? jobs.map((j) => `
      <a href="#/jobs/${j.id}">
        <span><b>${esc(j.name)}</b><br><span class="muted">${esc(j.client_name || 'No client yet')} · ${j.start_date ? esc(j.start_date) : 'no date'} · ${j.total_days} day${j.total_days == 1 ? '' : 's'}</span></span>
        <span style="text-align:right"><b>${money(j.total)}</b><br><span class="pill">${esc(j.status)}</span></span>
      </a>`).join('') : '<p style="padding:16px" class="muted">No jobs yet. Tap New job to price your first move.</p>'}
  </div>`;
  document.getElementById('newjob').onclick = () => { location.hash = '#/jobs/new'; };
  document.getElementById('people').onclick = () => { location.hash = '#/users'; };
}

// ---------- job editor ----------
const blankJob = () => ({
  name: '', client_name: '', contract_type: 'direct', site_from: '', site_to: '', start_date: '', total_days: 2, status: 'quote', notes: '',
  plan: { teardownMinutes: 5.2, setupMinutes: 9, teardownHours: 0, setupHours: 0, efficiency: 1, plannedCrew: 0, crewShare: 0.5 },
  quote: { locations: { count: 0, rate: 65 }, addOns: [], travel: [], lodging: { rooms: 0, nights: 0, rate: 200 }, perDiem: { people: 0, days: 0, rate: 25 } },
  crew: [], expenses: [],
});

async function viewJob(id) {
  const job = id ? await call('GET', `/api/jobs/${id}`) : blankJob();
  const q = job.quote;

  const rowsHtml = (list, cols) => list.map((item, i) => `
    <tr data-i="${i}">${cols.map((c) => `<td${c.num ? ' class="num"' : ''}>${c.render ? c.render(item) : `<input data-k="${c.k}" ${c.type ? `type="${c.type}" step="any" inputmode="decimal"` : ''} value="${esc(item[c.k])}" placeholder="${esc(c.ph || '')}">`}</td>`).join('')}
    <td><button type="button" class="link" data-del="${i}" aria-label="Remove">Remove</button></td></tr>`).join('');

  const crewCols = [
    { k: 'name', ph: 'Name' },
    { k: 'weight', type: 'number', ph: '1' },
    { k: 'days', type: 'number', ph: String(job.total_days) },
    { num: true, render: () => '<span data-pay></span>' },
  ];
  const addCols = [{ k: 'name', ph: 'Extra monitor mount' }, { k: 'count', type: 'number' }, { k: 'unitPrice', type: 'number' }];
  const travelCols = [{ k: 'name', ph: 'Mileage, fuel, tolls' }, { k: 'amount', type: 'number' }];
  const expCols = [
    { k: 'category', render: (e) => `<select data-k="category">${['lodging', 'meals', 'fuel', 'materials', 'other'].map((c) => `<option${e.category === c ? ' selected' : ''}>${c}</option>`).join('')}</select>` },
    { k: 'description', ph: 'Hotel, team dinner…' },
    { k: 'amount', type: 'number' },
  ];

  app.innerHTML = `
  <p class="noprint"><a href="#/">← All jobs</a>${id ? ` · <a href="#/jobs/${id}/quote">Client quote</a>` : ''}</p>
  <form id="f">
  <div class="card"><h2>Job</h2>
    <div class="grid">
      <div><label>Job name</label><input name="name" value="${esc(job.name)}" required placeholder="Acme HQ move"></div>
      <div><label>Client</label><input name="client_name" value="${esc(job.client_name)}" placeholder="Coordinator or moving company"></div>
      <div><label>Contract type</label><select name="contract_type">
        <option value="direct"${job.contract_type === 'direct' ? ' selected' : ''}>Direct hire (coordinator)</option>
        <option value="mover"${job.contract_type === 'mover' ? ' selected' : ''}>Through moving company</option></select></div>
      <div><label>Status</label><select name="status">${['quote', 'scheduled', 'active', 'done', 'cancelled'].map((s) => `<option${job.status === s ? ' selected' : ''}>${s}</option>`).join('')}</select></div>
      <div><label>From (site)</label><input name="site_from" value="${esc(job.site_from)}"></div>
      <div><label>To (site)</label><input name="site_to" value="${esc(job.site_to)}"></div>
      <div><label>Start date</label><input name="start_date" type="date" value="${esc(job.start_date || '')}"></div>
      <div><label>Total days</label><input name="total_days" type="number" min="1" step="1" inputmode="numeric" value="${job.total_days}"></div>
    </div>
    <label style="margin-top:12px">Notes</label><textarea name="notes">${esc(job.notes)}</textarea>
  </div>

  <div class="card"><h2>Client pricing</h2>
    <div class="grid">
      <div><label>Setups (1 tear down + 1 set up)</label><input data-q="locations.count" type="number" inputmode="numeric" value="${q.locations.count}"></div>
      <div><label>Rate per setup ($)</label><input data-q="locations.rate" type="number" step="any" inputmode="decimal" value="${q.locations.rate}"></div>
      <div><label>Hotel rooms</label><input data-q="lodging.rooms" type="number" inputmode="numeric" value="${q.lodging.rooms}"></div>
      <div><label>Nights</label><input data-q="lodging.nights" type="number" inputmode="numeric" value="${q.lodging.nights}"></div>
      <div><label>Rate per room-night ($)</label><input data-q="lodging.rate" type="number" step="any" inputmode="decimal" value="${q.lodging.rate}"></div>
      <div><label>Per diem: people</label><input data-q="perDiem.people" type="number" inputmode="numeric" value="${q.perDiem.people}"></div>
      <div><label>Per diem: days</label><input data-q="perDiem.days" type="number" inputmode="numeric" value="${q.perDiem.days}"></div>
      <div><label>Per diem rate ($/person/day)</label><input data-q="perDiem.rate" type="number" step="any" inputmode="decimal" value="${q.perDiem.rate}"></div>
    </div>
    <h3 style="font-size:15px;margin:16px 0 6px">Add-ons</h3>
    <table class="rows" id="addOns"><thead><tr><th>Item</th><th>Count</th><th>Unit price ($)</th><th></th></tr></thead><tbody>${rowsHtml(q.addOns, addCols)}</tbody></table>
    <div class="row-actions"><button type="button" class="secondary" data-add="addOns">Add an add-on</button></div>
    <h3 style="font-size:15px;margin:16px 0 6px">Travel</h3>
    <table class="rows" id="travel"><thead><tr><th>Item</th><th>Amount ($)</th><th></th></tr></thead><tbody>${rowsHtml(q.travel, travelCols)}</tbody></table>
    <div class="row-actions"><button type="button" class="secondary" data-add="travel">Add travel</button></div>
  </div>

  <div class="card"><h2>Staffing plan</h2>
    <p class="muted">Minutes one tech takes per workstation (from past jobs), and the hours you have for each phase. Gives the minimum crew, and how long it takes with the crew size you plan to bring.</p>
    <div class="grid">
      <div><label>Planned crew size</label><input data-p="plannedCrew" type="number" step="1" inputmode="numeric" value="${job.plan.plannedCrew || ''}" placeholder="0"></div>
      <div><label>Tear down: minutes each</label><input data-p="teardownMinutes" type="number" step="any" inputmode="decimal" value="${job.plan.teardownMinutes}"></div>
      <div><label>Tear down window (hours)</label><input data-p="teardownHours" type="number" step="any" inputmode="decimal" value="${job.plan.teardownHours}"></div>
      <div><label>Set up: minutes each</label><input data-p="setupMinutes" type="number" step="any" inputmode="decimal" value="${job.plan.setupMinutes}"></div>
      <div><label>Set up window (hours)</label><input data-p="setupHours" type="number" step="any" inputmode="decimal" value="${job.plan.setupHours}"></div>
      <div><label>Efficiency (%)</label><input data-p="efficiency" data-pct type="number" step="1" inputmode="numeric" value="${Math.round(job.plan.efficiency * 100)}"></div>
    </div>
    <div id="staffing" style="margin-top:12px"></div>
  </div>

  <div class="card"><h2>Crew</h2>
    <p class="muted">Weight is 1 for a full tech, 0.75 for a scribe. Days is how many of the job's days they worked.</p>
    <div class="grid" style="margin-bottom:8px"><div><label>Crew share of the split (%)</label><input data-p="crewShare" data-pct type="number" step="1" inputmode="numeric" value="${Math.round(job.plan.crewShare * 100)}"></div></div>
    <div id="crewcheck"></div>
    <table class="rows" id="crew"><thead><tr><th>Name</th><th>Weight</th><th>Days</th><th class="num">Pay</th><th></th></tr></thead><tbody>${rowsHtml(job.crew, crewCols)}</tbody></table>
    <div class="row-actions"><button type="button" class="secondary" data-add="crew">Add a person</button></div>
  </div>

  <div class="card"><h2>Actual expenses <span class="muted" style="font-weight:400">(paid from the quoted expense money and company share, never from crew pay)</span></h2>
    <table class="rows" id="expenses"><thead><tr><th>Category</th><th>Description</th><th>Amount ($)</th><th></th></tr></thead><tbody>${rowsHtml(job.expenses, expCols)}</tbody></table>
    <div class="row-actions"><button type="button" class="secondary" data-add="expenses">Add an expense</button></div>
  </div>

  <div class="card"><h2>Results</h2><div id="results"></div></div>

  ${id ? `<div class="card"><h2>Change history</h2>
    <p class="muted">Last saved ${esc(job.updated_at)} UTC${job.updated_by ? ` by ${esc(job.updated_by)}` : ''}. Every save is recorded here.</p>
    ${job.history.length ? `<table><thead><tr><th>When (UTC)</th><th>Who</th><th>What changed</th></tr></thead><tbody>
    ${job.history.map((h) => `<tr><td style="white-space:nowrap">${esc(h.at)}</td><td>${esc(h.user)}</td><td>${h.changes.map((c) => `<b>${esc(c.field)}</b>: ${c.from ? `${esc(c.from)} → ` : ''}${esc(c.to)}`).join('<br>')}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted">No changes yet.</p>'}
  </div>` : ''}

  <div class="savebar">
    <button id="save">${id ? 'Save changes' : 'Create job'}</button>
    ${id ? '<button type="button" class="danger" id="del">Delete job</button>' : ''}
    <span id="msg" class="muted"></span>
  </div>
  </form>`;

  const lists = { addOns: q.addOns, travel: q.travel, crew: job.crew, expenses: job.expenses };
  const colsFor = { addOns: addCols, travel: travelCols, crew: crewCols, expenses: expCols };
  const blanks = {
    addOns: () => ({ name: '', count: 1, unitPrice: 0 }),
    travel: () => ({ name: '', amount: 0 }),
    crew: () => ({ name: '', weight: 1, days: n(document.querySelector('[name=total_days]').value) || 1 }),
    expenses: () => ({ category: 'meals', description: '', amount: 0 }),
  };
  const form = document.getElementById('f');

  function readTable(key) {
    return [...document.querySelectorAll(`#${key} tbody tr`)].map((tr) => {
      const o = {};
      tr.querySelectorAll('[data-k]').forEach((el) => { o[el.dataset.k] = el.type === 'number' ? n(el.value) : el.value; });
      return o;
    });
  }
  function readAll() {
    const fd = Object.fromEntries(new FormData(form));
    const qq = { locations: {}, lodging: {}, perDiem: {} };
    document.querySelectorAll('[data-q]').forEach((el) => { const [a, b] = el.dataset.q.split('.'); qq[a][b] = n(el.value); });
    qq.addOns = readTable('addOns');
    qq.travel = readTable('travel');
    const plan = {};
    document.querySelectorAll('[data-p]').forEach((el) => { plan[el.dataset.p] = 'pct' in el.dataset ? n(el.value) / 100 : n(el.value); });
    return { ...fd, total_days: n(fd.total_days) || 1, quote: qq, plan, crew: readTable('crew'), expenses: readTable('expenses') };
  }
  function redrawTable(key) {
    document.querySelector(`#${key} tbody`).innerHTML = rowsHtml(lists[key], colsFor[key]);
  }
  function recompute() {
    const d = readAll();
    const qq = quote(d.quote);
    const crew = d.crew.filter((c) => c.name.trim());
    const out = document.getElementById('results');
    const st = minCrew({ ...d.plan, setups: d.quote.locations.count });
    const crewCount = crew.length;
    const hrs = (x) => `${Math.round(x * 10) / 10} h of work`;
    const dur = (x) => (x == null ? '' : `<br><span class="muted">${Math.round(x * 10) / 10} h with ${st.plannedCrew}</span>`);
    const planned = st.plannedCrew;
    document.getElementById('crewcheck').innerHTML = planned && crewCount !== planned
      ? `<p class="err">Planned crew is ${planned}; ${crewCount} ${crewCount === 1 ? 'person is' : 'people are'} listed.</p>`
      : planned ? `<p class="muted">Crew list matches the planned ${planned}.</p>` : '';
    document.getElementById('staffing').innerHTML = !d.quote.locations.count
      ? '<p class="muted">Enter the number of setups to see the minimum crew.</p>'
      : st.crew == null
        ? `<p class="muted">Tear down is ${hrs(st.teardown.workHours)} and set up is ${hrs(st.setup.workHours)}. Enter both time windows to get the minimum crew.${st.teardown.estHours ? ` With ${planned} people: tear down about ${Math.round(st.teardown.estHours * 10) / 10} h, set up about ${Math.round(st.setup.estHours * 10) / 10} h.` : ''}</p>`
        : `<div class="kpis"><div class="kpi"><span class="muted">Minimum crew</span><b>${st.crew}</b></div>
           <div class="kpi"><span class="muted">Tear down</span><b>${st.teardown.crew} people</b><span class="muted">${hrs(st.teardown.workHours)}</span>${dur(st.teardown.estHours)}</div>
           <div class="kpi"><span class="muted">Set up</span><b>${st.setup.crew} people</b><span class="muted">${hrs(st.setup.workHours)}</span>${dur(st.setup.estHours)}</div></div>
           ${planned && planned < st.crew ? `<p class="err">Planned crew of ${planned} is below the minimum of ${st.crew}.</p>` : ''}
           ${d.quote.perDiem.people && d.quote.perDiem.people < st.crew ? `<p class="err">Per diem is priced for ${d.quote.perDiem.people} people; the plan needs ${st.crew}.</p>` : ''}`;
    let p = null;
    let perr = '';
    try { p = payout(qq, crew, d.expenses, { totalDays: d.total_days, crewShare: d.plan.crewShare }); } catch (e) { perr = e.message; }
    document.querySelectorAll('#crew tbody tr').forEach((tr) => {
      const name = tr.querySelector('[data-k=name]').value.trim();
      const person = p && p.people.find((x) => x.name === name);
      tr.querySelector('[data-pay]').textContent = person ? money(person.pay) : '';
    });
    out.innerHTML = `
      <div class="kpis">
        <div class="kpi"><span class="muted">Client total</span><b>${money(qq.total)}</b></div>
        <div class="kpi"><span class="muted">Quoted expenses (not split)</span><b>${money(p ? p.passThrough : 0)}</b><span class="muted">travel, lodging, per diem</span></div>
        <div class="kpi"><span class="muted">Split base</span><b>${money(p ? p.splitBase : qq.total)}</b></div>
        <div class="kpi"><span class="muted">Crew pool (${p ? Math.round(p.crewShare * 100) : 50}%)</span><b>${money(p ? p.pool : 0)}</b></div>
        <div class="kpi"><span class="muted">Company share</span><b>${money(p ? p.companyShare : 0)}</b></div>
        <div class="kpi"><span class="muted">Actual expenses vs quoted</span><b>${money(p ? p.expenseTotal : 0)}</b><span class="muted">${p ? (p.expenseMargin >= 0 ? `${money(p.expenseMargin)} under` : `${money(-p.expenseMargin)} over`) : ''}</span></div>
        <div class="kpi"><span class="muted">Net to company</span><b>${money(p ? p.netProfit : 0)}</b></div>
      </div>
      ${perr ? `<p class="err">${esc(perr)}</p>` : ''}
      <table><thead><tr><th>Client line</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Amount</th></tr></thead><tbody>
      ${qq.lines.map((l) => `<tr><td>${esc(l.label)}</td><td class="num">${l.qty}</td><td class="num">${money(l.unit)}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}
      <tr><td class="totals">Total</td><td></td><td></td><td class="num totals">${money(qq.total)}</td></tr></tbody></table>
      ${p && p.totalUnits ? `<p class="muted" style="margin-top:12px">${p.totalUnits} share units at ${money(p.perUnit)} each. ${Math.abs(p.pool - p.paidOut) >= 0.005 ? `Rounding difference of ${money(p.pool - p.paidOut)} stays with the company.` : ''}</p>` : ''}`;
  }

  form.addEventListener('input', recompute);
  form.addEventListener('click', (ev) => {
    const add = ev.target.dataset.add;
    const del = ev.target.dataset.del;
    if (add) {
      lists[add].splice(0, lists[add].length, ...readTable(add), blanks[add]());
      redrawTable(add);
      const rows = document.querySelectorAll(`#${add} tbody tr`);
      rows[rows.length - 1]?.querySelector('input,select')?.focus();
      recompute();
    } else if (del !== undefined) {
      const key = ev.target.closest('table').id;
      const cur = readTable(key);
      cur.splice(Number(del), 1);
      lists[key].splice(0, lists[key].length, ...cur);
      redrawTable(key);
      recompute();
    }
  });
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const msg = document.getElementById('msg');
    msg.textContent = 'Saving…';
    try {
      const saved = id ? await call('PUT', `/api/jobs/${id}`, readAll()) : await call('POST', '/api/jobs', readAll());
      msg.textContent = 'Saved';
      if (!id) location.hash = `#/jobs/${saved.id}`;
    } catch (e) {
      msg.innerHTML = `<span class="err">${esc(e.message)}</span>`;
    }
  };
  const delBtn = document.getElementById('del');
  if (delBtn) delBtn.onclick = async () => {
    if (!confirm('Delete this job and its crew and expenses?')) return;
    await call('DELETE', `/api/jobs/${id}`);
    location.hash = '#/';
  };
  recompute();
}

// ---------- printable client quote ----------
async function viewQuote(id) {
  const job = await call('GET', `/api/jobs/${id}`);
  const qq = job.results.quote;
  app.innerHTML = `
  <p class="noprint"><a href="#/jobs/${id}">← Back to job</a> · <button class="link" id="printq">Print or save as PDF</button></p>
  <div class="card">
    <h2 style="font-size:22px">Quote: ${esc(job.name)}</h2>
    <p>Prepared for <b>${esc(job.client_name || '')}</b><br>
    ${job.site_from || job.site_to ? `${esc(job.site_from)} to ${esc(job.site_to)}<br>` : ''}
    ${job.start_date ? `Starting ${esc(job.start_date)}, ` : ''}${job.total_days} day${job.total_days == 1 ? '' : 's'}</p>
    <table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead><tbody>
    ${qq.lines.map((l) => `<tr><td>${esc(l.label)}</td><td class="num">${l.qty}</td><td class="num">${money(l.unit)}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}
    <tr><td class="totals">Total</td><td></td><td></td><td class="num totals">${money(qq.total)}</td></tr></tbody></table>
    <p class="muted" style="margin-top:16px">Additional work requested on site, such as extra monitor mounts, is billed at the add-on rates above.</p>
  </div>`;
  document.getElementById('printq').onclick = () => window.print();
}

// ---------- users ----------
async function viewUsers() {
  const users = await call('GET', '/api/users');
  app.innerHTML = `
  <p><a href="#/">← All jobs</a></p>
  <div class="card"><h2>People and logins</h2>
    <table><thead><tr><th>Name</th><th>Email</th><th>Role</th></tr></thead><tbody>
    ${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td><span class="pill">${esc(u.role)}</span></td></tr>`).join('')}
    </tbody></table>
  </div>
  <div class="card"><h2>Add a login</h2>
    <p class="muted">Only Management can see pricing and pay. Client and Crew logins will be used by the move tracker.</p>
    <form id="f" class="grid">
      <div><label>Name</label><input name="name" required></div>
      <div><label>Email</label><input name="email" type="email" required></div>
      <div><label>Role</label><select name="role"><option value="crew">Crew</option><option value="client">Client</option><option value="management">Management</option></select></div>
      <div><label>Temporary password (10+)</label><input name="password" minlength="10" required autocomplete="new-password"></div>
      <div style="align-self:end"><button style="width:100%">Add login</button></div>
    </form>
    <div class="err" id="e"></div>
  </div>`;
  document.getElementById('f').onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await call('POST', '/api/users', Object.fromEntries(new FormData(ev.target)));
      viewUsers();
    } catch (e) {
      document.getElementById('e').textContent = e.message;
    }
  };
}

boot();
