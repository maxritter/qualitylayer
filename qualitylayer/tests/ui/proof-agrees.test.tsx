// What a reader hears of the same proof, wherever they look: `next`, the Verify page, 03-verify.md and
// the pull request's description. Each case is walked over all four, so a new kind of proof cannot
// reach one of them and miss another.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { verifyCmd } from "../../src/cli/commands/verify.ts"
import { parseMarkers } from "../../src/core/docs/markers.ts"
import { compass } from "../../src/core/next/compass.ts"
import { refreshPages } from "../../src/core/pages/refresh.ts"
import { pageState } from "../../src/core/pages/state.ts"
import { readWalkthrough } from "../../src/core/review/walkthrough.ts"
import { pullRequestBody } from "../../src/core/ship/pr-body.ts"
import { stepRunsPath } from "../../src/core/step-proof.ts"
import { standingCode } from "../../src/core/verification-receipt.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { pointsBlock, verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

const rtl = await mountDom()
const { AcceptanceTabs } = await import("../../src/ui/steps/verify/AcceptanceTabs.tsx")

type Fixture = Awaited<ReturnType<typeof verifyFixture>>

const POINTS = ["The binary prints its version", "An unknown flag still fails"]
const CHECK = "bun test version"
const roots: string[] = []

afterEach(async () => {
  rtl.cleanup()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
afterAll(() => unmountDom(rtl))

/** A task its fresh reviewer ruled on. */
async function judged(block = pointsBlock): Promise<Fixture> {
  const f = await verifyFixture()
  await f.judge(true, true, { block })
  return f
}

/** A small change no reviewer is due for, with a green recorded check for each of `steps`. */
async function checked(...steps: string[]): Promise<Fixture> {
  const repoRoot = await mkdtemp(join(tmpdir(), "ql-proof-"))
  roots.push(repoRoot)
  const f = await verifyFixture(undefined, { small: true, independentReview: false, repoRoot })
  const reply = await verifyCmd(f.ctx, ["--no-formal"])
  if (!reply.ok) throw new Error(reply.error.message)
  const task = await f.reload()
  const revision = await standingCode(f.ctx, task)
  const runs = steps.map((step) => ({
    step,
    command: CHECK,
    exit: 0,
    at: 1,
    revision,
    log: `records/step-${step}.txt`,
  }))
  await f.ctx.fs.writeFile(stepRunsPath(task), JSON.stringify(runs))
  return f
}

/** The second point is only the person's to judge. */
const leftToPerson = (): Promise<Fixture> =>
  judged((n, pass) => pointsBlock(n, pass).replace("[PASS] acceptance A2", "[USER] acceptance A2"))

/** The person confirmed that point. */
async function confirmed(): Promise<Fixture> {
  const f = await leftToPerson()
  const said = [{ item: "done:2", text: "Tried it.", by: "you", at: 1 }]
  const { runtimeDir } = await f.reload()
  await f.ctx.fs.writeFile(join(runtimeDir, "attestations.json"), JSON.stringify(said))
  return f
}

async function moved(from: Promise<Fixture>): Promise<Fixture> {
  const f = await from
  f.commitCode()
  return f
}

async function everywhere(f: Fixture) {
  const task = await f.reload()
  await writeAgentVerify(f)
  await refreshPages(f.ctx, task)
  const file = await f.ctx.fs.readFile(join(task.dir, "03-verify.md"))
  const written = (name: string) =>
    parseMarkers(file).markers.find((marker) => marker.name === name)?.fallback ?? ""
  const reply = await compass(f.ctx, task.slug)
  const walk = await readWalkthrough(f.ctx, task, { sources: await pageState(f.ctx, task) })
  const passing = walk.points.filter(({ status }) => /^(?:passed|confirmed by you)$/.test(status))
  const page = rtl.render(
    <AcceptanceTabs
      acceptance={walk.acceptance}
      pointsProven={passing.length === walk.points.length}
      bug={false}
      loadEvidence={undefined}
      api={undefined}
      taskId={task.slug}
    />,
  )
  const body = pullRequestBody(file)
  return {
    next: reply.ok ? reply.data.message : reply.error.message,
    counted: passing.map(({ outcome }) => outcome),
    ticked: page
      .queryAllByTestId("step-row")
      .filter((row) => row.querySelector('[aria-label="Passed"]') !== null)
      .map((row) => row.querySelector("b")?.textContent ?? ""),
    open: page.queryByTestId("acceptance-how")?.textContent ?? null,
    code: written("code"),
    lead: written("acceptance").split("\n")[0],
    listed: [...body.matchAll(/^- \*\*(.+)\*\*$/gm)].map((match) => match[1]),
    body,
  }
}

type Case = {
  make: () => Promise<Fixture>
  /** The points every surface counts as proven. */
  proven: string[]
  next: string
  code: string
  lead: string
  /** The page's line where a step is still open; the file's lead says the same. */
  open?: true
  body?: string
}

const CASES: Record<string, Case> = {
  "judged by the fresh reviewer": {
    make: () => judged(),
    proven: POINTS,
    next: "every point passed on the code as it is",
    code: "All 2 points pass",
    lead: "Passed the independent review on the evidence it cited.",
  },
  "judged, one point left for the person": {
    make: leftToPerson,
    proven: POINTS.slice(0, 1),
    next: "Done means 2 is the person's to judge",
    code: "1 of 2 points pass",
    lead: "The independent review passed 1 of 2 steps.",
    open: true,
  },
  "judged, one point confirmed by the person": {
    make: confirmed,
    proven: POINTS,
    next: "every point passed on the code as it is",
    code: "All 2 points pass",
    lead: "Passed the independent review on the evidence it cited.",
    body: "it exits 1 · confirmed by hand",
  },
  "proven by checks": {
    make: () => checked("A1", "A2"),
    proven: POINTS,
    next: "every Done means step has a green check on this code",
    code: "All 2 points pass",
    lead: "Each step passed a recorded check on this code; no fresh reviewer was due.",
    body: `it exits 1 · checked with \`${CHECK}\``,
  },
  "partly checked": {
    make: () => checked("A1"),
    proven: POINTS.slice(0, 1),
    next: "No green check proves A2 on this code",
    code: "1 of 2 points pass",
    lead: "No fresh reviewer judged these steps: the change is small.",
    open: true,
    body: `checked with \`${CHECK}\``,
  },
  "not judged": {
    make: () => checked(),
    proven: [],
    next: "No green check proves A1 and A2 on this code",
    code: "2 points not judged by a fresh reviewer",
    lead: "No fresh reviewer judged these steps: the change is small.",
    open: true,
  },
  "checked, then the code moved": {
    make: () => moved(checked("A1", "A2")),
    proven: [],
    next: "changed since the checks passed",
    code: "2 points not proven since the last change",
    lead: "The code or the Plan changed since the recorded checks passed.",
    open: true,
  },
  "passed on an earlier commit": {
    make: () => moved(judged()),
    proven: POINTS,
    next: "the code or the Plan changed since the pass",
    code: "All 2 points passed on commit head; the code changed since",
    lead: "Passed the independent review on the evidence it cited.",
    body: "Checked on commit head; the code changed since.",
  },
}

describe("next, the Verify page, 03-verify.md and the pull request say the same", () => {
  for (const [name, want] of Object.entries(CASES))
    test(name, async () => {
      const said = await everywhere(await want.make())
      expect(said.next).toContain(want.next)
      expect(said.code).toBe(want.code)
      expect(said.lead).toBe(want.lead)
      expect(said.open).toBe(want.open ? want.lead : null)
      expect(said.counted).toEqual(want.proven)
      expect(said.ticked).toEqual(want.proven)
      expect(said.listed).toEqual(want.proven)
      expect(said.body.includes("## How it was proven")).toBe(want.proven.length > 0)
      expect(said.body).toContain(want.body ?? "")
      // The counts and leads are QualityLayer's own; a reader of the pull request gets the steps.
      expect(said.body).not.toMatch(/points? pass|No run has passed|fresh reviewer|evidence\//)
    }, 30_000)
})
