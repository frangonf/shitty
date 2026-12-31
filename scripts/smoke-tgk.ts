// Launch one unprivileged, key-only OpenSSH server with a fixed local job.
import { execFileSync, spawn } from "node:child_process";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createInterface } from "node:readline";

const tg = realpathSync(
  process.env.TG ?? execFileSync("which", ["tg"], { encoding: "utf8" }).trim(),
);
const user = userInfo();
assert(
  process.platform === "linux" && user.uid > 0,
  "Run as an ordinary Linux user",
);
const sshd = "/usr/sbin/sshd";
let binary: string | undefined;
for await (const line of createInterface({ input: process.stdin })) {
  const artifact = JSON.parse(line) as {
    reason: string;
    target?: { name: string };
    executable?: string | null;
  };
  if (
    artifact.reason === "compiler-artifact" &&
    artifact.target?.name === "tgk_openssh" &&
    artifact.executable
  ) {
    binary = artifact.executable;
  }
}
assert(binary, "The test executable was not built");
const testName = "interactive_applications_over_openssh";
assert(
  execFileSync(binary, ["--list", "--ignored"], { encoding: "utf8" })
    .split("\n")
    .includes(testName + ": test"),
  "Missing SSH integration test",
);
const portProbe = createServer();
portProbe.listen(0, "127.0.0.1");
await once(portProbe, "listening");
const addr = portProbe.address();
assert(addr && typeof addr === "object");
const port = String(addr.port);
await new Promise<void>((resolve) => portProbe.close(() => resolve()));

// StrictModes requires a private ancestor. Use a short-lived home directory.
const dir = mkdtempSync(join(homedir(), ".shitty-ssh-"));
try {
  assert(
    /^[a-zA-Z0-9_./-]+$/.test(dir) && /^[a-zA-Z0-9_.-]+$/.test(user.username),
  );
  const file = (name: string) => join(dir, name);
  for (const name of ["host", "client"])
    execFileSync("ssh-keygen", [
      "-q",
      "-t",
      "ed25519",
      "-f",
      file(name),
      "-N",
      "",
    ]);
  const fp = execFileSync("ssh-keygen", ["-lf", file("host.pub")], {
    encoding: "utf8",
  }).split(" ")[1];
  assert(fp);
  writeFileSync(
    file("image.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"><rect width="160" height="80" fill="red"/></svg>',
  );
  writeFileSync(
    file("bar.json"),
    JSON.stringify({
      animation: false,
      grid: { top: 0, bottom: 0, left: 0, right: 0 },
      xAxis: { type: "category", data: ["A", "B"], show: false },
      yAxis: { max: 2, show: false },
      series: [{ type: "bar", data: [1, 2], itemStyle: { color: "#00ff00" } }],
    }),
  );
  writeFileSync(
    file("page.html"),
    '<!doctype html><body style="background:red"><script>addEventListener("keydown",event=>{if(event.key==="x") document.body.style.background="blue"})</script></body>',
  );
  writeFileSync(file("sample"), "local fixture\n");
  writeFileSync(
    file("run"),
    [
      "set -eu",
      "cd " + dir,
      "export HOME=$PWD XDG_CACHE_HOME=$PWD XDG_CONFIG_HOME=$PWD XDG_DATA_HOME=$PWD",
      "export TGK_TRANSPORT=inline TGK_MAX_FPS=10 TGK_THEME=dark TGK_COLOR_CORRECTION=off",
      "tg='" + tg.replaceAll("'", "'\\''") + "'",
      "vim -Nu NONE -n -i NONE sample",
      "grep -qx 'local fixture edited' sample",
      "echo vim-ok",
      '"$tg" show --cols 32 --rows 8 image.svg',
      "read -r _",
      '"$tg" chart --cols 32 --rows 8 bar.json',
      "echo chart-ok",
      "read -r _",
      '"$tg" web --no-toolbar page.html',
      "echo demo-ready",
      "read -r _",
      '"$tg" demo',
      "echo done-ok",
      "read -r _",
    ].join("\n") + "\n",
  );
  writeFileSync(
    file("config"),
    [
      "ListenAddress 127.0.0.1",
      "Port " + port,
      "HostKey " + file("host"),
      "PidFile " + file("pid"),
      "AllowUsers " + user.username,
      "AuthenticationMethods publickey",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
      "AuthorizedKeysFile " + file("client.pub"),
      "PermitUserEnvironment no",
      "PermitUserRC no",
      "DisableForwarding yes",
      "ForceCommand /bin/sh " + file("run"),
    ].join("\n") + "\n",
  );
  const daemon = spawn(sshd, ["-D", "-e", "-f", file("config")], {
    stdio: "inherit",
  });
  const stopped = once(daemon, "close");
  try {
    const deadline = Date.now() + 5000;
    while (!existsSync(file("pid"))) {
      assert(
        daemon.exitCode === null && Date.now() < deadline,
        "sshd failed to start",
      );
      await delay(25);
    }
    const test = spawn(
      binary,
      ["--ignored", "--nocapture", "--exact", testName],
      {
        timeout: 130000,
        stdio: "inherit",
        env: {
          ...process.env,
          TGK_TEST_PORT: port,
          TGK_TEST_USER: user.username,
          TGK_TEST_FINGERPRINT: fp,
          TGK_TEST_KEY: file("client"),
          ...(process.argv.includes("--replay")
            ? { TGK_TEST_REPLAY: file("demo.json") }
            : { TGK_TEST_REPLAY: undefined }),
        },
      },
    );
    await once(test, "exit");
    assert.equal(test.exitCode, 0);
    if (process.argv.includes("--replay")) {
      const { replay } = await import("./replay-tgk.ts");
      await replay(file("demo.json"));
    }
  } finally {
    daemon.kill();
    await stopped;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
