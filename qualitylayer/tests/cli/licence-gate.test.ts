// Every command has a decision about the licence, and a command nobody decided about is refused.

import { describe, expect, test } from "bun:test"

import { checkCommandAccess, DECISIONS, needsLicence } from "../../src/cli/licence-gate.ts"
import { type Ctx, err } from "../../src/ctx.ts"
import { commands } from "../../src/main.ts"
import { SPECIAL_COMMANDS } from "../../src/main-dispatch.ts"
import { memCtx } from "../helpers/memCtx.ts"

/** A machine without a licence, which says so wherever it is asked. */
function unlicensed(): { ctx: Ctx; asked: () => number } {
  let asked = 0
  const { ctx } = memCtx()
  ctx.admission = {
    check: async () => {
      asked++
      return err({ code: "licence_required", message: "No licence here.", url: "" })
    },
    invalidate: () => {},
  }
  return { ctx, asked: () => asked }
}

describe("the command table", () => {
  test("decides about every command, and about nothing else", () => {
    const known = [...Object.keys(commands), ...SPECIAL_COMMANDS].sort()
    expect(Object.keys(DECISIONS).sort()).toEqual([...new Set(known)])
  })

  test("a command without a decision needs a licence", () => {
    for (const name of ["brand-new", "constructor", "toString"])
      expect(needsLicence(name, [])).toBe(true)
  })

  test("running work needs a licence; reading, exporting and writing factories do not", () => {
    const work = [
      "next",
      "task start x",
      "brief plan",
      "build start",
      "gate decide approve",
      "plan draft",
      "comments take",
      "chat build",
      "artifact new page",
      "artifact comments page add",
      "artifact library delete page",
      "artifact canvas page --operation {}",
      "inbox approve x",
      "board start B-1",
      "board ask --text x",
      "design apply",
      "product ask prd x",
      "product story start S-1",
      "factory complete --attempt 1",
      // An option in front hides no subcommand.
      "inbox --asked yes approve x",
      "board --priority high start B-1",
      "product story --agent codex start S-1",
    ]
    const open = [
      "read plan",
      "find x",
      "tasks",
      "card T1",
      "status",
      "doctor",
      "settings set a b",
      "plan export --out x",
      "comments list",
      "artifact list",
      "artifact open page",
      "artifact export page",
      "artifact comments list",
      "artifact canvas page",
      "inbox",
      "inbox show x",
      "board list",
      "board create --title x",
      "board --all list",
      "design export",
      "product read x",
      "factory",
      "factory list",
      "factory show complete",
      "factory defaults set a=b",
      "factory default-for global ql/standard",
      "factory runs --all-repos",
      "factory inspect x",
      "factory schema",
      "factory check-ignore --apply",
      "factory migrate --status",
      "factory init x",
      "factory validate",
      "factory eject ql/standard",
      "component list",
      "component init x",
      "component validate",
      "component use x --factory y",
      "component eject ql/x",
      "component preview x",
      "component sync --apply",
      "licence activate KEY",
      "machines add me@host",
      "install",
      "update",
      "uninstall",
      "serve",
      "hook live",
    ]
    const decide = (line: string) => {
      const [command = "", ...rest] = line.split(" ")
      return needsLicence(command, rest)
    }
    expect(work.filter((line) => !decide(line))).toEqual([])
    expect(open.filter(decide)).toEqual([])
  })

  test("an open command never asks about the licence", async () => {
    const { ctx, asked } = unlicensed()
    expect(await checkCommandAccess(ctx, "factory", ["list"])).toBeNull()
    expect(asked()).toBe(0)
    expect((await checkCommandAccess(ctx, "task", ["start"]))?.error.code).toBe("licence_required")
  })
})
