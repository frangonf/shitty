// @vitest-environment node
import { expect, it, vi } from "vitest";
import { readJob, jobStatus, type Job } from "@shittyui/potty";
const job: Job = {
  id: "job-1",
  name: "Display only",
  started: 1,
  ended: 2,
  exitCode: 7,
};

it("looks up one opt-in result by ID without attaching or acting on the label", async () => {
  const source = {
    transcript: vi.fn(() => Promise.resolve({ text: "", truncated: true })),
    attach: vi.fn(),
    start: vi.fn(),
  };
  expect(await readJob(source, job)).toBeNull();
  expect(source.transcript).not.toHaveBeenCalled();
  expect(await readJob(source, { ...job, captured: true })).toEqual({
    text: "",
    truncated: true,
  });
  expect(source.transcript).toHaveBeenCalledExactlyOnceWith(job.id);
  expect(source.start).not.toHaveBeenCalled();
  expect(source.attach).not.toHaveBeenCalled();
});
it("distinguishes evicted output, failed reads and signal exits", async () => {
  const captured = { ...job, captured: true } as const;
  await expect(
    readJob({ transcript: () => Promise.resolve(null) }, captured),
  ).resolves.toBeNull();
  await expect(
    readJob({ transcript: () => Promise.reject(Error("denied")) }, captured),
  ).rejects.toThrow("denied");
  expect(jobStatus({ ...job, signal: 9 })).toBe("Signal 9");
  expect(jobStatus({ ...job, exitCode: null })).toBe("Exit unknown");
  expect(jobStatus(job)).toBe("Exit 7");
});
