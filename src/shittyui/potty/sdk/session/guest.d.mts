import { type Workspace, type TerminalView } from "./index.mjs";
import type { Enrollment, NetbirdStatus, DeviceChallenge } from "./netbird.mjs";
export type { Enrollment, NetbirdStatus, DeviceChallenge, } from "./netbird.mjs";
export declare const forgetIdentity: (options: {
    name: string;
    managementURL?: string;
}) => Promise<void>;
export type WorkFile = {
    path: string;
    bytes: Uint8Array;
};
export type GuestRecipeResult = {
    exitCode: number;
    stdout: Uint8Array;
};
export interface GuestOptions {
    /** Cancel a pending startup. Dispose the workspace once it has started. */
    signal?: AbortSignal;
    onNetbirdAuth?: (request: DeviceChallenge) => void;
    assets?: string;
    /** Seed /work on the offline built-in guest. An empty array starts a new project. */
    workFiles?: WorkFile[];
    /** A range-readable URL or a small image downloaded and verified before enrollment. */
    distro?: string | {
        url: string;
        sha256: string;
    };
    tools?: Array<{
        name: string;
        url: string;
        sha256: string;
    }>;
    /** Initial grid for new guest PTYs, before the first frame. Defaults to 80×24. */
    initialSize?: {
        cols: number;
        rows: number;
    };
    memoryMiB?: number;
    /** Maximum concurrent sessions, 1–8. Defaults to four. */
    sessionLimit?: number;
    network?: {
        kind: 'direct';
        endpoint: string;
    } | {
        kind: 'gateway';
        endpoint?: string;
        token: string;
    };
    /** Requires the optional Iroh assets. One paired peer and one TCP port. */
    iroh?: {
        mode: 'publish' | 'dial';
        relay: string;
        port: number;
    };
    /**
     * Experimental. Unpack one verified .tar.gz bundle in an offline guest, start
     * its HTTP server on guest loopback and keep a checkpoint for resets.
     */
    app?: {
        url: string;
        sha256: string;
        argv: string[];
        port: number;
        /** Optional [offset, length] byte ranges in a content-named disk image. */
        prefetch?: {
            sha256: string;
            bytes: number;
            ranges: [number, number][];
        };
    };
    /** Requires the optional NetBird assets. */
    netbird?: Enrollment & {
        publish?: {
            port: number;
            guestPort: number;
        }[];
    };
    internet?: {
        hosts: string[];
    };
    proxy?: {
        url: string;
        hosts: string[];
    };
}
export interface GuestWorkspace extends Workspace {
    /** An ephemeral endpoint. Verify the remote ID before pairing. */
    iroh?: {
        readonly id: string;
        pair(id: string): Promise<void>;
    };
    /** Present when the guest was started with an app bundle. */
    app?: {
        /** Give one preview access to the app's port. Transfers the message port. */
        serve(port: MessagePort): Promise<void>;
        /** Restore the first ready state. Ends guest sessions and revokes existing
         * preview ports. Call serve with a fresh port after the reset completes. */
        reset(): Promise<void>;
    };
    /** Read just the selected relative paths from a guest started with workFiles. */
    readWorkFiles?(paths: string[]): Promise<WorkFile[]>;
    /** Change admission without ending existing sessions. */
    setSessionLimit(limit: number): Promise<number>;
    /** Choose a distributed exit, or pass null to stop public access. */
    selectNetbirdExit?(id: string | null): Promise<void>;
    /** Reports the latest guest ping without sending another. */
    netbirdStatus?(): Promise<NetbirdStatus>;
    onNetbirdStatus?(listener: (status: NetbirdStatus | null) => void): () => void;
}
export type CommandShellOptions = Pick<GuestOptions, 'assets' | 'signal' | 'initialSize' | 'memoryMiB'>;
export type CommandOptions = {
    /** Request a bounded PTY interval. This may include echoed input or background writers. */
    capture?: true;
    /** Includes delivery and execution. Defaults to five minutes. Expiry ends this guest. */
    timeoutMs?: number;
};
export type CommandOutput = {
    kind: 'text';
    scope: 'pty';
    text: string;
    truncated: boolean;
} | {
    kind: 'unavailable';
    reason: 'disabled' | 'nonlinear' | 'ambiguous' | 'unknown';
};
/** Shell reports are forgeable. Never use them as execution receipts. */
type CommandMetadata = {
    id: string;
    durationMs: number;
} & ({
    source: 'shell';
    outcome: 'succeeded' | 'failed' | 'interrupted';
    exitCode: number;
    cwd: string;
} | {
    source: 'unknown';
    outcome: 'unknown';
    exitCode: null;
    cwd: null;
});
export type CommandResult = CommandMetadata & {
    output: CommandOutput;
};
export type CommandEvent = {
    type: 'started';
    id: string;
    source: 'shell';
} | ({
    type: 'completed';
} & CommandMetadata);
export interface CommandShell {
    /** A borrowed view of the one PTY. Unsubscribe to switch renderers. */
    readonly terminal: TerminalView;
    /** At most one outstanding command. No automatic retries. */
    run(script: string, options?: CommandOptions): Promise<CommandResult>;
    /** Request Ctrl+C for a started command. Acceptance does not guarantee delivery. */
    interrupt(): boolean;
    /** Events contain metadata only. Only run() returns requested output. */
    onCommand(listener: (event: CommandEvent) => void): () => void;
    /** Revoke input and stop the dedicated offline guest. */
    dispose(): Promise<void>;
}
/** Experimental. One persistent interactive shell on the built-in offline image. */
export declare function createCommandShell(options?: CommandShellOptions): Promise<CommandShell>;
export declare function createGuest(options?: GuestOptions): Promise<GuestWorkspace>;
/** Run a reviewed recipe offline. The filter recipe executes the supplied shell script. */
export declare function runGuestRecipe(recipe: 'cmp' | 'sort' | 'filter', files: WorkFile[], { assets, signal }?: Pick<GuestOptions, 'assets' | 'signal'>): Promise<GuestRecipeResult>;
