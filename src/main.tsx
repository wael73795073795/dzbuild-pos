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
import { Component, type ErrorInfo, type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { initialSetupLang } from "./features/setup/setup-lang";
import { rememberedUiLang, setLanguage } from "./lib/i18n";

interface ErrorBoundaryState {
  error: Error | null;
}

class RootErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static override getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Root render error:", error, info);
  }

  override render() {
    if (this.state.error) {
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
          <pre style={{ whiteSpace: "pre-wrap", color: "#fca5a5" }}>
            {this.state.error.message}
            {"\n"}
            {this.state.error.stack ?? ""}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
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
      <RootErrorBoundary>
        <App />
      </RootErrorBoundary>
    </StrictMode>,
  );
}
