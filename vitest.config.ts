import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Potty's SDK is not installed here. Tests that import it use a mock.
      "@potty/session": fileURLToPath(
        new URL(
          "./src/shittyui/potty/sdk/session/index.d.mts",
          import.meta.url,
        ),
      ),
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
});
