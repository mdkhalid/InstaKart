import api from "./api";

type RazorpayInstance = { open: () => void };

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, any>) => RazorpayInstance;
  }
}

let scriptPromise: Promise<boolean> | null = null;

/** Loads the Razorpay checkout script once and caches the result. */
function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => {
      // Allow a later attempt to retry loading the script.
      scriptPromise = null;
      resolve(false);
    };
    document.body.appendChild(script);
  });

  return scriptPromise;
}

export interface PayForOrderInput {
  orderId: string;
  orderNumber: string;
  /** Order payment method ("RAZORPAY" or "UPI"). */
  method: string;
  prefill?: { name?: string; email?: string; contact?: string };
}

/**
 * Creates a Razorpay order, opens checkout, and verifies the payment
 * server-side. Resolves when the payment is verified; rejects with a
 * user-friendly message when the gateway fails, the user dismisses the
 * modal, or verification fails.
 */
export async function payForOrder({
  orderId,
  orderNumber,
  method,
  prefill,
}: PayForOrderInput): Promise<void> {
  const loaded = await loadRazorpayScript();
  if (!loaded || !window.Razorpay) {
    throw new Error("Failed to load payment gateway");
  }

  const keyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  if (!keyId) {
    throw new Error("Payment gateway is not configured");
  }

  const { data } = await api.post("/payments/create", { orderId, method });
  const payment = data.data;

  await new Promise<void>((resolve, reject) => {
    const rzp = new window.Razorpay!({
      key: keyId,
      order_id: payment.paymentId,
      amount: Math.round(payment.amount * 100),
      currency: payment.currency,
      name: "InstaKart",
      description: `Order ${orderNumber}`,
      prefill: prefill || {},
      theme: { color: "#16a34a" },
      handler: async (response: any) => {
        try {
          await api.post("/payments/verify", {
            orderId,
            razorpayOrderId: response.razorpay_order_id,
            paymentId: response.razorpay_payment_id,
            method,
          });
          resolve();
        } catch (err: any) {
          reject(
            new Error(
              err.response?.data?.message || "Payment verification failed"
            )
          );
        }
      },
      modal: { ondismiss: () => reject(new Error("Payment cancelled")) },
    });
    rzp.open();
  });
}
