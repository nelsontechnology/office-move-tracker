// Office move tracker: Cloudflare Worker entry.
// Serves the single-page app and a JSON API backed by D1.
import { quote, payout, minCrew } from '../public/money.js';
import APP_HTML from '../public/index.html';
import APP_JS from '../public/app.js.txt';
import MONEY_JS from '../public/money.js.txt';

const SESSION_DAYS = 30;
const COOKIE = 'omt_session';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const err = (status, message) => json({ error: message }, status);

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'",
};
const asset = (body, type) =>
  new Response(body, { headers: { 'content-type': type, 'cache-control': 'no-cache', ...SECURITY_HEADERS } });

// ---------- crypto helpers ----------
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n) => toHex(crypto.getRandomValues(new Uint8Array(n)));

async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return toHex(bits);
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- auth ----------
function getCookie(req, name) {
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

async function currentUser(req, env) {
  const token = getCookie(req, COOKIE);
  if (!token) return null;
  return env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > datetime('now')`
  ).bind(token).first();
}

async function startSession(env, userId) {
  const token = randomHex(32);
  await env.DB.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', ?))`)
    .bind(token, userId, `+${SESSION_DAYS} days`).run();
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

async function createUser(env, { email, name, role, password }) {
  if (!email || !name || !password) throw new Error('Email, name and password are required');
  if (password.length < 10) throw new Error('Password must be at least 10 characters');
  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  const r = await env.DB.prepare(`INSERT INTO users (email, name, role, pw_hash, pw_salt) VALUES (?, ?, ?, ?, ?)`)
    .bind(email.trim(), name.trim(), role, hash, salt).run();
  return r.meta.last_row_id;
}

// ---------- jobs ----------
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

function cleanQuote(q = {}) {
  return {
    locations: { count: num(q.locations?.count), rate: num(q.locations?.rate) },
    addOns: (q.addOns || []).filter((a) => a && a.name).map((a) => ({ name: String(a.name), count: num(a.count), unitPrice: num(a.unitPrice) })),
    travel: (q.travel || []).filter((t) => t && t.name).map((t) => ({ name: String(t.name), amount: num(t.amount) })),
    lodging: { rooms: num(q.lodging?.rooms), nights: num(q.lodging?.nights), rate: num(q.lodging?.rate) },
    perDiem: { people: num(q.perDiem?.people), days: num(q.perDiem?.days), rate: num(q.perDiem?.rate) },
  };
}

function cleanPlan(p = {}) {
  return {
    teardownMinutes: num(p.teardownMinutes, 5.2),
    setupMinutes: num(p.setupMinutes, 9),
    teardownHours: num(p.teardownHours),
    setupHours: num(p.setupHours),
    efficiency: Math.min(1, Math.max(0.1, num(p.efficiency, 1))),
    plannedCrew: Math.max(0, Math.round(num(p.plannedCrew))),
    crewShare: Math.min(1, Math.max(0, num(p.crewShare, 0.5))),
  };
}

// Human-readable list of what changed between two saved versions of a job.
const FIELD_LABELS = {
  name: 'Job name', client_name: 'Client', contract_type: 'Contract type', site_from: 'From', site_to: 'To',
  start_date: 'Start date', total_days: 'Total days', status: 'Status', notes: 'Notes',
  'quote.locations.count': 'Setups', 'quote.locations.rate': 'Rate per setup',
  'quote.lodging.rooms': 'Hotel rooms', 'quote.lodging.nights': 'Nights', 'quote.lodging.rate': 'Room rate',
  'quote.perDiem.people': 'Per diem people', 'quote.perDiem.days': 'Per diem days', 'quote.perDiem.rate': 'Per diem rate',
  'plan.teardownMinutes': 'Tear down minutes each', 'plan.setupMinutes': 'Set up minutes each',
  'plan.teardownHours': 'Tear down window (h)', 'plan.setupHours': 'Set up window (h)', 'plan.efficiency': 'Efficiency',
  'plan.plannedCrew': 'Planned crew size', 'plan.crewShare': 'Crew share',
};
const listText = (items, fmt) => items.map(fmt).join('; ') || 'none';
function diffJobs(before, after) {
  const out = [];
  const get = (o, path) => path.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
  for (const [path, label] of Object.entries(FIELD_LABELS)) {
    const pct = path === 'plan.efficiency' || path === 'plan.crewShare';
    const show = (v) => (pct && v !== '' ? `${Math.round(Number(v) * 100)}%` : v);
    const a = show(get(before, path) ?? '');
    const b = show(get(after, path) ?? '');
    if (String(a) !== String(b)) out.push({ field: label, from: path === 'notes' ? '(edited)' : String(a), to: path === 'notes' ? '' : String(b) });
  }
  const lists = [
    ['Add-ons', (x) => x.quote.addOns, (a) => `${a.name} ${a.count} x ${a.unitPrice}`],
    ['Travel', (x) => x.quote.travel, (t) => `${t.name} ${t.amount}`],
    ['Crew', (x) => x.crew, (c) => `${c.name} (${c.weight}, ${c.days}d)`],
    ['Expenses', (x) => x.expenses, (e) => `${e.category} ${e.description} ${e.amount}`],
  ];
  for (const [label, pick, fmt] of lists) {
    const a = listText(pick(before), fmt);
    const b = listText(pick(after), fmt);
    if (a !== b) out.push({ field: label, from: a, to: b });
  }
  return out;
}

async function loadJob(env, id) {
  const job = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(id).first();
  if (!job) return null;
  const crew = (await env.DB.prepare('SELECT id, name, weight, days FROM crew WHERE job_id = ? ORDER BY id').bind(id).all()).results;
  const expenses = (await env.DB.prepare('SELECT id, category, description, amount FROM expenses WHERE job_id = ? ORDER BY id').bind(id).all()).results;
  const q = JSON.parse(job.quote_json || '{}');
  const plan = cleanPlan(JSON.parse(job.plan_json || '{}'));
  delete job.quote_json;
  delete job.plan_json;
  const history = (await env.DB.prepare('SELECT user_name, changed_at, changes_json FROM job_changes WHERE job_id = ? ORDER BY id DESC LIMIT 100').bind(id).all()).results
    .map((h) => ({ user: h.user_name, at: h.changed_at, changes: JSON.parse(h.changes_json) }));
  const qq = quote(cleanQuote(q));
  let pay = null;
  let payError = null;
  try {
    pay = payout(qq, crew, expenses, { totalDays: job.total_days, crewShare: plan.crewShare });
  } catch (e) {
    payError = e.message;
  }
  const staffing = minCrew({ ...plan, setups: cleanQuote(q).locations.count });
  return { ...job, quote: cleanQuote(q), plan, crew, expenses, history, results: { quote: qq, payout: pay, payError, staffing } };
}

async function saveJob(env, id, body, user) {
  const fields = {
    name: String(body.name || '').trim() || 'Untitled job',
    client_name: String(body.client_name || ''),
    contract_type: body.contract_type === 'mover' ? 'mover' : 'direct',
    site_from: String(body.site_from || ''),
    site_to: String(body.site_to || ''),
    start_date: body.start_date || null,
    total_days: Math.max(1, Math.round(num(body.total_days, 1))),
    status: ['quote', 'scheduled', 'active', 'done', 'cancelled'].includes(body.status) ? body.status : 'quote',
    quote_json: JSON.stringify(cleanQuote(body.quote)),
    notes: String(body.notes || ''),
    plan_json: JSON.stringify(cleanPlan(body.plan)),
    updated_by: user.name,
  };
  const crew = (body.crew || []).filter((c) => c && String(c.name || '').trim());
  for (const c of crew) {
    const w = num(c.weight, 1);
    const d = num(c.days, 0);
    if (w < 0 || w > 1) throw new Error(`Weight for ${c.name} must be between 0 and 1`);
    if (d < 0 || d > fields.total_days) throw new Error(`${c.name} can work 0 to ${fields.total_days} days`);
  }
  const expenses = (body.expenses || []).filter((e) => e && (e.category || e.description) && num(e.amount) !== 0);

  const stmts = [];
  const normalized = {
    ...fields, quote: JSON.parse(fields.quote_json), plan: JSON.parse(fields.plan_json),
    crew: crew.map((c) => ({ name: String(c.name).trim(), weight: num(c.weight, 1), days: num(c.days, 0) })),
    expenses: expenses.map((e) => ({ category: String(e.category || 'other'), description: String(e.description || ''), amount: num(e.amount) })),
  };
  if (id) {
    const before = await loadJob(env, id);
    const changes = diffJobs(before, normalized);
    if (changes.length) {
      stmts.push(env.DB.prepare('INSERT INTO job_changes (job_id, user_name, changes_json) VALUES (?,?,?)').bind(id, user.name, JSON.stringify(changes)));
    }
    stmts.push(env.DB.prepare(
      `UPDATE jobs SET name=?, client_name=?, contract_type=?, site_from=?, site_to=?, start_date=?, total_days=?, status=?, quote_json=?, notes=?, plan_json=?, updated_by=?, updated_at=datetime('now') WHERE id=?`
    ).bind(...Object.values(fields), id));
  } else {
    const r = await env.DB.prepare(
      `INSERT INTO jobs (name, client_name, contract_type, site_from, site_to, start_date, total_days, status, quote_json, notes, plan_json, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(...Object.values(fields)).run();
    id = r.meta.last_row_id;
    stmts.push(env.DB.prepare('INSERT INTO job_changes (job_id, user_name, changes_json) VALUES (?,?,?)').bind(id, user.name, JSON.stringify([{ field: 'Job', from: '', to: 'created' }])));
  }
  stmts.push(env.DB.prepare('DELETE FROM crew WHERE job_id = ?').bind(id));
  stmts.push(env.DB.prepare('DELETE FROM expenses WHERE job_id = ?').bind(id));
  for (const c of crew) {
    stmts.push(env.DB.prepare('INSERT INTO crew (job_id, name, weight, days) VALUES (?,?,?,?)').bind(id, String(c.name).trim(), num(c.weight, 1), num(c.days, 0)));
  }
  for (const e of expenses) {
    stmts.push(env.DB.prepare('INSERT INTO expenses (job_id, category, description, amount) VALUES (?,?,?,?)').bind(id, String(e.category || 'other'), String(e.description || ''), num(e.amount)));
  }
  await env.DB.batch(stmts);
  return id;
}

// ---------- router ----------
async function api(req, env, url) {
  const path = url.pathname;
  const method = req.method;
  const body = method === 'GET' || method === 'DELETE' ? null : await req.json().catch(() => ({}));

  // First-run setup: only while no users exist, and only with the setup token.
  if (path === '/api/setup') {
    const count = (await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first()).n;
    if (method === 'GET') return json({ needed: count === 0 });
    if (count > 0) return err(403, 'Setup is already done');
    if (!env.SETUP_TOKEN || !safeEqual(String(body.token || ''), env.SETUP_TOKEN)) return err(403, 'Setup code is wrong');
    try {
      const id = await createUser(env, { ...body, role: 'management' });
      return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json', 'set-cookie': await startSession(env, id) } });
    } catch (e) {
      return err(400, e.message);
    }
  }

  if (path === '/api/login' && method === 'POST') {
    const u = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(String(body.email || '').trim()).first();
    const ok = u && safeEqual(await hashPassword(String(body.password || ''), u.pw_salt), u.pw_hash);
    if (!ok) return err(401, 'Email or password is wrong');
    return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json', 'set-cookie': await startSession(env, u.id) } });
  }

  if (path === '/api/logout' && method === 'POST') {
    const token = getCookie(req, COOKIE);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return new Response('{}', { headers: { 'content-type': 'application/json', 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` } });
  }

  const user = await currentUser(req, env);
  if (!user) return err(401, 'Please sign in');
  if (path === '/api/me') return json(user);

  // Everything below is money: management only.
  if (user.role !== 'management') return err(403, 'Not allowed');

  if (path === '/api/users' && method === 'GET') {
    return json((await env.DB.prepare('SELECT id, email, name, role, created_at FROM users ORDER BY name').all()).results);
  }
  if (path === '/api/users' && method === 'POST') {
    const role = ['management', 'client', 'crew'].includes(body.role) ? body.role : 'crew';
    try {
      return json({ id: await createUser(env, { ...body, role }) });
    } catch (e) {
      return err(400, e.message.includes('UNIQUE') ? 'That email already has an account' : e.message);
    }
  }

  if (path === '/api/jobs' && method === 'GET') {
    const rows = (await env.DB.prepare('SELECT id, name, client_name, contract_type, start_date, total_days, status, quote_json FROM jobs ORDER BY COALESCE(start_date, created_at) DESC').all()).results;
    return json(rows.map((j) => {
      const total = quote(cleanQuote(JSON.parse(j.quote_json || '{}'))).total;
      delete j.quote_json;
      return { ...j, total };
    }));
  }
  if (path === '/api/jobs' && method === 'POST') {
    try {
      return json(await loadJob(env, await saveJob(env, null, body, user)));
    } catch (e) {
      return err(400, e.message);
    }
  }
  const m = path.match(/^\/api\/jobs\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    if (method === 'GET') {
      const job = await loadJob(env, id);
      return job ? json(job) : err(404, 'Job not found');
    }
    if (method === 'PUT') {
      if (!(await env.DB.prepare('SELECT id FROM jobs WHERE id = ?').bind(id).first())) return err(404, 'Job not found');
      try {
        await saveJob(env, id, body, user);
        return json(await loadJob(env, id));
      } catch (e) {
        return err(400, e.message);
      }
    }
    if (method === 'DELETE') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM crew WHERE job_id = ?').bind(id),
        env.DB.prepare('DELETE FROM expenses WHERE job_id = ?').bind(id),
        env.DB.prepare('DELETE FROM job_changes WHERE job_id = ?').bind(id),
        env.DB.prepare('DELETE FROM jobs WHERE id = ?').bind(id),
      ]);
      return json({ ok: true });
    }
  }
  return err(404, 'Not found');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.hostname === `www.${env.APP_DOMAIN}`) {
      return Response.redirect(`https://${env.APP_DOMAIN}${url.pathname}${url.search}`, 301);
    }
    if (url.pathname.startsWith('/api/')) {
      // Same-origin check for state-changing requests.
      if (req.method !== 'GET') {
        const origin = req.headers.get('origin');
        if (origin && new URL(origin).host !== url.host) return err(403, 'Bad origin');
      }
      try {
        return await api(req, env, url);
      } catch (e) {
        console.error(e);
        return err(500, 'Something went wrong');
      }
    }
    if (url.pathname === '/app.js') return asset(APP_JS, 'text/javascript; charset=utf-8');
    if (url.pathname === '/money.js') return asset(MONEY_JS, 'text/javascript; charset=utf-8');
    return asset(APP_HTML, 'text/html; charset=utf-8');
  },
};
