import { ReceiptGraphClient } from "./receipt-graph-client.js";
import { runReceiptGraphEmit } from "./observation-hooks.js";
import {
  getReceiptGraphRequestStore,
  type ReceiptGraphRequestStore,
  type ReceiptGraphVerifyExpected,
} from "./receipt-graph-request-store.js";
import type { ReceiptGraphProviderResolvedConfig } from "./types.js";

/**
 * Trims x402 resource-server settlement `txHash` values before ReceiptGraph API calls.
 */
export function normalizeSettlementTxHash(raw: string): string {
  const t = raw.trim();
  if (!t) {
    throw new Error("settlement txHash is empty");
  }
  return t;
}

function normalizeVerifyExpected(
  expected: ReceiptGraphVerifyExpected,
): ReceiptGraphVerifyExpected {
  return {
    expectedPayTo: expected.expectedPayTo.trim().toLowerCase(),
    expectedAsset: expected.expectedAsset.trim().toLowerCase(),
    expectedAmount: expected.expectedAmount.trim(),
  };
}

async function verifySettlementAfterTxHash(
  store: ReceiptGraphRequestStore,
  client: ReceiptGraphClient,
  receiptId: string,
  txHash: string,
): Promise<void> {
  if (store.verificationAttempted) {
    return;
  }

  store.verificationAttempted = true;

  if (!store.verifyExpected) {
    throw new Error(
      "ReceiptGraph verification: verifySettlement is true but expected payment fields are missing; configure `paymentAccept` or call `assignReceiptGraphRequestContext({ verifyExpected })` before onSettled(txHash).",
    );
  }

  const expected = normalizeVerifyExpected(store.verifyExpected);
  const result = await client.postVerifySettlement({
    receiptId,
    txHash,
    expectedPayTo: expected.expectedPayTo,
    expectedAsset: expected.expectedAsset,
    expectedAmount: expected.expectedAmount,
  });
  store.verificationOutcome = result.outcome;

  if (result.outcome !== "verified") {
    throw new Error(
      `ReceiptGraph verification did not complete with verified outcome: ${result.outcome}`,
    );
  }
}

function emitSettlementOnce(
  store: ReceiptGraphRequestStore,
  resolved: ReceiptGraphProviderResolvedConfig,
  client: ReceiptGraphClient,
  txHash: string,
): Promise<void> {
  if (store.settlementEmitted) {
    return Promise.resolve();
  }

  const receiptId = store.receiptId;
  if (!receiptId) {
    return runReceiptGraphEmit(
      resolved.emitMode,
      resolved.onError,
      "settlement",
      async () => {
        throw new Error(
          "ReceiptGraph settlement: no receiptId on request store — emit pending/payment-seen before onSettled, or call assignReceiptGraphRequestContext",
        );
      },
      undefined,
    );
  }

  return runReceiptGraphEmit(
    resolved.emitMode,
    resolved.onError,
    "settlement",
    async () => {
      await client.postSettlement(receiptId, {
        source: "provider",
        txHash,
      });
      store.settlementEmitted = true;

      if (resolved.verifySettlement) {
        await verifySettlementAfterTxHash(store, client, receiptId, txHash);
      }
    },
    receiptId,
  );
}

/**
 * Service callback: call the returned function from the x402 resource-server
 * settlement hook. It must run **inside** the same async context as
 * {@link receiptGraphProvider} (AsyncLocalStorage), typically the same HTTP request.
 *
 */
export function createReceiptGraphOnSettled(
  resolved: ReceiptGraphProviderResolvedConfig,
  client: ReceiptGraphClient,
): (txHash: string) => Promise<void> {
  return async (rawTxHash: string) => {
    const store = getReceiptGraphRequestStore();
    if (!store) {
      await runReceiptGraphEmit(
        resolved.emitMode,
        resolved.onError,
        "settlement",
        async () => {
          throw new Error(
            "ReceiptGraph onSettled called outside receiptGraphProvider request context",
          );
        },
        undefined,
      );
      return;
    }

    let txHash: string;
    try {
      txHash = normalizeSettlementTxHash(rawTxHash);
    } catch (e) {
      await runReceiptGraphEmit(
        resolved.emitMode,
        resolved.onError,
        "settlement",
        async () => {
          throw e;
        },
        store.receiptId,
      );
      return;
    }

    await emitSettlementOnce(store, resolved, client, txHash);
  };
}
