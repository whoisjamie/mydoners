import { Router } from "express";
import { orderController } from "../controllers/orderController";
import { requireAuth } from "../middleware/auth";
import { requireCourierBot } from "../middleware/courierAuth";
import { asyncHandler } from "../middleware/errorHandler";
import {
  cleanupUploadedFileOnError,
  deliveryProofUpload,
  validateUploadedImage,
} from "../middleware/upload";

export const orderRoutes = Router();

orderRoutes.get("/", requireAuth, asyncHandler(orderController.list));
// Static path must be registered before "/:orderId" or Express matches it
// as an orderId.
orderRoutes.get("/courier-queue", requireAuth, requireCourierBot, asyncHandler(orderController.courierQueue));
orderRoutes.get("/mine", requireAuth, asyncHandler(orderController.mine));
orderRoutes.get("/today-summary", requireAuth, asyncHandler(orderController.todaySummary));
orderRoutes.get("/today-history", requireAuth, asyncHandler(orderController.todayHistory));
orderRoutes.post(
  "/:orderId/courier-notified",
  requireAuth,
  requireCourierBot,
  asyncHandler(orderController.markCourierNotified),
);
orderRoutes.post("/", requireAuth, asyncHandler(orderController.create));
orderRoutes.get("/:orderId", requireAuth, asyncHandler(orderController.get));
orderRoutes.patch("/:orderId/status", requireAuth, asyncHandler(orderController.updateStatus));
orderRoutes.get("/:orderId/risk", requireAuth, asyncHandler(orderController.getRisk));
orderRoutes.get("/:orderId/courier-location", requireAuth, asyncHandler(orderController.courierLocation));
orderRoutes.post("/:orderId/rating", requireAuth, asyncHandler(orderController.rate));
orderRoutes.post(
  "/:orderId/delivery-proof",
  requireAuth,
  // Role authorization must precede Multer: rejected users must never be
  // able to create a file in the delivery-proof directory.
  requireCourierBot,
  deliveryProofUpload.single("photo"),
  validateUploadedImage,
  asyncHandler(orderController.deliveryProof),
  cleanupUploadedFileOnError,
);
