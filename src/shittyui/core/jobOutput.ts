/** A task label identifies a result for display. It may have no corresponding shell command. */
export interface JobOutput {
  readonly text: string;
  readonly truncated: boolean;
}

export function jobLines({ text }: JobOutput): string[] {
  if (text === "") return [];
  const rows = text.split("\n");
  if (rows.at(-1) === "") rows.pop();
  return rows;
}

export function matchingLines(lines: readonly string[], query: string) {
  const match = query.toLowerCase();
  const indices: number[] = [];
  for (const [index, line] of lines.entries()) {
    if (!match || line.toLowerCase().includes(match)) indices.push(index);
  }
  return indices;
}
