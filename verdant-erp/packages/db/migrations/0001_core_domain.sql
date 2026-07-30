-- ============================================================================
-- Verdant ERP — Migration 0001: Core Domain
-- ============================================================================
-- Principles encoded here:
--   1. Multi-tenant: every row carries tenant_id; RLS policies enforce isolation.
--   2. Lot-centric: all inventory belongs to a lot; lots carry provenance.
--   3. Event-sourced inventory: inventory_events is APPEND-ONLY. Current
--      on-hand is a projection over events, never a mutated column.
--   4. Catch-weight native: quantities always track units AND weight.
--   5. Audit-everything: audit_log captures every write with actor + before/after.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto"; -- gen_random_uuid()

-- ---------------------------------------------------------------------------
-- TENANCY & IDENTITY
-- ---------------------------------------------------------------------------

CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE,          -- e.g. 'acme-produce'
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  settings    jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  display_name  text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  is_active     boolean NOT NULL DEFAULT true
);

-- A user's membership in a tenant, with a proficiency tier that the UI and
-- the AI liaison agent use to adapt depth (roadmap: basic/intermediate/advanced).
CREATE TYPE user_tier AS ENUM ('basic', 'intermediate', 'advanced');

CREATE TABLE memberships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  role       text NOT NULL,                  -- 'owner','admin','sales','buyer','warehouse','driver','accounting','readonly'
  tier       user_tier NOT NULL DEFAULT 'basic',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id)
);

-- ---------------------------------------------------------------------------
-- PARTIES (one party, many roles: a grower can also be a vendor and a carrier)
-- ---------------------------------------------------------------------------

CREATE TABLE parties (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  code         text NOT NULL,                -- short human code used at the order desk
  name         text NOT NULL,
  gln          text,                         -- GS1 Global Location Number (GS1-readiness)
  contact      jsonb NOT NULL DEFAULT '{}',  -- phones, emails, addresses
  terms        jsonb NOT NULL DEFAULT '{}',  -- payment terms, credit limit, etc.
  notes        text,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

CREATE TYPE party_role AS ENUM ('customer', 'vendor', 'grower', 'carrier', 'broker');

CREATE TABLE party_roles (
  party_id  uuid NOT NULL REFERENCES parties(id),
  role      party_role NOT NULL,
  PRIMARY KEY (party_id, role)
);

-- ---------------------------------------------------------------------------
-- CATALOG: Commodity -> Variety -> Grade -> Size -> Pack => Product
-- Produce-specific hierarchy. A "product" is the sellable combination.
-- ---------------------------------------------------------------------------

CREATE TABLE commodities (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  code       text NOT NULL,                  -- 'APL'
  name       text NOT NULL,                  -- 'Apples'
  UNIQUE (tenant_id, code)
);

CREATE TABLE varieties (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  commodity_id  uuid NOT NULL REFERENCES commodities(id),
  code          text NOT NULL,               -- 'HCRISP'
  name          text NOT NULL,               -- 'Honeycrisp'
  UNIQUE (tenant_id, commodity_id, code)
);

-- Grades and sizes are commodity-scoped attribute vocabularies.
CREATE TABLE grades (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  commodity_id  uuid NOT NULL REFERENCES commodities(id),
  code          text NOT NULL,               -- 'US1', 'CHOICE', 'JUICE'
  name          text NOT NULL,
  UNIQUE (tenant_id, commodity_id, code)
);

CREATE TABLE sizes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  commodity_id  uuid NOT NULL REFERENCES commodities(id),
  code          text NOT NULL,               -- '88', 'JBO', 'MED'
  name          text NOT NULL,
  UNIQUE (tenant_id, commodity_id, code)
);

-- Pack = physical packaging spec. Catch-weight lives here:
-- if is_catch_weight, nominal_weight_lb is an estimate; actual weight is
-- captured per-lot/per-event.
CREATE TABLE packs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL,          -- '40LB-CTN', '24CT-CS'
  name               text NOT NULL,          -- '40 lb Carton'
  unit_name          text NOT NULL DEFAULT 'case',
  nominal_weight_lb  numeric(10,2),          -- expected weight per unit
  is_catch_weight    boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, code)
);

-- The sellable/buyable item. GTIN here for GS1/PTI labeling.
CREATE TABLE products (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  code          text NOT NULL,               -- desk-speed short code
  description   text NOT NULL,               -- 'Apples Honeycrisp US1 88ct 40lb Ctn'
  commodity_id  uuid NOT NULL REFERENCES commodities(id),
  variety_id    uuid REFERENCES varieties(id),
  grade_id      uuid REFERENCES grades(id),
  size_id       uuid REFERENCES sizes(id),
  pack_id       uuid NOT NULL REFERENCES packs(id),
  gtin          text,                        -- GS1 GTIN-14 for case labels
  is_organic    boolean NOT NULL DEFAULT false,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

-- ---------------------------------------------------------------------------
-- LOCATIONS: warehouse -> zone -> slot, plus trucks and docks.
-- Self-referencing tree keeps it simple and flexible.
-- ---------------------------------------------------------------------------

CREATE TYPE location_type AS ENUM ('warehouse', 'zone', 'slot', 'dock', 'truck', 'staging', 'virtual');

CREATE TABLE locations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  parent_id   uuid REFERENCES locations(id),
  type        location_type NOT NULL,
  code        text NOT NULL,                 -- 'WH1', 'WH1-COOLER', 'A-04-2'
  name        text NOT NULL,
  temp_zone   text,                          -- 'dry','cooler','freezer','banana'
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, code)
);

-- ---------------------------------------------------------------------------
-- LOTS: the atom of traceability. Created at receipt (or by transform).
-- ---------------------------------------------------------------------------

CREATE TABLE lots (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  lot_number         text NOT NULL,          -- human/label-facing, unique per tenant
  product_id         uuid NOT NULL REFERENCES products(id),
  vendor_party_id    uuid REFERENCES parties(id),   -- who we bought it from
  grower_party_id    uuid REFERENCES parties(id),   -- who grew it (traceability)
  origin_country     text,                   -- COOL compliance
  origin_region      text,
  received_at        timestamptz,
  grower_lot_ref     text,                   -- upstream lot/PO reference
  pti_case_gtin      text,                   -- PTI label data
  parent_lot_id      uuid REFERENCES lots(id),      -- set when created by regrade/repack
  attributes         jsonb NOT NULL DEFAULT '{}',   -- inspection scores, temps, photos refs
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, lot_number)
);

-- ---------------------------------------------------------------------------
-- INVENTORY EVENT LEDGER — APPEND ONLY. The spine of the whole system.
-- On-hand = SUM of signed quantities per (lot, location).
-- Traceability = walk the events (and lot parentage) forward or back.
-- ---------------------------------------------------------------------------

CREATE TYPE inventory_event_type AS ENUM (
  'RECEIVE',        -- + at receiving location
  'PUTAWAY',        -- - from dock, + to slot (two rows, same group_id)
  'TRANSFER',       -- - from, + to (two rows, same group_id)
  'TRANSFORM_OUT',  -- - from source lot (regrade/repack consumes)
  'TRANSFORM_IN',   -- + to child lot   (regrade/repack produces)
  'PICK',           -- - from slot, + to staging/truck (two rows)
  'SHIP',           -- - leaves our custody (references order/stop)
  'ADJUST',         -- +/- cycle count, shrink, damage
  'DUMP'            -- - destroyed/donated (claims & PACA relevance)
);

CREATE TABLE inventory_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  seq            bigint GENERATED ALWAYS AS IDENTITY,  -- total order within DB
  group_id       uuid NOT NULL DEFAULT gen_random_uuid(), -- ties paired rows (transfer legs) & batch ops
  event_type     inventory_event_type NOT NULL,
  lot_id         uuid NOT NULL REFERENCES lots(id),
  location_id    uuid NOT NULL REFERENCES locations(id),
  qty_units      numeric(14,3) NOT NULL,      -- signed: + in, - out
  weight_lb      numeric(14,3),               -- signed actual weight (catch-weight)
  ref_type       text,                        -- 'purchase_order','sales_order','work_order',...
  ref_id         uuid,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  recorded_by    uuid REFERENCES users(id),
  note           text,
  CONSTRAINT qty_nonzero CHECK (qty_units <> 0 OR (weight_lb IS NOT NULL AND weight_lb <> 0))
);

CREATE INDEX idx_inv_events_lot      ON inventory_events (tenant_id, lot_id, seq);
CREATE INDEX idx_inv_events_location ON inventory_events (tenant_id, location_id, seq);
CREATE INDEX idx_inv_events_ref      ON inventory_events (tenant_id, ref_type, ref_id);

-- Ledger is append-only: block UPDATE and DELETE at the database level.
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'inventory_events is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER inventory_events_no_update
  BEFORE UPDATE OR DELETE ON inventory_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Convenience projection: current on-hand by lot & location.
CREATE VIEW inventory_on_hand AS
SELECT
  e.tenant_id,
  e.lot_id,
  l.product_id,
  e.location_id,
  SUM(e.qty_units)                AS units_on_hand,
  SUM(COALESCE(e.weight_lb, 0))   AS weight_lb_on_hand,
  MAX(e.occurred_at)              AS last_movement_at
FROM inventory_events e
JOIN lots l ON l.id = e.lot_id
GROUP BY e.tenant_id, e.lot_id, l.product_id, e.location_id
HAVING SUM(e.qty_units) <> 0 OR SUM(COALESCE(e.weight_lb, 0)) <> 0;

-- ---------------------------------------------------------------------------
-- AUDIT LOG — every write path records here (enforced in the app layer).
-- ---------------------------------------------------------------------------

CREATE TABLE audit_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  actor_id    uuid REFERENCES users(id),
  actor_kind  text NOT NULL DEFAULT 'user',  -- 'user' | 'agent' | 'system' | 'edi'
  action      text NOT NULL,                 -- 'lot.receive', 'product.create', ...
  entity      text NOT NULL,
  entity_id   uuid,
  before      jsonb,
  after       jsonb,
  at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_entity ON audit_log (tenant_id, entity, entity_id, seq);

-- ---------------------------------------------------------------------------
-- ROW-LEVEL SECURITY (tenant isolation). App sets: SET app.tenant_id = '...'
-- ---------------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'parties','party_roles_skip','commodities','varieties','grades','sizes',
    'packs','products','locations','lots','inventory_events','audit_log','memberships'
  ] LOOP
    IF t = 'party_roles_skip' THEN CONTINUE; END IF; -- party_roles has no tenant_id; isolated via parties FK
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_setting(''app.tenant_id'', true)::uuid)',
      t
    );
  END LOOP;
END $$;
