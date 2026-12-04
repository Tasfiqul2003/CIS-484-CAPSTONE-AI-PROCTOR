import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
// Loaded last so the review fixes win without editing index.css.
import "./styles/review-polish.css";
// The professor redesign, after the review fixes so its pages are not restyled by them.
import "./styles/professor-redesign.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Could not find the root element.");
}

try {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
} catch (error) {
  console.error("React failed to render:", error);

  rootElement.innerHTML = `
    <div style="font-family: Arial; padding: 40px;">
      <h1>React Error</h1>
      <pre>${String(error)}</pre>
    </div>
  `;
}
