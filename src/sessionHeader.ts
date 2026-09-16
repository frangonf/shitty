export function sessionHeaderLabel(host: string | null): string {
  return host === null ? "mobile SSH terminal" : `connected · ${host}`;
}
