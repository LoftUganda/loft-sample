/**
 * Webhook signature verification.
 *
 * Loft sends four headers on every webhook. They carry NO brand prefix — the
 * platform is white-label, so a deployment's name is not part of the wire
 * format (see src/headers.ts):
 *
 *   signature:         t=<unix>,v1=<hex hmac-sha256>
 *   event-id:          unique delivery id
 *   event-type:        charge.paid | charge.failed | refund.created | ...
 *   delivery-attempt:  1..6
 *
 * The signature is over `t + "." + raw-body`, keyed on the endpoint's
 * `whsec_…` secret. Reject any timestamp older than 5 minutes — that's a
 * replay window Loft refuses to extend.
 */
import { timingSafeEqual } from "node:crypto";
import { SIGNATURE } from "./headers.ts";

export type VerifyResult =
  | { ok: true }
  | { ok: false; why: string };

const FIVE_MIN = 5 * 60;

export async function verifySignature(
  header: string | null,
  rawBody: string,
  secret: string,
  now = Math.floor(Date.now() / 1000),
): Promise<VerifyResult> {
  if (!header) return { ok: false, why: `missing ${SIGNATURE} header` };

  //  ── EVERY v1, NOT THE LAST ONE ──────────────────────────────────────────
  //
  //   While an endpoint's secret is being ROTATED, Loft signs with both the new
  //   secret and the previous one and sends a v1 for each:
  //
  //       signature: t=<unix>,v1=<new>,v1=<previous>
  //
  //   That overlap is deliberate — without it, the signer and every verifier
  //   would have to change in the same instant and everything in flight across
  //   the cut fails. This loop used to overwrite `v1` each time round, so it
  //   kept the LAST value, which is the signature made with the secret you are
  //   rotating AWAY from. Holding the new secret, you would reject every
  //   delivery for the whole overlap window — the exact failure the overlap
  //   exists to prevent.
  //
  //   Collect them all and accept if ANY matches.
  let t: string | null = null;
  const v1s: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=");
    if (k === "t" && v) t = v.trim();
    if (k === "v1" && v) v1s.push(v.trim());
  }
  if (!t || v1s.length === 0) return { ok: false, why: "signature header missing t or v1" };

  const ts = Number(t);
  if (!Number.isFinite(ts)) return { ok: false, why: "signature t is not numeric" };
  if (Math.abs(now - ts) > FIVE_MIN) {
    return { ok: false, why: `signature t ${ts} is outside the 5-minute window` };
  }

  const expected = await hmacSha256Hex(`${t}.${rawBody}`, secret);
  const a = hexToBytes(expected);
  if (!a) return { ok: false, why: "signature is not valid hex" };

  let sawHex = false;
  for (const v1 of v1s) {
    const b = hexToBytes(v1);
    if (!b) continue;
    sawHex = true;
    //  Constant time, and only against equal lengths — timingSafeEqual throws
    //  on a length mismatch, which would turn a malformed header into a crash.
    if (b.length === a.length && timingSafeEqual(a, b)) return { ok: true };
  }
  if (!sawHex) return { ok: false, why: "signature is not valid hex" };
  return { ok: false, why: "signature does not match" };
}

async function hmacSha256Hex(message: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return bytesToHex(new Uint8Array(sig));
}

function bytesToHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const n = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(n)) return null;
    out[i] = n;
  }
  return out;
}