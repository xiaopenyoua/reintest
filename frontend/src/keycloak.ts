import Keycloak from "keycloak-js";

const url = import.meta.env.VITE_KEYCLOAK_URL;
const realm = import.meta.env.VITE_KEYCLOAK_REALM;
const clientId = import.meta.env.VITE_KEYCLOAK_CLIENT_ID;

/**
 * Temporary local bypass for when the Keycloak server is unreachable: when
 * `VITE_DEV_API_KEY` is set, API calls are authenticated with that API key
 * instead of a Keycloak token, and no login redirect happens. The API still
 * enforces authentication (this is the existing `x-api-key` path), so nothing
 * is weakened server-side. Unset (the default) keeps the normal Keycloak
 * login; delete the variable from `.env` to restore it.
 */
const devApiKey = String(import.meta.env.VITE_DEV_API_KEY ?? "").trim();

if (!devApiKey && (!url || !realm || !clientId)) {
  throw new Error("Missing VITE_KEYCLOAK_* environment variables");
}

// In dev-key mode every entry point below returns before touching Keycloak, so
// the stub only covers what App.tsx / ProfilePage.tsx call. ProfilePage falls
// back to `data.me` from the API for the real name/email.
export const keycloak: Keycloak = devApiKey
  ? ({
      logout: async () => {
        window.location.assign(window.location.origin);
      },
      loadUserProfile: async () => ({ username: "", email: "" }),
    } as unknown as Keycloak)
  : new Keycloak({ url: url!, realm: realm!, clientId: clientId! });

let initPromise: Promise<boolean> | undefined;
let initialized = false;

export function initKeycloak(): Promise<boolean> {
  if (devApiKey) {
    initialized = true;
    return Promise.resolve(true);
  }
  initPromise ??= keycloak
    .init({
      onLoad: "login-required",
      checkLoginIframe: false,
      pkceMethod: false,
      scope: "openid profile email",
    })
    .then((authenticated) => {
      initialized = true;
      return authenticated;
    });
  return initPromise;
}

export function startTokenRefresh(): () => void {
  if (devApiKey) return () => undefined;
  const timer = window.setInterval(() => {
    keycloak.updateToken(30).catch(() => {
      void keycloak.login();
    });
  }, 20_000);
  return () => window.clearInterval(timer);
}

export async function authFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (devApiKey) {
    headers.set("x-api-key", devApiKey);
  } else if (keycloak.token) {
    headers.set("Authorization", `Bearer ${keycloak.token}`);
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401 && initialized && !devApiKey) {
    await keycloak.login();
  }
  return response;
}