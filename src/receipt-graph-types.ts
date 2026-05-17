/**
 * HTTP DTOs for ReceiptGraph lifecycle routes (aligned with `api/src/api/schemas.ts`).
 * Keep in sync when API zod schemas change.
 */

export type ReceiptGraphEventSource =
  | "provider"
  | "agent"
  | "facilitator"
  | "kitescan"
  | "reconciler";

/** Body for `POST /api/receipts/pending`. */
export type PostPendingPaymentBody = {
  source: ReceiptGraphEventSource;
  receiptId: string;
  network: string;
  scheme: string;
  resource: string;
  requestedUrl: string;
  merchantName: string;
  serviceId?: string;
  payTo: string;
  asset: string;
  maxAmountRequired: string;
  x402Version: number;
  outputSchemaHash?: string;
  requestBodyHash?: string;
  sessionIdHash?: string;
  agentIdHash?: string;
};

/** Body for `POST /api/receipts/:receiptId/payment-seen`. */
export type PostPaymentSeenBody = {
  source: ReceiptGraphEventSource;
  paymentHeaderHash: string;
};

/** Body for `POST /api/receipts/:receiptId/settlement`. */
export type PostSettlementBody = {
  source: ReceiptGraphEventSource;
  txHash: string;
};

/** Body for `POST /api/receipts/:receiptId/delivery`. */
export type PostDeliveryBody = {
  source: ReceiptGraphEventSource;
  httpStatusCode: number;
  latencyMs: number;
  responseBodyHash?: string;
};

/** Body for `POST /api/verify-settlement`. */
export type PostVerifySettlementBody = {
  receiptId: string;
  txHash: string;
  expectedPayTo: string;
  expectedAsset: string;
  expectedAmount: string;
};

/**
 * Serialized receipt row from ReceiptGraph (`serializeReceipt` — JSON-safe,
 * includes stringified `blockNumber` when set).
 */
export type ReceiptGraphReceipt = {
  receiptId: string;
  status: string;
  [key: string]: unknown;
};

/** Possible outcomes from chain-side settlement verification (mirrors `api/src/types/settlement.ts`). */
export type VerifySettlementOutcome =
  | "verified"
  | "not_indexed_yet"
  | "no_matching_transfer"
  | "wrong_token"
  | "wrong_recipient"
  | "wrong_amount"
  | "tx_failed"
  | "ambiguous_settlement"
  | "error";

/** JSON body from `POST /api/verify-settlement` (see `api/src/api/index.ts`). */
export type VerifySettlementResponse = {
  outcome: VerifySettlementOutcome;
  proof?: Record<string, unknown>;
};
