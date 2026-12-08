import path from "path";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import { rateLimiter } from "./middleware/rateLimit.middleware";
import { errorHandler } from "./middleware/error.middleware";

import authRoutes from "./routes/auth.routes";
import userRoutes from "./routes/user.routes";
import productRoutes from "./routes/product.routes";
import categoryRoutes from "./routes/category.routes";
import cartRoutes from "./routes/cart.routes";
import orderRoutes from "./routes/order.routes";
import paymentRoutes from "./routes/payment.routes";
import adminRoutes from "./routes/admin.routes";
import wishlistRoutes from "./routes/wishlist.routes";
import reviewRoutes from "./routes/review.routes";
import suggestionRoutes from "./routes/suggestion.routes";
import uploadRoutes from "./routes/upload.routes";
import storeRoutes from "./routes/store.routes";

const app = express();

// Behind a reverse proxy / load balancer, rate limiting and logging need the
// real client IP from X-Forwarded-For. TRUST_PROXY=1 for one proxy hop.
if (process.env.TRUST_PROXY) {
  const value = process.env.TRUST_PROXY;
  app.set(
    "trust proxy",
    value === "true" ? 1 : Number.isNaN(Number(value)) ? value : Number(value)
  );
}

// Security
app.use(helmet());
app.use(
  cors({
    origin: process.env.NODE_ENV === "production"
      ? (process.env.CLIENT_URL
          ? process.env.CLIENT_URL.split(",").map((s) => s.trim()).filter(Boolean)
          : ["http://localhost:3000", "http://localhost:3001"])
      : true,
    credentials: true,
  })
);
app.use(rateLimiter);

// Parsing
// Payment webhooks must see the exact raw body (signature verification),
// so we capture it before JSON parsing for the webhook route only.
app.use(
  express.json({
    limit: "10mb",
    verify: (req: any, _res, buf) => {
      if (req.originalUrl.startsWith("/api/v1/payments/webhook")) {
        req.rawBody = Buffer.from(buf);
      }
    },
  })
);
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Serve local uploads (avatars, etc.)
app.use("/uploads", express.static(path.join(__dirname, "..", "uploads")));

// Logging
if (process.env.NODE_ENV !== "production") {
  app.use(morgan("dev"));
}

// Health check
app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// API Routes
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/users", userRoutes);
app.use("/api/v1/products", productRoutes);
app.use("/api/v1/categories", categoryRoutes);
app.use("/api/v1/cart", cartRoutes);
app.use("/api/v1/orders", orderRoutes);
app.use("/api/v1/payments", paymentRoutes);
app.use("/api/v1/admin", adminRoutes);
app.use("/api/v1/wishlist", wishlistRoutes);
app.use("/api/v1/reviews", reviewRoutes);
app.use("/api/v1/suggestions", suggestionRoutes);
app.use("/api/v1/upload", uploadRoutes);
app.use("/api/v1/stores", storeRoutes);

// Unknown route
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

// Error handler (must be last)
app.use(errorHandler);

export default app;
