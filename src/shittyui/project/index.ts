import type { JobOutput } from "@shittyui/core";
export interface Job {
  id: string;
  name: string;
  started: number;
  ended: number;
  captured?: true;
  exitCode: number | null;
  signal?: number;
}
export interface Overview {
  project: string;
  sessions: { id: string; name: string; attached: boolean; task?: boolean }[];
  history?: Job[];
}
export { jobFragment, readJobLocation, type JobLocation } from "./location.js";

/** Only the host holds the authenticated workspace. */
export interface ResultSource {
  transcript(id: string): Promise<JobOutput | null>;
}
export function readJob(
  source: ResultSource,
  job: Pick<Job, "id" | "captured">,
): Promise<JobOutput | null> {
  return job.captured === true
    ? source.transcript(job.id)
    : Promise.resolve(null);
}
export function jobStatus(job: Job) {
  if (job.signal) return "Signal " + job.signal;
  return job.exitCode === null ? "Exit unknown" : "Exit " + job.exitCode;
}
