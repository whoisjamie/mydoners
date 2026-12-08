import type { CourierAssignedData, OrderStatus } from "@mydoners/shared-contracts";

export type CourierOrderStatus = Extract<OrderStatus, "READY_FOR_DELIVERY" | "ON_THE_WAY">;

export interface ActiveDelivery {
  orderData: CourierAssignedData;
  status: CourierOrderStatus;
  cardMessageId?: number;
  deliveryConfirmationBlocked: boolean;
}

export interface PendingDelivery {
  orderData: CourierAssignedData;
  awaitingPhoto: boolean;
  awaitingCashCode: boolean;
  photoBlob?: Blob;
  submitting: boolean;
}

export interface ReconciliationResult {
  wasKnown: boolean;
  removed?: ActiveDelivery;
}

export function createCourierState() {
  const activeOrders = new Map<number, ActiveDelivery>();
  const pendingDeliveries = new Map<number, PendingDelivery>();
  const dispatchesInFlight = new Set<number>();
  // Handles the race where a cancellation arrives while sendMessage is still
  // in flight. Order IDs are never reused, so a terminal tombstone is safe.
  const terminalOrders = new Set<number>();

  function clear(orderId: number): ActiveDelivery | undefined {
    const active = activeOrders.get(orderId);
    pendingDeliveries.delete(orderId);
    activeOrders.delete(orderId);
    dispatchesInFlight.delete(orderId);
    return active;
  }

  return {
    /** Atomically reserves an order before the first awaited Telegram call. */
    beginDispatch(orderId: number): boolean {
      if (terminalOrders.has(orderId) || activeOrders.has(orderId) || dispatchesInFlight.has(orderId)) {
        return false;
      }
      dispatchesInFlight.add(orderId);
      return true;
    },

    abortDispatch(orderId: number): void {
      dispatchesInFlight.delete(orderId);
    },

    isDispatchInFlight(orderId: number): boolean {
      return dispatchesInFlight.has(orderId);
    },

    /** Returns false if a terminal event won a race with Telegram sendMessage. */
    recordAssignment(
      orderId: number,
      data: CourierAssignedData,
      cardMessageId?: number,
      status: CourierOrderStatus = "READY_FOR_DELIVERY",
    ): boolean {
      dispatchesInFlight.delete(orderId);
      if (terminalOrders.has(orderId)) return false;
      activeOrders.set(orderId, {
        orderData: data,
        status,
        cardMessageId,
        deliveryConfirmationBlocked: false,
      });
      return true;
    },

    has(orderId: number): boolean {
      return activeOrders.has(orderId);
    },

    get(orderId: number): ActiveDelivery | undefined {
      return activeOrders.get(orderId);
    },

    activeOrderIds(): number[] {
      return [...activeOrders.keys()];
    },

    setCardMessageId(orderId: number, cardMessageId: number): void {
      const active = activeOrders.get(orderId);
      if (active) active.cardMessageId = cardMessageId;
    },

    reconcileStatus(orderId: number, status: OrderStatus): ReconciliationResult {
      const active = activeOrders.get(orderId);
      const wasKnown = Boolean(active) || dispatchesInFlight.has(orderId);

      if (status === "READY_FOR_DELIVERY" || status === "ON_THE_WAY") {
        terminalOrders.delete(orderId);
        if (active) {
          active.status = status;
          if (status === "READY_FOR_DELIVERY") {
            active.deliveryConfirmationBlocked = false;
            pendingDeliveries.delete(orderId);
          }
        }
        return { wasKnown };
      }

      if (status === "DELIVERED" || status === "CANCELLED") {
        terminalOrders.add(orderId);
        return { wasKnown, removed: clear(orderId) };
      }

      return { wasKnown };
    },

    startDeliveryConfirmation(orderId: number): PendingDelivery | null {
      const active = activeOrders.get(orderId);
      if (!active || active.status !== "ON_THE_WAY" || active.deliveryConfirmationBlocked) return null;

      const existing = pendingDeliveries.get(orderId);
      if (existing) return existing;

      const needsCashCode =
        active.orderData.paymentType === "CASH" && active.orderData.paymentStatus === "UNPAID";
      const pending: PendingDelivery = {
        orderData: active.orderData,
        awaitingPhoto: true,
        awaitingCashCode: needsCashCode,
        submitting: false,
      };
      pendingDeliveries.set(orderId, pending);
      return pending;
    },

    attachPhoto(orderId: number, photo: Blob): PendingDelivery | null {
      const pending = pendingDeliveries.get(orderId);
      if (!pending || !pending.awaitingPhoto || pending.submitting) return null;
      pending.photoBlob = photo;
      pending.awaitingPhoto = false;
      return pending;
    },

    beginSubmission(orderId: number, cashCode: string | null): PendingDelivery | null {
      const pending = pendingDeliveries.get(orderId);
      if (!pending || pending.submitting || pending.awaitingPhoto || !pending.photoBlob) return null;
      if (pending.awaitingCashCode && cashCode === null) return null;
      pending.awaitingCashCode = false;
      pending.submitting = true;
      return pending;
    },

    /** Restores the exact input needed for a human-triggered retry. */
    markSubmissionFailed(orderId: number, attemptedCashCode: boolean): PendingDelivery | null {
      const pending = pendingDeliveries.get(orderId);
      if (!pending) return null;
      pending.submitting = false;
      if (attemptedCashCode) {
        // Preserve the already-downloaded photo; only the code needs retrying.
        pending.awaitingPhoto = false;
        pending.awaitingCashCode = true;
      } else {
        // A new photo message is the retry trigger for prepaid delivery.
        pending.photoBlob = undefined;
        pending.awaitingPhoto = true;
        pending.awaitingCashCode = false;
      }
      return pending;
    },

    blockDeliveryConfirmation(orderId: number): ActiveDelivery | undefined {
      const active = activeOrders.get(orderId);
      if (!active) return undefined;
      active.deliveryConfirmationBlocked = true;
      pendingDeliveries.delete(orderId);
      return active;
    },

    resolveForMessage(
      replyToMessageId: number | undefined,
    ): [number, PendingDelivery] | "ambiguous" | null {
      if (replyToMessageId !== undefined) {
        for (const [orderId, active] of activeOrders) {
          if (active.cardMessageId === replyToMessageId) {
            const pending = pendingDeliveries.get(orderId);
            if (pending && !pending.submitting && (pending.awaitingPhoto || pending.awaitingCashCode)) {
              return [orderId, pending];
            }
            // An explicit reply to another known order must never fall
            // through and attach the proof to whichever order happens to be
            // the only one waiting.
            return null;
          }
        }
      }

      const waiting = [...pendingDeliveries.entries()].filter(
        ([, pending]) =>
          !pending.submitting && (pending.awaitingPhoto || pending.awaitingCashCode),
      );
      if (waiting.length === 1) return waiting[0]!;
      if (waiting.length > 1) return "ambiguous";
      return null;
    },

    clear,
  };
}

export const courierState = createCourierState();
