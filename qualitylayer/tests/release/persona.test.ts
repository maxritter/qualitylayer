import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  APPROVAL_PHRASINGS,
  approvalPhrasing,
  choicePhrasing,
  isApprovalQuestion,
  typo,
} from "./persona-phrasings.ts"
import { localAddressesSaid, touchedWhilePlanning } from "./persona-planning.ts"
import { patchCodexConfig } from "./persona-setup.ts"
import { busyOnScreen, pickerOnScreen, startupDialog } from "./persona-terminal.ts"

const temporaryRoots: string[] = []
afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe("persona phrasings", () => {
  test("approvals cycle through the natural phrasings Max uses", () => {
    expect(approvalPhrasing(0)).toBe("1. Approve")
    expect(APPROVAL_PHRASINGS).toContain("looks good")
    expect(APPROVAL_PHRASINGS).toContain("1. Confirmed")
    expect(approvalPhrasing(APPROVAL_PHRASINGS.length)).toBe("1. Approve")
  })
  test("choices are said in several ways, one with a typo", () => {
    expect(choicePhrasing(0, "Print to stdout")).toBe("1. Print to stdout")
    expect(choicePhrasing(1, "Print to stdout")).toBe("1")
    expect(typo("Print to stdout")).not.toBe("Print to stdout")
    expect(typo("Print to stdout").length).toBe("Print to stdout".length)
  })
  test("approval questions are recognised", () => {
    expect(isApprovalQuestion("Approve the Plan?")).toBe(true)
    expect(isApprovalQuestion("Which Python version?")).toBe(false)
  })
})

describe("what planning leaves behind", () => {
  test("only changes outside the task's folder count", () => {
    expect(touchedWhilePlanning("?? docs/plans/hello/\n?? .qualitylayer/\n")).toEqual([])
    expect(touchedWhilePlanning(" M src/app.py\n?? hello.py\n?? docs/\n")).toEqual([
      ...["src/app.py", "hello.py"],
    ])
  })
  test("an address counts where the agent wrote it, not where a tool printed it", () => {
    const base = "http://127.0.0.1:4100"
    const rows = (text: string) => [
      { type: "assistant", message: { content: [{ type: "text", text }] } },
      {
        type: "response_item",
        payload: { type: "message", role: "assistant", content: [{ type: "output_text", text }] },
      },
      { type: "user", message: { content: [{ type: "tool_result", content: base }] } },
    ]
    const transcript = (text: string) =>
      [...rows(text).map((row) => JSON.stringify(row)), "{half"].join("\n")
    const wrong = "Open http://localhost:4100 to answer."
    expect(localAddressesSaid(transcript(wrong), base)).toEqual([wrong, wrong])
    expect(localAddressesSaid(transcript("Open the QualityLayer App."), base)).toEqual([])
    expect(localAddressesSaid(transcript("It runs on localhost:3000."), base)).toEqual([])
  })
})

describe("persona terminal", () => {
  test("Claude's bypass warning is accepted by moving to Yes, then Enter", () => {
    const screen =
      "WARNING: Claude Code running in Bypass Permissions mode\n❯ 1. No, exit\n  2. Yes, I accept\n"
    expect(startupDialog("claude-code", screen, "/repo")).toEqual({
      dialog: "bypass-warning",
      input: "\x1b[B",
    })
    expect(
      startupDialog("claude-code", screen.replace("❯ 1.", "  1.").replace("  2.", "❯ 2."), "/repo")
        ?.input,
    ).toBe("\r")
  })
  test("a numbered picker and a busy agent are seen on screen", () => {
    expect(
      pickerOnScreen("claude-code", "Which one?\n❯ 1. Plain\n  2. Fancy\nEnter to select"),
    ).toBe(true)
    expect(pickerOnScreen("codex", "› Ready")).toBe(false)
    expect(busyOnScreen("✻ Thinking… (esc to interrupt)")).toBe(true)
    expect(busyOnScreen("> ")).toBe(false)
  })
})

describe("persona setup", () => {
  test("Codex keeps its side-installed wiring and gets the requested model and picker", () => {
    const root = mkdtempSync(join(tmpdir(), "persona-test-"))
    temporaryRoots.push(root)
    const file = join(root, "config.toml")
    writeFileSync(file, 'model = "x"\n[mcp_servers.m]\ncommand = "q"\n')
    patchCodexConfig(file, true)
    const parsed = Bun.TOML.parse(readFileSync(file, "utf8")) as Record<string, unknown>
    expect(parsed.model).toBe("gpt-6.1-terra")
    expect(parsed.model_reasoning_effort).toBe("high")
    expect((parsed.features as Record<string, unknown>).default_mode_request_user_input).toBe(true)
    expect(parsed.mcp_servers).toBeDefined()
    patchCodexConfig(file, false)
    const off = Bun.TOML.parse(readFileSync(file, "utf8")) as Record<string, unknown>
    expect(
      (off.features as Record<string, unknown>).default_mode_request_user_input,
    ).toBeUndefined()
  })
})
