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
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { initialSetupLang } from "./features/setup/setup-lang";
import { rememberedUiLang, setLanguage } from "./lib/i18n";
import { getSession } from "@/lib/ipc/session";
import type { Session } from "@/lib/ipc/types";

// The E2E suite's fake backend, before the first command; Vite drops it from real builds.
if (import.meta.env.VITE_E2E === "1") {
  await import("./test/e2e/install");
}

// The texts of this PC's last language (on a first start, the wizard's), before the first paint:
// only that language's till chunk is read (NFR-010, finding 28).
await setLanguage(rememberedUiLang() ?? initialSetupLang());

const FALLBACK_SESSION: Session = {
  userId: "",
  username: "",
  role: "cashier",
} as Session;

function RootApp() {
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.resolve(getSession?.())
      .then((s) => {
        if (active && s) setSession(s);
      })
      .catch(() => {
        // Ignore IPC error during early startup; fallback session will be used
      });
    return () => {
      active = false;
    };
  }, []);

  return <App session={session ?? FALLBACK_SESSION} />;
}

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(
    <StrictMode>
      <RootApp />
    </StrictMode>,
  );
}
