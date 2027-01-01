// Release notes and the update state: one reader for the sheet, About and the terminal, and the
// small contract with the desktop shell (update.json in, request files out).

import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseNotes, plainText } from "../../src/core/update/notes.ts"
import { notesText, updateText } from "../../src/core/update/render.ts"
import {
  postponeUpdate,
  readUpdate,
  requestPath,
  requestUpdate,
} from "../../src/core/update/state.ts"
import { LATER_FOR_MS } from "../../src/core/update/wait.ts"
import { realCtx } from "../../src/ctx.ts"

const NOTES = `### New

- A second opinion runs by itself on a **risky Plan**; say "no second opinion" to skip it.
- Fable 5.1 in every Claude Code model picker, see [the docs](https://qualitylayer.dev/docs).
  It also works in \`qualitylayer task\`.

### Fixed

- The App counts a task's changes when it was started from the Dock.

### Good to know

- Settings has fewer choices.
`

describe("release notes", () => {
  test("a section is read as New, Fixed and Good to know, and a hidden candidate marker never becomes a note", () => {
    const groups = parseNotes(NOTES)
    expect(groups.map((g) => g.title)).toEqual(["New", "Fixed", "Good to know"])
    expect(groups[0]?.items).toHaveLength(2)
    // a wrapped line belongs to the bullet above it
    expect(groups[0]?.items[1]).toContain("It also works in")

    {
      const groups = parseNotes(
        "## Fixed\n- A corrected release note.\n\n<!-- qualitylayer-candidate:1:1:hash -->",
      )
      expect(groups).toEqual([{ title: "Fixed", items: ["A corrected release note."] }])
    }
  })

  test("the terminal gets plain text: no bold marks, ticks or link addresses", () => {
    expect(plainText("a **risky Plan** and `code` and [the docs](https://x.test/y) and *it*")).toBe(
      "a risky Plan and code and the docs and it",
    )
    const text = notesText(NOTES)
    expect(text).toContain("New\n  · A second opinion runs by itself on a risky Plan;")
    expect(text).not.toMatch(/\*\*|`|\]\(/)
    expect(text.split("\n").filter((l) => /^(New|Fixed|Good to know)$/.test(l))).toHaveLength(3)
  })

  test("`qualitylayer update` prints the notes grouped, then the closing line; with nothing newer only that", () => {
    const text = updateText({
      from: "12.0.0-beta.13",
      to: "12.0.0-beta.14",
      updated: true,
      app: false,
      message: "Updated",
      notes: NOTES,
    })
    expect(text.split("\n")[0]).toBe("QualityLayer 12.0.0-beta.13 → 12.0.0-beta.14")
    expect(text).toContain("Downloaded and checked against its published checksum.")
    expect(text).toContain(
      "Updated. Running agent commands finish on 12.0.0-beta.13; the next ones use 12.0.0-beta.14.",
    )
    expect(text).toContain(
      "Full notes: https://github.com/maxritter/qualitylayer/releases/tag/v12.0.0-beta.14",
    )
    expect(text.indexOf("New")).toBeLessThan(text.indexOf("Fixed"))
    expect(text.indexOf("Fixed")).toBeLessThan(text.indexOf("Good to know"))
    expect(text.indexOf("Good to know")).toBeLessThan(text.indexOf("Updated. Running"))

    {
      const text = updateText({
        from: "12.0.0-beta.14",
        to: "12.0.0-beta.14",
        updated: false,
        app: false,
        message: "QualityLayer 12.0.0-beta.14 is up to date.",
        notes: NOTES,
      })
      expect(text).toBe("QualityLayer 12.0.0-beta.14 is up to date.")
    }
  })
})

describe("the update state", () => {
  const root = mkdtempSync(join(tmpdir(), "ql-update-"))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  function home() {
    const dir = mkdtempSync(join(root, "h-"))
    const ctx = realCtx({ env: { HOME: dir, PATH: "/usr/bin" }, cwd: dir })
    mkdirSync(ctx.home, { recursive: true })
    return ctx
  }

  test("with update.json: what the shell wrote, nothing it did not", async () => {
    const ctx = home()
    writeFileSync(
      join(ctx.home, "update.json"),
      JSON.stringify({
        current: "12.0.0-beta.13",
        available: "12.0.0-beta.14",
        notes: NOTES,
        downloaded: true,
        checkedAt: 1_760_000_000_000,
        state: "waiting",
        waitingFor: 2,
        error: "signature",
        updated: "12.0.0-beta.14",
        extra: "ignored",
      }),
    )
    expect(await readUpdate(ctx)).toEqual({
      current: "12.0.0-beta.13",
      available: "12.0.0-beta.14",
      notes: NOTES,
      downloaded: true,
      checkedAt: 1_760_000_000_000,
      state: "waiting",
      waitingFor: 2,
      error: "signature",
      updated: "12.0.0-beta.14",
      later: false,
      managed: true,
    })
  })

  test("no file, a broken one or an unknown state is read as idle, not as an error", async () => {
    const ctx = home()
    writeFileSync(join(ctx.home, "update.json"), "{ not json")
    expect((await readUpdate(ctx)).managed).toBe(false)
    writeFileSync(
      join(ctx.home, "update.json"),
      JSON.stringify({ current: "1.0.0", available: null, state: "exploding", checkedAt: null }),
    )
    expect(await readUpdate(ctx)).toMatchObject({ state: "idle", managed: true, checkedAt: null })

    const info = await readUpdate(home())
    expect(info).toMatchObject({ available: null, managed: false, state: "idle", later: false })
    expect(info.current).toBeTruthy()
  })

  test("install, check and cancel are request files with a timestamp, written whole", async () => {
    const ctx = home()
    for (const request of ["install", "check", "cancel"] as const) {
      await requestUpdate(ctx, request)
      const written = JSON.parse(readFileSync(requestPath(ctx, request), "utf8")) as { at: number }
      expect(Math.abs(written.at - Date.now())).toBeLessThan(5000)
    }
    expect(readdirSync(ctx.home).sort()).toEqual([
      "update-cancel.json",
      "update-check.json",
      "update-request.json",
    ])
  })

  test("Later hides the line and the bar for a day, for that version only; one without an end time has lapsed", async () => {
    const ctx = home()
    let now = 1_760_000_000_000
    ctx.clock = { now: () => now, sleep: async () => {} }
    const file = (available: string) =>
      writeFileSync(
        join(ctx.home, "update.json"),
        JSON.stringify({ current: "1.0.0", available, state: "ready", downloaded: true }),
      )
    file("1.0.1")
    expect((await readUpdate(ctx)).later).toBe(false)
    expect(await postponeUpdate(ctx)).toBe(true)
    expect((await readUpdate(ctx)).later).toBe(true)
    now += LATER_FOR_MS - 1
    expect((await readUpdate(ctx)).later).toBe(true)
    now += 1
    expect((await readUpdate(ctx)).later).toBe(false)
    // a newer version shows at once, whatever the day says
    now = 1_760_000_000_000
    await postponeUpdate(ctx)
    file("1.0.2")
    expect((await readUpdate(ctx)).later).toBe(false)

    {
      const ctx = home()
      writeFileSync(
        join(ctx.home, "update.json"),
        JSON.stringify({ current: "1.0.0", available: "1.0.1", state: "ready", downloaded: true }),
      )
      writeFileSync(join(ctx.home, "update-later.json"), JSON.stringify({ version: "1.0.1" }))
      expect((await readUpdate(ctx)).later).toBe(false)
    }

    expect(await postponeUpdate(home())).toBe(false)
  })

  test("Later also puts off a version the licence does not cover", async () => {
    const ctx = home()
    const file = (version: string) =>
      writeFileSync(
        join(ctx.home, "update.json"),
        JSON.stringify({ current: "1.0.0", available: null, withheld: { version, until: 5 } }),
      )
    file("1.0.1")
    expect(await readUpdate(ctx)).toMatchObject({ later: false, withheld: { version: "1.0.1" } })
    expect(await postponeUpdate(ctx)).toBe(true)
    expect((await readUpdate(ctx)).later).toBe(true)
    file("1.0.2")
    expect((await readUpdate(ctx)).later).toBe(false)
    // Another year was bought: the version put off as out of reach is offered at once.
    writeFileSync(
      join(ctx.home, "update.json"),
      JSON.stringify({ current: "1.0.0", available: "1.0.1", state: "ready", downloaded: true }),
    )
    expect((await readUpdate(ctx)).later).toBe(false)
  })
})
