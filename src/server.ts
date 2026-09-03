/**
 * Bun server.
 *
 * Routes:
 *   POST /webhooks                — Loft delivers signed events here
 *   GET  /health                  — liveness
 *   GET  /state                   — what the server has recorded
 *
 * Run with `bun run src/server.ts`.
 */
import { verifySignature } from "./verify.ts";
import { SIGNATURE, EVENT_ID, EVENT_TYPE, DELIVERY_ATTEMPT } from "./headers.ts";
import { store, type Event } from "./store.ts";
import { missingFields } from "./fields.ts";

const PORT = Number(process.env.PORT ?? 3000);
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? "whsec_change_me";

console.log(`[server] listening on :${PORT}`);
console.log(`[server] webhook secret configured: ${WEBHOOK_SECRET.slice(0, 12)}…`);

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/health" && req.method === "GET") {
      return Response.json({ ok: true, events: store.events.length });
    }

    if (url.pathname === "/state" && req.method === "GET") {
      return Response.json({
        charges: [...store.charges.values()].map((c) => ({
          id: c.id, status: c.status, paid: c.paid, committed: c.committed,
          refunded: c.refunded, outstanding: c.outstanding,
        })),
        refunds: [...store.refunds.values()],
        events: store.events,
      });
    }

    if (url.pathname === "/webhooks" && req.method === "POST") {
      const raw = await req.text();
      const sig = req.headers.get(SIGNATURE);
      const v = await verifySignature(sig, raw, WEBHOOK_SECRET);
      if (!v.ok) {
        console.warn(`[webhook] rejected: ${v.why}`);
        // Acknowledge with 200 so the platform does not retry a delivery it
        // cannot verify, but do not record it as accepted.
        return new Response("bad signature", { status: 200 });
      }
      let body: any;
      try { body = JSON.parse(raw); } catch { body = {}; }
      //  ── SAY SO WHEN THE BODY IS NOT THE SHAPE WE READ ──────────────────
      //
      //   This sample used to read `charge.net` and `attempt.rail`, which the
      //   platform has never sent. Nothing failed: `undefined` is a value, so
      //   every payment was recorded with a blank amount and the integration
      //   looked healthy. A field we depend on going missing is now LOUD —
      //   the same lesson as the header names in `headers.ts`, one layer in.
      //
      //   It is a warning, not a rejection: the signature verified, so the
      //   delivery is genuine and dropping it would lose a real payment. What
      //   is wrong is our reading of it, and that is ours to notice.
      const missing = missingFields(body);
      if (missing.length) {
        console.warn(`[webhook] ${body.event}: delivery is missing ${missing.join(", ")} `
                   + `— see src/fields.ts; this sample reads fields the platform did not send`);
      }

      const c = body.charge, a = body.attempt, r = body.refund;
      const ev: Event = {
        id: req.headers.get(EVENT_ID) ?? crypto.randomUUID(),
        type: body.event ?? req.headers.get(EVENT_TYPE) ?? "unknown",
        receivedAt: new Date().toISOString(),
        charge: c ? { id: c.id, status: c.status, currency: c.currency,
                      paidMinor: c.paid_minor, committedMinor: c.committed_minor,
                      refundedMinor: c.refunded_minor } : undefined,
        refund: r ? { id: r.id, applied: !!r.applied, amount: r.amount } : undefined,
        attempt: a ? { id: a.id, reference: a.reference,
                       receivedMinor: a.received_minor,
                       creditedMinor: a.credited_minor } : undefined,
        raw: body,
      };
      store.record(ev);
      console.log(`[webhook] ${ev.type} attempt=${req.headers.get(DELIVERY_ATTEMPT)} charge=${ev.charge?.id ?? "-"}`);
      return new Response("ok", { status: 200 });
    }

    return new Response("not found", { status: 404 });
  },
});

console.log(`[server] ready`);