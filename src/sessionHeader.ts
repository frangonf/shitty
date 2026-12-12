export function sessionHeaderLabel({
  host,
  port,
}: {
  host: string;
  port: number;
}): string {
  if (port === 22) return host;
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}
