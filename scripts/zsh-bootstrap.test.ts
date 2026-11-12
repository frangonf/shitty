import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const bootstrapPath = "bootstrap/zsh.zsh";

await test("zsh integration installs a semantic multiline editor widget", () => {
  const source = readFileSync(bootstrapPath, "utf8");

  assert.match(source, /__shitty_insert_newline/);
  assert.match(source, /line-pre-redraw __shitty_report_zle_state/);
  assert.match(source, /133;S;lines=%d/);
  assert.match(source, /bindkey -M (emacs|viins)/);
});

await test("zsh integration scopes semantic markers to the session token", () => {
  const source = readFileSync(bootstrapPath, "utf8");

  assert.match(source, /SHITTY_OSC133_TOKEN/);
  assert.match(source, /__SHITTY_OSC_TAG/);
});

await test("zsh integration marks the first prompt and command lifecycle", () => {
  assert.ok(existsSync(bootstrapPath), `${bootstrapPath} must exist`);

  const root = mkdtempSync(join(tmpdir(), "shitty-zsh-home-"));
  const home = join(root, "home");
  const integration = join(root, "integration");
  const workingDirectory = join(root, "space é");
  mkdirSync(home);
  mkdirSync(integration);
  mkdirSync(workingDirectory);
  try {
    writeFileSync(join(home, ".zshrc"), "PS1='PROMPT> '\nPS2='CONTINUE> '\n");
    copyFileSync(bootstrapPath, join(integration, ".zshrc"));

    const result = spawnSync("zsh", ["-d", "-i"], {
      input: "false\nprint -r -- one \\\ntwo\ntrue\nexit\n",
      encoding: "utf8",
      cwd: workingDirectory,
      env: {
        ...process.env,
        HOME: home,
        ZDOTDIR: integration,
        SHITTY_USER_ZDOTDIR: home,
        SHITTY_TEMP_ZDOTDIR: integration,
        SHITTY_OSC133_TOKEN: "test-token",
      },
    });
    const output = `${result.stdout}${result.stderr}`;

    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      output.split("\u001b]133;A;shitty=test-token\u0007").length - 1 >= 2,
    );
    assert.ok(
      output.split("\u001b]133;B;shitty=test-token\u0007").length - 1 >= 2,
    );
    assert.ok(output.includes("\u001b]133;C;shitty=test-token\u0007"));
    assert.ok(output.includes("\u001b]133;P;k=c;shitty=test-token\u0007"));
    assert.ok(output.includes("\u001b]133;D;1;shitty=test-token\u0007"));
    assert.ok(!output.includes("\u001b]133;A\u0007"));
    assert.ok(!output.includes("\u001b]133;B\u0007"));
    assert.ok(!output.includes("\u001b]133;C\u0007"));
    assert.ok(!output.includes("\u001b]133;D;1\u0007"));
    assert.ok(output.includes("\u001b]7;file://"));
    assert.ok(output.includes("/space%20%C3%A9\u0007"));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("zsh integration hides the marker token from user configuration and child processes", () => {
  const root = mkdtempSync(join(tmpdir(), "shitty-zsh-token-"));
  const home = join(root, "home");
  const integration = join(root, "integration");
  mkdirSync(home);
  mkdirSync(integration);
  try {
    writeFileSync(
      join(home, ".zshrc"),
      [
        'print -r -- "RC_ENV:$(env | grep -c SHITTY_OSC133_TOKEN)"',
        "PS1='PROMPT> '",
        "",
      ].join("\n"),
    );
    copyFileSync(bootstrapPath, join(integration, ".zshrc"));

    const result = spawnSync("zsh", ["-d", "-i"], {
      input:
        'print -r -- "CHILD_ENV:$(env | grep -c secret-token)"\nprint -r -- "SHELL_VAR:${__SHITTY_OSC_TOKEN-unset}"\nexit\n',
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: home,
        ZDOTDIR: integration,
        SHITTY_USER_ZDOTDIR: home,
        SHITTY_TEMP_ZDOTDIR: integration,
        SHITTY_OSC133_TOKEN: "secret-token",
      },
    });
    const output = `${result.stdout}${result.stderr}`;

    assert.match(output, /RC_ENV:0/);
    assert.match(output, /CHILD_ENV:0/);
    assert.match(output, /SHELL_VAR:unset/);
    assert.ok(output.includes("\u001b]133;A;shitty=secret-token\u0007"));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("zsh integration removes its private startup directory before user configuration", () => {
  const root = mkdtempSync(join(tmpdir(), "shitty-zsh-cleanup-"));
  const home = join(root, "home");
  const integration = join(root, "integration");
  mkdirSync(home);
  mkdirSync(integration);
  try {
    writeFileSync(
      join(home, ".zshrc"),
      [
        '[[ ! -d ${SHITTY_EXPECT_TEMP} ]] && print -r -- "TEMP:removed"',
        'print -r -- "USER_ZDOTDIR:${ZDOTDIR}"',
        "PS1='PROMPT> '",
        "",
      ].join("\n"),
    );
    copyFileSync(bootstrapPath, join(integration, ".zshrc"));

    const result = spawnSync("zsh", ["-d", "-i"], {
      input: "exit\n",
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: home,
        ZDOTDIR: integration,
        SHITTY_USER_ZDOTDIR: home,
        SHITTY_TEMP_ZDOTDIR: integration,
        SHITTY_EXPECT_TEMP: integration,
      },
    });

    assert.match(result.stdout, /TEMP:removed/);
    assert.match(result.stdout, new RegExp(`USER_ZDOTDIR:${home}`));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("zsh integration preserves special hooks, dynamic prompts, and exit status", () => {
  const root = mkdtempSync(join(tmpdir(), "shitty-zsh-hooks-"));
  const home = join(root, "home");
  const integration = join(root, "integration");
  mkdirSync(home);
  mkdirSync(integration);
  try {
    writeFileSync(
      join(home, ".zshrc"),
      [
        "PS1='ORIGINAL> '",
        "precmd() {",
        "  local command_status=$?",
        "  PS1='DYNAMIC> '",
        '  print -r -- "PRECMD:${command_status}"',
        "}",
        'preexec() { print -r -- "PREEXEC:$1"; }',
        'array_precmd() { print -r -- "ARRAY_PRECMD:$?"; }',
        'array_preexec() { print -r -- "ARRAY_PREEXEC:$1"; }',
        "precmd_functions=(array_precmd)",
        "preexec_functions=(array_preexec)",
        "",
      ].join("\n"),
    );
    copyFileSync(bootstrapPath, join(integration, ".zshrc"));

    const result = spawnSync("zsh", ["-d", "-i"], {
      input: "false\ntrue\nexit\n",
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: home,
        ZDOTDIR: integration,
        SHITTY_USER_ZDOTDIR: home,
        SHITTY_TEMP_ZDOTDIR: integration,
      },
    });
    const output = `${result.stdout}${result.stderr}`;

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PRECMD:1/);
    assert.match(result.stdout, /PREEXEC:false/);
    assert.match(result.stdout, /ARRAY_PRECMD:1/);
    assert.match(result.stdout, /ARRAY_PREEXEC:false/);
    assert.ok(output.includes("\u001b]133;D;1\u0007"));
    assert.ok(output.includes("\u001b]133;A\u0007DYNAMIC> "));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("zsh integration wraps the continuation prompt once", () => {
  const root = mkdtempSync(join(tmpdir(), "shitty-zsh-ps2-"));
  const home = join(root, "home");
  const integration = join(root, "integration");
  mkdirSync(home);
  mkdirSync(integration);
  try {
    writeFileSync(
      join(home, ".zshrc"),
      ["PS1='PROMPT> '", "PS2='CONTINUE> '", ""].join("\n"),
    );
    copyFileSync(bootstrapPath, join(integration, ".zshrc"));

    const result = spawnSync("zsh", ["-d", "-i"], {
      input:
        'print -r -- "PS2LEN:${#PS2}"\ntrue\nprint -r -- "PS2LEN:${#PS2}"\nexit\n',
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: home,
        ZDOTDIR: integration,
        SHITTY_USER_ZDOTDIR: home,
        SHITTY_TEMP_ZDOTDIR: integration,
        SHITTY_OSC133_TOKEN: "deadbeef",
      },
    });

    const lengths = [...result.stdout.matchAll(/PS2LEN:(\d+)/g)].map((match) =>
      Number(match[1]),
    );
    assert.equal(lengths.length, 2, result.stderr);
    assert.equal(lengths[0], lengths[1], result.stderr);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
