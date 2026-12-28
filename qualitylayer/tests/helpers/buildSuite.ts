// Shared by the build*.test.ts suites: the documents and runtime folders they read, and the judge they ask for.

import { expect } from "bun:test"
import { join } from "node:path"
import { CHECK_COMMANDS, commandArgs, frontmatterOf, taskFolder } from "./scriptedAgent.ts"
import type { TmpRepo } from "./tmpRepo.ts"

const judgeBoundary = (reply: Record<string, unknown>) =>
  JSON.stringify({
    phase: reply.phase,
    stop: reply.stop,
    quality_step: reply.quality_step,
    record_as: reply.record_as,
    command: reply.command,
    waiting: reply.waiting,
    error: (reply.error as { code?: string } | undefined)?.code,
  })

export const readme = async (root: string, slug: string) =>
  frontmatterOf(await Bun.file(join(taskFolder(root, slug), "01-plan.md")).text())

/** The folder QualityLayer keeps a task's runtime state in, under the temp home. */
export async function runtimeDir(repo: TmpRepo, slug: string): Promise<string> {
  const projects = join(repo.home, ".qualitylayer", "projects")
  const [id] = await Array.fromAsync(new Bun.Glob("*").scan({ cwd: projects, onlyFiles: false }))
  return join(projects, id as string, "tasks", slug)
}

/** The helpers that read the suite's current repository: pass `() => repo`. */
export function buildHelpers(getRepo: () => TmpRepo) {
  const runtimeFolder = (slug: string) => runtimeDir(getRepo(), slug)

  /** Follow the final check selected after quality work, then request the judge's assignment. */
  async function assignJudge(task: string[] = []): Promise<Record<string, unknown>> {
    const repo = getRepo()
    const selected = (await repo.run(["brief", "verify", ...task])).json
    expect(
      selected.quality_step,
      `Finish actual quality work before requesting a judge: ${judgeBoundary(selected)}`,
    ).toBeUndefined()
    if (selected.command !== undefined) {
      if (typeof selected.command !== "string") throw new Error("Final check command is not text")
      expect(CHECK_COMMANDS).toContain(selected.command)
      const checked = (await repo.run([...commandArgs(String(selected.command)), ...task])).json
      expect(checked.ok).toBe(true)
      expect(checked.passed ?? checked.ok).toBe(true)
    }
    const assigned = (await repo.run(["verify", "judge", ...task])).json
    expect(typeof assigned.assignment, judgeBoundary(assigned)).toBe("string")
    return assigned
  }

  return { runtimeFolder, assignJudge }
}
