import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./project.css";

const root = createRoot(document.getElementById("root")!);
root.render(
  location.hostname === "127.0.0.1" &&
    window.isSecureContext &&
    window.top === window.self ? (
    <App />
  ) : (
    <p>Open the project reader directly on 127.0.0.1.</p>
  ),
);
