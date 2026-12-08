import { io, type Socket } from "socket.io-client";
import { env } from "../config/env";
import type {
  CourierAssignedData,
  OrderCancelledData,
  OrderStatusChangedData,
  RealtimeEvent,
} from "@mydoners/shared-contracts";

export interface BackendSocketHandlers {
  onCourierAssigned(payload: RealtimeEvent<CourierAssignedData>): void;
  onOrderStatusChanged?(payload: RealtimeEvent<OrderStatusChangedData>): void;
  onOrderCancelled?(payload: RealtimeEvent<OrderCancelledData>): void;
}

// Bot subscribes as a Socket.io client rather than the backend calling a
// bot-specific webhook — see docs/decisions.md #5.
export function connectToBackend(handlers: BackendSocketHandlers): Socket {
  const socket = io(env.backendUrl, {
    path: "/realtime",
    auth: { token: env.courierBotApiKey },
    reconnection: true,
  });

  socket.on("connect", () => console.log("[ws] connected to backend"));
  socket.on("connect_error", (err) => console.error("[ws] connect_error:", err.message));
  socket.on("disconnect", (reason) => console.warn("[ws] disconnected:", reason));

  socket.on("courier.assigned", (payload: RealtimeEvent<CourierAssignedData>) => {
    handlers.onCourierAssigned(payload);
  });
  socket.on("order.status_changed", (payload: RealtimeEvent<OrderStatusChangedData>) => {
    handlers.onOrderStatusChanged?.(payload);
  });
  socket.on("order.cancelled", (payload: RealtimeEvent<OrderCancelledData>) => {
    handlers.onOrderCancelled?.(payload);
  });

  return socket;
}
