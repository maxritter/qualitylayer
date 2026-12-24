import { join } from "node:path"
import { devtoolsAddress, endWithThisProcess, stopOwnedSubprocess } from "../core/platform.ts"
import { createDevtoolsClient } from "./render-chrome-client.ts"

export type { Send } from "./render-chrome-client.ts"

/**
 * The runtime's own socket, taken when this module loads: the server registers a DOM for its
 * diagram checks later, and that DOM's WebSocket reaches no browser.
 */
const Socket = globalThis.WebSocket

/** The browsers renders have open now, by their stop. */
const openBrowsers = new Set<() => Promise<void>>()

/** Ends every browser a render still has open: a server that stops leaves no Chrome behind. */
export async function stopRenderBrowsers(): Promise<void> {
  await Promise.allSettled([...openBrowsers].map((stop) => stop()))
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

async function readDevtoolsAddress(child: Bun.Subprocess): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      scanStderrForAddress(child),
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new Error("Chrome did not start in 45 s")), 45_000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function openDevtoolsSocket(address: string): Promise<WebSocket> {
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
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      opened,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Chrome's DevTools socket did not open")), 30_000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function launchChrome(
  executable: string,
  profile: string,
  onExit: () => void,
  options: string[] = [],
) {
  let child: Bun.Subprocess
  try {
    child = Bun.spawn(chromeArgs(executable, profile, options), {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    })
  } catch (cause) {
    onExit()
    throw cause
  }
  const release = endWithThisProcess(child)
  void child.exited.then(() => {
    release()
    onExit()
  })
  // A browser that does not come up is ended, never left behind.
  const ended = async (cause: unknown): Promise<never> => {
    await stopOwnedSubprocess(child)
    throw cause
  }
  const address = await readDevtoolsAddress(child).catch(ended)
  const socket = await openDevtoolsSocket(address).catch(ended)
  const { send, nextId } = createDevtoolsClient(socket)
  let stopping: Promise<void> | undefined
  const stop = (): Promise<void> => {
    stopping ??= (async () => {
      openBrowsers.delete(stop)
      try {
        await stopOwnedSubprocess(child, () => {
          if (socket.readyState === Socket.OPEN)
            socket.send(JSON.stringify({ id: nextId(), method: "Browser.close" }))
        })
      } finally {
        socket.close()
      }
    })()
    return stopping
  }
  openBrowsers.add(stop)
  return { send, stop }
}

/**
 * A browser that is up. Now and then one is killed while it starts; it is started once more, with a
 * profile of its own inside the same folder. `onExit` is called once the browser that counts has ended.
 */
export async function startChrome(
  executable: string,
  profile: string,
  onExit: () => void,
  options: string[] = [],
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
      options,
    )
    settle()
    return browser
  } catch (cause) {
    if (cause instanceof ChromeKilled)
      return launchChrome(executable, join(profile, "again"), onExit, options)
    settle()
    throw cause
  }
}
