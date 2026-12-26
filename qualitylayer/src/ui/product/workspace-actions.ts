// What the Product page's buttons do: each action asks the server, says what came of it and reads the
// product again.

import type { Project } from "../api.ts"
import type { ProductDesignClient } from "../api-product.ts"
import { errorText } from "./error-text.ts"

/** What an action did; only a check or change that went through shows as passed. */
export type ProductNotice = {
  text: string
  tone: "pass" | "amber" | ""
  /** What the text counts, each in a line of its own. */
  details?: string[]
}

export type ActionCtx = {
  activeProjectId: string
  client: ProductDesignClient
  projects: Project[]
  hasDesign: boolean
  setNotice: (text: string, tone?: ProductNotice["tone"], details?: string[]) => void
  setError: (msg: string | null) => void
  reload: () => Promise<void>
}

export async function runSafe(ctx: ActionCtx, fn: () => Promise<void>) {
  ctx.setError(null)
  try {
    await fn()
  } catch (cause) {
    ctx.setError(errorText(cause))
  }
}

export async function doInit(ctx: ActionCtx) {
  if (!ctx.activeProjectId) return
  const proj = ctx.projects.find((p) => p.id === ctx.activeProjectId)
  await ctx.client.initProduct(ctx.activeProjectId, { name: proj?.name ?? ctx.activeProjectId })
  ctx.setNotice("Product created.")
  await ctx.reload()
}

export async function doImport(ctx: ActionCtx, sourceDir: string) {
  if (!ctx.activeProjectId) return
  const res = await ctx.client.importMakekit(ctx.activeProjectId, { sourceDir })
  ctx.setNotice(
    `Imported MakeKit folder into ${res.artifact} (${res.screens} screens, ${res.stories} stories).`,
  )
  await ctx.reload()
}

export async function doCheck(ctx: ActionCtx) {
  if (!ctx.activeProjectId) return
  const report = await ctx.client.checkProduct(ctx.activeProjectId)
  const { checkedScreens, findings } = report
  const screens = `${checkedScreens} ${checkedScreens === 1 ? "screen" : "screens"}`
  if (findings.length > 0) {
    const found = findings.length === 1 ? "1 thing" : `${findings.length} things`
    const details = [...new Set(findings.map(({ message }) => message))]
    ctx.setNotice(`Checked ${screens} and found ${found} to fix.`, "amber", details)
  } else if (checkedScreens > 0)
    ctx.setNotice(
      `Built-in checks passed on ${screens}. Review written principles and rules separately.`,
    )
  else if (ctx.hasDesign) ctx.setNotice("Nothing to check yet: the design has no screens.", "")
  else ctx.setNotice("Nothing to check yet. Choose a design on the Design tab first.", "")
}

export async function doSyncPrd(ctx: ActionCtx) {
  if (!ctx.activeProjectId) return
  await ctx.client.syncPrd(ctx.activeProjectId)
  ctx.setNotice("Synced from flows. Your edits are preserved.")
  await ctx.reload()
}

export async function doSyncAgent(ctx: ActionCtx) {
  if (!ctx.activeProjectId) return
  await ctx.client.syncAgentDocs(ctx.activeProjectId)
  await ctx.reload()
}

/** Saves the person's edit and writes the agents' version from it, so the two never drift apart. */
export async function doUpdateDoc(
  ctx: ActionCtx,
  patch: { brief?: string; designRules?: string; ifMatch: string },
) {
  await ctx.client.updateProductDoc(ctx.activeProjectId, patch)
  try {
    await ctx.client.syncAgentDocs(ctx.activeProjectId)
  } catch {
    ctx.setNotice(
      "Saved. The version for agents could not be updated. Choose Update it to retry.",
      "amber",
    )
  }
  await ctx.reload()
}

export async function doStartStory(
  ctx: ActionCtx,
  storyId: string,
  setBusyStory: (id: string | null) => void,
) {
  if (!ctx.activeProjectId) return
  setBusyStory(storyId)
  ctx.setError(null)
  try {
    const started = await ctx.client.startStoryTask(ctx.activeProjectId, storyId)
    ctx.setNotice(
      started.already
        ? `Opened existing task ${started.task} for story ${storyId}.`
        : `Started task ${started.task} from story ${storyId}.`,
    )
    await ctx.reload()
  } catch (cause) {
    ctx.setError(errorText(cause))
  } finally {
    setBusyStory(null)
  }
}
