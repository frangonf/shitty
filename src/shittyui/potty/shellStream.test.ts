// @vitest-environment node
import { it, expect, vi } from "vitest";
import { ShellStream, Transcript } from "./shellStream";
const bytes = (text: string) => new TextEncoder().encode(text);
it("frames split shell records without consuming VT, UTF-8 or prompt-shaped output", () => {
  const text =
    "\x1eabc:begin\x1fhello 界\x1b[2J\x1enot-a-marker\x1f\x1eabc:7:/tmp/é\x1f";
  for (let n = 1; n < bytes(text).length; n++) {
    const begin = vi.fn(),
      prompt = vi.fn();
    const parser = new ShellStream("abc", begin, prompt);
    const output: number[] = [];
    const input = bytes(text);
    for (let i = 0; i < input.length; i += n)
      parser.push(input.slice(i, i + n), (data) => output.push(...data));
    expect(begin).toHaveBeenCalledOnce();
    expect(prompt).toHaveBeenCalledWith(7, "/tmp/é");
    expect(new TextDecoder().decode(new Uint8Array(output))).toBe(
      "hello 界\x1b[2J\x1enot-a-marker\x1f",
    );
  }
});
it("keeps bounded lines while treating overwritten or cursor-addressed output as a screen", () => {
  const log = new Transcript();
  for (const byte of bytes("line\r\n界\trow"))
    log.append(new Uint8Array([byte]));
  expect(log.finish()).toBe("line\n界\trow");
  const huge = new Transcript();
  huge.append(bytes("a".repeat(90000)));
  expect(huge.finish()).toHaveLength(65536);
  expect(huge.truncated).toBe(true);
  const styles = new Transcript();
  styles.append(bytes("\x1b[1;"));
  styles.append(bytes("34mbin\x1b[m\r\n"));
  expect(styles.finish()).toBe("bin\n");
  for (const value of [
    "foo\rbar",
    "\x1b[Hfoo",
    "\u0000",
    "\x1b[8msecret",
    "\x1b[2J\x1b[32mfooter",
  ]) {
    const stream = new Transcript();
    stream.append(bytes(value));
    expect(stream.finish()).toBeNull();
  }
});
