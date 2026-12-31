import type { TerminalInput, Snapshot } from "./protocol.mjs";
export type { TerminalInput, Snapshot };
export type { CommandStatus, Graphics, ImageAsset, ImagePlacement, ImageTile, } from "./protocol.mjs";
export type SessionInfo = {
    id: string;
    name: string;
    pid: number | null;
    attached: boolean;
    observers: number;
    cols: number;
    rows: number;
    task?: boolean;
};
export type Overview = {
    sessionLimit?: number;
    history?: Array<{
        id: string;
        name: string;
        started: number;
        captured?: true;
        ended: number;
        exitCode: number;
        signal?: number;
    }>;
    sessions: SessionInfo[];
    project: string;
    mode: string;
    host?: string;
    account?: string;
    managerId?: string;
    attachOnly?: boolean;
    pinnedSessionId?: string;
};
export type Event = {
    type: 'ready';
    sessionId: string;
    pid: number;
    name: string;
    readOnly: boolean;
    shell?: {
        executable: string;
    };
} | {
    type: 'snapshot';
    snapshot: Snapshot;
    sequence: number;
    sessionId: string;
} | {
    type: 'error' | 'notice';
    message: string;
} | {
    type: 'exit';
    exitCode: number;
    signal?: number;
    message?: string;
};
export type Listener = (event: Event) => void;
export type Action = TerminalInput | {
    type: 'kill';
} | {
    type: 'rename';
    name: string;
};
export type Channel = {
    id: string;
    send(event: Action): boolean;
    detach(): Promise<void>;
};
export type Attachment = Channel & {
    sessionId: string;
    readOnly: boolean;
};
export type Transcript = {
    text: string;
    truncated: boolean;
};
export type LaunchOptions = {
    name?: string;
    argv?: string[];
    capture?: true;
};
export type OpenOptions = LaunchOptions & {
    sessionId?: string;
    observe?: boolean;
    managerId?: string;
};
export interface Provider {
    list(): Promise<Overview>;
    transcript?(sessionId: string): Promise<Transcript | null>;
    open(options: OpenOptions, receive: Listener): Promise<Channel>;
    dispose?(): void | Promise<void>;
}
export interface Workspace extends Provider {
    transcript(sessionId: string): Promise<Transcript | null>;
    open(options: OpenOptions, receive: Listener): Promise<Attachment>;
    create(receive: Listener, options?: LaunchOptions): Promise<Attachment>;
    start(options?: LaunchOptions): Promise<string>;
    attach(id: string, receive: Listener): Promise<Attachment>;
    watch(id: string, receive: Listener): Promise<Attachment>;
    dispose(): Promise<void>;
}
export declare const projectClient: (token: string, request?: typeof fetch) => Provider;
export declare function hostWorkspace(link: string, request?: typeof fetch): Workspace;
export declare function sessions(provider: Provider): Workspace;
export { agentSession, type AgentInput, type AgentRequest, type AgentSession, type AgentSessionOptions, } from "./agent.mjs";
export { createGraphicsRenderer, type GraphicsRenderer, keyEvent, openTerminal, type KeyInput, type TerminalHandle, type TerminalView, } from "./terminal.mjs";
