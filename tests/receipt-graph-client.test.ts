import { describe, expect, it, vi } from "vitest";

import {
  ReceiptGraphClient,
  ReceiptGraphHttpError,
} from "../src/receipt-graph-client";
import type { PostPendingPaymentBody } from "../src/receipt-graph-types";

function jsonResponse(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const minimalPending: PostPendingPaymentBody = {
  source: "provider",
  receiptId: "a".repeat(64),
  network: "eip155:84532",
  scheme: "exact",
  resource: "https://example.com/r",
  requestedUrl: "https://example.com/r",
  merchantName: "m",
  payTo: "0x1111111111111111111111111111111111111111",
  asset: "0x2222222222222222222222222222222222222222",
  maxAmountRequired: "1",
  x402Version: 2,
};

describe("ReceiptGraphClient", () => {
  it("POST /api/receipts/pending uses Bearer auth and JSON body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ receiptId: minimalPending.receiptId, status: "pending" }, 201),
    );
    const client = new ReceiptGraphClient({
      baseUrl: "https://rg.example/",
      apiKey: "tok",
      fetchImpl: fetchMock,
    });

    const row = await client.postPending(minimalPending);
    expect(row.receiptId).toBe(minimalPending.receiptId);
    expect(row.status).toBe("pending");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://rg.example/api/receipts/pending");
    expect(init).toMatchObject({
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer tok",
      },
    });
    expect(JSON.parse(init!.body as string)).toEqual(minimalPending);
  });

  it("POST payment-seen, settlement, delivery hit expected paths", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith("/payment-seen")) {
        return Promise.resolve(jsonResponse({ receiptId: "rid", status: "payment_seen" }, 200));
      }
      if (url.endsWith("/settlement")) {
        return Promise.resolve(jsonResponse({ receiptId: "rid", status: "settled" }, 200));
      }
      if (url.endsWith("/delivery")) {
        return Promise.resolve(jsonResponse({ receiptId: "rid", status: "delivered" }, 200));
      }
      return Promise.resolve(jsonResponse({}, 500));
    });

    const client = new ReceiptGraphClient({
      baseUrl: "http://localhost:9",
      apiKey: "k",
      fetchImpl: fetchMock,
    });

    await client.postPaymentSeen("rid-1", {
      source: "provider",
      paymentHeaderHash: "h".repeat(64),
    });
    await client.postSettlement("rid-1", {
      source: "provider",
      txHash: "0x" + "a".repeat(64),
    });
    await client.postDelivery("rid-1", {
      source: "provider",
      httpStatusCode: 200,
      latencyMs: 12,
      responseBodyHash: "r".repeat(64),
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const expected = [
      {
        url: "http://localhost:9/api/receipts/rid-1/payment-seen",
        body: { source: "provider", paymentHeaderHash: "h".repeat(64) },
      },
      {
        url: "http://localhost:9/api/receipts/rid-1/settlement",
        body: { source: "provider", txHash: "0x" + "a".repeat(64) },
      },
      {
        url: "http://localhost:9/api/receipts/rid-1/delivery",
        body: {
          source: "provider",
          httpStatusCode: 200,
          latencyMs: 12,
          responseBodyHash: "r".repeat(64),
        },
      },
    ];

    for (const [index, item] of expected.entries()) {
      const [url, init] = fetchMock.mock.calls[index]!;
      expect(url).toBe(item.url);
      expect(init).toMatchObject({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer k",
        },
      });
      expect(JSON.parse(init!.body as string)).toEqual(item.body);
    }
  });

  it("POST /api/verify-settlement forwards body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ outcome: "verified", proof: { txHash: "0xabc" } }, 200),
    );
    const client = new ReceiptGraphClient({
      baseUrl: "http://h",
      apiKey: "k",
      fetchImpl: fetchMock,
    });
    const out = await client.postVerifySettlement({
      receiptId: "r1",
      txHash: "0x" + "b".repeat(64),
      expectedPayTo: "0x1111111111111111111111111111111111111111",
      expectedAsset: "0x2222222222222222222222222222222222222222",
      expectedAmount: "99",
    });
    expect(out.outcome).toBe("verified");
    expect(out.proof?.txHash).toBe("0xabc");
    expect(fetchMock.mock.calls[0]![0]).toBe("http://h/api/verify-settlement");
  });

  it("409 invokes onDebug with currentStatus and throws ReceiptGraphHttpError", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        { error: "invalid transition", currentStatus: "settled" },
        409,
      ),
    );
    const onDebug = vi.fn();
    const client = new ReceiptGraphClient({
      baseUrl: "http://h",
      apiKey: "k",
      fetchImpl: fetchMock,
      onDebug,
    });

    await expect(
      client.postPaymentSeen("x", { source: "provider", paymentHeaderHash: "p".repeat(64) }),
    ).rejects.toMatchObject({
      name: "ReceiptGraphHttpError",
      status: 409,
      currentStatus: "settled",
    });

    expect(onDebug).toHaveBeenCalledWith("receipt_graph_409", {
      path: "/api/receipts/x/payment-seen",
      currentStatus: "settled",
      body: { error: "invalid transition", currentStatus: "settled" },
    });
  });

  it("retries postPending only on fetch network failure, not on 409", async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockRejectedValueOnce(new TypeError("failed to fetch"))
      .mockRejectedValueOnce(new TypeError("failed to fetch"))
      .mockResolvedValue(
        jsonResponse({ receiptId: minimalPending.receiptId, status: "pending" }, 201),
      );

    const client = new ReceiptGraphClient({
      baseUrl: "http://h",
      apiKey: "k",
      fetchImpl: fetchMock,
      pendingNetworkRetries: 2,
      pendingRetryBaseDelayMs: 0,
    });

    await client.postPending(minimalPending);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("postPending does not retry on 409", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ error: "receiptId already exists", currentStatus: "delivered" }, 409),
    );
    const client = new ReceiptGraphClient({
      baseUrl: "http://h",
      apiKey: "k",
      fetchImpl: fetchMock,
      pendingNetworkRetries: 3,
    });
    await expect(client.postPending(minimalPending)).rejects.toBeInstanceOf(
      ReceiptGraphHttpError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("throws when apiKey is blank", () => {
    expect(
      () =>
        new ReceiptGraphClient({
          baseUrl: "http://h",
          apiKey: "   ",
        }),
    ).toThrow("apiKey is required");
  });
});
