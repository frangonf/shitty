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
  | { type: "moshRoaming"; waiting: boolean }
  | { type: "frameReady" }
  | { type: "uiRevision" }
  | { type: "shittyUiAvailable"; available: boolean }
  | ({ type: "hostKeyPrompt" } & HostKeyPrompt)
  | { type: "bell" }
  | { type: "title"; title: string }
  | { type: "workingDirectory"; path: string }
  | { type: "clipboardDenied" }
  | { type: "exitStatus"; status: number }
  | { type: "error"; message: string };

export interface SessionUiState {
  status: SessionStatus;
  moshWaiting: boolean;
  frameRevision: number;
  uiRevision: number;
  title: string;
  workingDirectory: string;
  hostKeyPrompt: HostKeyPrompt | null;
  error: string | null;
  exitStatus: number | null;
  bellCount: number;
  clipboardDeniedCount: number;
  /** null until the session reports whether integrated zsh launched. */
  shittyUiAvailable: boolean | null;
}

export const initialSessionState: SessionUiState = {
  status: "disconnected",
  moshWaiting: false,
  frameRevision: 0,
  uiRevision: 0,
  title: "",
  workingDirectory: "",
  hostKeyPrompt: null,
  error: null,
  exitStatus: null,
  bellCount: 0,
  clipboardDeniedCount: 0,
  shittyUiAvailable: null,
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
    case "moshRoaming":
      return { ...state, moshWaiting: event.waiting };
    case "frameReady":
      return { ...state, frameRevision: state.frameRevision + 1 };
    case "uiRevision":
      return { ...state, uiRevision: state.uiRevision + 1 };
    case "shittyUiAvailable":
      return { ...state, shittyUiAvailable: event.available };
    case "hostKeyPrompt":
      return { ...state, hostKeyPrompt: event };
    case "bell":
      return { ...state, bellCount: state.bellCount + 1 };
    case "title":
      return { ...state, title: event.title };
    case "workingDirectory":
      return { ...state, workingDirectory: event.path };
    case "clipboardDenied":
      return { ...state, clipboardDeniedCount: state.clipboardDeniedCount + 1 };
    case "exitStatus":
      return { ...state, exitStatus: event.status };
    case "error":
      return { ...state, error: event.message };
  }
}
