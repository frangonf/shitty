import type { HTMLAttributes, ReactElement } from 'react';
import type { Workspace, Listener, Overview, SessionInfo, TerminalView } from '@potty/session';
interface PanelOptions extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'dangerouslySetInnerHTML'> {
    onEvent?: Listener;
    appearance?: {
        fontSize?: number;
        fontFamily?: string;
        cursor?: 'outline' | 'beam' | 'underline';
        palette?: 'midnight' | 'paper' | 'obsidian';
    };
}
export interface PanelProps extends PanelOptions {
    workspace: Workspace;
    sessionId: string;
    observe?: boolean;
    terminal?: never;
}
export interface BorrowedPanelProps extends PanelOptions {
    terminal: TerminalView;
    workspace?: never;
    sessionId?: never;
    observe?: never;
}
type Sessions = {
    sessions: SessionInfo[];
    sessionLimit?: number;
    history?: Overview['history'];
    loading: boolean;
    error?: unknown;
    project?: string;
    mode?: string;
};
export declare function PottyPanel({ workspace, sessionId, observe, terminal, onEvent, appearance, style, ...props }: PanelProps | BorrowedPanelProps): ReactElement;
export declare function useSessions(workspace: Workspace, interval?: number): Sessions;
export {};
