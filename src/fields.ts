/**
 * The fields this sample reads off a webhook BODY.
 *
 * ── WHY THIS FILE EXISTS ────────────────────────────────────────────────────
 *
 * The same defect as `headers.ts`, one layer in. That file fixed the header
 * NAMES; this one fixes the BODY SHAPE, and the shape was wrong too:
 *
 *   · `server.ts` recorded `charge.net`     — the platform sends `paid_minor`,
 *     `committed_minor`, `refunded_minor` and `currency`. There is no `net`.
 *   · `server.ts` recorded `attempt.rail`   — the platform sends `id`,
 *     `reference`, `received_minor` and `credited_minor`. There is no `rail`.
 *
 * Neither threw. `undefined` is a perfectly good value in JavaScript, so an
 * integration built from this sample recorded every payment with a blank
 * amount and never once complained — which is the same failure mode as the
 * header bug, and just as invisible from inside this repository.
 *
 * So the shape is DECLARED, in one place, rather than spelled inline at the
 * point of use. `loft-sample`'s own test and Loft's `prove:integrator` both
 * take a delivery the platform REALLY SENT and assert that every path named
 * here is present on it. A field we start reading has to be added here to be
 * checked; a field the platform renames goes red the next time either runs.
 */

/** Present on every event that concerns a charge. */
export const CHARGE_FIELDS = [
  "id", "status", "currency",
  //  Money objects, not bare integers. Each carries `{minor, currency,
  //  exponent, display}`, so nothing here has to know that KES has two decimal
  //  places and UGX has none. This used to be `paid_minor: 5000`, which is
  //  5,000 UGX or 50.00 KES depending on a table you had to keep yourself.
  "paid", "committed", "refunded",
] as const;

/**
 * Present on a settlement event (`charge.paid`, `charge.partially_paid`).
 *
 * `reference` is the one to show a payer or a support agent: it is the string
 * that identifies this movement on the rail, not our own row id.
 */
export const ATTEMPT_FIELDS = [
  "id", "reference", "received", "credited",
] as const;

/** Present on `refund.created` / `refund.succeeded` / `refund.failed`. */
export const REFUND_FIELDS = ["id", "applied", "amount"] as const;

/** Every top-level key the sample expects to be able to look at. */
export const ENVELOPE_FIELDS = ["event"] as const;

/**
 * Which of the paths above must be present, given the event's name.
 *
 * `charge.*` carries a charge and (on settlement) an attempt; `refund.*`
 * carries a refund and a charge stub with only an `id` on it — so a refund
 * event is NOT asked for the full charge shape, because the platform does not
 * send it and demanding it would be this sample inventing a contract.
 */
export function expectedFor(event: string): { charge: readonly string[];
                                              attempt: readonly string[];
                                              refund: readonly string[] } {
  if (event.startsWith("refund."))
    return { charge: ["id"], attempt: [], refund: REFUND_FIELDS };
  if (event === "charge.paid" || event === "charge.partially_paid")
    return { charge: CHARGE_FIELDS, attempt: ATTEMPT_FIELDS, refund: [] };
  return { charge: CHARGE_FIELDS, attempt: [], refund: [] };
}

/**
 * Which declared paths are MISSING from a body. Empty means the delivery
 * carries everything this sample reads.
 */
export function missingFields(body: any): string[] {
  const want = expectedFor(String(body?.event ?? ""));
  const gone: string[] = [];
  for (const k of ENVELOPE_FIELDS) if (body?.[k] === undefined) gone.push(k);
  for (const [obj, keys] of [["charge", want.charge], ["attempt", want.attempt],
                             ["refund", want.refund]] as const) {
    if (!keys.length) continue;
    const v = body?.[obj];
    if (v === undefined || v === null) { gone.push(obj); continue; }
    for (const k of keys) if (v[k] === undefined) gone.push(`${obj}.${k}`);
  }
  return gone;
}
