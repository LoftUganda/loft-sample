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
import { registerWebhook, listWebhooks, deleteWebhook } from "./loft.ts";

const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC_URL = process.env.PUBLIC_URL;

/** Every event this sample handles. The demo reads it from /health. */
export const EVENTS = [
  "charge.paid", "charge.partially_paid", "charge.failed", "charge.disputed",
  "refund.created", "refund.succeeded", "refund.failed",
];

//  ── THE PROCESS THAT RECEIVES WEBHOOKS HOLDS THEIR SECRET ────────────────
//
//   The secret is returned ONCE, by `POST /v1/webhooks/endpoints`. This
//   sample used to make the demo register the endpoint and tell you to copy
//   the secret into WEBHOOK_SECRET "after step 1" — and the demo never printed
//   it. So every delivery failed verification, from the first run.
//
//   Now the server registers its own endpoint at startup and keeps the secret
//   in memory. Nothing to copy, so nothing to get wrong. Set WEBHOOK_SECRET
//   (and WEBHOOK_ENDPOINT_ID) only if you registered an endpoint yourself and
//   want this server to verify against it instead.
let WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? "";
let ENDPOINT_ID = process.env.WEBHOOK_ENDPOINT_ID ?? "";
if (!WEBHOOK_SECRET) {
  if (!PUBLIC_URL) {
    console.error("[server] PUBLIC_URL is required (your tunnel + /webhooks), or set WEBHOOK_SECRET");
    process.exit(1);
  }
  //  ── ONE ENDPOINT PER ADDRESS ──────────────────────────────────────────
  //   Each start registers afresh, because the secret of an earlier endpoint
  //   was never kept. Left alone, the earlier ones stay subscribed to this
  //   same URL with secrets nobody holds, so every event arrives once per
  //   restart and all but one copy fail verification. This server is the only
  //   receiver at PUBLIC_URL, so what is already registered there is its own
  //   leftover. Endpoints at any other address are not touched.
  for (const old of (await listWebhooks()).data.filter((e) => e.url === PUBLIC_URL)) {
    await deleteWebhook(old.id);
    console.log(`[server] removed earlier endpoint ${old.id} at this address`);
  }
  const ep = await registerWebhook(PUBLIC_URL, EVENTS);
  if (!ep.secret) {
    console.error("[server] the platform did not return a webhook secret", ep);
    process.exit(1);
  }
  WEBHOOK_SECRET = ep.secret;
  ENDPOINT_ID = ep.id;
  console.log(`[server] registered webhook endpoint ${ep.id} -> ${ep.url}`);
}

console.log(`[server] listening on :${PORT}`);
console.log(`[server] webhook secret: ${WEBHOOK_SECRET.slice(0, 10)}… (endpoint ${ENDPOINT_ID || "yours"})`);

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/health" && req.method === "GET") {
      return Response.json({ ok: true, events: store.events.length,
                             endpoint: { id: ENDPOINT_ID || null, url: PUBLIC_URL ?? null } });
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
        //  401, not 200. A 200 tells the platform the event was handled, so it
        //  is marked delivered and never sent again — a payment silently lost,
        //  with both sides looking healthy. A refusal is retried, and shows up
        //  as a failing endpoint you can see and fix.
        return new Response("bad signature", { status: 401 });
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
                      paid: c.paid, committed: c.committed, refunded: c.refunded } : undefined,
        refund: r ? { id: r.id, applied: !!r.applied, amount: r.amount } : undefined,
        attempt: a ? { id: a.id, reference: a.reference,
                       received: a.received, credited: a.credited } : undefined,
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