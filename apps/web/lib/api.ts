import axios from "axios";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

const api = axios.create({
  baseURL: `${API_URL}/api/v1`,
  withCredentials: true,
});

// Attach access token, visitor ID, and store context
api.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    const token = localStorage.getItem("accessToken");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    const visitorId = localStorage.getItem("visitorId");
    if (visitorId) {
      config.headers["x-visitor-id"] = visitorId;
    }

    // Attach storeId from persisted store
    try {
      const raw = localStorage.getItem("instamart-store");
      if (raw) {
        const parsed = JSON.parse(raw);
        const storeId = parsed?.state?.currentStore?.id;
        if (storeId) {
          config.params = { ...config.params, storeId };
        }
      }
    } catch {}
  }
  return config;
});

// Auto-refresh on 401. A single in-flight refresh is shared by concurrent
// requests so rotating the refresh token twice doesn't log the user out.
let refreshPromise: Promise<string | null> | null = null;

function refreshAccessToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = axios
      .post(`${API_URL}/api/v1/auth/refresh`, {}, { withCredentials: true })
      .then(({ data }) => data.data?.accessToken || null)
      .catch(() => null)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    if (error.response?.status === 401 && !originalRequest._retry) {
      // Skip refresh if there's no token (anonymous user)
      const token = typeof window !== "undefined" ? localStorage.getItem("accessToken") : null;
      if (!token) {
        return Promise.reject(error);
      }

      originalRequest._retry = true;

      const newToken = await refreshAccessToken();
      if (newToken) {
        localStorage.setItem("accessToken", newToken);
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return api(originalRequest);
      }

      localStorage.removeItem("accessToken");
      if (typeof window !== "undefined") {
        window.location.href = "/login";
      }
    }

    return Promise.reject(error);
  }
);

// ── Tracking helper ──

export type TrackingEventType =
  | "product_click"
  | "add_to_cart"
  | "remove_from_cart"
  | "checkout_start"
  | "checkout_complete";

/**
 * Fire-and-forget tracking event. Never throws.
 */
export function trackEvent(
  eventType: TrackingEventType,
  productId?: string,
  metadata?: Record<string, any>
) {
  api
    .post("/suggestions/track-event", { eventType, productId, metadata })
    .catch(() => {});
}

// ── Storefront pricing config ──

export interface StoreConfig {
  currency: string;
  freeDeliveryThreshold: number;
  deliveryFee: number;
  taxRate: number;
}

/**
 * Fetch storefront pricing config (delivery threshold/fee, tax rate) from
 * the API — single source of truth for checkout/cart previews.
 */
export const getStoreConfig = async (): Promise<StoreConfig> => {
  const res = await api.get<{ success: boolean; data: StoreConfig }>("/stores/config");
  return res.data.data;
};

export default api;
