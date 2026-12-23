import { chromium, type Browser } from "playwright-core";
import { preview, type PreviewServer } from "vite";

export function launchBrowser(): Promise<Browser> {
  const executablePath = process.env.CHROME;
  return chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ["--no-proxy-server"],
  });
}

/** Serve a built directory on a temporary loopback port. */
export async function servePreview(
  outDir: string,
): Promise<{ server: PreviewServer; url: string }> {
  const server = await preview({
    configFile: false,
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0 },
  });
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") {
    await server.close();
    throw new Error("The preview server has no TCP port.");
  }
  return { server, url: "http://127.0.0.1:" + address.port };
}
