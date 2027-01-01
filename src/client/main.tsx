import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/global.css";
import { App } from "./App.tsx";
import { Showcase } from "./design/Showcase.tsx";

const rootElement = document.getElementById("root");
if (rootElement === null) {
  throw new Error("Root container #root was not found in index.html.");
}

function ClientRoute() {
  if (window.location.pathname === "/design") return <Showcase />;
  if (Gallery && window.location.pathname === "/design/controls") {
    return <Suspense fallback={null}><Gallery /></Suspense>;
  }
  return <App />;
}

const Gallery = import.meta.env.DEV ? lazy(() => import("./design/ControlGallery.tsx")) : null;

createRoot(rootElement).render(<StrictMode><ClientRoute /></StrictMode>);
