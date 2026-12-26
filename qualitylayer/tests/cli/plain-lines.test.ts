// What `doctor`, `licence status`, `agents list` and `board list` print for a person: lines, never
// records. Their data, which --json prints, is checked where each command is tested.

import { describe, expect, test } from "bun:test"
import {
  agentsLines,
  boardLines,
  boardsLines,
  doctorLines,
  licenceLines,
} from "../../src/cli/plain-lines.ts"
import type { BoardCard, BoardState } from "../../src/core/board/types.ts"

const card = (id: string, title: string, more: Partial<BoardCard> = {}): BoardCard => ({
  id,
  title,
  priority: "normal",
  agent: "claude-code",
  context: [],
  state: "idea",
  updated: 1,
  ...more,
})
const board = (more: Partial<BoardState>): BoardState => ({
  revision: 1,
  paused: false,
  cards: [],
  inbox: [],
  activity: [],
  ...more,
})

describe("doctor", () => {
  test("says that all is well, and each agent's question picker on a line", () => {
    expect(
      doctorLines({
        consistent: true,
        open: 0,
        reports: [],
        holders: [],
        launcher: null,
        pickers: [
          { agent: "claude-code", state: "ready" },
          { agent: "codex", state: "off", reason: "off in config.toml" },
          { agent: "copilot", state: "numbered" },
        ],
      }),
    ).toBe(
      [
        "Everything is consistent.",
        "No open task in this repository.",
        "",
        "Question picker",
        "  Claude Code      ready",
        "  Codex            off (off in config.toml)",
        "  GitHub Copilot   numbered choices",
        "",
        "For the full data: qualitylayer doctor --json",
      ].join("\n"),
    )
  })

  test("names what does not agree and leaves out what does", () => {
    const report = (task: string, consistent: boolean) => ({
      task,
      consistent,
      stored: "plan" as const,
      repaired: false,
      message: `${task} said this`,
    })
    const text = doctorLines({
      consistent: false,
      // Beside the two shown stands one the person archived: it is checked, and counted nowhere.
      open: 2,
      reports: [report("put away", true), report("fine", true), report("odd", false)],
      holders: [{ message: "Checkout lease held by run r1." }],
      launcher: "A hook could not reach QualityLayer.",
      pickers: [],
    })
    expect(text).toBe(
      [
        "Something needs attention.",
        "2 open tasks in this repository.",
        "",
        "odd said this",
        "Checkout lease held by run r1.",
        "A hook could not reach QualityLayer.",
        "",
        "For the full data: qualitylayer doctor --json",
      ].join("\n"),
    )
  })
})

test("licence status says the plan, how it renews and where it is billed", () => {
  const text = licenceLines({
    state: "active",
    tier: "pro",
    email: "a@b.c",
    expires: null,
    daysLeft: null,
    renews: { every: "month", at: null },
    portal: "https://example.test/billing",
    buy: "https://example.test/pricing",
    message: "Licensed (pro) to a@b.c.",
  })
  expect(text).toBe(
    [
      "Licensed (pro) to a@b.c.",
      "It renews monthly.",
      "Billing account: https://example.test/billing",
      "",
      "For the full data: qualitylayer licence status --json",
    ].join("\n"),
  )
})

test("agents list is one row per agent, then the command that helps", () => {
  const row = { checkedAt: null, path: null, version: null, detail: null }
  const text = agentsLines(
    [
      {
        ...row,
        agent: "claude-code",
        status: "available",
        version: "2.1.4\nWARNING: proceeding, even though we could not create PATH aliases",
        account: "Signed in",
        integration: { agent: "claude-code", status: "ready", items: [] },
      },
      {
        ...row,
        agent: "codex",
        status: "not-checked",
        integration: { agent: "codex", status: "repair", items: [] },
      },
    ],
    null,
  )
  expect(text).toBe(
    [
      "  Agent         Program       QualityLayer   Sign-in",
      "  Claude Code   2.1.4         set up         Signed in",
      "  Codex         not checked   needs repair",
      "",
      "Check them now: qualitylayer agents check",
      "Put QualityLayer's files back: qualitylayer agents repair codex",
      "For the full data: qualitylayer agents list --json",
    ].join("\n"),
  )
})

describe("board list", () => {
  test("is one row per card with where it stands", () => {
    expect(
      boardLines(
        board({
          cards: [
            card("B-1", "Export"),
            card("B-12", "Rate limit", { state: "active", stage: "implement" }),
          ],
          inbox: [{ id: "R-1", text: "x", source: "beta" }],
          paused: true,
        }),
        "board list",
      ),
    ).toBe(
      [
        "Planning is paused.",
        "",
        "  B-1    Idea       Export",
        "  B-12   Building   Rate limit",
        "",
        "1 report in the inbox: qualitylayer board inbox",
        "For the full data: qualitylayer board list --json",
      ].join("\n"),
    )
  })

  test("across projects stands under each project's name", () => {
    const boards = [
      { name: "shop", cards: [card("B-1", "Export")] },
      { name: "empty", cards: [] },
    ]
    expect(boardsLines(boards, ["gone"], "board list --all")).toBe(
      [
        "shop",
        "  B-1   Idea   Export",
        "",
        "Could not be read: gone",
        "For the full data: qualitylayer board list --all --json",
      ].join("\n"),
    )
  })
})
