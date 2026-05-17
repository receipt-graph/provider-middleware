/**
 * Public configuration and callback types for ReceiptGraph provider middleware.
 */

/**
 * Labels each observation / emit step for logging and {@link ReceiptGraphProviderConfig.onError}.
 * See `OBSERVATION_HOOK_SPECS` in `./observation-hooks.ts` for HTTP and event mapping.
 */
export type ObservationHookPhase =
  | "request_start"
  | "pending"
  | "payment_seen"
  | "settlement"
  | "delivery";

/**
 * How ReceiptGraph HTTP failures interact with the paid route.
 *
 * - `best_effort` (default): emit failures are logged via `onError` and do not abort payment.
 * - `strict`: the same error is rethrown after `onError` (for demos/tests that must fail closed).
 */
export type ReceiptGraphEmitMode = "best_effort" | "strict";

/**
 * Context passed to {@link ReceiptGraphProviderConfig.onError} when an emit or
 * observation step fails. Implementations should log; they must not throw if
 * the paid route should still complete (best-effort default).
 */
export type ReceiptGraphProviderOnErrorContext = {
  /** Which observation step failed. */
  phase: ObservationHookPhase;
  /** The underlying failure. */
  error: unknown;
  /** Present when a receipt row was already created or inferred. */
  receiptId?: string;
};

/**
 * Single x402 v2 accept metadata for routes that use
 * {@link ReceiptGraphProviderConfig.paymentAccept}. `amount` is the x402
 * atomic token amount; ReceiptGraph stores it as `maxAmountRequired`.
 */
export type ReceiptGraphPaymentAcceptConfig = {
  scheme: string;
  network: string;
  resource: string;
  payTo: string;
  asset: string;
  amount: string;
  x402Version: number;
  /** When set, included in `receiptId` preimage; otherwise {@link ReceiptGraphProviderConfig.merchantName}. */
  merchantName?: string;
};

/**
 * Required and optional fields for `receiptGraphProvider(...)`.
 *
 * All keys are documented here; the package re-exports this type from the
 * public entry so consumers get autocomplete and strict checking.
 */
export type ReceiptGraphProviderConfig = {
  /**
   * Stable slug for service registration and analytics (may map to
   * `Service.serviceId` in ReceiptGraph).
   */
  serviceId: string;

  /**
   * Display default for merchant identity. For standard x402 v2 challenges,
   * the middleware prefers `resource.serviceName` from `PAYMENT-REQUIRED`
   * when present and treats this field as fallback.
   */
  merchantName: string;

  /**
   * Base URL of the ReceiptGraph HTTP API (no trailing slash). A trailing slash
   * is stripped when the middleware resolves config.
   */
  receiptGraphUrl: string;

  /**
   * Authenticates middleware to ReceiptGraph. This value is the API key secret only.
   */
  apiKey: string;

  /**
   * If set, fixes the chain/network label for events when the service does not
   * rely on `accepts[].network` from `PAYMENT-REQUIRED`. When omitted, the
   * implementation infers from the payment requirement row.
   */
  network?: string;

  /**
   * Static copy of the route's standard x402 v2 accept metadata for **paid
   * retries** when the request does not carry a fresh `PAYMENT-REQUIRED`
   * challenge. This metadata is for ReceiptGraph correlation only; x402
   * authorization/verification remains owned by `@x402/*`.
   *
   * Must match the accept metadata used by the x402 resource server or
   * `payment_seen` / settlement will target the wrong receipt id.
   */
  paymentAccept?: ReceiptGraphPaymentAcceptConfig;

  /**
   * Called when a ReceiptGraph emit or observation step fails. With default
   * `emitMode: "best_effort"`, the handler still runs after this callback.
   */
  onError?: (ctx: ReceiptGraphProviderOnErrorContext) => void;

  /**
   * When `true` (default), after `txHash` is known the stack calls
   * `POST /api/verify-settlement` synchronously (demo-friendly). Production may
   * set `false` and defer verification to a background worker.
   */
  verifySettlement?: boolean;

  /**
   * Controls whether a failed ReceiptGraph emit aborts the request. Default
   * `best_effort`: payment must not depend on ReceiptGraph uptime.
   */
  emitMode?: ReceiptGraphEmitMode;
};

/**
 * Config after defaults and URL normalization — used internally and for tests.
 */
export type ReceiptGraphProviderResolvedConfig = Omit<
  ReceiptGraphProviderConfig,
  "receiptGraphUrl" | "verifySettlement" | "emitMode"
> & {
  receiptGraphUrl: string;
  verifySettlement: boolean;
  emitMode: ReceiptGraphEmitMode;
};
