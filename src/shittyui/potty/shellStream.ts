const encoder = new TextEncoder();
const maxRecord = 8192;
const maxOutput = 65536;

/** Only the guest shell adapter sees these records. All other bytes go to Ghostty. */
export class ShellStream {
  readonly #prefix: Uint8Array;
  #partial = new Uint8Array();
  constructor(
    nonce: string,
    readonly begin: () => void,
    readonly prompt: (status: number, directory: string) => void,
  ) {
    this.#prefix = encoder.encode("\x1e" + nonce + ":");
  }

  push(chunk: Uint8Array, output: (data: Uint8Array) => void) {
    if (this.#partial.length) {
      const both = new Uint8Array(this.#partial.length + chunk.length);
      both.set(this.#partial);
      both.set(chunk, this.#partial.length);
      chunk = both;
      this.#partial = new Uint8Array();
    }
    let from = 0;
    while (from < chunk.length) {
      const start = chunk.indexOf(30, from);
      if (start < 0) {
        output(chunk.subarray(from));
        return;
      }
      if (start > from) output(chunk.subarray(from, start));
      const available = chunk.subarray(start, start + this.#prefix.length);
      if (!available.every((byte, i) => byte === this.#prefix[i])) {
        output(chunk.subarray(start, start + 1));
        from = start + 1;
        continue;
      }
      const payload = start + this.#prefix.length;
      const end = chunk.subarray(start, start + maxRecord).indexOf(31);
      if (end < 0 && chunk.length - start < maxRecord) {
        this.#partial = chunk.slice(start);
        return;
      }
      const record =
        end < 0
          ? ""
          : new TextDecoder().decode(chunk.subarray(payload, start + end));
      const result = /^(\d{1,3}):(.*)$/su.exec(record);
      if (record === "begin") this.begin();
      else if (result && Number(result[1]) <= 255)
        this.prompt(Number(result[1]), result[2]!);
      else {
        output(chunk.subarray(start, start + 1));
        from = start + 1;
        continue;
      }
      from = start + end + 1;
    }
  }
}

/** Keep a bounded plain-text copy alongside Ghostty. Cursor movement, conceal,
 * repaint and other terminal controls always require the decoded screen. */
export class Transcript {
  #decoder = new TextDecoder();
  #tail: string | null = "";
  #styled = false;
  truncated = false;
  append(data: Uint8Array) {
    if (this.#tail === null) return;
    if (
      data.some(
        (c) =>
          c === 127 || (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 27),
      )
    ) {
      this.#tail = null;
      return;
    }
    this.#styled ||= data.includes(27);
    const chunk = this.#decoder.decode(data, { stream: true });
    if (
      /\r(?!\n|$)/u.test(chunk) ||
      (this.#tail.endsWith("\r") && chunk && !chunk.startsWith("\n"))
    ) {
      this.#tail = null;
      return;
    }
    this.truncated ||= this.#tail.length + chunk.length > maxOutput;
    this.#tail =
      this.#styled && this.truncated
        ? null
        : (this.#tail + chunk).slice(-maxOutput);
  }
  finish() {
    if (this.#tail === null || this.#tail.endsWith("\r")) return null;
    let text = (this.#tail + this.#decoder.decode()).replaceAll("\r\n", "\n");
    // Whitelist only simple, visible SGR styles such as BusyBox ls colors.
    // All bytes, including disallowed sequences, have already gone to Ghostty.
    if (this.#styled) {
      const parts = text.split("\x1b");
      for (let i = 1; i < parts.length; i++) {
        const sgr = /^\[([0-9;]{0,48})m/u.exec(parts[i]!);
        if (
          !sgr ||
          !sgr[1]!
            .split(";")
            .every((p) =>
              /^(?:[0-7]?|2[2-579]|[34][0-79]|9[0-7]|10[0-7])$/u.test(p),
            )
        )
          return null;
        parts[i] = parts[i]!.slice(sgr[0].length);
      }
      text = parts.join("");
    }
    return /[\u0080-\u009f]/u.test(text) ? null : text;
  }
}
