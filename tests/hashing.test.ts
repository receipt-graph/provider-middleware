import { describe, expect, it } from "vitest";

import {
  computeOutputSchemaHash,
  computePaymentHeaderHash,
  computeRequestHash,
  computeResponseBodyHash,
  normalizeEvmAddressForReceipt,
  splitNormalizedRequestUrl,
  stableJsonForHash,
} from "../src/hashing";
import {
  outputSchemaHashGoldenVector,
  paymentHeaderHashGoldenVector,
  requestHashGoldenVector,
} from "./fixtures/golden-vectors";

describe("computeRequestHash", () => {
  it("matches golden vector (scheme/host lower, path slash trim, sorted query)", () => {
    expect(splitNormalizedRequestUrl(requestHashGoldenVector.url)).toEqual({
      normalizedUrl: requestHashGoldenVector.normalizedUrl,
      sortedQueryParams: requestHashGoldenVector.sortedQueryParams,
    });
    expect(
      computeRequestHash(requestHashGoldenVector.method, requestHashGoldenVector.url),
    ).toBe(
      requestHashGoldenVector.hash,
    );
  });

  it("changes when a query parameter changes", () => {
    const base = "https://example.com/api/weather";
    const a = computeRequestHash("GET", `${base}?y=8&z=9`);
    const b = computeRequestHash("GET", `${base}?y=8&z=10`);
    expect(a).not.toBe(b);
    expect(a).toHaveLength(64);
    expect(b).toHaveLength(64);
  });

  it("normalizes method to uppercase trim", () => {
    const url = "https://example.com/p";
    expect(computeRequestHash("  get  ", url)).toBe(computeRequestHash("GET", url));
  });
});

describe("normalizeEvmAddressForReceipt", () => {
  it("lowercases valid addresses", () => {
    expect(normalizeEvmAddressForReceipt("0x0fF5393387ad2f9f691FD6Fd28e07E3969e27e63")).toBe(
      "0x0ff5393387ad2f9f691fd6fd28e07e3969e27e63",
    );
  });

  it("throws on invalid address", () => {
    expect(() => normalizeEvmAddressForReceipt("not-an-address")).toThrow(
      "not a valid address",
    );
  });
});

describe("stableJsonForHash / computeOutputSchemaHash", () => {
  it("is stable under key reorder for objects", () => {
    const a = stableJsonForHash(outputSchemaHashGoldenVector.schema);
    const b = stableJsonForHash({ a: 2, z: 1 });
    expect(a).toBe(outputSchemaHashGoldenVector.stableJson);
    expect(a).toBe(b);
    expect(computeOutputSchemaHash(outputSchemaHashGoldenVector.schema)).toBe(
      outputSchemaHashGoldenVector.hash,
    );
  });
});

describe("computePaymentHeaderHash", () => {
  it("matches golden UTF-8 payload hash", () => {
    expect(computePaymentHeaderHash(paymentHeaderHashGoldenVector.headerValue)).toBe(
      paymentHeaderHashGoldenVector.hash,
    );
  });
});

describe("computeResponseBodyHash", () => {
  it("is stable under key reorder for JSON objects", () => {
    expect(computeResponseBodyHash({ a: 2, z: 1 })).toBe(
      computeResponseBodyHash({ z: 1, a: 2 }),
    );
  });
});
