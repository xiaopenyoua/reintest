import Keycloak from "keycloak-js";

const url = import.meta.env.VITE_KEYCLOAK_URL;
const realm = import.meta.env.VITE_KEYCLOAK_REALM;
const clientId = import.meta.env.VITE_KEYCLOAK_CLIENT_ID;

if (!url || !realm || !clientId) {
  throw new Error("Missing VITE_KEYCLOAK_* environment variables");
}

export const keycloak = new Keycloak({ url, realm, clientId });

let initPromise: Promise<boolean> | undefined;
let initialized = false;

export function initKeycloak(): Promise<boolean> {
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
  if (keycloak.token) headers.set("Authorization", `Bearer ${keycloak.token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401 && initialized) {
    await keycloak.login();
  }
  return response;
}

export function currentUser() {
  const parsed = keycloak.tokenParsed as
    | { name?: string; preferred_username?: string; email?: string }
    | undefined;
  return {
    name: parsed?.name ?? parsed?.preferred_username ?? "User",
    email: parsed?.email ?? "",
  };
}
