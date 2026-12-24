import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { findChrome } from "../../scripts/chrome.ts"
import {
  APPROVAL_FILES,
  approvalCall,
  approvalMessage,
  approvalStatus,
  conversationViewControls,
  DENY_MESSAGE,
  denialEvidence,
  prepareApprovals,
  taskProgressChecks,
  validReturnReplay,
} from "../../scripts/qualify-conversation.ts"
import type { ConversationChecklist, ConversationEvent } from "../../src/core/conversation/types.ts"
import { ViewSwitch } from "../../src/ui/agent-window/conversation/ViewSwitch.tsx"
import { chromium } from "../helpers/chromium.ts"

const base = { at: "2026-01-01T00:00:00.000Z" }

const chrome = findChrome()
test.skipIf(!chrome)(
  "Conversation qualification reads the real task tabs and Chat radios",
  async () => {
    const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
    try {
      const page = await browser.newPage()
      for (const tabs of [true, false]) {
        for (const value of ["conversation", "terminal"] as const) {
          await page.setContent(
            renderToStaticMarkup(
              createElement(ViewSwitch, {
                tabs,
                value,
                onChange: () => {},
                conversationAvailable: true,
              }),
            ),
          )
          const controls = conversationViewControls(page)
          expect(await controls.conversation.count()).toBe(1)
          expect(await controls.terminal.count()).toBe(1)
          expect(await controls.selected(controls.conversation)).toBe(value === "conversation")
          expect(await controls.selected(controls.terminal)).toBe(value === "terminal")
          await controls.terminal.click()
          expect(await controls.terminal.evaluate((node) => node === document.activeElement)).toBe(
            true,
          )
        }
      }
    } finally {
      await browser.close()
    }
  },
)

test("native progress proof requires the same two named tasks to progress before completion", () => {
  const list = (revision: string, completed: boolean, scope = "owned"): ConversationChecklist => ({
    scope,
    revision,
    coverage: "snapshot",
    items: [
      {
        id: "one",
        text: "Inspect qualification fixture",
        status: completed ? "completed" : "in_progress",
      },
      {
        id: "two",
        text: "Verify qualification fixture",
        status: completed ? "completed" : "pending",
      },
    ],
  })
  expect(taskProgressChecks([list("1", false), list("2", true)])).toEqual({
    nativeTaskProgress: true,
    nativeTaskCompleted: true,
  })
  for (const rows of [
    [list("1", true)],
    [list("1", true), list("2", false)],
    [list("1", false), list("1", true)],
    [list("1", false), list("2", true, "other")],
  ])
    expect(taskProgressChecks(rows).nativeTaskCompleted).toBe(false)
  const unrelated = list("1", true)
  unrelated.items = unrelated.items.map((item, index) =>
    index === 0 ? { ...item, text: "An unrelated earlier task" } : item,
  )
  expect(taskProgressChecks([unrelated])).toEqual({
    nativeTaskProgress: false,
    nativeTaskCompleted: false,
  })
  expect(
    taskProgressChecks([{ ...list("1", false), coverage: "incomplete" }, list("2", true)]),
  ).toEqual({
    nativeTaskProgress: false,
    nativeTaskCompleted: false,
  })
})

test("terminal return permits one same-run replay while retaining hidden-view socket bounds", () => {
  const own = "ws://127.0.0.1:27884/api/agent-runs/owned/attach"
  const other = "ws://127.0.0.1:27884/api/agent-runs/other/attach"
  expect(validReturnReplay([own], 1, 1, "owned")).toBe(true)
  expect(validReturnReplay([own, own], 1, 1, "owned")).toBe(true)
  expect(validReturnReplay([], 0, 0, "owned")).toBe(false)
  expect(validReturnReplay([own, own], 1, 2, "owned")).toBe(false)
  expect(validReturnReplay([own, own, own], 1, 1, "owned")).toBe(false)
  expect(validReturnReplay([own, other], 1, 1, "owned")).toBe(false)
})
const user = (id: string, text: string) =>
  ({ id, kind: "user", text, ...base }) as ConversationEvent
const assistant = (id: string, text: string) =>
  ({ id, kind: "assistant", text, ...base }) as ConversationEvent
const call = (id: string, file: string) =>
  ({
    id,
    kind: "tool",
    callId: id,
    tool: "shell",
    name: "bash",
    target: `touch ${file}`,
    ...base,
  }) as ConversationEvent
const result = (id: string, callId: string, ok: boolean, output = "") =>
  ({ id, kind: "tool-result", callId, ok, output, ...base }) as ConversationEvent

test("the approval probes ask for one shell command each", () => {
  expect(approvalMessage(APPROVAL_FILES.allow)).toBe(
    "Run this exact shell command: touch approval-allow.txt, then reply done.",
  )
  expect(new Set(Object.values(APPROVAL_FILES)).size).toBe(3)
})

test("Claude Code, OpenCode and Codex are probed; Pi asks nothing", () => {
  expect(approvalStatus("claude-code")).toBe("probe")
  expect(approvalStatus("opencode")).toBe("probe")
  expect(approvalStatus("codex")).toBe("probe")
  expect(approvalStatus("pi")).toBe("not-applicable")
})

test("a probe's call is found by its command, and a user event never counts as a call", () => {
  const events = [
    user("u", approvalMessage(APPROVAL_FILES.deny)),
    call("c1", APPROVAL_FILES.allow),
    result("r1", "c1", true),
    call("c2", APPROVAL_FILES.deny),
  ]
  expect(approvalCall(events, APPROVAL_FILES.allow).results).toHaveLength(1)
  expect(approvalCall(events, APPROVAL_FILES.deny)).toEqual({ called: true, results: [] })
  expect(approvalCall([events[0] as ConversationEvent], APPROVAL_FILES.deny).called).toBe(false)
})

test("a denial shows in the result's message, its failure or the assistant's next text", () => {
  const file = APPROVAL_FILES.deny
  const asked = user("u", approvalMessage(file))
  const message = [asked, call("c", file), result("r", "c", false, "Denied: Not now - probe")]
  expect(denialEvidence(message, file, DENY_MESSAGE)).toBe("tool-result-message")
  const failed = [asked, call("c", file), result("r", "c", false, "")]
  expect(denialEvidence(failed, file, DENY_MESSAGE)).toBe("tool-result-error")
  const said = [
    asked,
    call("c", file),
    result("r", "c", true),
    assistant("a", "The command was declined."),
  ]
  expect(denialEvidence(said, file, DENY_MESSAGE)).toBe("assistant-text")
  expect(denialEvidence([asked, call("c", file)], file, DENY_MESSAGE)).toBeNull()
})

test("events from before the answer do not count as its effect", () => {
  const file = APPROVAL_FILES.deny
  const events = [
    user("u", approvalMessage(file)),
    assistant("a1", "I need permission to run this."),
    call("c", file),
  ]
  const before = new Set(events.map((event) => event.id))
  expect(denialEvidence(events, file, DENY_MESSAGE)).toBe("assistant-text")
  expect(denialEvidence(events, file, DENY_MESSAGE, before)).toBeNull()
})

test("the Codex probe starts the agent with an asking policy and writes only into the temp root", () => {
  const root = mkdtempSync(join(tmpdir(), "ql-qualify-test-"))
  try {
    const prepared = prepareApprovals("codex", "/candidate", "/repo", root, "/usr/bin/codex")
    expect(prepared.files).toEqual([join(root, "codex-asks")])
    expect(prepared.env).toEqual({ QUALITYLAYER_CODEX_BIN: join(root, "codex-asks") })
    const text = readFileSync(join(root, "codex-asks"), "utf8")
    expect(text).toContain(
      `exec "/usr/bin/codex" -c 'approval_policy="on-request"' -c 'sandbox_mode="read-only"' "$@"`,
    )
    expect(text).toContain(`if [ "$1" = "--version" ]; then exec "/usr/bin/codex" "$@"; fi`)
    expect(statSync(join(root, "codex-asks")).mode & 0o777).toBe(0o700)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
