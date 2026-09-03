/**
 * The check the other tests cannot make.
 *
 * `test-verify.ts` signs with this file's own helper and verifies with its own
 * verifier, so it proves the sample is self-consistent — which is exactly what
 * it was while reading `loftpay-signature` headers the platform stopped
 * sending. Self-consistency is not agreement.
 *
 * This signs the way the PLATFORM signs (core/money/tick.ts: HMAC-SHA256 over
 * `t + "." + body`, hex, header `t=<unix>,v1=<hex>` — and a second `v1` while a
 * secret is being rotated) and verifies with the sample's verifier.
 */
import { verifySignature } from "./verify.ts";
import { SIGNATURE, EVENT_ID, EVENT_TYPE, DELIVERY_ATTEMPT } from "./headers.ts";

/** Byte-for-byte what core/money/tick.ts does. */
async function signLikeThePlatform(bodyText: string, timestamp: number, secrets: string[]) {
  const hexes: string[] = [];
  for (const secret of secrets) {
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = await crypto.subtle.sign("HMAC", key,
      new TextEncoder().encode(`${timestamp}.${bodyText}`));
    hexes.push([...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join(""));
  }
  return `t=${timestamp},${hexes.map((h) => `v1=${h}`).join(",")}`;
}

let failed = 0;
const expect = async (label: string, got: { ok: boolean; why?: string }, want: boolean) => {
  const ok = got.ok === want;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}  →  ${JSON.stringify(got)}`);
};

const NOW = Math.floor(Date.now() / 1000);
const BODY = JSON.stringify({ event: "charge.paid", charge: { id: "abc", status: "paid" } });
const SECRET = "whsec_a_real_looking_endpoint_secret";
const PREVIOUS = "whsec_the_one_being_rotated_away_from";

console.log("── the sample's verifier against the platform's signer ──\n");

await expect("a delivery signed by the platform verifies",
  await verifySignature(await signLikeThePlatform(BODY, NOW, [SECRET]), BODY, SECRET, NOW), true);

//  THE ROTATION CASE. The platform sends v1=<new>,v1=<previous>; a merchant
//  holding either secret must accept. Reading only the last v1 meant the
//  holder of the NEW secret rejected everything for the whole overlap.
const rotating = await signLikeThePlatform(BODY, NOW, [SECRET, PREVIOUS]);
await expect("  and mid-rotation, holding the NEW secret",
  await verifySignature(rotating, BODY, SECRET, NOW), true);
await expect("  and mid-rotation, holding the PREVIOUS one",
  await verifySignature(rotating, BODY, PREVIOUS, NOW), true);
await expect("  while a stranger's secret still gets nothing",
  await verifySignature(rotating, BODY, "whsec_not_ours", NOW), false);

//  The header NAMES are the other half of the contract, and the half that
//  actually broke: the value format never changed.
console.log("\n── the header names this sample reads ──\n");
for (const [k, v] of [["signature", SIGNATURE], ["event id", EVENT_ID],
                      ["event type", EVENT_TYPE], ["delivery attempt", DELIVERY_ATTEMPT]] as const) {
  const branded = /^loftpay-/.test(v);
  if (branded) failed++;
  console.log(`${branded ? "FAIL" : "PASS"}  ${k}: ${v}${branded ? "  ← the platform does not send this" : ""}`);
}


// ───────────────────────────────────────────────────────────────────────────
//  AND THE BODY SHAPE, AGAINST A DELIVERY THE PLATFORM REALLY SENT
//
//  The signature was only half the contract, and the other half was broken in
//  the same silent way: `server.ts` read `charge.net` and `attempt.rail`, and
//  the platform sends neither. `undefined` is a value, so every payment this
//  sample recorded carried a blank amount and nothing ever complained.
//
//  `src/fixtures/charge-paid.json` is not a body somebody wrote to make this
//  pass — it is the exact JSON sandbox.cash.ug delivered to a public receiver
//  on 2026-09-03, saved off the wire. Checking our declared shape against a
//  real delivery is the only version of this that means anything; a fixture
//  invented here would agree with us for the same reason the old tests did.
//
//  The signature and secret for that delivery are deliberately NOT here. A
//  webhook secret in a public repository is a forged webhook waiting to
//  happen, and the platform's own `prove:integrator` verifies the live one.
// ───────────────────────────────────────────────────────────────────────────
import { missingFields, CHARGE_FIELDS, ATTEMPT_FIELDS } from "./fields.ts";
import REAL from "./fixtures/charge-paid.json" with { type: "json" };

console.log("\n── the shape this sample reads, against a real delivery ──\n");

const gone = missingFields(REAL);
await expect(`every declared field is on a real charge.paid `
           + `(${CHARGE_FIELDS.length} charge + ${ATTEMPT_FIELDS.length} attempt)`,
  { ok: gone.length === 0, why: gone.join(", ") }, true);

//  And it must be able to NOTICE an absence, or the check above is decoration.
//  This is the old bug, exactly: a body without the field we claimed to read.
await expect("  and a body missing a declared field is reported, not ignored",
  { ok: missingFields({ ...REAL, charge: { id: (REAL as any).charge.id } }).length > 0 },
  true);

console.log(failed === 0 ? "\nall good\n" : `\n${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
