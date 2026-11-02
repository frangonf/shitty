import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const bootstrap = readFileSync("bootstrap/bash.sh", "utf8");

await test("Bash integration marks the first interactive prompt", () => {
  const home = mkdtempSync(join(tmpdir(), "shitty-bash-home-"));
  try {
    writeFileSync(
      join(home, ".bashrc"),
      `PS1='PROMPT> '\nPROMPT_COMMAND=('status=$?; PS1="DYNAMIC> "; printf "HOOK:%s\\n" "$status"')\n`,
    );
    const result = spawnSync(
      "bash",
      ["--noprofile", "--rcfile", "bootstrap/bash.sh", "-i"],
      {
        input: "false\nexit\n",
        encoding: "utf8",
        env: { ...process.env, HOME: home, HOSTNAME: "test-host" },
      },
    );

    assert.ok(result.stderr.split("\u001b]133;A\u0007").length - 1 >= 2);
    assert.ok(result.stderr.split("\u001b]133;B\u0007").length - 1 >= 2);
    assert.ok(result.stderr.includes("\u001b]133;C\u0007"));
    assert.ok(result.stdout.includes("\u001b]133;D;1\u0007"));
    assert.match(result.stdout, /HOOK:1/);
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
});

await test("Bash integration preserves prompt state and command status", (t) => {
  const home = mkdtempSync(join(tmpdir(), "shitty-bash-home-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const script = `
PS1='user$ '
PS2='continue> '
PS0='before '
PROMPT_COMMAND=('printf "ORIGINAL:%s\\n" "$?"')
source /dev/stdin <<'SHITTY_BOOTSTRAP'
${bootstrap}
SHITTY_BOOTSTRAP
printf 'PS1=%q\\nPS2=%q\\nPS0=%q\\n' "$PS1" "$PS2" "$PS0"
declare -p PROMPT_COMMAND
false
"${"${PROMPT_COMMAND[0]}"}"
printf 'RETURN=%s\\n' "$?"
false
eval "${"${PROMPT_COMMAND[1]}"}"
`;
  const result = spawnSync("bash", ["--noprofile", "--norc"], {
    input: script,
    encoding: "utf8",
    env: { ...process.env, HOME: home, HOSTNAME: "test-host" },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /133;A/);
  assert.match(result.stdout, /133;B/);
  assert.match(result.stdout, /133;C/);
  assert.match(
    result.stdout,
    /declare -a PROMPT_COMMAND=\(\[0\]="__shitty_prompt_command"/,
  );
  assert.ok(result.stdout.includes("\u001b]133;D;1\u0007"));
  assert.ok(result.stdout.includes("\u001b]7;file://"));
  assert.match(result.stdout, /RETURN=1/);
  assert.match(result.stdout, /ORIGINAL:1/);
});
