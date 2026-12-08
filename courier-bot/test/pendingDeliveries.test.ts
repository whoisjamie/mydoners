import { describe, expect, test } from "bun:test";
import { createCourierState } from "../src/state/pendingDeliveries";
import { courierOrder } from "./fixtures";

describe("courier delivery state", () => {
  test("deduplicates dispatches before the first async send completes", () => {
    const state = createCourierState();
    expect(state.beginDispatch(1)).toBe(true);
    expect(state.beginDispatch(1)).toBe(false);
    expect(state.isDispatchInFlight(1)).toBe(true);

    state.abortDispatch(1);
    expect(state.beginDispatch(1)).toBe(true);
    expect(state.recordAssignment(1, courierOrder(), 100)).toBe(true);
    expect(state.beginDispatch(1)).toBe(false);
  });

  test("lets a terminal status win a race with an in-flight dispatch", () => {
    const state = createCourierState();
    expect(state.beginDispatch(2)).toBe(true);

    const result = state.reconcileStatus(2, "CANCELLED");
    expect(result.wasKnown).toBe(true);
    expect(state.recordAssignment(2, courierOrder(), 200)).toBe(false);
    expect(state.has(2)).toBe(false);
    expect(state.beginDispatch(2)).toBe(false);
  });

  test("requires ON_THE_WAY before proof collection and preserves an existing prompt", () => {
    const state = createCourierState();
    state.recordAssignment(3, courierOrder(), 300, "READY_FOR_DELIVERY");
    expect(state.startDeliveryConfirmation(3)).toBeNull();

    state.reconcileStatus(3, "ON_THE_WAY");
    const first = state.startDeliveryConfirmation(3);
    const second = state.startDeliveryConfirmation(3);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(first?.awaitingPhoto).toBe(true);
  });

  test("restores a prepaid delivery to a photo-triggered retry", () => {
    const state = createCourierState();
    state.recordAssignment(4, courierOrder(), 400, "ON_THE_WAY");
    state.startDeliveryConfirmation(4);
    state.attachPhoto(4, new Blob(["proof"]));

    expect(state.beginSubmission(4, null)?.submitting).toBe(true);
    const retry = state.markSubmissionFailed(4, false);
    expect(retry?.submitting).toBe(false);
    expect(retry?.awaitingPhoto).toBe(true);
    expect(retry?.photoBlob).toBeUndefined();
    expect(state.resolveForMessage(undefined)).not.toBeNull();
  });

  test("retains a cash delivery photo when the code/backend submission fails", () => {
    const state = createCourierState();
    state.recordAssignment(
      5,
      courierOrder({ paymentType: "CASH", paymentStatus: "UNPAID", amountToCollect: 50_000 }),
      500,
      "ON_THE_WAY",
    );
    state.startDeliveryConfirmation(5);
    const photo = new Blob(["proof"]);
    state.attachPhoto(5, photo);

    expect(state.beginSubmission(5, "1234")?.submitting).toBe(true);
    const retry = state.markSubmissionFailed(5, true);
    expect(retry?.awaitingPhoto).toBe(false);
    expect(retry?.awaitingCashCode).toBe(true);
    expect(retry?.photoBlob).toBe(photo);
    expect(state.beginSubmission(5, "1234")?.submitting).toBe(true);
  });

  test("blocks proof collection after terminal cash-code lockout", () => {
    const state = createCourierState();
    state.recordAssignment(
      9,
      courierOrder({ paymentType: "CASH", paymentStatus: "UNPAID", amountToCollect: 50_000 }),
      900,
      "ON_THE_WAY",
    );
    state.startDeliveryConfirmation(9);
    state.attachPhoto(9, new Blob(["proof"]));
    expect(state.beginSubmission(9, "1234")?.submitting).toBe(true);

    const active = state.blockDeliveryConfirmation(9);
    expect(active?.deliveryConfirmationBlocked).toBe(true);
    expect(state.has(9)).toBe(true);
    expect(state.startDeliveryConfirmation(9)).toBeNull();
    expect(state.resolveForMessage(900)).toBeNull();
  });

  test("cancellation clears proof state and message resolution", () => {
    const state = createCourierState();
    state.recordAssignment(6, courierOrder(), 600, "ON_THE_WAY");
    state.startDeliveryConfirmation(6);
    expect(state.resolveForMessage(600)).not.toBeNull();

    const result = state.reconcileStatus(6, "CANCELLED");
    expect(result.removed?.cardMessageId).toBe(600);
    expect(state.resolveForMessage(600)).toBeNull();
    expect(state.has(6)).toBe(false);
  });

  test("does not attach proof to another order when replying to the wrong known card", () => {
    const state = createCourierState();
    state.recordAssignment(7, courierOrder(), 700, "ON_THE_WAY");
    state.recordAssignment(8, courierOrder(), 800, "ON_THE_WAY");
    state.startDeliveryConfirmation(8);

    expect(state.resolveForMessage(700)).toBeNull();
    expect(state.resolveForMessage(undefined)?.[0]).toBe(8);
  });
});
