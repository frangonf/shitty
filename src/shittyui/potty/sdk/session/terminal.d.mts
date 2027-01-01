import type { Listener, OpenOptions, Snapshot, TerminalInput, Workspace } from "./index.mjs";
/** Keyboard data accepted by the browser renderer, without a DOM dependency. */
export type KeyInput = {
    key: string;
    code?: string;
    keyCode?: number;
    repeat?: boolean;
    isComposing?: boolean;
    shiftKey?: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
    getModifierState?(key: string): boolean;
};
export declare const keyEvent: (event: KeyInput) => Extract<TerminalInput, {
    type: 'key';
}> | null;
/** Draw pixels below and above a transparent text grid without a second controller. */
export interface GraphicsRenderer {
    /** Supply same-sized canvases spanning exactly the cell grid. Includes explicit cell backgrounds. */
    render(snapshot: Snapshot, foreground?: string): void;
    dispose(): void;
}
export declare const createGraphicsRenderer: (underlay: HTMLCanvasElement, overlay: HTMLCanvasElement) => GraphicsRenderer;
export interface TerminalView {
    readonly sessionId: string;
    readonly readOnly: boolean;
    /** Present while a structured command can receive input. Check before sending deferred input. */
    readonly commandId?: string;
    send(input: TerminalInput): boolean;
    /** Synchronously replay ready, the latest screen and any final event. */
    subscribe(listener: Listener): () => void;
}
export interface TerminalHandle extends TerminalView {
    /** Revoke every view and release this attachment. The workspace stays open. */
    detach(): Promise<void>;
}
/** One attachment shared by replaceable renderers. Only the owner detaches it. */
export declare function openTerminal(workspace: Workspace, options?: OpenOptions): Promise<TerminalHandle>;
