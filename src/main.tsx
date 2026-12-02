import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/inter/latin-ext-400.css";
import "@fontsource/inter/latin-ext-600.css";
import "@fontsource/inter/latin-ext-700.css";
import "@fontsource/cairo/arabic-400.css";
import "@fontsource/cairo/arabic-600.css";
import "@fontsource/cairo/arabic-700.css";
import "./styles/index.css";
import { type ReactNode, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { initialSetupLang } from "./features/setup/setup-lang";
import { rememberedUiLang, setLanguage } from "./lib/i18n";

function SafeAppWrapper({ children }: { children: ReactNode }) {
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      const msg = event.error instanceof Error ? `${event.error.message}\n${event.error.stack ?? ""}` : event.message;
      setRuntimeError(msg || "Unknown runtime error");
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg = reason instanceof Error ? `${reason.message}\n${reason.stack ?? ""}` : String(reason);
      setRuntimeError(msg || "Unhandled promise rejection");
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  if (runtimeError) {
    return (
      <div
        style={{
          padding: 24,
          fontFamily: "sans-serif",
          color: "#fff",
          background: "#18181b",
          minHeight: "100vh",
        }}
      >
        <h2 style={{ marginBottom: 12 }}>Runtime Error</h2>
        <pre style={{ whiteSpace: "pre-wrap", color: "#fca5a5" }}>{runtimeError}</pre>
      </div>
    );
  }

  return <>{children}</>;
}

// The E2E suite's fake backend, before the first command; Vite drops it from real builds.
if (import.meta.env.VITE_E2E === "1") {
  await import("./test/e2e/install");
}

// The texts of this PC's last language (on a first start, the wizard's), before the first paint:
// only that language's till chunk is read (NFR-010, finding 28).
try {
  const lang = rememberedUiLang() ?? initialSetupLang();
  await setLanguage(lang);
} catch (err) {
  console.error("Language init error:", err);
}

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(
    <StrictMode>
      <SafeAppWrapper>
        <App />
      </SafeAppWrapper>
    </StrictMode>,
  );
}
