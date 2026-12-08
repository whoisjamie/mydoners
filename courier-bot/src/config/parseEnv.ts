export type BotMode = "polling" | "webhook";

export interface CourierBotEnv {
  botToken: string;
  courierChatId: number;
  courierUserId: number;
  backendUrl: string;
  courierBotApiKey: string;
  botMode: BotMode;
  webhookPort: number;
  webhookPath: string;
  publicWebhookUrl: string;
  webhookSecretToken: string;
}

type Environment = Record<string, string | undefined>;

function required(source: Environment, name: string): string {
  const value = source[name]?.trim();
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

function integer(value: string, name: string, options: { positive?: boolean } = {}): number {
  if (!/^-?\d+$/.test(value)) throw new Error(`${name} must be an integer`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed === 0 || (options.positive && parsed < 1)) {
    throw new Error(`${name} must be a non-zero safe integer${options.positive ? " greater than zero" : ""}`);
  }
  return parsed;
}

function httpUrl(value: string, name: string, httpsOnly = false): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid URL`);
  }

  const allowedProtocols = httpsOnly ? ["https:"] : ["http:", "https:"];
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(`${name} must use ${httpsOnly ? "https" : "http or https"}`);
  }
  if (!parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`${name} contains unsupported URL components`);
  }
  return parsed.toString().replace(/\/$/, "");
}

function botMode(value: string): BotMode {
  if (value !== "polling" && value !== "webhook") {
    throw new Error("BOT_MODE must be either polling or webhook");
  }
  return value;
}

export function parseEnv(source: Environment): CourierBotEnv {
  const token = required(source, "COURIER_BOT_TOKEN");
  if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token)) {
    throw new Error("COURIER_BOT_TOKEN has an invalid Telegram bot-token format");
  }

  const apiKey = required(source, "COURIER_BOT_API_KEY");
  if (apiKey.length < 32) throw new Error("COURIER_BOT_API_KEY must be at least 32 characters");

  const mode = botMode(source.BOT_MODE?.trim() || "polling");
  const port = integer(source.WEBHOOK_PORT?.trim() || "3001", "WEBHOOK_PORT", { positive: true });
  if (port > 65_535) throw new Error("WEBHOOK_PORT must be between 1 and 65535");

  const path = source.WEBHOOK_PATH?.trim() || "/telegram-webhook";
  if (!/^\/[A-Za-z0-9/_-]*$/.test(path)) {
    throw new Error("WEBHOOK_PATH must start with / and contain only URL path characters");
  }

  const publicWebhookUrlRaw = source.PUBLIC_WEBHOOK_URL?.trim() || "";
  const webhookSecret = source.WEBHOOK_SECRET_TOKEN?.trim() || "";
  if (mode === "webhook") {
    if (!publicWebhookUrlRaw) throw new Error("PUBLIC_WEBHOOK_URL is required when BOT_MODE=webhook");
    if (!webhookSecret) throw new Error("WEBHOOK_SECRET_TOKEN is required when BOT_MODE=webhook");
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(webhookSecret)) {
      throw new Error("WEBHOOK_SECRET_TOKEN must be 32-256 characters using only A-Z, a-z, 0-9, _ and -");
    }
  }

  return {
    botToken: token,
    courierChatId: integer(required(source, "COURIER_CHAT_ID"), "COURIER_CHAT_ID"),
    courierUserId: integer(required(source, "COURIER_USER_ID"), "COURIER_USER_ID", { positive: true }),
    backendUrl: httpUrl(source.BACKEND_URL?.trim() || "http://localhost:3000", "BACKEND_URL"),
    courierBotApiKey: apiKey,
    botMode: mode,
    webhookPort: port,
    webhookPath: path,
    publicWebhookUrl: publicWebhookUrlRaw
      ? httpUrl(publicWebhookUrlRaw, "PUBLIC_WEBHOOK_URL", true)
      : "",
    webhookSecretToken: webhookSecret,
  };
}
