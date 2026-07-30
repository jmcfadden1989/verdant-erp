/**
 * Verdant API — Phase 0 skeleton.
 *
 * Doctrine: every operation here is designed to be callable identically by
 * the web UI, the mobile apps, and the AI liaison agent (as a tool).
 * Tenant context comes from the `x-tenant-id` header for now; real auth
 * replaces this in Phase 0 completion.
 */
import Fastify from 'fastify';
import { z } from 'zod';
import { withTenant } from '@verdant/db';
import { receive } from '@verdant/domain';

const app = Fastify({ logger: true });

app.get('/health', async () => ({ ok: true, service: 'verdant-api', version: '0.1.0' }));

function tenantId(headers: Record<string, unknown>): string {
  const t = headers['x-tenant-id'];
  if (typeof t !== 'string' || t.length === 0) {
    throw Object.assign(new Error('missing x-tenant-id header'), { statusCode: 400 });
  }
  return t;
}

/** Current on-hand inventory, joined for human/agent readability. */
app.get('/inventory/on-hand', async (req) => {
  const t = tenantId(req.headers as Record<string, unknown>);
  return withTenant(t, async (client) => {
    const { rows } = await client.query(
      `SELECT p.code AS product_code, p.description, l.lot_number, loc.code AS location_code,
              oh.units_on_hand::float AS units, oh.weight_lb_on_hand::float AS weight_lb,
              oh.last_movement_at
       FROM inventory_on_hand oh
       JOIN lots l ON l.id = oh.lot_id
       JOIN products p ON p.id = oh.product_id
       JOIN locations loc ON loc.id = oh.location_id
       ORDER BY p.code, l.lot_number, loc.code`,
    );
    return { onHand: rows };
  });
});

const ReceiveBody = z.object({
  lotNumber: z.string().min(1),
  productId: z.string().uuid(),
  locationId: z.string().uuid(),
  vendorPartyId: z.string().uuid().optional(),
  growerPartyId: z.string().uuid().optional(),
  originCountry: z.string().optional(),
  originRegion: z.string().optional(),
  qtyUnits: z.number().positive(),
  weightLb: z.number().positive().optional(),
  note: z.string().optional(),
});

/** Receive a new lot into inventory — creates the lot + RECEIVE ledger event. */
app.post('/lots/receive', async (req, reply) => {
  const t = tenantId(req.headers as Record<string, unknown>);
  const body = ReceiveBody.parse(req.body);

  const result = await withTenant(t, async (client) => {
    const { rows: lotRows } = await client.query(
      `INSERT INTO lots (tenant_id, lot_number, product_id, vendor_party_id, grower_party_id, origin_country, origin_region, received_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7, now()) RETURNING id, lot_number`,
      [t, body.lotNumber, body.productId, body.vendorPartyId ?? null, body.growerPartyId ?? null, body.originCountry ?? null, body.originRegion ?? null],
    );
    const lot = lotRows[0] as { id: string; lot_number: string };

    const qty: { units: number; weightLb?: number } = { units: body.qtyUnits };
    if (body.weightLb !== undefined) qty.weightLb = body.weightLb;
    const receiveArgs: Parameters<typeof receive>[1] = { lotId: lot.id, locationId: body.locationId, qty, refType: 'manual_receipt' };
    if (body.note !== undefined) receiveArgs.note = body.note;
    const events = receive({ tenantId: t }, receiveArgs);

    for (const e of events) {
      await client.query(
        `INSERT INTO inventory_events (tenant_id, group_id, event_type, lot_id, location_id, qty_units, weight_lb, ref_type, note, occurred_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [e.tenantId, e.groupId, e.eventType, e.lotId, e.locationId, e.qtyUnits, e.weightLb ?? null, e.refType ?? null, e.note ?? null, e.occurredAt],
      );
    }

    await client.query(
      `INSERT INTO audit_log (tenant_id, actor_kind, action, entity, entity_id, after)
       VALUES ($1,'user','lot.receive','lot',$2,$3)`,
      [t, lot.id, JSON.stringify({ lotNumber: lot.lot_number, qty })],
    );

    return { lotId: lot.id, lotNumber: lot.lot_number, eventsAppended: events.length };
  });

  return reply.code(201).send(result);
});

const port = Number(process.env.PORT ?? 3001);
app
  .listen({ port, host: '0.0.0.0' })
  .then(() => console.log(`verdant-api listening on :${port}`))
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
