// Collecting task documents and embedded or marker-referenced artifacts for a review brief.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { parseArtifactReference } from "../artifact/reference.ts"
import { artifactReferenceSource } from "../artifact/reference-source.ts"
import { contextOf } from "../build-package.ts"
import { parseMarkers } from "../docs/markers.ts"
import { folderDoc } from "../docs/names.ts"
import { artifactPath, extractFences } from "../docs/visuals.ts"
import type { Task } from "../task/store.ts"
import type { ReviewPoint } from "./cross-step.ts"
import type { PlanReviewInput } from "./plan-input.ts"

async function embeddedArtifactFiles(
  ctx: Ctx,
  task: Task,
  files: readonly string[],
  input?: PlanReviewInput,
): Promise<string[]> {
  const extra: string[] = []
  for (const path of files) {
    const source = input?.files.get(path) ?? path
    if (!(await ctx.fs.exists(source))) continue
    for (const fence of extractFences(await ctx.fs.readFile(source))) {
      if (fence.kind !== "artifact") continue
      const named = artifactPath(fence)
      if ("path" in named) extra.push(join(task.dir, named.path))
    }
  }
  return extra
}

async function planMarkerArtifactFiles(
  ctx: Ctx,
  task: Task,
  input?: PlanReviewInput,
): Promise<string[]> {
  const plan = join(task.dir, folderDoc("plan"))
  const planSource = input?.files.get(plan) ?? plan
  if (!(await ctx.fs.exists(planSource))) return []
  const extra: string[] = []
  for (const marker of parseMarkers(await ctx.fs.readFile(planSource)).markers) {
    if (marker.name !== "artifact") continue
    const reference = parseArtifactReference(marker.args[0] ?? "")
    if (!reference) continue
    if (reference.scope === "task") {
      extra.push(join(task.dir, reference.file))
      continue
    }
    const source = await artifactReferenceSource(
      ctx,
      { taskDir: task.dir, repoRoot: task.repoRoot },
      reference,
      { pack: false },
    ).catch(() => null)
    if (source) extra.push(source.path)
  }
  return extra
}

export async function existingDocuments(
  ctx: Ctx,
  task: Task,
  point: ReviewPoint,
  input?: PlanReviewInput,
): Promise<string[]> {
  const base =
    input === undefined
      ? await contextOf(ctx, point === "plan" ? "secondPlan" : "secondVerify", task)
      : [...input.files.keys()]
  const embedded = await embeddedArtifactFiles(ctx, task, base, input)
  const markers = await planMarkerArtifactFiles(ctx, task, input)
  const all = [
    ...new Set([...base, ...embedded, ...markers].map((file) => input?.files.get(file) ?? file)),
  ]
  const files: string[] = []
  for (const path of all) {
    if (await ctx.fs.exists(path)) files.push(path)
  }
  return files
}
