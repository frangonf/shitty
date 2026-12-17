// These entry points exist only in the packed archives, not in the workspace.
declare module "@shittyui/react/styles" {
  export const readerStyles: string;
}
declare module "@shittyui/core/fixtures/commands.json" {
  const commands: { items: unknown[] };
  export default commands;
}
