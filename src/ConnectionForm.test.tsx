import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ConnectionForm } from "./App";

describe("connection form test defaults", () => {
  it("prefills editable connection fields and focuses an empty password", () => {
    const markup = renderToStaticMarkup(
      <ConnectionForm
        disabled={false}
        onConnect={() => Promise.resolve()}
        defaults={{
          host: "192.168.2.79",
          username: "fran",
          port: "22",
          configured: true,
        }}
      />,
    );

    expect(markup).toContain('value="192.168.2.79"');
    expect(markup).toContain('value="fran"');
    expect(markup).toContain('type="password"');
    expect(markup).toContain('autofocus=""');
    expect(markup).toMatch(/type="password"[^>]*value=""/);
  });
});
