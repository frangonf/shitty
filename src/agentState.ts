import { pairTool, type ToolStarted, type ToolResult } from "@shittyui/core";
export type AgentEvent =
  | { kind: "text" | "user" | "closed"; text: string }
  /** A model error inside a turn can be retried, so the agent is still running. */
  | { kind: "error"; text: string; running?: boolean }
  | { kind: "running" | "idle" }
  | ToolStarted
  | ToolResult
  | {
      kind: "question";
      id: string;
      title: string;
      text: string;
      method: "confirm" | "select" | "input" | "editor";
      options: string[];
      prefill: string;
      timeout: number | null;
      overflow: boolean;
    };
export interface AgentState {
  directory: string;
  phase: "starting" | "ready" | "running" | "closed";
  firstEntry: number;
  entries: AgentEvent[];
  questions: Extract<AgentEvent, { kind: "question" }>[];
}
export function emptyAgent(): AgentState {
  return {
    directory: "",
    phase: "starting",
    entries: [],
    firstEntry: 0,
    questions: [],
  };
}

export function receiveAgent(state: AgentState, event: AgentEvent): AgentState {
  if (event.kind === "running" || event.kind === "idle")
    return { ...state, phase: event.kind === "running" ? "running" : "ready" };
  if (event.kind === "question")
    return {
      ...state,
      questions: [
        ...state.questions.filter((q) => q.id !== event.id),
        event,
      ].slice(-8),
    };
  const entries = state.entries.slice();
  const last = entries.at(-1);
  if (event.kind === "result") {
    const match = pairTool(entries, event);
    const start = entries[match];
    if (start?.kind === "tool")
      entries[match] = { ...event, name: start.text, path: start.path };
    else entries.push(event);
  } else if (last?.kind === "text" && event.kind === "text") {
    entries[entries.length - 1] = {
      kind: "text",
      text: (last.text + event.text).slice(-65536),
    };
  } else entries.push(event);
  return {
    ...state,
    phase:
      event.kind === "closed"
        ? "closed"
        : event.kind === "error"
          ? event.running
            ? state.phase
            : "ready"
          : event.kind === "user"
            ? "running"
            : state.phase,
    firstEntry: state.firstEntry + Math.max(0, entries.length - 80),
    entries: entries.slice(-80),
    questions: event.kind === "closed" ? [] : state.questions,
  };
}
