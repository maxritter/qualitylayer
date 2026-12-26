// Shared by the build*.test.ts suites: the documents, judge records and runtime folders they read.

import { expect } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { iterationBlock } from "./fixtures.ts"
import {
  CHECK_COMMANDS,
  commandArgs,
  fixtureOutputPath,
  frontmatterOf,
  taskFolder,
} from "./scriptedAgent.ts"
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

/** A judge's passing or failing record for the assignment `assigned` hands out, with its evidence. */
export async function recordJudge(
  repo: TmpRepo,
  assigned: Record<string, unknown>,
  pass = true,
): Promise<string> {
  const n = Number(assigned.iteration)
  const evidence = fixtureOutputPath(repo, assigned.evidence, "judge evidence")
  const record = fixtureOutputPath(repo, assigned.record_in, "judge record_in")
  await mkdir(evidence, { recursive: true })
  await Bun.write(join(evidence, `it${n}-runtime.txt`), "app --version → 1.4.0\n")
  const block = iterationBlock(n, pass, false, `it${n}-runtime.txt`)
    .replaceAll("all steps as expected", `all steps as expected — \`evidence/it${n}-runtime.txt\``)
    .replace(
      "observed on the built binary",
      `observed on the built binary — \`evidence/it${n}-runtime.txt\``,
    )
    .replace("unknown flag exits 1", `unknown flag exits 1 — \`evidence/it${n}-runtime.txt\``)
    .replace(
      `### Iteration ${n}`,
      `### Iteration ${n}\n\n**Assignment:** ${String(assigned.assignment)}\n**Revision:** ${String(assigned.revision)}`,
    )
  await Bun.write(record, `${(await Bun.file(record).text()).trimEnd()}\n\n${block}`)
  const helpers = (assigned.helpers ?? (assigned.helper ? [assigned.helper] : [])) as {
    id?: string
    role?: string
  }[]
  for (const helper of helpers) {
    if (helper.role !== "judge" || typeof helper.id !== "string") continue
    expect((await repo.run(["progress", "done", "--agent", helper.id])).json.ok).toBe(true)
  }
  return record
}

/** The folder QualityLayer keeps a task's runtime state in, under the temp home. */
export async function runtimeDir(repo: TmpRepo, slug: string): Promise<string> {
  const projects = join(repo.home, ".qualitylayer", "projects")
  const [id] = await Array.fromAsync(new Bun.Glob("*").scan({ cwd: projects, onlyFiles: false }))
  return join(projects, id as string, "tasks", slug)
}

/** The helpers that read the suite's current repository: pass `() => repo`. */
export function buildHelpers(getRepo: () => TmpRepo) {
  const runtimeFolder = (slug: string) => runtimeDir(getRepo(), slug)

  /** Make the task's helpers, and every sign of life they gave, `ms` older. */
  async function ageHelpers(slug: string, ms: number): Promise<void> {
    const path = join(await runtimeFolder(slug), "helpers.json")
    const file = await Bun.file(path).json()
    file.started -= ms
    for (const line of Object.values(file.lines ?? {}) as { at: number }[]) line.at -= ms
    for (const entry of Object.values(file.slices ?? {}) as { at: number }[]) entry.at -= ms
    await Bun.write(path, JSON.stringify(file))
  }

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

  return { runtimeFolder, ageHelpers, assignJudge }
}
