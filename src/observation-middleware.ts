import type { Context, MiddlewareHandler } from "hono";

import type { PostPendingPaymentBody } from "./receipt-graph-types.js";
import { ReceiptGraphClient } from "./receipt-graph-client.js";
import {
  assignReceiptGraphRequestContext,
  enterReceiptGraphRequestContext,
  getReceiptGraphRequestStore,
} from "./receipt-graph-request-store.js";
import {
  canonicalizeHttpUrl,
  computeOutputSchemaHash,
  computePaymentHeaderHash,
  computeRequestHash,
  computeResponseBodyHash,
  normalizeEvmAddressForReceipt,
} from "./hashing.js";
import { computeReceiptId, floorTimestampToMinuteBucket } from "./receipt-id.js";
import { runReceiptGraphEmit } from "./observation-hooks.js";
import type { ReceiptGraphProviderResolvedConfig } from "./types.js";
import type { ParsedX402AcceptRow } from "./x402-parse.js";
import { parseX402PaymentRequiredHeader } from "./x402-parse.js";

function getRawPaymentHeader(c: Context): string | undefined {
  const v = c.req.header("payment-signature");
  if (v === undefined || v === "") return undefined;
  return v;
}

function paymentAcceptFromConfig(
  resolved: ReceiptGraphProviderResolvedConfig,
): ParsedX402AcceptRow | null {
  const pa = resolved.paymentAccept;
  if (!pa) return null;
  return {
    scheme: pa.scheme.trim(),
    network: pa.network.trim(),
    resource: pa.resource.trim(),
    payTo: pa.payTo.trim(),
    asset: pa.asset.trim(),
    amount: pa.amount.trim(),
    merchantName: pa.merchantName?.trim(),
  };
}

function merchantLabel(
  resolved: ReceiptGraphProviderResolvedConfig,
  accept: ParsedX402AcceptRow,
): string {
  return (accept.merchantName?.trim() || resolved.merchantName).trim();
}

function receiptSnapshotFromAccept(
  resolved: ReceiptGraphProviderResolvedConfig,
  accept: ParsedX402AcceptRow,
  requestHash: string,
  tsBucket: number,
): {
  receiptId: string;
  verifyExpected: {
    expectedPayTo: string;
    expectedAsset: string;
    expectedAmount: string;
  };
} {
  const payTo = normalizeEvmAddressForReceipt(accept.payTo);
  const asset = normalizeEvmAddressForReceipt(accept.asset);
  const merchantName = merchantLabel(resolved, accept);
  const network = (resolved.network ?? accept.network).trim().toLowerCase();
  const receiptId = computeReceiptId({
    network,
    resource: accept.resource,
    merchantName,
    payTo,
    asset,
    maxAmountRequired: accept.amount.trim(),
    requestHash,
    timestampBucket: tsBucket,
  });
  return {
    receiptId,
    verifyExpected: {
      expectedPayTo: payTo,
      expectedAsset: asset,
      expectedAmount: accept.amount.trim(),
    },
  };
}

/**
 * Wraps the route stack: AsyncLocalStorage, `402` → pending, x402 payment
 * header → payment-seen, response → delivery.
 *
 * Register {@link createReceiptGraphOnSettled} on x402; this middleware
 * assigns `receiptId` / `verifyExpected` **before** `next()` when `paymentAccept`
 * is configured so `onSettled` can settle inside `next()`.
 */
export function createReceiptGraphObservationMiddleware(
  resolved: ReceiptGraphProviderResolvedConfig,
  client: ReceiptGraphClient,
): MiddlewareHandler {
  return async (c, next) => {
    await enterReceiptGraphRequestContext(async () => {
      const startedAt = Date.now();
      const method = c.req.method;
      const fullUrl = c.req.url;
      const requestHash = computeRequestHash(method, fullUrl);
      const tsBucket = floorTimestampToMinuteBucket(
        Math.floor(Date.now() / 1000),
      );
      const paymentHeaderRaw = getRawPaymentHeader(c);

      if (paymentHeaderRaw) {
        const accept = paymentAcceptFromConfig(resolved);
        if (!accept) {
          await runReceiptGraphEmit(
            resolved.emitMode,
            resolved.onError,
            "payment_seen",
            async () => {
              throw new Error(
                "ReceiptGraph: x402 `payment-signature` header present but `paymentAccept` is not configured; cannot derive receiptId for paid retries (configure `paymentAccept` to match the route's standard x402 accept metadata).",
              );
            },
          );
        } else {
          const snap = receiptSnapshotFromAccept(
            resolved,
            accept,
            requestHash,
            tsBucket,
          );
          assignReceiptGraphRequestContext({
            receiptId: snap.receiptId,
            verifyExpected: snap.verifyExpected,
          });
          await runReceiptGraphEmit(
            resolved.emitMode,
            resolved.onError,
            "payment_seen",
            async () => {
              await client.postPaymentSeen(snap.receiptId, {
                source: "provider",
                paymentHeaderHash: computePaymentHeaderHash(paymentHeaderRaw),
              });
            },
            snap.receiptId,
          );
        }
      }

      await next();

      const res = c.res;
      const status = res.status;
      const latencyMs = Math.max(0, Date.now() - startedAt);

      if (status === 402) {
        const parsed = parseX402PaymentRequiredHeader(
          res.headers.get("PAYMENT-REQUIRED"),
        );
        if (!parsed) {
          await runReceiptGraphEmit(
            resolved.emitMode,
            resolved.onError,
            "pending",
            async () => {
              throw new Error(
                "ReceiptGraph: 402 response is missing a valid x402 PAYMENT-REQUIRED header",
              );
            },
          );
        } else {
          const { accept, x402Version } = parsed;
          try {
            const payTo = normalizeEvmAddressForReceipt(accept.payTo);
            const asset = normalizeEvmAddressForReceipt(accept.asset);
            const merchantName = merchantLabel(resolved, accept);
            const network = (resolved.network ?? accept.network).trim().toLowerCase();
            const receiptId = computeReceiptId({
              network,
              resource: accept.resource,
              merchantName,
              payTo,
              asset,
              maxAmountRequired: accept.amount.trim(),
              requestHash,
              timestampBucket: tsBucket,
            });
            const pendingBody: PostPendingPaymentBody = {
              source: "provider",
              receiptId,
              network,
              scheme: accept.scheme.trim(),
              resource: accept.resource.trim(),
              requestedUrl: canonicalizeHttpUrl(fullUrl),
              merchantName,
              serviceId: resolved.serviceId,
              payTo,
              asset,
              maxAmountRequired: accept.amount.trim(),
              x402Version,
              outputSchemaHash: computeOutputSchemaHash(undefined),
            };
            await runReceiptGraphEmit(
              resolved.emitMode,
              resolved.onError,
              "pending",
              async () => {
                await client.postPending(pendingBody);
              },
              receiptId,
            );
            c.header("X-Receipt-Id", receiptId);
          } catch (error) {
            await runReceiptGraphEmit(
              resolved.emitMode,
              resolved.onError,
              "pending",
              async () => {
                throw error;
              },
            );
          }
        }
      }

      if (paymentHeaderRaw && status !== 402) {
        const store = getReceiptGraphRequestStore();
        const receiptId = store?.receiptId;
        if (receiptId) {
          const respText = await res.clone().text();
          const responseBodyHash =
            respText.length > 0
              ? computeResponseBodyHash(respText)
              : undefined;
          await runReceiptGraphEmit(
            resolved.emitMode,
            resolved.onError,
            "delivery",
            async () => {
              await client.postDelivery(receiptId, {
                source: "provider",
                httpStatusCode: status,
                latencyMs,
                ...(responseBodyHash ? { responseBodyHash } : {}),
              });
            },
            receiptId,
          );
          // Rebuild the response from the already-read text so that attaching
          // the X-Receipt-Id header does not consume the original body stream
          // (c.header() would trigger Hono to create new Response(res.body, ...)
          // which conflicts with the tee created by res.clone() above).
          const headers = new Headers(res.headers);
          headers.set("X-Receipt-Id", receiptId);
          c.res = new Response(respText || null, { status: res.status, headers });
        }
      }
    });
  };
}
