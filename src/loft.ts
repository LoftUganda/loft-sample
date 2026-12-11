/**
 * Thin Loft API client.
 *
 * Auth: secret key on every server-to-server call. Never in a browser.
 */
import { randomUUID } from "node:crypto";

const BASE = process.env.LOFT_BASE ?? "https://sandbox.cash.ug";
const SECRET = process.env.LOFT_SECRET;
if (!SECRET) {
  console.error("LOFT_SECRET is required");
  process.exit(1);
}

async function call<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const headers: Record<string, string> = {
    "Authorization": `Bearer ${SECRET}`,
    "Content-Type": "application/json",
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    throw new LoftError(res.status, parsed);
  }
  return text ? JSON.parse(text) as T : undefined as T;
}

export class LoftError extends Error {
  constructor(readonly status: number, readonly body: unknown) {
    super(`Loft ${status}: ${JSON.stringify(body)}`);
  }
}

// ── Quickstart sequence ────────────────────────────────────────────────────

export type WebhookEndpoint = { id: string; url: string; events: string[]; secret?: string };

export function registerWebhook(url: string, events: string[]): Promise<WebhookEndpoint> {
  return call("POST", "/v1/webhooks/endpoints", { url, events });
}

export function listWebhooks(): Promise<{ data: (WebhookEndpoint & { disabled_at: string | null })[] }> {
  return call("GET", "/v1/webhooks/endpoints");
}

export function deleteWebhook(id: string): Promise<unknown> {
  return call("DELETE", `/v1/webhooks/endpoints/${encodeURIComponent(id)}`);
}

export type Money = { minor: number; currency: string };

export type Charge = {
  id: string; status: string;
  committed: Money;
  paid: Money;
  refunded: Money;
  net: Money;
  outstanding: Money;
  description: string | null;
};

export type ChargeAttempt = { id: string; reference: string; rail: string };

export type CreateChargeResponse = Charge & { attempts?: ChargeAttempt[] };

export function createCharge(input: {
  amount: string;
  currency: string;
  rail: string;
  payer?: { phone?: string; email?: string };
  description?: string;
}): Promise<CreateChargeResponse> {
  return call("POST", "/v1/charges", input, randomUUID());
}

export function getCharge(id: string): Promise<CreateChargeResponse> {
  return call("GET", `/v1/charges/${id}`);
}

export function simulateCharge(id: string, outcome: "paid" | "failed"): Promise<{ handled: string }> {
  return call("POST", `/v1/charges/${id}/simulate`, { outcome });
}

export type Refund = {
  id: string; applied: boolean;
  amount: Money;
  remaining_refundable: Money;
};

export function refundCharge(chargeId: string, input: { amount?: string; reason?: string }): Promise<Refund> {
  return call("POST", `/v1/charges/${chargeId}/refunds`, input, randomUUID());
}

export type BalanceRow = {
  currency: string;
  available: Money;
  reserved: Money;
  in_transit: Money;
  unattributed: Money;
};

export function getBalances(): Promise<{ data: BalanceRow[] }> {
  return call("GET", "/v1/balances");
}

export function getRails(): Promise<{ data: { id: string; label: string; currencies: string[] }[] }> {
  return call("GET", "/v1/rails");
}