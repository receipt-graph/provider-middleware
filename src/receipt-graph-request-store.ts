import { AsyncLocalStorage } from "node:async_hooks";

import type {
  PostVerifySettlementBody,
  VerifySettlementOutcome,
} from "./receipt-graph-types.js";

/**
 * Expected transfer fields for `POST /api/verify-settlement` after settlement.
 * Set from the chosen `402` `accepts[]` row when available.
 */
export type ReceiptGraphVerifyExpected = Pick<
  PostVerifySettlementBody,
  "expectedPayTo" | "expectedAsset" | "expectedAmount"
>;

/**
 * Per-request mutable state shared between {@link receiptGraphProvider} and
 * {@link createReceiptGraphOnSettled} (x402 `onSettled(txHash)`).
 *
 * Populated by ReceiptGraph observation logic as hooks fire; settlement callback reads it.
 */
export type ReceiptGraphRequestStore = {
  receiptId?: string;
  verifyExpected?: ReceiptGraphVerifyExpected;
  /** When true, a settlement emit already ran for this request (idempotent guard). */
  settlementEmitted?: boolean;
  /** When true, the middleware already called or attempted `POST /api/verify-settlement`. */
  verificationAttempted?: boolean;
  /** Final outcome returned by `POST /api/verify-settlement`, when the API responded. */
  verificationOutcome?: VerifySettlementOutcome;
};

const requestStore = new AsyncLocalStorage<ReceiptGraphRequestStore>();

/**
 * Runs `fn` with a fresh ReceiptGraph request store (for tests or custom stacks).
 */
export function runWithReceiptGraphRequestStore<T>(
  initial: ReceiptGraphRequestStore,
  fn: () => T | Promise<T>,
): T | Promise<T> {
  return requestStore.run({ ...initial }, fn);
}

/**
 * Returns the store for the current async context, if any.
 */
export function getReceiptGraphRequestStore():
  | ReceiptGraphRequestStore
  | undefined {
  return requestStore.getStore();
}

/**
 * Merges fields into the current request store (no-op when outside
 * `receiptGraphProvider` / {@link runWithReceiptGraphRequestStore}).
 */
export function assignReceiptGraphRequestContext(
  patch: Partial<ReceiptGraphRequestStore>,
): void {
  const s = requestStore.getStore();
  if (!s) return;
  Object.assign(s, patch);
}

export function enterReceiptGraphRequestContext<T>(
  fn: () => T | Promise<T>,
): T | Promise<T> {
  return requestStore.run({}, fn);
}
