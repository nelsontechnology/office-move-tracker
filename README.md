# TeamTech Moves

Quote, crew pay and (next) field tracker for office moves. Cloudflare Worker + D1.

- `public/money.js`: pricing and pay rules (shared by server and browser). Tested in `test/`.
- `src/worker.js`: API, logins and roles. Only Management can see money.
- `public/index.html`, `public/app.js`: the web app.
- `migrations/`: D1 schema.

## Commands
- `npm test`: run the pricing and pay tests.
- `npm run migrate:local && npm run dev`: run locally (put `SETUP_TOKEN="..."` in `.dev.vars`).

## Deploy
Cloudflare Workers Builds deploys `main` on every push.
Deploy command: `npx wrangler d1 migrations apply teamtech-moves --remote && npx wrangler deploy`.

## Pay rules
Client total = locations x rate + add-ons + travel + lodging + per diem.
Pool = half the client total. Each person's units = weight x days worked; pay = pool x units / total units.
Our expenses come out of the company half, never the pool.
