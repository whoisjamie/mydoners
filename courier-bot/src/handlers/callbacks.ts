import type { Bot, Context } from "grammy";
import { backendClient } from "../backend/client";
import { classifyDeliveryFailure } from "../backend/errors";
import { courierState } from "../state/pendingDeliveries";
import { liveLocationState } from "../state/liveLocation";
import { LIVE_LOCATION_PROMPT } from "./location";
import { env } from "../config/env";
import { onTheWayKeyboard } from "../orderCard";

async function removeCardActions(ctx: Context, orderId: number, cardMessageId: number | undefined): Promise<void> {
  if (cardMessageId === undefined) return;
  await ctx.api
    .editMessageReplyMarkup(env.courierChatId, cardMessageId)
    .catch((err) => console.error(`Failed to clear completed order ${orderId} keyboard:`, err));
}

async function submitDelivery(ctx: Context, orderId: number, cashCode: string | null): Promise<void> {
  const pending = courierState.beginSubmission(orderId, cashCode);
  if (!pending) return;

  try {
    await backendClient.confirmDelivery(orderId, pending.photoBlob!, cashCode);
    const cardMessageId = courierState.get(orderId)?.cardMessageId;
    courierState.clear(orderId);
    await ctx.reply(`✅ Yetkazma tasdiqlandi — #${orderId}-buyurtma`);
    await removeCardActions(ctx, orderId, cardMessageId);
  } catch (err) {
    console.error(`Failed to confirm delivery for order ${orderId}:`, err);
    const attemptedCashCode = cashCode !== null;
    const failure = classifyDeliveryFailure(err, attemptedCashCode);

    if (failure === "ORDER_UNAVAILABLE") {
      const removed = courierState.clear(orderId);
      await removeCardActions(ctx, orderId, removed?.cardMessageId);
      await ctx.reply(
        `ℹ️ #${orderId}-buyurtma holati server tomonidan yangilangan. Foto yoki kodni qayta yubormang.`,
      );
      return;
    }

    if (failure === "CASH_CODE_LOCKED" || failure === "CLIENT_BLOCKED") {
      const blocked = courierState.blockDeliveryConfirmation(orderId);
      await removeCardActions(ctx, orderId, blocked?.cardMessageId);
      await ctx.reply(
        failure === "CASH_CODE_LOCKED"
          ? `⛔ #${orderId}-buyurtma kodi bloklandi — yetkazishni tasdiqlash uchun restoranga qo'ng'iroq qiling.`
          : `⛔ #${orderId}-buyurtmani tasdiqlash server tomonidan rad etildi — administratorga murojaat qiling.`,
      );
      return;
    }

    const retry = courierState.markSubmissionFailed(orderId, attemptedCashCode);

    if (!retry) {
      await ctx.reply(
        `ℹ️ #${orderId}-buyurtma holati server tomonidan yangilandi. Foto yoki kodni qayta yubormang.`,
      );
      return;
    }

    if (failure === "BAD_CASH_CODE") {
      await ctx.reply(`⚠️ Kod mos kelmadi — mijozdan tekshirib, kodni yana yuboring.`);
    } else if (attemptedCashCode) {
      await ctx.reply(
        `⚠️ #${orderId}-buyurtmani tasdiqlab bo'lmadi. Foto saqlandi — kodni yana yuborib qayta urinib ko'ring.`,
      );
    } else {
      await ctx.reply(
        `⚠️ #${orderId}-buyurtmani tasdiqlab bo'lmadi. Qayta urinish uchun fotoni yana yuboring.`,
      );
    }
  }
}

export function registerCallbackHandlers(bot: Bot) {
  bot.callbackQuery(/^on_my_way:(\d+)$/, async (ctx) => {
    const orderId = Number(ctx.match![1]);
    const active = courierState.get(orderId);
    if (!active) {
      await ctx.answerCallbackQuery({ text: "Buyurtma faol ro'yxatda topilmadi", show_alert: true });
      return;
    }
    if (active.status === "ON_THE_WAY") {
      await ctx.answerCallbackQuery({ text: `#${orderId}-buyurtma allaqachon yo'lda` });
      await ctx
        .editMessageReplyMarkup({
          reply_markup: onTheWayKeyboard(orderId, active.orderData.latitude, active.orderData.longitude),
        })
        .catch(() => {});
      return;
    }

    try {
      await backendClient.updateOrderStatus(orderId, "ON_THE_WAY", "COURIER");
    } catch (err) {
      console.error(`Failed to mark order ${orderId} on the way:`, err);
      await ctx.answerCallbackQuery({
        text: "Holatni yangilab bo'lmadi. Qayta urinib ko'ring.",
        show_alert: true,
      });
      return;
    }

    courierState.reconcileStatus(orderId, "ON_THE_WAY");
    await ctx.answerCallbackQuery({ text: `#${orderId}-buyurtma yo'lda deb belgilandi` });
    await ctx
      .editMessageReplyMarkup({
        reply_markup: onTheWayKeyboard(orderId, active.orderData.latitude, active.orderData.longitude),
      })
      .catch((err) => console.error(`Failed to update keyboard for order ${orderId}:`, err));
    await ctx.reply(`🚴 Yo'lda — #${orderId}-buyurtma`);

    // A delivery just started with no live share running — this is the moment
    // the reminder is actually useful. Rate-limited to once an hour so a busy
    // evening doesn't turn into nagging.
    if (liveLocationState.shouldPrompt()) {
      liveLocationState.markPrompted();
      await ctx.reply(LIVE_LOCATION_PROMPT, { parse_mode: "HTML" });
    }
  });

  bot.callbackQuery(/^delivered:(\d+)$/, async (ctx) => {
    const orderId = Number(ctx.match![1]);
    const active = courierState.get(orderId);
    if (active?.deliveryConfirmationBlocked) {
      await ctx.answerCallbackQuery({
        text: "Tasdiqlash bloklangan — restoranga qo'ng'iroq qiling",
        show_alert: true,
      });
      return;
    }
    if (!active || active.status !== "ON_THE_WAY") {
      await ctx.answerCallbackQuery({
        text: active ? "Avval “Yo'lga chiqdim” tugmasini bosing" : "Buyurtma faol ro'yxatda topilmadi",
        show_alert: true,
      });
      return;
    }

    const pending = courierState.startDeliveryConfirmation(orderId);
    await ctx.answerCallbackQuery();

    if (!pending) {
      await ctx.reply(`#${orderId}-buyurtma ma'lumotlari topilmadi — administratorga murojaat qiling.`);
      return;
    }
    if (pending.submitting) {
      await ctx.reply(`⏳ #${orderId}-buyurtma tasdiqlanmoqda.`);
    } else if (pending.awaitingPhoto) {
      await ctx.reply(`📸 #${orderId}-buyurtma yetkazilganini tasdiqlash uchun foto yuboring.`);
    } else if (pending.awaitingCashCode) {
      await ctx.reply(`💵 Mijoz aytgan 4 xonali tasdiqlash kodini kiriting.`);
    }
  });

  // Delivery-proof photo — only acted on while an order is actually
  // awaiting one, so this never interferes with normal chat. With several
  // deliveries awaiting input, the courier must reply to the right order
  // card — otherwise the photo could land on the wrong order.
  bot.on("message:photo", async (ctx) => {
    const found = courierState.resolveForMessage(ctx.message.reply_to_message?.message_id);
    if (!found) return;
    if (found === "ambiguous") {
      await ctx.reply("Bir nechta buyurtma kutilmoqda — fotoni tegishli buyurtma kartasiga javob (reply) qilib yuboring.");
      return;
    }
    const [orderId, pending] = found;
    if (!pending.awaitingPhoto) return;

    let photo: Blob;
    try {
      const photos = ctx.message.photo;
      const largest = photos[photos.length - 1]!;
      const file = await ctx.api.getFile(largest.file_id);
      if (!file.file_path) throw new Error("Telegram did not return a file path");
      const fileUrl = `https://api.telegram.org/file/bot${env.botToken}/${file.file_path}`;
      const response = await fetch(fileUrl);
      if (!response.ok) throw new Error(`Telegram file download failed: ${response.status}`);
      // Telegram's message:photo variants are JPEGs, but its file CDN may
      // reply with application/octet-stream. Preserve the actual file format
      // for the backend's strict multipart MIME validation.
      photo = new Blob([await response.arrayBuffer()], { type: "image/jpeg" });
    } catch (err) {
      console.error(`Failed to download delivery photo for order ${orderId}:`, err);
      await ctx.reply("⚠️ Fotoni yuklab bo'lmadi. Iltimos, yana yuboring.");
      return;
    }

    const attached = courierState.attachPhoto(orderId, photo);
    if (!attached) return;

    if (attached.awaitingCashCode) {
      await ctx.reply(`💵 Endi mijoz aytgan 4 xonali tasdiqlash kodini kiriting.`);
    } else {
      await submitDelivery(ctx, orderId, null);
    }
  });

  // Cash confirmation code — only acted on once a photo has already been
  // captured for a CASH order still awaiting a code.
  bot.on("message:text", async (ctx) => {
    const found = courierState.resolveForMessage(ctx.message.reply_to_message?.message_id);
    if (!found) return;
    if (found === "ambiguous") {
      await ctx.reply("Bir nechta buyurtma kutilmoqda — kodni tegishli buyurtma kartasiga javob (reply) qilib yuboring.");
      return;
    }
    const [orderId, pending] = found;
    if (pending.awaitingPhoto || !pending.awaitingCashCode) return;

    const code = ctx.message.text.trim();
    if (!/^\d{4}$/.test(code)) {
      await ctx.reply("⚠️ Tasdiqlash kodi 4 ta raqamdan iborat bo'lishi kerak.");
      return;
    }
    await submitDelivery(ctx, orderId, code);
  });
}
