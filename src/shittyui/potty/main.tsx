import { createRoot } from "react-dom/client";
import { createCommandShell, type CommandShell } from "@potty/session/guest";
import { App } from "./App";
import { GuestMenu } from "./GuestMenu";
import "./style.css";

const root = createRoot(document.getElementById("root")!);
const startup = new AbortController();
let active: CommandShell | undefined;
window.addEventListener(
  "pagehide",
  () => {
    startup.abort();
    void active?.dispose();
  },
  { once: true },
);
window.addEventListener("pageshow", (event) => {
  if (event.persisted && startup.signal.aborted) {
    root.render(
      <div className="failure">
        <p>This guest was closed when you left.</p>
        <button onClick={() => location.reload()}>Start fresh guest</button>
      </div>,
    );
  }
});
createCommandShell({ assets: "/potty/", signal: startup.signal })
  .then((shell) => {
    if (startup.signal.aborted) {
      void shell.dispose();
      return;
    }
    active = shell;
    root.render(<App guest={shell} />);
  })
  .catch((reason: unknown) => {
    if (startup.signal.aborted) return;
    root.render(
      <div className="failure" role="alert">
        <h2>Couldn’t start browser Linux</h2>
        <p>
          {reason instanceof Error
            ? reason.message
            : "Guest initialization failed"}
        </p>
        <p>Use a browser with WebAssembly JSPI support.</p>
        <GuestMenu />
      </div>,
    );
  });
