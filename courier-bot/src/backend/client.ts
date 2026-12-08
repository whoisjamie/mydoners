import { env } from "../config/env";
import type { ChangedBy, ErrorEnvelope, Order, OrderStatus } from "@mydoners/shared-contracts";
import { BackendRequestError } from "./errors";

async function backendError(response: Response, path: string): Promise<BackendRequestError> {
  const body = await response.text();
  try {
    const parsed = JSON.parse(body) as Partial<ErrorEnvelope>;
    return new BackendRequestError(
      response.status,
      path,
      body,
      parsed.code,
      parsed.message,
      parsed.details,
    );
  } catch {
    return new BackendRequestError(response.status, path, body);
  }
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(`${env.backendUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.courierBotApiKey}`,
      ...init.headers,
    },
  });
  if (!res.ok) {
    throw await backendError(res, path);
  }
  return res.json() as Promise<T>;
}

export interface CourierQueueEntry {
  orderId: number;
  status: OrderStatus;
  courierNotifiedAt: string | null;
  data: import("@mydoners/shared-contracts").CourierAssignedData;
}

export const backendClient = {
  fetchCourierQueue(): Promise<CourierQueueEntry[]> {
    return request("/orders/courier-queue", { method: "GET" });
  },

  markCourierNotified(orderId: number): Promise<void> {
    const path = `/orders/${orderId}/courier-notified`;
    return fetch(`${env.backendUrl}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.courierBotApiKey}` },
    }).then(async (res) => {
      if (!res.ok) throw await backendError(res, path);
    });
  },

  updateOrderStatus(orderId: number, status: OrderStatus, changedBy: ChangedBy): Promise<Order> {
    return request(`/orders/${orderId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status, changedBy }),
    });
  },

  async confirmDelivery(orderId: number, photo: Blob, cashConfirmationCode: string | null): Promise<Order> {
    const form = new FormData();
    form.append("photo", photo, "delivery-proof.jpg");
    if (cashConfirmationCode) form.append("cashConfirmationCode", cashConfirmationCode);

    // Don't set Content-Type manually — fetch computes the multipart boundary
    // itself when given a FormData body.
    const res = await fetch(`${env.backendUrl}/orders/${orderId}/delivery-proof`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.courierBotApiKey}` },
      body: form,
    });
    if (!res.ok) {
      throw await backendError(res, `/orders/${orderId}/delivery-proof`);
    }
    return res.json() as Promise<Order>;
  },

  /**
   * Relays the courier's current position. Fire-and-forget by design — a
   * failed position report must never surface as an error to someone who is
   * riding a scooter, and the next update is seconds away.
   */
  async reportLocation(input: { latitude: number; longitude: number; isLive: boolean }): Promise<void> {
    const res = await fetch(`${env.backendUrl}/courier/location`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.courierBotApiKey}`,
      },
      body: JSON.stringify(input),
    });
    if (!res.ok) throw await backendError(res, "/courier/location");
  },
};
