import { describe, expect, it } from "vitest";

import { computeRequestHash } from "../src/hashing";
import {
  buildReceiptIdPreimage,
  computeReceiptId,
  floorTimestampToMinuteBucket,
} from "../src/receipt-id";
import { receiptIdGoldenVector } from "./fixtures/golden-vectors";

describe("floorTimestampToMinuteBucket", () => {
  it("floors to 60-second buckets", () => {
    expect(floorTimestampToMinuteBucket(1715000045)).toBe(1715000040);
    expect(floorTimestampToMinuteBucket(0)).toBe(0);
  });
});

describe("computeReceiptId", () => {
  const baseInput = {
    network: receiptIdGoldenVector.input.network,
    resource: receiptIdGoldenVector.input.resource,
    merchantName: receiptIdGoldenVector.input.merchantName,
    payTo: receiptIdGoldenVector.input.payTo,
    asset: receiptIdGoldenVector.input.asset,
    maxAmountRequired: receiptIdGoldenVector.input.maxAmountRequired,
    requestHash: computeRequestHash("GET", receiptIdGoldenVector.input.requestUrl),
    timestampBucket: receiptIdGoldenVector.input.timestampBucket,
  };

  it("matches golden preimage and receipt id", () => {
    expect(baseInput.requestHash).toBe(receiptIdGoldenVector.requestHash);
    expect(buildReceiptIdPreimage(baseInput)).toBe(receiptIdGoldenVector.preimage);
    expect(computeReceiptId(baseInput)).toBe(receiptIdGoldenVector.receiptId);
  });

  it("changes when requestHash changes (e.g. different query)", () => {
    const otherQuery = {
      ...baseInput,
      requestHash: computeRequestHash("GET", "https://example.com/api/weather?z=10&y=8"),
    };
    expect(computeReceiptId(otherQuery)).not.toBe(computeReceiptId(baseInput));
  });

  it("changes when timestamp bucket changes", () => {
    const nextBucket = { ...baseInput, timestampBucket: 1715000060 };
    expect(computeReceiptId(nextBucket)).not.toBe(computeReceiptId(baseInput));
  });
});
