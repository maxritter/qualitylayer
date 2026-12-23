// The soak's plan and its verdict. The soak runs an hour of work and quiet windows against the
// built binary (scripts/soak.ts, nightly); here `soakPlan` and `judgeSoak` are tested alone on
// samples built from the plan, at 60 minutes and at the 10 minutes a developer runs.

import { expect, test } from "bun:test"
import {
  judgeSoak as judgeWith,
  openPage,
  SOAK_LIMITS,
  type SoakSample,
  type SoakWorkload,
  soakPlan,
} from "../../scripts/soak.ts"

const MB = 1024 * 1024

/** A run whose page read and whose hooks ran in both halves, with nothing failing. */
const WORKED: SoakWorkload = {
  first: { reads: 300, failed: 0, hooks: 150 },
  second: { reads: 280, failed: 0, hooks: 150 },
}
const judgeSoak = (samples: SoakSample[], gap: number | null, workload = WORKED) =>
  judgeWith(samples, gap, SOAK_LIMITS, workload)

type Shape = {
  /** Private memory by seconds into the run. */
  memory?: (at: number) => number
  /** CPU share of one core while the window is quiet. */
  quietShare?: number
  /** A spawn started in the first quiet window's measured part. */
  quietSpawn?: boolean
  homeBytes?: number
}

/** Samples as the runner takes them: every interval, and at each window's start, settling end and end. */
function build(minutes: number, shape: Shape = {}): SoakSample[] {
  const plan = soakPlan(minutes)
  const samples: SoakSample[] = []
  let cpu = 0
  let spawns = 0
  let last = 0
  let spawned = false
  const take = (at: number, window: SoakSample["window"]) => {
    const share = window === "quiet" ? (shape.quietShare ?? 0.002) : window === "work" ? 0.3 : 0.1
    cpu += (at - last) * share
    last = at
    if (
      window === "quiet" &&
      shape.quietSpawn === true &&
      !spawned &&
      at > (plan.windows[1]?.start ?? 0)
    ) {
      spawns++
      spawned = true
    }
    samples.push({
      at,
      window,
      cpuSeconds: cpu,
      privateBytes: shape.memory?.(at) ?? 120 * MB,
      homeBytes: shape.homeBytes ?? 50 * MB,
      spawns,
    })
  }
  for (const window of plan.windows) {
    const times = new Set<number>([window.start, window.end])
    for (let at = window.start; at < window.end; at += plan.interval) times.add(at)
    if (window.kind === "quiet") times.add(window.start + plan.settle)
    for (const at of [...times].sort((a, b) => a - b)) {
      // The end of one window is the start of the next: one sample, taken once.
      if (samples.length > 0 && at === last) continue
      take(
        at,
        window.kind === "work" ? "work" : at <= window.start + plan.settle ? "settle" : "quiet",
      )
    }
  }
  return samples
}

test("the plan scales every duration by the unit N / 12 minutes", () => {
  const long = soakPlan(60)
  expect(long.unit).toBe(300)
  expect(long.settle).toBe(30)
  expect(long.killAt).toBe(1800)
  expect(long.interval).toBe(30)
  expect(long.total).toBe(3600)
  expect(long.windows).toHaveLength(12)
  expect(long.windows.map((w) => w.kind).slice(0, 4)).toEqual(["work", "quiet", "work", "quiet"])

  const short = soakPlan(10)
  expect(short.unit).toBe(50)
  expect(short.settle).toBe(10)
  expect(short.killAt).toBe(300)
  expect(short.interval).toBe(10)
  expect(short.total).toBe(600)
})

test("a run inside every limit passes, at 60 and at 10 minutes", () => {
  for (const minutes of [60, 10]) {
    expect(judgeSoak(build(minutes), 1_200)).toEqual({ ok: true, failures: [] })
  }
})

test("an 11% rise over the last window fails and a 9% rise does not, at 60 and at 10 minutes", () => {
  for (const minutes of [60, 10]) {
    const { total, unit } = soakPlan(minutes)
    const rising = (rise: number) => (at: number) =>
      at >= total - unit ? (100 + rise) * MB : 100 * MB
    const failed = judgeSoak(build(minutes, { memory: rising(11) }), 1_200)
    expect(failed.ok).toBe(false)
    expect(failed.failures.join("\n")).toMatch(/rise/)
    expect(judgeSoak(build(minutes, { memory: rising(9) }), 1_200).ok).toBe(true)
  }
})

test("private memory over 250 MB at any moment fails", () => {
  const verdict = judgeSoak(
    build(10, { memory: (at) => (at === 100 ? 251 * MB : 100 * MB) }),
    1_200,
  )
  expect(verdict.ok).toBe(false)
  expect(verdict.failures.join("\n")).toMatch(/private memory/)
})

test("a quiet window at 1.2% of a core fails and one at 0.9% does not", () => {
  for (const minutes of [60, 10]) {
    const loud = judgeSoak(build(minutes, { quietShare: 0.012 }), 1_200)
    expect(loud.ok).toBe(false)
    expect(loud.failures.join("\n")).toMatch(/quiet CPU/)
    expect(judgeSoak(build(minutes, { quietShare: 0.009 }), 1_200).ok).toBe(true)
  }
})

test("a child process started in a quiet window fails", () => {
  const verdict = judgeSoak(build(10, { quietSpawn: true }), 1_200)
  expect(verdict.ok).toBe(false)
  expect(verdict.failures.join("\n")).toMatch(/started a process/)
})

test("a quiet run whose page workload never ran, or failed, in either half fails", () => {
  const samples = build(60)
  const none = judgeSoak(samples, 1_200, {
    ...WORKED,
    first: { reads: 0, failed: 0, hooks: 150 },
  })
  expect(none.ok).toBe(false)
  expect(none.failures.join("\n")).toMatch(/no read in the first half/)
  const noHooks = judgeSoak(samples, 1_200, {
    ...WORKED,
    second: { reads: 280, failed: 0, hooks: 0 },
  })
  expect(noHooks.failures.join("\n")).toMatch(/no hook call finished in the second half/)
  const failed = judgeSoak(samples, 1_200, {
    ...WORKED,
    second: { reads: 280, failed: 3, hooks: 150 },
  })
  expect(failed.ok).toBe(false)
  expect(failed.failures.join("\n")).toMatch(
    /3 page reads, streams or hook calls failed in the second half/,
  )
  // A verdict asked for without the workload is not a pass.
  const unmeasured = judgeWith(samples, 1_200)
  expect(unmeasured.ok).toBe(false)
  expect(unmeasured.failures.join("\n")).toMatch(/workload was not measured/)
})

/** A stand-in server: an event stream that speaks every 100 ms and the three reads the page makes. */
function fakeServer() {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname !== "/stream") return Response.json({ tasks: [] })
      let timer: ReturnType<typeof setInterval> | undefined
      const encoder = new TextEncoder()
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"type":"hello"}\n\n'))
            timer = setInterval(() => {
              try {
                controller.enqueue(encoder.encode('data: {"type":"changed"}\n\n'))
              } catch {
                clearInterval(timer)
              }
            }, 100)
          },
          cancel() {
            clearInterval(timer)
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      )
    },
  })
  return { port: server.port, stop: () => server.stop(true) }
}

test("a planned restart is no failure however long it takes, and a later drop still is", async () => {
  // 1.5 s is longer than the page's 500 ms pause before it opens its stream again: it opens one to the
  // new server before the restart is over, and the restart then closes that stream on purpose.
  for (const restartMs of [150, 1_500]) {
    let target = fakeServer()
    const page = openPage(
      () => ({
        api: (path: string, init?: RequestInit) =>
          fetch(`http://127.0.0.1:${target.port}${path}`, init),
      }),
      "task",
    )
    await Bun.sleep(700)
    await page.restarting(async () => {
      const old = target
      await old.stop()
      await Bun.sleep(100)
      target = fakeServer()
      await Bun.sleep(restartMs - 100)
    })
    await Bun.sleep(1_200)
    expect(page.halves.first.failed).toBe(0)
    expect(page.halves.first.reads).toBeGreaterThan(0)
    expect(page.halves.second.failed).toBe(0)
    expect(page.halves.second.reads).toBeGreaterThan(0)

    // A server that goes away without a planned restart is a failure of the second half.
    await target.stop()
    await Bun.sleep(1_200)
    expect(page.halves.second.failed).toBeGreaterThan(0)
    await page.close()
  }
})

test("a home over 400 MB fails", () => {
  const verdict = judgeSoak(build(10, { homeBytes: 401 * MB }), 1_200)
  expect(verdict.ok).toBe(false)
  expect(verdict.failures.join("\n")).toMatch(/home/)
})

test("a restart that takes 6 s fails, and a server that never answers fails", () => {
  const slow = judgeSoak(build(60), 6_000)
  expect(slow.ok).toBe(false)
  expect(slow.failures.join("\n")).toMatch(/restart/)
  const never = judgeSoak(build(60), null)
  expect(never.ok).toBe(false)
  expect(never.failures.join("\n")).toMatch(/restart/)
  expect(judgeSoak(build(60), SOAK_LIMITS.restartMs).ok).toBe(true)
})
