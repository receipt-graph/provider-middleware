import { describe, expect, it, vi } from "vitest";

import {
  OBSERVATION_HOOK_SPECS,
  runReceiptGraphEmit,
} from "../src/observation-hooks";
import type { ObservationHookPhase } from "../src/types";

describe("OBSERVATION_HOOK_SPECS", () => {
  it("lists every ObservationHookPhase exactly once in plan order", () => {
    const phases = OBSERVATION_HOOK_SPECS.map((s) => s.phase);
    const expected: ObservationHookPhase[] = [
      "request_start",
      "pending",
      "payment_seen",
      "settlement",
      "delivery",
    ];
    expect(phases).toEqual(expected);
    expect(new Set(phases).size).toBe(phases.length);
  });

  it("links pending to POST /api/receipts/pending and pending_created", () => {
    const pending = OBSERVATION_HOOK_SPECS.find((s) => s.phase === "pending");
    expect(pending?.receiptGraphHttp).toBe("POST /api/receipts/pending");
    expect(pending?.resultingReceiptEventTypes).toEqual(["pending_created"]);
  });

  it("marks request_start as local-only (no HTTP)", () => {
    const start = OBSERVATION_HOOK_SPECS.find((s) => s.phase === "request_start");
    expect(start?.receiptGraphHttp).toBeNull();
    expect(start?.resultingReceiptEventTypes).toEqual([]);
  });
});

describe("runReceiptGraphEmit", () => {
  it("swallows errors in best_effort after onError", async () => {
    const onError = vi.fn();
    const boom = new Error("network");

    await expect(
      runReceiptGraphEmit("best_effort", onError, "pending", async () => {
        throw boom;
      }, "rcpt_1"),
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith({
      phase: "pending",
      error: boom,
      receiptId: "rcpt_1",
    });
  });

  it("rethrows in strict mode after onError", async () => {
    const onError = vi.fn();
    const boom = new Error("network");

    await expect(
      runReceiptGraphEmit("strict", onError, "delivery", async () => {
        throw boom;
      }),
    ).rejects.toThrow(boom);

    expect(onError).toHaveBeenCalledWith({
      phase: "delivery",
      error: boom,
      receiptId: undefined,
    });
  });

  it("does not call onError when fn succeeds", async () => {
    const onError = vi.fn();
    await runReceiptGraphEmit("strict", onError, "payment_seen", async () => {
      /* ok */
    });
    expect(onError).not.toHaveBeenCalled();
  });
});
