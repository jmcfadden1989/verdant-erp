# Next-Generation Produce ERP — Build Roadmap

**Working codename:** TBD (pick early — it goes in the repo, the schema, and the pitch)
**Target:** Full-stack, cloud-native ERP for fresh produce distribution that directly competes with Aptean Produce Pro / Aptean Fresh Produce ERP
**Strategy:** Build the whole system, but ship it in vertical slices that each work end-to-end. Pilot downmarket ($5–50M distributors) where Aptean is overpriced, then move up.

---

## The Design Doctrine (what makes this "next generation")

Every legacy ERP pain point maps to an architectural decision we make on day one. These are the non-negotiables that everything below is built on:

1. **Lot-centric, event-sourced inventory.** Every unit of product is tracked as a lot from receipt to delivery. Inventory is an append-only ledger of movements (receive, regrade, repack, transfer, pick, ship, dump). Traceability, FSMA 204 reporting, and shrink analysis fall out of the architecture for free instead of being bolted-on modules. Legacy systems mutate inventory records and reconstruct history painfully; we never mutate, we only append.

2. **Agent-native from the first commit.** Every action a user can take in the UI exists first as a typed, permissioned API operation. The AI agent liaison isn't a chatbot glued on top — it calls the same operations users do. This is the single biggest structural advantage over Aptean: they'd have to rewrite their core to match it.

3. **Keyboard-speed UI with modern visuals.** Produce Pro's green-screen heritage is ugly but *fast* — veteran order desk staff fly through it. The mistake modern competitors make is building pretty, mouse-driven UIs that are slower for power users. We build command-palette-first, keyboard-navigable screens that are both faster AND beautiful. Speed budget: order entry line item in under 2 seconds.

4. **Offline-first mobile.** Warehouses and trucks have dead zones. The driver app and warehouse app work fully offline and sync when connected. Non-negotiable for field credibility.

5. **Self-serve everything.** Legacy ERP implementations take 6–18 months and six figures of consulting. Every setup flow (company onboarding, EDI trading partner setup, label templates, pricing rules) is designed to be completed by the customer, assisted by the AI agent. Implementation time is a product feature.

6. **Multi-tenant SaaS with real APIs.** One codebase, tenant-isolated data, public documented API from day one. Customers own their data and can export everything.

---

## Recommended Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript end-to-end | One language across web, mobile, API, agents; fastest iteration with AI-assisted coding |
| Database | PostgreSQL | Battle-tested, handles the ledger model, row-level security for multi-tenancy |
| Backend | Node.js + Fastify (or NestJS), tRPC/OpenAPI | Typed contracts shared with frontends; OpenAPI doubles as agent tool definitions |
| Web frontend | React + Vite, TanStack Router/Query | Command-palette UX, real-time updates |
| Mobile (driver + warehouse) | React Native (Expo) | One team, both apps, offline-first with local SQLite sync |
| Jobs/events | Postgres-backed queue (pg-boss) → upgrade later | Keep infra simple until scale demands more |
| AI agent layer | Anthropic API, tools = the same OpenAPI operations | Liaison agent, EDI setup assistant, order-by-text |
| Infra | Fly.io / Render / AWS (decide at Phase 0) | Boring, cheap, scalable |
| Auth | Multi-tenant with roles + granular permissions | Basic/intermediate/advanced user levels built into the permission model |

---

## Phase 0 — Foundations (Weeks 1–3)

**Goal: a running skeleton with the domain model that everything else depends on.**

- Monorepo scaffold (apps: web, driver, warehouse, api; packages: domain, db, ui, agent-tools)
- Multi-tenant auth, roles, permission framework (the basic/intermediate/advanced tiers live here)
- **The core domain model** — this is the make-or-break work of the entire project:
  - Commodity → Variety → Grade → Size → Pack hierarchy (produce-specific product catalog)
  - Units of measure with catch-weight support (cases, pounds, both at once)
  - Lots: origin, grower, received date, condition, country of origin, GTIN, PTI data
  - Locations: warehouses, zones, slots, trucks, docks
  - Trading partners: customers, vendors, growers, carriers (one party model, multiple roles)
  - The inventory event ledger (the append-only spine)
- Audit log on every table from day one
- CI, testing harness, seed data generator (fake produce distributor with realistic volume)

**Exit criteria:** can receive a lot into a warehouse via API and see it in inventory, with full event history.

## Phase 1 — Vertical Slice #1: Receive-to-Ship (Weeks 3–8)

**Goal: the thinnest possible end-to-end flow a real distributor would recognize.**

- Product catalog management UI
- Purchase orders (simple form) → receiving screen (with lot creation, catch weights, initial QC pass/fail)
- Inventory views: on-hand by lot, by product, by location, aging/days-in-house
- Sales order entry v1 — keyboard-first, command palette, customer item aliases, real-time availability
- Allocation (which lots fill which orders — FIFO/FEFO with manual override)
- Pick ticket generation → confirm pick → invoice generation → PDF
- Basic customer and vendor records

**Exit criteria:** demo a full day-in-the-life: buy product, receive it, sell it, pick it, invoice it. This is the demo that gets discovery calls to lean forward.

## Phase 2 — Buy Side Depth (Weeks 8–14)

- Full purchasing workflow: buy sheets, market pricing, standing orders
- QC/inspection module with photos, temperature logs, USDA-style defect scoring
- **Regrade/repack engine** — split lots, merge lots, transform packs, with full lineage (this is where legacy competitors are weakest and traceability is hardest)
- Consignment and price-after-sale purchasing
- Grower accounting: settlements, advances, deductions, pool accounting
- PACA trust tracking and reporting
- Vendor returns, rejections, claims

## Phase 3 — Sell Side Depth (Weeks 14–20)

- Pricing engine: price lists, customer-specific pricing, market-based day-of pricing, margin guardrails, contract pricing
- Order desk power tools: template orders, order copy, multi-order buying view, "book" view of the day
- Credits, returns, adjustments, rebills
- AR: statements, aging, payment application, credit holds
- Customer portal v1 (order status, invoices, ordering)
- Brokerage/pass-through transaction support

## Phase 4 — Warehouse (Weeks 20–28)

- WMS: directed putaway, slotting, replenishment, cycle counts
- Wave/route-based pick planning
- **Voice picking:** Vocollect/Honeywell integration path AND a native voice mode in our warehouse app (phone + Bluetooth headset — undercut the dedicated-hardware model)
- Label engine: PTI case labels, GS1-128, pallet tags (SSCC), custom customer labels — template designer with self-serve setup
- Staging, load building, truck check

## Phase 5 — Logistics & Driver App (Weeks 28–34)

- Route planning: stops, sequencing, truck/driver assignment (map-based, drag-to-reorder)
- **Driver app (the Samsara-usability bar):** manifest, turn-by-turn handoff, arrival detection, scan-off at delivery, signature/photo POD, damage/shortage capture with instant credit workflow, on-the-spot invoice edits and reprint, cash/check collection, offline everything
- Dispatch board with live truck status
- Customer delivery notifications (ETA texts)

## Phase 6 — Compliance, EDI & Accounting (Weeks 34–42)

- **FSMA 204 / traceability:** one-click trace-forward and trace-back from any lot, FDA-format exports — this is a headline sales feature, not a checkbox
- GS1 readiness: GTIN management, GLN support, data quality validation baked into the catalog
- **EDI overhaul:** modern EDI platform (850/856/810/846 etc.) with the AI agent as setup assistant — "connect me to Sysco" becomes a guided conversation, not a $5k consulting engagement. Trading partner templates library.
- Accounting: start with a rock-solid GL export to QuickBooks/NetSuite/Sage, then build native GL later (do NOT build a GL first — it's a two-year trap and nobody switches ERPs for the GL)

## Phase 7 — The Agent Layer (Weeks 20+ — runs in parallel once APIs exist)

- **Liaison agent:** every user gets an assistant that adapts to their tier — teaches basics to new users, executes multi-step tasks for advanced users, answers "why is this number what it is" with real data lineage
- Order intake agent: customers text/email/call orders in natural language → structured draft orders for desk approval
- EDI setup agent, label setup agent, onboarding agent
- Anomaly watchdog: margin erosion, aging inventory, short-pay patterns, missed price updates

## Phase 8 — Pilot & Migration (Weeks 42–52)

- Produce Pro data migration toolkit (their customers' data, importable in days)
- Tenant provisioning, billing, backup/restore, SOC 2 groundwork
- 2–3 design partner pilots running live operations
- Pricing model: flat + usage tiers, undercut Aptean's per-seat + services model

---

## What We Deliberately Fix vs. Legacy ERPs

| Legacy pain | Our answer |
|---|---|
| 6–18 month implementations | Self-serve onboarding + agent-assisted setup, target: live in 30 days |
| EDI setup costs thousands per partner | Template library + agent-guided setup, target: same-day |
| Ugly but fast green screens | Keyboard-first modern UI — keep the speed, fix everything else |
| Traceability as an add-on module | Event-sourced ledger — traceability is the architecture |
| Reports locked behind consultants | Every screen exports; natural-language reporting via agent |
| No real APIs | Public API is the product's own foundation |
| Per-seat pricing punishes growth | Flat tiers; drivers and warehouse users free |
| On-prem servers in the office closet | Cloud, offline-capable mobile |

---

## Decisions Needed From You Before Phase 0 Starts

1. **Name/codename** for the repo and schema
2. **Stack sign-off** (or preferences to override the recommendations above)
3. **Pilot profile:** confirm downmarket-first ($5–50M distributors) vs. attacking Produce Pro's install base immediately
4. **Domain access:** who can we get on calls? Even 3–5 produce operations people reviewing Phase 1 screens will save us months of wrong assumptions
5. **Infra budget:** ~$100–300/mo covers dev + pilot infrastructure comfortably

## Immediate Next Steps (this week)

1. You make the four decisions above
2. I scaffold the monorepo + core domain schema (Phase 0 start)
3. First working build: receive a lot, see inventory, full event history
4. Weekly cadence: each session ends with running code, roadmap updated with reality
