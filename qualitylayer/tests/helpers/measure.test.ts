import { describe, expect, test } from "bun:test"
import * as measurement from "./measure.ts"
import {
  appChildren,
  parseClock,
  parseFootprint,
  parseProcessList,
  parseProcStat,
  parseProcStatus,
  parseVmmapSummary,
  parseWindowsProcessList,
  parseWindowsSample,
  sampleProcess,
  webViewPids,
} from "./measure.ts"

const procStatus = `Name:\tqualitylayer
Umask:\t0022
State:\tS (sleeping)
VmRSS:\t  251904 kB
RssAnon:\t   61440 kB
RssFile:\t  190464 kB
RssShmem:\t       0 kB
Threads:\t12
`

// utime 1234 and stime 66 ticks; the command name holds a space and a parenthesis.
const procStat =
  "4242 (quality (layer)) S 1 4242 4242 0 -1 4194560 3100 0 0 0 1234 66 0 0 20 0 12 0 99999 123456789 15000 18446744073709551615 1 1 0 0 0 0 0 0 0 0 0 0 17 3 0 0 0 0 0"

const footprint = `======================================================================
Bun [61004]: 64-bit    Footprint: 156 MB (16384 bytes per page)
======================================================================

  Dirty      Clean  Reclaimable    Regions    Category
    ---        ---          ---        ---    ---
 120 MB        0 B          0 B         10    Malloc Small
`

const vmmap = `Process:         bun [61004]
Path:            /usr/local/bin/bun
Physical footprint:         1.5G
Physical footprint (peak):  1.6G
Idle exit:                  untracked
`

describe("CPU counter sampling intervals", () => {
  const sample = (
    cpuSeconds: number,
    earliestSeconds: number,
    latestSeconds = earliestSeconds,
  ) => ({
    cpuSeconds,
    privateBytes: 0,
    cpuWindow: { clock: "fixture", earliestSeconds, latestSeconds },
  })

  test("Windows retains the counter-read bracket, separately from the memory query", () => {
    expect(
      parseWindowsSample(
        JSON.stringify({
          cpuSeconds: 1,
          workingSetPrivate: 100,
          cpuWindow: { clock: "windows-stopwatch", earliestSeconds: 20, latestSeconds: 20.001 },
        }),
      ),
    ).toEqual({
      cpuSeconds: 1,
      privateBytes: 100,
      cpuWindow: { clock: "windows-stopwatch", earliestSeconds: 20, latestSeconds: 20.001 },
    })
  })

  test("Windows cycles read as a percentage of the measured interval, not of 15.6 ms ticks", () => {
    // CI, 9 November: 9 ticks (1.76%) in 8 s, and 73.7 million cycles on a 2.5 GHz counter (0.37%).
    const tick = 0.015625
    const before = { ...sample(1.078125, 518.65), cycles: 2_846_815_375 }
    const after = { ...sample(1.078125 + 9 * tick, 526.65), cycles: 2_920_579_666 }
    expect(measurement.cpuUsageBetween(before, after, 30).percent).toBeGreaterThan(1.7)
    const cycles = measurement.cycleUsageBetween(before, after, 2.5e9, 30)
    expect(cycles.percent).toBeCloseTo(((2_920_579_666 - 2_846_815_375) / 2.5e9 / 8) * 100, 5)
    expect(cycles.percent).toBeLessThan(0.4)
    expect(cycles.minimumSeconds).toBe(8)
  })

  test("a busy process stays over budget by cycles, and unusable cycle counters are refused", () => {
    const before = { ...sample(1, 10), cycles: 1_000_000_000 }
    const busy = { ...sample(2, 18), cycles: 1_000_000_000 + 2.5e9 * 4 }
    expect(measurement.cycleUsageBetween(before, busy, 2.5e9, 30).percent).toBeCloseTo(50)
    for (const [first, last, rate] of [
      [sample(1, 10), busy, 2.5e9],
      [before, sample(2, 18), 2.5e9],
      [before, busy, 0],
      [before, busy, Number.NaN],
      [busy, before, 2.5e9],
    ] as const)
      expect(() => measurement.cycleUsageBetween(first, last, rate, 30)).toThrow()
  })

  test("the Windows answer keeps a 64-bit cycle count sent as text, and drops anything else", () => {
    const cpuWindow = { clock: "windows-stopwatch", earliestSeconds: 20, latestSeconds: 20.001 }
    const answer = (cycles: unknown) =>
      parseWindowsSample(
        JSON.stringify({ cpuSeconds: 1, workingSetPrivate: 100, cpuWindow, cycles }),
      )
    expect(answer("2846815375").cycles).toBe(2_846_815_375)
    expect(answer(2846815375).cycles).toBeUndefined()
    expect(answer("not a number").cycles).toBeUndefined()
    expect(answer("-5").cycles).toBeUndefined()
  })

  test("uses measured counter time rather than the requested eight-second sleep", () => {
    expect(measurement.cpuUsageBetween(sample(1, 10), sample(1.09375, 17), 30)).toEqual({
      percent: (0.09375 / 7) * 100,
      minimumSeconds: 7,
      maximumSeconds: 7,
    })
  })

  test("slow counter reads cannot dilute busy CPU with query overhead", () => {
    const result = measurement.cpuUsageBetween(sample(1, 10, 10.8), sample(1.1, 18, 18.8), 30)
    expect(result.minimumSeconds).toBeCloseTo(7.2)
    expect(result.maximumSeconds).toBeCloseTo(8.8)
    expect(result.percent).toBeGreaterThan(1)
  })

  test("the same CPU work remains over budget even if a requested sleep was longer", () => {
    const result = measurement.cpuUsageBetween(sample(1, 10), sample(1.09375, 17), 30)
    expect(result.percent).toBeGreaterThan(1)
    expect(measurement.cpuUsageBetween(sample(1, 10), sample(1, 18), 30).percent).toBe(0)
  })

  test("rejects uncertain, mixed, missing or invalid measurement windows", () => {
    expect(typeof measurement.cpuUsageBetween).toBe("function")
    const before = sample(1, 10)
    for (const after of [
      sample(2, 10),
      sample(2, 9),
      sample(2, 41),
      sample(0.5, 18),
      sample(Number.NaN, 18),
      sample(2, Number.POSITIVE_INFINITY),
      sample(2, 18, 17),
      sample(2, 18, 19.01),
      sample(2, -1),
      { ...sample(2, 18), cpuWindow: undefined },
      { ...sample(2, 18), cpuWindow: { ...sample(2, 18).cpuWindow, clock: "other" } },
    ])
      expect(() => measurement.cpuUsageBetween(before, after, 30)).toThrow()
    expect(() => measurement.cpuUsageBetween(sample(1, 10, 11.01), sample(2, 18), 30)).toThrow()
    expect(() =>
      measurement.cpuUsageBetween({ cpuSeconds: 1, privateBytes: 0 }, sample(2, 18), 30),
    ).toThrow()
    expect(() => measurement.cpuUsageBetween(before, sample(2, 18), Number.NaN)).toThrow()
    expect(() => measurement.cpuUsageBetween(before, sample(2, 18), 0)).toThrow()
    expect(() =>
      measurement.cpuUsageBetween(sample(0, 0), sample(Number.MAX_VALUE, 0.01), 30),
    ).toThrow()
  })

  test("malformed Windows counter bounds cannot become a usable sample", () => {
    for (const cpuWindow of [
      null,
      {},
      { clock: "windows-stopwatch", earliestSeconds: 1, latestSeconds: 0 },
    ])
      expect(() =>
        parseWindowsSample(JSON.stringify({ cpuSeconds: 1, workingSetPrivate: 100, cpuWindow })),
      ).toThrow()
  })

  test("a real busy process cannot pass the idle CPU budget", async () => {
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        'console.log("ready"); const end = Date.now() + 10000; while (Date.now() < end) {}',
      ],
      {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const reader = child.stdout.getReader()
    try {
      const ready = await reader.read()
      expect(new TextDecoder().decode(ready.value)).toContain("ready")
      const before = sampleProcess(child.pid)
      await Bun.sleep(500)
      const after = sampleProcess(child.pid)
      expect(measurement.cpuUsageBetween(before, after, 15).percent).toBeGreaterThan(1)
    } finally {
      reader.releaseLock()
      child.kill()
      await child.exited
    }
  })
})

describe("one meaning of memory and CPU per system", () => {
  test("Linux: private memory is RssAnon, not the resident size, and CPU is utime plus stime", () => {
    expect(parseProcStatus(procStatus)).toBe(61_440 * 1024)
    expect(parseProcStat(procStat)).toBe(13)
  })

  test("Linux: a status without RssAnon is an error, not zero", () => {
    expect(() => parseProcStatus("VmRSS:\t 100 kB\n")).toThrow()
  })

  test("macOS: footprint prints its own unit, and vmmap is the fallback", () => {
    expect(parseFootprint(footprint)).toBe(156 * 1024 ** 2)
    expect(parseFootprint("Footprint: 2928 KB (16384 bytes per page)")).toBe(2928 * 1024)
    expect(parseFootprint("Footprint: 1.2 GB (16384 bytes per page)")).toBe(
      Math.round(1.2 * 1024 ** 3),
    )
    expect(parseFootprint("footprint: no such process")).toBeNull()
    expect(parseVmmapSummary(vmmap)).toBe(Math.round(1.5 * 1024 ** 3))
    expect(parseVmmapSummary("Physical footprint:         2928K\n")).toBe(2928 * 1024)
    expect(parseVmmapSummary("Physical footprint (peak):  2960K\n")).toBeNull()
  })

  test("macOS: ps time and elapsed time read as seconds, with days and hundredths", () => {
    expect(parseClock("0:00.02")).toBeCloseTo(0.02)
    expect(parseClock(" 12:34.50\n")).toBeCloseTo(754.5)
    expect(parseClock("01:02:03")).toBe(3723)
    expect(parseClock("2-01:00:00")).toBe(2 * 86_400 + 3600)
  })

  test("Windows: the PowerShell answer gives CPU seconds and WorkingSetPrivate bytes", () => {
    expect(parseWindowsSample('{"cpuSeconds":12.5,"workingSetPrivate":73400320}')).toEqual({
      cpuSeconds: 12.5,
      privateBytes: 73_400_320,
    })
    expect(() => parseWindowsSample('{"cpuSeconds":12.5,"workingSetPrivate":null}')).toThrow()
  })

  test("the running process reports between 10 MB and 2 GB private memory", () => {
    // A fresh test process holds under 10 MB; 32 touched MB make the reading unmistakable.
    const held = Buffer.alloc(32 * 1024 ** 2, 1)
    const sample = sampleProcess(process.pid)
    expect(held[0]).toBe(1)
    expect(sample.privateBytes).toBeGreaterThan(10 * 1024 ** 2)
    expect(sample.privateBytes).toBeLessThan(2 * 1024 ** 3)
    expect(sample.cpuSeconds).toBeGreaterThan(0)
  })
})

describe("the web-view processes of the App", () => {
  const unix = `  100     1  05:00 /Applications/QualityLayer.app/Contents/MacOS/qualitylayer-app
  200   100  04:59 /Applications/QualityLayer.app/Contents/Resources/qualitylayer
  300     1  04:58 /System/Library/Frameworks/WebKit.framework/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent
  301     1  04:58 /System/Library/Frameworks/WebKit.framework/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking
  302     1  09:00 /System/Library/Frameworks/WebKit.framework/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent
  400     1  01:00 /usr/bin/ssh
`

  test("macOS: com.apple.WebKit processes started after the App, and nothing older", () => {
    expect(webViewPids(parseProcessList(unix), 100, "darwin")).toEqual([300, 301])
  })

  test("Linux: WebKit processes in the App's child tree, by their cut-short names", () => {
    const rows = parseProcessList(`  10     1  10:00 qualitylayer-ap
  11    10  10:00 WebKitWebProces
  12    10  10:00 WebKitNetworkPr
  13    11  10:00 WebKitWebProces
  14    10  10:00 qualitylayer
  50     1  10:00 WebKitWebProces
`)
    expect(webViewPids(rows, 10, "linux")).toEqual([11, 12, 13])
  })

  test("the App's own children are the ones that are neither the server nor a web view", () => {
    const rows = parseProcessList(`  10     1  10:00 qualitylayer-ap
  11    10  10:00 WebKitWebProces
  12    10  10:00 qualitylayer
  13    10  09:00 qualitylayer-cli
  14    11  09:00 WebKitNetworkPr
  15    12  09:00 git
  50     1  10:00 sleep
`)
    // A grandchild (the server's git) is the server's, not the App's.
    expect(appChildren(rows, 10, 12, "linux").map((row) => row.pid)).toEqual([13])
    expect(appChildren(rows, 10, 99, "linux").map((row) => row.pid)).toEqual([12, 13])
    expect(appChildren(rows, 77, 12, "linux")).toEqual([])
  })

  test("Windows: msedgewebview2 processes below the App, from the PowerShell list", () => {
    const rows = parseWindowsProcessList(
      JSON.stringify([
        { pid: 10, ppid: 1, name: "qualitylayer-app.exe" },
        { pid: 11, ppid: 10, name: "msedgewebview2.exe" },
        { pid: 12, ppid: 11, name: "msedgewebview2.exe" },
        { pid: 13, ppid: 10, name: "qualitylayer.exe" },
        { pid: 60, ppid: 1, name: "msedgewebview2.exe" },
      ]),
    )
    expect(webViewPids(rows, 10, "win32")).toEqual([11, 12])
    expect(parseWindowsProcessList('{"pid":5,"ppid":1,"name":"a.exe"}')).toHaveLength(1)
  })
})
