import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { SessionUiState } from "../sessionState";
import {
  decodeShittyUiSnapshot,
  runningCommandOwnsTerminal,
  type ShittyUiSnapshot,
} from "./semanticSnapshot";
import type { LiveVtFrame } from "./LiveVtSurface";
import { deriveLiveVtModel } from "./liveVtModel";
import { RendererMetrics, skippedFrameCount } from "./renderMetrics";
import { decodeSnapshot, demoSnapshot, type Snapshot } from "./snapshot";

// Each workspace is keyed by session ID, so a switch gets fresh pull state.
export function useTerminalSnapshots(
  sessionId: number | null,
  session: SessionUiState,
  requestLiveFrame: boolean,
  setActionError: (message: string) => void,
) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  const [uiSnapshot, setUiSnapshot] = useState<ShittyUiSnapshot | null>(null);
  const [liveVtFrame, setLiveVtFrame] = useState<LiveVtFrame | null>(null);
  const needsModels =
    requestLiveFrame && runningCommandOwnsTerminal(uiSnapshot);
  const wantModels = useRef(false);
  const activeWorkspace = useRef(false);
  const uiSnapshotRef = useRef<ShittyUiSnapshot | null>(null);
  const wantedFrame = useRef(0);
  const pulledFrame = useRef(0);
  const framePulling = useRef(false);
  const wantedUiRevision = useRef(0);
  const pulledUiRevision = useRef(0);
  const uiPulling = useRef(false);
  const [rendererMetrics] = useState(() => new RendererMetrics());
  useEffect(() => {
    activeWorkspace.current = true;
    return () => {
      activeWorkspace.current = false;
    };
  }, []);

  useEffect(() => {
    if (sessionId !== null) return;
    let active = true;
    const demo = isTauri()
      ? invoke<ArrayBuffer>("demo_snapshot")
          .then(decodeSnapshot)
          .catch(demoSnapshot)
      : Promise.resolve(demoSnapshot());
    void demo.then((value) => {
      if (active) setSnapshot(value);
    });
    return () => {
      active = false;
    };
  }, [sessionId]);
  useEffect(() => {
    // A view change can require a live frame even when the PTY is idle.
    wantModels.current = needsModels;
    wantedFrame.current = session.frameRevision;
    if (sessionId === null || framePulling.current) return;
    requestAnimationFrame(() => {
      if (!activeWorkspace.current || framePulling.current) return;
      framePulling.current = true;
      const pull = async (): Promise<void> => {
        do {
          const revision = wantedFrame.current;
          try {
            const bytes = await invoke<ArrayBuffer>("session_frame", {
              sessionId,
            });
            if (!activeWorkspace.current) return;
            const skipped = skippedFrameCount(pulledFrame.current, revision);
            if (skipped > 0) rendererMetrics.frameSkipped(skipped);
            const decoded = rendererMetrics.measure("decode", () =>
              decodeSnapshot(bytes),
            );
            rendererMetrics.frameReceived(decoded.sequence);
            setLiveVtFrame(
              wantModels.current && !decoded.altScreen
                ? deriveFrame(decoded, rendererMetrics)
                : null,
            );
            setSnapshot(decoded);
            pulledFrame.current = revision;
          } catch (error) {
            if (activeWorkspace.current) {
              setActionError(String(error));
            }
            return;
          }
        } while (
          pulledFrame.current < wantedFrame.current &&
          activeWorkspace.current
        );
      };
      void pull().finally(() => {
        framePulling.current = false;
      });
    });
  }, [
    needsModels,
    rendererMetrics,
    session.frameRevision,
    sessionId,
    setActionError,
  ]);

  useEffect(() => {
    wantedUiRevision.current = session.uiRevision;
    if (sessionId === null || uiPulling.current) return;
    requestAnimationFrame(() => {
      if (!activeWorkspace.current || uiPulling.current) return;
      uiPulling.current = true;
      const pull = async (): Promise<void> => {
        do {
          const revision = wantedUiRevision.current;
          try {
            const value = await invoke<unknown>("session_ui_snapshot", {
              sessionId,
            });
            if (!activeWorkspace.current) return;
            const decoded = decodeShittyUiSnapshot(value);
            uiSnapshotRef.current = decoded;
            setUiSnapshot(decoded);
            pulledUiRevision.current = revision;
          } catch (error) {
            if (activeWorkspace.current) {
              setActionError(String(error));
            }
            return;
          }
        } while (
          pulledUiRevision.current < wantedUiRevision.current &&
          activeWorkspace.current
        );
      };
      void pull().finally(() => {
        uiPulling.current = false;
      });
    });
  }, [session.uiRevision, sessionId, setActionError]);

  return {
    snapshot,
    uiSnapshot,
    uiSnapshotRef,
    rendererMetrics,
    liveVtFrame: needsModels ? liveVtFrame : null,
  };
}

function deriveFrame(
  snapshot: Snapshot,
  metrics: RendererMetrics,
): LiveVtFrame {
  const model = metrics.measure("derive", () => deriveLiveVtModel(snapshot));
  const fullModel =
    model.startRow === 0
      ? model
      : metrics.measure("derive", () =>
          deriveLiveVtModel(snapshot, { fullScreen: true }),
        );
  return { model, fullModel, readyAt: performance.now() };
}
