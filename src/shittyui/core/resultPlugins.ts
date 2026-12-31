/** A local, declarative projection of a completed result. No command matching. */
export interface ResultPlugin {
  readonly version: 1;
  readonly id: string;
  readonly name: string;
  readonly input: "json" | "jsonl" | "tsv";
  readonly view: "table" | "bars";
  readonly columns: readonly {
    readonly key: string | number;
    readonly label: string;
  }[];
}

export const MAX_PLUGIN_LENGTH = 4096;
export const MAX_RESULT_PLUGINS = 8;
const MAX_INPUT = 65_536;
const MAX_ROWS = 100;
const MAX_TEXT = 16_384;

export class ResultPluginError extends Error {}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function label(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 48 &&
    !!value.trim() &&
    !/[\p{Cc}\p{Bidi_Control}]/u.test(value)
  );
}

function columnKey(
  input: ResultPlugin["input"],
  key: unknown,
): key is number | string {
  if (input === "tsv")
    return (
      typeof key === "number" && Number.isInteger(key) && key >= 0 && key < 64
    );
  return label(key) && !["__proto__", "prototype", "constructor"].includes(key);
}

function decodePlugin(value: unknown): ResultPlugin {
  if (
    !object(value) ||
    Object.keys(value).some(
      (key) =>
        !["version", "id", "name", "input", "view", "columns"].includes(key),
    )
  ) {
    throw new ResultPluginError("Unknown field in the result view.");
  }
  const { version, id, name, input, view, columns } = value;
  if (
    version !== 1 ||
    typeof id !== "string" ||
    !/^[a-z][a-z0-9-]{0,31}$/u.test(id) ||
    !label(name) ||
    (input !== "json" && input !== "jsonl" && input !== "tsv") ||
    (view !== "table" && view !== "bars")
  ) {
    throw new ResultPluginError("Check the version, id, name, input and view.");
  }
  if (
    !Array.isArray(columns) ||
    !columns.length ||
    columns.length > 8 ||
    (view === "bars" && columns.length !== 2)
  ) {
    throw new ResultPluginError(
      "Use 1–8 columns for tables or two columns for bars.",
    );
  }
  const seen = new Set<string | number>();
  const fields = columns.map((field: unknown) => {
    if (
      !object(field) ||
      Object.keys(field).some((key) => key !== "key" && key !== "label") ||
      !label(field.label)
    ) {
      throw new ResultPluginError("Each column needs a key and label.");
    }
    const key = field.key;
    if (!columnKey(input, key)) {
      throw new ResultPluginError(
        "Use a zero-based column number for TSV or a literal field name for JSON.",
      );
    }
    if (seen.has(key)) throw new ResultPluginError("Choose distinct columns.");
    seen.add(key);
    return Object.freeze({ key, label: field.label });
  });
  return Object.freeze({
    version,
    id,
    name,
    input,
    view,
    columns: Object.freeze(fields),
  });
}

function parse(text: string, error: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ResultPluginError(error);
  }
}

/** Accept only a bounded manifest provided by the user or embedding host. */
export function parseResultPlugin(source: string): ResultPlugin {
  if (source.length > MAX_PLUGIN_LENGTH)
    throw new ResultPluginError("Result views accept up to 4,096 characters.");
  return decodePlugin(parse(source, "Enter a JSON result view."));
}

function readRows(
  input: ResultPlugin["input"],
  output: readonly string[],
): unknown[] {
  let size = 0;
  if (
    output.length > 2000 ||
    output.some((line) => (size += line.length + 1) > MAX_INPUT + 1)
  ) {
    throw new ResultPluginError("Result exceeds 65,536 characters.");
  }
  if (input === "json") {
    const rows = parse(output.join("\n"), "Expected a JSON array.");
    if (!Array.isArray(rows))
      throw new ResultPluginError("Expected a JSON array.");
    return rows;
  }
  if (output.length > MAX_ROWS)
    throw new ResultPluginError("Use at most 100 rows.");
  return output.map((line, i) =>
    input === "tsv"
      ? line.split("\t", 64)
      : parse(line, "Invalid JSON on line " + (i + 1) + "."),
  );
}

function cell(value: unknown): string {
  if (
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" &&
      Number.isFinite(value) &&
      Math.abs(value) <= Number.MAX_SAFE_INTEGER)
  ) {
    const text = String(value);
    if (text.length <= 512) return text;
  }
  throw new ResultPluginError(
    "Expected short text, numbers or booleans in every selected column.",
  );
}

function barValue(text: string): number {
  const number = Number(text);
  if (
    !/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/u.test(text) ||
    !Number.isFinite(number) ||
    number > Number.MAX_SAFE_INTEGER
  )
    throw new ResultPluginError(
      "The second bar column needs nonnegative numbers.",
    );
  return number;
}

/** Preserve original row order and fail the whole projection on incomplete data. */
export function projectResult(
  plugin: ResultPlugin,
  output: readonly string[],
  truncated: boolean,
) {
  if (truncated)
    throw new ResultPluginError("A result view requires complete output.");
  const { input, columns, view } = decodePlugin(plugin);
  const source = readRows(input, output);
  if (!source.length || source.length > MAX_ROWS)
    throw new ResultPluginError("Use 1–100 rows.");
  let total = 0;
  let maximum = 0;
  const rows = source.map((row: unknown, index) => {
    const cells = columns.map(({ key }) => {
      const value: unknown =
        typeof key === "number"
          ? Array.isArray(row)
            ? row[key]
            : undefined
          : object(row) && Object.hasOwn(row, key)
            ? row[key]
            : undefined;
      if (value === undefined)
        throw new ResultPluginError(
          "Missing column in row " + (index + 1) + ".",
        );
      const text = cell(value);
      total += text.length;
      if (total > MAX_TEXT)
        throw new ResultPluginError("Selected cells exceed 16,384 characters.");
      return text;
    });
    const value = view === "bars" ? barValue(cells[1]!) : null;
    if (value !== null) maximum = Math.max(maximum, value);
    return { cells, value };
  });
  return { rows, maximum };
}
