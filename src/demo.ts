/**
 * End-to-end demo. Run after `bun run src/server.ts` and a tunnel to it.
 *
 *   bun run src/demo.ts
 *
 * What it does:
 *   1. registers a webhook endpoint with Loft pointing at YOUR public URL
 *   2. creates a charge on MTN MoMo for 10,000 UGX
 *   3. waits up to 3 seconds for `charge.paid` from the sandbox tick
 *      (otherwise calls /simulate to skip the wait)
 *   4. refunds 4,000 UGX
 *   5. prints the in-memory store so you can see every event the server received
 *
 * The webhook secret returned by step 1 is what your server verifies against;
 * if you re-run with `WEBHOOK_SECRET` set, the same secret is used (the
 * platform stores both old and new during rotation, so the first registration
 * may differ; the demo prints whatever came back).
 */
import {
  createCharge, getCharge, getRails, refundCharge, registerWebhook, simulateCharge,
} from "./loft.ts";

const PUBLIC_URL = process.env.PUBLIC_URL;
if (!PUBLIC_URL) {
  console.error("PUBLIC_URL is required, e.g. https://abc.ngrok.io/webhooks");
  process.exit(1);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type State = {
  events: Array<{ receivedAt: string; type: string; charge?: { id: string } }>;
};

async function main() {
  console.log("== Quickstart ==");

  console.log("\n[1] GET /v1/rails — what can we collect on?");
  const rails = await getRails();
  console.log(rails.data.filter((r) => ["mtn_momo", "airtel_money", "card"].includes(r.id)));

  console.log("\n[2] POST /v1/webhooks/endpoints — register our tunnel");
  const ep = await registerWebhook(PUBLIC_URL as string, [
    "charge.paid", "charge.partially_paid", "charge.failed", "charge.disputed",
    "refund.created", "refund.succeeded", "refund.failed",
  ]);
  console.log("  id:", ep.id);
  console.log("  url:", ep.url);
  console.log("  events:", ep.events.join(", "));

  console.log("\n[3] POST /v1/charges — 10,000 UGX on MTN MoMo");
  const charge = await createCharge({
    amount: "10000",
    currency: "UGX",
    rail: "mtn_momo",
    payer: { phone: "256772000000" },
    description: "Order #1042",
  });
  console.log("  id:", charge.id, "status:", charge.status);

  console.log("\n[4] waiting up to 3s for charge.paid …");
  let paid = false;
  for (let i = 0; i < 6 && !paid; i++) {
    await sleep(500);
    const c = await getCharge(charge.id);
    if (c.status === "paid") paid = true;
  }
  if (!paid) {
    console.log("  not yet — calling /simulate to skip the wait");
    const r = await simulateCharge(charge.id, "paid");
    console.log("  simulate:", r);
  }

  console.log("\n[5] GET /v1/charges/:id — final state");
  const final = await getCharge(charge.id);
  console.log("  status:", final.status, "net:", final.net, "outstanding:", final.outstanding);

  console.log("\n[6] POST /v1/charges/:id/refunds — 4,000 UGX back");
  const refund = await refundCharge(charge.id, { amount: "4000", reason: "Item returned" });
  console.log("  id:", refund.id, "applied:", refund.applied);
  console.log("  remaining refundable:", refund.remaining_refundable);

  console.log("\n[7] GET /state on the local server to see every webhook received");
  console.log("  open http://localhost:3000/state in a browser, or:");
  const state = await fetch("http://localhost:3000/state").then((r) => r.json()) as State;
  console.log("  events received:", state.events.length);
  for (const e of state.events) console.log(`    ${e.receivedAt} ${e.type} charge=${e.charge?.id ?? "-"}`);
}

main().catch((e) => { console.error(e); process.exit(1); });