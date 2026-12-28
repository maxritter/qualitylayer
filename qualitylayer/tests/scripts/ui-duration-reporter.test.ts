import { expect, test } from "bun:test"
import { join, resolve } from "node:path"
import UiDurationReporter from "../../scripts/ui-duration-reporter.ts"

const frontend = resolve(import.meta.dir, "../frontend")
const item = (file: string, project = "desktop") => ({
  location: { file: join(frontend, file) },
  parent: { project: () => ({ name: project }) },
})
const fixture = () => {
  const lines: string[] = []
  const reporter = new UiDurationReporter({ writeLine: (line) => lines.push(line) })
  reporter.onBegin({ rootDir: frontend, shard: { current: 2, total: 8 } })
  return { reporter, lines }
}
const rows = (lines: string[]) =>
  lines.slice(1).map((line) => JSON.parse(line.slice("QL_UI_FILE_DURATION ".length)))

test("completed-attempt timings aggregate per file/project and retain retry cost", () => {
  const { reporter, lines } = fixture()
  reporter.onTestEnd(item("home.spec.ts"), { duration: 120, retry: 0 })
  reporter.onTestEnd(item("home.spec.ts"), { duration: 80, retry: 1 })
  reporter.onTestEnd(item("home.spec.ts", "desktop-webkit"), { duration: 40, retry: 0 })
  reporter.onTestEnd(item("reader.spec.ts"), { duration: 300, retry: 0 })
  reporter.onEnd({ duration: 900 })
  expect(JSON.parse(lines[0]?.slice("QL_UI_DURATION_SUMMARY ".length) ?? "")).toEqual({
    version: 1,
    shard: { current: 2, total: 8 },
    attempts: 4,
    omittedAttempts: 0,
    files: 3,
    runDurationMs: 900,
  })
  expect(rows(lines)).toEqual([
    {
      file: "tests/frontend/reader.spec.ts",
      project: "desktop",
      attempts: 1,
      retryAttempts: 0,
      testDurationMs: 300,
      maxAttemptMs: 300,
    },
    {
      file: "tests/frontend/home.spec.ts",
      project: "desktop",
      attempts: 2,
      retryAttempts: 1,
      testDurationMs: 200,
      maxAttemptMs: 120,
    },
    {
      file: "tests/frontend/home.spec.ts",
      project: "desktop-webkit",
      attempts: 1,
      retryAttempts: 0,
      testDurationMs: 40,
      maxAttemptMs: 40,
    },
  ])
})

test("telemetry excludes payload fields, absolute paths, invalid projects and malformed timings", () => {
  const { reporter, lines } = fixture()
  const privateText = "PRIVATE task title, token, error, body and source snippet"
  const testcase = { ...item("home.spec.ts"), title: privateText, id: privateText }
  const result = {
    duration: 1,
    retry: 0,
    error: { message: privateText, snippet: privateText },
    stdout: [privateText],
    attachments: [{ body: privateText }],
  }
  reporter.onTestEnd(testcase, result)
  reporter.onTestEnd(item("../../private.spec.ts"), result)
  reporter.onTestEnd(item("home.spec.ts", privateText), result)
  for (const duration of [Number.NaN, Number.POSITIVE_INFINITY, -1])
    reporter.onTestEnd(item("home.spec.ts"), { duration, retry: 0 })
  reporter.onTestEnd(item("home.spec.ts"), { duration: 1, retry: -1 })
  reporter.onEnd({ duration: 10 })
  expect(lines.join("\n")).not.toContain(privateText)
  expect(lines.join("\n")).not.toContain(frontend)
  expect(rows(lines)).toHaveLength(1)
  expect(lines[0]).toContain('"omittedAttempts":6')
})

test("large suites keep timing output capped and disclose omitted attempts", () => {
  const { reporter, lines } = fixture()
  for (let n = 0; n < 200; n++)
    reporter.onTestEnd(item(`case-${n}.spec.ts`), { duration: n, retry: 0 })
  reporter.onEnd({ duration: 1000 })
  expect(rows(lines)).toHaveLength(128)
  expect(lines[0]).toContain('"omittedAttempts":72')
  expect(Buffer.byteLength(lines.join("\n"))).toBeLessThan(64 * 1024)
})

test("attempt collection stops at its cap even for one repeatedly reported file", () => {
  const { reporter, lines } = fixture()
  for (let n = 0; n < 20_001; n++)
    reporter.onTestEnd(item("repeated.spec.ts"), { duration: 1, retry: 0 })
  reporter.onEnd({ duration: 20_001 })
  expect(rows(lines)).toMatchObject([{ attempts: 20_000, testDurationMs: 20_000 }])
  expect(lines[0]).toContain('"omittedAttempts":1')
})
