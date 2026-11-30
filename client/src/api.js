import axios from "axios";
import { forgetAccount } from "./savedAccounts";

const TOKEN_KEY = "authToken";
const USER_KEY = "currentUser";
const REVOKED_ACCOUNT_KEY = "scholarHubRevokedAccount";
const USER_CHANGED_EVENT = "scholarHubUserChanged";
let redirectingToLogin = false;

const trimTrailingSlashes = (value) => value.replace(/\/+$/, "");

export const getApiBaseUrl = () => {
  if (import.meta.env.VITE_API_BASE_URL) {
    return trimTrailingSlashes(import.meta.env.VITE_API_BASE_URL);
  }

  if (
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1"
  ) {
    return "http://127.0.0.1:5001/api";
  }

  // In production the API is a Netlify function served from this same origin,
  // so a relative path avoids hardcoding a deployment URL.
  return "/api";
};

export const getApiUrl = (path) => {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
};

// ---------------------------------------------------------------
// Session
// ---------------------------------------------------------------
// The token is the session. The cached user object is only there so the UI can
// render a name and avatar without waiting for a request — the server never
// trusts it, and neither should any access decision here.
export const getToken = () => localStorage.getItem(TOKEN_KEY) || "";

export const getStoredUser = () => {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY));
  } catch {
    return null;
  }
};

export const getRevokedAccountNotice = () => {
  try {
    return JSON.parse(localStorage.getItem(REVOKED_ACCOUNT_KEY));
  } catch {
    return null;
  }
};

export const clearRevokedAccountNotice = () => {
  localStorage.removeItem(REVOKED_ACCOUNT_KEY);
};

export const saveSession = (token, user) => {
  clearRevokedAccountNotice();
  if (token) localStorage.setItem(TOKEN_KEY, token);
  if (user) {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    window.dispatchEvent(new CustomEvent(USER_CHANGED_EVENT, { detail: user }));
  }
};

export const saveUser = (user) => {
  if (user) {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    window.dispatchEvent(new CustomEvent(USER_CHANGED_EVENT, { detail: user }));
  }
};

export const clearSession = () => {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  window.dispatchEvent(new CustomEvent(USER_CHANGED_EVENT, { detail: null }));
};

export const isLoggedIn = () => Boolean(getToken());

export const getUploadUrl = (uploadPath) => {
  if (!uploadPath) return "";

  if (
    uploadPath.startsWith("blob:") ||
    uploadPath.startsWith("data:") ||
    uploadPath.startsWith("http://") ||
    uploadPath.startsWith("https://")
  ) {
    return uploadPath;
  }

  const normalizedPath = uploadPath.replace(/^\/+/, "");
  const publicUploadPath = normalizedPath.startsWith("uploads/")
    ? `/${normalizedPath}`
    : `/uploads/${normalizedPath}`;
  const apiBaseUrl = getApiBaseUrl();

  if (!apiBaseUrl.startsWith("http://") && !apiBaseUrl.startsWith("https://")) {
    return publicUploadPath;
  }

  return `${new URL(apiBaseUrl).origin}${publicUploadPath}`;
};

const api = axios.create({
  baseURL: getApiBaseUrl(),
});

api.interceptors.request.use((config) => {
  const token = getToken();

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  return config;
});

// An expired or tampered token must not leave the app sitting on a page it can
// no longer load. Clear the session and send the user back to /login once.
// Transient cold-start / gateway errors on idempotent GET requests are retried
// automatically before surfacing a "Failed to load" banner.
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;
    const status = error.response?.status;
    const method = String(config?.method || "").toLowerCase();
    const isTransient = !error.response || status === 502 || status === 503 || status === 504;

    if (config && method === "get" && isTransient) {
      config.__retryCount = (config.__retryCount || 0) + 1;
      if (config.__retryCount <= 2) {
        await new Promise((resolve) => window.setTimeout(resolve, 600 * config.__retryCount));
        return api(config);
      }
    }

    const requestUrl = String(config?.url || "");
    const isCredentialCheck =
      requestUrl.includes("/login") || requestUrl.includes("/password/change");

    if (status === 401 && !isCredentialCheck) {
      const previousUser = getStoredUser();
      const errorCode = error.response?.data?.code;
      clearSession();

      if (errorCode === "ACCOUNT_DELETED" || errorCode === "ACCOUNT_DEACTIVATED") {
        const reason = errorCode === "ACCOUNT_DELETED" ? "deleted" : "deactivated";
        const revokedInfo = {
          reason,
          email: previousUser?.email || "",
          name: previousUser?.fullname || previousUser?.name || "",
        };

        try {
          localStorage.setItem(REVOKED_ACCOUNT_KEY, JSON.stringify(revokedInfo));
        } catch {
          // Storage quota errors do not block the redirect query param.
        }

        if (reason === "deleted" && previousUser?.email) {
          forgetAccount(previousUser.email);
        }

        if (!redirectingToLogin) {
          redirectingToLogin = true;
          window.location.replace(`/login?reason=${reason}`);
        }
      } else if (!redirectingToLogin && !window.location.pathname.startsWith("/login")) {
        redirectingToLogin = true;
        window.location.replace("/login?expired=1");
      }
    }

    return Promise.reject(error);
  }
);

// Download links cannot carry an Authorization header, so the server issues a
// five-minute token scoped to one application and it travels in the query.
export const getApplicationFileUrl = async (applicationId, { fileIndex, download } = {}) => {
  const { data } = await api.get(`/applications/${applicationId}/file-token`);
  const params = new URLSearchParams({ token: data.token });

  if (typeof fileIndex === "number") params.set("file", String(fileIndex));
  if (download) params.set("download", "1");

  return getApiUrl(`/applications/${applicationId}/file?${params.toString()}`);
};

export const getApplicationArchiveUrl = async (applicationId) => {
  const { data } = await api.get(`/applications/${applicationId}/file-token`);

  return getApiUrl(
    `/applications/${applicationId}/files/download?token=${encodeURIComponent(data.token)}`
  );
};

export default api;
