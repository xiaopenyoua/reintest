import "./crypto-polyfill";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, PreviewApp } from "./App";
import { initKeycloak, startTokenRefresh } from "./keycloak";
import "./styles.css";

async function bootstrap(): Promise<void> {
  const root = createRoot(document.getElementById("root")!);
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("preview")) {
    root.render(
      <StrictMode>
        <PreviewApp />
      </StrictMode>,
    );
    return;
  }
  try {
    await initKeycloak();
    const stopRefresh = startTokenRefresh();
    window.addEventListener("beforeunload", stopRefresh);
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  } catch (error) {
    root.render(
      <div className="auth-error">
        <h1>登录失败</h1>
        <p>{error instanceof Error ? error.message : String(error)}</p>
        <p>请确认访问地址是 http://172.30.2.108:36013，且 Keycloak 可达。</p>
      </div>,
    );
  }
}

void bootstrap();
