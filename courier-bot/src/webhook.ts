import { timingSafeEqual } from "node:crypto";

export type TelegramUpdateHandler = (request: Request) => Response | Promise<Response>;

function secretMatches(received: string | null, expected: string): boolean {
  if (received === null) return false;
  const receivedBytes = Buffer.from(received);
  const expectedBytes = Buffer.from(expected);
  return receivedBytes.length === expectedBytes.length && timingSafeEqual(receivedBytes, expectedBytes);
}

export function createWebhookRequestHandler(options: {
  path: string;
  secretToken: string;
  handleUpdate: TelegramUpdateHandler;
}): TelegramUpdateHandler {
  return async (request) => {
    const url = new URL(request.url);
    if (url.pathname !== options.path) return new Response("Not found", { status: 404 });
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

    if (!secretMatches(request.headers.get("x-telegram-bot-api-secret-token"), options.secretToken)) {
      return new Response("Unauthorized", { status: 401 });
    }
    return options.handleUpdate(request);
  };
}
