// This repository's code-health ratchet for CI and the release preflight: puts the pinned Qlty in
// place when it is missing, then runs `quality check --ratchet` over the checkout.

import { join } from "node:path"
import { type RatchetReport, runRatchet } from "../src/core/code-quality/ratchet.ts"
import { ensureQualityTool } from "../src/core/code-quality/setup.ts"
import { realCtx } from "../src/ctx.ts"

const REPO_ROOT = join(import.meta.dir, "..", "..")

export async function repositoryRatchet(): Promise<RatchetReport> {
  const ctx = realCtx({ cwd: REPO_ROOT })
  const setup = await ensureQualityTool(ctx)
  if (setup.status !== "ready") throw new Error(`Qlty is not ready: ${setup.reason}`)
  return runRatchet(ctx)
}

/** What the release preflight reports; a repository without a baseline yet is no error. */
export const ratchetErrors = (report: Pick<RatchetReport, "status" | "message">): string[] =>
  report.status === "grew" ? [report.message] : []

if (import.meta.main) {
  try {
    const report = await repositoryRatchet()
    console.log(report.message)
    process.exitCode = ratchetErrors(report).length > 0 ? 1 : 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
