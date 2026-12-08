import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { ConflictError, ValidationError } from "../errors/AppError";
import { asyncHandler, errorHandler } from "./errorHandler";
import { requireCourierBot } from "./courierAuth";
import {
  createImageUpload,
  cleanupUploadedFileOnError,
  hasValidImageSignature,
  validateUploadedImage,
  validatedImageExtension,
} from "./upload";

describe("validatedImageExtension", () => {
  test.each([
    ["image/jpeg", "proof.JPG", ".jpg"],
    ["image/jpeg", "proof.jpeg", ".jpg"],
    ["image/png", "menu.png", ".png"],
    ["image/webp", "menu.WEBP", ".webp"],
  ])("accepts supported matching metadata", (mimetype, originalname, expected) => {
    expect(validatedImageExtension({ mimetype, originalname })).toBe(expected);
  });

  test.each([
    ["image/jpeg", "payload.html"],
    ["text/html", "payload.jpg"],
    ["image/svg+xml", "payload.svg"],
    ["image/png", "payload.jpg"],
    ["image/jpeg", "payload"],
  ])("rejects unsupported or mismatched metadata", (mimetype, originalname) => {
    expect(() => validatedImageExtension({ mimetype, originalname })).toThrow(ValidationError);
  });
});

describe("hasValidImageSignature", () => {
  test("recognizes JPEG, PNG, and WebP signatures", () => {
    expect(hasValidImageSignature(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg")).toBe(true);
    expect(
      hasValidImageSignature(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png"),
    ).toBe(true);
    expect(hasValidImageSignature(Buffer.from("RIFF0000WEBP", "ascii"), "image/webp")).toBe(true);
  });

  test("rejects spoofed and unsupported content", () => {
    const html = Buffer.from("<html>not an image</html>");
    expect(hasValidImageSignature(html, "image/jpeg")).toBe(false);
    expect(hasValidImageSignature(html, "image/png")).toBe(false);
    expect(hasValidImageSignature(html, "image/webp")).toBe(false);
    expect(hasValidImageSignature(html, "image/svg+xml")).toBe(false);
  });
});

describe("secure upload middleware chain", () => {
  test("rejects non-couriers before Multer creates a file", async () => {
    const destination = await mkdtemp(join(tmpdir(), "mydoners-upload-auth-"));
    const upload = createImageUpload(destination, "order", "orderId");
    const app = express();
    let controllerReached = false;

    app.post(
      "/orders/:orderId/delivery-proof",
      (req: Request, _res: Response, next: NextFunction) => {
        req.actor = { type: "user", telegramId: 42 };
        next();
      },
      requireCourierBot,
      upload.single("photo"),
      (_req, res) => {
        controllerReached = true;
        res.sendStatus(204);
      },
    );
    app.use(errorHandler);

    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const port = (server.address() as AddressInfo).port;
      const form = new FormData();
      form.append("photo", new Blob([Uint8Array.from([0xff, 0xd8, 0xff])], { type: "image/jpeg" }), "proof.jpg");

      const response = await fetch(`http://127.0.0.1:${port}/orders/1/delivery-proof`, {
        method: "POST",
        body: form,
      });

      expect(response.status).toBe(403);
      expect(controllerReached).toBe(false);
      expect(await readdir(destination)).toEqual([]);
    } finally {
      server.close();
      await rm(destination, { recursive: true });
    }
  });

  test("deletes content whose bytes do not match its declared image type", async () => {
    const destination = await mkdtemp(join(tmpdir(), "mydoners-upload-content-"));
    const upload = createImageUpload(destination, "order", "orderId");
    const app = express();
    let controllerReached = false;

    app.post(
      "/orders/:orderId/delivery-proof",
      (req: Request, _res: Response, next: NextFunction) => {
        req.actor = { type: "bot", bot: "courier" };
        next();
      },
      requireCourierBot,
      upload.single("photo"),
      validateUploadedImage,
      (_req, res) => {
        controllerReached = true;
        res.sendStatus(204);
      },
    );
    app.use(errorHandler);

    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const port = (server.address() as AddressInfo).port;
      const form = new FormData();
      form.append("photo", new Blob(["<html>not a jpeg</html>"], { type: "image/jpeg" }), "proof.jpg");

      const response = await fetch(`http://127.0.0.1:${port}/orders/1/delivery-proof`, {
        method: "POST",
        body: form,
      });

      expect(response.status).toBe(400);
      expect(controllerReached).toBe(false);
      expect(await readdir(destination)).toEqual([]);
    } finally {
      server.close();
      await rm(destination, { recursive: true });
    }
  });

  test.each([
    ["wrong cash code", new ValidationError("Tasdiqlash kodi mos kelmadi"), 400],
    [
      "invalid order status",
      new ConflictError("Buyurtma holatini READY_FOR_DELIVERY dan DELIVERED ga o'zgartirib bo'lmaydi"),
      409,
    ],
    [
      "cash-code attempt lockout",
      new ValidationError(
        "Kod urinishlari juda ko'p — yetkazishni tasdiqlash uchun restoranga qo'ng'iroq qiling",
      ),
      400,
    ],
  ])("deletes a valid proof after downstream %s rejection", async (_case, rejection, expectedStatus) => {
    const destination = await mkdtemp(join(tmpdir(), "mydoners-upload-rejected-"));
    const upload = createImageUpload(destination, "order", "orderId");
    const app = express();

    app.post(
      "/orders/:orderId/delivery-proof",
      (req: Request, _res: Response, next: NextFunction) => {
        req.actor = { type: "bot", bot: "courier" };
        next();
      },
      requireCourierBot,
      upload.single("photo"),
      validateUploadedImage,
      asyncHandler(async () => {
        throw rejection;
      }),
      cleanupUploadedFileOnError,
    );
    app.use(errorHandler);

    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const port = (server.address() as AddressInfo).port;
      const form = new FormData();
      form.append("photo", new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" }), "proof.jpg");

      const response = await fetch(`http://127.0.0.1:${port}/orders/1/delivery-proof`, {
        method: "POST",
        body: form,
      });

      expect(response.status).toBe(expectedStatus);
      expect(await readdir(destination)).toEqual([]);
    } finally {
      server.close();
      await rm(destination, { recursive: true });
    }
  });

  test("keeps a valid proof when downstream processing succeeds", async () => {
    const destination = await mkdtemp(join(tmpdir(), "mydoners-upload-success-"));
    const upload = createImageUpload(destination, "order", "orderId");
    const app = express();

    app.post(
      "/orders/:orderId/delivery-proof",
      (req: Request, _res: Response, next: NextFunction) => {
        req.actor = { type: "bot", bot: "courier" };
        next();
      },
      requireCourierBot,
      upload.single("photo"),
      validateUploadedImage,
      asyncHandler(async (_req, res) => {
        res.sendStatus(204);
      }),
      cleanupUploadedFileOnError,
    );
    app.use(errorHandler);

    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const port = (server.address() as AddressInfo).port;
      const form = new FormData();
      form.append("photo", new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" }), "proof.jpg");

      const response = await fetch(`http://127.0.0.1:${port}/orders/1/delivery-proof`, {
        method: "POST",
        body: form,
      });

      expect(response.status).toBe(204);
      expect(await readdir(destination)).toHaveLength(1);
    } finally {
      server.close();
      await rm(destination, { recursive: true });
    }
  });
});
