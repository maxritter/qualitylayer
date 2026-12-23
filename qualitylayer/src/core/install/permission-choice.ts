// The permission choice (Setup, or `settings set perm own`) reaches the agents' own settings too: without
// prompts, Claude Code and Codex get their native defaults; with prompts, only what the installer set
// there is put back. A setting of the person's own always stays.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { withAgentFolders } from "./agent-folders.ts"
import { configureAgents } from "./agent-settings.ts"
import { readRecords, writeRecords } from "./agent-settings-core.ts"
import { installerTransaction } from "./install-common.ts"
import { readManifest } from "./manifest.ts"
import { PROMPT_FREE_IDS } from "./native-defaults.ts"

/** Choosing it again sets a default the person had taken out. */
async function forgetPromptFree(ctx: Ctx, only: ReadonlySet<string>): Promise<void> {
  const records = await readRecords(ctx)
  await writeRecords(ctx, {
    applied: records.applied,
    seen: records.seen.filter((id) => !only.has(id)),
  })
}

/** Bring an installed QualityLayer's agents to the saved choice; before the install there is nothing to do. */
export async function applyPermissionChoice(
  given: Ctx,
  agents?: NativeAgent[],
): Promise<Result<null>> {
  const only = agents
    ? new Set(
        [...PROMPT_FREE_IDS].filter((id) => agents.some((agent) => id.startsWith(`${agent}:`))),
      )
    : PROMPT_FREE_IDS
  if (only.size === 0) return ok(null)
  return installerTransaction(given, async (base) => {
    if ((await readManifest(base)) === null) return ok(null)
    const ctx = await withAgentFolders(base)
    await forgetPromptFree(ctx, only)
    await configureAgents(ctx, { only })
    return ok(null)
  })
}
