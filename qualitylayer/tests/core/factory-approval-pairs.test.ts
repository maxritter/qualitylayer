// The two approvals of Standard as the factory panel shows them, against what a new task really gets:
// for every choice and every Reset, for every repository and for one.
import { afterAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pinFactoryClosureForCheckout } from "../../src/core/factory/pin.ts"
import { realCtx } from "../../src/ctx.ts"
import { readStandardDefaults, writeStandardDefaults } from "../../src/server/standard-defaults.ts"
import { asTasksGet, choose, resets } from "../../src/ui/factory/panel/approvals.ts"
import { APPROVALS } from "../../src/ui/factory/panel/panel-rows.ts"
import { type ParamValue, paramValues } from "../../src/ui/factory/standard-config.ts"

const roots: string[] = []
afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

async function computer(repository: boolean) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-approvals-")))
  roots.push(root)
  const repo = join(root, "shop")
  await mkdir(repo, { recursive: true })
  const ctx = realCtx({
    cwd: repo,
    env: { HOME: root, QUALITYLAYER_HOME: join(root, "state"), PATH: process.env.PATH ?? "" },
  })
  await ctx.git.run(repo, ["init", "-q"])
  const target = repository ? { projectId: "shop", checkoutId: "here", root: repo } : null
  const both = (values: Readonly<Record<string, ParamValue | undefined>>) =>
    APPROVALS.map((id) => values[id])
  const shown = async () => asTasksGet(paramValues((await readStandardDefaults(ctx, target)).spec))
  const save = (parameters: Record<string, ParamValue | null>) =>
    writeStandardDefaults(ctx, target, { parameters })
  return {
    choose: async (id: string, value: ParamValue) => save(choose(await shown(), id, value)),
    reset: async (id: string) =>
      save(Object.fromEntries(resets(await shown(), [id]).map((key) => [key, null]))),
    shown: async () => both(await shown()),
    /** What a task started now is pinned with. */
    task: async () => {
      const run = await pinFactoryClosureForCheckout(
        ctx,
        repo,
        {
          ref: { projectId: "shop", checkoutId: "here", factoryId: "ql/standard" },
          definitionDigest: "",
          overlayRevision: "",
          parameters: {},
        },
        { kind: "manual", by: "cli" },
      )
      return both(
        Object.fromEntries(Object.entries(run.parameters).map(([id, { value }]) => [id, value])),
      )
    },
  }
}

/** From each start, one move, and what both the panel and the next task say after it. */
const MOVES = [
  ["skip the final approval", [["finalApproval", "skip"]], ["skip", "skip"]],
  ["skip the Plan's alone", [["planApproval", "skip"]], ["skip", "ask"]],
  [
    "ask for the Plan again after skipping both",
    [
      ["finalApproval", "skip"],
      ["planApproval", "ask"],
    ],
    ["ask", "ask"],
  ],
  [
    "ask for the final one again after skipping both",
    [
      ["finalApproval", "skip"],
      ["finalApproval", "ask"],
    ],
    ["ask", "ask"],
  ],
  [
    "skip the Plan's, then the final one",
    [
      ["planApproval", "skip"],
      ["finalApproval", "skip"],
    ],
    ["skip", "skip"],
  ],
  [
    "reset the Plan's after skipping both",
    [["finalApproval", "skip"], ["planApproval"]],
    ["ask", "ask"],
  ],
  [
    "reset the final one after skipping both",
    [["finalApproval", "skip"], ["finalApproval"]],
    ["ask", "ask"],
  ],
  ["reset the Plan's alone", [["planApproval", "skip"], ["planApproval"]], ["ask", "ask"]],
] as const

for (const repository of [false, true])
  test.each(MOVES)(
    `${repository ? "one repository" : "every repository"}: %s`,
    async (_name, moves, after) => {
      const here = await computer(repository)
      for (const [id, value] of moves) await (value ? here.choose(id, value) : here.reset(id))
      expect(await here.shown()).toEqual([...after])
      expect(await here.task()).toEqual([...after])
    },
  )
