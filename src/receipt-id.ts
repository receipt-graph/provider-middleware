import {
  canonicalizeHttpUrl,
  normalizeEvmAddressForReceipt,
  sha256HexUtf8,
} from "./hashing.js";

/**
 * 1-minute floor bucket in unix seconds.
 */
export function floorTimestampToMinuteBucket(unixSeconds: number): number {
  return Math.floor(unixSeconds / 60) * 60;
}

/**
 * Provider-declared `resource` from x402: HTTP(S) URLs use the same
 * canonicalization as request URLs (scheme/host lower, path trailing slash,
 * sorted query). Non-URL strings: trim + lowercase.
 */
export function normalizeResourceForReceiptId(resource: string): string {
  const t = resource.trim();
  try {
    const u = new URL(t);
    const p = u.protocol.toLowerCase();
    if (p !== "http:" && p !== "https:") {
      return t.toLowerCase();
    }
    return canonicalizeHttpUrl(t);
  } catch {
    return t.toLowerCase();
  }
}

/** Inputs after per-field normalization for the receipt id preimage. */
export type ReceiptIdPreimageInput = {
  network: string;
  resource: string;
  merchantName: string;
  payTo: string;
  asset: string;
  maxAmountRequired: string;
  /** Lowercase hex SHA-256 from {@link computeRequestHash}. */
  requestHash: string;
  /** Unix seconds, typically {@link floorTimestampToMinuteBucket}. */
  timestampBucket: number;
};

/**
 * UTF-8 preimage for the receipt id: fields joined by literal `||`.
 */
export function buildReceiptIdPreimage(input: ReceiptIdPreimageInput): string {
  const network = input.network.trim().toLowerCase();
  const resource = normalizeResourceForReceiptId(input.resource);
  const merchantName = input.merchantName.trim().toLowerCase();
  const payTo = normalizeEvmAddressForReceipt(input.payTo);
  const asset = normalizeEvmAddressForReceipt(input.asset);
  const maxAmountRequired = input.maxAmountRequired.trim();
  const requestHash = input.requestHash.trim().toLowerCase();
  const timestampBucket = String(input.timestampBucket);
  return [
    network,
    resource,
    merchantName,
    payTo,
    asset,
    maxAmountRequired,
    requestHash,
    timestampBucket,
  ].join("||");
}

/**
 * `receiptId` = SHA-256 preimage over normalized payment identity +
 * `requestHash` + `timestampBucket`.
 */
export function computeReceiptId(input: ReceiptIdPreimageInput): string {
  return sha256HexUtf8(buildReceiptIdPreimage(input));
}
