import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { ValidationError } from "../errors/AppError";

// Local disk storage — matches the roadmap's Phase 3 deployment (single VPS,
// no object storage service provisioned). Revisit if MyDoners ever needs
// multi-server deployment, since local disk wouldn't be shared across nodes.
const uploadDir = path.join(process.cwd(), "uploads", "delivery-proof");

const IMAGE_EXTENSIONS = {
  "image/jpeg": new Set([".jpg", ".jpeg"]),
  "image/png": new Set([".png"]),
  "image/webp": new Set([".webp"]),
} as const;

type SupportedImageMime = keyof typeof IMAGE_EXTENSIONS;

const CANONICAL_EXTENSION: Record<SupportedImageMime, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

function supportedImageMime(mime: string): mime is SupportedImageMime {
  return Object.prototype.hasOwnProperty.call(IMAGE_EXTENSIONS, mime);
}

/**
 * Validates the client-declared MIME type and filename extension together.
 * The returned extension is server-controlled and is the only extension ever
 * used in a persisted filename.
 */
export function validatedImageExtension(file: Pick<Express.Multer.File, "mimetype" | "originalname">): string {
  const mime = file.mimetype.toLowerCase();
  const extension = path.extname(file.originalname).toLowerCase();

  if (!supportedImageMime(mime)) {
    throw new ValidationError("Faqat JPG, PNG yoki WebP rasm fayli qabul qilinadi");
  }

  const allowedExtensions: ReadonlySet<string> = IMAGE_EXTENSIONS[mime];
  if (!allowedExtensions.has(extension)) {
    throw new ValidationError("Faqat JPG, PNG yoki WebP rasm fayli qabul qilinadi");
  }

  return CANONICAL_EXTENSION[mime];
}

/** Verifies the file bytes instead of trusting multipart metadata alone. */
export function hasValidImageSignature(bytes: Uint8Array, mime: string): boolean {
  if (mime === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  if (mime === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return signature.every((value, index) => bytes[index] === value);
  }

  if (mime === "image/webp") {
    return (
      bytes.length >= 12 &&
      Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" &&
      Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP"
    );
  }

  return false;
}

export function createImageUpload(destination: string, prefix: string, idParam: string) {
  return multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        // Lazily create the directory so importing this module has no
        // filesystem side effects (and startup does not fail on a read-only
        // deployment that never uses uploads).
        fs.mkdir(destination, { recursive: true }, (err) => cb(err, destination));
      },
      filename: (req, file, cb) => {
        try {
          const rawId = req.params[idParam];
          const id = typeof rawId === "string" && /^\d+$/.test(rawId) ? rawId : "unknown";
          cb(null, `${prefix}-${id}-${Date.now()}-${randomUUID()}${validatedImageExtension(file)}`);
        } catch (err) {
          cb(err as Error, "");
        }
      },
    }),
    fileFilter: (_req, file, cb) => {
      try {
        validatedImageExtension(file);
        cb(null, true);
      } catch (err) {
        cb(err as Error);
      }
    },
    limits: {
      fileSize: 10 * 1024 * 1024,
      files: 1,
      fields: 4,
      parts: 5,
    },
  });
}

export const deliveryProofUpload = createImageUpload(uploadDir, "order", "orderId");

const productImageDir = path.join(process.cwd(), "uploads", "products");

export const productImageUpload = createImageUpload(productImageDir, "product", "productId");

export async function validateUploadedImage(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const file = req.file;
  if (!file) {
    next();
    return;
  }

  try {
    const handle = await fs.promises.open(file.path, "r");
    const header = Buffer.alloc(12);
    try {
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      if (!hasValidImageSignature(header.subarray(0, bytesRead), file.mimetype)) {
        throw new ValidationError("Rasm faylining tarkibi uning turiga mos kelmaydi");
      }
    } finally {
      await handle.close();
    }
    next();
  } catch (err) {
    await fs.promises.unlink(file.path).catch(() => undefined);
    req.file = undefined;
    next(err);
  }
}

/**
 * Route-scoped error middleware for disk uploads.
 *
 * Multer persists the file before the controller runs. If later business
 * validation rejects the request (wrong cash code, invalid order status,
 * attempt lockout, etc.), remove that unreferenced file before forwarding the
 * original error. Successful requests never reach error middleware, so their
 * persisted proof remains untouched.
 */
export function cleanupUploadedFileOnError(
  err: unknown,
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const file = req.file;
  if (!file) {
    next(err);
    return;
  }

  // Clear the request reference immediately so another error boundary cannot
  // attempt to delete the same path while the asynchronous unlink is pending.
  req.file = undefined;
  fs.unlink(file.path, (cleanupError) => {
    if (cleanupError && (cleanupError as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(`Failed to remove rejected upload ${file.filename}:`, cleanupError);
    }
    next(err);
  });
}
