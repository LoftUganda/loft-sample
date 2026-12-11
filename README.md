# Loft sample — Bun server

A self-contained reference for integrating with the Loft sandbox. Demonstrates:

1. Registering a webhook endpoint
2. Creating a charge
3. Receiving signed webhook deliveries
4. Verifying the `signature` HMAC
5. Interpreting charge state transitions
6. Creating a refund

## Quickstart

```bash
git clone git@github.com:LoftUganda/loft-sample.git
cd loft-sample
bun install

# Expose this server to the public internet so Loft can POST to it.
# Pick whichever tunnel you have:
ngrok http 3000                    # → https://abc-123.ngrok.io
# or: lt --port 3000 --subdomain loft-sample

export LOFT_SECRET="sk_test_…"             # the secret key Loft gave you
export PUBLIC_URL="https://abc-123.ngrok.io/webhooks"
bun run src/server.ts     # registers its webhook endpoint and keeps the secret
```

In another shell:

```bash
bun run src/demo.ts
```

The server registers its own webhook endpoint when it starts and holds the
returned `whsec_…` secret in memory — that secret is only ever returned once, so
the process that verifies deliveries is the one that keeps it. Nothing to copy.

`demo.ts` exercises the full sequence — charge, simulate, refund — and prints what the webhook received.

## Files

- `src/server.ts` — Bun server with a webhook receiver and the request helpers
- `src/loft.ts` — Loft API client
- `src/verify.ts` — `signature` verifier
- `src/test-against-platform.ts` — verifies a signature produced by the PLATFORM's
  own signing code, not by this sample's. `test-verify.ts` only proves the sample
  agrees with itself, which it did the whole time it was reading header names the
  platform had stopped sending.
- `src/headers.ts` — the four header names, spelled once
- `src/fields.ts` — the BODY fields this sample reads, declared once. The same
  bug as the headers lived here too: `server.ts` read `charge.net` and
  `attempt.rail`, which the platform has never sent, so every payment was
  recorded with a blank amount and nothing ever errored.
- `src/fixtures/charge-paid.json` — a `charge.paid` body the sandbox really
  delivered, saved off the wire. The tests check the declaration above
  against it rather than against a body written to make them pass.
- `src/demo.ts` — end-to-end demo that exercises the Quickstart
- `src/store.ts` — in-memory charge/refund ledger so you can see state

## Environment

| Var                | Meaning                                                    |
| ------------------ | ---------------------------------------------------------- |
| `LOFT_BASE`        | Sandbox base URL (default `https://sandbox.cash.ug`)       |
| `LOFT_SECRET`      | `sk_test_…` issued by Loft                                 |
| `LOFT_PUBLISHABLE` | `pk_test_…` (used only by browser flows)                   |
| `WEBHOOK_SECRET`   | Optional. Only if you registered an endpoint yourself; otherwise the server registers one and keeps its secret |
| `PUBLIC_URL`       | The URL Loft will POST to. Use `ngrok`/`lt` for localhost. |

The keys themselves are yours — request them from Loft, paste them into your
shell, run the demo. The repo does not contain them.

## Verification

Every webhook arrives with four headers:

- `signature: t=<unix>,v1=<hex hmac-sha256>`
- `event-id`
- `event-type`
- `delivery-attempt`

Every delivery's body carries `event`, a `charge` (`id`, `status`, `currency`,
`paid`, `committed`, `refunded`, `presentment`) and, on a settlement, an
`attempt` (`id`, `reference`, `received`, `credited`).

Every amount is a **money object that describes itself**:

```json
{ "minor": 5000, "currency": "KES", "exponent": 2, "display": "50.00" }
```

so you never need a table of which currencies have decimal places. `display` is
ready to print; `minor` with `exponent` is there if you want to do arithmetic.
UGX has `exponent: 0`, so `minor` and the human amount are the same number.
These used to be bare integers (`paid_minor: 5000`), which is 5,000 UGX or
50.00 KES depending on a table you had to keep yourself.

There is no `net` on a webhook, and `charge.net` from the API is **not** net of
fees — it is paid minus refunds, before Loft's cut. For the amount that actually
reached your balance, read `GET /v1/statement`; that is the ledger.

> These headers carry **no brand prefix**. They were once `loftpay-…`; the
> platform is white-label, so a deployment's name is not part of the wire
> format. If you have an older copy of this sample it reads the `loftpay-`
> spelling, finds nothing, and rejects every delivery as a bad signature.

`verify.ts` recomputes `HMAC-SHA256("<t>.<raw-body>", webhookSecret)` and compares to `v1` in constant time, rejecting `t` older than five minutes. A delivery that fails verification is logged and acknowledged with 200 (so the server does not retry) — but it is NOT applied to the in-memory store.

## Notes

- Sandbox only.
- Charges pay themselves after ~2 minutes in sandbox. `POST /v1/charges/:id/simulate` skips the wait.
- `refund.succeeded` requires a rail callback. Without one the refund stays `sent` until reconciliation.
- A failed signature is logged but acknowledged with 200 — the alternative (refuse and trigger a retry storm) is worse than the rare forgery we would not see anyway.