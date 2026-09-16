import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CommandBlocks, type CommandBlock } from "./CommandBlocks";

const block: CommandBlock = {
  id: 4,
  command: "printf 'héllo'",
  output: ["héllo 界", "second logical line"],
  workingDirectory: "/home/fran/project",
  exitStatus: 7,
};

describe("completed command blocks", () => {
  it("renders command metadata and logical output as reflowable text", () => {
    const markup = renderToStaticMarkup(<CommandBlocks blocks={[block]} />);

    expect(markup).toContain("Completed commands");
    expect(markup).toContain("printf &#x27;héllo&#x27;");
    expect(markup).toContain("/home/fran/project");
    expect(markup).toContain("exit 7");
    expect(markup).toContain("héllo 界");
    expect(markup).toContain("second logical line");
    expect(markup).toContain("whitespace-pre-wrap");
    expect(markup).toContain("terminal-font");
    expect(markup).not.toContain("font-mono");
  });
});
