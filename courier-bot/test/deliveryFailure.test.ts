import { describe, expect, test } from "bun:test";
import { BackendRequestError, classifyDeliveryFailure } from "../src/backend/errors";

function backendError(status: number, options: { reason?: string; message?: string } = {}) {
  return new BackendRequestError(
    status,
    "/orders/1/delivery-proof",
    "{}",
    status === 409 ? "CONFLICT" : "VALIDATION_ERROR",
    options.message,
    options.reason ? { reason: options.reason } : undefined,
  );
}

describe("delivery failure classification", () => {
  test("retries only an explicitly rejected cash code", () => {
    expect(classifyDeliveryFailure(backendError(400, { reason: "BAD_CASH_CODE" }), true)).toBe(
      "BAD_CASH_CODE",
    );
  });

  test("stops after the backend cash-code lock", () => {
    expect(classifyDeliveryFailure(backendError(400, { reason: "CASH_CODE_LOCKED" }), true)).toBe(
      "CASH_CODE_LOCKED",
    );
  });

  test("removes stale state when the order is gone or changed", () => {
    expect(classifyDeliveryFailure(backendError(404), true)).toBe("ORDER_UNAVAILABLE");
    expect(classifyDeliveryFailure(backendError(409), false)).toBe("ORDER_UNAVAILABLE");
  });

  test("blocks unknown client errors and retries transient failures", () => {
    expect(classifyDeliveryFailure(backendError(403), true)).toBe("CLIENT_BLOCKED");
    expect(classifyDeliveryFailure(backendError(500), true)).toBe("RETRYABLE");
    expect(classifyDeliveryFailure(new TypeError("network"), false)).toBe("RETRYABLE");
  });
});
