import { logger } from "../utils/logger";

export type OtpDeliveryProvider = "log" | "twilio" | "msg91";

export function getOtpDeliveryProvider(): OtpDeliveryProvider {
  const raw = (process.env.OTP_DELIVERY_PROVIDER || "log").toLowerCase();
  if (raw === "twilio" || raw === "msg91") return raw;
  return "log";
}

/**
 * Deliver the OTP code via the configured SMS/WhatsApp gateway.
 * Returns false when no real gateway is configured (dev mode / unconfigured).
 */
export const sendOtpCode = async (phone: string, code: string): Promise<boolean> => {
  const provider = getOtpDeliveryProvider();
  if (provider === "log") return false;

  const message = `Your InstaKart verification code is ${code}. It expires in 10 minutes.`;

  if (provider === "twilio") {
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_PHONE_NUMBER;
    if (!accountSid || !authToken || !from) {
      logger.warn("Twilio OTP provider selected but credentials are missing; skipping send");
      return false;
    }
    const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: phone, From: from, Body: message }).toString(),
    });
    if (!res.ok) throw new Error(`Twilio OTP send failed with status ${res.status}`);
  } else if (provider === "msg91") {
    const templateId = process.env.MSG91_TEMPLATE_ID;
    const authKey = process.env.MSG91_AUTH_KEY;
    if (!templateId || !authKey) {
      logger.warn("MSG91 OTP provider selected but credentials are missing; skipping send");
      return false;
    }
    const res = await fetch("https://api.msg91.com/v5/otp", {
      method: "POST",
      headers: { authKey, "Content-Type": "application/json" },
      body: JSON.stringify({ templateId, mobile: phone, otp: code }),
    });
    if (!res.ok) throw new Error(`MSG91 OTP send failed with status ${res.status}`);
  }

  return true;
};
