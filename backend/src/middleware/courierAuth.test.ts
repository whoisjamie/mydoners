import { describe, expect, test } from "bun:test";
import type { NextFunction, Request, Response } from "express";
import { ForbiddenError } from "../errors/AppError";
import { requireCourierBot } from "./courierAuth";

function invoke(actor: Request["actor"]): unknown {
  let result: unknown = Symbol("not-called");
  const req = { actor } as Request;
  const next = ((err?: unknown) => {
    result = err;
  }) as NextFunction;

  requireCourierBot(req, {} as Response, next);
  return result;
}

describe("requireCourierBot", () => {
  test("allows the authenticated courier bot", () => {
    expect(invoke({ type: "bot", bot: "courier" })).toBeUndefined();
  });

  test.each([
    undefined,
    { type: "bot", bot: "customer" } as const,
    { type: "user", telegramId: 42 } as const,
    { type: "device", deviceId: 1, label: "kitchen" } as const,
  ])("rejects a non-courier actor before later route middleware", (actor) => {
    const result = invoke(actor);
    expect(result).toBeInstanceOf(ForbiddenError);
  });
});
