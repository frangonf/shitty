import type { Action, Listener, Workspace } from "./index.mjs";
export type AgentRequest = {
    readonly sessionId: string;
    readonly type: 'command' | 'text';
    readonly text: string;
};
export type AgentSessionOptions = {
    sessionId: string;
    receive: Listener;
    approve(request: AgentRequest, signal: AbortSignal): boolean | Promise<boolean>;
};
/** The only handle to pass to an agent. Revocation is permanent. */
export type AgentInput = {
    /** Propose a single line followed by Enter. */
    command(text: string): Promise<boolean>;
    /** Propose a single line without submitting it. */
    text(text: string): Promise<boolean>;
};
export type AgentSession = {
    readonly sessionId: string;
    readonly control: 'human' | 'agent' | 'closed';
    send(action: Action): boolean;
    grant(): AgentInput;
    takeOver(): void;
    detach(): Promise<void>;
};
/** Share one existing terminal attachment. The human starts in control. */
export declare function agentSession(workspace: Workspace, { sessionId, receive, approve }: AgentSessionOptions): Promise<AgentSession>;
