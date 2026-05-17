import { describe, expect, it, vi } from "vitest";

import { ReceiptGraphClient } from "../src/receipt-graph-client";
import {
  assignReceiptGraphRequestContext,
  runWithReceiptGraphRequestStore,
} from "../src/receipt-graph-request-store";
import {
  createReceiptGraphOnSettled,
  normalizeSettlementTxHash,
} from "../src/settlement-callback";
import type { ReceiptGraphProviderResolvedConfig } from "../src/types";

const baseResolved = (): ReceiptGraphProviderResolvedConfig => ({
  serviceId: "svc",
  merchantName: "M",
  receiptGraphUrl: "https://rg.example",
  apiKey: "secret",
  verifySettlement: false,
  emitMode: "best_effort",
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("normalizeSettlementTxHash", () => {
  it("trims whitespace", () => {
    expect(normalizeSettlementTxHash(`  0x${"b".repeat(64)}  `)).toBe(
      `0x${"b".repeat(64)}`,
    );
  });

  it("throws on empty after trim", () => {
    expect(() => normalizeSettlementTxHash("   ")).toThrow("empty");
  });
});

describe("createReceiptGraphOnSettled", () => {
  it("posts settlement when receiptId is on the request store", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ receiptId: "rid", status: "settled" }),
    );
    const client = new ReceiptGraphClient({
      baseUrl: "https://rg.example",
      apiKey: "k",
      fetchImpl: fetchMock,
    });
    const onSettled = createReceiptGraphOnSettled(baseResolved(), client);
    const tx = `0x${"a".repeat(64)}`;

    await runWithReceiptGraphRequestStore({ receiptId: "rid" }, async () => {
      await onSettled(tx);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe(
      "https://rg.example/api/receipts/rid/settlement",
    );
    const body = JSON.parse(fetchMock.mock.calls[0]![1]!.body as string);
    expect(body).toEqual({ source: "provider", txHash: tx });
  });

  it("is idempotent for duplicate onSettled in the same request", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ receiptId: "rid", status: "settled" }),
    );
    const client = new ReceiptGraphClient({
      baseUrl: "https://rg.example",
      apiKey: "k",
      fetchImpl: fetchMock,
    });
    const onSettled = createReceiptGraphOnSettled(baseResolved(), client);
    const tx = `0x${"c".repeat(64)}`;

    await runWithReceiptGraphRequestStore({ receiptId: "rid" }, async () => {
      await onSettled(tx);
      await onSettled(tx);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("calls verify-settlement when verifySettlement and verifyExpected are set", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/settlement")) {
        return jsonResponse({ receiptId: "rid", status: "settled" });
      }
      if (url.endsWith("/verify-settlement")) {
        return jsonResponse({ outcome: "verified", proof: {} });
      }
      return jsonResponse({}, 404);
    });
    const client = new ReceiptGraphClient({
      baseUrl: "https://rg.example",
      apiKey: "k",
      fetchImpl: fetchMock,
    });
    const resolved = { ...baseResolved(), verifySettlement: true };
    const onSettled = createReceiptGraphOnSettled(resolved, client);
    const tx = `0x${"d".repeat(64)}`;

    await runWithReceiptGraphRequestStore(
      {
        receiptId: "rid",
        verifyExpected: {
          expectedPayTo: `0x${"A".repeat(40)}`,
          expectedAsset: `0x${"B".repeat(40)}`,
          expectedAmount: " 1000 ",
        },
      },
      async () => {
        await onSettled(tx);
      },
    );

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "https://rg.example/api/receipts/rid/settlement",
      "https://rg.example/api/verify-settlement",
    ]);
    const verifyBody = JSON.parse(fetchMock.mock.calls[1]![1]!.body as string);
    expect(verifyBody).toEqual({
      receiptId: "rid",
      txHash: tx,
      expectedPayTo: `0x${"a".repeat(40)}`,
      expectedAsset: `0x${"b".repeat(40)}`,
      expectedAmount: "1000",
    });
  });

  it("reports missing verifyExpected when verification is enabled after settlement", async () => {
    const onError = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ receiptId: "rid", status: "settled" }),
    );
    const client = new ReceiptGraphClient({
      baseUrl: "https://rg.example",
      apiKey: "k",
      fetchImpl: fetchMock,
    });
    const onSettled = createReceiptGraphOnSettled(
      { ...baseResolved(), verifySettlement: true, onError },
      client,
    );
    const tx = `0x${"1".repeat(64)}`;

    await runWithReceiptGraphRequestStore({ receiptId: "rid" }, async () => {
      await onSettled(tx);
      await onSettled(tx);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe(
      "https://rg.example/api/receipts/rid/settlement",
    );
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "settlement",
        receiptId: "rid",
        error: expect.objectContaining({
          message: expect.stringContaining("expected payment fields are missing"),
        }),
      }),
    );
  });

  it("reports non-verified verification outcomes without resending settlement", async () => {
    const onError = vi.fn();
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/settlement")) {
        return jsonResponse({ receiptId: "rid", status: "settled" });
      }
      if (url.endsWith("/verify-settlement")) {
        return jsonResponse({ outcome: "not_indexed_yet" });
      }
      return jsonResponse({}, 404);
    });
    const client = new ReceiptGraphClient({
      baseUrl: "https://rg.example",
      apiKey: "k",
      fetchImpl: fetchMock,
    });
    const onSettled = createReceiptGraphOnSettled(
      { ...baseResolved(), verifySettlement: true, onError },
      client,
    );
    const tx = `0x${"2".repeat(64)}`;

    await runWithReceiptGraphRequestStore(
      {
        receiptId: "rid",
        verifyExpected: {
          expectedPayTo: `0x${"1".repeat(40)}`,
          expectedAsset: `0x${"2".repeat(40)}`,
          expectedAmount: "1000",
        },
      },
      async () => {
        await onSettled(tx);
        await onSettled(tx);
      },
    );

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "https://rg.example/api/receipts/rid/settlement",
      "https://rg.example/api/verify-settlement",
    ]);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "settlement",
        receiptId: "rid",
        error: expect.objectContaining({
          message: expect.stringContaining("not_indexed_yet"),
        }),
      }),
    );
  });

  it("invokes onError when outside request context (best_effort)", async () => {
    const onError = vi.fn();
    const fetchMock = vi.fn();
    const client = new ReceiptGraphClient({
      baseUrl: "https://rg.example",
      apiKey: "k",
      fetchImpl: fetchMock,
    });
    const onSettled = createReceiptGraphOnSettled(
      { ...baseResolved(), onError },
      client,
    );

    await onSettled(`0x${"e".repeat(64)}`);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "settlement",
        receiptId: undefined,
      }),
    );
  });

  it("assignReceiptGraphRequestContext works inside runWithReceiptGraphRequestStore", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ receiptId: "rid", status: "settled" }),
    );
    const client = new ReceiptGraphClient({
      baseUrl: "https://rg.example",
      apiKey: "k",
      fetchImpl: fetchMock,
    });
    const onSettled = createReceiptGraphOnSettled(baseResolved(), client);

    await runWithReceiptGraphRequestStore({}, async () => {
      assignReceiptGraphRequestContext({ receiptId: "rid" });
      await onSettled(`0x${"f".repeat(64)}`);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
