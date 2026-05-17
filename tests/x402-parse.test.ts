import { describe, expect, it } from "vitest";
import { encodePaymentRequiredHeader } from "@x402/core/http";

import { parseX402PaymentRequiredHeader } from "../src/x402-parse";

describe("parseX402PaymentRequiredHeader", () => {
  it("parses a standard x402 v2 PAYMENT-REQUIRED header", () => {
    const body: Parameters<typeof encodePaymentRequiredHeader>[0] = {
      error: "payment required",
      resource: {
        url: "https://api.example/weather",
        description: "Weather data",
        mimeType: "application/json",
        serviceName: "Acme",
      },
      accepts: [
        {
          scheme: "exact",
          network: "eip155:84532",
          payTo: "0x1111111111111111111111111111111111111111",
          maxTimeoutSeconds: 60,
          asset: "0x2222222222222222222222222222222222222222",
          amount: "1000",
          extra: {},
        },
      ],
      x402Version: 2,
    };
    const parsed = parseX402PaymentRequiredHeader(
      encodePaymentRequiredHeader(body),
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.x402Version).toBe(2);
    expect(parsed!.accept.merchantName).toBe("Acme");
    expect(parsed!.accept.resource).toBe("https://api.example/weather");
    expect(parsed!.accept.amount).toBe("1000");
  });

  it("returns null for a missing header", () => {
    expect(parseX402PaymentRequiredHeader(undefined)).toBeNull();
  });

  it("returns null for a malformed header", () => {
    expect(parseX402PaymentRequiredHeader("not-base64-json")).toBeNull();
  });

  it("returns null for v2 payloads with missing accepts[]", () => {
    expect(
      parseX402PaymentRequiredHeader(
        encodePaymentRequiredHeader({
          x402Version: 2,
          resource: {
            url: "https://api.example/weather",
          },
          accepts: [],
        } as unknown as Parameters<typeof encodePaymentRequiredHeader>[0]),
      ),
    ).toBeNull();
  });

  it("returns null for non-v2 payment-required payloads", () => {
    expect(
      parseX402PaymentRequiredHeader(
        encodePaymentRequiredHeader({
          x402Version: 1,
          resource: {
            url: "https://api.example/weather",
          },
          accepts: [
            {
              scheme: "exact",
              network: "eip155:84532",
              payTo: "0x1111111111111111111111111111111111111111",
              maxTimeoutSeconds: 60,
              asset: "0x2222222222222222222222222222222222222222",
              amount: "1000",
              extra: {},
            },
          ],
        } as unknown as Parameters<typeof encodePaymentRequiredHeader>[0]),
      ),
    ).toBeNull();
  });
});
