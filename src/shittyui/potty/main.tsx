import { createRoot } from "react-dom/client";
import { App } from "./App";
import { openGuest, type Guest } from "./runtime.mjs";
import "./style.css";

const root = createRoot(document.getElementById("root")!);
let leaving = false;
let active: Guest | undefined;
window.addEventListener(
  "pagehide",
  () => {
    leaving = true;
    void active?.dispose();
  },
  { once: true },
);
openGuest()
  .then((guest) => {
    if (leaving) {
      void guest.dispose();
      return;
    }
    active = guest;
    root.render(<App guest={guest} />);
  })
  .catch((reason: unknown) => {
    root.render(
      <div className="failure" role="alert">
        <h2>Couldn’t start browser Linux</h2>
        <p>
          {reason instanceof Error
            ? reason.message
            : "Guest initialization failed"}
        </p>
        <p>Use a browser with WebAssembly JSPI support.</p>
      </div>,
    );
  });
