/**
 * Observation points for provider-side ReceiptGraph middleware.
 *
 * Each entry documents what is observed, which ReceiptGraph HTTP route an emit uses
 * (if any), and which `ReceiptEventType` values the API persists on success. Names match
 * Prisma `ReceiptEventType` in `./api/prisma/schema.prisma`.
 *
 * The stack must never mutate x402 payment authorization; it only wraps responses and timing.
 */

import type {
  ObservationHookPhase,
  ReceiptGraphEmitMode,
  ReceiptGraphProviderOnErrorContext,
} from "./types.js";

/** Prisma `ReceiptEventType` string literals the provider flow may record. */
export type ReceiptEventTypeName =
  | "pending_created"
  | "payment_seen"
  | "settlement_submitted"
  | "settled"
  | "delivered"
  | "delivery_failed";

/**
 * One observation / emit step: capture surface, ReceiptGraph API, and resulting events.
 */
export type ReceiptGraphObservationHookSpec = {
  phase: ObservationHookPhase;
  /** Short title from the execution plan. */
  summary: string;
  /** What the middleware records (hashes and non-secret metadata only). */
  captures: string;
  /**
   * ReceiptGraph route invoked from the provider process, if any.
   * `:receiptId` is the deterministic id.
   */
  receiptGraphHttp: `POST ${string}` | null;
  /** Event types appended on a successful transition for this step (see ReceiptGraph service). */
  resultingReceiptEventTypes: readonly ReceiptEventTypeName[];
};

/**
 * Ordered specification for all observation points (plan checklist 2).
 *
 * - `request_start` does not call ReceiptGraph; it feeds the `pending` step.
 * - Provider `POST .../settlement` from `payment_seen` may write `settlement_submitted` then `settled` in one API call (see ReceiptGraph `postSettlement`).
 * - `POST .../delivery` requires receipt status `verified` on the API; the middleware should run verification (plan checklist 6) before this emit when `verifySettlement` is true.
 */
export const OBSERVATION_HOOK_SPECS: readonly ReceiptGraphObservationHookSpec[] = [
  {
    phase: "request_start",
    summary: "Inbound request start",
    captures:
      "HTTP method, URL, sorted query string, optional `requestBodyHash` when a body exists. `requestHash` excludes the body but `requestBodyHash` may still be stored on the receipt.",
    receiptGraphHttp: null,
    resultingReceiptEventTypes: [],
  },
  {
    phase: "pending",
    summary: "First `402 Payment Required` response",
    captures:
      "Decode the standard x402 `PAYMENT-REQUIRED` header with `@x402/core/http` and validate it with `@x402/core/schemas`. Use the selected x402 v2 resource and accept metadata to build deterministic `receiptId` and call pending with `source: \"provider\"`.",
    receiptGraphHttp: "POST /api/receipts/pending",
    resultingReceiptEventTypes: ["pending_created"],
  },
  {
    phase: "payment_seen",
    summary: "Retry request with the standard x402 payment-signature header present",
    captures:
      "`paymentHeaderHash` = SHA-256 of the raw `payment-signature` header bytes as received (hash the raw value).",
    receiptGraphHttp: "POST /api/receipts/:receiptId/payment-seen",
    resultingReceiptEventTypes: ["payment_seen"],
  },
  {
    phase: "settlement",
    summary: "Settlement observed from the standard x402 onAfterSettle hook",
    captures:
      "Canonical `txHash` from the `@x402/hono` resource server settlement result (`result.transaction`). Emit with `source: \"provider\"`; ReceiptGraph does not perform x402 settlement itself.",
    receiptGraphHttp: "POST /api/receipts/:receiptId/settlement",
    resultingReceiptEventTypes: ["settlement_submitted", "settled"],
  },
  {
    phase: "delivery",
    summary: "Outbound final response after business handler",
    captures:
      "`responseBodyHash`, `latencyMs` from middleware entry, `httpStatusCode`. 2xx → delivered; non-2xx → delivery_failed (ReceiptGraph state machine). `source: \"provider\"`.",
    receiptGraphHttp: "POST /api/receipts/:receiptId/delivery",
    resultingReceiptEventTypes: ["delivered", "delivery_failed"],
  },
] as const;

/**
 * Runs a ReceiptGraph emit or other async observation work with plan-default error policy.
 *
 * - `best_effort`: invoke `onError` on failure, then return (payment path continues).
 * - `strict`: invoke `onError`, then rethrow (fail closed).
 */
export async function runReceiptGraphEmit(
  emitMode: ReceiptGraphEmitMode,
  onError: ((ctx: ReceiptGraphProviderOnErrorContext) => void) | undefined,
  phase: ObservationHookPhase,
  fn: () => Promise<void>,
  receiptId?: string,
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    onError?.({ phase, error, receiptId });
    if (emitMode === "strict") {
      throw error;
    }
  }
}
