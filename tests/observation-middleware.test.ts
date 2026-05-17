import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodePaymentRequiredHeader } from "@x402/core/http";

import { receiptGraphProviderArtifacts } from "../src/index";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const payTo = "0x1111111111111111111111111111111111111111";
const asset = "0x2222222222222222222222222222222222222222";

const acceptRow = {
  scheme: "exact",
  network: "eip155:84532",
  resource: "https://test.example/api/weather",
  payTo,
  asset,
  amount: "1000",
  merchantName: "Weather Co",
};

function paymentRequiredHeader(accepts: unknown[] = [
  {
    scheme: acceptRow.scheme,
    network: "eip155:84532",
    payTo,
    maxTimeoutSeconds: 60,
    asset,
    amount: acceptRow.amount,
    extra: {},
  },
]): string {
  return encodePaymentRequiredHeader({
    error: "Payment required",
    resource: {
      url: acceptRow.resource,
      description: "Weather data",
      mimeType: "application/json",
      serviceName: acceptRow.merchantName,
    },
    accepts,
    x402Version: 2,
  } as Parameters<typeof encodePaymentRequiredHeader>[0]);
}

describe("createReceiptGraphObservationMiddleware", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("emits pending on 402 with a valid x402 PAYMENT-REQUIRED header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ receiptId: "rid-pending", status: "pending" }, 201),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { middleware } = receiptGraphProviderArtifacts({
      serviceId: "svc",
      merchantName: "Fallback",
      receiptGraphUrl: "https://rg.example",
      apiKey: "k",
      verifySettlement: false,
    });

    const app = new Hono();
    app.use("*", middleware);
    app.get("/api/weather", () =>
      new Response(JSON.stringify({}), {
        status: 402,
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-REQUIRED": paymentRequiredHeader(),
        },
      }),
    );

    const res = await app.request("http://localhost/api/weather");
    expect(res.status).toBe(402);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      "https://rg.example/api/receipts/pending",
    );
    const pending = JSON.parse(fetchMock.mock.calls[0]![1]!.body as string);
    expect(pending.source).toBe("provider");
    expect(pending.serviceId).toBe("svc");
    expect(pending.merchantName).toBe("Weather Co");
    expect(pending.scheme).toBe("exact");
  });

  it("reports malformed x402 challenges with missing accepts[] without posting pending", async () => {
    const fetchMock = vi.fn();
    const onError = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { middleware } = receiptGraphProviderArtifacts({
      serviceId: "svc",
      merchantName: "Fallback",
      receiptGraphUrl: "https://rg.example",
      apiKey: "k",
      verifySettlement: false,
      onError,
    });

    const app = new Hono();
    app.use("*", middleware);
    app.get("/api/weather", () =>
      new Response(JSON.stringify({}), {
        status: 402,
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-REQUIRED": paymentRequiredHeader([]),
        },
      }),
    );

    const res = await app.request("http://localhost/api/weather");
    expect(res.status).toBe(402);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "pending",
        error: expect.objectContaining({
          message: expect.stringContaining("PAYMENT-REQUIRED"),
        }),
      }),
    );
  });

  it("paid path: payment_seen, settlement fires once, verification, delivery in order", async () => {
    const urls: string[] = [];
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      urls.push(url);
      if (url.includes("/payment-seen")) {
        return jsonResponse({ receiptId: "r1", status: "payment_seen" });
      }
      if (url.includes("/settlement")) {
        return jsonResponse({ receiptId: "r1", status: "settled" });
      }
      if (url.includes("/verify-settlement")) {
        return jsonResponse({ outcome: "verified", proof: {} });
      }
      if (url.includes("/delivery")) {
        return jsonResponse({ receiptId: "r1", status: "delivered" });
      }
      return jsonResponse({}, 500);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { middleware, onSettled } = receiptGraphProviderArtifacts({
      serviceId: "svc",
      merchantName: "Weather Co",
      receiptGraphUrl: "https://rg.example",
      apiKey: "k",
      verifySettlement: true,
      paymentAccept: {
        scheme: "exact",
        network: "eip155:84532",
        resource: "https://test.example/api/weather",
        payTo,
        asset,
        amount: "1000",
        x402Version: 2,
        merchantName: "Weather Co",
      },
    });

    const app = new Hono();
    app.use("*", middleware);
    app.use("*", async (c, next) => {
      if (c.req.header("payment-signature")) {
        await onSettled(`0x${"a".repeat(64)}`);
        await onSettled(`0x${"a".repeat(64)}`);
      }
      await next();
    });
    app.get("/api/weather", (c) => c.json({ temp: 21 }));

    const res = await app.request("http://localhost/api/weather", {
      headers: { "payment-signature": "dummy-header" },
    });
    expect(res.status).toBe(200);

    expect(urls).toHaveLength(4);
    expect(urls[0]).toContain("/payment-seen");
    expect(urls[1]).toContain("/settlement");
    expect(urls[2]).toContain("/verify-settlement");
    expect(urls[3]).toContain("/delivery");
    expect(urls.filter((url) => url.includes("/settlement"))).toHaveLength(1);
    const idFromPaymentSeen = urls[0]!.match(
      /\/api\/receipts\/([^/]+)\/payment-seen/,
    )?.[1];
    expect(idFromPaymentSeen).toBeDefined();
    expect(urls[1]).toContain(`/api/receipts/${idFromPaymentSeen}/settlement`);
    expect(urls[3]).toContain(`/api/receipts/${idFromPaymentSeen}/delivery`);
  });

  it("emits delivery for a paid non-2xx handler response", async () => {
    const urls: string[] = [];
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      urls.push(url);
      if (url.includes("/payment-seen")) {
        return jsonResponse({ receiptId: "r1", status: "payment_seen" });
      }
      if (url.includes("/delivery")) {
        return jsonResponse({ receiptId: "r1", status: "delivery_failed" });
      }
      return jsonResponse({}, 500);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { middleware } = receiptGraphProviderArtifacts({
      serviceId: "svc",
      merchantName: "Weather Co",
      receiptGraphUrl: "https://rg.example",
      apiKey: "k",
      verifySettlement: false,
      paymentAccept: {
        scheme: "exact",
        network: "eip155:84532",
        resource: "https://test.example/api/weather",
        payTo,
        asset,
        amount: "1000",
        x402Version: 2,
        merchantName: "Weather Co",
      },
    });

    const app = new Hono();
    app.use("*", middleware);
    app.get("/api/weather", (c) => c.json({ error: "backend failed" }, 503));

    const res = await app.request("http://localhost/api/weather", {
      headers: { "payment-signature": "dummy-header" },
    });
    expect(res.status).toBe(503);

    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("/payment-seen");
    expect(urls[1]).toContain("/delivery");

    const deliveryBody = JSON.parse(fetchMock.mock.calls[1]![1]!.body as string) as {
      source: string;
      httpStatusCode: number;
      latencyMs: number;
      responseBodyHash?: string;
    };
    expect(deliveryBody.source).toBe("provider");
    expect(deliveryBody.httpStatusCode).toBe(503);
    expect(deliveryBody.latencyMs).toEqual(expect.any(Number));
    expect(deliveryBody.responseBodyHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
