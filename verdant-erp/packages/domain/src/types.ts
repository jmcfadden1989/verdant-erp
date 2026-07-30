/**
 * Verdant core domain types.
 * These mirror the SQL schema in @verdant/db and are the shared vocabulary
 * for the API, the UIs, and the AI agent tools.
 */

export type UUID = string;

/** Catch-weight-native quantity: units and (optionally) actual weight. */
export interface Quantity {
  units: number;
  weightLb?: number;
}

export type InventoryEventType =
  | 'RECEIVE'
  | 'PUTAWAY'
  | 'TRANSFER'
  | 'TRANSFORM_OUT'
  | 'TRANSFORM_IN'
  | 'PICK'
  | 'SHIP'
  | 'ADJUST'
  | 'DUMP';

/** One row in the append-only inventory ledger. Signed quantities. */
export interface InventoryEvent {
  id?: UUID;
  tenantId: UUID;
  groupId: UUID;
  eventType: InventoryEventType;
  lotId: UUID;
  locationId: UUID;
  qtyUnits: number; // signed: positive = into location, negative = out
  weightLb?: number; // signed actual weight (catch-weight)
  refType?: string;
  refId?: UUID;
  occurredAt: Date;
  recordedBy?: UUID;
  note?: string;
}

export interface OnHand {
  lotId: UUID;
  locationId: UUID;
  units: number;
  weightLb: number;
}

export interface LotInput {
  tenantId: UUID;
  lotNumber: string;
  productId: UUID;
  vendorPartyId?: UUID;
  growerPartyId?: UUID;
  originCountry?: string;
  originRegion?: string;
  growerLotRef?: string;
  ptiCaseGtin?: string;
  parentLotId?: UUID;
}

export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
