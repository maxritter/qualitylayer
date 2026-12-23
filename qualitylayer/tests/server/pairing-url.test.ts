import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as browser from "../../src/cli/browser.ts"
import * as serverLock from "../../src/server/lock.ts"
import { processStartTime } from "../../src/server/processes.ts"
import { memCtx } from "../helpers/memCtx.ts"

const lock: serverLock.Lock = {
  pid: process.pid,
  port: 41872,
  token: "fixture-owner-key",
  started: 1,
  version: "12.0.0",
  build: "fixture-build",
  exe: process.execPath,
}
const opened = mock(() => true)
mock.module("../../src/cli/browser.ts", () => ({ ...browser, openInBrowser: opened }))
mock.module("../../src/server/lock.ts", () => ({
  ...serverLock,
  ensureCockpit: async () => lock,
}))
const { openPage } = await import("../../src/cli/commands/cockpit.ts")
const { appCmd } = await import("../../src/cli/commands/app.ts")
const transport = (run: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>) =>
  Object.assign(run, { preconnect: fetch.preconnect })

afterEach(() => {
  mock.restore()
  opened.mockClear()
})

test("pairing has its own finite budget and keeps fresh routes, destination, remember and owner proof", async () => {
  const durations: number[] = []
  const signal = new AbortController().signal
  spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    durations.push(ms)
    return signal
  })
  const requests: { url: string; init?: RequestInit }[] = []
  const codes = ["first_one_time_browser_code", "second_one_time_browser_code"]
  spyOn(globalThis, "fetch").mockImplementation(
    transport(async (url, init) => {
      requests.push({ url: String(url), init })
      return Response.json({ ok: true, code: codes[requests.length - 1] })
    }),
  )
  const route = "task/proj~saved-plan/03-plan.md"
  const first = await serverLock.pairingUrl(lock, { route, browser: true, remember: true })
  const second = await serverLock.pairingUrl(lock, { route, inApp: true })
  expect(first).toBe(`http://127.0.0.1:${lock.port}/pair/${codes[0]}?in=browser#/${route}`)
  expect(second).toBe(`http://127.0.0.1:${lock.port}/pair/${codes[1]}?in=app#/${route}`)
  expect(first).not.toBe(second)
  expect(`${first}${second}`).not.toContain(lock.token)
  expect(durations).toEqual([30_000, 30_000])
  expect(requests.map((request) => request.url)).toEqual([
    `http://127.0.0.1:${lock.port}/api/pair`,
    `http://127.0.0.1:${lock.port}/api/pair`,
  ])
  expect(requests.map((request) => request.init?.body)).toEqual([
    JSON.stringify({ remember: true }),
    JSON.stringify({ remember: false }),
  ])
  for (const request of requests) {
    expect(request.init).toMatchObject({ method: "POST", signal })
    expect(new Headers(request.init?.headers).get("x-qualitylayer-token")).toBe(lock.token)
  }
})

test("forgetting browsers keeps the generic three-second request budget", async () => {
  const mem = memCtx()
  await mem.ctx.fs.writeFile(serverLock.lockPath(mem.ctx), JSON.stringify(lock))
  const durations: number[] = []
  spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    durations.push(ms)
    return new AbortController().signal
  })
  const request = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }))
  expect(await serverLock.forgetBrowsers(mem.ctx)).toBe(true)
  expect(durations).toEqual([3000])
  expect(request).toHaveBeenCalledTimes(1)
})

test("an explicit browser launcher failure is returned instead of claiming the page opened", async () => {
  spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ ok: true, code: "fixture_pair_code" }),
  )
  opened.mockReturnValueOnce(false)
  const result = await openPage(memCtx().ctx, {
    open: true,
    browser: true,
    route: "artifacts/project/page",
  })
  expect(result.ok).toBe(false)
  if (!result.ok) {
    expect(result.error.code).toBe("open_failed")
    expect(result.error.message).toContain("Open this link manually:")
    expect(result.error.message).toContain("fixture_pair_code")
  }
})

test("an agent whose browser launch failed is told to name the App's page, not a link", async () => {
  spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ ok: true, code: "fixture_pair_code" }),
  )
  opened.mockReturnValueOnce(false)
  const { ctx } = memCtx({ env: { CLAUDE_CODE_SESSION_ID: "s1", CLAUDECODE: "1" } })
  const result = await openPage(ctx, { open: true, browser: true, route: "artifacts/project/page" })
  expect(result.ok).toBe(false)
  if (!result.ok) {
    expect(result.error.message).toContain("in the QualityLayer App")
    expect(result.error.message).not.toContain("fixture_pair_code")
  }
})

test.each([true, false])(
  "successful pairing preserves the fresh link with open=%s",
  async (open) => {
    const code = "fresh_one_time_browser_code"
    const request = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true, code }))
    const mem = memCtx()
    const url = `http://127.0.0.1:${lock.port}/pair/${code}?in=browser#/task/proj~saved-plan`
    expect(
      await openPage(mem.ctx, {
        open,
        browser: true,
        route: "task/proj~saved-plan",
        remember: true,
      }),
    ).toEqual({ ok: true, data: { url, pid: lock.pid, port: lock.port } })
    expect(request).toHaveBeenCalledTimes(1)
    if (open) expect(opened).toHaveBeenCalledWith(mem.ctx.env, url)
    else expect(opened).not.toHaveBeenCalled()
  },
)

for (const open of [true, false])
  test.each(["timeout", "http-error", "missing-code"] as const)(
    `failed pairing (%s, open=${open}) returns no URL and never opens an unpaired page`,
    async (failure) => {
      const request = spyOn(globalThis, "fetch").mockImplementation(
        transport(async () => {
          if (failure === "timeout") throw new DOMException("Request timed out", "TimeoutError")
          return failure === "http-error"
            ? new Response("temporarily unavailable", { status: 503 })
            : Response.json({ ok: true })
        }),
      )
      const result = await openPage(memCtx().ctx, {
        open,
        browser: true,
        route: "task/proj~saved-plan",
      })
      expect(result).toEqual({
        ok: false,
        error: {
          code: "bad_args",
          message:
            "Could not create a one-time browser sign-in link. Run `qualitylayer app` again to retry.",
        },
      })
      expect(JSON.stringify(result)).not.toContain(lock.token)
      expect(request).toHaveBeenCalledTimes(1)
      expect(opened).not.toHaveBeenCalled()
    },
  )

test("native ensure returns a fresh App sign-in link and retains its server authority", async () => {
  const codes = ["first_one_time_native_code", "second_one_time_native_code"]
  let calls = 0
  const request = spyOn(globalThis, "fetch").mockImplementation(
    transport(async () => Response.json({ ok: true, code: codes[calls++] })),
  )
  const started = processStartTime(lock.pid)
  for (const code of codes) {
    const result = await appCmd(memCtx().ctx, ["ensure"])
    expect(result).toMatchObject({
      ok: true,
      data: {
        url: `http://127.0.0.1:${lock.port}/pair/${code}?in=app`,
        pid: lock.pid,
        started,
        port: lock.port,
        token: lock.token,
        version: lock.version,
      },
    })
  }
  expect(request).toHaveBeenCalledTimes(2)
  expect(opened).not.toHaveBeenCalled()
})

test.each(["timeout", "http-error", "missing-code"] as const)(
  "native ensure refuses an unpaired fallback after %s",
  async (failure) => {
    const request = spyOn(globalThis, "fetch").mockImplementation(
      transport(async () => {
        if (failure === "timeout") throw new DOMException("Request timed out", "TimeoutError")
        return failure === "http-error"
          ? new Response("temporarily unavailable", { status: 503 })
          : Response.json({ ok: true })
      }),
    )
    const result = await appCmd(memCtx().ctx, ["ensure"])
    expect(result).toEqual({
      ok: false,
      error: {
        code: "bad_args",
        message:
          "Could not create a one-time browser sign-in link. Run `qualitylayer app` again to retry.",
      },
    })
    expect(JSON.stringify(result)).not.toContain(lock.token)
    expect(request).toHaveBeenCalledTimes(1)
    expect(opened).not.toHaveBeenCalled()
  },
)
