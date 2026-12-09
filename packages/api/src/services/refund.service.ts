import { prisma } from "../lib/prisma";
import { logger } from "../utils/logger";
import { getPaymentProvider, getRazorpay, getStripe } from "./payment.service";

export interface RefundResult {
  refundId: string | null;
  provider: string;
}

/**
 * Execute a refund against the original payment for an order.
 * Online payments (Razorpay/UPI, Stripe) are refunded via the gateway;
 * COD orders have no gateway to hit (recorded only).
 */
export const executeRefund = async (orderId: string, amount: number): Promise<RefundResult> => {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error(`Order not found for refund: ${orderId}`);

  const provider = getPaymentProvider(order.paymentMethod);

  // COD orders have no payment gateway to refund; online orders must have
  // been captured (paymentStatus PAID) before money can be returned.
  const canRefundOnline = provider !== "cod" && order.paymentStatus === "PAID";
  if (!canRefundOnline) {
    return { refundId: null, provider };
  }

  if (provider === "razorpay") {
    const rzp = getRazorpay();
    if (!rzp) {
      throw new Error("Razorpay refund skipped: gateway credentials are not configured");
    }
    const refund = await rzp.refunds.create({
      payment_id: order.paymentId as string,
      amount: Math.round(amount * 100),
    });
    logger.info(`Razorpay refund created for order ${order.orderNumber}: ${refund.id}`);
    return { refundId: refund.id, provider: "razorpay" };
  }

  if (provider === "stripe") {
    const stripe = getStripe();
    if (!stripe) {
      throw new Error("Stripe refund skipped: gateway credentials are not configured");
    }
    const refund = await stripe.refunds.create({
      payment_intent: order.paymentId as string,
      amount: Math.round(amount * 100),
    });
    logger.info(`Stripe refund created for order ${order.orderNumber}: ${refund.id}`);
    return { refundId: refund.id, provider: "stripe" };
  }

  return { refundId: null, provider: "cod" };
};
