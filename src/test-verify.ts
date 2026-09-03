/**
 * Test the verifier against known-good and known-bad inputs. Run with:
 *
 *   bun run src/test-verify.ts
 *
 * Confirms:
 *   - signature computed by the same function validates
 *   - tampered body is rejected
 *   - expired timestamp is rejected
 *   - missing parts are rejected
 */
import { verifySignature, type VerifyResult } from "./verify.ts";

const SECRET = "whsec_test_secret";
const body = JSON.stringify({ event: "charge.paid", charge: { id: "abc", status: "paid" } });
const t = Math.floor(Date.now() / 1000);

async function sign(t: number, secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${t},v1=${hex}`;
}

function expect(name: string, v: VerifyResult, want: { ok: boolean; contains?: string }) {
  let ok = v.ok === want.ok;
  if (ok && want.contains && !v.ok) {
    ok = (v.why ?? "").includes(want.contains);
  }
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  →  ${JSON.stringify(v)}`);
  if (!ok) process.exitCode = 1;
}

async function main() {
  const good = await sign(t, SECRET, `${t}.${body}`);
  expect("valid signature is accepted", await verifySignature(good, body, SECRET, t), { ok: true });

  const tampered = await sign(t, SECRET, `${t}.${body}`);
  const badBody = body.replace("paid", "failed");
  expect("tampered body is rejected", await verifySignature(tampered, badBody, SECRET, t), { ok: false, contains: "match" });

  const oldSig = await sign(t - 600, SECRET, `${t - 600}.${body}`);
  expect("timestamp older than 5 minutes is rejected", await verifySignature(oldSig, body, SECRET, t), { ok: false, contains: "5-minute" });

  expect("missing header is rejected", await verifySignature(null, body, SECRET, t), { ok: false, contains: "missing signature" });

  const wrongSecretSig = await sign(t, "wrong_secret", `${t}.${body}`);
  expect("wrong secret is rejected", await verifySignature(wrongSecretSig, body, SECRET, t), { ok: false, contains: "match" });

  expect("malformed header is rejected", await verifySignature("not_a_real_header", body, SECRET, t), { ok: false });
}

main().catch((e) => { console.error(e); process.exit(1); });