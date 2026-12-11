/**
 * End-to-end demo. Run after `bun run src/server.ts` and a tunnel to it.
 *
 *   bun run src/demo.ts
 *
 * What it does:
 *   1. reads the webhook endpoint YOUR server registered at startup
 *   2. creates a charge on MTN MoMo for 10,000 UGX
 *   3. waits up to 3 seconds for `charge.paid` from the sandbox tick
 *      (otherwise calls /simulate to skip the wait)
 *   4. refunds 4,000 UGX
 *   5. prints the in-memory store so you can see every event the server received
 *
 * The webhook secret is held by src/server.ts, which registered the endpoint.
 */
import {
  createCharge, getCharge, getRails, refundCharge, simulateCharge,
} from "./loft.ts";

const SERVER = process.env.SAMPLE_SERVER ?? "http://localhost:3000";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type State = {
  events: Array<{ receivedAt: string; type: string; charge?: { id: string } }>;
};

async function main() {
  console.log("== Quickstart ==");

  console.log("\n[1] GET /v1/rails — what can we collect on?");
  const rails = await getRails();
  console.log(rails.data.filter((r) => ["mtn_momo", "airtel_money", "card"].includes(r.id)));

  console.log("\n[2] the webhook endpoint — registered by src/server.ts at startup");
  const health = await fetch(`${SERVER}/health`).then((r) => r.json()).catch(() => null) as any;
  if (!health?.ok) {
    console.error(`  the sample server is not running at ${SERVER} — start it first: bun run src/server.ts`);
    process.exit(1);
  }
  console.log("  id:", health.endpoint?.id ?? "(yours, from WEBHOOK_ENDPOINT_ID)");
  console.log("  url:", health.endpoint?.url);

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

  console.log("\n[7] webhooks your server received for this charge");
  //  Deliveries are asynchronous: the platform sends them from its queue,
  //  usually within a minute. Waited for rather than glanced at, so the
  //  answer is what arrived and not how quickly we looked.
  const want = ["charge.paid", "refund.created"];
  let mine: State["events"] = [];
  for (let i = 0; i < 60; i++) {
    const state = await fetch(`${SERVER}/state`).then((r) => r.json()) as State;
    mine = state.events.filter((e) => e.charge?.id === charge.id);
    if (want.every((t) => mine.some((e) => e.type === t))) break;
    await sleep(2000);
  }
  for (const e of mine) console.log(`    ${e.receivedAt} ${e.type}`);
  const missing = want.filter((t) => !mine.some((e) => e.type === t));
  if (missing.length) {
    console.error(`  NOT received after 2 minutes: ${missing.join(", ")} — check the server log`);
    process.exit(1);
  }
  console.log("  all expected webhooks arrived and verified ✓");
}

main().catch((e) => { console.error(e); process.exit(1); });