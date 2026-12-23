// The pull request page's words, and the pictures Files lists: read from the task alone.

import { expect, test } from "bun:test"
import { diagramsMade, screenshotsOf } from "../../src/ui/docs/files/Pictures.tsx"
import {
  hasPullRequestPage,
  pullRequestSections,
  pullRequestText,
} from "../../src/ui/steps/verify/pull-request-view.ts"
import { viewOf } from "../../src/ui/task-view-types.ts"
import { detail } from "../helpers/uiFixtures.ts"

const DRAFT = "## Why\n\nPeople pay for use.\n\n## How it was proven\n\n- **It counts once**\n"

test("before a pull request the words are the ones Create pull request offers", () => {
  const task = detail({ stage: "shipped", title: "Usage billing", prDescription: DRAFT })
  expect(pullRequestText(task)).toEqual({ title: "Usage billing", body: DRAFT.trim() })
  expect(pullRequestSections(task).every((section) => section.recorded)).toBe(true)
})

test("once it is read on GitHub its words win, and a section edited there loses its records", () => {
  const body = `Read this first.\r\n\r\n${DRAFT.replace("once", "twice").replaceAll("\n", "\r\n")}`
  const task = detail({
    stage: "shipped",
    prDescription: DRAFT,
    prText: { title: "Bill by use", body },
  })
  expect(pullRequestText(task).title).toBe("Bill by use")
  expect(pullRequestSections(task)).toEqual([
    { heading: "", text: "Read this first.", recorded: false },
    { heading: "Why", text: "People pay for use.", recorded: true },
    { heading: "How it was proven", text: "- **It counts twice**", recorded: false },
  ])
})

test("a heading inside a code block is no section", () => {
  const body = "## Why\n\n```md\n## Not one\n```\n"
  const task = detail({ stage: "shipped", prDescription: body })
  expect(pullRequestSections(task).map(({ heading }) => heading)).toEqual(["Why"])
})

test("there is a page from the review on, and none for a review of someone else's change", () => {
  expect(hasPullRequestPage(detail({ stage: "implement" }))).toBe(false)
  expect(hasPullRequestPage(detail({ stage: "shipped" }))).toBe(true)
  expect(hasPullRequestPage(detail({ stage: "shipped", type: "review" }))).toBe(false)
})

test("without a pull request to read, its address shows Verify", () => {
  const sentBack = detail({ stage: "verify", verifyMode: "fixing" })
  expect(viewOf(sentBack, "pull-request")).toBe("verify")
  expect(viewOf(detail({ stage: "shipped" }), "pull-request")).toBe("pull-request")
})

test("a picture put into the text on GitHub is a link: the App loads nothing from the web", () => {
  const url = "https://github.com/user-attachments/assets/1"
  const body = `## Screens\n\n![Before](${url})\n<img width="80" alt="After" src="${url}" />\n\n\`\`\`md\n![kept](${url})\n\`\`\``
  const task = detail({ stage: "shipped", prDescription: DRAFT, prText: { title: "T", body } })
  expect(pullRequestSections(task)[0]?.text).toBe(
    `[Before](${url})\n[After](${url})\n\n\`\`\`md\n![kept](${url})\n\`\`\``,
  )
  expect(pullRequestText(task).body).toBe(body)
})

test("a diagram drawn in the Plan and again in Verify is listed once, where it came first", () => {
  const flow = "```mermaid\nflowchart TD\n  A --> B\n```"
  const page = (step: "plan" | "verify", body: string) => ({
    step,
    name: `${step}.md`,
    exists: true,
    body,
    markers: [],
    blocks: [],
    problems: [],
  })
  const made = diagramsMade({
    pages: [
      page("plan", `## Diagrams\n\n### The way in\n\n${flow}\n`),
      page(
        "verify",
        `## Diagrams\n\nOne request.\n\n${flow}\n\nA retry adds nothing.\n\n\`\`\`mermaid\nsequenceDiagram\n  A->>B: once\n\`\`\`\n`,
      ),
    ],
  } as unknown as Parameters<typeof diagramsMade>[0])
  expect(made.map(({ step, title, kind }) => [step, title, kind])).toEqual([
    ["plan", "The way in", "flow"],
    ["verify", "A retry adds nothing.", "sequence"],
  ])
})

test("screenshots are the captured screens, then what the latest check cites, each file once", () => {
  const picture = (file: string) => ({ file, kind: "picture" as const, at: 1, cites: "Scenario 2" })
  const run = (id: string, files: string[]) => ({
    run: id,
    mode: "scripted" as const,
    at: 1,
    passed: true,
    files: files.map(picture),
  })
  const screen = (file: string | null, stale: boolean) => ({
    key: "plans",
    title: "Plans",
    width: 1280,
    theme: "dark" as const,
    outcome: "captured" as const,
    stale,
    file,
  })
  const found = screenshotsOf(
    {
      screens: [screen("evidence/a.png", false), screen("evidence/old.png", true)],
      runs: [run("it2", ["evidence/a.png", "evidence/b.png"]), run("it1", ["evidence/c.png"])],
    },
    new Map([["evidence/b.png", "data:b"]]),
  )
  expect(found.files).toEqual(["evidence/a.png", "evidence/b.png"])
  expect(found.pictures.map(({ caption }) => caption)).toEqual([
    "Plans · 1280 · dark",
    "Scenario 2",
  ])
  expect(found.pictures[1]?.src).toBe("data:b")
})
