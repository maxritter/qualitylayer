import { expect, test } from "bun:test"
import { chmod, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { approveInCockpit } from "../helpers/cockpit.ts"
import { TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("check all --base links a gitignored ./runlocal check wrapper into the base worktree", async () => {
  const repo = await tmpRepo()
  try {
    await writeFile(join(repo.repo, ".gitignore"), "runlocal\n")
    await repo.git(["add", ".gitignore"])
    await repo.git(["commit", "-m", "Ignore local wrapper"])
    const wrapperPath = join(repo.repo, "runlocal")
    await writeFile(wrapperPath, '#!/bin/sh\necho "(fail) pre-existing test [1ms]"\nexit 1\n')
    await chmod(wrapperPath, 0o755)

    const started = await repo.run(["task", "start", "Base check with gitignored wrapper", "--app"])
    const slug = String(started.json.task)
    const taskDir = join(repo.repo, "docs", "plans", slug)
    await writeFile(join(taskDir, "01-plan.md"), TASK_PLAN)
    await writeFile(
      join(taskDir, "agents", "01-plan.md"),
      TASK_PLAN_AGENTS.replace(
        "**Project checks:** `bun test`",
        "**Project checks:** `./runlocal`",
      ),
    )
    expect((await repo.run(["plan", "draft", "--task", slug])).json.ok).toBe(true)
    expect((await repo.run(["gate", "open", "plan", "--task", slug])).json.ok).toBe(true)
    expect((await approveInCockpit(repo, { slug })).json.ok).toBe(true)
    expect((await repo.run(["build", "start", "--task", slug])).json.ok).toBe(true)

    const baseRun = await repo.run(["check", "all", "--base", "--task", slug])
    expect(baseRun.json, baseRun.stdout).toMatchObject({ ok: true, scope: "base" })
    const results = baseRun.json.results as { command: string; exit: number; notRun?: string }[]
    expect(results[0]?.command).toBe("./runlocal")
    expect(results[0]?.exit).toBe(1)
    expect(results[0]?.notRun).toBeUndefined()
  } finally {
    repo.cleanup()
  }
})
