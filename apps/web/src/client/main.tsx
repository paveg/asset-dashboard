import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { normalizeLocation } from "./router.ts";
import "./theme.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");
normalizeLocation();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
