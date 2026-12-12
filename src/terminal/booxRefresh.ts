import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef } from "react";

import {
  CleanRefreshPolicy,
  redrewRows,
  sameLiveGrid,
  type RefreshFrame,
} from "./cleanRefresh";
import type { ShittyUiSnapshot } from "./semanticSnapshot";

export type RefreshBounds = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

const SCROLL_REPORT_INTERVAL_MS = 90;
const REGION_BATCH_INTERVAL_MS = 65;
const CLEAN_REFRESH_IDLE_MS = 200;

export function clipRefreshBounds(
  area: RefreshBounds,
  clip: RefreshBounds,
): RefreshBounds {
  return {
    left: Math.max(area.left, clip.left),
    top: Math.max(area.top, clip.top),
    right: Math.min(area.right, clip.right),
    bottom: Math.min(area.bottom, clip.bottom),
  };
}

export function useBooxRefresh(fastScroll: boolean, regional: boolean) {
  const lastScroll = useRef(-Infinity);
  const pending = useRef<RefreshBounds | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const reportScroll = useCallback(() => {
    const now = performance.now();
    if (now - lastScroll.current < SCROLL_REPORT_INTERVAL_MS) return;
    lastScroll.current = now;
    void invoke("update_display", { update: { kind: "scroll" } }).catch(
      () => {},
    );
  }, []);

  const reportRegion = useCallback((region: RefreshBounds) => {
    const bounds = clipRefreshBounds(region, {
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
    });
    if (bounds.left >= bounds.right || bounds.top >= bounds.bottom) return;

    const previous = pending.current;
    pending.current = previous
      ? {
          left: Math.min(previous.left, bounds.left),
          top: Math.min(previous.top, bounds.top),
          right: Math.max(previous.right, bounds.right),
          bottom: Math.max(previous.bottom, bounds.bottom),
        }
      : bounds;
    if (timer.current !== undefined) return;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      const area = pending.current;
      pending.current = null;
      if (!area) return;
      const scale = window.devicePixelRatio || 1;
      void invoke("update_display", {
        update: {
          kind: "region",
          left: Math.floor(area.left * scale),
          top: Math.floor(area.top * scale),
          right: Math.ceil(area.right * scale),
          bottom: Math.ceil(area.bottom * scale),
        },
      }).catch(() => {});
    }, REGION_BATCH_INTERVAL_MS);
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      pending.current = null;
    },
    [regional],
  );

  return {
    reportScroll: fastScroll ? reportScroll : undefined,
    reportRegion: regional ? reportRegion : undefined,
  };
}

export function useCleanDisplayRefresh(
  enabled: boolean,
  frame: RefreshFrame | null,
  ui: ShittyUiSnapshot | null,
): void {
  const policy = useRef<CleanRefreshPolicy | null>(null);
  const scheduled = useRef<number | undefined>(undefined);
  const previousFrame = useRef<RefreshFrame | null>(null);
  const idle = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      if (scheduled.current !== undefined)
        cancelAnimationFrame(scheduled.current);
      scheduled.current = undefined;
      window.clearTimeout(idle.current);
      idle.current = undefined;
      previousFrame.current = null;
      policy.current = null;
    },
    [enabled],
  );

  useEffect(() => {
    if (!enabled) return;
    policy.current ??= new CleanRefreshPolicy();
    const refresh = policy.current.observe(frame, ui);
    const previous = previousFrame.current;
    if (frame !== previous) {
      previousFrame.current = frame;
      if (
        !frame?.altScreen ||
        !previous?.altScreen ||
        !sameLiveGrid(previous, frame)
      ) {
        window.clearTimeout(idle.current);
        idle.current = undefined;
      } else if (
        redrewRows(
          frame,
          idle.current === undefined ? Math.ceil(frame.rows / 2) : 1,
        )
      ) {
        window.clearTimeout(idle.current);
        idle.current = window.setTimeout(() => {
          idle.current = undefined;
          if (!document.hidden)
            void invoke("update_display", { update: { kind: "clean" } }).catch(
              () => {},
            );
        }, CLEAN_REFRESH_IDLE_MS);
      }
    }
    if (frame?.altScreen && scheduled.current !== undefined) {
      cancelAnimationFrame(scheduled.current);
      scheduled.current = undefined;
    }
    if (!refresh || scheduled.current !== undefined) return;

    // Let the WebView paint the restored primary screen before refreshing it.
    scheduled.current = requestAnimationFrame(() => {
      scheduled.current = requestAnimationFrame(() => {
        scheduled.current = undefined;
        if (!document.hidden) void invoke("refresh_display").catch(() => {});
      });
    });
  }, [enabled, frame, ui]);
}
