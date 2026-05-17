import { createHash } from "node:crypto";

import { keccak_256 } from "@noble/hashes/sha3";

/** EIP-55 address validation (no chain id). */
const evmAddressRegex = /^0x[a-fA-F0-9]{40}$/;

function checksumEvmAddress(address0x: string): string {
  const hexLower = address0x.slice(2).toLowerCase();
  const hash = keccak_256(new TextEncoder().encode(hexLower));
  const chars = hexLower.split("");
  for (let i = 0; i < 40; i += 2) {
    const b = hash[i >> 1]!;
    const hi = chars[i];
    const lo = chars[i + 1];
    if ((b >> 4) >= 8 && hi !== undefined) chars[i] = hi.toUpperCase();
    if ((b & 0x0f) >= 8 && lo !== undefined) chars[i + 1] = lo.toUpperCase();
  }
  return `0x${chars.join("")}`;
}

function isEvmAddressStrict(address: string): boolean {
  if (!evmAddressRegex.test(address)) return false;
  if (address.toLowerCase() === address) return true;
  return checksumEvmAddress(address) === address;
}

function getEvmChecksumAddress(address: string): string {
  if (!evmAddressRegex.test(address)) {
    throw new TypeError(`Invalid address: ${address}`);
  }
  return checksumEvmAddress(`0x${address.slice(2).toLowerCase()}`);
}

/**
 * SHA-256 over UTF-8 bytes, lowercase hex (64 chars). Used for `requestHash`,
 * optional schema/metadata hashes, and string payloads.
 */
export function sha256HexUtf8(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/**
 * SHA-256 over raw bytes, lowercase hex (64 chars). Used for request/response
 * bodies when the caller has binary or a specific byte representation.
 */
export function sha256HexBytes(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Canonical JSON for hashing: object keys sorted recursively; arrays keep
 * element order. Matches common "stable stringify" behavior for optional
 * schema-like metadata.
 */
export function stableJsonForHash(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableJsonForHash(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJsonForHash(obj[k])}`).join(",")}}`;
}

/**
 * Hashes optional provider-declared schema metadata. Current x402 v2
 * `PAYMENT-REQUIRED` does not require this field, so missing values hash as
 * the empty string for backward-compatible ReceiptGraph rows.
 */
export function computeOutputSchemaHash(outputSchema: unknown): string {
  if (outputSchema === undefined || outputSchema === null) {
    return sha256HexUtf8("");
  }
  const payload =
    typeof outputSchema === "string"
      ? outputSchema
      : stableJsonForHash(outputSchema);
  return sha256HexUtf8(payload);
}

/**
 * Sort query parameter **names** alphabetically; preserve each name's
 * value order from the original string (via `URLSearchParams` insertion order
 * per name).
 */
export function formatSortedQueryParams(searchParams: URLSearchParams): string {
  const keys = [...new Set([...searchParams.keys()])].sort((a, b) =>
    a.localeCompare(b),
  );
  const parts: string[] = [];
  for (const key of keys) {
    for (const value of searchParams.getAll(key)) {
      parts.push(
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
      );
    }
  }
  return parts.join("&");
}

/**
 * Lowercase scheme and host, strip trailing slash from path (except bare `/`),
 * return origin+path without `?…` and the sorted query string separately.
 *
 * `requestHash` preimage is `method + normalizedUrl + sortedQueryParams`
 * (three UTF-8 segments concatenated with no extra delimiters).
 */
export function splitNormalizedRequestUrl(fullUrl: string): {
  normalizedUrl: string;
  sortedQueryParams: string;
} {
  const u = new URL(fullUrl);
  const protocol = u.protocol.toLowerCase();
  const host = u.host.toLowerCase();
  let pathname = u.pathname;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.slice(0, -1);
  }
  const normalizedUrl = `${protocol}//${host}${pathname}`;
  const sortedQueryParams = formatSortedQueryParams(u.searchParams);
  return { normalizedUrl, sortedQueryParams };
}

/**
 * Full HTTP(S) URL with sorted query (for `resource` hashing on receipt id).
 */
export function canonicalizeHttpUrl(fullUrl: string): string {
  const { normalizedUrl, sortedQueryParams } = splitNormalizedRequestUrl(fullUrl);
  return sortedQueryParams.length > 0
    ? `${normalizedUrl}?${sortedQueryParams}`
    : normalizedUrl;
}

/**
 * `SHA-256(method + normalizedUrl + sortedQueryParams)`.
 * `method` is trimmed and uppercased; `fullUrl` is the client-requested absolute URL.
 */
export function computeRequestHash(method: string, fullUrl: string): string {
  const m = method.trim().toUpperCase();
  const { normalizedUrl, sortedQueryParams } = splitNormalizedRequestUrl(fullUrl);
  return sha256HexUtf8(m + normalizedUrl + sortedQueryParams);
}

/**
 * `SHA-256` of raw body bytes (UTF-8 when given a string).
 */
export function computeRequestBodyHash(body: string | Uint8Array): string {
  if (typeof body === "string") {
    return sha256HexUtf8(body);
  }
  return sha256HexBytes(body);
}

/**
 * Hash the raw response bytes. JSON objects are stable-stringified
 * before UTF-8 encoding so hashes are deterministic across key order.
 */
export function computeResponseBodyHash(body: string | Uint8Array | object): string {
  if (typeof body === "string") {
    return sha256HexUtf8(body);
  }
  if (body instanceof Uint8Array) {
    return sha256HexBytes(body);
  }
  return sha256HexUtf8(stableJsonForHash(body));
}

/**
 * `SHA-256` of the raw x402 `payment-signature` header value as a UTF-8 string
 * (header lookup may be case-insensitive; hash the value bytes).
 */
export function computePaymentHeaderHash(headerValue: string): string {
  return sha256HexUtf8(headerValue);
}

/**
 * EVM address for receipt preimage: valid hex addresses are checksummed (EIP-55)
 * then lowercased. Invalid input throws.
 */
export function normalizeEvmAddressForReceipt(addr: string): string {
  const t = addr.trim();
  if (!isEvmAddressStrict(t)) {
    throw new TypeError(`normalizeEvmAddressForReceipt: not a valid address: ${addr}`);
  }
  return getEvmChecksumAddress(t).toLowerCase();
}
