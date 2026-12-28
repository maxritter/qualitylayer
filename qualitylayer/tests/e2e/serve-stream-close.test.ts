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
