import { decodePaymentRequiredHeader } from "@x402/core/http";
import { parsePaymentRequired } from "@x402/core/schemas";

export type ParsedX402AcceptRow = {
  scheme: string;
  network: string;
  resource: string;
  payTo: string;
  asset: string;
  amount: string;
  merchantName?: string;
};

export type ParsedX402PaymentRequired = {
  x402Version: number;
  accept: ParsedX402AcceptRow;
};

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function pickAccept(paymentRequired: unknown): ParsedX402AcceptRow | null {
  const parsed = parsePaymentRequired(paymentRequired);
  if (!parsed.success) return null;

  const payment = parsed.data;
  if (payment.x402Version !== 2) return null;

  const row = payment.accepts[0];
  if (!row) return null;
  const resource = payment.resource.url;

  if (
    !isNonEmptyString(resource) ||
    !isNonEmptyString(row.scheme) ||
    !isNonEmptyString(row.network) ||
    !isNonEmptyString(row.payTo) ||
    !isNonEmptyString(row.asset) ||
    !isNonEmptyString(row.amount)
  ) {
    return null;
  }

  return {
    scheme: row.scheme.trim(),
    network: row.network.trim(),
    resource: resource.trim(),
    payTo: row.payTo.trim(),
    asset: row.asset.trim(),
    amount: row.amount.trim(),
    merchantName: payment.resource.serviceName?.trim(),
  };
}

/**
 * Decodes the standard x402 `PAYMENT-REQUIRED` response header using
 * `@x402/core/http`, then validates it with `@x402/core/schemas`.
 *
 * This is ReceiptGraph observation mapping only; it does not implement x402
 * payment verification or settlement. Returns `null` when the header is
 * missing, malformed, or not the current x402 v2 shape.
 */
export function parseX402PaymentRequiredHeader(
  headerValue: string | null | undefined,
): ParsedX402PaymentRequired | null {
  if (!isNonEmptyString(headerValue)) return null;

  let decoded: unknown;
  try {
    decoded = decodePaymentRequiredHeader(headerValue.trim());
  } catch {
    return null;
  }

  const parsed = parsePaymentRequired(decoded);
  if (!parsed.success || parsed.data.x402Version !== 2) return null;

  const accept = pickAccept(parsed.data);
  if (!accept) return null;
  return { x402Version: parsed.data.x402Version, accept };
}
