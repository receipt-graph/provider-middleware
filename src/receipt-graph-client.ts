import type {
  PostDeliveryBody,
  PostPaymentSeenBody,
  PostPendingPaymentBody,
  PostSettlementBody,
  PostVerifySettlementBody,
  ReceiptGraphReceipt,
  VerifySettlementResponse,
} from "./receipt-graph-types.js";

function stripTrailingSlash(url: string): string {
  const t = url.trim();
  return t.endsWith("/") ? t.slice(0, -1) : t;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isNetworkFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  return false;
}

export class ReceiptGraphHttpError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly currentStatus?: string;

  constructor(status: number, body: unknown) {
    let message = `ReceiptGraph HTTP ${status}`;
    let currentStatus: string | undefined;
    if (typeof body === "object" && body !== null) {
      const o = body as Record<string, unknown>;
      if (typeof o.error === "string") message = o.error;
      if (typeof o.currentStatus === "string") currentStatus = o.currentStatus;
    }
    super(message);
    this.name = "ReceiptGraphHttpError";
    this.status = status;
    this.body = body;
    this.currentStatus = currentStatus;
  }
}

export type ReceiptGraphClientOptions = {
  /** ReceiptGraph API base URL (no trailing slash). */
  baseUrl: string;
  /** Sent as `Authorization: Bearer <apiKey>`. */
  apiKey: string;
  /** Injected fetch (tests); defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
  /**
   * Extra attempts after the first try when `fetch` rejects for `POST
   * /api/receipts/pending` only (idempotent create). Default `2` retries
   * (3 tries total). Not used on HTTP 409 or other response errors.
   */
  pendingNetworkRetries?: number;
  /** Base delay in ms before first pending retry; exponential backoff. Default `150`. */
  pendingRetryBaseDelayMs?: number;
  /**
   * Optional debug hook — e.g. log `currentStatus` on **409** responses for
   * state-machine conflicts (plan checklist 4).
   */
  onDebug?: (message: string, meta?: Record<string, unknown>) => void;
};

/**
 * Typed `fetch` client for ReceiptGraph lifecycle endpoints.
 *
 * Authentication: **`Authorization: Bearer <apiKey>`** (documented in `api/.env.example`).
 */
export class ReceiptGraphClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly pendingNetworkRetries: number;
  private readonly pendingRetryBaseDelayMs: number;
  private readonly onDebug?: ReceiptGraphClientOptions["onDebug"];

  constructor(options: ReceiptGraphClientOptions) {
    if (!options.apiKey.trim()) {
      throw new Error("ReceiptGraphClient: apiKey is required");
    }
    this.baseUrl = stripTrailingSlash(options.baseUrl);
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.pendingNetworkRetries = options.pendingNetworkRetries ?? 2;
    this.pendingRetryBaseDelayMs = options.pendingRetryBaseDelayMs ?? 150;
    this.onDebug = options.onDebug;
  }

  async postPending(body: PostPendingPaymentBody): Promise<ReceiptGraphReceipt> {
    const maxAttempts = this.pendingNetworkRetries + 1;
    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await this.postJson<ReceiptGraphReceipt>(
          "/api/receipts/pending",
          body,
          [201],
        );
      } catch (e) {
        if (e instanceof ReceiptGraphHttpError) {
          throw e;
        }
        lastError = e;
        if (!isNetworkFailure(e) || attempt >= maxAttempts - 1) {
          throw e;
        }
        const delay =
          this.pendingRetryBaseDelayMs * 2 ** attempt;
        await sleep(delay);
      }
    }
    throw lastError;
  }

  postPaymentSeen(
    receiptId: string,
    body: PostPaymentSeenBody,
  ): Promise<ReceiptGraphReceipt> {
    return this.postJson<ReceiptGraphReceipt>(
      `/api/receipts/${encodeURIComponent(receiptId)}/payment-seen`,
      body,
      [200],
    );
  }

  postSettlement(
    receiptId: string,
    body: PostSettlementBody,
  ): Promise<ReceiptGraphReceipt> {
    return this.postJson<ReceiptGraphReceipt>(
      `/api/receipts/${encodeURIComponent(receiptId)}/settlement`,
      body,
      [200],
    );
  }

  postDelivery(
    receiptId: string,
    body: PostDeliveryBody,
  ): Promise<ReceiptGraphReceipt> {
    return this.postJson<ReceiptGraphReceipt>(
      `/api/receipts/${encodeURIComponent(receiptId)}/delivery`,
      body,
      [200],
    );
  }

  postVerifySettlement(
    body: PostVerifySettlementBody,
  ): Promise<VerifySettlementResponse> {
    return this.postJson<VerifySettlementResponse>(
      "/api/verify-settlement",
      body,
      [200],
    );
  }

  private async postJson<T>(
    path: string,
    body: unknown,
    okStatuses: readonly number[],
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    const text = await res.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        parsed = { raw: text };
      }
    }

    if (!okStatuses.includes(res.status)) {
      if (res.status === 409 && typeof parsed === "object" && parsed !== null) {
        const cs = (parsed as Record<string, unknown>).currentStatus;
        this.onDebug?.("receipt_graph_409", {
          path,
          currentStatus: typeof cs === "string" ? cs : undefined,
          body: parsed,
        });
      }
      throw new ReceiptGraphHttpError(res.status, parsed);
    }

    return parsed as T;
  }
}
