// Antigravity keeps every conversation and lists its folder as a project; a round's are nobody's, so
// QualityLayer notes the name of each and has it forgotten once the agent has ended.

import { writeFileSync } from "node:fs"
import { readdir, readFile, realpath, rm } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import type { Ctx } from "../../ctx.ts"
import { agentBinary } from "../agents/binary.ts"
import { homeVariable } from "../platform.ts"
import { probe } from "../probe.ts"

const note = (stageFolder: string) => join(stageFolder, "conversation")
export const noteConversation = (stageFolder: string, id: string): void =>
  writeFileSync(note(stageFolder), id, { mode: 0o600 })

export async function forgetConversation(ctx: Ctx, stageFolder: string): Promise<void> {
  const id = await readFile(note(stageFolder), "utf8").catch(() => "")
  const binary = await agentBinary(ctx, "antigravity")
  const settings = join(homeVariable(ctx.env) ?? "", ".gemini")
  if (binary && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
    await probe([binary, "conversations", "clean", "--yes", id], { timeoutMs: 30_000 })
    // Its own command leaves the transcript of what it deletes.
    await rm(join(settings, "antigravity-cli", "brain", id), { recursive: true, force: true })
  }
  const projects = join(settings, "config", "projects")
  const folder = await realpath(join(stageFolder, "agent")).catch(() => null)
  if (folder === null) return
  const own = JSON.stringify(pathToFileURL(folder).href)
  for (const name of await readdir(projects).catch(() => [])) {
    const path = join(projects, name)
    const project = await readFile(path, "utf8").catch(() => "")
    if (project.includes(own)) await rm(path, { force: true })
  }
}
