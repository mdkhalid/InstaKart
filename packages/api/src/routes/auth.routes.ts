import { Router } from "express";
import { register, login, refresh, logout, forgotPassword, resetPassword } from "../controllers/auth.controller";
import { sendOtp, verifyOtp } from "../controllers/otp.controller";
import { validate } from "../middleware/validate.middleware";
import { authLimiter, otpSendLimiter, otpVerifyLimiter } from "../middleware/rateLimit.middleware";
import { registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from "../validators/auth.validator";

const router = Router();

router.post("/register", authLimiter, validate(registerSchema), register);
router.post("/login", authLimiter, validate(loginSchema), login);
router.post("/refresh", refresh);
router.post("/logout", logout);
router.post("/forgot-password", authLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post("/reset-password", authLimiter, validate(resetPasswordSchema), resetPassword);

// OTP routes (no validation — phone is validated in controller)
router.post("/send-otp", otpSendLimiter, sendOtp);
router.post("/verify-otp", otpVerifyLimiter, verifyOtp);

export default router;
