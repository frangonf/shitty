import { framePull } from "./framePull";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { SessionUiState } from "../sessionState";
import {
  historyCursor,
  mergeSemanticUpdate,
  runningCommandOwnsTerminal,
  type ShittyUiSnapshot,
} from "./semanticSnapshot";
import type { LiveVtFrame } from "./LiveVtSurface";
import {
  afterPrompt,
  findLiveSurfaceStartRow,
  deriveLiveVtModel,
} from "./liveVtModel";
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
  const uiSnapshotRef = useRef<ShittyUiSnapshot | null>(null);
  const pulledFrame = useRef(0);
  const gridPull = useRef<ReturnType<typeof framePull> | null>(null);
  const feedPull = useRef<ReturnType<typeof framePull> | null>(null);
  const [rendererMetrics] = useState(() => new RendererMetrics());
  const receiveFrame = useEffectEvent(
    (bytes: ArrayBuffer, revision: number) => {
      const skipped = skippedFrameCount(pulledFrame.current, revision);
      if (skipped) rendererMetrics.frameSkipped(skipped);
      const decoded = rendererMetrics.measure("decode", () =>
        decodeSnapshot(bytes),
      );
      rendererMetrics.frameReceived(decoded.sequence);
      setLiveVtFrame(
        needsModels && !decoded.altScreen
          ? deriveFrame(decoded, rendererMetrics)
          : null,
      );
      setSnapshot(decoded);
      pulledFrame.current = revision;
    },
  );
  const currentRevision = useEffectEvent(() => session.frameRevision);
  useEffect(() => {
    if (sessionId === null) return;
    let active = true;
    const fail = (reason: unknown) => setActionError(String(reason));
    const grid = framePull(async () => {
      const revision = currentRevision();
      const bytes = await invoke<ArrayBuffer>("session_frame", { sessionId });
      if (active) receiveFrame(bytes, revision);
    }, fail);
    const feed = framePull(async () => {
      const base = uiSnapshotRef.current;
      const value = await invoke<unknown>("session_ui_snapshot", {
        sessionId,
        after: historyCursor(base),
      });
      if (!active) return;
      const decoded = mergeSemanticUpdate(base, value);
      if (!decoded) {
        if (!base) throw new Error("Missing feed history");
        uiSnapshotRef.current = null;
        feed.request();
        return;
      }
      uiSnapshotRef.current = decoded;
      setUiSnapshot(decoded);
    }, fail);
    gridPull.current = grid;
    feedPull.current = feed;
    return () => {
      active = false;
      grid.close();
      feed.close();
    };
  }, [sessionId, setActionError]);
  useEffect(
    () => gridPull.current?.request(),
    [session.frameRevision, needsModels, sessionId],
  );
  useEffect(() => feedPull.current?.request(), [session.uiRevision, sessionId]);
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
  const fullModel = metrics.measure("derive", () =>
    deriveLiveVtModel(snapshot, { fullScreen: true }),
  );
  const model = afterPrompt(fullModel, findLiveSurfaceStartRow(snapshot));
  return { model, fullModel, readyAt: performance.now() };
}
