import type { NextFunction, Request, Response } from "express";
import { ForbiddenError } from "../errors/AppError";

/**
 * Route-level authorization for endpoints reserved for the courier bot.
 *
 * Keep this middleware before any body parser that can persist data (notably
 * Multer). Controller assertions are still useful as defense in depth, but
 * they run too late to prevent an unauthorized upload from reaching disk.
 */
export function requireCourierBot(req: Request, _res: Response, next: NextFunction): void {
  if (!(req.actor?.type === "bot" && req.actor.bot === "courier")) {
    next(new ForbiddenError("Faqat kuryer bot uchun"));
    return;
  }

  next();
}
