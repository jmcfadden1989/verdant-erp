import type { InventoryEvent, OnHand, UUID } from '../types.js';

const key = (lotId: UUID, locationId: UUID) => `${lotId}::${locationId}`;

/**
 * Project current on-hand balances from an event stream.
 * This is the reference implementation of the same projection the
 * `inventory_on_hand` SQL view performs — used for tests, offline mobile
 * sync, and validating writes before they hit the database.
 */
export function projectOnHand(events: Iterable<InventoryEvent>): OnHand[] {
  const balances = new Map<string, OnHand>();
  for (const e of events) {
    const k = key(e.lotId, e.locationId);
    let b = balances.get(k);
    if (!b) {
      b = { lotId: e.lotId, locationId: e.locationId, units: 0, weightLb: 0 };
      balances.set(k, b);
    }
    b.units = round3(b.units + e.qtyUnits);
    b.weightLb = round3(b.weightLb + (e.weightLb ?? 0));
  }
  return [...balances.values()].filter((b) => b.units !== 0 || b.weightLb !== 0);
}

/** On-hand for one lot at one location (0 if none). */
export function onHandAt(
  events: Iterable<InventoryEvent>,
  lotId: UUID,
  locationId: UUID,
): { units: number; weightLb: number } {
  let units = 0;
  let weightLb = 0;
  for (const e of events) {
    if (e.lotId === lotId && e.locationId === locationId) {
      units = round3(units + e.qtyUnits);
      weightLb = round3(weightLb + (e.weightLb ?? 0));
    }
  }
  return { units, weightLb };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
