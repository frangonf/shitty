import { expect, it } from "vitest";

import { CleanRefreshPolicy, type RefreshFrame } from "./cleanRefresh";
import { ROW_DIRTY } from "./snapshot";
import {
  UI_SNAPSHOT_VERSION,
  type CommandItem,
  type ShittyUiSnapshot,
} from "./semanticSnapshot";

function frame({
  dirty = 0,
  ...overrides
}: Partial<RefreshFrame> & { dirty?: number } = {}): RefreshFrame {
  return {
    altScreen: false,
    atBottom: true,
    cols: 80,
    rows: 24,
    fullDamage: false,
    rowFlags: (row) => (row < dirty ? ROW_DIRTY : 0),
    ...overrides,
  };
}

function command(
  id: number,
  phase: CommandItem["phase"],
  exitStatus: number | null = null,
): CommandItem {
  return {
    kind: "command",
    id,
    phase,
    exitStatus,
    command: "example",
    cursorOffset: null,
    output: [],
    workingDirectory: null,
    commandTruncated: false,
    outputTruncated: false,
  };
}

function ui(...items: CommandItem[]): ShittyUiSnapshot {
  return {
    version: UI_SNAPSHOT_VERSION,
    revision: 1,
    integration: "active",
    items,
  };
}

it("refreshes once per observed alternate-screen exit without shell integration", () => {
  const policy = new CleanRefreshPolicy();
  expect(policy.observe(frame(), null)).toBe(false);
  expect(policy.observe(frame({ altScreen: true }), null)).toBe(false);
  expect(policy.observe(frame(), null)).toBe(true);
  expect(policy.observe(frame(), null)).toBe(false);
  expect(policy.observe(frame({ altScreen: true }), null)).toBe(false);
  expect(policy.observe(frame(), null)).toBe(true);
});

it.each(["before", "after", "alongside"])(
  "coalesces command completion arriving %s the alternate-screen exit",
  (order) => {
    const policy = new CleanRefreshPolicy();
    const running = ui(command(8, "running"));
    const finished = ui(command(8, "completed", 0), command(9, "editing"));
    const alternate = frame({ altScreen: true });
    const primary = frame({ fullDamage: true });
    policy.observe(frame(), running);
    expect(policy.observe(alternate, running)).toBe(false);
    if (order === "before")
      expect(policy.observe(alternate, finished)).toBe(false);
    expect(
      policy.observe(primary, order === "after" ? running : finished),
    ).toBe(true);
    expect(policy.observe(primary, finished)).toBe(false);
    expect(policy.observe(frame({ dirty: 20 }), finished)).toBe(false);
  },
);

it("requests one refresh for a completed primary-screen command that redrew half of the grid", () => {
  const policy = new CleanRefreshPolicy();
  const running = ui(command(8, "running"));
  const finished = ui(command(8, "completed", 0));
  policy.observe(frame(), running);
  const damaged = frame({ dirty: 12 });
  expect(policy.observe(damaged, running)).toBe(false);
  expect(policy.observe(damaged, finished)).toBe(true);
  expect(policy.observe(frame({ fullDamage: true }), finished)).toBe(false);
});

it("uses the next committed frame when the completion arrives ahead of the damage", () => {
  const policy = new CleanRefreshPolicy();
  const primary = frame();
  policy.observe(primary, ui(command(8, "editing")));
  const finished = ui(command(8, "completed", 0));
  expect(policy.observe(primary, finished)).toBe(false);
  expect(policy.observe(frame({ dirty: 18 }), finished)).toBe(true);
  expect(policy.observe(frame({ dirty: 18 }), finished)).toBe(false);
});

it("coalesces exit and completion when the semantic running state was skipped", () => {
  const policy = new CleanRefreshPolicy();
  const editing = ui(command(8, "editing"));
  policy.observe(frame({ altScreen: true }), editing);
  const primary = frame({ fullDamage: true });
  expect(policy.observe(primary, editing)).toBe(true);
  const finished = ui(command(8, "completed", 0), command(9, "editing"));
  expect(policy.observe(primary, finished)).toBe(false);
  expect(policy.observe(frame({ dirty: 23 }), finished)).toBe(false);
});

it.each([
  { dirty: 2 },
  { rows: 32, fullDamage: true },
  { atBottom: false, fullDamage: true },
])(
  "ignores small updates, resizes and scrollback when a command ends (%o)",
  (damage) => {
    const policy = new CleanRefreshPolicy();
    const running = ui(command(8, "running"));
    const finished = ui(command(8, "completed", 0));
    policy.observe(frame(), running);
    const painted = frame(damage);
    expect(policy.observe(painted, running)).toBe(false);
    expect(policy.observe(painted, finished)).toBe(false);
    expect(policy.observe(frame({ rows: painted.rows }), finished)).toBe(false);
  },
);

it("ignores preexisting command history and recoveries without an exit status", () => {
  const policy = new CleanRefreshPolicy();
  const running = ui(command(5, "completed", 0), command(6, "running"));
  expect(policy.observe(frame({ dirty: 24 }), running)).toBe(false);
  const damaged = frame({ dirty: 24 });
  expect(policy.observe(damaged, running)).toBe(false);
  const recovered = ui(command(5, "completed", 0), command(6, "completed"));
  expect(policy.observe(damaged, recovered)).toBe(false);
  expect(policy.observe(frame({ fullDamage: true }), recovered)).toBe(false);
});
