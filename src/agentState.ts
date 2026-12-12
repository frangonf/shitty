export type AgentEvent =
  | { kind: "text" | "user" | "error" | "closed"; text: string }
  | { kind: "running" | "idle" }
  | { kind: "tool"; text: string; path: string }
  | { kind: "result"; text: string; failed: boolean; diff: string }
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
  entries: AgentEvent[];
  questions: Extract<AgentEvent, { kind: "question" }>[];
}
export function emptyAgent(): AgentState {
  return { directory: "", phase: "starting", entries: [], questions: [] };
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
  if (last?.kind === "text" && event.kind === "text") {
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
          ? "ready"
          : event.kind === "user"
            ? "running"
            : state.phase,
    entries: entries.slice(-80),
    questions: event.kind === "closed" ? [] : state.questions,
  };
}
