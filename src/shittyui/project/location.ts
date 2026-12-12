/** A locator carries no gateway, project name, search terms or authorization. */
export interface JobLocation {
  id: string;
  line: number;
}
const locationPattern =
  /^#job\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\/([1-9]\d{0,4})$/u;
export function readJobLocation(fragment: string): JobLocation | null {
  const match = locationPattern.exec(fragment);
  if (!match || Number(match[2]) > 65536) return null;
  return { id: match[1]!, line: Number(match[2]) };
}

export function jobFragment({ id, line }: JobLocation) {
  const fragment = "#job/" + id + "/" + line;
  if (!readJobLocation(fragment)) throw Error("Invalid job location");
  return fragment;
}
