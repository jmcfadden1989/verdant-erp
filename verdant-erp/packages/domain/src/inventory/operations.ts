import { randomUUID } from 'node:crypto';
import { DomainError, type InventoryEvent, type Quantity, type UUID } from '../types.js';
import { onHandAt } from './ledger.js';

/**
 * Operations are PURE: they take current state (an event stream) plus intent,
 * validate, and return the new event rows to append. The db layer persists
 * them in a transaction; the API exposes them; the agent calls the API.
 * One code path for humans and AI — the "agent-native" doctrine.
 */

interface Ctx {
  tenantId: UUID;
  recordedBy?: UUID;
  occurredAt?: Date;
}

function base(ctx: Ctx, groupId: UUID): Pick<InventoryEvent, 'tenantId' | 'groupId' | 'occurredAt' | 'recordedBy'> {
  const e: Pick<InventoryEvent, 'tenantId' | 'groupId' | 'occurredAt' | 'recordedBy'> = {
    tenantId: ctx.tenantId,
    groupId,
    occurredAt: ctx.occurredAt ?? new Date(),
  };
  if (ctx.recordedBy !== undefined) e.recordedBy = ctx.recordedBy;
  return e;
}

function assertPositive(q: Quantity, op: string): void {
  if (q.units <= 0 && (q.weightLb ?? 0) <= 0) {
    throw new DomainError('INVALID_QTY', `${op}: quantity must be positive`);
  }
}

/** Receive a lot into a location (dock or direct-to-slot). */
export function receive(
  ctx: Ctx,
  args: { lotId: UUID; locationId: UUID; qty: Quantity; refType?: string; refId?: UUID; note?: string },
): InventoryEvent[] {
  assertPositive(args.qty, 'receive');
  const ev: InventoryEvent = {
    ...base(ctx, randomUUID()),
    eventType: 'RECEIVE',
    lotId: args.lotId,
    locationId: args.locationId,
    qtyUnits: args.qty.units,
  };
  if (args.qty.weightLb !== undefined) ev.weightLb = args.qty.weightLb;
  if (args.refType !== undefined) ev.refType = args.refType;
  if (args.refId !== undefined) ev.refId = args.refId;
  if (args.note !== undefined) ev.note = args.note;
  return [ev];
}

/** Move quantity of a lot between locations. Emits paired -/+ rows. */
export function transfer(
  ctx: Ctx,
  history: Iterable<InventoryEvent>,
  args: { lotId: UUID; fromLocationId: UUID; toLocationId: UUID; qty: Quantity; eventType?: 'TRANSFER' | 'PUTAWAY' | 'PICK'; refType?: string; refId?: UUID },
): InventoryEvent[] {
  assertPositive(args.qty, 'transfer');
  if (args.fromLocationId === args.toLocationId) {
    throw new DomainError('SAME_LOCATION', 'transfer: from and to are the same location');
  }
  const available = onHandAt(history, args.lotId, args.fromLocationId);
  if (available.units < args.qty.units) {
    throw new DomainError(
      'INSUFFICIENT',
      `transfer: only ${available.units} units of lot at source (requested ${args.qty.units})`,
    );
  }
  const groupId = randomUUID();
  const type = args.eventType ?? 'TRANSFER';
  const weight = args.qty.weightLb;
  const out: InventoryEvent = {
    ...base(ctx, groupId),
    eventType: type,
    lotId: args.lotId,
    locationId: args.fromLocationId,
    qtyUnits: -args.qty.units,
  };
  const into: InventoryEvent = {
    ...base(ctx, groupId),
    eventType: type,
    lotId: args.lotId,
    locationId: args.toLocationId,
    qtyUnits: args.qty.units,
  };
  if (weight !== undefined) {
    out.weightLb = -weight;
    into.weightLb = weight;
  }
  if (args.refType !== undefined) { out.refType = args.refType; into.refType = args.refType; }
  if (args.refId !== undefined) { out.refId = args.refId; into.refId = args.refId; }
  return [out, into];
}

/**
 * Regrade/repack: consume from one or more source lots, produce into one or
 * more child lots. Lineage is preserved twice: TRANSFORM_OUT/IN events share
 * a group_id, and child lots carry parent_lot_id. This is the transform
 * engine's kernel (roadmap Phase 2).
 */
export function transform(
  ctx: Ctx,
  history: Iterable<InventoryEvent>,
  args: {
    consume: Array<{ lotId: UUID; locationId: UUID; qty: Quantity }>;
    produce: Array<{ lotId: UUID; locationId: UUID; qty: Quantity }>;
    refType?: string;
    refId?: UUID;
    note?: string;
  },
): InventoryEvent[] {
  if (args.consume.length === 0 || args.produce.length === 0) {
    throw new DomainError('EMPTY_TRANSFORM', 'transform: needs at least one consume and one produce line');
  }
  const groupId = randomUUID();
  const events: InventoryEvent[] = [];
  const hist = [...history];
  for (const c of args.consume) {
    assertPositive(c.qty, 'transform.consume');
    const available = onHandAt(hist, c.lotId, c.locationId);
    if (available.units < c.qty.units) {
      throw new DomainError('INSUFFICIENT', `transform: only ${available.units} units available of source lot`);
    }
    const ev: InventoryEvent = {
      ...base(ctx, groupId),
      eventType: 'TRANSFORM_OUT',
      lotId: c.lotId,
      locationId: c.locationId,
      qtyUnits: -c.qty.units,
    };
    if (c.qty.weightLb !== undefined) ev.weightLb = -c.qty.weightLb;
    if (args.refType !== undefined) ev.refType = args.refType;
    if (args.refId !== undefined) ev.refId = args.refId;
    if (args.note !== undefined) ev.note = args.note;
    events.push(ev);
  }
  for (const p of args.produce) {
    assertPositive(p.qty, 'transform.produce');
    const ev: InventoryEvent = {
      ...base(ctx, groupId),
      eventType: 'TRANSFORM_IN',
      lotId: p.lotId,
      locationId: p.locationId,
      qtyUnits: p.qty.units,
    };
    if (p.qty.weightLb !== undefined) ev.weightLb = p.qty.weightLb;
    if (args.refType !== undefined) ev.refType = args.refType;
    if (args.refId !== undefined) ev.refId = args.refId;
    if (args.note !== undefined) ev.note = args.note;
    events.push(ev);
  }
  return events;
}

/** Ship out of our custody (from truck/staging), referencing a sales doc. */
export function ship(
  ctx: Ctx,
  history: Iterable<InventoryEvent>,
  args: { lotId: UUID; locationId: UUID; qty: Quantity; refType: string; refId: UUID },
): InventoryEvent[] {
  assertPositive(args.qty, 'ship');
  const available = onHandAt(history, args.lotId, args.locationId);
  if (available.units < args.qty.units) {
    throw new DomainError('INSUFFICIENT', `ship: only ${available.units} units at location`);
  }
  const ev: InventoryEvent = {
    ...base(ctx, randomUUID()),
    eventType: 'SHIP',
    lotId: args.lotId,
    locationId: args.locationId,
    qtyUnits: -args.qty.units,
    refType: args.refType,
    refId: args.refId,
  };
  if (args.qty.weightLb !== undefined) ev.weightLb = -args.qty.weightLb;
  return [ev];
}
