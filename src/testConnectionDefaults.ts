export interface TestConnectionDefaults {
  host: string;
  username: string;
  port: string;
  configured: boolean;
}

export interface TestConnectionEnvironment {
  VITE_SHITTY_TEST_HOST?: string;
  VITE_SHITTY_TEST_USERNAME?: string;
  VITE_SHITTY_TEST_PORT?: string;
}

export function resolveTestConnectionDefaults(
  environment: TestConnectionEnvironment,
): TestConnectionDefaults {
  const host = environment.VITE_SHITTY_TEST_HOST?.trim() ?? "";
  const username = environment.VITE_SHITTY_TEST_USERNAME?.trim() ?? "";
  const configuredPort = environment.VITE_SHITTY_TEST_PORT?.trim() ?? "";
  const parsedPort = Number(configuredPort);
  const port =
    configuredPort !== "" &&
    Number.isInteger(parsedPort) &&
    parsedPort >= 1 &&
    parsedPort <= 65_535
      ? String(parsedPort)
      : "22";
  return { host, username, port, configured: host !== "" && username !== "" };
}
