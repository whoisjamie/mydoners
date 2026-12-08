import type { Context, MiddlewareFn } from "grammy";

export interface CourierAllowlist {
  chatId: number;
  userId: number;
}

export function isAllowedCourierContext(
  context: Pick<Context, "chat" | "from">,
  allowlist: CourierAllowlist,
): boolean {
  return context.chat?.id === allowlist.chatId && context.from?.id === allowlist.userId;
}

/** Rejects every Telegram update that did not originate from the configured courier in the configured chat. */
export function courierAllowlistMiddleware(allowlist: CourierAllowlist): MiddlewareFn<Context> {
  return async (ctx, next) => {
    if (isAllowedCourierContext(ctx, allowlist)) {
      await next();
      return;
    }

    console.warn(
      `[auth] ignored Telegram update ${ctx.update.update_id} from user=${ctx.from?.id ?? "unknown"} chat=${ctx.chat?.id ?? "unknown"}`,
    );
    if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery({ text: "Bu amal uchun ruxsat yo'q", show_alert: true }).catch(() => {});
    }
  };
}
