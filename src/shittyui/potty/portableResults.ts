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
    text: item.output.join("\n"),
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
        !/[\p{Cc}\p{Bidi_Control}]/u.test(label),
    );
    check(
      typeof text === "string" &&
        text.length <= 65536 &&
        text.trim() &&
        !/[\p{Cc}\p{Bidi_Control}]/u.test(text.replaceAll(/[\n\t]/g, "")),
    );
    check(
      typeof exitStatus === "number" &&
        Number.isInteger(exitStatus) &&
        exitStatus >= 0 &&
        exitStatus <= 255 &&
        typeof truncated === "boolean",
    );
    return { label, text, exitStatus, truncated };
  });
}

export function serializeResults(results: SavedResult[]) {
  const json = JSON.stringify({ format, version: 1, results });
  readResults(json);
  return json;
}
