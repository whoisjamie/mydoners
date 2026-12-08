import { describe, expect, test } from "bun:test";
import { parseEnv } from "../src/config/parseEnv";

const baseEnv = {
  COURIER_BOT_TOKEN: `123456:${"A".repeat(32)}`,
  COURIER_CHAT_ID: "123456789",
  COURIER_USER_ID: "123456789",
  COURIER_BOT_API_KEY: "K".repeat(32),
};

describe("courier bot environment", () => {
  test("parses and normalizes a valid polling configuration", () => {
    const env = parseEnv({ ...baseEnv, BACKEND_URL: "http://backend:3000/" });
    expect(env.botMode).toBe("polling");
    expect(env.backendUrl).toBe("http://backend:3000");
    expect(env.courierChatId).toBe(123456789);
    expect(env.courierUserId).toBe(123456789);
  });

  test("requires a strong Telegram-authenticated webhook configuration", () => {
    expect(() =>
      parseEnv({
        ...baseEnv,
        BOT_MODE: "webhook",
        PUBLIC_WEBHOOK_URL: "https://api.example/courier/webhook",
      }),
    ).toThrow("WEBHOOK_SECRET_TOKEN");

    const env = parseEnv({
      ...baseEnv,
      BOT_MODE: "webhook",
      PUBLIC_WEBHOOK_URL: "https://api.example/courier/webhook",
      WEBHOOK_SECRET_TOKEN: "S".repeat(32),
    });
    expect(env.publicWebhookUrl).toBe("https://api.example/courier/webhook");
  });

  test("rejects unsafe or malformed values", () => {
    expect(() => parseEnv({ ...baseEnv, BOT_MODE: "typo" })).toThrow("BOT_MODE");
    expect(() => parseEnv({ ...baseEnv, COURIER_USER_ID: "not-a-number" })).toThrow(
      "COURIER_USER_ID",
    );
    expect(() => parseEnv({ ...baseEnv, COURIER_BOT_API_KEY: "short" })).toThrow(
      "COURIER_BOT_API_KEY",
    );
    expect(() =>
      parseEnv({
        ...baseEnv,
        BOT_MODE: "webhook",
        PUBLIC_WEBHOOK_URL: "http://api.example/webhook",
        WEBHOOK_SECRET_TOKEN: "S".repeat(32),
      }),
    ).toThrow("https");
  });
});
