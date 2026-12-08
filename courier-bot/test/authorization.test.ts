import { describe, expect, test } from "bun:test";
import type { Context } from "grammy";
import { isAllowedCourierContext } from "../src/authorization";

function context(chatId: number | undefined, userId: number | undefined): Pick<Context, "chat" | "from"> {
  return {
    chat: chatId === undefined ? undefined : ({ id: chatId } as Context["chat"]),
    from: userId === undefined ? undefined : ({ id: userId } as Context["from"]),
  };
}

describe("courier allowlist", () => {
  const allowlist = { chatId: -100123, userId: 456 };

  test("requires both the configured chat and configured Telegram user", () => {
    expect(isAllowedCourierContext(context(-100123, 456), allowlist)).toBe(true);
    expect(isAllowedCourierContext(context(-100123, 999), allowlist)).toBe(false);
    expect(isAllowedCourierContext(context(-100999, 456), allowlist)).toBe(false);
    expect(isAllowedCourierContext(context(undefined, 456), allowlist)).toBe(false);
    expect(isAllowedCourierContext(context(-100123, undefined), allowlist)).toBe(false);
  });
});
