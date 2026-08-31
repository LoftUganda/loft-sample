/**
 * In-memory store of charges and refunds so the demo prints state transitions
 * as the server receives them. Real integrations persist this; the in-memory
 * version exists so a reader can run this end to end with no setup.
 */
import type { CreateChargeResponse, Refund } from "./loft.ts";

export type Event = {
  id: string;
  type: string;
  receivedAt: string;
  charge?: { id: string; status: string; net?: { minor: number; currency: string } };
  refund?: { id: string; applied: boolean };
  attempt?: { id: string; rail?: string };
  raw: unknown;
};

class Store {
  charges = new Map<string, CreateChargeResponse>();
  refunds = new Map<string, Refund & { chargeId: string }>();
  events: Event[] = [];

  upsertCharge(c: CreateChargeResponse) {
    const prev = this.charges.get(c.id);
    this.charges.set(c.id, { ...prev, ...c });
  }

  upsertRefund(chargeId: string, r: Refund) {
    this.refunds.set(r.id, { ...r, chargeId });
  }

  record(ev: Event) {
    this.events.unshift(ev);
    if (this.events.length > 200) this.events.length = 200;
    if (ev.charge) this.upsertCharge({
      id: ev.charge.id, status: ev.charge.status,
      committed: { minor: 0, currency: "UGX" },
      paid: { minor: 0, currency: "UGX" },
      refunded: { minor: 0, currency: "UGX" },
      net: ev.charge.net ?? { minor: 0, currency: "UGX" },
      outstanding: { minor: 0, currency: "UGX" },
      description: null,
    });
  }
}

export const store = new Store();