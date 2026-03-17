import { RemixBrowser } from "@remix-run/react";
import { startTransition, StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";

console.log("[entry.client] Script loaded, starting hydration...");

startTransition(() => {
  try {
    hydrateRoot(
      document,
      <StrictMode>
        <RemixBrowser />
      </StrictMode>
    );
    console.log("[entry.client] Hydration initiated successfully");
  } catch (error) {
    console.error("[entry.client] Hydration failed:", error);
  }
});
