import http from "http";
import app from "./app";
import { initSocket } from "./services/socket.service";
import { prisma } from "./lib/prisma";
import { logger } from "./utils/logger";
import {
  cancelStalePendingOrders,
  startPendingOrderCleanup,
} from "./services/pendingOrders.service";

const PORT = process.env.PORT || 4000;

// Fail fast on missing critical configuration in production
if (process.env.NODE_ENV === "production") {
  const required = ["DATABASE_URL", "JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET", "CLIENT_URL"];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    logger.error(`Missing required environment variables: ${missing.join(", ")}`);
    process.exit(1);
  }
}

const server = http.createServer(app);

// Initialize Socket.io
initSocket(server);

server.listen(PORT, async () => {
  try {
    await prisma.$connect();
    logger.info(`✅ API server running on http://localhost:${PORT}`);
    logger.info(` Health check: http://localhost:${PORT}/health`);

    // Cancel unpaid online orders so abandoned checkouts stop holding stock.
    startPendingOrderCleanup();
    cancelStalePendingOrders().catch((error) => {
      logger.error("Initial pending order cleanup failed:", error);
    });
  } catch (error) {
    logger.error("Failed to connect to database:", error);
    process.exit(1);
  }
});

// Graceful shutdown
const shutdown = async () => {
  logger.info("Shutting down gracefully...");
  server.close(async () => {
    await prisma.$disconnect();
    logger.info("Database disconnected, server closed");
    process.exit(0);
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// Never let an unhandled error take the process down silently. An uncaught
// exception leaves the process in an undefined state, so log it and exit;
// the process manager / container restart policy brings us back up.
process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled promise rejection:", reason);
});

process.on("uncaughtException", (error) => {
  logger.error("Uncaught exception:", error);
  process.exit(1);
});
