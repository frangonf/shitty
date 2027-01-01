import type { CommandItem } from "@shittyui/core";

export interface SavedResult {
  label: string;
  text: string;
  exitStatus: number;
  truncated: boolean;
}

export const fileLimit = 256 * 1024;
export const resultLimit = 8;
const format = "shittyui.guest-results";
const textLimit = 65536;
const hidden = /[\p{Cc}\p{Bidi_Control}]/u;
const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;

// A user-edited excerpt has no connection to a live command or its authority.
// Never serialize a whole feed item here.
export function excerpt(item: CommandItem): SavedResult {
  if (
    item.phase !== "completed" ||
    item.exitStatus === null ||
    !item.output.length
  )
    throw Error("Select captured output from a finished command.");
  return {
    label: "Result " + item.id,
    // Show characters that the file format rejects, so they can be reviewed.
    text: item.output
      .join("\n")
      .replaceAll(/[\p{Cc}\p{Bidi_Control}]/gu, (char) =>
        char === "\n" || char === "\t" ? char : "\ufffd",
      ),
    exitStatus: item.exitStatus,
    truncated: item.outputTruncated,
  };
}

function check(condition: unknown): asserts condition {
  if (!condition) throw Error("Invalid or oversized guest results file.");
}

function record(
  value: unknown,
  keys: string,
): asserts value is Record<string, unknown> {
  check(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).sort().join(" ") === keys,
  );
}

export function readResults(source: string): SavedResult[] {
  check(byteLength(source) <= fileLimit);
  const data: unknown = JSON.parse(source);
  record(data, "format results version");
  check(
    data.format === format &&
      data.version === 1 &&
      Array.isArray(data.results) &&
      data.results.length > 0 &&
      data.results.length <= resultLimit,
  );
  return data.results.map((result: unknown) => {
    record(result, "exitStatus label text truncated");
    const { label, text, exitStatus, truncated } = result;
    check(
      typeof label === "string" &&
        label.length <= 80 &&
        label.trim() &&
        !hidden.test(label),
    );
    check(
      typeof text === "string" &&
        text.length <= textLimit &&
        text.trim() &&
        !hidden.test(text.replaceAll(/[\n\t]/g, "")),
    );
    check(
      typeof exitStatus === "number" &&
        Number.isSafeInteger(exitStatus) &&
        exitStatus >= 0 &&
        typeof truncated === "boolean",
    );
    return { label, text, exitStatus, truncated };
  });
}

/** Say what to change before the results can be saved. */
function problem(results: SavedResult[]) {
  for (const [index, { label, text }] of results.entries()) {
    const where = ` in result ${index + 1}.`;
    if (!label.trim()) return "Enter a label" + where;
    if (hidden.test(label))
      return "Remove hidden control characters from the label" + where;
    if (!text.trim()) return "Enter some text" + where;
    if (text.length > textLimit)
      return `Shorten the text to ${textLimit} characters` + where;
    if (hidden.test(text.replaceAll(/[\n\t]/g, "")))
      return "Remove hidden control characters from the text" + where;
  }
  return null;
}

export function serializeResults(results: SavedResult[]) {
  const reason = problem(results);
  if (reason) throw Error(reason);
  const json = JSON.stringify({ format, version: 1, results });
  const size = byteLength(json);
  if (size > fileLimit)
    throw Error(
      `These results need ${Math.ceil(size / 1024)} KiB. Shorten or remove some to fit 256 KiB.`,
    );
  readResults(json);
  return json;
}
