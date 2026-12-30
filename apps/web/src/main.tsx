import React from "react";
import ReactDOM from "react-dom/client";
import { useEffect } from "react";
import { BrowserRouter, useLocation, useNavigate } from "react-router-dom";
import type { PlantId } from "@sugi-cmms/shared";
import { selectedPlant, setSelectedPlant } from "./api/client";
import { AppErrorBoundary, ConnectionStatus } from "./components/AppFeedback";
import { App } from "./App";
import { UserProvider } from "./state/UserContext";
import { initInstallPromptListener } from "./pwa/installPrompt";
import { registerServiceWorker } from "./pwa/registerServiceWorker";
import "./styles.css";
import "./design-system.css";
import "./mobile-glass.css";

initInstallPromptListener();

// Printed part labels use an all-capitals link, which makes a smaller, easier to scan QR code.
const labelLink = /^\/spare-parts\/issue\/(.+)$/i.exec(window.location.pathname);
if (labelLink) {
  window.history.replaceState(window.history.state, "", `/spare-parts/issue/${labelLink[1]}${window.location.search}${window.location.hash}`);
}

const linkPlants: PlantId[] = ["port-klang", "sendayan"];

function PlantScopedApp() {
  const location = useLocation();
  const navigate = useNavigate();
  const linkPlant = location.pathname.startsWith("/work-orders/")
    ? new URLSearchParams(location.search).get("plant") as PlantId | null
    : null;
  // A notification link names its plant; switch before rendering so the work
  // order is fetched from the plant it belongs to (the API still enforces access).
  if (linkPlant && linkPlants.includes(linkPlant) && sessionStorage.getItem("cmms-selected-plant") !== linkPlant) {
    setSelectedPlant(linkPlant);
  }

  useEffect(() => {
    if (!linkPlant) return;
    const params = new URLSearchParams(location.search);
    params.delete("plant");
    const search = params.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : "", hash: location.hash }, { replace: true });
  }, [linkPlant, location.pathname, location.search, location.hash, navigate]);

  // Clicking a desktop/phone notification while the app is open routes here in place.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "sugi:open-url" || typeof event.data.url !== "string" || !event.data.url.startsWith("/")) return;
      navigate(event.data.url);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [navigate]);

  // Plant changes discard operational caches; directory navigation keeps the
  // authenticated app mounted and refreshes only the visible user directory.
  return <UserProvider key={selectedPlant()} managementView={location.pathname === "/users"}><App /></UserProvider>;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <ConnectionStatus />
    <BrowserRouter>
      <PlantScopedApp />
    </BrowserRouter>
    </AppErrorBoundary>
  </React.StrictMode>
);

registerServiceWorker();
