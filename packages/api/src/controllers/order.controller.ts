import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { successResponse, errorResponse } from "../utils/response";
import { emitToAdmin, emitToUser } from "../services/socket.service";
import { sendOrderConfirmationEmail } from "../services/email.service";
import { checkAndNotifyLowStock } from "../services/lowStock.service";
import { logger } from "../utils/logger";

const FREE_DELIVERY_THRESHOLD = Number(process.env.FREE_DELIVERY_THRESHOLD) || 499;
const DELIVERY_FEE = Number(process.env.DELIVERY_FEE) || 40;
const TAX_RATE = Number(process.env.TAX_RATE) || 0.05;

/** Thrown inside checkout transactions; mapped to a 4xx client response. */
class CheckoutError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Pick the price/stock source: StoreProduct when storeId known, else Product. */
function buildItemMeta(product: any, sp: any) {
  return {
    unitPrice: sp ? (sp.salePrice || sp.price) : (product.salePrice || product.price),
    stock: sp ? sp.stock : product.stock,
    isAvailable: sp ? sp.isAvailable : product.isAvailable,
  };
}

export const createOrder = async (req: Request, res: Response) => {
  try {
    const { addressId, paymentMethod = "COD", couponCode, notes, estimatedDelivery: preferredDelivery, storeId: bodyStoreId } = req.body;
    const userId = req.user!.userId;

    // Get cart
    const cart = await prisma.cart.findUnique({
      where: { userId },
      include: { items: { take: 1 } },
    });

    if (!cart || cart.items.length === 0) {
      return errorResponse(res, "Cart is empty", 400);
    }

    const storeId = bodyStoreId || cart.storeId;

    // Fetch full cart with store products (if store-scoped)
    const fullCart = await prisma.cart.findUnique({
      where: { userId },
      include: {
        items: {
          include: {
            product: {
              select: {
                id: true, name: true, price: true, salePrice: true, stock: true, isAvailable: true,
                images: { take: 1, orderBy: { sortOrder: "asc" }, select: { url: true } },
                ...(storeId
                  ? { storeProducts: { where: { storeId }, select: { price: true, salePrice: true, stock: true, isAvailable: true } } }
                  : {}),
              } as any,
            },
          },
        },
      },
    });

    // Validate address
    const address = await prisma.address.findFirst({
      where: { id: addressId, userId },
    });
    if (!address) return errorResponse(res, "Invalid delivery address", 400);

    // Validate store serviceability: the address must fall inside the
    // selected store's delivery radius before stock is reserved for it.
    const store = storeId ? await prisma.store.findUnique({ where: { id: storeId } }) : null;
    if (storeId && !store) {
      return errorResponse(res, "Store not found", 404);
    }
    if (store) {
      const addressLat = address.lat;
      const addressLng = address.lng;
      if (addressLat != null && addressLng != null) {
        const distanceKm = haversineDistance(Number(addressLat), Number(addressLng), store.lat, store.lng);
        if (distanceKm > store.deliveryRadiusKm) {
          throw new CheckoutError(
            `Delivery address is outside the ${store.deliveryRadiusKm} km delivery radius of store "${store.name}". Please choose a store that delivers to your area.`,
            400
          );
        }
      }
    }

    // Validate stock and build order items
    const orderItems: any[] = [];
    for (const item of fullCart!.items) {
      const product = item.product;
      const sp = storeId ? (product as any).storeProducts?.[0] : null;
      const { unitPrice, stock, isAvailable } = buildItemMeta(product, sp);

      if (!isAvailable) {
        return errorResponse(res, `${product.name} is not available`, 400);
      }
      if (item.quantity > stock) {
        return errorResponse(res, `Insufficient stock for ${product.name}`, 400);
      }

      const p = product as any;
      orderItems.push({
        productId: p.id,
        productName: p.name,
        productImage: p.images?.[0]?.url || null,
        quantity: item.quantity,
        unitPrice: Number(unitPrice),
        totalPrice: Number(unitPrice) * item.quantity,
      });
    }

    // Calculate totals (discount/tax/total are finalized inside the checkout transaction)
    const subtotal = orderItems.reduce((sum: number, item: any) => sum + Number(item.totalPrice), 0);
    const deliveryFee = subtotal >= FREE_DELIVERY_THRESHOLD ? 0 : DELIVERY_FEE;

    const year = new Date().getFullYear();
    const estimatedDelivery = preferredDelivery
      ? new Date(preferredDelivery)
      : new Date(Date.now() + (30 + Math.floor(Math.random() * 30)) * 60 * 1000);

    // Create order in transaction
    const order = await prisma.$transaction(async (tx) => {
      const counter = await tx.orderCounter.upsert({
        where: { year },
        update: { lastValue: { increment: 1 } },
        create: { year, lastValue: 1 },
      });
      const orderNumber = `IM-${year}-${String(counter.lastValue).padStart(5, "0")}`;

      // Apply coupon (usageLimit enforced here so concurrent checkouts can't exceed it)
      let discount = 0;
      if (couponCode) {
        const coupon = await tx.coupon.findUnique({ where: { code: couponCode.toUpperCase() } });
        const isValid =
          coupon &&
          coupon.isActive &&
          (!coupon.expiresAt || coupon.expiresAt > new Date()) &&
          (!coupon.minOrderAmount || subtotal >= Number(coupon.minOrderAmount)) &&
          (!coupon.usageLimit || coupon.usedCount < coupon.usageLimit);

        // Never silently drop a coupon the customer saw at checkout: the
        // payment amount would then be higher than the displayed total.
        if (!coupon || !isValid) {
          throw new CheckoutError("This coupon is no longer valid. Please remove it and try again.");
        }

        const rawDiscount =
          coupon.discountType === "PERCENTAGE"
            ? (subtotal * Number(coupon.discountValue)) / 100
            : Number(coupon.discountValue);
        const cappedDiscount =
          coupon.discountType === "PERCENTAGE" && coupon.maxDiscount
            ? Math.min(rawDiscount, Number(coupon.maxDiscount))
            : rawDiscount;
        discount = Math.max(0, Math.min(cappedDiscount, subtotal));

        await tx.coupon.update({
          where: { id: coupon.id },
          data: { usedCount: { increment: 1 } },
        });
      }

      const tax = (subtotal - discount) * TAX_RATE;
      const total = subtotal + deliveryFee - discount + tax;

      // Decrement stock conditionally (from StoreProduct or Product) to prevent oversell
      for (const item of fullCart!.items) {
        const p = item.product as any;
        const sp = storeId ? p.storeProducts?.[0] : null;

        if (storeId && sp) {
          const decremented = await tx.storeProduct.updateMany({
            where: { storeId, productId: p.id, stock: { gte: item.quantity } },
            data: { stock: { decrement: item.quantity } },
          });
          if (decremented.count === 0) throw new CheckoutError(`Insufficient stock for ${p.name}`);
          const after = await tx.storeProduct.findUnique({
            where: { storeId_productId: { storeId, productId: p.id } },
          });
          await tx.storeProduct.update({
            where: { storeId_productId: { storeId, productId: p.id } },
            data: { isAvailable: after!.stock > 0 },
          });
        } else {
          const decremented = await tx.product.updateMany({
            where: { id: p.id, stock: { gte: item.quantity } },
            data: { stock: { decrement: item.quantity } },
          });
          if (decremented.count === 0) throw new CheckoutError(`Insufficient stock for ${p.name}`);
          const after = await tx.product.findUnique({ where: { id: p.id } });
          await tx.product.update({
            where: { id: p.id },
            data: { isAvailable: after!.stock > 0 },
          });
        }
      }

      const newOrder = await tx.order.create({
        data: {
          orderNumber,
          userId,
          addressId,
          storeId: storeId || null,
          status: paymentMethod === "COD" ? "CONFIRMED" : "PENDING",
          subtotal,
          deliveryFee,
          discount,
          tax,
          total,
          paymentMethod,
          paymentStatus: "UNPAID",
          couponCode: couponCode || null,
          notes,
          estimatedDelivery,
          items: {
            create: orderItems.map((item: any) => ({
              productId: item.productId,
              productName: item.productName,
              productImage: item.productImage,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              totalPrice: item.totalPrice,
            })),
          },
          statusHistory: {
            create: {
              status: paymentMethod === "COD" ? "CONFIRMED" : "PENDING",
              note: paymentMethod === "COD" ? "Order confirmed (COD)" : "Order placed",
            },
          },
        },
        include: {
          items: true,
          address: true,
          statusHistory: { orderBy: { createdAt: "asc" } },
        },
      });

      return newOrder;
    });

    // Clear cart
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });

    // Remove ordered products from wishlist
    const orderedProductIds = orderItems.map((i: any) => i.productId);
    await prisma.wishlistItem.deleteMany({
      where: {
        productId: { in: orderedProductIds },
        wishlist: { userId },
      },
    });

    // Send confirmation email
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (user) {
      sendOrderConfirmationEmail(
        user.email,
        user.firstName,
        order.orderNumber,
        orderItems.map((i: any) => ({ name: i.productName, quantity: i.quantity, price: Number(i.unitPrice) })),
        Number(order.total),
        estimatedDelivery.toISOString()
      ).catch(() => {});
    }

    // Emit socket events
    emitToAdmin("order:new", { order });
    emitToUser(userId, "order:confirmed", { orderId: order.id, estimatedDelivery });

    // Check for low stock after order (stock was decremented)
    checkAndNotifyLowStock(storeId);

    return successResponse(res, {
      ...order,
      subtotal: Number(order.subtotal),
      deliveryFee: Number(order.deliveryFee),
      discount: Number(order.discount),
      tax: Number(order.tax),
      total: Number(order.total),
    }, "Order placed successfully", 201);
  } catch (error) {
    if (error instanceof CheckoutError) {
      return errorResponse(res, error.message, error.status);
    }
    logger.error("Create order error:", error);
    return errorResponse(res, "Failed to create order", 500);
  }
};

export const getMyOrders = async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 10, 50);
    const skip = (page - 1) * limit;

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where: { userId: req.user!.userId },
        include: {
          items: true,
          statusHistory: { orderBy: { createdAt: "desc" }, take: 1 },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.order.count({ where: { userId: req.user!.userId } }),
    ]);

    const enriched = orders.map((o) => ({
      ...o,
      subtotal: Number(o.subtotal),
      deliveryFee: Number(o.deliveryFee),
      discount: Number(o.discount),
      tax: Number(o.tax),
      total: Number(o.total),
      items: o.items.map((i) => ({ ...i, unitPrice: Number(i.unitPrice), totalPrice: Number(i.totalPrice) })),
    }));

    return successResponse(res, {
      orders: enriched,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    logger.error("Get my orders error:", error);
    return errorResponse(res, "Failed to get orders", 500);
  }
};

export const getOrder = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const order = await prisma.order.findFirst({
      where: { id, userId: req.user!.userId },
      include: {
        items: true,
        address: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
        deliveryAssignment: {
          include: {
            deliveryPerson: {
              select: { firstName: true, lastName: true, phone: true, vehicleType: true, vehicleNumber: true },
            },
          },
        },
      },
    });

    if (!order) return errorResponse(res, "Order not found", 404);

    return successResponse(res, {
      ...order,
      subtotal: Number(order.subtotal),
      deliveryFee: Number(order.deliveryFee),
      discount: Number(order.discount),
      tax: Number(order.tax),
      total: Number(order.total),
      items: order.items.map((i) => ({ ...i, unitPrice: Number(i.unitPrice), totalPrice: Number(i.totalPrice) })),
    });
  } catch (error) {
    logger.error("Get order error:", error);
    return errorResponse(res, "Failed to get order", 500);
  }
};

export const getReorderPreview = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;

    const order = await prisma.order.findFirst({
      where: { id, userId },
      include: { items: true },
    });

    if (!order) return errorResponse(res, "Order not found", 404);

    const storeId = order.storeId;
    const productIds = order.items.map((i) => i.productId);
    const products = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true,
        name: true,
        slug: true,
        price: true,
        salePrice: true,
        stock: true,
        isAvailable: true,
        isActive: true,
        unit: true,
        images: {
          take: 1,
          orderBy: { sortOrder: "asc" },
          select: { url: true, altText: true },
        },
        ...(storeId
          ? { storeProducts: { where: { storeId }, select: { price: true, salePrice: true, stock: true, isAvailable: true } } }
          : {}),
      } as any,
    });

    const productMap = new Map(products.map((p: any) => [p.id, p]));

    const available: any[] = [];
    const unavailable: any[] = [];

    for (const item of order.items) {
      const product: any = productMap.get(item.productId);
      const sp = storeId ? product?.storeProducts?.[0] : null;
      const { unitPrice, stock, isAvailable } = product
        ? buildItemMeta(product, sp)
        : { unitPrice: 0, stock: 0, isAvailable: false };

      if (!product || !product.isActive) {
        unavailable.push({
          productId: item.productId,
          name: item.productName,
          reason: "DISCONTINUED",
        });
        continue;
      }

      if (!isAvailable || stock <= 0) {
        unavailable.push({
          productId: item.productId,
          name: product.name,
          reason: "OUT_OF_STOCK",
          currentStock: 0,
        });
        continue;
      }

      const currentPrice = Number(unitPrice);
      const maxQty = Math.min(item.quantity, stock);

      available.push({
        productId: product.id,
        name: product.name,
        slug: product.slug,
        imageUrl: product.images?.[0]?.url || item.productImage || null,
        altText: product.images?.[0]?.altText || null,
        unit: product.unit,
        currentPrice,
        originalPrice: Number(product.price),
        priceChanged: currentPrice !== Number(item.unitPrice),
        previousUnitPrice: Number(item.unitPrice),
        availableStock: stock,
        originalQuantity: item.quantity,
        maxQuantity: maxQty,
        isAvailable: true,
      });
    }

    return successResponse(res, {
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderedAt: order.createdAt,
      items: available,
      unavailableItems: unavailable,
      summary: {
        totalItems: order.items.length,
        availableCount: available.length,
        unavailableCount: unavailable.length,
        canFulfillFully: unavailable.length === 0,
      },
    });
  } catch (error) {
    logger.error("Get reorder preview error:", error);
    return errorResponse(res, "Failed to build reorder preview", 500);
  }
};

export const cancelOrder = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;

    const order = await prisma.order.findFirst({
      where: { id, userId: req.user!.userId },
      include: { items: true },
    });

    if (!order) return errorResponse(res, "Order not found", 404);
    if (order.status !== "PENDING" && order.status !== "CONFIRMED") {
      return errorResponse(res, "Order cannot be cancelled at current status", 400);
    }

    // Never cancel a captured online payment without going through a refund.
    if (order.paymentStatus === "PAID") {
      return errorResponse(
        res,
        "Paid orders cannot be cancelled online. Please contact support for a refund.",
        400
      );
    }

    const storeId = order.storeId;

    const updatedOrder = await prisma.$transaction(async (tx) => {
      // Restore stock (StoreProduct or Product)
      for (const item of order.items) {
        if (storeId) {
          await tx.storeProduct.update({
            where: { storeId_productId: { storeId, productId: item.productId } },
            data: { stock: { increment: item.quantity } },
          });
        } else {
          await tx.product.update({
            where: { id: item.productId },
            data: { stock: { increment: item.quantity } },
          });
        }
      }

      return tx.order.update({
        where: { id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: reason || null,
          statusHistory: {
            create: { status: "CANCELLED", note: reason || "Cancelled by customer" },
          },
        },
        include: { items: true, statusHistory: { orderBy: { createdAt: "asc" } } },
      });
    });

    emitToUser(req.user!.userId, "order:cancelled", { orderId: id, reason });
    emitToAdmin("order:cancelled", { orderId: id });

    return successResponse(res, updatedOrder, "Order cancelled");
  } catch (error) {
    logger.error("Cancel order error:", error);
    return errorResponse(res, "Failed to cancel order", 500);
  }
};
