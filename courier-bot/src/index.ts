import { Bot, webhookCallback } from "grammy";
import type { CourierAssignedData, OrderStatus } from "@mydoners/shared-contracts";
import { env } from "./config/env";
import { courierAllowlistMiddleware } from "./authorization";
import { registerCallbackHandlers } from "./handlers/callbacks";
import { registerLocationHandlers } from "./handlers/location";
import { connectToBackend } from "./ws/socketClient";
import { formatOrderCard, onTheWayKeyboard, orderKeyboard } from "./orderCard";
import { courierState, type ActiveDelivery, type CourierOrderStatus } from "./state/pendingDeliveries";
import { backendClient } from "./backend/client";
import { createWebhookRequestHandler } from "./webhook";

const bot = new Bot(env.botToken);

bot.use(
  courierAllowlistMiddleware({
    chatId: env.courierChatId,
    userId: env.courierUserId,
  }),
);
registerCallbackHandlers(bot);
// Disjoint filters from the delivery-proof handlers in callbacks.ts
// (message:photo / message:text), so registration order doesn't matter.
registerLocationHandlers(bot);

/**
 * Sends the dispatch card + native location pin, records local state, and
 * marks the order notified in the backend DB. Shared by the WS fast path
 * and the backfill loop so a dispatch is sent exactly once no matter which
 * path gets there first.
 */
async function removeCardActions(active: ActiveDelivery | undefined): Promise<void> {
  if (active?.cardMessageId === undefined) return;
  await bot.api
    .editMessageReplyMarkup(env.courierChatId, active.cardMessageId)
    .catch((err) => console.error(`Failed to clear keyboard for message ${active.cardMessageId}:`, err));
}

async function dispatchOrder(orderId: number, data: CourierAssignedData): Promise<boolean> {
  if (!courierState.beginDispatch(orderId)) return false;

  try {
    const message = await bot.api.sendMessage(env.courierChatId, formatOrderCard(orderId, data), {
      parse_mode: "HTML",
      reply_markup: orderKeyboard(orderId, data.latitude, data.longitude),
    });
    if (!courierState.recordAssignment(orderId, data, message.message_id)) {
      // A terminal status arrived while sendMessage was pending.
      await bot.api.editMessageReplyMarkup(env.courierChatId, message.message_id).catch(() => {});
      return false;
    }
    if (!courierState.has(orderId)) return false;

    // Native Telegram location bubble alongside the text card — tapping it
    // opens the courier's own default maps app directly, on top of the
    // explicit Yandex/Google Maps buttons already in orderKeyboard().
    await bot.api
      .sendLocation(env.courierChatId, data.latitude, data.longitude)
      .catch((err) => console.error(`Failed to send location pin for order ${orderId}:`, err));
    if (!courierState.has(orderId)) return false;

    // Only after the card actually reached Telegram — if this crashes before
    // here, the backfill loop re-sends on the next tick instead of losing it.
    await backendClient
      .markCourierNotified(orderId)
      .catch((err) => console.error(`Failed to mark order ${orderId} courier-notified:`, err));
    return true;
  } catch (err) {
    courierState.abortDispatch(orderId);
    throw err;
  }
}

async function updateActiveCardForStatus(
  orderId: number,
  active: ActiveDelivery,
  status: CourierOrderStatus,
): Promise<void> {
  if (active.cardMessageId === undefined) return;
  const replyMarkup =
    status === "ON_THE_WAY"
      ? onTheWayKeyboard(orderId, active.orderData.latitude, active.orderData.longitude)
      : orderKeyboard(orderId, active.orderData.latitude, active.orderData.longitude);
  await bot.api
    .editMessageReplyMarkup(env.courierChatId, active.cardMessageId, { reply_markup: replyMarkup })
    .catch((err) => console.error(`Failed to reconcile order card ${active.cardMessageId}:`, err));
}

async function reconcileOrderStatus(orderId: number, status: OrderStatus): Promise<void> {
  const before = courierState.get(orderId);
  const result = courierState.reconcileStatus(orderId, status);

  if ((status === "READY_FOR_DELIVERY" || status === "ON_THE_WAY") && before) {
    await updateActiveCardForStatus(orderId, before, status);
    return;
  }

  if (status === "DELIVERED" || status === "CANCELLED") {
    await removeCardActions(result.removed);
    if (status === "CANCELLED" && result.wasKnown) {
      await bot.api
        .sendMessage(env.courierChatId, `❌ #${orderId}-buyurtma bekor qilindi.`)
        .catch((err) => console.error(`Failed to notify courier of cancellation ${orderId}:`, err));
    }
  }
}

connectToBackend({
  onCourierAssigned(payload) {
    const { orderId, data } = payload;
    void dispatchOrder(orderId, data).catch((err) =>
      console.error(`Failed to send dispatch message for order ${orderId}:`, err),
    );
  },
  onOrderStatusChanged(payload) {
    void reconcileOrderStatus(payload.orderId, payload.data.status);
  },
  onOrderCancelled(payload) {
    // The generic status event normally gets here first; this dedicated event
    // is a fallback and reconciliation is deliberately idempotent.
    void reconcileOrderStatus(payload.orderId, "CANCELLED");
  },
});

// Recovery loop — the DB, not the WS stream, is the source of truth for
// "which orders need a courier". Catches dispatches emitted while the bot
// was down, and rebuilds in-flight state after a restart. See
// orderService.getCourierQueue on the backend.
const BACKFILL_INTERVAL_MS = 60_000;

async function rebuildOrderCard(
  orderId: number,
  data: CourierAssignedData,
  status: CourierOrderStatus,
): Promise<boolean> {
  if (!courierState.beginDispatch(orderId)) return false;
  try {
    const message = await bot.api.sendMessage(env.courierChatId, formatOrderCard(orderId, data), {
      parse_mode: "HTML",
      reply_markup:
        status === "ON_THE_WAY"
          ? onTheWayKeyboard(orderId, data.latitude, data.longitude)
          : orderKeyboard(orderId, data.latitude, data.longitude),
    });
    if (!courierState.recordAssignment(orderId, data, message.message_id, status)) {
      await bot.api.editMessageReplyMarkup(env.courierChatId, message.message_id).catch(() => {});
      return false;
    }
    return true;
  } catch (err) {
    courierState.abortDispatch(orderId);
    throw err;
  }
}

async function backfillTick(): Promise<void> {
  const knownBeforeFetch = courierState.activeOrderIds();
  const queue = await backendClient.fetchCourierQueue();
  const queueOrderIds = new Set(queue.map((entry) => entry.orderId));

  for (const entry of queue) {
    if (entry.status !== "READY_FOR_DELIVERY" && entry.status !== "ON_THE_WAY") {
      console.error(`[backfill] ignored unexpected courier-queue status ${entry.status} for order ${entry.orderId}`);
      queueOrderIds.delete(entry.orderId);
      continue;
    }
    const status: CourierOrderStatus = entry.status;
    const active = courierState.get(entry.orderId);
    if (active) {
      if (active.status !== status) {
        courierState.reconcileStatus(entry.orderId, status);
        await updateActiveCardForStatus(entry.orderId, active, status);
        console.log(`[backfill] reconciled order ${entry.orderId} to ${status}`);
      }
      if (entry.courierNotifiedAt === null) {
        await backendClient
          .markCourierNotified(entry.orderId)
          .catch((err) => console.error(`[backfill] failed to mark order ${entry.orderId} notified:`, err));
      }
      continue;
    }

    if (entry.status === "READY_FOR_DELIVERY" && entry.courierNotifiedAt === null) {
      // Missed dispatch — send the full card as if the WS event had arrived.
      if (await dispatchOrder(entry.orderId, entry.data)) {
        console.log(`[backfill] delivered missed dispatch for order ${entry.orderId}`);
      }
    } else {
      // Known to the courier already (or mid-delivery when we restarted) —
      // rebuild state and re-issue a card so the flow can be finished.
      if (await rebuildOrderCard(entry.orderId, entry.data, status)) {
        console.log(`[backfill] rebuilt state for in-flight order ${entry.orderId} (${entry.status})`);
      }
    }
  }

  // Anything that was active before this authoritative fetch but is no
  // longer in READY/ON_THE_WAY has reached a terminal state while an event
  // was missed. Clear its stale buttons and proof-input state.
  for (const orderId of knownBeforeFetch) {
    if (!queueOrderIds.has(orderId)) {
      const removed = courierState.clear(orderId);
      await removeCardActions(removed);
      console.log(`[backfill] removed stale in-flight order ${orderId}`);
    }
  }
}

backfillTick().catch((err) => console.error("[backfill] startup tick failed:", err));
setInterval(() => {
  backfillTick().catch((err) => console.error("[backfill] tick failed:", err));
}, BACKFILL_INTERVAL_MS);

bot.catch((err) => console.error("Bot error:", err));

// Long polling for local dev (default), webhook mode for production — see
// docs/decisions.md #5 and BOT_MODE in config/env.ts.
if (env.botMode === "webhook") {
  const handleUpdate = webhookCallback(bot, "std/http");
  const fetch = createWebhookRequestHandler({
    path: env.webhookPath,
    secretToken: env.webhookSecretToken,
    handleUpdate,
  });
  Bun.serve({
    port: env.webhookPort,
    fetch,
  });

  await bot.api.setWebhook(env.publicWebhookUrl, { secret_token: env.webhookSecretToken });
  console.log(`Courier bot webhook listening on :${env.webhookPort}${env.webhookPath}`);
} else {
  await bot.api.deleteWebhook().catch(() => {}); // in case it was previously in webhook mode
  bot.start();
  console.log("Courier bot started (long polling)");
}
