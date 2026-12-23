import { Channel, invoke } from "@tauri-apps/api/core";
import { useRef, useState } from "react";
import {
  emptyAgent,
  receiveAgent,
  type AgentEvent,
  type AgentState,
} from "./agentState";

export function useAgents() {
  const [states, setStates] = useState<Map<number, AgentState>>(
    () => new Map(),
  );
  const [view, setView] = useState<number | null>(null);
  const active = useRef(new Set<number>());
  function update(id: number, fn: (state: AgentState) => AgentState) {
    setStates((prev) => {
      const next = new Map(prev);
      next.set(id, fn(prev.get(id) ?? emptyAgent()));
      return next;
    });
  }
  function forget(id: number) {
    active.current.delete(id);
    setStates((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
    setView((prev) => (prev === id ? null : prev));
  }
  async function open(id: number, directory = "") {
    setView(id);
    if (active.current.has(id)) return;
    active.current.add(id);
    update(id, () => ({ ...emptyAgent(), directory }));
    const events = new Channel<AgentEvent>();
    events.onmessage = (event) => {
      if (!active.current.has(id)) return;
      if (event.kind === "closed") active.current.delete(id);
      update(id, (state) => receiveAgent(state, event));
      if (event.kind === "question" && event.timeout !== null) {
        const requestId = event.id;
        window.setTimeout(() => {
          if (active.current.has(id))
            update(id, (state) => ({
              ...state,
              questions: state.questions.filter((q) => q.id !== requestId),
            }));
        }, event.timeout);
      }
    };
    try {
      await invoke("agent_open", { sessionId: id, events, directory });
    } catch (error) {
      events.onmessage({ kind: "closed", text: String(error) });
    }
  }
  async function send(
    id: number,
    action:
      | {
          type: "prompt";
          message: string;
        }
      | { type: "abort" | "close" }
      | { type: "confirm"; id: string; confirmed: boolean }
      | { type: "answer"; id: string; value: string }
      | { type: "cancel"; id: string },
  ) {
    if (action.type === "prompt" && action.message)
      update(id, (state) =>
        receiveAgent(state, { kind: "user", text: action.message }),
      );
    try {
      await invoke("agent_action", { sessionId: id, action });
      if ("id" in action && active.current.has(id))
        update(id, (state) => ({
          ...state,
          questions: state.questions.filter((q) => q.id !== action.id),
        }));
      return true;
    } catch (error) {
      if (active.current.has(id))
        update(id, (state) =>
          receiveAgent(state, { kind: "error", text: String(error) }),
        );
      return false;
    }
  }
  return {
    states,
    view,
    open,
    send,
    forget,
    show: setView,
    hide: () => setView(null),
  };
}
