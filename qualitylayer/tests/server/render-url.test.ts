import { expect, test } from "bun:test"
import { findChrome, renderUrl } from "../../src/server/render.ts"

test("capture refuses non-loopback addresses before starting a browser", async () => {
  for (const url of [
    "file:///tmp/a.html",
    "https://example.com",
    "http://127.0.0.1.example.com",
    "ws://127.0.0.1:1234",
    "http://user:secret@localhost:1234",
  ]) {
    await expect(renderUrl("not-a-browser", url, { width: 390, theme: "light" })).rejects.toThrow(
      "loopback",
    )
  }
})

test("capture allows same-origin resources but blocks redirects, file requests and sockets", async () => {
  const chrome = findChrome((name) => process.env[name])
  if (!chrome) return
  let foreign = 0
  let sockets = 0
  const other = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      foreign++
      return new Response("foreign")
    },
  })
  const local = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, server) {
      const path = new URL(req.url).pathname
      if (path === "/redirect") return Response.redirect(`${other.url}secret`)
      if (path === "/error") return new Response("Login required", { status: 401 })
      if (path === "/socket") {
        sockets++
        server.upgrade(req)
        return new Response("socket")
      }
      if (path === "/style")
        return new Response("#ready { width: 120px; height: 80px; background: red }", {
          headers: { "content-type": "text/css" },
        })
      if (path === "/worker")
        return new Response(`new WebSocket('ws://127.0.0.1:${server.port}/socket')`, {
          headers: { "content-type": "text/javascript" },
        })
      return new Response(
        `<link rel="stylesheet" href="/style"><div id="ready"></div><iframe srcdoc="<p>Embedded screen</p>"></iframe><script>new Worker('/worker'); fetch('${other.url}secret');fetch('file:///etc/passwd');new WebSocket('ws://127.0.0.1:${server.port}/socket')</script>`,
        { headers: { "content-type": "text/html" } },
      )
    },
    websocket: { message() {} },
  })
  try {
    const png = await renderUrl(chrome, local.url.href, {
      width: 390,
      theme: "dark",
      waitFor: "#ready",
      crop: "#ready",
    })
    expect(Buffer.from(png).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
    expect(Buffer.from(png).readUInt32BE(16)).toBe(120)
    expect(foreign).toBe(0)
    expect(sockets).toBe(0)
    await expect(
      renderUrl(chrome, `${local.url}redirect`, { width: 390, theme: "light", timeoutMs: 1000 }),
    ).rejects.toThrow()
    await expect(
      renderUrl(chrome, `${local.url}error`, { width: 390, theme: "light" }),
    ).rejects.toThrow("HTTP 401")
    await expect(
      renderUrl(chrome, local.url.href, {
        width: 390,
        theme: "light",
        waitFor: "#missing",
        timeoutMs: 1000,
      }),
    ).rejects.toThrow("selector")
    expect(foreign).toBe(0)
    expect(sockets).toBe(0)
  } finally {
    local.stop(true)
    other.stop(true)
  }
})
