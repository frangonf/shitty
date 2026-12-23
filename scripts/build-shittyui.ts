import { copyFile } from "node:fs/promises";
import tailwindcss from "@tailwindcss/vite";
import { build } from "vite";

// Keep the app, native bridge, recordings and React runtime out of host builds.
await build({
  configFile: false,
  publicDir: false,
  plugins: [tailwindcss()],
  build: {
    outDir: "target/shittyui",
    lib: {
      entry: "src/shittyui/embed.ts",
      formats: ["es"],
      fileName: () => "index.mjs",
    },
    rolldownOptions: { external: ["react", "react/jsx-runtime"] },
  },
});
await copyFile("LICENSE", "target/shittyui/LICENSE");
