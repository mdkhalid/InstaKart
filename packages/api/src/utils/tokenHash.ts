import crypto from "crypto";

/**
 * Refresh tokens are bearer credentials, so only their SHA-256 digest is
 * stored in the database. A leaked database dump therefore cannot be replayed
 * against the refresh endpoint.
 */
export const hashToken = (token: string): string =>
  crypto.createHash("sha256").update(token).digest("hex");
