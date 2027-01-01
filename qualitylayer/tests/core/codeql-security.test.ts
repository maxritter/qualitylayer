// Focused security regression tests for the v15 CodeQL fixes:
// - #64 (js/shell-command-injection-from-environment): src/core/probe.ts
// - #55 (js/incomplete-multi-character-sanitization): src/core/update/notes.ts
// - #74, #69, #58, #57 (js/incomplete-multi-character-sanitization): src/ui/step-page/strip-comments.ts & consumers

import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { probe, probeSync } from "../../src/core/probe.ts"
import { parseNotes, stripHtmlComments as stripNotesComments } from "../../src/core/update/notes.ts"
import { bodyOf } from "../../src/ui/step-page/sections.ts"
import { stripHtmlComments } from "../../src/ui/step-page/strip-comments.ts"

describe("CodeQL #64: probe and probeSync execute directly without shell interpretation", () => {
  test("shell metacharacters in arguments are never executed by a shell", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ql-probe-sec-"))
    const canary = join(dir, "injected.txt")
    const payload = `safe; touch "${canary}" && $(touch "${canary}") \`touch "${canary}"\``
    try {
      const asyncRes = await probe([
        process.execPath,
        "-e",
        "console.log(process.argv[1])",
        payload,
      ])
      expect(asyncRes.status).toBe(0)
      expect(asyncRes.stdout.trim()).toBe(payload)
      expect(existsSync(canary)).toBe(false)

      const syncRes = probeSync([process.execPath, "-e", "console.log(process.argv[1])", payload])
      expect(syncRes.status).toBe(0)
      expect(syncRes.stdout.trim()).toBe(payload)
      expect(existsSync(canary)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("rejects empty argv and NUL bytes cleanly", async () => {
    const empty = await probe([])
    expect(empty.status).toBeNull()
    expect(empty.error).toBeDefined()

    const nulSync = probeSync([process.execPath, "bad\0arg"])
    expect(nulSync.status).toBeNull()
    expect(nulSync.error).toBeDefined()
  })
})

describe("CodeQL #55, #57, #58, #69, #74: iterative HTML comment stripping", () => {
  test("nested and reconstructed HTML comments are gone from release notes and from a step's page", () => {
    const crafted = "before <!<!-- inner -->-- reconstructed --> after"
    expect(stripNotesComments(crafted)).toBe("before  after")

    const md = [
      "## Highlights",
      "- <!<!-- outer -->-- hidden -->Visible fix",
      "- Second item <!-- trailing -->",
    ].join("\n")
    const groups = parseNotes(md)
    expect(groups).toEqual([{ title: "Highlights", items: ["Visible fix", "Second item"] }])

    expect(stripHtmlComments("keep <!<!-- a -->-- b --> end")).toBe("keep  end")
    expect(stripHtmlComments("keep <!-- unclosed", true)).toBe("keep ")
    expect(stripHtmlComments("keep <!-- unclosed", false)).toBe("keep <!-- unclosed")

    expect(bodyOf("## Summary\n<!<!-- x -->-- hidden -->Clean body")).toBe("Clean body")
  })
})
