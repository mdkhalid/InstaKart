import { Router } from "express";
import { authenticate } from "../middleware/auth.middleware";
import { paymentLimiter } from "../middleware/rateLimit.middleware";
import { createPayment, verifyPaymentStatus, handleWebhook } from "../controllers/payment.controller";

const router = Router();

router.post("/create", authenticate, paymentLimiter, createPayment);
router.post("/verify", authenticate, paymentLimiter, verifyPaymentStatus);
router.post("/webhook", handleWebhook);

export default router;