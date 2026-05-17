import type { MiddlewareHandler } from "hono";

import { ReceiptGraphClient } from "./receipt-graph-client.js";
import { createReceiptGraphObservationMiddleware } from "./observation-middleware.js";
import { createReceiptGraphOnSettled } from "./settlement-callback.js";
import type {
  ReceiptGraphProviderConfig,
  ReceiptGraphProviderResolvedConfig,
} from "./types.js";

export type {
  ObservationHookPhase,
  ReceiptGraphEmitMode,
  ReceiptGraphPaymentAcceptConfig,
  ReceiptGraphProviderConfig,
  ReceiptGraphProviderOnErrorContext,
  ReceiptGraphProviderResolvedConfig,
} from "./types.js";

export {
  OBSERVATION_HOOK_SPECS,
  runReceiptGraphEmit,
} from "./observation-hooks.js";

export type {
  ReceiptEventTypeName,
  ReceiptGraphObservationHookSpec,
} from "./observation-hooks.js";

export {
  canonicalizeHttpUrl,
  computeOutputSchemaHash,
  computePaymentHeaderHash,
  computeRequestBodyHash,
  computeRequestHash,
  computeResponseBodyHash,
  formatSortedQueryParams,
  normalizeEvmAddressForReceipt,
  sha256HexBytes,
  sha256HexUtf8,
  splitNormalizedRequestUrl,
  stableJsonForHash,
} from "./hashing.js";

export {
  buildReceiptIdPreimage,
  computeReceiptId,
  floorTimestampToMinuteBucket,
  normalizeResourceForReceiptId,
} from "./receipt-id.js";

export type { ReceiptIdPreimageInput } from "./receipt-id.js";

export {
  ReceiptGraphClient,
  ReceiptGraphHttpError,
} from "./receipt-graph-client.js";

export type { ReceiptGraphClientOptions } from "./receipt-graph-client.js";

export type {
  PostDeliveryBody,
  PostPaymentSeenBody,
  PostPendingPaymentBody,
  PostSettlementBody,
  PostVerifySettlementBody,
  ReceiptGraphEventSource,
  ReceiptGraphReceipt,
  VerifySettlementOutcome,
  VerifySettlementResponse,
} from "./receipt-graph-types.js";

export {
  assignReceiptGraphRequestContext,
  enterReceiptGraphRequestContext,
  getReceiptGraphRequestStore,
  runWithReceiptGraphRequestStore,
} from "./receipt-graph-request-store.js";

export type {
  ReceiptGraphRequestStore,
  ReceiptGraphVerifyExpected,
} from "./receipt-graph-request-store.js";

export {
  createReceiptGraphOnSettled,
  normalizeSettlementTxHash,
} from "./settlement-callback.js";

export { parseX402PaymentRequiredHeader } from "./x402-parse.js";

export type { ParsedX402AcceptRow, ParsedX402PaymentRequired } from "./x402-parse.js";

/**
 * Strips a single trailing slash from a ReceiptGraph base URL.
 */
export function normalizeReceiptGraphBaseUrl(url: string): string {
  const trimmed = url.trim();
  return trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
}

function resolveConfig(
  config: ReceiptGraphProviderConfig,
): ReceiptGraphProviderResolvedConfig {
  const receiptGraphUrl = normalizeReceiptGraphBaseUrl(config.receiptGraphUrl);
  if (!receiptGraphUrl) {
    throw new Error("receiptGraphProvider: receiptGraphUrl is required");
  }
  if (!config.apiKey) {
    throw new Error("receiptGraphProvider: apiKey is required");
  }
  if (!config.serviceId) {
    throw new Error("receiptGraphProvider: serviceId is required");
  }
  if (!config.merchantName) {
    throw new Error("receiptGraphProvider: merchantName is required");
  }

  return {
    serviceId: config.serviceId,
    merchantName: config.merchantName,
    receiptGraphUrl,
    apiKey: config.apiKey,
    network: config.network,
    paymentAccept: config.paymentAccept,
    onError: config.onError,
    verifySettlement: config.verifySettlement ?? true,
    emitMode: config.emitMode ?? "best_effort",
  };
}

/**
 * Same config as {@link receiptGraphProvider}, plus the x402 **`onSettled`**
 * callback.
 *
 * Pass `onSettled` into the x402 resource-server hook so its settlement
 * `txHash` is emitted to ReceiptGraph inside the same request as this middleware.
 */
export function receiptGraphProviderArtifacts(
  config: ReceiptGraphProviderConfig,
): {
  middleware: MiddlewareHandler;
  onSettled: (txHash: string) => Promise<void>;
} {
  const resolved = resolveConfig(config);
  const client = new ReceiptGraphClient({
    baseUrl: resolved.receiptGraphUrl,
    apiKey: resolved.apiKey,
  });
  return {
    middleware: createReceiptGraphObservationMiddleware(resolved, client),
    onSettled: createReceiptGraphOnSettled(resolved, client),
  };
}

/**
 * Hono middleware that observes x402 / ReceiptGraph lifecycle.
 * Install **before** existing x402 payment middleware and the route handler.
 *
 * For `onSettled`, use {@link receiptGraphProviderArtifacts} so you
 * can pass `onSettled` into x402 without duplicating config.
 *
 * @example
 * ```ts
 * app.use(
 *   "/api/weather",
 *   receiptGraphProvider({
 *     serviceId: "weather-api",
 *     merchantName: "Weather Service",
 *     receiptGraphUrl: process.env.RECEIPTGRAPH_URL!,
 *     apiKey: process.env.RECEIPTGRAPH_API_KEY!,
 *   }),
 *   existingX402Middleware,
 *   weatherHandler,
 * );
 * ```
 */
export function receiptGraphProvider(
  config: ReceiptGraphProviderConfig,
): MiddlewareHandler {
  return receiptGraphProviderArtifacts(config).middleware;
}
