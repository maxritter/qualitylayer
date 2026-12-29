// A task in an in-memory repository at the Implement stage: its approved Plan (the Plan file and its
// agents' file), Implement's files with the cards written, the build's record and the baseline of what
// the person approved. What the suites about cards, briefs and amendments of the build stand on.

import { join } from "node:path"
import { patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { writeBaseline } from "../../src/core/gate/baseline.ts"
import { approvalFields, documentRevision } from "../../src/core/gate/revision.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { advance } from "../../src/core/task/machine.ts"
import { ensureBuildLog } from "../../src/core/task/reconcile.ts"
import { createTask, type Task } from "../../src/core/task/store.ts"
import { writeCards } from "./cardFiles.ts"
import { memCtx } from "./memCtx.ts"
import {
  keepRequest,
  replaceBody,
  TASK_CARDS,
  TASK_CARDS_SMALL,
  TASK_FIRST_LOOK,
  TASK_PLAN,
  TASK_PLAN_AGENTS,
  TASK_PLAN_SMALL,
  TASK_PROGRAM_DESIGN,
} from "./taskDocs.ts"

export type TaskBuildOptions = {
  /** The cards file as one document. */
  cards?: string
  /** The Plan file, with or without its own frontmatter (the task's is kept). */
  plan?: string
  /** The Plan's agents' file (the request the task started with is kept). */
  planAgents?: string
  /** Files of the repository besides the ones the Plan cites, written so the documents resolve. */
  repoFiles?: string[]
  /** A small change: `profile: small`, a first look of two files in one area, one slice, Size about one slice. */
  small?: boolean
}

/** A task at Implement with the Plan approved and the cards written (no box ticked). */
export async function taskBuild(options: TaskBuildOptions = {}) {
  const mem = memCtx()
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  let task: Task = await createTask(mem.ctx, repo.data, "add a --version flag")
  const path = (name: string) => join(task.dir, name)
  const read = (name: string) => mem.ctx.fs.readFile(path(name))
  const write = (name: string, text: string) => mem.ctx.fs.writeFile(path(name), text)
  const small = options.small === true
  const plan = options.plan ?? (small ? TASK_PLAN_SMALL : TASK_PLAN)
  const head = replaceBody(await read("01-plan.md"), plan)
  await write("01-plan.md", small ? patchFrontmatter(head, { profile: "small" }) : head)
  const agents = keepRequest(
    await read("agents/01-plan.md"),
    options.planAgents ?? (small ? `${TASK_PLAN_AGENTS}\n${TASK_FIRST_LOOK}` : TASK_PLAN_AGENTS),
  )
  await write("agents/01-plan.md", agents)
  if (small) task = { ...task, profile: "small" }
  const advanced = await advance(mem.ctx, task, "gate_approved")
  if (!advanced.ok) throw new Error(`advance gate_approved: ${advanced.error.message}`)
  task = advanced.data
  // The Plan's gate approves the Plan file, as the gate does.
  await write(
    "01-plan.md",
    patchFrontmatter(await read("01-plan.md"), {
      status: "approved",
      approved: true,
      review_digest: await documentRevision(mem.ctx, task, "01-plan.md"),
      ...(await approvalFields(mem.ctx, task, "01-plan.md")),
    }),
  )
  await writeBaseline(mem.ctx, task)
  await ensureBuildLog(mem.ctx, task)
  // The build session adds the program design the first card names to Implement's file.
  await write(
    "02-implement.md",
    `${(await read("02-implement.md")).trimEnd()}\n\n${TASK_PROGRAM_DESIGN}`,
  )
  await writeCards(write, options.cards ?? (small ? TASK_CARDS_SMALL : TASK_CARDS))
  for (const file of ["src/main.ts", "scripts/build.ts", ...(options.repoFiles ?? [])])
    await mem.ctx.fs.writeFile(join(mem.repoRoot, file), "// fixture\n")
  return { ...mem, task, path, read, write }
}
