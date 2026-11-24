import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const faces = {
  regular: {
    hash: "0e8e7ea777ec11c3146bf606da2532941821514b8bd4563d466320412e4866dd",
    style: "normal",
    weight: 400,
  },
  bold: {
    hash: "a9f7200ecb0eda8d637013a9c6be920a083e1570fda5475a84904aef3ce51c7f",
    style: "normal",
    weight: 700,
  },
  italic: {
    hash: "b17b48d98a063be333eb1aee51da6214e292f60f5b29d05d6cd872ceea471c1a",
    style: "italic",
    weight: 400,
  },
  "bold-italic": {
    hash: "1373d66ad95944f6c12365027eb79b247c8662a7bcdff07a37a2e71cb0a2df52",
    style: "italic",
    weight: 700,
  },
} as const;

await test("bundles the licensed CaskaydiaMono terminal faces without glyph subsetting", () => {
  const styles = readFileSync(
    new URL("../src/styles.css", import.meta.url),
    "utf8",
  );

  for (const [face, expected] of Object.entries(faces)) {
    const asset = readFileSync(
      new URL(
        `../src/assets/fonts/caskaydia-mono-nerd-font-mono-${face}.woff2`,
        import.meta.url,
      ),
    );
    assert.equal(asset.subarray(0, 4).toString(), "wOF2");
    assert.equal(
      createHash("sha256").update(asset).digest("hex"),
      expected.hash,
    );
    assert.match(
      styles,
      new RegExp(
        `@font-face \\{[^}]*url\\("\\./assets/fonts/caskaydia-mono-nerd-font-mono-${face}\\.woff2"\\)[^}]*font-style: ${expected.style};[^}]*font-weight: ${expected.weight};[^}]*\\}`,
        "s",
      ),
    );
  }

  const license = readFileSync(
    new URL(
      "../src/assets/fonts/LICENSE-CaskaydiaMono-Nerd-Font.txt",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(license, /SIL OPEN FONT LICENSE Version 1\.1/);

  const provenance = JSON.parse(
    readFileSync(
      new URL("../src/assets/fonts/provenance.json", import.meta.url),
      "utf8",
    ),
  ) as { sourceArchive: string; sourceSha256: string };
  assert.match(
    provenance.sourceArchive,
    /^https:\/\/github\.com\/ryanoasis\/nerd-fonts\/releases\/download\/v[\d.]+\/CascadiaMono\.tar\.xz$/,
  );
  assert.equal(
    provenance.sourceSha256,
    "e4fe0248bbe2558e907d26b55ed287403972f946239a4ea3f7a8afd3365ad6ba",
  );
});
