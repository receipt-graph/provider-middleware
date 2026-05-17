import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  assignReceiptGraphRequestContext,
  normalizeReceiptGraphBaseUrl,
  receiptGraphProvider,
  receiptGraphProviderArtifacts,
} from "../src/index";

describe("normalizeReceiptGraphBaseUrl", () => {
  it("trims and removes a single trailing slash", () => {
    expect(normalizeReceiptGraphBaseUrl(" https://api.example/ ")).toBe(
      "https://api.example",
    );
  });

  it("leaves URLs without trailing slash unchanged", () => {
    expect(normalizeReceiptGraphBaseUrl("https://api.example")).toBe(
      "https://api.example",
    );
  });
});

describe("receiptGraphProvider", () => {
  it("returns a Hono middleware that delegates to downstream handlers", async () => {
    const mw = receiptGraphProvider({
      serviceId: "test",
      merchantName: "Test",
      receiptGraphUrl: "https://rg.example",
      apiKey: "k",
    });

    const app = new Hono();
    app.use("*", mw);
    app.get("/", (c) => c.text("ok"));

    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("throws when required fields are empty", () => {
    expect(() =>
      receiptGraphProvider({
        serviceId: "",
        merchantName: "M",
        receiptGraphUrl: "https://x",
        apiKey: "k",
      }),
    ).toThrow("serviceId");

    expect(() =>
      receiptGraphProvider({
        serviceId: "s",
        merchantName: "",
        receiptGraphUrl: "https://x",
        apiKey: "k",
      }),
    ).toThrow("merchantName");

    expect(() =>
      receiptGraphProvider({
        serviceId: "s",
        merchantName: "M",
        receiptGraphUrl: "   ",
        apiKey: "k",
      }),
    ).toThrow("receiptGraphUrl");

    expect(() =>
      receiptGraphProvider({
        serviceId: "s",
        merchantName: "M",
        receiptGraphUrl: "https://x",
        apiKey: "",
      }),
    ).toThrow("apiKey");
  });

  it("defaults verifySettlement to true via resolved behavior (no throw)", () => {
    expect(() =>
      receiptGraphProvider({
        serviceId: "s",
        merchantName: "M",
        receiptGraphUrl: "https://x",
        apiKey: "k",
      }),
    ).not.toThrow();
  });
});

describe("receiptGraphProviderArtifacts (onSettled)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("onSettled runs in the same async context as middleware (x402 hook simulation)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ receiptId: "r1", status: "settled" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { middleware, onSettled } = receiptGraphProviderArtifacts({
      serviceId: "test",
      merchantName: "Test",
      receiptGraphUrl: "https://rg.example",
      apiKey: "k",
      verifySettlement: false,
    });

    const app = new Hono();
    app.use("*", middleware);
    app.get("/", async (c) => {
      assignReceiptGraphRequestContext({ receiptId: "r1" });
      await onSettled(`0x${"a".repeat(64)}`);
      return c.text("ok");
    });

    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      "https://rg.example/api/receipts/r1/settlement",
    );
  });
});
