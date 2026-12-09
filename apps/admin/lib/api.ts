import axios from "axios";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

const api = axios.create({
  baseURL: `${API_URL}/api/v1`,
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    // Attach visitor ID and store context via localStorage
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

// Refresh the short-lived access token using the httpOnly refresh cookie.
// Concurrent 401s share one refresh request because the server rotates the
// token on every refresh.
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

    if (
      error.response?.status === 401 &&
      typeof window !== "undefined" &&
      !originalRequest._retry
    ) {
      // Access token is now read from the httpOnly cookie by the auth middleware;
      // we no longer store/write it to localStorage.
      originalRequest._retry = true;
      const newToken = await refreshAccessToken();
      if (newToken) {
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return api(originalRequest);
      }

      localStorage.removeItem("adminUser");
      window.location.href = "/login";
    }
    return Promise.reject(error);
  }
);

export default api;

