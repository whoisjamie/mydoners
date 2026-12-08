import { describe, expect, test } from "bun:test";
import { createWebhookRequestHandler } from "../src/webhook";

describe("Telegram webhook boundary", () => {
  const secret = "A_secure_webhook_secret_token_123456";

  test("passes only a matching secret on the exact POST endpoint", async () => {
    let handled = 0;
    const handler = createWebhookRequestHandler({
      path: "/telegram-webhook",
      secretToken: secret,
      handleUpdate() {
        handled += 1;
        return new Response("ok", { status: 200 });
      },
    });

    const accepted = await handler(
      new Request("https://bot.example/telegram-webhook", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
      }),
    );
    expect(accepted.status).toBe(200);
    expect(handled).toBe(1);

    const missing = await handler(
      new Request("https://bot.example/telegram-webhook", { method: "POST" }),
    );
    const wrong = await handler(
      new Request("https://bot.example/telegram-webhook", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": `${secret}x` },
      }),
    );
    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(handled).toBe(1);
  });

  test("rejects other paths and methods before invoking grammY", async () => {
    let handled = false;
    const handler = createWebhookRequestHandler({
      path: "/telegram-webhook",
      secretToken: secret,
      handleUpdate() {
        handled = true;
        return new Response("ok");
      },
    });

    const wrongPath = await handler(
      new Request("https://bot.example/other", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
      }),
    );
    const wrongMethod = await handler(
      new Request("https://bot.example/telegram-webhook", {
        method: "GET",
        headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
      }),
    );
    expect(wrongPath.status).toBe(404);
    expect(wrongMethod.status).toBe(405);
    expect(handled).toBe(false);
  });
});
