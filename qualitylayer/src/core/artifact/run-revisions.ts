// An artifact's own agent edits its pages with its own tools. Each turn leaves its pages in the
// revision history: as they were when the person asked, and as they are when the agent stops.

import { dirname } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isNativeAgent } from "../agents/ids.ts"
import type { RunEvent, RunRecord } from "../run/contracts.ts"
import type { ArtifactAgentBinding } from "./agent-context.ts"
import { ARTIFACT_PAGE_NAME, lastingDocOf } from "./format.ts"
import { readLasting } from "./lasting.ts"
import { lastingHome } from "./lasting-home.ts"
import type { ArtifactHome, ArtifactRecorder } from "./store.ts"
import { keepChangedRevisions } from "./workspace.ts"

/** A larger artifact keeps the open page and the ones this turn wrote, not every page it has. */
const PAGES_KEPT = 12

async function boundHome(
  binding: ArtifactAgentBinding,
  provenance: ArtifactRecorder,
): Promise<ArtifactHome | null> {
  const { address, root, runtimeDir, sourcePath } = binding
  if (address.scope === "task")
    return {
      scope: "task",
      root,
      runtimeDir,
      dir: sourcePath.slice(0, -(address.file.length + 1)),
      provenance,
    }
  const home = { scope: "project" as const, root, repoId: address.id, provenance }
  const lasting = lastingDocOf(address.file)
  if (!lasting) return home
  const read = await readLasting(root, lasting.name)
  return read.ok ? lastingHome(home, read.data) : null
}

async function boundPages(ctx: Ctx, binding: ArtifactAgentBinding, since: number) {
  const { file } = binding.address
  if (!file.endsWith(".html")) return []
  if (binding.kind === "file") return [file]
  const names = (await ctx.fs.readdir(binding.folder)).filter((n) => ARTIFACT_PAGE_NAME.test(n))
  const pages = names.map((name) => `${dirname(file)}/${name}`)
  if (pages.length <= PAGES_KEPT) return pages
  const kept = [file]
  for (const [index, name] of names.entries()) {
    const page = pages[index] as string
    const written = (await ctx.fs.stat?.(`${binding.folder}/${name}`))?.mtimeMs ?? 0
    if (page !== file && written >= since && kept.length < PAGES_KEPT) kept.push(page)
  }
  return kept
}

/** Never stops a hook: a revision that cannot be kept leaves the turn as it is. */
export async function keepRunRevisions(ctx: Ctx, run: RunRecord, event: RunEvent): Promise<void> {
  const binding = run.artifactBinding
  const asked = event.event === "UserPromptSubmit"
  if (!binding || !event.lead || !(asked || event.event === "Stop")) return
  try {
    const prompt = run.runEvents?.findLast((row) => row.event === "UserPromptSubmit" && row.lead)
    const since = asked || !prompt ? Number.POSITIVE_INFINITY : Date.parse(prompt.at)
    const home = await boundHome(
      binding,
      isNativeAgent(run.agent) ? { session: { id: event.nativeSession, agent: run.agent } } : {},
    )
    if (home) await keepChangedRevisions(ctx, home, await boundPages(ctx, binding, since), !asked)
  } catch {
    // The page itself is unchanged; the next turn or the history view keeps it.
  }
}
