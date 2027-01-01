// crash.log holds redacted, capped plain lines: a secret, a quoted document line or a rejected
// value's content never reaches the file.

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { VERSION } from "../../src/core/version.ts"
import { realCtx } from "../../src/ctx.ts"
import { crashLine, redact, testFault } from "../../src/server/crash.ts"

let home: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "qualitylayer-crash-"))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const lines = () =>
  readFileSync(join(home, "crash.log"), "utf8")
    .split("\n")
    .filter((line) => line !== "")

describe("crashLine", () => {
  test("a failure is one line: its first message line, redacted, then cut to 200 characters", () => {
    const error = new TypeError(
      `could not read token=abc123secret and Bearer ghp_abcdefghijklmnop key=hunter2 "a quoted document line" ${"a1b2c3d4".repeat(5)}`,
    )
    crashLine(home, "rejection", error)
    const [line] = lines()
    const shape = new RegExp(
      `^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z rejection v${VERSION.replaceAll(".", "\\.")} ${process.platform}-${process.arch} TypeError: could not read … and … … … … \\| `,
    )
    expect(line).toMatch(shape)
    for (const secret of ["abc123", "ghp_", "hunter2", "quoted document", "a1b2c3d4"])
      expect(line).not.toContain(secret)

    {
      crashLine(home, "request", new Error(`${"x".repeat(10_000)}\nsecond line`))
      const line = lines().at(-1)
      expect(line).not.toContain("second line")
      const message = line?.split(" Error: ")[1]?.split(" | ")[0] ?? ""
      expect(message).toBe("x".repeat(200))
    }

    crashLine(home, "request", new Error(`${"Z".repeat(1_000)}1`))
    expect(lines().at(-1)).toContain("Error: … |")
    expect(lines().at(-1)).not.toContain("ZZZZ")
  })

  test("never writes the content of a value that is not an Error", () => {
    crashLine(home, "rejection", { password: "hunter2", note: "private text" })
    crashLine(home, "rejection", "secret string payload")
    const [object, string] = lines()
    expect(object).toContain(" object: ")
    expect(string).toContain(" string: ")
    for (const line of [object, string]) {
      expect(line).not.toContain("hunter2")
      expect(line).not.toContain("private")
      expect(line).not.toContain("payload")
    }
  })

  test("shows at most 8 frames, with home paths as ~, and none for an error without a stack", () => {
    const error = new Error("boom")
    const at = Array.from(
      { length: 12 },
      (_, i) => `    at fn${i} (${join(homedir(), "repo", "file.ts")}:${i + 1}:5)`,
    )
    error.stack = `Error: boom\n${at.join("\n")}`
    crashLine(home, "exception", error)
    const [line] = lines()
    const frames = (line ?? "").split(" | ")[1] ?? ""
    expect(frames).not.toContain(homedir())
    expect(frames).toContain("fn0 (~")
    expect(frames).toContain("file.ts:1)")
    expect(frames).toContain("fn7 (")
    expect(frames).not.toContain("fn8")

    {
      const error = new Error("boom")
      error.name = "Bad\nName with spaces"
      error.stack = undefined
      crashLine(home, "task", error)
      const all = lines()
      expect(all).toHaveLength(2)
      expect(all[1]).toMatch(/ task v\S+ \S+ BadNamewithspaces: boom \| $/)
    }
  })

  test("cuts a 300 KB log to under 256 KB before the next append", () => {
    writeFileSync(join(home, "crash.log"), `${"old line\n".repeat(35_000)}`)
    expect(statSync(join(home, "crash.log")).size).toBeGreaterThan(300 * 1024)
    crashLine(home, "request", new Error("new"))
    const size = statSync(join(home, "crash.log")).size
    expect(size).toBeLessThan(256 * 1024)
    expect(lines().at(-1)).toContain("Error: new")
  })

  test("never throws when the home cannot be written", () => {
    const blocker = join(home, "file")
    writeFileSync(blocker, "x")
    expect(() => crashLine(join(blocker, "sub"), "request", new Error("x"))).not.toThrow()
  })
})

describe("redact", () => {
  test("replaces keys, tokens, long encoded runs and quoted text, and leaves ordinary words", () => {
    expect(redact("id 0123456789abcdef0123456789abcdef done")).toBe("id … done")
    expect(redact("QUJDREVGR0hJSktMTU5PUFFS1234")).toBe("…")
    expect(redact("Authorization: Bearer abc.def")).toBe("Authorization: …")
    expect(redact("x token=abc y")).toBe("x … y")
    expect(redact("x api_key=abc y")).toBe("x … y")
    expect(redact('read "my private line" failed')).toBe("read … failed")
    expect(redact("short words stay")).toBe("short words stay")

    expect(redact("can't open the user's file, error 12345")).toBe(
      "can't open the user's file, error 12345",
    )

    const text = "Z".repeat(50_000)
    const output = redact(text)

    expect(output).toBe(text)

    expect(redact(`${"Z".repeat(22)}1`)).toBe(`${"Z".repeat(22)}1`)
    expect(redact(`${"Z".repeat(23)}1`)).toBe("…")
    expect(redact(`${"Z".repeat(23)}1===`)).toBe("…=")
    expect(redact(`${"Z".repeat(30)}.1`)).toBe(`${"Z".repeat(30)}.1`)
    expect(redact(`${"Z".repeat(12)}1${"Z".repeat(11)}`)).toBe("…")
    expect(redact(`${"Z".repeat(50_000)}1`)).toBe("…")

    expect(redact("read `private line` and 'other line' failed")).toBe("read … and … failed")
  })
})

describe("testFault", () => {
  const faulty = (value: string | undefined, dir: string) =>
    realCtx({
      env: {
        QUALITYLAYER_HOME: dir,
        ...(value === undefined ? {} : { QUALITYLAYER_TEST_THROW: value }),
      },
      cwd: dir,
    })

  test("a route fault throws for its path only, and never for a home outside the temp folder", () => {
    const ctx = faulty("route:/api/tasks/a", home)
    expect(() => testFault(ctx, "route", "/api/tasks/a")).toThrow()
    expect(() => testFault(ctx, "route", "/api/tasks/b")).not.toThrow()
    expect(() => testFault(faulty(undefined, home), "route", "/api/tasks/a")).not.toThrow()

    const outside = join(homedir(), ".qualitylayer-crash-test-not-created")
    expect(() =>
      testFault(faulty("route:/api/tasks/a", outside), "route", "/api/tasks/a"),
    ).not.toThrow()
  })
})
