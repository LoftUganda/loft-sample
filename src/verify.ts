/**
 * Webhook signature verification.
 *
 * Loft sends three headers on every webhook:
 *   loftpay-signature:        t=<unix>,v1=<hex hmac-sha256>
 *   loftpay-event-id:         unique delivery id
 *   loftpay-event-type:       charge.paid | charge.failed | refund.created | ...
 *   loftpay-delivery-attempt: 1..6
 *
 * The signature is over `t + "." + raw-body`, keyed on the endpoint's
 * `whsec_…` secret. Reject any timestamp older than 5 minutes — that's a
 * replay window Loft refuses to extend.
 */
import { timingSafeEqual } from "node:crypto";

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
  if (!header) return { ok: false, why: "missing loftpay-signature header" };

  let t: string | null = null;
  let v1: string | null = null;
  for (const part of header.split(",")) {
    const [k, v] = part.split("=");
    if (k === "t" && v) t = v.trim();
    if (k === "v1" && v) v1 = v.trim();
  }
  if (!t || !v1) return { ok: false, why: "signature header missing t or v1" };

  const ts = Number(t);
  if (!Number.isFinite(ts)) return { ok: false, why: "signature t is not numeric" };
  if (Math.abs(now - ts) > FIVE_MIN) {
    return { ok: false, why: `signature t ${ts} is outside the 5-minute window` };
  }

  const expected = await hmacSha256Hex(`${t}.${rawBody}`, secret);
  const a = hexToBytes(expected);
  const b = hexToBytes(v1);
  if (!a || !b) return { ok: false, why: "signature is not valid hex" };
  if (a.length !== b.length) return { ok: false, why: "signature length mismatch" };
  if (!timingSafeEqual(a, b)) return { ok: false, why: "signature does not match" };

  return { ok: true };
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