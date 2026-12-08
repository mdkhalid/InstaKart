import rateLimit from "express-rate-limit";

const message = {
  success: false,
  message: "Too many requests, please try again later",
};

/** Broad limiter for all API traffic. */
export const rateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 200, // Increased for development (combined homepage loads 4 endpoints)
  standardHeaders: true,
  legacyHeaders: false,
  message,
});

/** Login, registration and password-reset attempts. */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  // Successful logins should not count against the limit.
  skipSuccessfulRequests: true,
  message: {
    success: false,
    message: "Too many authentication attempts, please try again later",
  },
});

/** OTP sends are expensive (SMS) and easy to abuse. */
export const otpSendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many OTP requests, please try again later",
  },
});

/** OTP verification (brute-force protection on the 6-digit code). */
export const otpVerifyLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many OTP attempts, please try again later",
  },
});

/** Payment intent creation / verification. */
export const paymentLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message,
});
