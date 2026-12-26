import { join } from "node:path"
import { devtoolsAddress, endWithThisProcess, stopOwnedSubprocess } from "../core/platform.ts"
import { createDevtoolsClient } from "./render-chrome-client.ts"

export type { Send } from "./render-chrome-client.ts"

/**
 * The runtime's own socket, taken when this module loads: the server registers a DOM for its
 * diagram checks later, and that DOM's WebSocket reaches no browser.
 */
const Socket = globalThis.WebSocket

/** What one server draws, or a command or a test without one. */
export type Renders = {
  /** The browsers it has now, also one that is still starting, by their stop. */
  browsers: Set<() => Promise<void>>
  /** The renders under way, each until it has removed its browser's folder. */
  running: Set<Promise<unknown>>
  /** It starts no browser any more, also not a second time for one that was killed. */
  stopped: boolean
}
const noRenders = (): Renders => ({ browsers: new Set(), running: new Set(), stopped: false })

/** Whose the next render is: the server's that started last. */
let current = noRenders()
const refuseWhenStopped = (renders: Renders) => {
  if (renders.stopped) throw new Error("QualityLayer is stopping")
}

/** Runs a render that the stop waits for. It starts its browser with the renders it is given. */
export async function trackRender<T>(render: (renders: Renders) => Promise<T>): Promise<T> {
  const mine = current
  refuseWhenStopped(mine)
  const running = render(mine)
  mine.running.add(running)
  try {
    return await running
  } finally {
    mine.running.delete(running)
  }
}

/** A server that stops never waits longer than this for a render. */
const STOPS_WITHIN_MS = 10_000

async function endRenders(renders: Renders): Promise<void> {
  renders.stopped = true
  await Promise.allSettled([...renders.browsers].map((stop) => stop()))
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, STOPS_WITHIN_MS)
  })
  await Promise.race([Promise.allSettled(renders.running), late])
  clearTimeout(timer)
}

/**
 * A server that starts draws for itself. What it gets back ends its own renders for good: a server that
 * stops leaves no Chrome and no browser folder behind, and another one in this process draws on.
 */
export function openRenders(): () => Promise<void> {
  const mine = noRenders()
  current = mine
  return () => endRenders(mine)
}

/** Ends every render there is now. A later one starts anew. */
export function stopRenderBrowsers(): Promise<void> {
  const ended = current
  current = noRenders()
  return endRenders(ended)
}

function chromeArgs(executable: string, profile: string, options: string[]): string[] {
  return [
    executable,
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-sync",
    "--hide-scrollbars",
    "--mute-audio",
    // A drawing needs no saved passwords: macOS's keychain would be asked, and slowly.
    "--use-mock-keychain",
    "--password-store=basic",
    ...options,
    ...(process.platform === "linux" ? ["--no-sandbox"] : []),
    "about:blank",
  ]
}

async function drainReader(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    for (;;) if ((await reader.read()).done) return
  } catch {}
}

/** The system ended the browser before it was up: no fault of the page or the settings, so worth another start. */
class ChromeKilled extends Error {}

async function formatStartupExitError(child: Bun.Subprocess, seen: string): Promise<Error> {
  const code = await child.exited
  const signal = child.signalCode
  const detail = seen.trim()
  const suffix = detail
    ? `: ${detail}`
    : "; no startup diagnostics were produced. If your agent sandbox restricts Chrome, use its approved browser or request rendering outside that sandbox."
  const Reason = signal === "SIGKILL" ? ChromeKilled : Error
  return new Reason(
    `Chrome stopped before it was ready (exit ${code}${signal ? `, ${signal}` : ""})${suffix}`,
  )
}

async function scanStderrForAddress(child: Bun.Subprocess): Promise<string> {
  const reader = (child.stderr as ReadableStream<Uint8Array>).getReader()
  const decoder = new TextDecoder()
  let seen = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (done) throw await formatStartupExitError(child, seen)
    seen = (seen + decoder.decode(value)).slice(-4096)
    const found = devtoolsAddress(seen)
    if (found !== null) {
      // The rest of its output is not read: let it drain.
      void drainReader(reader)
      return found
    }
  }
}

/** The time a render was given ran out: the browser or the page did not answer. */
export class RenderTimeout extends Error {}

export async function answeredWithin<T>(ms: number, answer: Promise<T>, late: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      answer,
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new RenderTimeout(late)), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** A browser that takes longer than this to start does not come any more. */
export const STARTS_WITHIN_MS = 45_000

function openDevtoolsSocket(address: string, withinMs: number): Promise<WebSocket> {
  const socket = new Socket(address)
  const opened = new Promise<WebSocket>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(socket), { once: true })
    socket.addEventListener(
      "error",
      () => reject(new Error("Chrome's DevTools socket did not open")),
      {
        once: true,
      },
    )
  })
  return answeredWithin(Math.min(30_000, withinMs), opened, "Chrome's DevTools socket did not open")
}

/** `options` for the browser itself, how long it may take to be up, and whose renders it is for. */
type ChromeStart = { options?: string[]; withinMs?: number; renders?: Renders }

async function launchChrome(
  executable: string,
  profile: string,
  onExit: () => void,
  { options = [], withinMs = STARTS_WITHIN_MS, renders = current }: ChromeStart,
) {
  let child: Bun.Subprocess
  try {
    refuseWhenStopped(renders)
    child = Bun.spawn(chromeArgs(executable, profile, options), {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    })
  } catch (cause) {
    onExit()
    throw cause
  }
  // A server that stops asks its browsers to close (endRenders): killed, one still writes for a while.
  const release = endWithThisProcess(child, true)
  /** Asks the browser to close by itself, once it can be asked. */
  let askToClose: (() => void) | undefined
  let stopping: Promise<void> | undefined
  const stop = (): Promise<void> => {
    stopping ??= stopOwnedSubprocess(child, askToClose)
    return stopping
  }
  renders.browsers.add(stop)
  void child.exited.then(() => {
    renders.browsers.delete(stop)
    release()
    onExit()
  })
  // A browser that does not come up is ended, never left behind.
  const ended = async (cause: unknown): Promise<never> => {
    await stop()
    throw cause
  }
  const late = `Chrome did not start in ${Math.round(withinMs / 1000)} s`
  const address = await answeredWithin(withinMs, scanStderrForAddress(child), late).catch(ended)
  const socket = await openDevtoolsSocket(address, withinMs).catch(ended)
  const { send, nextId } = createDevtoolsClient(socket)
  askToClose = () => {
    if (socket.readyState === Socket.OPEN)
      socket.send(JSON.stringify({ id: nextId(), method: "Browser.close" }))
  }
  return { send, stop: () => stop().finally(() => socket.close()) }
}

/**
 * A browser that is up. Now and then one is killed while it starts; it is started once more, with a
 * profile of its own inside the same folder. `onExit` is called once the browser that counts has ended.
 */
export async function startChrome(
  executable: string,
  profile: string,
  onExit: () => void,
  start: ChromeStart = {},
) {
  let ended = false
  let counts = false
  const settle = () => {
    counts = true
    if (ended) onExit()
  }
  try {
    const browser = await launchChrome(
      executable,
      profile,
      () => {
        ended = true
        if (counts) onExit()
      },
      start,
    )
    settle()
    return browser
  } catch (cause) {
    if (cause instanceof ChromeKilled)
      return launchChrome(executable, join(profile, "again"), onExit, start)
    settle()
    throw cause
  }
}
