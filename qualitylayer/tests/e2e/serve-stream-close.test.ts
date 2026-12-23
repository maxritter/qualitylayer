import { expect, test } from "bun:test"
import { connect } from "node:net"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("stopping the App closes its event stream without a truncated HTTP response", async () => {
  const chrome = findChrome()
  if (chrome === null) {
    expect(process.env.QUALITYLAYER_REQUIRE_RENDER).not.toBe("1")
    return
  }
  await ensureBuilt()
  const repo = await tmpRepo()
  await repo.run(["task", "start", "Teams alongside Slack"])
  const server = await startCockpit(repo)
  const browser = await launchChrome(chrome)
  try {
    const page = await browser.open(`${server.base}/?token=${server.token}`)
    await page.waitFor("document.querySelector('[data-testid=\"home\"]')")
    await Bun.sleep(300)
    await server.stop()
    await Bun.sleep(100)
    // Reconnecting requests may be refused after shutdown; a truncated response is still a fault.
    expect(page.errors.filter((error) => !error.includes("net::ERR_CONNECTION_REFUSED"))).toEqual(
      [],
    )
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})

// The latest an idle connection may close: Bun's 10 s timeout plus its sweep. The Windows nightly saw
// it close at 15.9 s, outside the 14 s of the other systems; the streams' silence lasts 25 s there.
const idleCloseLimit = process.platform === "win32" ? 20_000 : 14_000

test("both event streams outlive Bun's idle timeout, and an idle plain connection closes after it", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  // The soak left this setting off (PERFORMANCE.md); the test runs the server with it on.
  repo.env.QUALITYLAYER_TUNING = "streamOnlyNoTimeout=1"
  const server = await startCockpit(repo)
  const socket = connect({ host: "127.0.0.1", port: server.port })
  socket.on("error", () => {})
  const aborts = [new AbortController(), new AbortController()]
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve)
      socket.once("error", reject)
    })
    // A read whose headers never finish: the connection sits idle from the first byte on.
    socket.write(`GET /api/tasks HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n`)
    const closedAt = new Promise<number>((resolve) => {
      const began = performance.now()
      socket.once("close", () => resolve(performance.now() - began))
    })
    // The streams send a hello and then nothing for 25 s: only a disabled timeout keeps them open.
    const ended = [false, false]
    for (const [n, path] of ["/stream", "/api/setup/events"].entries()) {
      const response = await server.api(path, { signal: (aborts[n] as AbortController).signal })
      expect(response.status).toBe(200)
      const reader = (response.body as ReadableStream<Uint8Array>).getReader()
      void (async () => {
        try {
          for (;;) if ((await reader.read()).done) break
        } catch {
          // aborted by the test at the end
        }
        ended[n] = true
      })()
    }
    // Bun's default is 10 s, swept every few seconds: the plain connection closes between 8 and 14 s
    // on macOS and Linux. Wait for it to close, not for a fixed time, then give the streams the
    // same five seconds past it that the fixed wait gave.
    const closed = await Promise.race([closedAt, Bun.sleep(30_000).then(() => null)])
    console.log(`serve-stream-close: the idle plain connection closed after ${closed} ms`)
    expect(closed).not.toBeNull()
    expect(closed as number).toBeGreaterThanOrEqual(8_000)
    expect(closed as number).toBeLessThan(idleCloseLimit)
    await Bun.sleep(5_000)
    expect(ended).toEqual([false, false])
  } finally {
    for (const abort of aborts) abort.abort()
    socket.destroy()
    await server.kill()
    repo.cleanup()
  }
})

test("SIGTERM closes an unfinished HTTP request instead of waiting for the client forever", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const server = await startCockpit(repo)
  const socket = connect({ host: "127.0.0.1", port: server.port })
  socket.on("error", () => {})
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve)
      socket.once("error", reject)
    })
    socket.write(
      `PUT /api/config HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nOrigin: ${server.base}\r\nx-qualitylayer-token: ${server.token}\r\nContent-Type: application/json\r\nContent-Length: 1024\r\n\r\n{`,
    )
    await Bun.sleep(200)
    const stopped = await Promise.race([
      server.stop().then(() => true),
      Bun.sleep(2000).then(() => false),
    ])
    expect(stopped).toBe(true)
  } finally {
    socket.destroy()
    await server.kill()
    repo.cleanup()
  }
})
