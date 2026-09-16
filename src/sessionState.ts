export type SessionStatus =
  "connecting" | "authenticating" | "connected" | "disconnected";

export interface HostKeyPrompt {
  host: string;
  port: number;
  algorithm: string;
  fingerprint: string;
  previousFingerprint: string | null;
}

export type SessionEvent =
  | { type: "status"; status: SessionStatus }
  | { type: "frameReady" }
  | { type: "blocksChanged" }
  | ({ type: "hostKeyPrompt" } & HostKeyPrompt)
  | { type: "bell" }
  | { type: "title"; title: string }
  | { type: "workingDirectory"; path: string }
  | { type: "clipboardDenied" }
  | { type: "exitStatus"; status: number }
  | { type: "error"; message: string };

export interface SessionUiState {
  status: SessionStatus;
  frameRevision: number;
  blockRevision: number;
  title: string;
  workingDirectory: string;
  hostKeyPrompt: HostKeyPrompt | null;
  error: string | null;
  exitStatus: number | null;
  bellCount: number;
}

export const initialSessionState: SessionUiState = {
  status: "disconnected",
  frameRevision: 0,
  blockRevision: 0,
  title: "",
  workingDirectory: "",
  hostKeyPrompt: null,
  error: null,
  exitStatus: null,
  bellCount: 0,
};

export type SessionAction = SessionEvent | { type: "reset" };

export function reduceSessionEvent(
  state: SessionUiState,
  event: SessionAction,
): SessionUiState {
  switch (event.type) {
    case "reset":
      return initialSessionState;
    case "status":
      return {
        ...state,
        status: event.status,
        hostKeyPrompt:
          event.status === "connecting" ? null : state.hostKeyPrompt,
      };
    case "frameReady":
      return { ...state, frameRevision: state.frameRevision + 1 };
    case "blocksChanged":
      return { ...state, blockRevision: state.blockRevision + 1 };
    case "hostKeyPrompt":
      return { ...state, hostKeyPrompt: event };
    case "bell":
      return { ...state, bellCount: state.bellCount + 1 };
    case "title":
      return { ...state, title: event.title };
    case "workingDirectory":
      return { ...state, workingDirectory: event.path };
    case "clipboardDenied":
      return state;
    case "exitStatus":
      return { ...state, exitStatus: event.status };
    case "error":
      return { ...state, error: event.message };
  }
}
