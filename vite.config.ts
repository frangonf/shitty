import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, type UserConfig } from "vite";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(({ mode }): UserConfig => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    rolldownOptions: {
      input:
        mode === "playground"
          ? { playground: "playground.html", xterm: "xterm.html" }
          : process.env.VITE_SHITTYUI_PREVIEW === "1"
            ? { main: "index.html", playground: "playground.html" }
            : { main: "index.html" },
    },
  },
  clearScreen: false,
  server: {
    host: host ?? "127.0.0.1",
    port: 1420,
    strictPort: true,
    ...(host ? { hmr: { protocol: "ws", host, port: 1421 } } : {}),
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
}));
