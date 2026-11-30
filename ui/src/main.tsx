// The launcher client must load first: it captures `fetch` before any other
// code (including the editor canvas) runs.
import "./launcher/client";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "grapesjs/dist/css/grapes.min.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/screens.css";
import "./styles/editor.css";
import { App } from "./App";

const root = document.getElementById("root");
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
