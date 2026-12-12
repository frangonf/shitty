/** Extract bounded copy targets only. These values never become hrefs or shell input. */
export function outputReferences(lines: string[]): string[] {
  const references = new Set<string>();
  for (const line of lines) {
    for (const word of line.split(/\s+/u)) {
      if (word.length > 2048) continue;
      const value = word.replace(/^[("'[]+/u, "").replace(/[)"'\],.;]+$/u, "");
      if (
        /^(?:https?:\/\/|(?:~|\.{1,2})?\/)[^/]/iu.test(value) &&
        !/[\p{Cc}\p{Cf}]/u.test(value)
      ) {
        references.add(value);
        if (references.size === 10) return [...references];
      }
    }
  }
  return [...references];
}
