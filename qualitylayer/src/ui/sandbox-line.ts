// How the App talks to a page in a sandboxed frame (`allow-scripts` without `allow-same-origin`). Such a
// page has no origin a message could name, so the App never posts to its window: the page hands over one
// end of a channel when it opens, and what the App says goes there and nowhere else. Another page the
// frame went to does not hear the App by merely standing there.
//
// What a page says still comes through its window: any script in it can speak, so every message is
// taken for this frame's own and then checked by whoever reads it.

/** How browsers write the origin of a sandboxed page. */
const NO_ORIGIN = "null"

/** A page whose load never ends (it stopped it itself) listens all the same. */
const LISTENS_WITHIN_MS = 6_000

const HELLO = "ql:line"

/**
 * The page's end, before the page's own scripts. The port keeps what is said until the page has loaded;
 * then each message arrives in the page's window as one from its parent, where its scripts listen.
 */
export const PAGE_LINE = `<script data-ql>(() => {
  const line = new MessageChannel();
  const listen = () => { line.port1.onmessage = (event) => dispatchEvent(new MessageEvent("message", { data: event.data, source: parent })); };
  addEventListener("load", listen);
  setTimeout(listen, ${LISTENS_WITHIN_MS});
  parent.postMessage({ type: "${HELLO}" }, "*", [line.port2]);
})();</script>`

export type FrameNow = () => HTMLIFrameElement | null | undefined

/** Hears the page the frame shows now, and no other window. Returns how to stop. */
export function hearFrame(frame: FrameNow, hear: (event: MessageEvent) => void): () => void {
  const onMessage = (event: MessageEvent) => {
    const page = frame()?.contentWindow
    if (event.origin !== NO_ORIGIN || !page || event.source !== page) return
    hear(event)
  }
  window.addEventListener("message", onMessage)
  return () => window.removeEventListener("message", onMessage)
}

/** The App's end of the line to the page in one frame. It ends with the page: a frame that goes takes it along. */
export class FrameLine {
  private port: MessagePort | null = null
  private waiting: object[] = []

  /** `greeting`: what every page is told first, also one that was loaded anew. */
  constructor(private readonly greeting: () => readonly object[] = () => []) {}

  /** Before the page is there, what is said waits for it, in order. */
  say(message: object): void {
    if (this.port === null) this.waiting.push(message)
    else this.port.postMessage(message)
  }

  /** What the greeting says as well: the page there now hears it, one still to come is greeted with it. */
  update(message: object): void {
    this.port?.postMessage(message)
  }

  /** Takes the port of a page that opens, in place of the page before it; false for any other message. */
  take({ data, ports }: Pick<MessageEvent, "data" | "ports">): boolean {
    const [port] = ports
    if (data?.type !== HELLO || port === undefined) return false
    this.port?.close()
    this.port = port
    for (const message of [...this.greeting(), ...this.waiting.splice(0)]) port.postMessage(message)
    return true
  }
}
