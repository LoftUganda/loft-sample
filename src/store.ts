/**
 * In-memory store of charges and refunds so the demo prints state transitions
 * as the server receives them. Real integrations persist this; the in-memory
 * version exists so a reader can run this end to end with no setup.
 */
import type { CreateChargeResponse, Refund } from "./loft.ts";

/** A minor-unit amount as the platform sends it, kept with its currency. */
export type Amount = { minor: number; currency: string; exponent?: number; display?: string };

/**
 * ── WHAT A WEBHOOK ACTUALLY CARRIES ─────────────────────────────────────────
 *
 * This used to say `charge?: { id, status, net? }` and `attempt?: { id, rail? }`.
 * The platform sends neither `net` nor `rail` — see `fields.ts` for the real
 * shape and how the mistake survived. Both read `undefined` for ever without
 * an error, so the sample looked healthy while recording nothing.
 *
 * These are now the fields a delivery genuinely has, and `prove:integrator`
 * (in the platform) plus `test-against-platform.ts` (here) both assert them
 * against a delivery the platform really sent.
 */
export type Event = {
  id: string;
  type: string;
  receivedAt: string;
  charge?: {
    id: string; status?: string; currency?: string;
    //  Each is `{minor, currency, exponent, display}` straight off the wire —
    //  no division, no exponent table of your own.
    paid?: Amount; committed?: Amount; refunded?: Amount;
  };
  refund?: { id: string; applied: boolean; amount?: Amount };
  attempt?: { id: string; reference?: string; received?: Amount; credited?: Amount };
  raw: unknown;
};

/**
 * What we know about a charge — every field OPTIONAL on purpose.
 *
 * The previous version stored a full `CreateChargeResponse` and filled the
 * gaps with `{ minor: 0, currency: "UGX" }`. A webhook does not carry `net` or
 * `outstanding`, so every charge this server recorded showed a confident
 * ZERO for money that had really been paid — and "UGX" for a merchant
 * collecting in KES. A missing fact should read as missing, not as nothing.
 */
export type KnownCharge = Partial<CreateChargeResponse> & { id: string };

class Store {
  charges = new Map<string, KnownCharge>();
  refunds = new Map<string, Refund & { chargeId: string }>();
  events: Event[] = [];

  upsertCharge(c: KnownCharge) {
    const prev = this.charges.get(c.id);
    this.charges.set(c.id, { ...prev, ...c });
  }

  upsertRefund(chargeId: string, r: Refund) {
    this.refunds.set(r.id, { ...r, chargeId });
  }

  record(ev: Event) {
    this.events.unshift(ev);
    if (this.events.length > 200) this.events.length = 200;
    if (!ev.charge) return;

    //  Only what the delivery actually told us. `undefined` is not written, so
    //  a value learned from an earlier event or from the API survives rather
    //  than being overwritten with a placeholder.
    const c = ev.charge;
    //  Nothing to construct: the delivery already carries money objects.
    const outstanding = c.committed && c.paid
      ? { ...c.committed, minor: c.committed.minor - c.paid.minor } : undefined;

    this.upsertCharge(pruned({
      id: c.id, status: c.status,
      committed: c.committed, paid: c.paid, refunded: c.refunded,
      //  Deliberately no `net`. A webhook does not carry one, and the API's
      //  `charge.net` is NOT the figure after fees — it is paid minus refunds,
      //  before Loft's cut. For what actually reached your balance, read
      //  `GET /v1/statement`: that is the ledger, and it is the only place the
      //  fee has really been taken off.
      outstanding,
    }));
  }
}

/** Drop the keys we learned nothing about, so they do not clobber what we know. */
function pruned<T extends { id: string }>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

export const store = new Store();
