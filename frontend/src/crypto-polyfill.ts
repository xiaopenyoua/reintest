// Keycloak JS uses crypto.randomUUID(), which browsers expose only in secure
// contexts. The configured Keycloak redirect is http://172.30.2.108:36013, so we
// polyfill UUID generation with crypto.getRandomValues (available on HTTP).
if (typeof crypto.randomUUID !== "function") {
  Object.defineProperty(Crypto.prototype, "randomUUID", {
    configurable: true,
    value: (): `${string}-${string}-${string}-${string}-${string}` => {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
      bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    },
  });
}
