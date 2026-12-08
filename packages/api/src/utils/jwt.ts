import jwt from "jsonwebtoken";

const isProduction = process.env.NODE_ENV === "production";

if (isProduction && (!process.env.JWT_ACCESS_SECRET || !process.env.JWT_REFRESH_SECRET)) {
  throw new Error("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in production");
}

const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "dev_access_secret_do_not_use_in_production";
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "dev_refresh_secret_do_not_use_in_production";

export const signAccessToken = (userId: string, role: string, storeId?: string | null): string => {
  const payload: any = { userId, role };
  if (storeId) payload.storeId = storeId;
  return jwt.sign(payload, ACCESS_SECRET, { expiresIn: "15m" });
};

export const signRefreshToken = (userId: string): string => {
  return jwt.sign({ userId }, REFRESH_SECRET, { expiresIn: "7d" });
};

export const verifyAccessToken = (token: string): { userId: string; role: string; storeId?: string } => {
  return jwt.verify(token, ACCESS_SECRET) as { userId: string; role: string; storeId?: string };
};

export const verifyRefreshToken = (token: string): { userId: string } => {
  return jwt.verify(token, REFRESH_SECRET) as { userId: string };
};
