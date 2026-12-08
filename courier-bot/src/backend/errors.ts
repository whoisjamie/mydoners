import type { ErrorEnvelope } from "@mydoners/shared-contracts";

export class BackendRequestError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly responseBody: string,
    readonly backendCode?: ErrorEnvelope["code"],
    readonly backendMessage?: string,
    readonly backendDetails?: ErrorEnvelope["details"],
  ) {
    super(`Backend request failed: ${status} ${path}`);
    this.name = "BackendRequestError";
  }
}

export type DeliveryFailureKind =
  | "BAD_CASH_CODE"
  | "CASH_CODE_LOCKED"
  | "ORDER_UNAVAILABLE"
  | "CLIENT_BLOCKED"
  | "RETRYABLE";

/** Converts transport/backend failures into safe courier workflow decisions. */
export function classifyDeliveryFailure(error: unknown, attemptedCashCode: boolean): DeliveryFailureKind {
  if (!(error instanceof BackendRequestError)) return "RETRYABLE";

  const reason = error.backendDetails?.reason;
  if (reason === "CASH_CODE_LOCKED") return "CASH_CODE_LOCKED";
  if (attemptedCashCode && reason === "BAD_CASH_CODE") return "BAD_CASH_CODE";
  // Backward compatibility during rolling deployment with a backend that
  // predates structured delivery-error reasons.
  if (
    attemptedCashCode &&
    error.status === 400 &&
    error.backendMessage === "Tasdiqlash kodi mos kelmadi"
  ) {
    return "BAD_CASH_CODE";
  }
  if (error.status === 404 || error.status === 409) return "ORDER_UNAVAILABLE";
  if (error.status >= 400 && error.status < 500) return "CLIENT_BLOCKED";
  return "RETRYABLE";
}
