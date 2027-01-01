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
  if (window.location.pathname === "/design/controls" || window.location.pathname === "/design/controls/") {
    // A development link opened in the built app must never start a live review.
    return Gallery ? <Suspense fallback={null}><Gallery /></Suspense> : <Showcase />;
  }
  return <App />;
}

const Gallery = import.meta.env.DEV ? lazy(() => import("./design/ControlGallery.tsx")) : null;

createRoot(rootElement).render(<StrictMode><ClientRoute /></StrictMode>);
