import { framePull } from "./framePull";
import type { TerminalSource } from "./terminalHost";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  FeedHistory,
  runningCommandOwnsTerminal,
  type ShittyUiSnapshot,
} from "@shittyui/core";
import type { LiveVtFrame } from "./LiveVtSurface";
import {
  afterPrompt,
  findLiveSurfaceStartRow,
  deriveLiveVtModel,
} from "./liveVtModel";
import { RendererMetrics, skippedFrameCount } from "./renderMetrics";
import type { Snapshot } from "./snapshot";
import { TerminalImageCache, type ImageSurfaces } from "./terminalImages";

// Each workspace is keyed by session ID, so a switch gets fresh pull state.
export function useTerminalSnapshots(
  source: TerminalSource,
  session: { frameRevision: number; uiRevision: number },
  requestLiveFrame: boolean,
  setActionError: (message: string) => void,
  graphicsEnabled = false,
  onGraphics?: (enabled: boolean) => void,
) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [images, setImages] = useState<ImageSurfaces>();
  const imageFailure = useEffectEvent(() => {
    onGraphics?.(false);
    setActionError(
      "SSH terminal images were disabled after a read error. You can try again in Settings.",
    );
  });

  const [uiSnapshot, setUiSnapshot] = useState<ShittyUiSnapshot | null>(null);
  const [feedFailed, setFeedFailed] = useState(false);
  const [liveVtFrame, setLiveVtFrame] = useState<LiveVtFrame | null>(null);
  const needsModels =
    requestLiveFrame && runningCommandOwnsTerminal(uiSnapshot);
  const uiSnapshotRef = useRef<ShittyUiSnapshot | null>(null);
  const pulledFrame = useRef(0);
  const gridPull = useRef<ReturnType<typeof framePull> | null>(null);
  const feedPull = useRef<ReturnType<typeof framePull> | null>(null);
  const [rendererMetrics] = useState(() => new RendererMetrics());
  const receiveFrame = useEffectEvent((decoded: Snapshot, revision: number) => {
    const skipped = skippedFrameCount(pulledFrame.current, revision);
    if (skipped) rendererMetrics.frameSkipped(skipped);
    rendererMetrics.frameReceived(decoded.sequence);
    setLiveVtFrame(
      needsModels && !decoded.altScreen && !decoded.images.length
        ? deriveFrame(decoded, rendererMetrics)
        : null,
    );
    setSnapshot(decoded);
    pulledFrame.current = revision;
  });
  const currentRevision = useEffectEvent(() => session.frameRevision);
  useEffect(() => {
    let active = true;
    const cache = new TerminalImageCache();
    const fail = (reason: unknown) => setActionError(String(reason));
    const grid = framePull(async () => {
      const revision = currentRevision();
      const decoded = await source.readFrame(rendererMetrics);
      if (!active) return;
      let surfaces: ImageSurfaces | undefined;
      if (graphicsEnabled && source.readImage) {
        try {
          surfaces = await cache.load(decoded.images, source.readImage);
        } catch {
          cache.close();
          if (active) imageFailure();
        }
      }
      if (active) {
        setImages(surfaces);
        receiveFrame(decoded, revision);
      }
    }, fail);
    gridPull.current = grid;
    if (!source.readFeed) {
      feedPull.current = null;
      return () => {
        active = false;
        cache.close();
        grid.close();
      };
    }
    const history = new FeedHistory(uiSnapshotRef.current);
    const feed = framePull(
      async () => {
        if (!source.readFeed) return;
        const retrying = history.needsRefresh;
        const value = await source.readFeed(history.cursor);
        if (!active) return;
        const decoded = history.apply(value);
        if (!decoded) {
          if (!history.snapshot || retrying)
            throw new Error("Missing or stale feed history");
          // Keep the retained history, but hide any stale composer until resync.
          setFeedFailed(true);
          feed.request();
          return;
        }
        setFeedFailed(false);
        uiSnapshotRef.current = decoded;
        setUiSnapshot(decoded);
      },
      (reason) => {
        history.invalidate();
        setFeedFailed(true);
        fail(reason);
      },
    );
    feedPull.current = feed;
    return () => {
      active = false;
      cache.close();
      grid.close();
      feed.close();
    };
  }, [source, rendererMetrics, setActionError, graphicsEnabled]);
  useEffect(
    () => gridPull.current?.request(),
    [session.frameRevision, needsModels, source, graphicsEnabled],
  );
  useEffect(() => {
    if (source.readFeed) feedPull.current?.request();
  }, [session.uiRevision, source, graphicsEnabled]);
  return {
    feedFailed,
    snapshot,
    images: graphicsEnabled ? images : undefined,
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
