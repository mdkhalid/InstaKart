import { prisma } from "../lib/prisma";
import { logger } from "../utils/logger";
import { emitToUser, emitToAdmin } from "./socket.service";

/** How long an unpaid online order may reserve stock before it is cancelled. */
const PENDING_ORDER_TTL_MINUTES =
  Number(process.env.PENDING_ORDER_TTL_MINUTES) || 30;

/** How often the sweeper runs. */
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Cancels online orders that were created but never paid for and restores
 * their stock. COD orders are ignored (they are confirmed immediately), and
 * orders that moved past PENDING/UNPAID are skipped.
 */
export async function cancelStalePendingOrders(): Promise<number> {
  const cutoff = new Date(Date.now() - PENDING_ORDER_TTL_MINUTES * 60 * 1000);

  const stale = await prisma.order.findMany({
    where: {
      status: "PENDING",
      paymentStatus: "UNPAID",
      paymentMethod: { not: "COD" },
      createdAt: { lt: cutoff },
    },
    select: {
      id: true,
      userId: true,
      storeId: true,
      items: { select: { productId: true, quantity: true } },
    },
  });

  let cancelled = 0;

  for (const order of stale) {
    try {
      const didCancel = await prisma.$transaction(async (tx) => {
        // Re-check inside the transaction: a payment may have been verified
        // between the query above and this point.
        const current = await tx.order.findUnique({
          where: { id: order.id },
          select: { status: true, paymentStatus: true },
        });
        if (
          !current ||
          current.status !== "PENDING" ||
          current.paymentStatus !== "UNPAID"
        ) {
          return false;
        }

        for (const item of order.items) {
          if (order.storeId) {
            await tx.storeProduct.updateMany({
              where: { storeId: order.storeId, productId: item.productId },
              data: { stock: { increment: item.quantity } },
            });
            const sp = await tx.storeProduct.findUnique({
              where: {
                storeId_productId: {
                  storeId: order.storeId,
                  productId: item.productId,
                },
              },
              select: { stock: true },
            });
            if (sp) {
              await tx.storeProduct.update({
                where: {
                  storeId_productId: {
                    storeId: order.storeId,
                    productId: item.productId,
                  },
                },
                data: { isAvailable: sp.stock > 0 },
              });
            }
          } else {
            await tx.product.updateMany({
              where: { id: item.productId },
              data: { stock: { increment: item.quantity } },
            });
            const product = await tx.product.findUnique({
              where: { id: item.productId },
              select: { stock: true },
            });
            if (product) {
              await tx.product.update({
                where: { id: item.productId },
                data: { isAvailable: product.stock > 0 },
              });
            }
          }
        }

        await tx.order.update({
          where: { id: order.id },
          data: {
            status: "CANCELLED",
            cancelledAt: new Date(),
            cancellationReason: "Payment not completed",
            statusHistory: {
              create: {
                status: "CANCELLED",
                note: `Auto-cancelled: payment not completed within ${PENDING_ORDER_TTL_MINUTES} minutes`,
              },
            },
          },
        });

        return true;
      });

      if (didCancel) {
        cancelled++;
        emitToUser(order.userId, "order:cancelled", {
          orderId: order.id,
          reason: "Payment not completed",
        });
        emitToAdmin("order:cancelled", { orderId: order.id });
      }
    } catch (error) {
      logger.error(`Failed to auto-cancel unpaid order ${order.id}:`, error);
    }
  }

  if (cancelled > 0) {
    logger.info(
      `Auto-cancelled ${cancelled} unpaid order(s) older than ${PENDING_ORDER_TTL_MINUTES} minutes`
    );
  }

  return cancelled;
}

/** Starts the periodic sweeper. Safe to call once during boot. */
export function startPendingOrderCleanup(): NodeJS.Timeout {
  const timer = setInterval(() => {
    cancelStalePendingOrders().catch((error) => {
      logger.error("Pending order cleanup failed:", error);
    });
  }, SWEEP_INTERVAL_MS);

  // Do not keep the process alive just for this timer (tests / graceful exit).
  timer.unref?.();
  return timer;
}
