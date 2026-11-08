import { lazy, Suspense } from "react";
import { App } from "./App";

// Phones get the mobile app (D-047): same code base, core tools running in the WebView.
// "?mobile" previews it in a desktop browser during development.
const isMobile =
  /Android|iPhone|iPad/i.test(navigator.userAgent) || location.search.includes("mobile");
const MobileApp = lazy(() => import("@/mobile/MobileApp").then((m) => ({ default: m.MobileApp })));

export function Entry() {
  return isMobile ? (
    <Suspense fallback={null}>
      <MobileApp />
    </Suspense>
  ) : (
    <App />
  );
}
