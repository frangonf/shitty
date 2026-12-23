export interface ToolStarted {
  kind: "tool";
  callId?: string | null;
  text: string;
  path: string;
}

export interface ToolResult {
  kind: "result";
  callId?: string | null;
  name?: string;
  path?: string;
  text: string;
  failed: boolean;
  diff: string;
  truncated?: boolean;
  diffTruncated?: boolean;
}

/** Only an unambiguous producer ID in this retained session can pair a completion. */
export function pairTool(
  entries: readonly { kind: string; callId?: string | null }[],
  result: ToolResult,
) {
  if (!result.callId) return -1;
  let match = -1;
  for (const [i, entry] of entries.entries()) {
    if (entry.callId !== result.callId) continue;
    if (entry.kind !== "tool" || match !== -1) return -1;
    match = i;
  }
  return match;
}
