// The page's side of a sandboxed frame, for tests in a DOM that runs no frame of its own.

/** The page in `frame` opens its line, as it does each time it loads. Returns what the App says to it. */
export function openLine(frame: HTMLIFrameElement): Record<string, unknown>[] {
  const told: Record<string, unknown>[] = []
  const port = { postMessage: (data: Record<string, unknown>) => told.push(data), close() {} }
  const hello = new MessageEvent("message", {
    data: { type: "ql:line" },
    origin: "null",
    source: frame.contentWindow,
  })
  Object.defineProperty(hello, "ports", { value: [port] })
  window.dispatchEvent(hello)
  return told
}
