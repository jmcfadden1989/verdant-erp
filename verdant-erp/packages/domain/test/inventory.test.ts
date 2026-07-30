import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  receive,
  transfer,
  transform,
  ship,
  projectOnHand,
  onHandAt,
  DomainError,
  type InventoryEvent,
} from '../src/index.js';

const TENANT = 'aaaaaaaa-0000-0000-0000-000000000001';
const LOT_A = 'bbbbbbbb-0000-0000-0000-00000000000a';
const LOT_B = 'bbbbbbbb-0000-0000-0000-00000000000b';
const DOCK = 'cccccccc-0000-0000-0000-0000000000d0';
const SLOT1 = 'cccccccc-0000-0000-0000-000000000051';
const TRUCK = 'cccccccc-0000-0000-0000-0000000000t1'.replace('t', '7');
const ctx = { tenantId: TENANT };

describe('inventory kernel', () => {
  it('receive creates positive on-hand at the receiving location', () => {
    const events = receive(ctx, {
      lotId: LOT_A,
      locationId: DOCK,
      qty: { units: 80, weightLb: 3210.5 },
    });
    const oh = projectOnHand(events);
    assert.equal(oh.length, 1);
    assert.equal(oh[0]!.units, 80);
    assert.equal(oh[0]!.weightLb, 3210.5);
  });

  it('transfer moves quantity between locations and nets to zero overall', () => {
    const history: InventoryEvent[] = [
      ...receive(ctx, { lotId: LOT_A, locationId: DOCK, qty: { units: 80, weightLb: 3200 } }),
    ];
    const moved = transfer(ctx, history, {
      lotId: LOT_A,
      fromLocationId: DOCK,
      toLocationId: SLOT1,
      qty: { units: 80, weightLb: 3200 },
      eventType: 'PUTAWAY',
    });
    const all = [...history, ...moved];
    assert.deepEqual(onHandAt(all, LOT_A, DOCK), { units: 0, weightLb: 0 });
    assert.deepEqual(onHandAt(all, LOT_A, SLOT1), { units: 80, weightLb: 3200 });
    // paired legs share a group_id
    assert.equal(moved[0]!.groupId, moved[1]!.groupId);
  });

  it('transfer refuses to move more than is on hand', () => {
    const history = receive(ctx, { lotId: LOT_A, locationId: DOCK, qty: { units: 10 } });
    assert.throws(
      () =>
        transfer(ctx, history, {
          lotId: LOT_A,
          fromLocationId: DOCK,
          toLocationId: SLOT1,
          qty: { units: 11 },
        }),
      (err: unknown) => err instanceof DomainError && err.code === 'INSUFFICIENT',
    );
  });

  it('transform consumes source lot and produces child lots with shared lineage group', () => {
    const history = receive(ctx, { lotId: LOT_A, locationId: SLOT1, qty: { units: 100, weightLb: 4000 } });
    // Regrade 100 cases: 60 stay US1-equivalent as LOT_B, 40 dumped later
    const t = transform(ctx, history, {
      consume: [{ lotId: LOT_A, locationId: SLOT1, qty: { units: 100, weightLb: 4000 } }],
      produce: [{ lotId: LOT_B, locationId: SLOT1, qty: { units: 60, weightLb: 2400 } }],
      refType: 'work_order',
      refId: 'dddddddd-0000-0000-0000-000000000001',
      note: 'regrade after QC',
    });
    const all = [...history, ...t];
    assert.deepEqual(onHandAt(all, LOT_A, SLOT1), { units: 0, weightLb: 0 });
    assert.deepEqual(onHandAt(all, LOT_B, SLOT1), { units: 60, weightLb: 2400 });
    const groups = new Set(t.map((e) => e.groupId));
    assert.equal(groups.size, 1, 'all transform legs share one group for traceability');
  });

  it('ship removes inventory from custody against a sales reference', () => {
    const history = [
      ...receive(ctx, { lotId: LOT_A, locationId: SLOT1, qty: { units: 50 } }),
    ];
    const picked = transfer(ctx, history, {
      lotId: LOT_A,
      fromLocationId: SLOT1,
      toLocationId: TRUCK,
      qty: { units: 20 },
      eventType: 'PICK',
    });
    const all1 = [...history, ...picked];
    const shipped = ship(ctx, all1, {
      lotId: LOT_A,
      locationId: TRUCK,
      qty: { units: 20 },
      refType: 'sales_order',
      refId: 'eeeeeeee-0000-0000-0000-000000000001',
    });
    const all = [...all1, ...shipped];
    assert.deepEqual(onHandAt(all, LOT_A, TRUCK), { units: 0, weightLb: 0 });
    assert.deepEqual(onHandAt(all, LOT_A, SLOT1), { units: 30, weightLb: 0 });
  });

  it('full receive-to-ship day nets correctly across the ledger', () => {
    let all: InventoryEvent[] = [];
    all = [...receive(ctx, { lotId: LOT_A, locationId: DOCK, qty: { units: 200, weightLb: 8000 } })];
    all = [...all, ...transfer(ctx, all, { lotId: LOT_A, fromLocationId: DOCK, toLocationId: SLOT1, qty: { units: 200, weightLb: 8000 }, eventType: 'PUTAWAY' })];
    all = [...all, ...transfer(ctx, all, { lotId: LOT_A, fromLocationId: SLOT1, toLocationId: TRUCK, qty: { units: 75, weightLb: 3000 }, eventType: 'PICK' })];
    all = [...all, ...ship(ctx, all, { lotId: LOT_A, locationId: TRUCK, qty: { units: 75, weightLb: 3000 }, refType: 'sales_order', refId: 'eeeeeeee-0000-0000-0000-000000000002' })];
    const oh = projectOnHand(all);
    assert.equal(oh.length, 1);
    assert.equal(oh[0]!.locationId, SLOT1);
    assert.equal(oh[0]!.units, 125);
    assert.equal(oh[0]!.weightLb, 5000);
  });
});
