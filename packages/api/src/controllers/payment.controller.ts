import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { successResponse, errorResponse } from "../utils/response";
import { logger } from "../utils/logger";
import {
  createPaymentIntent,
  verifyPayment,
  handleRazorpayWebhook,
  handleStripeWebhook,
  PaymentMethod,
} from "../services/payment.service";

export const createPayment = async (req: Request, res: Response) => {
  try {
    const { orderId, method = "RAZORPAY" } = req.body;

    const order = await prisma.order.findFirst({
      where: { id: orderId, userId: req.user!.userId },
    });

    if (!order) return errorResponse(res, "Order not found", 404);

    if (order.status === "CANCELLED" || order.status === "REFUNDED") {
      return errorResponse(res, "Cannot pay for a cancelled order", 400);
    }

    if (order.paymentStatus === "PAID") {
      return errorResponse(res, "Order already paid", 400);
    }

    const paymentIntent = await createPaymentIntent(
      Number(order.total),
      "INR",
      { orderId: order.id, userId: req.user!.userId },
      method as PaymentMethod
    );

    return successResponse(res, {
      paymentId: paymentIntent.id,
      amount: paymentIntent.amount,
      currency: paymentIntent.currency,
      provider: paymentIntent.provider,
      clientSecret: paymentIntent.clientSecret,
      orderId: paymentIntent.orderId,
    });
  } catch (error) {
    logger.error("Create payment error:", error);
    return errorResponse(res, "Failed to create payment", 500);
  }
};

export const verifyPaymentStatus = async (req: Request, res: Response) => {
  try {
    const { paymentId, razorpayOrderId, orderId, method = "RAZORPAY" } = req.body;

    if (!paymentId || !orderId) {
      return errorResponse(res, "paymentId and orderId are required", 400);
    }

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.userId !== req.user!.userId) {
      return errorResponse(res, "Order not found", 404);
    }

    if (order.status === "CANCELLED" || order.status === "REFUNDED") {
      return errorResponse(res, "Cannot pay for a cancelled order", 400);
    }

    const result = await verifyPayment(paymentId, razorpayOrderId, method as PaymentMethod);

    if (!result.success) {
      return errorResponse(res, result.error || "Payment verification failed", 400);
    }

    if (result.orderId && result.orderId !== order.id) {
      return errorResponse(res, "Payment does not belong to this order", 400);
    }

    if (result.amount != null && Math.abs(Number(order.total) - result.amount) > 0.01) {
      return errorResponse(res, "Payment amount does not match order total", 400);
    }

    if (order.paymentStatus === "PAID") {
      return successResponse(res, result, "Payment already verified");
    }

    await prisma.order.update({
      where: { id: orderId },
      data: {
        paymentStatus: "PAID",
        paymentId: result.paymentId,
        status: "CONFIRMED",
      },
    });

    return successResponse(res, result, "Payment verified successfully");
  } catch (error) {
    logger.error("Verify payment error:", error);
    return errorResponse(res, "Failed to verify payment", 500);
  }
};

export const handleWebhook = async (req: Request, res: Response) => {
  try {
    const signature =
      req.headers["x-razorpay-signature"] || req.headers["stripe-signature"];

    if (!signature) {
      return errorResponse(res, "Missing signature header", 400);
    }

    const rawBody = (req as any).rawBody as Buffer | undefined;
    if (!rawBody) {
      return errorResponse(res, "Webhook body unavailable", 400);
    }

    let result: any = null;

    if (req.headers["x-razorpay-signature"]) {
      result = await handleRazorpayWebhook(rawBody, signature as string);
    } else if (req.headers["stripe-signature"]) {
      result = await handleStripeWebhook(rawBody, signature as string);
    }

    if (!result) {
      return successResponse(res, null, "Webhook received (no action)");
    }

    if (result.success && result.orderId) {
      const order = await prisma.order.findUnique({ where: { id: result.orderId } });

      if (!order) {
        logger.warn(`Webhook for unknown order: ${result.orderId}`);
        return successResponse(res, null, "Webhook received (order not found)");
      }

      if (result.amount != null && Math.abs(Number(order.total) - result.amount) > 0.01) {
        logger.warn(
          `Webhook amount mismatch for order ${order.id}: expected ${order.total}, got ${result.amount}`
        );
        return successResponse(res, null, "Webhook received (amount mismatch)");
      }

      if (order.paymentStatus !== "PAID") {
        if (order.status === "CANCELLED" || order.status === "REFUNDED") {
          // Money was captured after the order was cancelled. Record the
          // payment but do not revive the order; it needs a manual refund.
          logger.warn(
            `Payment captured for cancelled order ${order.id}; refund required`
          );
          await prisma.order.update({
            where: { id: order.id },
            data: { paymentStatus: "PAID", paymentId: result.paymentId },
          });
        } else {
          await prisma.order.update({
            where: { id: order.id },
            data: {
              paymentStatus: "PAID",
              paymentId: result.paymentId,
              status: "CONFIRMED",
            },
          });
        }
      }
    }

    return successResponse(res, result, "Webhook processed");
  } catch (error) {
    logger.error("Webhook error:", error);
    return errorResponse(res, "Webhook processing failed", 500);
  }
};