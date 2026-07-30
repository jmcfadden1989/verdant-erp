# Verdant

Next-generation ERP for fresh produce distribution.

**Status: Phase 0 — Foundations.** See `docs/roadmap.md` for the full build plan.

## What exists right now

- **Monorepo** (npm workspaces + TypeScript project references)
  - `packages/domain` — pure domain kernel: catch-weight quantities, the append-only inventory event model, and validated operations (receive, transfer/putaway/pick, transform/regrade, ship). Fully unit-tested.
  - `packages/db` — PostgreSQL schema (migration `0001_core_domain.sql`), migration runner, and a realistic demo-distributor seed.
  - `apps/api` — Fastify API skeleton: `/health`, `GET /inventory/on-hand`, `POST /lots/receive`.
- **Core schema:** tenants + RLS isolation, users/memberships with skill tiers, parties with multi-role support, the produce catalog hierarchy (commodity → variety → grade → size → pack → product with GTIN), location tree (warehouse/zone/slot/dock/truck), lots with grower provenance and lineage, the **append-only inventory event ledger** (UPDATE/DELETE blocked at the database level), an on-hand projection view, and an audit log.

## Local setup

Prereqs: Node 22+, Docker (for Postgres).

```bash
npm install
docker compose up -d          # local Postgres 16 on :5432
cp .env.example .env
export $(grep -v '^#' .env | xargs)   # or use a dotenv loader
npm run db:migrate
npm run db:seed               # creates 'Demo Produce Co.' with a received lot
npm run dev:api               # API on :3001
```

Try it:

```bash
curl localhost:3001/health
# tenant id is printed by the seed; also: SELECT id FROM tenants;
curl localhost:3001/inventory/on-hand -H "x-tenant-id: <TENANT_ID>"
```

Run the domain tests:

```bash
npm test
```

## Architecture doctrine (short version)

1. **Lot-centric, event-sourced inventory** — on-hand is a projection over an append-only ledger; traceability is the architecture, not a module.
2. **Agent-native** — every operation is an API call first; UIs and the AI liaison agent share one code path.
3. **Keyboard-speed UI** — coming in Phase 1; match green-screen speed with modern visuals.
4. **Offline-first mobile** — driver and warehouse apps (Phase 4–5).
5. **Self-serve setup** — implementation time is a product feature.

## Repo layout

```
apps/
  api/          Fastify API
packages/
  domain/       Pure TS domain kernel + tests
  db/           SQL migrations, migrate/seed scripts, pg pool helpers
docs/
  roadmap.md    Full 8-phase build roadmap
```
