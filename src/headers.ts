/**
 * The headers Loft puts on every webhook delivery.
 *
 * ── WHY THIS FILE EXISTS ────────────────────────────────────────────────────
 *
 * These were spelled `loftpay-signature`, `loftpay-event-id`, and so on. The
 * platform dropped the brand prefix — it is white-label, and a deployment's
 * NAME has no business being frozen into a wire PROTOCOL — so the headers are
 * now unbranded. This sample kept reading the old spelling, which does not
 * fail loudly: the header is simply absent, `verifySignature` is handed null,
 * and every single delivery is rejected as "bad signature" by an integration
 * that otherwise looks healthy.
 *
 * So they are named ONCE, here, rather than typed as literals in the four
 * places that read them. A spelling that lives in one place can be corrected
 * in one place.
 */
export const SIGNATURE = "signature";
export const EVENT_ID = "event-id";
export const EVENT_TYPE = "event-type";
export const DELIVERY_ATTEMPT = "delivery-attempt";
