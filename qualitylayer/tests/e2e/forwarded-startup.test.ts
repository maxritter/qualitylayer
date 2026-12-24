import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask } from "../../src/core/task/store.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { findChrome } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { memCtx } from "../helpers/memCtx.ts"

test("a cold task deeplink renders the real App with fewer bytes over a throttled forwarded port", async () => {
  const executable = findChrome()
  if (!executable) throw new Error("The isolated test browser is required")
  const root = await mkdtemp(join(tmpdir(), "ql-forwarded-startup-"))
  const mem = memCtx({
    env: {
      HOME: root,
      USERPROFILE: root,
      PATH: join(root, "empty-bin"),
      QUALITYLAYER_SESSION_BINARY: "off",
    },
  })
  mem.ctx.home = join(root, "runtime")
  const project = await resolveRepo(mem.ctx)
  if (!project.ok) throw new Error("Fixture project unavailable")
  const task = await createTask(mem.ctx, project.data, "Forwarded fixture task")
  const planSummary = "The complete Plan stays readable through the forwarded connection."
  await mem.ctx.fs.mkdir(join(task.dir, "artifacts"))
  await mem.ctx.fs.writeFile(
    join(task.dir, "artifacts", "page-plan.html"),
    `<!doctype html><html lang="en"><head><title>The Plan</title></head><body><main><h1>The Plan</h1><p>${planSummary}</p></main></body></html>`,
  )
  const taskId = `${project.data.id}~${task.slug}`
  const route = `#/task/${encodeURIComponent(taskId)}`
  await mem.ctx.fs.writeFile(
    join(mem.ctx.home, "projects", project.data.id, "project.json"),
    JSON.stringify({ id: project.data.id, name: "Forwarded fixture", paths: [project.data.root] }),
  )
  const guard = { port: 0, token: "forwarded-fixture-token" }
  const handler = createHandler(admitted(mem.ctx), guard, new Hub())
  const backend = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch: (request) => handler(request),
  })
  if (backend.port === undefined) throw new Error("Fixture backend did not bind a TCP port")
  guard.port = backend.port
  // One forwarded port for each encoding, so the two cold loads run side by side, each throttled
  // on its own page, and are compared under the same conditions.
  const forward = (mode: "identity" | "gzip") =>
    Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      idleTimeout: 0,
      async fetch(request) {
        const incoming = new URL(request.url)
        const headers = new Headers(request.headers)
        if (mode === "identity") headers.set("accept-encoding", "identity")
        const response = await fetch(new URL(incoming.pathname + incoming.search, backend.url), {
          method: request.method,
          headers,
          body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
          redirect: "manual",
          decompress: false,
          signal: request.signal,
        })
        return new Response(response.body, { status: response.status, headers: response.headers })
      },
    })
  const proxies = { identity: forward("identity"), gzip: forward("gzip") }
  const browser = await chromium.launch({ executablePath: executable, headless: true })
  const evidence = process.env.QUALITYLAYER_STARTUP_EVIDENCE
  const measurements: {
    mode: string
    pageCommittedMs: number
    shellReadyMs: number
    taskReadyMs: number
    transferredBytes: number
    assets: { path: string; encoding: string; bytes: number }[]
    faults: string[]
  }[] = []
  try {
    expect(proxies.identity.port).not.toBe(backend.port)
    expect(proxies.gzip.port).not.toBe(backend.port)
    const runs = await Promise.all(
      (["identity", "gzip"] as const).map(async (mode) => {
        const proxy = proxies[mode]
        const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
        const page = await context.newPage()
        const faults: string[] = []
        page.on("pageerror", (error) => faults.push(error.message))
        page.on("console", (message) => {
          if (message.type() === "error") faults.push(message.text())
        })
        const session = await context.newCDPSession(page)
        const assets = new Map<string, { path: string; encoding: string; bytes: number }>()
        await session.send("Network.enable")
        await session.send("Network.setCacheDisabled", { cacheDisabled: true })
        await session.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 40,
          downloadThroughput: 256 * 1024,
          uploadThroughput: 64 * 1024,
        })
        session.on("Network.responseReceived", (event) => {
          const path = new URL(event.response.url).pathname
          if (["/app.js", "/app.css"].includes(path)) {
            const encoding =
              Object.entries(event.response.headers).find(
                ([key]) => key.toLowerCase() === "content-encoding",
              )?.[1] ?? "identity"
            assets.set(event.requestId, { path, encoding: String(encoding), bytes: 0 })
          }
        })
        session.on("Network.loadingFinished", (event) => {
          const asset = assets.get(event.requestId)
          if (asset) asset.bytes = event.encodedDataLength
        })
        const paired = await fetch(new URL("/api/pair", proxy.url), {
          method: "POST",
          headers: { origin: proxy.url.origin, "x-qualitylayer-token": guard.token },
          body: "{}",
        })
        expect(paired.status).toBe(200)
        const { code } = (await paired.json()) as { code: string }
        const at = performance.now()
        // Exact public task links measure cold startup; Home's automatic tour has separate acceptance.
        await page.goto(new URL(`/pair/${code}?in=browser${route}`, proxy.url).href, {
          waitUntil: "commit",
        })
        const pageCommittedMs = Math.round(performance.now() - at)
        try {
          await page.getByTestId("shell").waitFor({ state: "visible", timeout: 45_000 })
        } catch {
          throw new Error(
            `App failed to render: ${JSON.stringify({ url: page.url(), faults, body: (await page.locator("body").innerText()).slice(0, 2000), assets: [...assets.values()] })}`,
          )
        }
        const shellReadyMs = Math.round(performance.now() - at)
        await page.getByTestId("task-view").waitFor({ state: "visible" })
        await page
          .getByTestId("task-head")
          .getByRole("heading", { name: "Forwarded fixture task", exact: true })
          .waitFor({ state: "visible" })
        const workspace = page.getByTestId("document-workspace")
        await workspace
          .getByTestId("stop-page")
          .frameLocator("iframe")
          .getByText(planSummary, { exact: true })
          .waitFor({ state: "visible" })
        const result = {
          mode,
          pageCommittedMs,
          shellReadyMs,
          taskReadyMs: Math.round(performance.now() - at),
          transferredBytes: [...assets.values()].reduce((sum, item) => sum + item.bytes, 0),
          assets: [...assets.values()],
          faults: [...faults],
        }
        expect(result.assets).toHaveLength(2)
        expect(new URL(page.url()).hash).toBe(route)
        expect(await page.getByTestId("tour").count()).toBe(0)
        expect(result.assets.every((item) => item.bytes > 0 && item.encoding === mode)).toBe(true)
        if (evidence) {
          await mkdir(evidence, { recursive: true })
          await page.screenshot({ path: join(evidence, `forwarded-${mode}.png`) })
        }
        await context.close()
        return result
      }),
    )
    measurements.push(...runs)
    const before = measurements[0],
      after = measurements[1]
    if (!before || !after) throw new Error("Missing comparison")
    expect(after.transferredBytes).toBeLessThan(before.transferredBytes * 0.5)
    expect(after.shellReadyMs).toBeLessThan(before.shellReadyMs)
    if (evidence)
      await writeFile(
        join(evidence, "comparison.json"),
        JSON.stringify(
          {
            sourceMatched: true,
            scenario: "cold public task deeplink",
            route,
            downloadBytesPerSecond: 256 * 1024,
            latencyMs: 40,
            measurements,
          },
          null,
          2,
        ),
      )
  } finally {
    await browser.close()
    await proxies.identity.stop(true)
    await proxies.gzip.stop(true)
    await backend.stop(true)
    await handler.close()
    await rm(root, { recursive: true, force: true })
  }
})
