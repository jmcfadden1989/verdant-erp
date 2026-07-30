/**
 * Seed a demo tenant that looks like a real small produce distributor:
 * a warehouse with cooler/dry zones, a handful of commodities with real
 * variety/grade/size/pack structures, trading partners, and one received lot.
 */
import { getPool } from './index.js';

async function main(): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const tenant = await one<{ id: string }>(
      client,
      `INSERT INTO tenants (slug, name) VALUES ('demo-produce', 'Demo Produce Co.')
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    );
    const t = tenant.id;
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [t]);

    const user = await one<{ id: string }>(
      client,
      `INSERT INTO users (email, display_name) VALUES ('owner@demo-produce.test', 'Demo Owner')
       ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name RETURNING id`,
    );
    await client.query(
      `INSERT INTO memberships (tenant_id, user_id, role, tier)
       VALUES ($1, $2, 'owner', 'advanced') ON CONFLICT (tenant_id, user_id) DO NOTHING`,
      [t, user.id],
    );

    // Locations: WH1 -> cooler zone -> slots, plus dock and a truck
    const wh = await one<{ id: string }>(client, `INSERT INTO locations (tenant_id, type, code, name) VALUES ($1,'warehouse','WH1','Main Warehouse') ON CONFLICT (tenant_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t]);
    const cooler = await one<{ id: string }>(client, `INSERT INTO locations (tenant_id, parent_id, type, code, name, temp_zone) VALUES ($1,$2,'zone','WH1-COOLER','Cooler','cooler') ON CONFLICT (tenant_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t, wh.id]);
    const dock = await one<{ id: string }>(client, `INSERT INTO locations (tenant_id, parent_id, type, code, name) VALUES ($1,$2,'dock','WH1-DOCK1','Receiving Dock 1') ON CONFLICT (tenant_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t, wh.id]);
    const slot = await one<{ id: string }>(client, `INSERT INTO locations (tenant_id, parent_id, type, code, name, temp_zone) VALUES ($1,$2,'slot','C-01-1','Cooler Slot C-01-1','cooler') ON CONFLICT (tenant_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t, cooler.id]);
    await client.query(`INSERT INTO locations (tenant_id, type, code, name) VALUES ($1,'truck','TRK-101','Truck 101') ON CONFLICT (tenant_id, code) DO NOTHING`, [t]);

    // Parties
    const vendor = await one<{ id: string }>(client, `INSERT INTO parties (tenant_id, code, name) VALUES ($1,'WASH-ORCH','Washington Orchards LLC') ON CONFLICT (tenant_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t]);
    await client.query(`INSERT INTO party_roles (party_id, role) VALUES ($1,'vendor'), ($1,'grower') ON CONFLICT DO NOTHING`, [vendor.id]);
    const customer = await one<{ id: string }>(client, `INSERT INTO parties (tenant_id, code, name) VALUES ($1,'BOISE-MKT','Boise Fresh Market') ON CONFLICT (tenant_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t]);
    await client.query(`INSERT INTO party_roles (party_id, role) VALUES ($1,'customer') ON CONFLICT DO NOTHING`, [customer.id]);

    // Catalog: Apples / Honeycrisp / US1 / 88 / 40lb carton
    const apl = await one<{ id: string }>(client, `INSERT INTO commodities (tenant_id, code, name) VALUES ($1,'APL','Apples') ON CONFLICT (tenant_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t]);
    const hc = await one<{ id: string }>(client, `INSERT INTO varieties (tenant_id, commodity_id, code, name) VALUES ($1,$2,'HCRISP','Honeycrisp') ON CONFLICT (tenant_id, commodity_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t, apl.id]);
    const us1 = await one<{ id: string }>(client, `INSERT INTO grades (tenant_id, commodity_id, code, name) VALUES ($1,$2,'US1','US No. 1') ON CONFLICT (tenant_id, commodity_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t, apl.id]);
    const s88 = await one<{ id: string }>(client, `INSERT INTO sizes (tenant_id, commodity_id, code, name) VALUES ($1,$2,'88','88 count') ON CONFLICT (tenant_id, commodity_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t, apl.id]);
    const ctn = await one<{ id: string }>(client, `INSERT INTO packs (tenant_id, code, name, unit_name, nominal_weight_lb, is_catch_weight) VALUES ($1,'40LB-CTN','40 lb Carton','carton',40,false) ON CONFLICT (tenant_id, code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [t]);

    const product = await one<{ id: string }>(
      client,
      `INSERT INTO products (tenant_id, code, description, commodity_id, variety_id, grade_id, size_id, pack_id, gtin)
       VALUES ($1,'APL-HC-88','Apples Honeycrisp US1 88ct 40lb Ctn',$2,$3,$4,$5,$6,'00812345678906')
       ON CONFLICT (tenant_id, code) DO UPDATE SET description=EXCLUDED.description RETURNING id`,
      [t, apl.id, hc.id, us1.id, s88.id, ctn.id],
    );

    // One received lot, on the dock, then put away to the cooler slot
    const lot = await one<{ id: string }>(
      client,
      `INSERT INTO lots (tenant_id, lot_number, product_id, vendor_party_id, grower_party_id, origin_country, origin_region, received_at)
       VALUES ($1,'L-240001',$2,$3,$3,'US','Yakima Valley, WA', now())
       ON CONFLICT (tenant_id, lot_number) DO UPDATE SET received_at=EXCLUDED.received_at RETURNING id`,
      [t, product.id, vendor.id],
    );

    const existing = await client.query(`SELECT 1 FROM inventory_events WHERE tenant_id=$1 AND lot_id=$2 LIMIT 1`, [t, lot.id]);
    if (existing.rowCount === 0) {
      await client.query(
        `INSERT INTO inventory_events (tenant_id, event_type, lot_id, location_id, qty_units, weight_lb, ref_type, recorded_by, note)
         VALUES ($1,'RECEIVE',$2,$3,160,6400,'purchase_order',$4,'seed: initial receipt')`,
        [t, lot.id, dock.id, user.id],
      );
      // putaway pair
      const group = await one<{ id: string }>(client, `SELECT gen_random_uuid() AS id`);
      await client.query(
        `INSERT INTO inventory_events (tenant_id, group_id, event_type, lot_id, location_id, qty_units, weight_lb, recorded_by)
         VALUES ($1,$2,'PUTAWAY',$3,$4,-160,-6400,$5), ($1,$2,'PUTAWAY',$3,$6,160,6400,$5)`,
        [t, group.id, lot.id, dock.id, user.id, slot.id],
      );
    }

    await client.query('COMMIT');
    console.log(`Seeded tenant ${t} (demo-produce). On-hand:`);
    const { rows } = await pool.query(
      `SELECT p.code AS product, l.lot_number, loc.code AS location, oh.units_on_hand, oh.weight_lb_on_hand
       FROM inventory_on_hand oh
       JOIN lots l ON l.id = oh.lot_id
       JOIN products p ON p.id = oh.product_id
       JOIN locations loc ON loc.id = oh.location_id
       WHERE oh.tenant_id = $1`,
      [t],
    );
    console.table(rows);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

async function one<T extends Record<string, unknown>>(client: import('pg').PoolClient, sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await client.query(sql, params);
  if (!rows[0]) throw new Error(`expected a row from: ${sql}`);
  return rows[0] as T;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
